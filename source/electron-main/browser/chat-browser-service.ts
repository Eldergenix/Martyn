import { createHash, randomUUID } from "node:crypto";
import { normalizeWorkspaceBrowserUrl } from "../../shared/browser-settings.js";
import type {
  ChatBrowserAction, ChatBrowserApprovalRequest, ChatBrowserElement, ChatBrowserRect,
  ChatBrowserSelection, ChatBrowserSession, ChatBrowserSnapshot,
} from "../../shared/chat-browser.js";
import { WORKSPACE_BROWSER_PARTITION_PREFIX } from "./workspace-browser-security.js";
import { chatBrowserApprovalReason, type ChatBrowserControl } from "./chat-browser-autonomy.js";

/** The guest stays sandboxed; only this fixed controller runs in an isolated world. */
export interface ChatBrowserGuest {
  readonly id: number;
  isDestroyed(): boolean;
  getURL(): string;
  getTitle(): string;
  getLastWebPreferences(): { readonly partition?: unknown } | undefined;
  executeJavaScriptInIsolatedWorld(worldId: number, scripts: readonly { readonly code: string }[], userGesture?: boolean): Promise<unknown>;
  loadURL(url: string): Promise<void>;
  goBack(): void;
  goForward(): void;
  canGoBack(): boolean;
  canGoForward(): boolean;
  isLoadingMainFrame?(): boolean;
  reload(): void;
  sendInputEvent(event: { readonly type: "keyDown" | "keyUp"; readonly keyCode: string }): void;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  removeListener(event: string, listener: (...args: unknown[]) => void): unknown;
}

export interface ChatBrowserServiceDependencies {
  readonly getAccountKey: () => string | null | Promise<string | null>;
  readonly getGuest: (id: number) => ChatBrowserGuest | null | undefined;
  /** Must require the visible, focused renderer and its active browser mode. */
  readonly ownsGuest: (guest: ChatBrowserGuest) => boolean;
  /** Electron may consume partition preferences into its native Session. */
  readonly ownsAccountPartition?: (guest: ChatBrowserGuest, expectedPartition: string) => boolean;
  readonly isConversationAvailable: (id: string) => Promise<boolean>;
  readonly approve: (request: ChatBrowserApprovalRequest, signal: AbortSignal) => Promise<boolean>;
  /** Per-agent account grants, including any destination reached after navigation. */
  readonly assertOriginAccess?: (conversationId: string, url: string) => Promise<void>;
  readonly now?: () => number;
}

interface PageCommand {
  readonly key: string;
  readonly operation: "snapshot" | "selection" | "selectionMode" | "getSelectionMode" | "dispose" | "validate" | "click" | "fill" | "focus" | "scroll";
  readonly snapshotId?: string;
  readonly elementId?: string;
  readonly value?: string;
  readonly enabled?: boolean;
  readonly amount?: number;
}

