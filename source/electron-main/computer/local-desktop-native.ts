import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export interface LocalDesktopBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface NativeKey { readonly code: number; readonly flag: number }
interface NativeModifiers { readonly modifiers?: readonly NativeKey[] }
export type LocalDesktopNativeAction =
  | ({ readonly type: "click"; readonly x: number; readonly y: number; readonly button: number; readonly count: 1 | 2 } & NativeModifiers)
  | { readonly type: "move"; readonly x: number; readonly y: number }
  | ({ readonly type: "drag"; readonly path: readonly { readonly x: number; readonly y: number }[] } & NativeModifiers)
  | ({ readonly type: "scroll"; readonly x: number; readonly y: number; readonly scrollX: number; readonly scrollY: number } & NativeModifiers)
  | { readonly type: "type"; readonly text: string }
  | { readonly type: "keypress"; readonly keys: readonly NativeKey[] };

export interface LocalDesktopNativeRequest {
  readonly displayId: number;
  readonly bounds: LocalDesktopBounds;
  readonly action: LocalDesktopNativeAction;
}

// Fixed source is embedded so the packaged JavaScript does not depend on a loose
// asset. Model/user data only travels as JSON on stdin, never as source or argv.
export const MACOS_COMPUTER_HELPER_SOURCE = String.raw`
import Foundation
import CoreGraphics
import ApplicationServices
import AppKit
import Darwin

private var interrupted: sig_atomic_t = 0
signal(SIGTERM) { _ in interrupted = 1 }
signal(SIGINT) { _ in interrupted = 1 }

struct Bounds: Decodable { let x: Double; let y: Double; let width: Double; let height: Double }
struct Point: Decodable { let x: Double; let y: Double }
struct Key: Decodable { let code: UInt16; let flag: UInt64 }
struct Action: Decodable {
    let type: String
    let x: Double?
    let y: Double?
    let button: UInt32?
    let count: Int?
    let path: [Point]?
    let scrollX: Int32?
    let scrollY: Int32?
    let text: String?
    let keys: [Key]?
    let modifiers: [Key]?
}
struct Request: Decodable { let displayId: UInt32; let bounds: Bounds; let action: Action }
struct Failure: Error { let message: String }
func require(_ condition: Bool, _ message: String) throws {
    if !condition { throw Failure(message: message) }
}
func checkCancelled() throws { try require(interrupted == 0, "Desktop action cancelled; do not replay the action.") }
func frontmostPID() throws -> pid_t {
    guard let app = NSWorkspace.shared.frontmostApplication, !app.isTerminated, app.processIdentifier > 0
    else { throw Failure(message: "Could not identify the frontmost desktop app.") }
    return app.processIdentifier
}
struct FocusRequest: Decodable { let pid: Int32 }
func restoreFrontmost(_ pid: pid_t) throws {
    try checkCancelled()
    guard pid > 0, let app = NSRunningApplication(processIdentifier: pid), !app.isTerminated
    else { throw Failure(message: "The desktop app from the approved screenshot has closed. Capture a new screenshot.") }
    if try frontmostPID() == pid { return }
    try require(app.activate(options: []), "Could not restore the desktop app from the approved screenshot.")
    let deadline = Date().addingTimeInterval(2)
    while try frontmostPID() != pid && Date() < deadline {
        try checkCancelled()
        _ = RunLoop.current.run(mode: .default, before: Date().addingTimeInterval(0.02))
    }
    try checkCancelled()
    try require(try frontmostPID() == pid, "Desktop focus changed. Capture a new screenshot before taking another action.")
}

func execute(_ request: Request) throws {
    let expected = request.bounds
    let bounds = CGDisplayBounds(request.displayId)
    try require(CGDisplayIsActive(request.displayId) != 0, "The selected desktop display is no longer active. Capture a new screenshot.")
    try require([expected.x, expected.y, expected.width, expected.height].allSatisfy { $0.isFinite }
        && expected.width > 0 && expected.height > 0
        && abs(bounds.minX - expected.x) < 0.01 && abs(bounds.minY - expected.y) < 0.01
        && abs(bounds.width - expected.width) < 0.01 && abs(bounds.height - expected.height) < 0.01,
        "Desktop display geometry changed. Capture a new screenshot before taking another action.")
    func point(_ x: Double?, _ y: Double?) throws -> CGPoint {
        guard let x = x, let y = y else { throw Failure(message: "Desktop action is missing its coordinates.") }
        try require(x.isFinite && y.isFinite && x >= bounds.minX && x < bounds.maxX && y >= bounds.minY && y < bounds.maxY,
            "Desktop action coordinates are outside the selected display.")
        return CGPoint(x: x, y: y)
    }
    let action = request.action
    var location: CGPoint?
    var dragPoints: [CGPoint] = []
    switch action.type {
    case "click":
        location = try point(action.x, action.y)
        try require(action.button != nil && action.button! <= 4 && (action.count == 1 || action.count == 2), "Invalid desktop click.")
    case "move": location = try point(action.x, action.y)
    case "scroll":
        location = try point(action.x, action.y)
        try require(action.scrollX != nil && action.scrollY != nil
            && abs(Int64(action.scrollX!)) <= 10000 && abs(Int64(action.scrollY!)) <= 10000, "Invalid desktop scroll.")
    case "drag":
        guard let points = action.path else { throw Failure(message: "Desktop drag is missing its path.") }
        try require(points.count >= 2 && points.count <= 128, "Desktop drag requires 2 to 128 points.")
        dragPoints = try points.map { try point($0.x, $0.y) }
    case "type":
        try require(action.text != nil && action.text!.utf16.count <= 32768, "Desktop text is too long.")
    case "keypress":
        guard let keys = action.keys else { throw Failure(message: "Desktop keypress is missing its keys.") }
        let allowedFlags: Set<UInt64> = [0, 1 << 17, 1 << 18, 1 << 19, 1 << 20]
        try require(!keys.isEmpty && keys.count <= 8 && Set(keys.map { $0.code }).count == keys.count
            && keys.allSatisfy { $0.code <= 127 && allowedFlags.contains($0.flag) }, "Invalid desktop keypress.")
    default: throw Failure(message: "Unsupported desktop action.")
    }
    let modifiers = action.modifiers ?? []
    try require(modifiers.count <= 4 && Set(modifiers.map { $0.code }).count == modifiers.count
        && modifiers.allSatisfy { ($0.code == 55 && $0.flag == 1 << 20) || ($0.code == 56 && $0.flag == 1 << 17)
            || ($0.code == 58 && $0.flag == 1 << 19) || ($0.code == 59 && $0.flag == 1 << 18) }, "Invalid desktop pointer modifiers.")
    try checkCancelled()
    let trustOptions = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
    try require(AXIsProcessTrustedWithOptions(trustOptions),
        "macOS Accessibility permission is required for Praxa desktop control. Enable it in System Settings > Privacy & Security > Accessibility, then capture a new screenshot.")
    guard let source = CGEventSource(stateID: .privateState) else { throw Failure(message: "Could not create a macOS input event source.") }
    var pointerFlags: CGEventFlags = []
    func mouse(_ type: CGEventType, _ position: CGPoint, _ button: CGMouseButton, _ count: Int64 = 1, buttonNumber: UInt32? = nil) throws {
        guard let event = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: position, mouseButton: button)
        else { throw Failure(message: "Could not create a macOS mouse event.") }
        event.flags = pointerFlags
        event.setIntegerValueField(.mouseEventClickState, value: count)
        if let number = buttonNumber { event.setIntegerValueField(.mouseEventButtonNumber, value: Int64(number)) }
        event.post(tap: .cghidEventTap)
    }
    func keyEvent(_ key: Key, _ down: Bool, _ flags: CGEventFlags) throws {
        guard let event = CGEvent(keyboardEventSource: source, virtualKey: key.code, keyDown: down)
        else { throw Failure(message: "Could not create a macOS key event.") }
        if key.flag != 0 { event.type = .flagsChanged }
        event.flags = flags
        event.post(tap: .cghidEventTap)
    }
    var heldModifiers: [Key] = []
    defer {
        for key in heldModifiers.reversed() {
            pointerFlags.remove(CGEventFlags(rawValue: key.flag))
            try? keyEvent(key, false, pointerFlags)
        }
    }
    for key in modifiers {
        try checkCancelled()
        pointerFlags.insert(CGEventFlags(rawValue: key.flag))
        try keyEvent(key, true, pointerFlags)
        heldModifiers.append(key)
    }
    try checkCancelled()
    switch action.type {
    case "move": try mouse(.mouseMoved, location!, .left)
    case "click":
        let number = action.button!
        let button: CGMouseButton = number == 0 ? .left : number == 1 ? .right : .center
        let down: CGEventType = button == .left ? .leftMouseDown : button == .right ? .rightMouseDown : .otherMouseDown
        let up: CGEventType = button == .left ? .leftMouseUp : button == .right ? .rightMouseUp : .otherMouseUp
        try mouse(.mouseMoved, location!, button)
        for click in 1...action.count! {
            try checkCancelled()
            try mouse(down, location!, button, Int64(click), buttonNumber: number)
            // Release even if cancellation arrives after the button goes down.
            do {
                defer { try? mouse(up, location!, button, Int64(click), buttonNumber: number) }
                Thread.sleep(forTimeInterval: 0.035)
            }
            if click < action.count! { Thread.sleep(forTimeInterval: 0.075) }
        }
    case "drag":
        var last = dragPoints[0]
        try mouse(.mouseMoved, last, .left)
        try mouse(.leftMouseDown, last, .left)
        defer { try? mouse(.leftMouseUp, last, .left) }
        for next in dragPoints.dropFirst() {
            try checkCancelled()
            Thread.sleep(forTimeInterval: 0.015)
            try checkCancelled()
            last = next
            try mouse(.leftMouseDragged, last, .left)
        }
    case "scroll":
        try mouse(.mouseMoved, location!, .left)
        guard let event = CGEvent(scrollWheelEvent2Source: source, units: .pixel, wheelCount: 2,
            wheel1: -action.scrollY!, wheel2: -action.scrollX!, wheel3: 0)
        else { throw Failure(message: "Could not create a macOS scroll event.") }
        event.flags = pointerFlags
        event.location = location!
        event.post(tap: .cghidEventTap)
    case "type":
        let units = Array(action.text!.utf16)
        var index = 0
        while index < units.count {
            try checkCancelled()
            var end = min(index + 20, units.count)
            if end < units.count && units[end - 1] >= 0xD800 && units[end - 1] <= 0xDBFF { end -= 1 }
            let chunk = Array(units[index..<end])
            guard let down = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: true),
                  let up = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: false)
            else { throw Failure(message: "Could not create a macOS text event.") }
            chunk.withUnsafeBufferPointer { buffer in
                down.keyboardSetUnicodeString(stringLength: buffer.count, unicodeString: buffer.baseAddress)
                up.keyboardSetUnicodeString(stringLength: buffer.count, unicodeString: buffer.baseAddress)
            }
            down.flags = []; up.flags = []
            down.post(tap: .cghidEventTap)
            up.post(tap: .cghidEventTap)
            index = end
            Thread.sleep(forTimeInterval: 0.01)
        }
    case "keypress":
        var flags: CGEventFlags = []
        var held: [Key] = []
        defer {
            for key in held.reversed() {
                if key.flag != 0 { flags.remove(CGEventFlags(rawValue: key.flag)) }
                try? keyEvent(key, false, flags)
            }
        }
        for key in action.keys! {
            try checkCancelled()
            if key.flag != 0 { flags.insert(CGEventFlags(rawValue: key.flag)) }
            try keyEvent(key, true, flags)
            held.append(key)
            Thread.sleep(forTimeInterval: 0.015)
        }
        Thread.sleep(forTimeInterval: 0.025)
    default: break
    }
    try checkCancelled()
}

do {
    let operation = CommandLine.arguments.dropFirst()
    if operation.elementsEqual(["frontmost"]) {
        try checkCancelled()
        let pid = try frontmostPID()
        FileHandle.standardOutput.write(Data((String(pid) + "\n").utf8))
        exit(0)
    }
    try require(operation.isEmpty || operation.elementsEqual(["restore-frontmost"]), "Unsupported desktop helper operation.")
    var data = Data()
    while true {
        let chunk = FileHandle.standardInput.readData(ofLength: 4096)
        if chunk.isEmpty { break }
        data.append(chunk)
        try require(data.count <= 196608, "Desktop action input is too large.")
    }
    if operation.elementsEqual(["restore-frontmost"]) {
        let request = try JSONDecoder().decode(FocusRequest.self, from: data)
        try restoreFrontmost(request.pid)
    } else {
        let request = try JSONDecoder().decode(Request.self, from: data)
        try execute(request)
    }
    FileHandle.standardOutput.write(Data("{\"ok\":true}\n".utf8))
} catch {
    let message = (error as? Failure)?.message ?? "Invalid macOS desktop action input."
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}
`;

