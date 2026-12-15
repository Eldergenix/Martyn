import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  parseOpenAIComputerActions,
  type OpenAIComputerAction,
  type OpenAIComputerScreenshot,
} from "../../shared/openai-computer-use.js";
import {
  executeLocalDesktopNative,
  queryLocalDesktopFrontmost,
  restoreLocalDesktopFrontmost,
  type LocalDesktopBounds,
  type LocalDesktopNativeAction,
  type LocalDesktopNativeRequest,
} from "./local-desktop-native.js";
import {
  executeWindowsDesktopNative,
  parseWindowsDesktopFocus,
  queryWindowsDesktopFrontmost,
  restoreWindowsDesktopFrontmost,
  type WindowsDesktopFocus,
  type WindowsDesktopNativeRequest,
} from "./local-desktop-windows-native.js";

type DesktopFocus = number | WindowsDesktopFocus;

interface DesktopDisplay {
  readonly id: number;
  readonly bounds: LocalDesktopBounds;
  readonly scaleFactor: number;
  readonly rotation: number;
}
interface CaptureSource {
  readonly display_id: string;
  readonly thumbnail: {
    isEmpty(): boolean;
    toPNG(options?: { readonly scaleFactor: number }): Buffer;
  };
}

/** Narrow ports allow tests to exercise geometry and permissions without input. */
export interface LocalDesktopElectron {
  readonly app: { whenReady(): Promise<unknown>; getPath(name: "userData"): string };
  readonly desktopCapturer: {
    getSources(options: {
      readonly types: ("screen")[];
      readonly thumbnailSize: { readonly width: number; readonly height: number };
      readonly fetchWindowIcons: boolean;
    }): Promise<readonly CaptureSource[]>;
  };
  readonly screen: {
    getPrimaryDisplay(): DesktopDisplay;
    getAllDisplays(): readonly DesktopDisplay[];
    /** Windows maps Electron DIPs to the OS's physical monitor rectangle. */
    dipToScreenRect?(window: null, rect: LocalDesktopBounds): LocalDesktopBounds;
  };
  readonly systemPreferences: {
    getMediaAccessStatus(type: "screen"): string;
    isTrustedAccessibilityClient(prompt: boolean): boolean;
  };
}
export interface LocalDesktopComputerOptions {
  /** Defaults to the primary display; screenshot coordinates are display-local. */
  readonly displayId?: number;
  readonly dependencies?: {
    readonly platform?: NodeJS.Platform;
    readonly electron?: LocalDesktopElectron;
    readonly executeInput?: (request: LocalDesktopNativeRequest | WindowsDesktopNativeRequest, signal?: AbortSignal) => Promise<void>;
    readonly wait?: (milliseconds: number, signal?: AbortSignal) => Promise<void>;
    readonly getFrontmostApp?: (signal?: AbortSignal) => Promise<DesktopFocus>;
    readonly restoreFrontmostApp?: (identity: DesktopFocus, signal?: AbortSignal) => Promise<void>;
  };
}

interface CapturedFrame {
  readonly display: DesktopDisplay;
  readonly width: number;
  readonly height: number;
  readonly frontmost: DesktopFocus;
  readonly nativeBounds: LocalDesktopBounds;
}

const CAPTURE_MAX_EDGE = 2_048;
const CAPTURE_MAX_BYTES = 8_000_000;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const SCREEN_PERMISSION_MESSAGE = "macOS Screen Recording permission is required for Praxa desktop capture. Enable Praxa in System Settings > Privacy & Security > Screen & System Audio Recording, then restart the app if macOS requests it.";
const ACCESSIBILITY_PERMISSION_MESSAGE = "macOS Accessibility permission is required for Praxa desktop control. Enable Praxa in System Settings > Privacy & Security > Accessibility, then capture a new screenshot.";

