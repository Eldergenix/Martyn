import { createHash, randomUUID } from "node:crypto";

/** A dedicated Session is supplied by the Electron factory, never a Chrome cookie store. */
export interface LocalBridgeBrowserSession {
  setPermissionRequestHandler?(handler: ((contents: unknown, permission: string, callback: (allow: boolean) => void) => void) | null): void;
  setPermissionCheckHandler?(handler: ((contents: unknown, permission: string) => boolean) | null): void;
  webRequest?: {
    onBeforeRequest(filter: { urls: string[] }, listener: ((details: { url: string; resourceType: string }, callback: (response: { cancel: boolean }) => void) => void) | null): void;
  };
}
export interface LocalBridgeBrowserContents {
  readonly session?: LocalBridgeBrowserSession;
  isDestroyed(): boolean;
  getURL(): string;
  getLastWebPreferences?(): { partition?: unknown } | undefined;
  loadURL(url: string): Promise<void>;
  stop?(): void;
  executeJavaScriptInIsolatedWorld(worldId: number, scripts: readonly { code: string }[], userGesture?: boolean): Promise<unknown>;
  setWindowOpenHandler?(handler: (details: { url: string }) => { action: "deny" }): void;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  removeListener(event: string, listener: (...args: unknown[]) => void): unknown;
}
export interface LocalBridgeBrowserWindow {
  readonly webContents: LocalBridgeBrowserContents;
  isDestroyed(): boolean;
  show(): void;
  focus?(): void;
  destroy(): void;
}
export interface LocalBridgeBrowserWindowOptions {
  show: false;
  title: string;
  width: number;
  height: number;
  webPreferences: {
    partition: string;
    sandbox: true;
    contextIsolation: true;
    nodeIntegration: false;
    webSecurity: true;
    navigateOnDragDrop: false;
  };
}
export interface LocalBridgeBrowserOptions {
  deviceId: string;
  accountScope: string;
  allowedOrigins: readonly string[];
  getAccountScope(): string | null | Promise<string | null>;
  /** Reads current consent for every action and every navigation, including redirects. */
  getAllowedOrigins?(): readonly string[];
  isLocked?(): boolean;
  isMainWindowOpen?(): boolean;
  getBackgroundAccess?(): boolean;
  createWindow(options: LocalBridgeBrowserWindowOptions): LocalBridgeBrowserWindow;
  /** The production factory compares the native Session, not preference text. */
  ownsSession?(window: LocalBridgeBrowserWindow, partition: string): boolean;
  now?(): number;
  snapshotTtlMs?: number;
}

interface PageCommand {
  key: string;
  operation: "snapshot" | "click" | "fill";
  origin: string;
  href: string;
  snapshotId: string;
  elementId?: string;
  value?: string;
}