interface ProcessOptions {
  readonly input?: string;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
}

function runProcess(file: string, args: readonly string[], options: ProcessOptions): Promise<string> {
  options.signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(file, [...args], { stdio: ["pipe", "pipe", "pipe"], shell: false });
    const outputLimit = 256 * 1024;
    let stdout = "";
    let stderr = "";
    let stopped: Error | undefined;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;
    const stop = (error: Error) => {
      if (stopped != null || settled) return;
      stopped = error;
      child.kill("SIGTERM");
      // The native helper catches SIGTERM and releases its own held inputs.
      killTimer = setTimeout(() => child.kill("SIGKILL"), 2_000);
      killTimer.unref();
    };
    const onAbort = () => stop(new Error("Desktop action cancelled. It may have partially executed; do not replay it."));
    options.signal?.addEventListener("abort", onAbort, { once: true });
    if (options.signal?.aborted) onAbort();
    const timeout = setTimeout(() => stop(new Error("Desktop action timed out. It may have partially executed; do not replay it.")), options.timeoutMs);
    timeout.unref();
    const finish = (error?: Error, result?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (killTimer != null) clearTimeout(killTimer);
      options.signal?.removeEventListener("abort", onAbort);
      if (error != null) reject(error); else resolve(result ?? "");
    };
    child.stdout.on("data", (chunk: Buffer) => {
      if (stopped != null) return;
      stdout += chunk.toString("utf8");
      if (stdout.length + stderr.length > outputLimit) stop(new Error("Desktop helper output exceeded its limit."));
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (stopped != null) return;
      stderr += chunk.toString("utf8");
      if (stdout.length + stderr.length > outputLimit) stop(new Error("Desktop helper output exceeded its limit."));
    });
    child.once("error", (error) => finish(error));
    child.once("close", (code) => finish(stopped ?? (code === 0 ? undefined : new Error(stderr.trim().slice(0, 4_000) || "macOS desktop helper failed. Do not replay the action.")), stdout));
    child.stdin.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code !== "EPIPE") stop(error);
    });
    child.stdin.end(options.input ?? "");
  });
}