function copyDisplay(display: DesktopDisplay, platform: NodeJS.Platform): DesktopDisplay {
  if (!Number.isSafeInteger(display.id) || display.id < 0 || display.id > (platform === "win32" ? Number.MAX_SAFE_INTEGER : 0xffff_ffff)
    || !Number.isFinite(display.scaleFactor) || display.scaleFactor <= 0 || display.scaleFactor > 8
    || !Number.isFinite(display.rotation)
    || [display.bounds.x, display.bounds.y, display.bounds.width, display.bounds.height].some(value => !Number.isFinite(value))
    || display.bounds.width <= 0 || display.bounds.height <= 0) {
    throw new Error("The selected desktop display has invalid geometry.");
  }
  return { id: display.id, bounds: { ...display.bounds }, scaleFactor: display.scaleFactor, rotation: display.rotation };
}
function sameDisplay(left: DesktopDisplay, right: DesktopDisplay): boolean {
  return left.id === right.id && left.scaleFactor === right.scaleFactor && left.rotation === right.rotation
    && left.bounds.x === right.bounds.x && left.bounds.y === right.bounds.y
    && left.bounds.width === right.bounds.width && left.bounds.height === right.bounds.height;
}
function pngDimensions(png: Buffer): { width: number; height: number } {
  if (png.length < 33 || png.length > CAPTURE_MAX_BYTES || !png.subarray(0, 8).equals(PNG_SIGNATURE)
    || png.readUInt32BE(8) !== 13 || png.toString("ascii", 12, 16) !== "IHDR") {
    throw new Error("Desktop capture did not return a usable PNG screenshot.");
  }
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  if (width === 0 || height === 0 || width > 16_384 || height > 16_384 || width * height > 16_777_216) {
    throw new Error("Desktop screenshot dimensions exceed the capture limit.");
  }
  return { width, height };
}