/** Only this fixed local controller runs in the isolated world. Website/model JS is never evaluated. */
function pageController(input: PageCommand): unknown {
  type State = { document: Document; href: string; snapshotId: string; targets: Map<string, { node: HTMLElement; fingerprint: string }> };
  const world = globalThis as unknown as Record<string, unknown>;
  if (location.origin !== input.origin || location.href !== input.href) throw new Error("The browser page changed. Read it again.");
  const clean = (value: string | null | undefined, limit = 320): string => (value ?? "").replace(/\s+/g, " ").trim().slice(0, limit);
  const sensitive = (node: Element): boolean => {
    if (node.closest("[data-sensitive],[data-private],[data-secret]")) return true;
    const hint = `${node.getAttribute("type") ?? ""} ${node.getAttribute("name") ?? ""} ${node.id} ${node.getAttribute("autocomplete") ?? ""} ${node.getAttribute("aria-label") ?? ""} ${node.getAttribute("placeholder") ?? ""}`;
    return /(?:password|passwd|secret|token|api[_ -]?key|authorization|credential|one-time-code|\botp\b|\bmfa\b|verification.?code|security.?code|passkey)/i.test(hint);
  };
  const visible = (node: Element): boolean => {
    if (!node.isConnected || node.ownerDocument !== document || node.closest("[hidden],[inert]")) return false;
    const style = getComputedStyle(node); const rect = node.getBoundingClientRect();
    return style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0" && rect.width > 0 && rect.height > 0;
  };
  const safeText = (root: Element, limit: number): string => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); const pieces: string[] = []; let length = 0;
    for (let node = walker.nextNode(); node != null && length < limit; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (!parent || parent.closest("script,style,noscript,input,textarea,select,option") || sensitive(parent)) continue;
      const style = getComputedStyle(parent); if (style.display === "none" || style.visibility === "hidden") continue;
      const part = clean(node.textContent, Math.min(1_000, limit - length));
      if (part) { pieces.push(part); length += part.length + 1; }
    }
    return pieces.join(" ").slice(0, limit);
  };
  const needsUser = (): string | null => {
    for (const node of document.querySelectorAll("input,button,[role=button],[role=dialog],iframe")) {
      if (!visible(node)) continue;
      if (node instanceof HTMLInputElement && sensitive(node)) return /(?:otp|one-time|mfa|verification|security.?code)/i.test(`${node.name} ${node.id} ${node.autocomplete} ${node.getAttribute("aria-label")}`) ? "mfa" : "sign_in";
      const hints = `${node.getAttribute("aria-label") ?? ""} ${node.getAttribute("title") ?? ""} ${node instanceof HTMLIFrameElement ? node.getAttribute("src") ?? "" : safeText(node, 160)}`;
      if (/(?:passkey|security key|touch id|face id|webauthn|scan (?:the |a )?qr|approve.*(?:phone|device)|enter.*(?:verification|one.time|authentication).?code|captcha)/i.test(hints)) return "user_presence";
    }
    return null;
  };
  const auth = needsUser(); if (auth) return { needsUser: auth };
  const label = (node: Element): string => clean(node.getAttribute("aria-label") || node.getAttribute("title") || node.getAttribute("placeholder") || "", 240);
  const fingerprint = (node: HTMLElement): string => JSON.stringify({ tag: node.tagName, type: node.getAttribute("type"), name: node.getAttribute("name"), href: node.getAttribute("href"), role: node.getAttribute("role"), label: label(node), text: safeText(node, 400), disabled: node.hasAttribute("disabled") });
  let state = world[input.key] as State | undefined;
  if (state && (state.document !== document || state.href !== location.href)) { delete world[input.key]; state = undefined; }
  if (input.operation === "snapshot") {
    state = { document, href: location.href, snapshotId: input.snapshotId, targets: new Map() }; world[input.key] = state;
    const elements: unknown[] = [];
    for (const node of document.querySelectorAll("a[href],button,input,textarea,select,[role=button],[role=link],[role=checkbox],[role=tab],[contenteditable=true]")) {
      if (elements.length >= 160) break;
      if (!(node instanceof HTMLElement) || !visible(node) || sensitive(node)) continue;
      const id = `e${elements.length + 1}`; state.targets.set(id, { node, fingerprint: fingerprint(node) });
      elements.push({ id, tag: node.tagName.toLowerCase(), label: label(node), text: safeText(node, 400), editable: node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement || node.isContentEditable });
    }
    return { snapshotId: input.snapshotId, url: location.href, title: document.title, textContent: safeText(document.body ?? document.documentElement, 20_000), elements };
  }
  if (!state || state.snapshotId !== input.snapshotId) throw new Error("The browser snapshot is stale. Read the page again.");
  const saved = state.targets.get(input.elementId ?? "");
  if (!saved || !visible(saved.node) || sensitive(saved.node) || fingerprint(saved.node) !== saved.fingerprint) throw new Error("The browser element changed. Read the page again.");
  const node = saved.node;
  if (node.hasAttribute("disabled") || node.getAttribute("aria-disabled") === "true") throw new Error("This browser element is disabled.");
  if (input.operation === "click") {
    // Forms and anchors may navigate before the next controller call; native navigation fences also apply.
    const destination = node instanceof HTMLAnchorElement ? node.href : node.closest("form")?.getAttribute("action");
    if (destination && new URL(destination, location.href).origin !== input.origin) throw new Error("Read the destination in an explicitly allowed origin before activating this control.");
    node.click(); state.snapshotId = ""; state.targets.clear(); return { acted: true };
  }
  if (sensitive(node)) return { needsUser: "protected_field" };
  if (node instanceof HTMLInputElement) {
    if (!["text", "email", "url", "search", "tel", "number", "date", "time", "datetime-local", "month", "week"].includes(node.type) || node.readOnly) throw new Error("This browser field cannot be filled as text.");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(node, input.value ?? "");
  } else if (node instanceof HTMLTextAreaElement) {
    if (node.readOnly) throw new Error("This browser field is read only.");
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(node, input.value ?? "");
  } else if (node.isContentEditable) node.textContent = input.value ?? "";
  else throw new Error("This browser element cannot be filled as text.");
  node.dispatchEvent(new Event("input", { bubbles: true })); node.dispatchEvent(new Event("change", { bubbles: true }));
  state.snapshotId = ""; state.targets.clear(); return { acted: true };
}