const helperByDirectory = new Map<string, Promise<string>>();

async function compileHelper(directory: string): Promise<string> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const sourceHash = createHash("sha256").update(MACOS_COMPUTER_HELPER_SOURCE).digest("hex").slice(0, 16);
  const temporary = await mkdtemp(path.join(directory, `${sourceHash}-`));
  const sourcePath = path.join(temporary, "computer-input.swift");
  const binaryPath = path.join(temporary, "computer-input");
  try {
    await writeFile(sourcePath, MACOS_COMPUTER_HELPER_SOURCE, { mode: 0o600 });
    await runProcess("/usr/bin/swiftc", ["-O", "-module-name", "PraxaLocalDesktopComputer", sourcePath, "-o", binaryPath], { timeoutMs: 45_000 });
    await chmod(binaryPath, 0o700);
    return binaryPath;
  } catch (error) {
    await rm(temporary, { recursive: true, force: true });
    throw new Error(`Could not prepare macOS desktop control with the installed Swift compiler. ${error instanceof Error ? error.message : "Compiler unavailable."}`);
  }
}

async function helperPath(helperDirectory: string, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  let helper = helperByDirectory.get(helperDirectory);
  if (helper == null) {
    helper = compileHelper(helperDirectory);
    helperByDirectory.set(helperDirectory, helper);
    void helper.catch(() => helperByDirectory.delete(helperDirectory));
  }
  // Compiling fixed source is inert. Cancellation can stop waiting for that
  // preparation; an already running native input must still await its cleanup.
  if (signal == null) return await helper;
  return await new Promise<string>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new Error("Desktop preparation cancelled."));
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) onAbort();
    void helper!.then(value => { signal.removeEventListener("abort", onAbort); resolve(value); }, error => { signal.removeEventListener("abort", onAbort); reject(error); });
  });
}

