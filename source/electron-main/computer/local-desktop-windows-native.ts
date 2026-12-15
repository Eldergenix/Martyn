import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { LocalDesktopNativeRequest } from "./local-desktop-native.js";

/** PID alone cannot distinguish another window, or a subsequently reused PID. */
export interface WindowsDesktopFocus {
  readonly pid: number;
  readonly windowHandle: string;
  readonly processStartedAt: string;
  readonly sessionId: number;
}
export interface WindowsDesktopNativeRequest extends LocalDesktopNativeRequest {
  /** bounds and action coordinates are physical screen pixels, including origin. */
  readonly focus: WindowsDesktopFocus;
}
export function parseWindowsDesktopFocus(value: unknown): WindowsDesktopFocus {
  if (value == null || typeof value !== "object") throw new Error("Could not identify the foreground Windows desktop window.");
  const focus = value as Partial<WindowsDesktopFocus>;
  if (!Number.isSafeInteger(focus.pid) || focus.pid! <= 0 || focus.pid! > 0x7fff_ffff
    || typeof focus.windowHandle !== "string" || !/^[1-9][0-9]{0,18}$/.test(focus.windowHandle)
    || BigInt(focus.windowHandle) > 0x7fff_ffff_ffff_ffffn
    || typeof focus.processStartedAt !== "string" || !/^[1-9][0-9]{0,18}$/.test(focus.processStartedAt)
    || BigInt(focus.processStartedAt) > 0x7fff_ffff_ffff_ffffn
    || !Number.isSafeInteger(focus.sessionId) || focus.sessionId! <= 0 || focus.sessionId! > 0x7fff_ffff) {
    throw new Error("Could not identify the foreground Windows desktop window.");
  }
  return { pid: focus.pid!, windowHandle: focus.windowHandle, processStartedAt: focus.processStartedAt, sessionId: focus.sessionId! };
}