/** No part of this function comes from the website, renderer, or model. */
function installedBrowserController(input: PageCommand): unknown {
  type SavedTarget = { node: Element; fingerprint: string };
  type PageState = {
    document: Document; href: string; enabled: boolean; selected: Element | null;
    snapshotId: string | null; targets: Map<string, SavedTarget>; overlay: HTMLDivElement;
    dispose(): void;
  };
  const world = globalThis as unknown as Record<string, unknown>;
  let state = world[input.key] as PageState | undefined;
  if (state != null && (state.document !== document || state.href !== location.href)) {
    state.dispose();
    delete world[input.key];
    state = undefined;
  }
  if (input.operation === "dispose") { state?.dispose(); delete world[input.key]; return null; }

  const text = (value: string | null | undefined, limit = 320): string => (value ?? "").replace(/\s+/g, " ").trim().slice(0, limit);
  const sensitive = (element: Element): boolean => {
    if (element.closest("[data-sensitive],[data-private],[data-secret],input[type=password],[autocomplete=current-password],[autocomplete=new-password],[autocomplete=one-time-code]")) return true;
    if (element instanceof HTMLInputElement) {
      const hint = `${element.name} ${element.id} ${element.autocomplete}`;
      if (/(?:password|passwd|secret|token|api[_-]?key|authorization|credential|\botp\b)/i.test(hint)) return true;
    }
    return false;
  };
  const visible = (element: Element): boolean => {
    if (!element.isConnected || element.ownerDocument !== document || sensitive(element) || element.hasAttribute("data-chat-browser-overlay")) return false;
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0;
  };
  const safeText = (root: Element, limit: number): string => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const pieces: string[] = [];
    let length = 0;
    for (let node = walker.nextNode(); node != null && length < limit; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (parent == null || parent.closest("script,style,noscript,input,textarea,select,option,[data-chat-browser-overlay]") || sensitive(parent)) continue;
      if (getComputedStyle(parent).display === "none" || getComputedStyle(parent).visibility === "hidden") continue;
      const part = text(node.textContent, Math.min(1_000, limit - length));
      if (part) { pieces.push(part); length += part.length + 1; }
    }
    return pieces.join(" ").slice(0, limit);
  };
  const selector = (element: Element): string => {
    const parts: string[] = [];
    for (let node: Element | null = element; node != null && parts.length < 5; node = node.parentElement) {
      const tag = node.tagName.toLowerCase();
      if (node.id && /^[A-Za-z][A-Za-z0-9_-]{0,79}$/.test(node.id)) { parts.unshift(`${tag}#${node.id}`); break; }
      let index = 1;
      for (let sibling = node.previousElementSibling; sibling != null; sibling = sibling.previousElementSibling) if (sibling.tagName === node.tagName) index++;
      parts.unshift(`${tag}:nth-of-type(${index})`);
    }
    return parts.join(" > ");
  };
  const control = (node: Element): ChatBrowserControl => {
    // A selected child activates its enclosing control when the click bubbles.
    node = node.closest("a[href],button,input,textarea,select,[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=switch],[role=combobox],[contenteditable=true]") ?? node;
    const form = node instanceof HTMLInputElement || node instanceof HTMLButtonElement || node instanceof HTMLTextAreaElement || node instanceof HTMLSelectElement
      ? node.form : node.closest("form");
    const inputType = node instanceof HTMLInputElement || node instanceof HTMLButtonElement ? node.type : "";
    const labels = node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement || node instanceof HTMLSelectElement
      ? Array.from(node.labels ?? []).map(label => safeText(label, 160)).join(" ") : "";
    const legend = node.closest("fieldset")?.querySelector("legend");
    const dialog = node.closest("[role=dialog],dialog");
    const heading = dialog?.querySelector("h1,h2,h3,[role=heading]");
    const context = text([labels, node.getAttribute("aria-label"), node.getAttribute("title"), safeText(node, 400), form?.getAttribute("aria-label"), form?.getAttribute("name"), form?.getAttribute("action"),
      form?.getAttribute("method"), legend ? safeText(legend, 160) : "", dialog?.getAttribute("aria-label"), heading ? safeText(heading, 160) : ""].filter(Boolean).join(" "), 800);
    let href = "";
    if (node instanceof HTMLAnchorElement) href = node.href;
    const search = inputType === "search" || node.getAttribute("role") === "searchbox" || form?.getAttribute("role") === "search"
      || form != null && (form.method.toLowerCase() === "get" && /(?:^|[/?_-])search(?:[/?_-]|$)/i.test(form.action));
    return {
      role: node.getAttribute("role") ?? "", inputType, fieldName: node.getAttribute("name") ?? node.id,
      autocomplete: node.getAttribute("autocomplete") ?? "", href, context,
      editable: node instanceof HTMLTextAreaElement || node instanceof HTMLElement && node.isContentEditable
        || node instanceof HTMLInputElement && ["text", "email", "url", "search", "tel", "number", "date", "time", "datetime-local", "month", "week"].includes(inputType),
      submit: form != null && (node instanceof HTMLButtonElement && inputType === "submit" || node instanceof HTMLInputElement && ["submit", "image"].includes(inputType)),
      search: search === true,
      disclosure: node.hasAttribute("aria-expanded") || ["menu", "listbox", "tree"].includes(node.getAttribute("aria-haspopup") ?? ""),
    };
  };
  const describe = (node: Element, id: string): ChatBrowserElement & { control: ChatBrowserControl } => {
    const labelled = (node.getAttribute("aria-labelledby") ?? "").split(/\s+/).slice(0, 4).map(id => {
      const target = document.getElementById(id); return target == null || sensitive(target) ? "" : safeText(target, 160);
    }).join(" ");
    const label = text(node.getAttribute("aria-label") || labelled || node.getAttribute("title") || node.getAttribute("placeholder") || "", 240);
    const rect = node.getBoundingClientRect();
    return { id, tag: node.tagName.toLowerCase(), label, text: safeText(node, 400), selector: selector(node), rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, control: control(node) };
  };
  const fingerprint = (node: Element): string => JSON.stringify({
    tag: node.tagName, type: node.getAttribute("type"), href: node.getAttribute("href"), role: node.getAttribute("role"),
    disabled: node.hasAttribute("disabled"), label: describe(node, "").label, text: safeText(node, 400), selector: selector(node), control: control(node),
  });

  if (state == null) {
    const overlay = document.createElement("div");
    overlay.setAttribute("data-chat-browser-overlay", "true");
    overlay.style.cssText = "position:fixed;pointer-events:none;z-index:2147483647;display:none;box-sizing:border-box;border:2px solid #69a7ff;background:rgba(90,155,255,.12);border-radius:3px;";
    (document.body ?? document.documentElement).append(overlay);
    const fresh: PageState = { document, href: location.href, enabled: false, selected: null, snapshotId: null, targets: new Map(), overlay, dispose: () => undefined };
    const highlight = (node: Element | null): void => {
      if (node == null || !visible(node)) { overlay.style.display = "none"; return; }
      const rect = node.getBoundingClientRect();
      overlay.style.left = `${rect.x}px`; overlay.style.top = `${rect.y}px`;
      overlay.style.width = `${rect.width}px`; overlay.style.height = `${rect.height}px`; overlay.style.display = "block";
    };
    const eventNode = (event: Event): Element | null => {
      for (const node of event.composedPath()) if (node instanceof Element) return node;
      return event.target instanceof Element ? event.target : null;
    };
    const move = (event: Event): void => { if (fresh.enabled) highlight(eventNode(event)); };
    const intercept = (event: Event): void => {
      if (!fresh.enabled) return;
      event.preventDefault(); event.stopImmediatePropagation();
      if (event.type === "click") {
        const node = eventNode(event);
        fresh.selected = node != null && visible(node) ? node : null;
        fresh.snapshotId = null; fresh.targets.clear(); highlight(fresh.selected);
      }
    };
    const escape = (event: KeyboardEvent): void => {
      if (fresh.enabled && event.key === "Escape") {
        event.preventDefault(); event.stopImmediatePropagation();
        fresh.enabled = false; fresh.selected = null; fresh.snapshotId = null; fresh.targets.clear(); highlight(null);
      }
    };
    const blocked = ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "touchstart", "touchend"];
    window.addEventListener("pointermove", move, true);
    for (const name of blocked) window.addEventListener(name, intercept, { capture: true, passive: false });
    window.addEventListener("keydown", escape, true);
    fresh.dispose = () => {
      window.removeEventListener("pointermove", move, true);
      for (const name of blocked) window.removeEventListener(name, intercept, true);
      window.removeEventListener("keydown", escape, true); overlay.remove();
      fresh.enabled = false; fresh.selected = null; fresh.targets.clear(); fresh.snapshotId = null;
    };
    world[input.key] = fresh; state = fresh;
  }

  const current = state;
  const selection = (): ChatBrowserSelection | null => {
    if (current.selected == null || !visible(current.selected) || current.snapshotId == null) return null;
    for (const [id, saved] of current.targets) if (saved.node === current.selected) {
      const meta = describe(saved.node, id);
      return { snapshotId: current.snapshotId, elementId: id, url: location.href, title: document.title, tag: meta.tag, label: meta.label, text: meta.text, selector: meta.selector, ...(meta.rect == null ? {} : { rect: meta.rect }) };
    }
    return null;
  };
  const snapshot = (): unknown => {
    if (input.snapshotId == null) throw new Error("A fresh browser snapshot is required.");
    const candidates = Array.from(document.querySelectorAll("a[href],button,input,textarea,select,[role=button],[role=link],[role=checkbox],[role=tab],[contenteditable=true]"));
    if (current.selected != null) candidates.unshift(current.selected);
    const elements: ChatBrowserElement[] = [];
    const seen = new Set<Element>(); current.targets.clear(); current.snapshotId = input.snapshotId;
    for (const node of candidates) {
      if (elements.length >= 200) break;
      if (seen.has(node) || !visible(node)) continue;
      seen.add(node); const id = `e${elements.length + 1}`;
      current.targets.set(id, { node, fingerprint: fingerprint(node) }); elements.push(describe(node, id));
    }
    return { snapshotId: current.snapshotId, url: location.href, title: document.title, textContent: safeText(document.body ?? document.documentElement, 24_000), elements, selection: selection() };
  };
  if (input.operation === "snapshot") return snapshot();
  if (input.operation === "getSelectionMode") return { enabled: current.enabled };
  if (input.operation === "selectionMode") {
    current.enabled = input.enabled === true; current.selected = null; current.snapshotId = null; current.targets.clear(); current.overlay.style.display = "none";
    return { enabled: current.enabled };
  }
  if (input.operation === "selection") {
    if (current.selected == null || !visible(current.selected)) { current.selected = null; current.overlay.style.display = "none"; return null; }
    if (current.snapshotId == null || selection() == null) return snapshot();
    return { snapshotId: current.snapshotId, url: location.href, title: document.title, textContent: "", elements: [...current.targets].map(([id, target]) => describe(target.node, id)), selection: selection() };
  }
  if (input.operation === "scroll") { window.scrollBy({ top: input.amount ?? 0, behavior: "instant" }); return null; }

  if (input.snapshotId !== current.snapshotId) throw new Error("The browser snapshot is stale. Read the page again.");
  const saved = current.targets.get(input.elementId ?? "");
  if (saved == null || !visible(saved.node) || fingerprint(saved.node) !== saved.fingerprint) throw new Error("The selected page element changed. Read the page again.");
  const node = saved.node;
  if (node.hasAttribute("disabled") || node.getAttribute("aria-disabled") === "true") throw new Error("This page element is disabled.");
  if (input.operation === "validate") return describe(node, input.elementId ?? "");
  if (!(node instanceof HTMLElement)) throw new Error("This page element does not support browser input.");
  if (input.operation === "click") { node.click(); return null; }
  if (input.operation === "focus") { node.focus(); if (document.activeElement !== node) throw new Error("The requested element could not receive keyboard input."); return null; }
  if (input.operation === "fill") {
    if (sensitive(node)) throw new Error("Credential fields cannot be filled by this browser tool.");
    const value = input.value ?? "";
    if (node instanceof HTMLInputElement) {
      if (!["text", "email", "url", "search", "tel", "number", "date", "time", "datetime-local", "month", "week"].includes(node.type)) throw new Error("This input cannot be filled as text.");
      if (node.readOnly) throw new Error("This input is read only.");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(node, value);
    } else if (node instanceof HTMLTextAreaElement) {
      if (node.readOnly) throw new Error("This input is read only.");
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(node, value);
    } else if (node.isContentEditable) node.textContent = value;
    else throw new Error("This page element cannot be filled as text.");
    node.dispatchEvent(new Event("input", { bubbles: true })); node.dispatchEvent(new Event("change", { bubbles: true }));
    return null;
  }
  throw new Error("Unknown browser page operation.");
}

