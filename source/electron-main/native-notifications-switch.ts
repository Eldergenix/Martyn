import { createRequire } from "node:module";
import { join } from "node:path";
import {
  NATIVE_NOTIFICATIONS_SWITCH_CHANGED,
  NATIVE_NOTIFICATIONS_SWITCH_CHANNEL,
  type NativeNotificationsSwitchUpdate,
} from "../shared/native-notifications-switch.js";
import { assertTrustedCoordinatorPortRequester } from "./coordinator/coordinator-port-ipc-guard.js";

interface NativeSwitchModule {
  update(handle: Buffer, options: NativeNotificationsSwitchUpdate, onChanged: (checked: boolean) => void): boolean;
  remove(controlId: string): void;
}

export interface NativeNotificationsWindow {
  isDestroyed(): boolean;
  getNativeWindowHandle?(): Buffer;
  on(event: "closed", listener: () => void): unknown;
  removeListener?(event: "closed", listener: () => void): unknown;
  readonly webContents: {
    readonly mainFrame?: unknown;
    isDestroyed(): boolean;
    getZoomFactor(): number;
    send(channel: string, payload: unknown): void;
    on(event: string, listener: (...args: any[]) => void): unknown;
    removeListener?(event: string, listener: (...args: any[]) => void): unknown;
  };
}

function controlId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && Buffer.byteLength(value) <= 128 && !value.includes("\0");
}

function parseUpdate(value: unknown): NativeNotificationsSwitchUpdate {
  if (value == null || typeof value !== "object") throw new Error("Invalid native switch update.");
  const options = value as NativeNotificationsSwitchUpdate;
  if (!controlId(options.controlId) || options.bounds == null || typeof options.bounds !== "object"
    || ![options.checked, options.disabled, options.visible, options.dark, options.reduceMotion].every(item => typeof item === "boolean")
    || ![options.bounds.x, options.bounds.y, options.bounds.width, options.bounds.height].every(Number.isFinite)
    || Math.abs(options.bounds.x) > 100_000 || Math.abs(options.bounds.y) > 100_000
    || options.bounds.width < 0 || options.bounds.width > 256 || options.bounds.height < 0 || options.bounds.height > 128
    || (options.visible && (options.bounds.width === 0 || options.bounds.height === 0))) {
    throw new Error("Invalid native switch update.");
  }
  return options;
}

/** One SwiftUI control, attached exclusively to the trusted main-window frame. */
export function registerNativeNotificationsSwitch(deps: {
  readonly platform: NodeJS.Platform;
  readonly moduleDir: string;
  readonly getMainWindow: () => NativeNotificationsWindow | undefined;
  readonly getTrustedContents: () => unknown;
  readonly ipcMain: {
    handle(channel: string, listener: (event: unknown, request?: any) => unknown): void;
    removeHandler?(channel: string): void;
  };
}): { dispose(): void } {
  let disposed = false;
  let loaded = false;
  let native: NativeSwitchModule | undefined;
  let watchedWindow: NativeNotificationsWindow | undefined;
  let active: { id: string; window: NativeNotificationsWindow; generation: number; disabled: boolean; visible: boolean } | undefined;
  let generation = 0;

  const removeCurrent = (): void => {
    const previous = active;
    active = undefined;
    generation += 1;
    if (previous) native?.remove(previous.id);
  };
  const onNavigation = (_event: unknown, _url: string, inPlace: boolean, isMainFrame: boolean): void => {
    if (isMainFrame && !inPlace) removeCurrent();
  };
  const onRendererGone = (): void => removeCurrent();
  const unwatch = (): void => {
    watchedWindow?.removeListener?.("closed", onClosed);
    watchedWindow?.webContents.removeListener?.("did-start-navigation", onNavigation);
    watchedWindow?.webContents.removeListener?.("render-process-gone", onRendererGone);
    watchedWindow = undefined;
  };
  const onClosed = (): void => { removeCurrent(); unwatch(); };
  const watch = (window: NativeNotificationsWindow): void => {
    if (watchedWindow === window) return;
    removeCurrent();
    unwatch();
    watchedWindow = window;
    window.on("closed", onClosed);
    window.webContents.on("did-start-navigation", onNavigation);
    window.webContents.on("render-process-gone", onRendererGone);
  };
  const loadNative = (): NativeSwitchModule | undefined => {
    if (loaded || deps.platform !== "darwin") return native;
    loaded = true;
    try {
      const requireNative = createRequire(join(deps.moduleDir, "main.cjs"));
      const module = requireNative(join(deps.moduleDir, "..", "native", "notifications-switch.node")) as NativeSwitchModule;
      if (typeof module.update !== "function" || typeof module.remove !== "function") throw new Error("Native switch methods are missing.");
      native = module;
    } catch {
      // Other platforms and older app bundles keep the ordinary accessible web
      // switch. Loading an optional native control must not block the app.
      console.warn("[native-notifications-switch] Native control unavailable; using the web switch.");
    }
    return native;
  };

  deps.ipcMain.handle(NATIVE_NOTIFICATIONS_SWITCH_CHANNEL, (rawEvent, request) => {
    const event = rawEvent as { sender?: unknown; senderFrame?: unknown };
    const trusted = deps.getTrustedContents() as { readonly mainFrame?: unknown } | undefined;
    assertTrustedCoordinatorPortRequester({ sender: event.sender, senderFrame: event.senderFrame,
      trustedContents: trusted, trustedMainFrame: trusted?.mainFrame });
    if (disposed) return false;
    if (request?.action === "remove") {
      if (!controlId(request.controlId)) throw new Error("Invalid native switch control.");
      if (active?.id === request.controlId) removeCurrent();
      return;
    }
    if (request?.action !== "update") throw new Error("Invalid native switch request.");
    const options = parseUpdate(request.args);
    const module = loadNative();
    const window = deps.getMainWindow();
    if (!module || !window || window.isDestroyed() || window.webContents.isDestroyed()
      || window.webContents !== trusted || !window.getNativeWindowHandle) {
      removeCurrent();
      return false;
    }
    watch(window);
    if (!options.visible && (active?.id !== options.controlId || options.bounds.width === 0 || options.bounds.height === 0)) {
      if (active) removeCurrent();
      return true;
    }
    if (active?.id !== options.controlId) removeCurrent();
    const current = active ??= { id: options.controlId, window, generation, disabled: options.disabled, visible: options.visible };
    current.disabled = options.disabled;
    current.visible = options.visible;
    const zoom = window.webContents.getZoomFactor();
    if (!Number.isFinite(zoom) || zoom <= 0 || zoom > 8) { removeCurrent(); return false; }
    const attached = module.update(window.getNativeWindowHandle(), { ...options, bounds: {
      x: options.bounds.x * zoom, y: options.bounds.y * zoom,
      width: options.bounds.width * zoom, height: options.bounds.height * zoom,
    } }, checked => {
      if (disposed || active !== current || current.generation !== generation || current.disabled || !current.visible
        || current.window !== deps.getMainWindow() || current.window.isDestroyed()
        || current.window.webContents.isDestroyed() || current.window.webContents !== deps.getTrustedContents()) return;
      current.disabled = true;
      current.window.webContents.send(NATIVE_NOTIFICATIONS_SWITCH_CHANGED, { controlId: current.id, checked });
    });
    if (!attached) removeCurrent();
    return attached;
  });

  return { dispose(): void {
    if (disposed) return;
    disposed = true;
    removeCurrent();
    unwatch();
    deps.ipcMain.removeHandler?.(NATIVE_NOTIFICATIONS_SWITCH_CHANNEL);
  } };
}