// This fixed program is compiled with Windows's installed .NET Framework 4
// compiler. User/model text is JSON data on stdin, never C#, PowerShell, or argv.
// It never elevates, attaches input threads, changes desktops, or bypasses UIPI.
export const WINDOWS_COMPUTER_HELPER_SOURCE = String.raw`
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

public sealed class Bounds { public double x, y, width, height; }
public sealed class Point { public double x, y; }
public sealed class Key { public int code; public int flag; }
public sealed class Focus { public int pid, sessionId; public string windowHandle, processStartedAt; }
public sealed class ActionData {
    public string type, text;
    public double? x, y;
    public int? button, count, scrollX, scrollY;
    public Point[] path;
    public Key[] keys, modifiers;
}
public sealed class Request { public long displayId; public Bounds bounds; public Focus focus; public ActionData action; }
public sealed class Release { public string kind; public int code; }
public sealed class Cleanup { public Release[] releases; }

public static class DesktopInput {
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int left, top, right, bottom; }
    [StructLayout(LayoutKind.Sequential)] struct MONITORINFO { public uint size; public RECT monitor, work; public uint flags; }
    [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint mouseData, flags, time; public UIntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort key, scan; public uint flags, time; public UIntPtr extra; }
    [StructLayout(LayoutKind.Explicit)] struct INPUTUNION {
        [FieldOffset(0)] public MOUSEINPUT mouse;
        [FieldOffset(0)] public KEYBDINPUT keyboard;
    }
    [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public INPUTUNION value; }
    delegate bool MonitorCallback(IntPtr monitor, IntPtr hdc, ref RECT bounds, IntPtr data);
    [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint count, INPUT[] inputs, int size);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll")] static extern IntPtr GetThreadDesktop(uint thread);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool GetUserObjectInformation(IntPtr handle, int index, StringBuilder value, int bytes, out int required);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr clip, MonitorCallback callback, IntPtr data);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);
    [DllImport("wtsapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool WTSQuerySessionInformation(IntPtr server, int session, int infoClass, out IntPtr buffer, out int bytes);
    [DllImport("wtsapi32.dll")] static extern void WTSFreeMemory(IntPtr buffer);

    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 196608, RecursionLimit = 16 };
    static readonly List<Release> Held = new List<Release>();
    static volatile bool cancelled;
    static int ownerPid;
    static Focus expectedFocus;
    static Bounds expectedBounds;
    static void Require(bool condition, string message) { if (!condition) throw new InvalidOperationException(message); }
    static bool Finite(double value) { return !Double.IsNaN(value) && !Double.IsInfinity(value); }
    static string ReadLineBounded() {
        var value = new StringBuilder();
        while (true) {
            int c = Console.In.Read();
            if (c < 0) return value.Length == 0 ? null : value.ToString();
            if (c == 10) return value.ToString();
            Require(value.Length < 196608, "Desktop action input is too large.");
            value.Append((char)c);
        }
    }
    static void CheckCancelled() {
        Require(!cancelled, "Windows desktop action cancelled; do not replay the action.");
        try { Require(!Process.GetProcessById(ownerPid).HasExited, "The desktop app closed; do not replay the action."); }
        catch (ArgumentException) { throw new InvalidOperationException("The desktop app closed; do not replay the action."); }
    }
    static void Pause(int milliseconds) {
        int elapsed = 0;
        while (elapsed < milliseconds) { CheckCancelled(); int next = Math.Min(10, milliseconds - elapsed); Thread.Sleep(next); elapsed += next; }
        CheckCancelled();
    }
    static string DesktopName(IntPtr desktop) {
        int needed;
        var name = new StringBuilder(256);
        Require(desktop != IntPtr.Zero && GetUserObjectInformation(desktop, 2, name, name.Capacity * 2, out needed), "Windows desktop is locked or unavailable. Unlock the interactive desktop and capture a new screenshot.");
        return name.ToString();
    }
    static void EnsureDesktop() {
        CheckCancelled();
        Require(Environment.UserInteractive && Process.GetCurrentProcess().SessionId > 0, "Windows computer control needs an interactive user session.");
        IntPtr session; int bytes;
        Require(WTSQuerySessionInformation(IntPtr.Zero, -1, 8, out session, out bytes), "Could not verify the Windows session. Reconnect to the interactive desktop and capture a new screenshot.");
        try { Require(bytes >= 4 && Marshal.ReadInt32(session) == 0, "Windows session is disconnected. Reconnect and capture a new screenshot."); }
        finally { WTSFreeMemory(session); }
        IntPtr desktop = OpenInputDesktop(0, false, 1);
        try {
            string input = DesktopName(desktop);
            string own = DesktopName(GetThreadDesktop(GetCurrentThreadId()));
            Require(String.Equals(input, "Default", StringComparison.OrdinalIgnoreCase) && String.Equals(input, own, StringComparison.OrdinalIgnoreCase),
                "Windows desktop is locked, on a secure prompt, or unavailable. Return to the unlocked desktop and capture a new screenshot.");
        } finally { if (desktop != IntPtr.Zero) CloseDesktop(desktop); }
    }
    static Focus Identity(IntPtr window) {
        Require(window != IntPtr.Zero && IsWindow(window) && IsWindowVisible(window), "Could not identify the foreground Windows desktop window.");
        uint pid;
        Require(GetWindowThreadProcessId(window, out pid) != 0 && pid > 0 && pid <= Int32.MaxValue, "Could not identify the foreground Windows desktop app.");
        using (Process process = Process.GetProcessById((int)pid)) {
            Require(!process.HasExited && process.SessionId == Process.GetCurrentProcess().SessionId, "The approved desktop window is outside this Windows session.");
            return new Focus { pid = (int)pid, sessionId = process.SessionId,
                windowHandle = window.ToInt64().ToString(CultureInfo.InvariantCulture),
                processStartedAt = process.StartTime.ToUniversalTime().Ticks.ToString(CultureInfo.InvariantCulture) };
        }
    }
    static bool SameFocus(Focus a, Focus b) {
        return a != null && b != null && a.pid == b.pid && a.sessionId == b.sessionId && a.windowHandle == b.windowHandle && a.processStartedAt == b.processStartedAt;
    }
    static IntPtr FocusWindow(Focus focus) {
        long handle, start;
        Require(focus != null && focus.pid > 0 && focus.sessionId > 0 && Int64.TryParse(focus.windowHandle, NumberStyles.None, CultureInfo.InvariantCulture, out handle)
            && handle > 0 && Int64.TryParse(focus.processStartedAt, NumberStyles.None, CultureInfo.InvariantCulture, out start) && start > 0, "Invalid Windows desktop app identity.");
        var window = new IntPtr(Int64.Parse(focus.windowHandle, CultureInfo.InvariantCulture));
        Require(SameFocus(focus, Identity(window)), "The approved Windows desktop window closed or changed. Capture a new screenshot.");
        return window;
    }
    static Focus Frontmost() { EnsureDesktop(); return Identity(GetForegroundWindow()); }
    static void Restore(Focus focus) {
        EnsureDesktop();
        IntPtr window = FocusWindow(focus);
        if (GetForegroundWindow() == window) return;
        if (IsIconic(window)) ShowWindow(window, 9);
        Require(SetForegroundWindow(window), "Windows could not restore the approved window. Bring that window to the foreground and capture a new screenshot.");
        for (int i = 0; i < 100 && GetForegroundWindow() != window; i++) Pause(10);
        Require(SameFocus(focus, Frontmost()), "Windows desktop focus changed. Capture a new screenshot.");
    }
    static void ValidateBounds(Bounds bounds) {
        Require(bounds != null && new[] { bounds.x, bounds.y, bounds.width, bounds.height }.All(v => Finite(v) && Math.Abs(v) <= 1000000 && v == Math.Floor(v))
            && bounds.width > 0 && bounds.height > 0, "Invalid Windows physical display geometry.");
        int matches = 0;
        Require(EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate(IntPtr monitor, IntPtr hdc, ref RECT rectangle, IntPtr data) {
            var info = new MONITORINFO { size = (uint)Marshal.SizeOf(typeof(MONITORINFO)) };
            if (GetMonitorInfo(monitor, ref info) && info.monitor.left == bounds.x && info.monitor.top == bounds.y
                && info.monitor.right - info.monitor.left == bounds.width && info.monitor.bottom - info.monitor.top == bounds.height) matches++;
            return true;
        }, IntPtr.Zero) && matches == 1, "The selected Windows display changed or disconnected. Capture a new screenshot before taking another action.");
    }
    static Point ValidatePoint(double? x, double? y, Bounds bounds) {
        Require(x.HasValue && y.HasValue && Finite(x.Value) && Finite(y.Value)
            && x.Value >= bounds.x && x.Value < bounds.x + bounds.width && y.Value >= bounds.y && y.Value < bounds.y + bounds.height,
            "Desktop action coordinates are outside the selected Windows display.");
        return new Point { x = Math.Floor(x.Value), y = Math.Floor(y.Value) };
    }
    static bool Modifier(Key key) { return key != null && key.flag == 0 && (key.code == 16 || key.code == 17 || key.code == 18 || key.code == 91); }
    static bool AllowedKey(int code) {
        return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 112 && code <= 135)
            || new[] { 8, 9, 13, 16, 17, 18, 19, 20, 27, 32, 33, 34, 35, 36, 37, 38, 39, 40, 44, 45, 46, 91, 144, 145, 186, 187, 188, 189, 190, 191, 192, 219, 220, 221, 222 }.Contains(code);
    }
    static void EnsureInputContext() {
        EnsureDesktop();
        ValidateBounds(expectedBounds);
        Require(SameFocus(expectedFocus, Identity(GetForegroundWindow())), "Windows desktop focus changed. Capture a new approved screenshot before taking another action.");
    }
    static void Send(INPUT input) {
        Require(SendInput(1, new[] { input }, Marshal.SizeOf(typeof(INPUT))) == 1,
            "Windows input was blocked. Close any secure prompt or use a normal, non-elevated app, then capture a new screenshot. Do not replay this action.");
    }
    static INPUT KeyInput(int code, bool up, bool unicode) {
        uint extended = !unicode && new[] { 33, 34, 35, 36, 37, 38, 39, 40, 44, 45, 46, 91 }.Contains(code) ? 1u : 0u;
        return new INPUT { type = 1, value = new INPUTUNION { keyboard = new KEYBDINPUT {
            key = unicode ? (ushort)0 : (ushort)code, scan = unicode ? (ushort)code : (ushort)0,
            flags = (up ? 2u : 0u) | (unicode ? 4u : extended) } } };
    }
    static INPUT ButtonInput(int button, bool up) {
        uint[] downs = { 2, 8, 32, 128, 128 }, ups = { 4, 16, 64, 256, 256 };
        return new INPUT { type = 0, value = new INPUTUNION { mouse = new MOUSEINPUT {
            flags = up ? ups[button] : downs[button], mouseData = button >= 3 ? (uint)(button - 2) : 0 } } };
    }
    static void ReportHeld() { Console.WriteLine(Json.Serialize(new { releases = Held.ToArray() })); Console.Out.Flush(); }
    static void Down(string kind, int code) {
        EnsureInputContext();
        var release = new Release { kind = kind, code = code };
        Held.Add(release); ReportHeld();
        Send(kind == "mouse" ? ButtonInput(code, false) : KeyInput(code, false, kind == "unicode"));
    }
    static void Up(Release release) {
        Send(release.kind == "mouse" ? ButtonInput(release.code, true) : KeyInput(release.code, true, release.kind == "unicode"));
        Held.Remove(release); ReportHeld();
    }
    static void ReleaseAll() {
        Exception failure = null;
        foreach (Release release in Held.ToArray().Reverse()) { try { Up(release); } catch (Exception error) { failure = error; } }
        if (failure != null) throw new InvalidOperationException("Windows could not release held input. Release the physical keys and mouse buttons before continuing.", failure);
    }
    static void Move(Point point) {
        EnsureInputContext();
        int x = GetSystemMetrics(76), y = GetSystemMetrics(77), width = GetSystemMetrics(78), height = GetSystemMetrics(79);
        Require(width > 0 && height > 0 && point.x >= x && point.x < (long)x + width && point.y >= y && point.y < (long)y + height,
            "Windows virtual desktop geometry changed. Capture a new screenshot.");
        int dx = (int)Math.Max(0, Math.Min(65535, Math.Floor((point.x - x + 0.5) * 65536 / width)));
        int dy = (int)Math.Max(0, Math.Min(65535, Math.Floor((point.y - y + 0.5) * 65536 / height)));
        Send(new INPUT { type = 0, value = new INPUTUNION { mouse = new MOUSEINPUT { dx = dx, dy = dy, flags = 0xC001 } } });
    }
    static void Wheel(int delta, bool horizontal) {
        if (delta == 0) return;
        EnsureInputContext();
        // SendInput exposes wheel units; the configured Windows scroll speed
        // determines the final pixel distance. Positive model Y means down.
        Send(new INPUT { type = 0, value = new INPUTUNION { mouse = new MOUSEINPUT { flags = horizontal ? 0x1000u : 0x800u, mouseData = unchecked((uint)delta) } } });
    }
    static void Execute(Request request) {
        Require(request != null && request.displayId >= 0 && request.displayId <= 9007199254740991 && request.action != null, "Invalid Windows desktop action.");
        expectedFocus = request.focus; expectedBounds = request.bounds;
        FocusWindow(expectedFocus); EnsureInputContext();
        ActionData action = request.action;
        Point location = null; Point[] points = null;
        Key[] modifiers = action.modifiers ?? new Key[0];
        Require(modifiers.Length <= 4 && modifiers.All(Modifier) && modifiers.Select(k => k.code).Distinct().Count() == modifiers.Length, "Invalid Windows desktop pointer modifiers.");
        switch (action.type) {
        case "click":
            location = ValidatePoint(action.x, action.y, expectedBounds);
            Require(action.button.HasValue && action.button >= 0 && action.button <= 4 && (action.count == 1 || action.count == 2), "Invalid Windows desktop click."); break;
        case "move": location = ValidatePoint(action.x, action.y, expectedBounds); Require(modifiers.Length == 0, "Invalid Windows mouse move modifiers."); break;
        case "scroll":
            location = ValidatePoint(action.x, action.y, expectedBounds);
            Require(action.scrollX.HasValue && action.scrollY.HasValue && Math.Abs((long)action.scrollX.Value) <= 10000 && Math.Abs((long)action.scrollY.Value) <= 10000, "Invalid Windows desktop scroll."); break;
        case "drag":
            Require(action.path != null && action.path.Length >= 2 && action.path.Length <= 128 && action.path.All(p => p != null), "Invalid Windows desktop drag.");
            points = action.path.Select(p => ValidatePoint(p.x, p.y, expectedBounds)).ToArray(); break;
        case "type": Require(action.text != null && action.text.Length <= 32768 && modifiers.Length == 0, "Invalid Windows desktop text."); break;
        case "keypress":
            Require(action.keys != null && action.keys.Length >= 1 && action.keys.Length <= 8 && modifiers.Length == 0
                && action.keys.All(k => k != null && k.flag == 0 && AllowedKey(k.code)) && action.keys.Select(k => k.code).Distinct().Count() == action.keys.Length, "Invalid Windows desktop keypress."); break;
        default: throw new InvalidOperationException("Unsupported Windows desktop action.");
        }
        // Do not release or combine with a user's physical held input.
        for (int key = 1; key <= 254; key++) Require((GetAsyncKeyState(key) & 0x8000) == 0, "Release physical keys and mouse buttons before allowing Windows desktop input.");
        try {
            foreach (Key key in modifiers) Down("key", key.code);
            switch (action.type) {
            case "move": Move(location); break;
            case "click":
                Move(location);
                for (int click = 0; click < action.count.Value; click++) {
                    Down("mouse", action.button.Value); Pause(35); Up(Held.Last());
                    if (click + 1 < action.count.Value) Pause(75);
                }
                break;
            case "drag":
                Move(points[0]); Down("mouse", 0);
                foreach (Point point in points.Skip(1)) { Pause(15); Move(point); }
                Up(Held.Last()); break;
            case "scroll": Move(location); Wheel(-action.scrollY.Value, false); Wheel(action.scrollX.Value, true); break;
            case "keypress":
                foreach (Key key in action.keys) { Down("key", key.code); Pause(15); }
                Pause(25); break;
            case "type":
                foreach (char unit in action.text) { Down("unicode", unit); Up(Held.Last()); }
                break;
            }
            CheckCancelled();
        } finally { ReleaseAll(); }
    }
    static void CleanupHeld(Cleanup request) {
        EnsureDesktop();
        Require(request != null && request.releases != null && request.releases.Length <= 16 && request.releases.All(r => r != null &&
            ((r.kind == "key" && AllowedKey(r.code)) || (r.kind == "mouse" && r.code >= 0 && r.code <= 4) || (r.kind == "unicode" && r.code >= 0 && r.code <= 65535))), "Invalid Windows input cleanup.");
        Held.AddRange(request.releases); ReleaseAll();
    }
    public static int Main(string[] args) {
        Console.InputEncoding = new UTF8Encoding(false); Console.OutputEncoding = new UTF8Encoding(false);
        try {
            Require(args.Length == 2 && Int32.TryParse(args[1], out ownerPid) && ownerPid > 0, "Invalid Windows desktop helper operation.");
            try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (EntryPointNotFoundException) { SetProcessDPIAware(); }
            if (args[0] == "frontmost") { Console.WriteLine(Json.Serialize(Frontmost())); return 0; }
            Require(args[0] == "restore" || args[0] == "execute" || args[0] == "release-held", "Unsupported Windows desktop helper operation.");
            string input = ReadLineBounded();
            Require(input != null, "Missing Windows desktop action input.");
            var cancellation = new Thread(delegate() {
                try { while (true) { string line = ReadLineBounded(); if (line == null || line == "cancel") { cancelled = true; break; } } }
                catch { cancelled = true; }
            }) { IsBackground = true };
            cancellation.Start();
            if (args[0] == "restore") Restore(Json.Deserialize<Focus>(input));
            else if (args[0] == "release-held") CleanupHeld(Json.Deserialize<Cleanup>(input));
            else Execute(Json.Deserialize<Request>(input));
            Console.WriteLine("{\"ok\":true}"); Console.Out.Flush(); return 0;
        } catch (Exception error) {
            Console.Error.WriteLine(error is InvalidOperationException ? error.Message : "Windows desktop control could not access the approved app or interactive desktop. Capture a new screenshot. Do not replay the action.");
            return 1;
        }
    }
}
`;