interface SessionState {
  readonly sessionId: string; readonly conversationId: string; readonly browserId: string;
  readonly guestId: number; readonly guest: ChatBrowserGuest; readonly accountKey: string; readonly scriptKey: string;
  epoch: number; snapshot: ChatBrowserSnapshot | null; snapshotAt: number; activeAction: string | null;
  readonly listeners: readonly [string, (...args: unknown[]) => void][];
}
interface ActionState { readonly sessionId: string; readonly controller: AbortController; phase: "pending" | "running" }
interface CredentialLease { readonly session: SessionState; readonly epoch: number; readonly href: string; readonly origin: string; readonly key: string; readonly createdAt: number }
const ISOLATED_WORLD_ID = 2_407;

/** Fixed main-process-only autofill. Credentials never enter page text, renderer IPC, or tool results. */
function credentialController(input: { operation: "prepare" | "fill"; key: string; expectedOrigin: string; expectedHref: string; username?: string; password?: string }): unknown {
  type Lease = { document: Document; href: string; password: HTMLInputElement; username: HTMLInputElement | null };
  const world = globalThis as unknown as Record<string, unknown>;
  const visible = (node: HTMLInputElement): boolean => {
    if (!node.isConnected || node.ownerDocument !== document || node.disabled || node.readOnly || node.closest("[hidden],[inert]")) return false;
    const style = getComputedStyle(node); const rect = node.getBoundingClientRect();
    return style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0" && rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth;
  };
  const validForm = (node: HTMLInputElement): boolean => {
    const form = node.form;
    const sameOrigin = (value: string): boolean => { try { const url = new URL(value, location.href); return url.protocol === "https:" && url.origin === input.expectedOrigin && !url.username && !url.password; } catch { return false; } };
    if (form == null) return true;
    if (!sameOrigin(form.action || location.href)) return false;
    return [...form.elements].every(element => !(element instanceof HTMLButtonElement || element instanceof HTMLInputElement) || !element.hasAttribute("formaction") || sameOrigin(element.formAction));
  };
  if (location.protocol !== "https:" || location.origin !== input.expectedOrigin || location.href !== input.expectedHref) throw new Error("The sign-in page changed. Request autofill again.");
  if (input.operation === "prepare") {
    const passwords = [...document.querySelectorAll<HTMLInputElement>('input[type="password"]')].filter(node => visible(node) && !node.autocomplete.split(/\s+/).includes("new-password"));
    if (passwords.length !== 1) throw new Error("Open a sign-in page with one visible password field before requesting autofill.");
    const password = passwords[0]!;
    const candidates = [...document.querySelectorAll<HTMLInputElement>('input:not([type]),input[type="text"],input[type="email"],input[type="tel"]')]
      .filter(node => visible(node) && node.form === password.form && !/(?:otp|one-time|verification|captcha|token|secret)/i.test(`${node.name} ${node.id} ${node.autocomplete}`));
    const preferred = candidates.filter(node => /(?:^|\s)(?:username|email)(?:$|\s)/.test(node.autocomplete) || node.type === "email" || /(?:username|user_name|email|login)/i.test(`${node.name} ${node.id}`));
    const usernames = preferred.length > 0 ? preferred : candidates;
    if (usernames.length > 1) throw new Error("The sign-in form has multiple possible account fields. Select the intended sign-in form first.");
    const username = usernames[0] ?? null;
    if (!validForm(password) || (username != null && !validForm(username))) throw new Error("Autofill cannot send credentials to a different website.");
    world[input.key] = { document, href: location.href, password, username } satisfies Lease;
    return { prepared: true };
  }
  const lease = world[input.key] as Lease | undefined;
  delete world[input.key];
  if (!lease || lease.document !== document || lease.href !== location.href || !visible(lease.password) || (lease.username != null && !visible(lease.username))) throw new Error("The sign-in form changed. Request autofill again.");
  if (lease.password.type !== "password" || lease.password.autocomplete.split(/\s+/).includes("new-password") || !validForm(lease.password) || (lease.username != null && (!validForm(lease.username) || lease.username.form !== lease.password.form))) throw new Error("The sign-in form changed. Request autofill again.");
  // Native setters avoid a website-defined input setter. No click, submit, keypress, or navigation is performed.
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (!setter) throw new Error("This page cannot be autofilled.");
  if (lease.username != null) setter.call(lease.username, input.username ?? "");
  setter.call(lease.password, input.password ?? "");
  for (const node of [lease.username, lease.password]) if (node != null) {
    node.dispatchEvent(new Event("input", { bubbles: true }));
    node.dispatchEvent(new Event("change", { bubbles: true }));
  }
  return { filled: true, submitted: false };
}
const KEYS = new Set(["Enter", "Tab", "Escape", "Backspace", "Delete", "ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End", "PageDown", "PageUp", "Space"]);