type NativeKey = { readonly code: number; readonly flag: number };
const SHIFT: NativeKey = { code: 56, flag: 1 << 17 };
const CONTROL: NativeKey = { code: 59, flag: 1 << 18 };
const OPTION: NativeKey = { code: 58, flag: 1 << 19 };
const COMMAND: NativeKey = { code: 55, flag: 1 << 20 };
const MODIFIERS: Readonly<Record<string, NativeKey>> = {
  SHIFT, CONTROL, CTRL: CONTROL, ALT: OPTION, OPTION,
  CMD: COMMAND, COMMAND, META: COMMAND, SUPER: COMMAND, WIN: COMMAND, WINDOWS: COMMAND,
};
// Carbon's standard macOS virtual key codes. Unicode typing does not use this
// layout map; letter/punctuation shortcuts use the standard ANSI key positions.
const KEY_CODES: Readonly<Record<string, number>> = {
  A: 0, S: 1, D: 2, F: 3, H: 4, G: 5, Z: 6, X: 7, C: 8, V: 9, B: 11,
  Q: 12, W: 13, E: 14, R: 15, Y: 16, T: 17,
  "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24,
  "9": 25, "7": 26, "-": 27, "8": 28, "0": 29, "]": 30, O: 31, U: 32,
  "[": 33, I: 34, P: 35, L: 37, J: 38, "'": 39, K: 40, ";": 41,
  "\\": 42, ",": 43, "/": 44, N: 45, M: 46, ".": 47, "`": 50,
  ENTER: 36, RETURN: 36, TAB: 48, SPACE: 49, SPACEBAR: 49,
  BACKSPACE: 51, ESC: 53, ESCAPE: 53, DELETE: 117, DEL: 117,
  HOME: 115, END: 119, PAGEUP: 116, PGUP: 116, PAGEDOWN: 121, PGDN: 121,
  LEFT: 123, ARROWLEFT: 123, RIGHT: 124, ARROWRIGHT: 124,
  DOWN: 125, ARROWDOWN: 125, UP: 126, ARROWUP: 126,
  F1: 122, F2: 120, F3: 99, F4: 118, F5: 96, F6: 97, F7: 98, F8: 100,
  F9: 101, F10: 109, F11: 103, F12: 111, F13: 105, F14: 107, F15: 113,
  F16: 106, F17: 64, F18: 79, F19: 80, F20: 90,
};
const SHIFTED_CHARACTERS: Readonly<Record<string, string>> = {
  "!": "1", "@": "2", "#": "3", "$": "4", "%": "5", "^": "6", "&": "7", "*": "8",
  "(": "9", ")": "0", "_": "-", "+": "=", "{": "[", "}": "]", "|": "\\", ":": ";", '"': "'", "<": ",", ">": ".", "?": "/", "~": "`",
};
function keyName(raw: string): string {
  return raw === " " ? "SPACE" : raw.trim().toUpperCase().replaceAll("_", "").replaceAll("-", "");
}
const WINDOWS_MODIFIERS: Readonly<Record<string, NativeKey>> = {
  SHIFT: { code: 0x10, flag: 0 }, CONTROL: { code: 0x11, flag: 0 }, CTRL: { code: 0x11, flag: 0 },
  ALT: { code: 0x12, flag: 0 }, OPTION: { code: 0x12, flag: 0 },
  CMD: { code: 0x5b, flag: 0 }, COMMAND: { code: 0x5b, flag: 0 }, META: { code: 0x5b, flag: 0 },
  SUPER: { code: 0x5b, flag: 0 }, WIN: { code: 0x5b, flag: 0 }, WINDOWS: { code: 0x5b, flag: 0 },
};
// Windows virtual keys; typed text uses KEYEVENTF_UNICODE in the native helper.
const WINDOWS_KEY_CODES: Readonly<Record<string, number>> = {
  ...Object.fromEntries(Array.from({ length: 26 }, (_, index) => [String.fromCharCode(65 + index), 65 + index])),
  ...Object.fromEntries(Array.from({ length: 10 }, (_, index) => [String(index), 48 + index])),
  ...Object.fromEntries(Array.from({ length: 24 }, (_, index) => [`F${index + 1}`, 0x70 + index])),
  ENTER: 0x0d, RETURN: 0x0d, TAB: 0x09, SPACE: 0x20, SPACEBAR: 0x20,
  BACKSPACE: 0x08, ESC: 0x1b, ESCAPE: 0x1b, DELETE: 0x2e, DEL: 0x2e,
  INSERT: 0x2d, INS: 0x2d, HOME: 0x24, END: 0x23, PAGEUP: 0x21, PGUP: 0x21,
  PAGEDOWN: 0x22, PGDN: 0x22, LEFT: 0x25, ARROWLEFT: 0x25, RIGHT: 0x27, ARROWRIGHT: 0x27,
  DOWN: 0x28, ARROWDOWN: 0x28, UP: 0x26, ARROWUP: 0x26,
  CAPSLOCK: 0x14, NUMLOCK: 0x90, SCROLLLOCK: 0x91, PRINTSCREEN: 0x2c, PAUSE: 0x13,
  ";": 0xba, "=": 0xbb, ",": 0xbc, "-": 0xbd, ".": 0xbe, "/": 0xbf,
  "`": 0xc0, "[": 0xdb, "\\": 0xdc, "]": 0xdd, "'": 0xde,
};
function nativeKeys(keys: readonly string[], onlyModifiers = false, platform: NodeJS.Platform = "darwin"): NativeKey[] {
  const modifierMap = platform === "win32" ? WINDOWS_MODIFIERS : MODIFIERS;
  const codeMap = platform === "win32" ? WINDOWS_KEY_CODES : KEY_CODES;
  const shift = modifierMap.SHIFT!;
  const modifiers: NativeKey[] = [];
  const regular: NativeKey[] = [];
  for (const raw of keys) {
    const name = keyName(raw);
    const modifier = modifierMap[name];
    if (modifier != null) {
      if (modifiers.some(key => key.code === modifier.code)) throw new Error(`Duplicate desktop modifier: ${raw}.`);
      modifiers.push(modifier);
      continue;
    }
    if (onlyModifiers) throw new Error(`Unsupported desktop pointer modifier: ${raw}.`);
    const shifted = SHIFTED_CHARACTERS[raw];
    if (shifted != null && !modifiers.some(key => key.code === shift.code)) modifiers.push(shift);
    const code = codeMap[shifted ?? (raw === " " ? "SPACE" : raw.length === 1 ? raw.toUpperCase() : name)];
    if (code == null) throw new Error(`Unsupported ${platform === "win32" ? "Windows" : "macOS"} desktop key: ${raw}.`);
    if (regular.some(key => key.code === code)) throw new Error(`Duplicate desktop key: ${raw}.`);
    regular.push({ code, flag: 0 });
  }
  const result = [...modifiers, ...regular];
  if (result.length > 8) throw new Error("Desktop keypress has too many keys.");
  return result;
}