interface HeldRelease { readonly kind: "key" | "mouse" | "unicode"; readonly code: number }
interface ProcessOptions {
  readonly input?: string;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
  readonly interactive?: boolean;
}
class WindowsHelperFailure extends Error {
  constructor(message: string, readonly held: readonly HeldRelease[]) { super(message); }
}
/** Abort through stdin so Windows TerminateProcess cannot strand held inputs. */
function runProcess(file: string, args: readonly string[], options: ProcessOptions): Promise<string> {
  options.signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(file, [...args], { stdio: ["pipe", "pipe", "pipe"], shell: false, windowsHide: true });
    let stdout = "";
    let stderr = "";
    let pending = "";
    let outputLength = 0;
    let held: readonly HeldRelease[] = [];
    let stopped: Error | undefined;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;
    const stop = (error: Error) => {
      if (stopped != null || settled) return;
      stopped = error;
      if (options.interactive === true) child.stdin.write("cancel\n");
      else child.kill(); // Compiler preparation has no input to release.
      killTimer = setTimeout(() => child.kill(), 3_000);
      killTimer.unref();
    };
    const onAbort = () => stop(new Error("Windows desktop action cancelled. It may have partially executed; do not replay it."));
    const timeout = setTimeout(() => stop(new Error("Windows desktop action timed out. It may have partially executed; do not replay it.")), options.timeoutMs);
    timeout.unref();
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (killTimer != null) clearTimeout(killTimer);
      options.signal?.removeEventListener("abort", onAbort);
      child.stdin.destroy();
      if (error != null) reject(new WindowsHelperFailure(error.message, held));
      else resolve(stdout);
    };
    child.stdout.on("data", (chunk: Buffer) => {
      const value = chunk.toString("utf8");
      outputLength += value.length;
      pending += value;
      if (outputLength + stderr.length > 8_000_000) { stop(new Error("Windows desktop helper output exceeded its limit.")); return; }
      while (pending.includes("\n")) {
        const index = pending.indexOf("\n");
        const line = pending.slice(0, index).trim();
        pending = pending.slice(index + 1);
        let update: unknown;
        try { update = JSON.parse(line); } catch { /* Compiler stdout is ordinary text. */ }
        if (update != null && typeof update === "object" && "releases" in update && Array.isArray(update.releases)) {
          const releases = update.releases as HeldRelease[];
          if (releases.length > 16 || releases.some(release => release == null || !["key", "mouse", "unicode"].includes(release.kind)
            || !Number.isSafeInteger(release.code) || release.code < 0 || release.code > (release.kind === "unicode" ? 65535 : release.kind === "mouse" ? 4 : 254))) {
            stop(new Error("Windows desktop helper returned invalid held-input state."));
          } else held = releases.map(release => ({ kind: release.kind, code: release.code }));
        } else stdout += `${line}\n`;
      }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
      if (stderr.length > 256_000) stop(new Error("Windows desktop helper output exceeded its limit."));
    });
    child.once("error", error => finish(error));
    child.once("close", code => {
      if (pending.trim().length > 0) stdout += pending;
      finish(stopped ?? (code === 0 && held.length === 0 ? undefined : new Error(stderr.trim().slice(0, 4_000) || "Windows desktop helper failed. Do not replay the action.")));
    });
    child.stdin.on("error", (error: NodeJS.ErrnoException) => { if (error.code !== "EPIPE") stop(error); });
    options.signal?.addEventListener("abort", onAbort, { once: true });
    if (options.input != null) child.stdin.write(`${options.input}\n`);
    if (options.interactive !== true) child.stdin.end();
    if (options.signal?.aborted) onAbort();
  });
}