function object(value: unknown): Record<string, unknown> {
  if (value == null || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid browser request.");
  return value as Record<string, unknown>;
}
function only(input: Record<string, unknown>, fields: readonly string[]): void {
  if (Object.keys(input).some(key => !fields.includes(key))) throw new Error("Unsupported browser request field.");
}
function string(value: unknown, limit = 256): string {
  if (typeof value !== "string" || !value.trim() || value.length > limit) throw new Error("Invalid browser request text.");
  return value;
}
function redact(value: string, limit: number): string {
  return value.replace(/\b(?:sk-[A-Za-z0-9_-]{12,}|AKIA[A-Z0-9]{16})\b/g, "[redacted]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]{8,}/gi, "Bearer [redacted]")
    .replace(/((?:password|passwd|secret|token|api[_ -]?key|authorization)\s*[=:]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi, "$1[redacted]").slice(0, limit);
}
function publicUrl(value: string): string {
  if (value === "about:blank") return value;
  const normalized = normalizeWorkspaceBrowserUrl(value);
  if (normalized == null) throw new Error("The browser is outside a supported website.");
  const url = new URL(normalized);
  for (const key of [...url.searchParams.keys()]) if (/(?:password|secret|token|api.?key|authorization|credential|code)$/i.test(key)) url.searchParams.set(key, "[redacted]");
  if (/(?:password|secret|token|api.?key|authorization)[=:]/i.test(url.hash)) url.hash = "[redacted]";
  return redact(url.href, 8_192);
}
function rect(value: unknown): ChatBrowserRect | undefined {
  if (value == null || typeof value !== "object") return undefined;
  const data = value as Record<string, unknown>;
  if (!["x", "y", "width", "height"].every(key => typeof data[key] === "number" && Number.isFinite(data[key]))) return undefined;
  return { x: data.x as number, y: data.y as number, width: data.width as number, height: data.height as number };
}
function element(value: unknown): ChatBrowserElement {
  const data = object(value); const bounds = rect(data.rect);
  const id = string(data.id, 24); if (!/^e\d{1,3}$/.test(id)) throw new Error("Invalid browser element identity.");
  return { id, tag: redact(typeof data.tag === "string" ? data.tag : "", 32), label: redact(typeof data.label === "string" ? data.label : "", 240), text: redact(typeof data.text === "string" ? data.text : "", 400), selector: redact(typeof data.selector === "string" ? data.selector : "", 400), ...(bounds == null ? {} : { rect: bounds }) };
}
function nativeControl(value: unknown): ChatBrowserControl | null {
  if (value == null || typeof value !== "object" || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  const field = (key: string, limit = 800) => redact(typeof data[key] === "string" ? data[key] as string : "", limit);
  return { role: field("role", 32), inputType: field("inputType", 32), fieldName: field("fieldName", 240), autocomplete: field("autocomplete", 240),
    href: field("href", 8_192), context: field("context"), editable: data.editable === true, submit: data.submit === true, search: data.search === true, disclosure: data.disclosure === true };
}
function parseAction(value: unknown): ChatBrowserAction {
  const input = object(value);
  if (input.type === "navigate") {
    only(input, ["type", "url"]); const url = normalizeWorkspaceBrowserUrl(string(input.url, 8_192));
    if (url == null) throw new Error("Enter an http or https website address without credentials.");
    return { type: "navigate", url };
  }
  if (input.type === "click" || input.type === "fill" || input.type === "press") {
    only(input, ["type", "snapshotId", "elementId", ...(input.type === "fill" ? ["value"] : input.type === "press" ? ["key"] : [])]);
    const target = { snapshotId: string(input.snapshotId, 160), elementId: string(input.elementId, 24) };
    if (input.type === "fill") {
      if (typeof input.value !== "string" || input.value.length > 8_000) throw new Error("Browser text is too long.");
      return { type: "fill", ...target, value: input.value };
    }
    if (input.type === "press") {
      const key = string(input.key, 24); if (!KEYS.has(key)) throw new Error("Unsupported browser key.");
      return { type: "press", ...target, key };
    }
    return { type: "click", ...target };
  }
  if (input.type === "scroll") {
    only(input, ["type", "direction", "amount"]);
    if (input.direction !== "up" && input.direction !== "down") throw new Error("Choose a browser scroll direction.");
    if (input.amount !== undefined && (typeof input.amount !== "number" || !Number.isFinite(input.amount) || input.amount < 1 || input.amount > 3_000)) throw new Error("Browser scroll distance must be between 1 and 3000 pixels.");
    return { type: "scroll", direction: input.direction, ...(typeof input.amount === "number" ? { amount: input.amount } : {}) };
  }
  if (input.type === "back" || input.type === "forward" || input.type === "reload") { only(input, ["type"]); return { type: input.type }; }
  throw new Error("Unknown browser action.");
}

function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const abort = (): void => reject(signal.reason ?? new Error("The browser action was cancelled."));
    signal.addEventListener("abort", abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort)).catch(() => undefined);
  });
}