/** App identity only; does not capture, activate apps, or request OS permissions. */
export async function queryLocalDesktopFrontmost(helperDirectory: string, signal?: AbortSignal): Promise<number> {
  const file = await helperPath(helperDirectory, signal);
  const result = await runProcess(file, ["frontmost"], { timeoutMs: 5_000, ...(signal == null ? {} : { signal }) });
  const pid = Number(result.trim());
  if (!/^\d+$/.test(result.trim()) || !Number.isSafeInteger(pid) || pid <= 0 || pid > 0x7fff_ffff) throw new Error("Could not identify the frontmost desktop app.");
  return pid;
}

/** Called only inside an approved execution to recover focus stolen by its dialog. */
export async function restoreLocalDesktopFrontmost(pid: number, helperDirectory: string, signal?: AbortSignal): Promise<void> {
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid > 0x7fff_ffff) throw new Error("Invalid desktop app identity.");
  const file = await helperPath(helperDirectory, signal);
  const result = await runProcess(file, ["restore-frontmost"], { input: JSON.stringify({ pid }), timeoutMs: 5_000, ...(signal == null ? {} : { signal }) });
  if (result.trim() !== '{"ok":true}') throw new Error("Could not restore the approved desktop app. Do not replay the action.");
}

/** Executes exactly once; an error never triggers an input retry. */
export async function executeLocalDesktopNative(
  request: LocalDesktopNativeRequest,
  helperDirectory: string,
  signal?: AbortSignal,
): Promise<void> {
  signal?.throwIfAborted();
  const binaryPath = await helperPath(helperDirectory, signal);
  signal?.throwIfAborted();
  const input = JSON.stringify(request);
  if (Buffer.byteLength(input, "utf8") > 196_608) throw new Error("Desktop action input is too large.");
  const result = await runProcess(binaryPath, [], { input, timeoutMs: 20_000, ...(signal == null ? {} : { signal }) });
  if (result.trim() !== '{"ok":true}') throw new Error("macOS desktop helper returned an invalid result. Do not replay the action.");
}