const helperByDirectory = new Map<string, Promise<string>>();
async function compileHelper(directory: string): Promise<string> {
  if (process.platform !== "win32") throw new Error("Windows desktop control is only available on a Windows host.");
  const systemRoot = process.env.SystemRoot ?? process.env.WINDIR;
  if (systemRoot == null || !path.win32.isAbsolute(systemRoot)) throw new Error("Could not locate Windows's installed .NET Framework compiler. Use the isolated computer.");
  const compilers = ["Framework64", "Framework"].map(folder => path.join(systemRoot, "Microsoft.NET", folder, "v4.0.30319", "csc.exe"));
  let compiler: string | undefined;
  for (const candidate of compilers) { try { await access(candidate); compiler = candidate; break; } catch { /* Try the other installed architecture. */ } }
  if (compiler == null) throw new Error("Windows desktop control requires the installed .NET Framework 4 compiler. Use the isolated computer if it is unavailable.");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const hash = createHash("sha256").update(WINDOWS_COMPUTER_HELPER_SOURCE).digest("hex").slice(0, 16);
  const temporary = await mkdtemp(path.join(directory, `windows-${hash}-`));
  const source = path.join(temporary, "computer-input.cs");
  const binary = path.join(temporary, "computer-input.exe");
  try {
    await writeFile(source, WINDOWS_COMPUTER_HELPER_SOURCE, { mode: 0o600 });
    await runProcess(compiler, ["/nologo", "/target:exe", "/platform:anycpu", "/optimize+", "/reference:System.Web.Extensions.dll", `/out:${binary}`, source], { timeoutMs: 30_000 });
    return binary;
  } catch (error) {
    await rm(temporary, { recursive: true, force: true });
    throw new Error(`Could not prepare Windows desktop control with the installed .NET Framework compiler. ${error instanceof Error ? error.message : "Compiler unavailable."}`);
  }
}
async function helperPath(directory: string, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  let helper = helperByDirectory.get(directory);
  if (helper == null) {
    helper = compileHelper(directory);
    helperByDirectory.set(directory, helper);
    void helper.catch(() => helperByDirectory.delete(directory));
  }
  if (signal == null) return await helper;
  return await new Promise<string>((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new Error("Windows desktop preparation cancelled."));
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    void helper!.then(result => { signal.removeEventListener("abort", abort); resolve(result); }, error => { signal.removeEventListener("abort", abort); reject(error); });
  });
}
async function runHelper(file: string, operation: "frontmost" | "restore" | "execute", input: unknown, signal?: AbortSignal): Promise<string> {
  const encoded = input == null ? undefined : JSON.stringify(input);
  if (encoded != null && Buffer.byteLength(encoded, "utf8") > 196_608) throw new Error("Windows desktop action input is too large.");
  try {
    return await runProcess(file, [operation, String(process.pid)], {
      ...(encoded == null ? {} : { input: encoded }), interactive: operation !== "frontmost",
      timeoutMs: operation === "execute" ? 20_000 : 5_000, ...(signal == null ? {} : { signal }),
    });
  } catch (error) {
    // Release only the exact keys/buttons the fixed helper reported. This is
    // cleanup after a crash/forced stop, never a replay of the original action.
    if (error instanceof WindowsHelperFailure && error.held.length > 0) {
      try {
        await runProcess(file, ["release-held", String(process.pid)], { input: JSON.stringify({ releases: error.held }), interactive: true, timeoutMs: 5_000 });
      } catch {
        throw new Error(`${error.message} Windows could not finish input cleanup. Release the physical keys and mouse buttons before continuing.`);
      }
    }
    throw error;
  }
}