export function createChatBrowserService(deps: ChatBrowserServiceDependencies) {
  const now = deps.now ?? Date.now;
  const sessions = new Map<string, SessionState>();
  const actions = new Map<string, ActionState>();
  const spentCalls = new Set<string>();
  const credentialLeases = new Map<string, CredentialLease>();
  let disposed = false;
  let generation = 0;
  const fence = async (session: SessionState, signal?: AbortSignal): Promise<void> => {
    signal?.throwIfAborted();
    if (disposed || sessions.get(session.sessionId) !== session || session.guest.isDestroyed()) throw new Error("The chat browser is closed.");
    const account = await deps.getAccountKey(); signal?.throwIfAborted();
    if (!account || account !== session.accountKey) throw new Error("The chat browser account changed.");
    if (!await deps.isConversationAvailable(session.conversationId)) throw new Error("This conversation is no longer available.");
    signal?.throwIfAborted();
    if (await deps.getAccountKey() !== account || sessions.get(session.sessionId) !== session || deps.getGuest(session.guestId) !== session.guest || session.guest.isDestroyed() || !deps.ownsGuest(session.guest)) throw new Error("The chat browser is no longer visible for this account.");
    signal?.throwIfAborted();
    const partition = `${WORKSPACE_BROWSER_PARTITION_PREFIX}${createHash("sha256").update(account).digest("hex")}`;
    const ownsPartition = deps.ownsAccountPartition == null
      ? session.guest.getLastWebPreferences()?.partition === partition
      : deps.ownsAccountPartition(session.guest, partition);
    if (!ownsPartition) throw new Error("This browser belongs to another account.");
    if (session.guest.getURL() !== "about:blank" && normalizeWorkspaceBrowserUrl(session.guest.getURL()) == null) throw new Error("The browser is outside a supported website.");
    if (deps.assertOriginAccess && session.guest.getURL() !== "about:blank") await deps.assertOriginAccess(session.conversationId, session.guest.getURL());
    signal?.throwIfAborted();
  };
  const page = async (session: SessionState, command: Omit<PageCommand, "key">, signal?: AbortSignal): Promise<unknown> => {
    await fence(session, signal);
    const epoch = session.epoch;
    const execution = session.guest.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD_ID, [{ code: `(${installedBrowserController.toString()})(${JSON.stringify({ ...command, key: session.scriptKey })})` }], false);
    const result = signal != null && command.operation === "snapshot" ? await abortable(execution, signal) : await execution;
    await fence(session, signal);
    if (epoch !== session.epoch && command.operation !== "click") throw new Error("The browser page changed. Read it again.");
    return result;
  };
  const snapshotFrom = (session: SessionState, result: unknown): ChatBrowserSnapshot => {
    const data = object(result); const snapshotId = string(data.snapshotId, 160);
    const elements = Array.isArray(data.elements) ? data.elements.slice(0, 200).map(element) : [];
    const url = publicUrl(typeof data.url === "string" ? data.url : session.guest.getURL());
    const title = redact(typeof data.title === "string" ? data.title : session.guest.getTitle(), 240);
    let selection: ChatBrowserSelection | null = null;
    if (data.selection != null && typeof data.selection === "object") {
      const selected = data.selection as Record<string, unknown>;
      const target = elements.find(item => item.id === selected.elementId);
      if (target != null) selection = { snapshotId, elementId: target.id, url, title, tag: target.tag, label: target.label, text: target.text, selector: target.selector, ...(target.rect == null ? {} : { rect: target.rect }) };
    }
    const snapshot: ChatBrowserSnapshot = { sessionId: session.sessionId, conversationId: session.conversationId, snapshotId, url, title, textContent: redact(typeof data.textContent === "string" ? data.textContent : "", 24_000), elements, selection };
    session.snapshot = snapshot; session.snapshotAt = now(); return snapshot;
  };
  const getSession = async (input: Record<string, unknown>, requireConversation: boolean, signal?: AbortSignal): Promise<SessionState> => {
    const session = sessions.get(string(input.sessionId, 160));
    if (session == null) throw new Error("Activate the browser in this conversation first.");
    if (requireConversation && input.conversationId !== session.conversationId) throw new Error("This browser belongs to another conversation.");
    await fence(session, signal); return session;
  };
  const close = (session: SessionState): void => {
    sessions.delete(session.sessionId);
    credentialLeases.delete(session.conversationId);
    for (const pending of actions.values()) if (pending.sessionId === session.sessionId) pending.controller.abort(new Error("The chat browser was closed."));
    for (const [name, listener] of session.listeners) session.guest.removeListener(name, listener);
    if (!session.guest.isDestroyed()) void session.guest.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD_ID, [{ code: `(${installedBrowserController.toString()})(${JSON.stringify({ key: session.scriptKey, operation: "dispose" })})` }], false).catch(() => undefined);
  };
  const ready = async (session: SessionState, signal?: AbortSignal): Promise<void> => {
    await fence(session, signal);
    if (session.guest.isLoadingMainFrame?.() !== true) return;
    await new Promise<void>((resolve, reject) => {
      const events = ["did-finish-load", "did-stop-loading", "did-fail-load"];
      const clear = (): void => { clearTimeout(timer); for (const name of events) session.guest.removeListener(name, finish); signal?.removeEventListener("abort", abort); };
      const finish = (): void => { if (session.guest.isLoadingMainFrame?.() === true) return; clear(); resolve(); };
      const abort = (): void => { clear(); reject(signal?.reason ?? new Error("The browser action was cancelled.")); };
      const timer = setTimeout(() => { clear(); reject(new Error("The browser is still loading. Read it again when loading finishes.")); }, 10_000);
      for (const name of events) session.guest.on(name, finish);
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort(); else finish();
    });
    await fence(session, signal);
  };
  const read = async (session: SessionState, signal?: AbortSignal): Promise<ChatBrowserSnapshot> => {
    await ready(session, signal);
    const capture = async (): Promise<ChatBrowserSnapshot> => snapshotFrom(session, await page(session, { operation: "snapshot", snapshotId: `cbp-${randomUUID()}` }, signal));
    const sparse = (snapshot: ChatBrowserSnapshot): boolean => snapshot.url !== "about:blank" && snapshot.elements.length === 0 && snapshot.textContent.trim().length < 160;
    let snapshot = await capture();
    if (!sparse(snapshot)) return snapshot;
    // A completed main-frame load can still be a temporary privacy/loading shell.
    // Observe natural DOM completion only; never retry navigation or page input.
    const deadline = performance.now() + 4_000;
    let previousContent: string | null = null;
    for (let poll = 0; poll < 20 && performance.now() < deadline; poll++) {
      await fence(session, signal);
      const delay = Math.min(200, Math.max(1, deadline - performance.now()));
      await new Promise<void>((resolve, reject) => {
        const clear = (): void => { clearTimeout(timer); signal?.removeEventListener("abort", abort); };
        const abort = (): void => { clear(); reject(signal?.reason ?? new Error("The browser action was cancelled.")); };
        const timer = setTimeout(() => { clear(); resolve(); }, delay);
        signal?.addEventListener("abort", abort, { once: true });
        if (signal?.aborted) abort();
      });
      await fence(session, signal);
      snapshot = await capture();
      if (snapshot.url === "about:blank") return snapshot;
      if (sparse(snapshot)) { previousContent = null; continue; }
      const content = JSON.stringify([snapshot.url, snapshot.title, snapshot.textContent, snapshot.elements.map(item => [item.tag, item.label, item.text, item.selector])]);
      if (content === previousContent) return snapshot;
      previousContent = content;
    }
    return snapshot;
  };

  const service = {
    /** Network guard for registered browser guests; user-operated sign-in windows are outside this tool service. */
    async assertRequestAccess(guestId: number, url: string): Promise<void> {
      const matched = [...sessions.values()].filter(session => session.guestId === guestId);
      if (matched.length === 0) return;
      if (matched.length !== 1) throw new Error("The browser account scope is ambiguous.");
      const session = matched[0]!;
      const account = await deps.getAccountKey();
      if (disposed || !account || account !== session.accountKey || sessions.get(session.sessionId) !== session || session.guest.isDestroyed()) throw new Error("The browser account changed.");
      await deps.assertOriginAccess?.(session.conversationId, url);
      if (await deps.getAccountKey() !== account || sessions.get(session.sessionId) !== session) throw new Error("The browser account changed.");
    },
    /** Trusted main-process API; intentionally absent from dispatch and renderer bridges. */
    async getCredentialOrigin(agentId: string, signal?: AbortSignal): Promise<string> {
      credentialLeases.delete(agentId);
      const candidates = [...sessions.values()].filter(session => session.conversationId === agentId);
      if (candidates.length !== 1) throw new Error("Activate one browser in this conversation before requesting autofill.");
      const session = candidates[0]!;
      await ready(session, signal);
      if (session.activeAction != null) throw new Error("Wait for the current browser action before requesting autofill.");
      const href = session.guest.getURL(); const url = new URL(href);
      if (url.protocol !== "https:" || url.username || url.password) throw new Error("Autofill requires a secure sign-in website.");
      const lease: CredentialLease = { session, epoch: session.epoch, href, origin: url.origin, key: `__praxaAutofill_${randomUUID().replaceAll("-", "")}`, createdAt: now() };
      await session.guest.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD_ID, [{ code: `(${credentialController.toString()})(${JSON.stringify({ operation: "prepare", key: lease.key, expectedOrigin: lease.origin, expectedHref: href })})` }], false);
      await fence(session, signal);
      if (session.epoch !== lease.epoch || session.guest.getURL() !== href) throw new Error("The sign-in page changed. Request autofill again.");
      credentialLeases.set(agentId, lease);
      return lease.origin;
    },
    /** Values come only from the encrypted main-process vault after native approval. */
    async fillCredential(input: { agentId: string; expectedOrigin: string; username: string; password: string; assertCurrent: () => void | Promise<void> }, signal?: AbortSignal): Promise<void> {
      const lease = credentialLeases.get(input.agentId);
      credentialLeases.delete(input.agentId);
      if (!lease || now() - lease.createdAt > 120_000 || input.expectedOrigin !== lease.origin) throw new Error("Autofill approval expired. Request autofill again.");
      const { session } = lease;
      if (input.password.length > 32_768 || input.username.length > 8_192) throw new Error("The saved credential is too large.");
      await input.assertCurrent(); await fence(session, signal);
      if (session.activeAction != null || session.epoch !== lease.epoch || session.guest.getURL() !== lease.href) throw new Error("The sign-in page changed during approval. Request autofill again.");
      // The final grant check is adjacent to the injection and a one-use page lease fences document replacement.
      await input.assertCurrent(); signal?.throwIfAborted();
      if (session.epoch !== lease.epoch || session.guest.getURL() !== lease.href || session.guest.isDestroyed()) throw new Error("The sign-in page changed during approval. Request autofill again.");
      await session.guest.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD_ID, [{ code: `(${credentialController.toString()})(${JSON.stringify({ operation: "fill", key: lease.key, expectedOrigin: lease.origin, expectedHref: lease.href, username: input.username, password: input.password })})` }], false);
      await input.assertCurrent(); await fence(session, signal);
      if (session.epoch !== lease.epoch || session.guest.getURL() !== lease.href) throw new Error("The sign-in page changed while autofill completed.");
      session.snapshot = null;
    },
    async register(args: unknown): Promise<ChatBrowserSession> {
      if (disposed) throw new Error("The chat browser service is closed.");
      const registrationGeneration = generation;
      const input = object(args); only(input, ["conversationId", "guestId", "browserId"]);
      const conversationId = string(input.conversationId); const browserId = string(input.browserId, 160);
      if (typeof input.guestId !== "number" || !Number.isSafeInteger(input.guestId) || input.guestId <= 0) throw new Error("Invalid browser guest.");
      const accountKey = await deps.getAccountKey();
      const guest = deps.getGuest(input.guestId);
      if (disposed || registrationGeneration !== generation) throw new Error("The chat browser account changed during registration.");
      if (!accountKey || guest == null || guest.isDestroyed() || !deps.ownsGuest(guest)) throw new Error("The chat browser is not visible for this account.");
      for (const existing of sessions.values()) {
        if (existing.conversationId === conversationId && existing.browserId === browserId && existing.guest === guest && existing.accountKey === accountKey) {
          await fence(existing); return { sessionId: existing.sessionId, conversationId, browserId, guestId: guest.id, url: publicUrl(guest.getURL()), title: redact(guest.getTitle(), 240) };
        }
      }
      const sessionId = `cbs-${randomUUID()}`;
      const session: SessionState = { sessionId, conversationId, browserId, guestId: guest.id, guest, accountKey, scriptKey: `__praxaChatBrowser_${randomUUID().replaceAll("-", "")}`, epoch: 0, snapshot: null, snapshotAt: 0, activeAction: null, listeners: [] };
      sessions.set(sessionId, session);
      try { await fence(session); } catch (error) { sessions.delete(sessionId); throw error; }
      for (const existing of sessions.values()) if (existing !== session && (existing.conversationId === conversationId || existing.guest === guest)) close(existing);
      const invalidate = (...eventArgs: unknown[]): void => {
        if (eventArgs[3] === false) return;
        session.epoch++; session.snapshot = null; session.snapshotAt = 0;
        for (const pending of actions.values()) if (pending.sessionId === sessionId && pending.phase === "pending") pending.controller.abort(new Error("The browser navigated before the action."));
      };
      const ended = (): void => close(session);
      const listeners: [string, (...args: unknown[]) => void][] = [["did-start-navigation", invalidate], ["did-navigate-in-page", invalidate], ["destroyed", ended], ["render-process-gone", ended]];
      (session as { listeners: readonly [string, (...args: unknown[]) => void][] }).listeners = listeners;
      for (const [name, listener] of listeners) guest.on(name, listener);
      return { sessionId, conversationId, browserId, guestId: guest.id, url: publicUrl(guest.getURL()), title: redact(guest.getTitle(), 240) };
    },
    async unregister(args: unknown): Promise<void> {
      const input = object(args); only(input, ["sessionId"]);
      const session = sessions.get(string(input.sessionId, 160));
      // Closing is always allowed, including after account departure or hiding.
      if (session != null) close(session);
    },
    async setSelectionMode(args: unknown): Promise<{ enabled: boolean }> {
      const input = object(args); only(input, ["sessionId", "enabled"]);
      if (typeof input.enabled !== "boolean") throw new Error("Choose whether page selection is enabled.");
      const session = await getSession(input, false);
      session.snapshot = null;
      return { enabled: object(await page(session, { operation: "selectionMode", enabled: input.enabled })).enabled === true };
    },
    async getSelectionMode(args: unknown): Promise<{ enabled: boolean }> {
      const input = object(args); only(input, ["sessionId"]); const session = await getSession(input, false);
      return { enabled: object(await page(session, { operation: "getSelectionMode" })).enabled === true };
    },
    async getSelection(args: unknown): Promise<ChatBrowserSelection | null> {
      const input = object(args); only(input, ["sessionId"]); const session = await getSession(input, false);
      const result = await page(session, { operation: "selection", snapshotId: `cbp-${randomUUID()}` });
      return result == null ? null : snapshotFrom(session, result).selection;
    },
    async readChatBrowser(args: unknown): Promise<ChatBrowserSnapshot> {
      const input = object(args); only(input, ["conversationId", "sessionId"]); return read(await getSession(input, true));
    },
    async executeChatBrowserAction(args: unknown): Promise<ChatBrowserSnapshot> {
      const input = object(args); only(input, ["conversationId", "sessionId", "toolCallId", "taskPrompt", "action"]);
      const toolCallId = string(input.toolCallId, 160); const taskPrompt = string(input.taskPrompt, 8_000); const action = parseAction(input.action);
      if (spentCalls.has(toolCallId)) throw new Error("This browser action has already been used or cancelled.");
      if (spentCalls.size >= 4_096) throw new Error("Reopen the browser before starting more browser actions.");
      const session = await getSession(input, true);
      // Cancellation can arrive while account/conversation lookup is in flight.
      if (spentCalls.has(toolCallId)) throw new Error("This browser action has already been used or cancelled.");
      if (session.activeAction != null) throw new Error("Another browser action is awaiting completion.");
      const pending: ActionState = { sessionId: session.sessionId, controller: new AbortController(), phase: "pending" };
      const signal = pending.controller.signal;
      spentCalls.add(toolCallId); actions.set(toolCallId, pending); session.activeAction = toolCallId;
      try {
        await fence(session, signal);
        if (action.type === "click" || action.type === "fill" || action.type === "press") {
          if (session.snapshot?.snapshotId !== action.snapshotId || now() - session.snapshotAt > 60_000) throw new Error("The browser snapshot is stale. Read the page again.");
          const epoch = session.epoch; const url = session.guest.getURL();
          const validated = object(await page(session, { operation: "validate", snapshotId: action.snapshotId, elementId: action.elementId }, signal));
          const target = element(validated);
          const reason = chatBrowserApprovalReason(action, target, nativeControl(validated.control));
          const approved = reason == null || await abortable(deps.approve({ sessionId: session.sessionId, conversationId: session.conversationId, browserId: session.browserId, guestId: session.guestId, toolCallId, taskPrompt: redact(taskPrompt, 8_000), url: publicUrl(url), title: redact(session.guest.getTitle(), 240), action, target, reason }, signal), signal);
          await fence(session, signal);
          if (!approved) throw new Error("Browser action was not approved.");
          if (session.epoch !== epoch || session.guest.getURL() !== url || session.snapshot?.snapshotId !== action.snapshotId) throw new Error("The browser changed during approval. Read the page again.");
          await page(session, { operation: "validate", snapshotId: action.snapshotId, elementId: action.elementId }, signal);
          pending.phase = "running";
          if (action.type === "press") {
            await page(session, { operation: "focus", snapshotId: action.snapshotId, elementId: action.elementId }, signal);
            await fence(session, signal);
            if (session.epoch !== epoch || session.guest.getURL() !== url) throw new Error("The browser changed before keyboard input.");
            session.guest.sendInputEvent({ type: "keyDown", keyCode: action.key });
            await fence(session, signal);
            if (session.epoch === epoch && session.guest.getURL() === url) session.guest.sendInputEvent({ type: "keyUp", keyCode: action.key });
          } else await page(session, { operation: action.type, snapshotId: action.snapshotId, elementId: action.elementId, ...(action.type === "fill" ? { value: action.value } : {}) }, signal);
        } else {
          pending.phase = "running";
          await fence(session, signal);
          if (action.type === "navigate") { await deps.assertOriginAccess?.(session.conversationId, action.url); await fence(session, signal); await session.guest.loadURL(action.url); }
          else if (action.type === "back") { if (!session.guest.canGoBack()) throw new Error("There is no previous browser page."); session.guest.goBack(); }
          else if (action.type === "forward") { if (!session.guest.canGoForward()) throw new Error("There is no next browser page."); session.guest.goForward(); }
          else if (action.type === "reload") session.guest.reload();
          else if (action.type === "scroll") await page(session, { operation: "scroll", amount: (action.amount ?? 650) * (action.direction === "up" ? -1 : 1) }, signal);
        }
        await fence(session, signal);
        return await read(session, signal);
      } finally {
        actions.delete(toolCallId);
        if (session.activeAction === toolCallId) session.activeAction = null;
      }
    },
    cancelChatBrowserAction(args: unknown): void {
      const input = object(args); only(input, ["toolCallId"]); const toolCallId = string(input.toolCallId, 160);
      spentCalls.add(toolCallId); actions.get(toolCallId)?.controller.abort(new Error("The browser action was cancelled."));
    },
    async dispatch(action: string, args: unknown): Promise<unknown> {
      if (action === "register") return service.register(args);
      if (action === "unregister") return service.unregister(args);
      if (action === "setSelectionMode") return service.setSelectionMode(args);
      if (action === "getSelectionMode") return service.getSelectionMode(args);
      if (action === "getSelection") return service.getSelection(args);
      if (action === "snapshot" || action === "readChatBrowser") return service.readChatBrowser(args);
      if (action === "executeChatBrowserAction") return service.executeChatBrowserAction(args);
      if (action === "cancelChatBrowserAction") return service.cancelChatBrowserAction(args);
      throw new Error("Unknown chat browser request.");
    },
    reset(): void {
      generation++;
      credentialLeases.clear();
      for (const session of [...sessions.values()]) close(session);
      for (const pending of actions.values()) pending.controller.abort(new Error("The chat browser account changed."));
    },
    dispose(): void { disposed = true; service.reset(); },
  };
  return service;
}