function nativeAction(action: OpenAIComputerAction, frame: CapturedFrame, platform: NodeJS.Platform): LocalDesktopNativeAction | undefined {
  const point = (value: { readonly x: number; readonly y: number }) => {
    if (value.x < 0 || value.x >= frame.width || value.y < 0 || value.y >= frame.height) {
      throw new Error("Computer action coordinates are outside the last desktop screenshot.");
    }
    // Thumbnail dimensions can differ from the requested size. Use the PNG's
    // exact pixels and native display coordinates, preserving negative origins.
    return {
      x: frame.nativeBounds.x + value.x * frame.nativeBounds.width / frame.width,
      y: frame.nativeBounds.y + value.y * frame.nativeBounds.height / frame.height,
    };
  };
  const modifiers = "keys" in action && action.type !== "keypress" && action.keys != null
    ? { modifiers: nativeKeys(action.keys, true, platform) } : {};
  switch (action.type) {
    case "click": return { type: "click", ...point(action), button: { left: 0, right: 1, wheel: 2, back: 3, forward: 4 }[action.button], count: 1, ...modifiers };
    case "double_click": return { type: "click", ...point(action), button: 0, count: 2, ...modifiers };
    case "move": return { type: "move", ...point(action) };
    case "drag": return { type: "drag", path: action.path.map(point), ...modifiers };
    case "scroll": {
      const scrollX = Math.round(action.scroll_x * frame.nativeBounds.width / frame.width);
      const scrollY = Math.round(action.scroll_y * frame.nativeBounds.height / frame.height);
      if (Math.abs(scrollX) > 10_000 || Math.abs(scrollY) > 10_000) throw new Error("Desktop scroll exceeds the native input limit.");
      return { type: "scroll", ...point(action), scrollX, scrollY, ...modifiers };
    }
    case "type": return { type: "type", text: action.text };
    case "keypress": return { type: "keypress", keys: nativeKeys(action.keys, false, platform) };
    case "wait": case "screenshot": return undefined;
  }
}