const WORLD_ID = 2_409;
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid local browser arguments.");
  return value as Record<string, unknown>;
}
function text(value: unknown, limit: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > limit) throw new Error("Invalid local browser text.");
  return value;
}
function normalizedUrl(value: unknown): URL {
  const url = new URL(text(value, 8_192));
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("Local account browser URLs must use HTTPS without credentials.");
  return url;
}
function normalizedOrigin(value: unknown): string {
  const url = normalizedUrl(value);
  if (url.pathname !== "/" || url.search || url.hash) throw new Error("A local browser origin must contain only its HTTPS origin.");
  return url.origin;
}
function redact(value: string, limit: number): string {
  return value.replace(/\b(?:sk-[A-Za-z0-9_-]{12,}|AKIA[A-Z0-9]{16})\b/g, "[redacted]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]{8,}/gi, "Bearer [redacted]")
    .replace(/((?:password|passwd|secret|token|api[_ -]?key|authorization)\s*[=:]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi, "$1[redacted]").slice(0, limit);
}
function publicUrl(value: string): string {
  const url = normalizedUrl(value);
  for (const key of [...url.searchParams.keys()]) if (/(?:password|secret|token|api.?key|authorization|credential|code)$/i.test(key)) url.searchParams.set(key, "[redacted]");
  url.hash = "";
  return redact(url.href, 8_192);
}

export function createLocalBridgeBrowser(options: LocalBridgeBrowserOptions) {
  if (!options.deviceId.trim() || !options.accountScope.trim()) throw new Error("The local browser requires a device and account.");
  const partition = `persist:praxa-local-bridge-${createHash("sha256").update(JSON.stringify([options.accountScope, options.deviceId])).digest("hex")}`;
  const now = options.now ?? Date.now;
  const scriptKey = `__praxaLocalBrowser_${randomUUID().replaceAll("-", "")}`;
  let window: LocalBridgeBrowserWindow | null = null;
  let listeners: [string, (...args: unknown[]) => void][] = [];
  let disposed = false, active = false, snapshotId: string | null = null, snapshotAt = 0;
  let blockedNavigation = false, needsPermission: string | null = null;
  const origins = (): Set<string> => new Set((options.getAllowedOrigins?.() ?? options.allowedOrigins).map(normalizedOrigin));
  const allowed = (url: string): boolean => { try { return origins().has(normalizedUrl(url).origin); } catch { return false; } };
  const show = (): void => { if (window && !window.isDestroyed()) { window.show(); window.focus?.(); } };
  const invalidate = (): void => { snapshotId = null; snapshotAt = 0; };
  const needsUser = (reason: string): Record<string, unknown> => { show(); return { status: "needs_user", reason, message: "Complete this step in the Praxa Local Browser on your computer, then try again." }; };
  const fence = async (signal?: AbortSignal): Promise<Record<string, unknown> | null> => {
    signal?.throwIfAborted();
    if (disposed) return { status: "denied", reason: "closed" };
    if (await options.getAccountScope() !== options.accountScope) { dispose(); return { status: "denied", reason: "account_changed" }; }
    signal?.throwIfAborted();
    if (options.isLocked?.()) return { status: "needs_unlock", message: "Unlock your computer to use its local browser." };
    if (options.isMainWindowOpen?.() === false && options.getBackgroundAccess?.() !== true) return { status: "denied", reason: "background_access_disabled" };
    if (window && (window.isDestroyed() || window.webContents.isDestroyed())) { window = null; invalidate(); }
    if (window && !(options.ownsSession?.(window, partition) ?? window.webContents.getLastWebPreferences?.()?.partition === partition)) return { status: "denied", reason: "session_mismatch" };
    return null;
  };
  const ensureWindow = (): LocalBridgeBrowserWindow => {
    if (window) return window;
    const created = options.createWindow({ show: false, title: "Praxa Local Browser", width: 1_100, height: 760, webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, navigateOnDragDrop: false } });
    window = created;
    const contents = created.webContents;
    const guard = (...args: unknown[]): void => {
      const event = args[0] as { url?: string; isMainFrame?: boolean; preventDefault?(): void } | undefined;
      const target = event?.url ?? (typeof args[1] === "string" ? args[1] : "");
      const isMainFrame = event?.isMainFrame ?? (typeof args[3] === "boolean" ? args[3] : true);
      if (!isMainFrame) return;
      invalidate();
      if (!allowed(target)) { event?.preventDefault?.(); blockedNavigation = true; contents.stop?.(); }
    };
    const navigated = (...args: unknown[]): void => {
      const target = typeof args[1] === "string" ? args[1] : contents.getURL();
      const isMainFrame = typeof args[2] === "boolean" ? args[2] : true;
      if (!isMainFrame) return;
      invalidate();
      if (!allowed(target)) { blockedNavigation = true; contents.stop?.(); }
    };
    listeners = [["will-navigate", guard], ["will-frame-navigate", guard], ["will-redirect", guard], ["did-navigate", navigated], ["did-navigate-in-page", navigated]];
    for (const [event, listener] of listeners) contents.on(event, listener);
    contents.setWindowOpenHandler?.(() => { needsPermission = "popup"; show(); return { action: "deny" }; });
    contents.session?.setPermissionCheckHandler?.(() => false);
    contents.session?.setPermissionRequestHandler?.((_contents, permission, callback) => { needsPermission = `permission:${permission.slice(0, 80)}`; callback(false); show(); });
    contents.session?.webRequest?.onBeforeRequest({ urls: ["<all_urls>"] }, (details, callback) => {
      const cancel = details.resourceType === "mainFrame" && !allowed(details.url);
      if (cancel) { blockedNavigation = true; invalidate(); }
      callback({ cancel });
    });
    return created;
  };
  const controller = async (operation: PageCommand["operation"], args: Record<string, unknown>, origin: string, signal?: AbortSignal): Promise<unknown> => {
    const failure = await fence(signal); if (failure) return failure;
    const browser = ensureWindow(); const createdFence = await fence(signal); if (createdFence) return createdFence;
    const url = browser.webContents.getURL();
    if (!allowed(url) || normalizedUrl(url).origin !== origin) return { status: "denied", reason: "origin_changed" };
    const id = operation === "snapshot" ? randomUUID() : text(args.snapshotId, 160);
    if (operation !== "snapshot" && (id !== snapshotId || now() - snapshotAt > (options.snapshotTtlMs ?? 60_000))) throw new Error("The browser snapshot is stale. Read the page again.");
    const command: PageCommand = { key: scriptKey, operation, origin, href: url, snapshotId: id,
      ...(operation === "snapshot" ? {} : { elementId: text(args.elementId, 24) }), ...(operation === "fill" ? { value: typeof args.value === "string" && args.value.length <= 8_000 ? args.value : (() => { throw new Error("Invalid local browser field value."); })() } : {}) };
    const result = await browser.webContents.executeJavaScriptInIsolatedWorld(WORLD_ID, [{ code: `(${pageController.toString()})(${JSON.stringify(command)})` }], false);
    const failureAfter = await fence(signal); if (failureAfter) return failureAfter;
    if (!allowed(browser.webContents.getURL()) || normalizedUrl(browser.webContents.getURL()).origin !== origin || blockedNavigation) return { status: "denied", reason: "origin_changed" };
    const resultObject = record(result);
    if (typeof resultObject.needsUser === "string") return needsUser(resultObject.needsUser);
    if (needsPermission) { const reason = needsPermission; needsPermission = null; return needsUser(reason); }
    if (operation !== "snapshot") { invalidate(); return { status: "completed", url: publicUrl(browser.webContents.getURL()), acted: true }; }
    snapshotId = id; snapshotAt = now();
    const elements = Array.isArray(resultObject.elements) ? resultObject.elements.slice(0, 160).map(value => {
      const element = record(value); const elementId = text(element.id, 24);
      if (!/^e\d{1,3}$/.test(elementId)) throw new Error("Invalid browser element identity.");
      return { id: elementId, tag: redact(typeof element.tag === "string" ? element.tag : "", 32), label: redact(typeof element.label === "string" ? element.label : "", 240), text: redact(typeof element.text === "string" ? element.text : "", 400), editable: element.editable === true };
    }) : [];
    return { status: "completed", snapshotId: id, url: publicUrl(browser.webContents.getURL()), title: redact(typeof resultObject.title === "string" ? resultObject.title : "", 240), textContent: redact(typeof resultObject.textContent === "string" ? resultObject.textContent : "", 20_000), elements };
  };
  const execute = async (action: string, value: unknown, signal?: AbortSignal): Promise<unknown> => {
    if (active) return { status: "denied", reason: "browser_busy" };
    active = true;
    try {
      const failure = await fence(signal); if (failure) return failure;
      const args = record(value); const origin = normalizedOrigin(args.origin);
      if (!origins().has(origin)) return { status: "denied", reason: "origin_not_allowed" };
      blockedNavigation = false;
      if (action === "browser.navigate") {
        const url = normalizedUrl(args.url);
        if (url.origin !== origin) return { status: "denied", reason: "origin_not_allowed" };
        const browser = ensureWindow(); const createdFence = await fence(signal); if (createdFence) return createdFence;
        invalidate();
        try { await browser.webContents.loadURL(url.href); } catch (error) { if (!blockedNavigation) throw error; }
        const after = await fence(signal); if (after) return after;
        if (blockedNavigation || !allowed(browser.webContents.getURL()) || normalizedUrl(browser.webContents.getURL()).origin !== origin) return { status: "denied", reason: "origin_changed" };
        return controller("snapshot", {}, origin, signal);
      }
      if (action === "browser.snapshot") return controller("snapshot", args, origin, signal);
      if (action === "browser.click" || action === "browser.fill") return controller(action === "browser.click" ? "click" : "fill", args, origin, signal);
      throw new Error("Unsupported local browser action.");
    } finally { active = false; }
  };
  const openForSignIn = async (value: string): Promise<unknown> => {
    if (active) return { status: "denied", reason: "browser_busy" };
    active = true;
    try {
      const origin = normalizedOrigin(value);
      const failure = await fence(); if (failure) return failure;
      if (!origins().has(origin)) return { status: "denied", reason: "origin_not_allowed" };
      const browser = ensureWindow(); const createdFence = await fence(); if (createdFence) return createdFence;
      if (!allowed(browser.webContents.getURL()) || normalizedUrl(browser.webContents.getURL()).origin !== origin) {
        blockedNavigation = false;
        try { await browser.webContents.loadURL(`${origin}/`); } catch (error) { if (!blockedNavigation) throw error; }
      }
      const after = await fence(); if (after) return after;
      if (blockedNavigation || !allowed(browser.webContents.getURL())) return { status: "denied", reason: "origin_changed" };
      show(); return { status: "needs_user", reason: "sign_in", message: "Sign in using the local browser window. Your session stays on this computer." };
    } finally { active = false; }
  };
  function dispose(): void {
    if (disposed) return;
    disposed = true; invalidate();
    if (window && !window.isDestroyed()) {
      for (const [event, listener] of listeners) window.webContents.removeListener(event, listener);
      window.webContents.session?.setPermissionRequestHandler?.(null);
      window.webContents.session?.setPermissionCheckHandler?.(null);
      window.webContents.session?.webRequest?.onBeforeRequest({ urls: ["<all_urls>"] }, null);
      window.destroy();
    }
    window = null; listeners = [];
  }
  return { execute, openForSignIn, dispose };
}