/** Identity/desktop lookup only; never captures, restores focus, or posts input. */
export async function queryWindowsDesktopFrontmost(directory: string, signal?: AbortSignal): Promise<WindowsDesktopFocus> {
  const result = await runHelper(await helperPath(directory, signal), "frontmost", undefined, signal);
  let focus: unknown;
  try { focus = JSON.parse(result.trim()); } catch { throw new Error("Windows desktop helper returned an invalid foreground window."); }
  return parseWindowsDesktopFocus(focus);
}
/** The approval UI may steal focus; restore the exact approved window afterward. */
export async function restoreWindowsDesktopFrontmost(focus: WindowsDesktopFocus, directory: string, signal?: AbortSignal): Promise<void> {
  const validated = parseWindowsDesktopFocus(focus);
  const result = await runHelper(await helperPath(directory, signal), "restore", validated, signal);
  if (result.trim() !== '{"ok":true}') throw new Error("Could not restore the approved Windows desktop window. Do not replay the action.");
}
/** Posts this single validated action once, waiting for held-input cleanup. */
export async function executeWindowsDesktopNative(request: WindowsDesktopNativeRequest, directory: string, signal?: AbortSignal): Promise<void> {
  parseWindowsDesktopFocus(request.focus);
  const result = await runHelper(await helperPath(directory, signal), "execute", request, signal);
  if (result.trim() !== '{"ok":true}') throw new Error("Windows desktop helper returned an invalid result. Do not replay the action.");
}