/** Main-process backend. The caller must authorize captures and input beforehand. */
export function createLocalDesktopComputer(options: LocalDesktopComputerOptions = {}) {
  const dependencies = options.dependencies ?? {};
  const platform = dependencies.platform ?? process.platform;
  let electronPromise: Promise<LocalDesktopElectron> | undefined;
  let frame: CapturedFrame | undefined;
  let executing = false;
  let preparing = false;
  let prepared: { readonly focus: DesktopFocus; readonly actions: string } | undefined;
  const getElectron = async () => {
    electronPromise ??= dependencies.electron == null
      ? import("electron").then(({ app, desktopCapturer, screen, systemPreferences }) => ({ app, desktopCapturer, screen, systemPreferences }))
      : Promise.resolve(dependencies.electron);
    const electron = await electronPromise;
    await electron.app.whenReady();
    return electron;
  };
  const selectedDisplay = (electron: LocalDesktopElectron, selectedId = options.displayId) => {
    const display = selectedId == null ? electron.screen.getPrimaryDisplay()
      : electron.screen.getAllDisplays().find(candidate => candidate.id === selectedId);
    if (display == null) throw new Error("The selected desktop display is unavailable. Capture a new screenshot.");
    return copyDisplay(display, platform);
  };
  const helperDirectory = (electron: LocalDesktopElectron) => path.join(electron.app.getPath("userData"), "computer-use-native");
  const nativeBounds = (electron: LocalDesktopElectron, display: DesktopDisplay): LocalDesktopBounds => {
    if (platform !== "win32") return { ...display.bounds };
    if (electron.screen.dipToScreenRect == null) throw new Error("Windows desktop control requires Electron's physical display geometry. Use the isolated computer until the desktop app is updated.");
    const bounds = electron.screen.dipToScreenRect(null, display.bounds);
    if ([bounds.x, bounds.y, bounds.width, bounds.height].some(value => !Number.isSafeInteger(value) || Math.abs(value) > 1_000_000) || bounds.width <= 0 || bounds.height <= 0) {
      throw new Error("Windows desktop display has invalid physical geometry. Capture a new screenshot.");
    }
    return { ...bounds };
  };
  const sameBounds = (left: LocalDesktopBounds, right: LocalDesktopBounds) => left.x === right.x && left.y === right.y && left.width === right.width && left.height === right.height;
  const sameFocus = (left: DesktopFocus, right: DesktopFocus) => typeof left === "number" || typeof right === "number"
    ? left === right : left.pid === right.pid && left.windowHandle === right.windowHandle && left.processStartedAt === right.processStartedAt && left.sessionId === right.sessionId;
  const frontmostApp = async (electron: LocalDesktopElectron, signal?: AbortSignal): Promise<DesktopFocus> => {
    signal?.throwIfAborted();
    const identity = dependencies.getFrontmostApp == null
      ? platform === "win32" ? await queryWindowsDesktopFrontmost(helperDirectory(electron), signal)
        : await queryLocalDesktopFrontmost(helperDirectory(electron), signal)
      : await dependencies.getFrontmostApp(signal);
    const valid = platform === "win32" ? parseWindowsDesktopFocus(identity) : identity;
    if (platform !== "win32" && (typeof valid !== "number" || !Number.isSafeInteger(valid) || valid <= 0 || valid > 0x7fff_ffff)) throw new Error("Could not identify the frontmost desktop app.");
    signal?.throwIfAborted();
    return valid;
  };
  const validateActions = (actions: readonly OpenAIComputerAction[]) => {
    const validated = actions.length === 0 ? [{ type: "screenshot" } as const] : parseOpenAIComputerActions(actions);
    for (const action of validated) {
      if (action.type === "keypress") nativeKeys(action.keys, false, platform);
      else if ("keys" in action && action.keys != null) nativeKeys(action.keys, true, platform);
    }
    return validated;
  };
  const capture = async (electron: LocalDesktopElectron, signal?: AbortSignal): Promise<OpenAIComputerScreenshot> => {
    signal?.throwIfAborted();
    const before = selectedDisplay(electron, frame?.display.id ?? options.displayId);
    const physicalBefore = nativeBounds(electron, before);
    const appBefore = await frontmostApp(electron, signal);
    const status = platform === "darwin" ? electron.systemPreferences.getMediaAccessStatus("screen") : "granted";
    if (status === "denied" || status === "restricted") throw new Error(SCREEN_PERMISSION_MESSAGE);
    const physicalWidth = platform === "win32" ? physicalBefore.width : Math.round(before.bounds.width * before.scaleFactor);
    const physicalHeight = platform === "win32" ? physicalBefore.height : Math.round(before.bounds.height * before.scaleFactor);
    const ratio = Math.min(1, CAPTURE_MAX_EDGE / Math.max(physicalWidth, physicalHeight));
    // getSources invokes the normal macOS capture prompt when undetermined.
    const sources = await electron.desktopCapturer.getSources({
      types: ["screen"], fetchWindowIcons: false,
      thumbnailSize: { width: Math.max(1, Math.round(physicalWidth * ratio)), height: Math.max(1, Math.round(physicalHeight * ratio)) },
    });
    signal?.throwIfAborted();
    if (platform === "darwin" && electron.systemPreferences.getMediaAccessStatus("screen") !== "granted") throw new Error(SCREEN_PERMISSION_MESSAGE);
    const after = selectedDisplay(electron, before.id);
    if (!sameDisplay(before, after) || !sameBounds(physicalBefore, nativeBounds(electron, after))) throw new Error("Desktop display geometry changed during capture. Capture a new screenshot.");
    const appAfter = await frontmostApp(electron, signal);
    if (!sameFocus(appBefore, appAfter)) throw new Error("Desktop focus changed during capture. Capture a new screenshot.");
    const source = sources.find(candidate => candidate.display_id === String(before.id));
    if (source == null || source.thumbnail.isEmpty()) throw new Error("The selected desktop display did not return a screenshot.");
    const png = source.thumbnail.toPNG({ scaleFactor: 1 });
    const dimensions = pngDimensions(png);
    if (Math.abs(dimensions.width - dimensions.height * physicalBefore.width / physicalBefore.height) > 2) {
      throw new Error("Desktop screenshot aspect ratio does not match the selected display.");
    }
    frame = { display: before, nativeBounds: physicalBefore, ...dimensions, frontmost: appAfter };
    return { imageUrl: `data:image/png;base64,${png.toString("base64")}`, ...dimensions, displayId: String(before.id) };
  };

  return {
    /** Read-only identity lookup before the approval UI; never prompts or captures. */
    async prepareApproval(actions: readonly OpenAIComputerAction[], signal?: AbortSignal): Promise<{ readonly scopeId: string }> {
      if (platform !== "darwin" && platform !== "win32") throw new Error("Local desktop computer use supports macOS and Windows. Use the isolated computer on this platform.");
      if (executing || preparing) throw new Error("Local desktop computer use is already executing an action.");
      const validated = validateActions(actions);
      signal?.throwIfAborted();
      prepared = undefined;
      preparing = true;
      try {
        const electron = await getElectron();
        const focus = await frontmostApp(electron, signal);
        const display = selectedDisplay(electron, frame?.display.id ?? options.displayId);
        const physicalBounds = nativeBounds(electron, display);
        const hasInput = validated.some(action => action.type !== "screenshot" && action.type !== "wait");
        if (hasInput) {
          if (frame == null) throw new Error("Capture an approved desktop screenshot before taking physical desktop actions.");
          if (!sameFocus(frame.frontmost, focus)) throw new Error("The frontmost desktop app changed since the last screenshot. Capture a new approved screenshot before taking another action.");
          for (const action of validated) nativeAction(action, frame, platform);
        }
        prepared = { focus, actions: JSON.stringify(validated) };
        // Bind consent to the app (and exact Windows window), monitor and geometry.
        return { scopeId: JSON.stringify({ platform, focus, display, physicalBounds }) };
      } catch (error) {
        frame = undefined;
        throw error;
      } finally {
        preparing = false;
      }
    },
    async execute(actions: readonly OpenAIComputerAction[], signal?: AbortSignal): Promise<OpenAIComputerScreenshot> {
      if (platform !== "darwin" && platform !== "win32") throw new Error("Local desktop computer use supports macOS and Windows. Use the isolated computer on this platform.");
      if (executing || preparing) throw new Error("Local desktop computer use is already executing an action.");
      // parse validates the complete batch before anything is captured or posted.
      const validated = validateActions(actions);
      signal?.throwIfAborted();
      executing = true;
      const approvedContext = prepared;
      prepared = undefined;
      try {
        if (approvedContext == null || approvedContext.actions !== JSON.stringify(validated)) throw new Error("Prepare approval for these exact desktop actions before executing them.");
        const electron = await getElectron();
        if (dependencies.restoreFrontmostApp != null) await dependencies.restoreFrontmostApp(approvedContext.focus, signal);
        else if (platform === "win32") await restoreWindowsDesktopFrontmost(parseWindowsDesktopFocus(approvedContext.focus), helperDirectory(electron), signal);
        else await restoreLocalDesktopFrontmost(approvedContext.focus as number, helperDirectory(electron), signal);
        if (!sameFocus(await frontmostApp(electron, signal), approvedContext.focus)) throw new Error("Could not restore the desktop app from the approved screenshot. Capture a new screenshot.");
        // A new initial screenshot can replace old dimensions. Without one,
        // reject a bad coordinate anywhere in the batch before posting input.
        if (frame != null && validated[0]?.type !== "screenshot") for (const action of validated) nativeAction(action, frame, platform);
        let lastScreenshot: OpenAIComputerScreenshot | undefined;
        for (const action of validated) {
          signal?.throwIfAborted();
          if (action.type === "screenshot") {
            lastScreenshot = await capture(electron, signal);
            // A batch can start with its first capture. Check its remaining
            // coordinates before any following physical action is executed.
            for (const next of validated) nativeAction(next, frame!, platform);
            continue;
          }
          lastScreenshot = undefined;
          if (action.type === "wait") {
            if (dependencies.wait != null) await dependencies.wait(1_000, signal);
            else await delay(1_000, undefined, signal == null ? {} : { signal });
            continue;
          }
          const currentFrame = frame;
          if (currentFrame == null) throw new Error("Capture an approved desktop screenshot before taking physical desktop actions.");
          const currentDisplay = selectedDisplay(electron, currentFrame.display.id);
          if (!sameDisplay(currentFrame.display, currentDisplay) || !sameBounds(currentFrame.nativeBounds, nativeBounds(electron, currentDisplay))) throw new Error("Desktop display geometry changed. Capture a new screenshot before taking another action.");
          if (platform === "darwin" && !electron.systemPreferences.isTrustedAccessibilityClient(false)
            && !electron.systemPreferences.isTrustedAccessibilityClient(true)) throw new Error(ACCESSIBILITY_PERMISSION_MESSAGE);
          if (platform === "win32" && !sameFocus(await frontmostApp(electron, signal), currentFrame.frontmost)) throw new Error("Desktop focus changed. Capture a new approved screenshot before taking another action.");
          const native = nativeAction(action, currentFrame, platform)!;
          const request: LocalDesktopNativeRequest | WindowsDesktopNativeRequest = {
            displayId: currentFrame.display.id, bounds: currentFrame.nativeBounds, action: native,
            ...(platform === "win32" ? { focus: parseWindowsDesktopFocus(currentFrame.frontmost) } : {}),
          };
          if (dependencies.executeInput != null) await dependencies.executeInput(request, signal);
          else if (platform === "win32") await executeWindowsDesktopNative(request as WindowsDesktopNativeRequest, helperDirectory(electron), signal);
          else await executeLocalDesktopNative(request, helperDirectory(electron), signal);
        }
        return lastScreenshot ?? await capture(electron, signal);
      } catch (error) {
        // A failed/aborted action may have partly executed. Invalidate geometry;
        // only a separately approved fresh capture can allow another action.
        frame = undefined;
        throw error;
      } finally {
        executing = false;
      }
    },
  };
}
