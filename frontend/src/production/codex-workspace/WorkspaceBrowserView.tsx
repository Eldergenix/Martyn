import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { CursorIcon } from "./CursorIcon";
import type { DesktopBridge } from "../../recovered/contracts/desktop-bridge";
import { normalizeWorkspaceBrowserUrl } from "../../../../source/shared/browser-settings";
import type { ChatBrowserSelection, ChatBrowserSession } from "../../../../source/shared/chat-browser";
export { normalizeWorkspaceBrowserUrl } from "../../../../source/shared/browser-settings";
import "./workspace-browser.css";

const OPEN_TAB_EVENT = "praxa-workspace-browser-open-tab";
const PAGE_TEXT_LIMIT = 16_000;
const PAGE_SNAPSHOT_SCRIPT = `(() => {
  const main = document.querySelector('main, [role="main"], article');
  const text = (main?.innerText || document.body?.innerText || '').replace(/\\u00a0/g, ' ').replace(/[ \\t]+\\n/g, '\\n').replace(/\\n{3,}/g, '\\n\\n').trim();
  return { url: location.href, title: document.title.slice(0, 512), textContent: text.slice(0, ${PAGE_TEXT_LIMIT}) };
})()`;

interface NativeWebview extends HTMLElement {
  getURL(): string;
  getTitle(): string;
  getWebContentsId(): number;
  isLoading(): boolean;
  canGoBack(): boolean;
  canGoForward(): boolean;
  goBack(): void;
  goForward(): void;
  reload(): void;
  stop(): void;
  loadURL(url: string): Promise<void>;
  executeJavaScript(script: string, userGesture: boolean): Promise<unknown>;
}

export interface WorkspaceBrowserUpdate {
  url: string;
  title: string;
  isLoading: boolean;
  textContent?: string;
}

export interface WorkspaceBrowserViewProps {
  id: string;
  accountKey: string;
  initialUrl?: string;
  bridge: Pick<DesktopBridge, "openExternal" | "browserSettings" | "chatBrowser">;
  conversationId?: string;
  /** Undefined keeps sidebar-tab tools in place; null waits for the chat header. */
  contextToolsContainer?: HTMLElement | null;
  onSession?(session: ChatBrowserSession | null): void;
  onSelection?(selection: ChatBrowserSelection | null): void;
  onUpdate(update: WorkspaceBrowserUpdate): void;
  onOpenTab(url: string): void;
}

interface BrowserState {
  owner: string;
  mountUrl: string;
  address: string;
  url: string;
  title: string;
  isLoading: boolean;
  ready: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  error: string;
  capturing: boolean;
  contextNotice: string;
  session: ChatBrowserSession | null;
  selectionMode: boolean;
  selectionBusy: boolean;
  selection: ChatBrowserSelection | null;
}

function initialBrowserState(owner: string, initialUrl?: string): BrowserState {
  const url = initialUrl === "about:blank" ? "about:blank" : normalizeWorkspaceBrowserUrl(initialUrl ?? "") ?? "";
  return { owner, mountUrl: url, address: url === "about:blank" ? "" : url, url, title: "", isLoading: !!url, ready: false, canGoBack: false, canGoForward: false, error: "", capturing: false, contextNotice: "", session: null, selectionMode: false, selectionBusy: false, selection: null };
}

function browserSession(value: unknown, conversationId: string, browserId: string, guestId: number): ChatBrowserSession {
  const session = value as Partial<ChatBrowserSession> | null;
  if (!session || typeof session.sessionId !== "string" || !session.sessionId || session.conversationId !== conversationId || session.browserId !== browserId || session.guestId !== guestId || typeof session.url !== "string" || typeof session.title !== "string") throw new Error("This browser could not be connected to the chat.");
  return session as ChatBrowserSession;
}

function browserSelection(value: unknown): ChatBrowserSelection | null {
  if (value === null) return null;
  const selection = value as Partial<ChatBrowserSelection> | null;
  if (!selection || typeof selection.snapshotId !== "string" || typeof selection.elementId !== "string" || typeof selection.url !== "string" || typeof selection.title !== "string" || typeof selection.selector !== "string" || typeof selection.tag !== "string" || typeof selection.label !== "string" || typeof selection.text !== "string") throw new Error("The selected element could not be read.");
  return selection as ChatBrowserSelection;
}

export function WorkspaceBrowserView({ id, accountKey, initialUrl, bridge, conversationId, contextToolsContainer, onSession, onSelection, onUpdate, onOpenTab }: WorkspaceBrowserViewProps) {
  const owner = `${accountKey}\u0000${conversationId ?? ""}\u0000${id}`;
  const [state, setState] = useState(() => initialBrowserState(owner, initialUrl));
  const browser = state.owner === owner ? state : initialBrowserState(owner, initialUrl);
  const [partitionState, setPartitionState] = useState<{ accountKey: string; partition: string } | null>(null);
  const partition = partitionState?.accountKey === accountKey ? partitionState.partition : null;
  const [revision, setRevision] = useState(0);
  const hostRef = useRef<HTMLDivElement>(null);
  const webviewRef = useRef<NativeWebview | null>(null);
  const readyRef = useRef(false);
  const pendingUrlRef = useRef<string | null>(null);
  const selectionControlRef = useRef<{ owner: string; setMode(enabled: boolean): Promise<void> } | null>(null);
  const callbacksRef = useRef({ owner, bridge, onSession, onSelection, onUpdate, onOpenTab });
  callbacksRef.current = { owner, bridge, onSession, onSelection, onUpdate, onOpenTab };

  const patch = (changes: Partial<BrowserState>) => setState((current) => current.owner === owner ? { ...current, ...changes } : current);

  useLayoutEffect(() => {
    setState(initialBrowserState(owner, initialUrl));
    pendingUrlRef.current = null;
    readyRef.current = false;
    callbacksRef.current.onSession?.(null);
    callbacksRef.current.onSelection?.(null);
  }, [owner]);

  useEffect(() => {
    if (initialUrl || !bridge.browserSettings) return;
    let cancelled = false;
    void bridge.browserSettings.get().then((settings) => {
      if (cancelled || !settings.homePageUrl) return;
      // Do not replace an address that the user typed while settings loaded.
      setState((current) => current.owner === owner && !current.mountUrl && !current.address
        ? initialBrowserState(owner, settings.homePageUrl!) : current);
    }).catch(() => { /* The address bar remains usable if preferences cannot load. */ });
    return () => { cancelled = true; };
  }, [bridge.browserSettings, initialUrl, owner]);

  useEffect(() => {
    let cancelled = false;
    setPartitionState(null);
    if (!accountKey.trim()) return;
    // Tabs share cookies within an account, never with another account or the desktop login.
    void crypto.subtle.digest("SHA-256", new TextEncoder().encode(accountKey)).then((digest) => {
      if (cancelled) return;
      const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
      setPartitionState({ accountKey, partition: `persist:praxa-workspace-browser-${hash}` });
    }).catch(() => {
      if (!cancelled) setState((current) => ({ ...current, error: "Browser storage could not be initialized." }));
    });
    return () => { cancelled = true; };
  }, [accountKey]);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host || !partition || !browser.mountUrl) return;
    const view = document.createElement("webview") as NativeWebview;
    view.className = "cw-workspace-browser__webview";
    // Set partition and restrictions before attachment. Main removes the legacy VNC/browser preload.
    view.setAttribute("partition", partition);
    view.setAttribute("webpreferences", "contextIsolation=yes,sandbox=yes,nodeIntegration=no,nodeIntegrationInSubFrames=no,nodeIntegrationInWorker=no,webSecurity=yes");
    view.setAttribute("allowpopups", "");
    view.setAttribute("src", browser.mountUrl);
    view.setAttribute("aria-label", "Browser page");
    webviewRef.current = view;
    readyRef.current = false;
    let guestId = 0;
    let closed = false;
    let session: ChatBrowserSession | null = null;
    let registering = false;
    let registrationRevision = 0;
    let selectionRevision = 0;
    let selectionMode = false;
    let selectionKey = "null";
    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    const service = conversationId ? bridge.chatBrowser : undefined;
    const active = () => !closed && webviewRef.current === view && callbacksRef.current.owner === owner;
    const patchActive = (changes: Partial<BrowserState>) => {
      if (active()) setState((current) => current.owner === owner ? { ...current, ...changes } : current);
    };
    patchActive({ ready: false, session: null, selectionMode: false, selectionBusy: false, selection: null });
    const stopPolling = () => {
      if (pollTimer !== undefined) clearTimeout(pollTimer);
      pollTimer = undefined;
    };
    const reportSelection = (selection: ChatBrowserSelection | null) => {
      if (!active()) return;
      const key = JSON.stringify(selection);
      if (selectionKey === key) return;
      selectionKey = key;
      patchActive({ selection });
      callbacksRef.current.onSelection?.(selection);
    };
    const clearInspection = () => {
      selectionRevision += 1;
      selectionMode = false;
      stopPolling();
      reportSelection(null);
      patchActive({ selectionMode: false, selectionBusy: false });
      if (session && service) void service.dispatch("setSelectionMode", { sessionId: session.sessionId, enabled: false }).catch(() => { /* Navigation destroys the previous selection script. */ });
    };
    const releaseSession = () => {
      registrationRevision += 1;
      registering = false;
      clearInspection();
      const previous = session;
      session = null;
      patchActive({ session: null });
      if (active()) callbacksRef.current.onSession?.(null);
      if (previous && service) void service.dispatch("unregister", { sessionId: previous.sessionId }).catch(() => { /* Closed guests are already detached by the native service. */ });
    };
    const pollSelection = async () => {
      pollTimer = undefined;
      const current = session;
      const operation = selectionRevision;
      if (!active() || !service || !current || !selectionMode) return;
      const stillCurrent = () => active() && session?.sessionId === current.sessionId && selectionMode && selectionRevision === operation;
      try {
        const selection = browserSelection(await service.dispatch("getSelection", { sessionId: current.sessionId }));
        if (!stillCurrent()) return;
        if (selection && normalizeWorkspaceBrowserUrl(selection.url) !== normalizeWorkspaceBrowserUrl(view.getURL())) { clearInspection(); return; }
        reportSelection(selection);
        if (!selection) {
          const mode = await service.dispatch("getSelectionMode", { sessionId: current.sessionId }) as { enabled?: unknown } | null;
          if (!stillCurrent()) return;
          if (mode?.enabled === false) {
            selectionMode = false;
            patchActive({ selectionMode: false });
          }
        }
      } catch (error: unknown) {
        if (!stillCurrent()) return;
        clearInspection();
        patchActive({ error: error instanceof Error ? error.message : "The selected element could not be read." });
      } finally {
        if (stillCurrent()) pollTimer = setTimeout(() => void pollSelection(), 250);
      }
    };
    const setSelectionMode = async (enabled: boolean) => {
      const current = session;
      if (!active() || !service || !current) return;
      const operation = ++selectionRevision;
      selectionMode = false;
      stopPolling();
      reportSelection(null);
      patchActive({ selectionMode: false, selectionBusy: true, error: "" });
      const stillCurrent = () => active() && session?.sessionId === current.sessionId && selectionRevision === operation;
      try {
        const result = await service.dispatch("setSelectionMode", { sessionId: current.sessionId, enabled }) as { enabled?: unknown } | null;
        if (!stillCurrent()) return;
        if (result?.enabled !== enabled) throw new Error("Element selection could not be changed. Try again after the page finishes loading.");
        selectionMode = enabled;
        patchActive({ selectionMode: enabled });
        if (enabled) void pollSelection();
      } catch (error: unknown) {
        if (!stillCurrent()) return;
        clearInspection();
        patchActive({ error: error instanceof Error ? error.message : "Element selection is not available on this page." });
      } finally {
        if (stillCurrent()) patchActive({ selectionBusy: false });
      }
    };
    selectionControlRef.current = { owner, setMode: setSelectionMode };
    const report = (isLoading?: boolean) => {
      if (!active()) return;
      try {
        guestId = view.getWebContentsId();
        const rawUrl = view.getURL();
        const url = rawUrl === "about:blank" ? "about:blank" : normalizeWorkspaceBrowserUrl(rawUrl);
        if (!url) return;
        const title = view.getTitle().slice(0, 512);
        const loading = isLoading ?? view.isLoading();
        patchActive({ url, address: url === "about:blank" ? "" : url, title, isLoading: loading, canGoBack: view.canGoBack(), canGoForward: view.canGoForward() });
        callbacksRef.current.onUpdate({ url, title, isLoading: loading });
        if (session && (session.url !== url || session.title !== title)) {
          session = { ...session, url, title };
          patchActive({ session });
          callbacksRef.current.onSession?.(session);
        }
      } catch { /* The guest has not attached yet or has already closed. */ }
    };
    const registerSession = async () => {
      if (!active() || !service || !conversationId || session || registering) return;
      const operation = ++registrationRevision;
      registering = true;
      try {
        const currentGuest = view.getWebContentsId();
        const registered = browserSession(await service.dispatch("register", { conversationId, guestId: currentGuest, browserId: id }), conversationId, id, currentGuest);
        if (!active() || operation !== registrationRevision || view.getWebContentsId() !== currentGuest) {
          void service.dispatch("unregister", { sessionId: registered.sessionId }).catch(() => { /* The previous guest may already have closed. */ });
          return;
        }
        session = registered;
        patchActive({ session });
        callbacksRef.current.onSession?.(session);
        report();
      } catch (error: unknown) {
        if (active() && operation === registrationRevision) patchActive({ error: error instanceof Error ? error.message : "This browser could not be connected to the chat." });
      } finally {
        if (operation === registrationRevision) registering = false;
      }
    };
    const onReady = () => {
      if (!active()) return;
      readyRef.current = true;
      patchActive({ ready: true });
      report();
      void registerSession();
      const queued = pendingUrlRef.current;
      pendingUrlRef.current = null;
      if (queued) void view.loadURL(queued).catch((error: unknown) => patchActive({ error: error instanceof Error ? error.message : "This page could not be loaded.", isLoading: false }));
    };
    const onStart = () => { clearInspection(); patchActive({ isLoading: true, error: "", contextNotice: "" }); report(true); };
    const onStop = () => report(false);
    const onNavigate = () => report();
    const onNavigateInPage = () => { clearInspection(); report(); };
    const onStartNavigation = (event: Event) => {
      if ((event as Event & { isMainFrame?: boolean }).isMainFrame !== false) clearInspection();
    };
    const onFail = (event: Event) => {
      const failure = event as Event & { isMainFrame?: boolean; errorCode?: number; errorDescription?: string };
      if (failure.isMainFrame === false || failure.errorCode === -3) return;
      clearInspection();
      patchActive({ error: failure.errorDescription || "This page could not be loaded.", isLoading: false });
      report(false);
    };
    const onGone = () => { releaseSession(); readyRef.current = false; patchActive({ ready: false, isLoading: false, error: "This page stopped responding." }); };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && active() && selectionMode) void setSelectionMode(false);
    };
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (!active() || !detail || typeof detail !== "object") return;
      const request = detail as { guestId?: unknown; url?: unknown };
      if (typeof request.guestId !== "number" || request.guestId !== guestId || typeof request.url !== "string") return;
      const url = normalizeWorkspaceBrowserUrl(request.url);
      if (url) callbacksRef.current.onOpenTab(url);
    };
    const listeners: ReadonlyArray<readonly [string, EventListener]> = [
      ["dom-ready", onReady], ["did-start-loading", onStart], ["did-stop-loading", onStop],
      ["did-start-navigation", onStartNavigation], ["did-navigate", onNavigate], ["did-navigate-in-page", onNavigateInPage], ["page-title-updated", onNavigate],
      ["did-fail-load", onFail], ["render-process-gone", onGone],
    ];
    for (const [name, listener] of listeners) view.addEventListener(name, listener);
    window.addEventListener(OPEN_TAB_EVENT, onOpen);
    window.addEventListener("keydown", onEscape);
    host.appendChild(view);
    return () => {
      releaseSession();
      closed = true;
      stopPolling();
      window.removeEventListener(OPEN_TAB_EVENT, onOpen);
      window.removeEventListener("keydown", onEscape);
      for (const [name, listener] of listeners) view.removeEventListener(name, listener);
      if (selectionControlRef.current?.owner === owner) selectionControlRef.current = null;
      if (webviewRef.current === view) { webviewRef.current = null; readyRef.current = false; }
      try { view.stop(); } catch { /* Detachment can destroy the guest first. */ }
      view.remove();
    };
  }, [partition, owner, browser.mountUrl, revision, bridge.chatBrowser]);

  const navigate = (event: FormEvent) => {
    event.preventDefault();
    const url = normalizeWorkspaceBrowserUrl(browser.address);
    if (!url) { patch({ error: "Enter an http or https website address." }); return; }
    patch({ address: url, error: "", contextNotice: "", isLoading: true });
    const view = webviewRef.current;
    if (!view) { patch({ mountUrl: url }); return; }
    if (!readyRef.current) {
      if (!browser.isLoading) { patch({ mountUrl: url }); setRevision((value) => value + 1); }
      else pendingUrlRef.current = url;
      return;
    }
    void view.loadURL(url).catch((error: unknown) => {
      if (callbacksRef.current.owner === owner) patch({ error: error instanceof Error ? error.message : "This page could not be loaded.", isLoading: false });
    });
  };

  const runNavigation = (action: "back" | "forward" | "reload") => {
    const view = webviewRef.current;
    if (!view) return;
    patch({ error: "", contextNotice: "" });
    try {
      if (action === "back") view.goBack();
      else if (action === "forward") view.goForward();
      else if (browser.isLoading) view.stop();
      else if (!readyRef.current) { patch({ mountUrl: browser.url || browser.mountUrl, isLoading: true }); setRevision((value) => value + 1); }
      else view.reload();
    } catch { patch({ error: "The page could not be navigated. Try reloading it.", isLoading: false }); }
  };

  const usePageAsContext = async () => {
    const view = webviewRef.current;
    if (!view || !readyRef.current || browser.capturing) return;
    let url: string | null;
    try { url = normalizeWorkspaceBrowserUrl(view.getURL()); } catch { patch({ error: "Page text is not available yet." }); return; }
    if (!url) return;
    patch({ capturing: true, error: "", contextNotice: "" });
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        conversationId && browser.session && bridge.chatBrowser
          ? bridge.chatBrowser.dispatch("snapshot", { conversationId, sessionId: browser.session.sessionId })
          : view.executeJavaScript(PAGE_SNAPSHOT_SCRIPT, false),
        new Promise<never>((_resolve, reject) => { timeout = setTimeout(() => reject(new Error("Page text is not available yet. Try again after it finishes loading.")), 3_000); }),
      ]);
      if (webviewRef.current !== view || callbacksRef.current.owner !== owner || normalizeWorkspaceBrowserUrl(view.getURL()) !== url) return;
      const snapshot = result as { url?: unknown; title?: unknown; textContent?: unknown } | null;
      if (!snapshot || typeof snapshot.url !== "string" || normalizeWorkspaceBrowserUrl(snapshot.url) !== url || typeof snapshot.textContent !== "string") throw new Error("This page did not provide readable text.");
      const textContent = snapshot.textContent.slice(0, PAGE_TEXT_LIMIT).trim();
      if (!textContent) throw new Error("This page does not have readable text yet.");
      const title = typeof snapshot.title === "string" ? snapshot.title.slice(0, 512) : browser.title;
      callbacksRef.current.onUpdate({ url, title, isLoading: view.isLoading(), textContent });
      patch({ contextNotice: "Page available in the @ menu." });
    } catch (error: unknown) {
      if (webviewRef.current === view && callbacksRef.current.owner === owner) patch({ error: error instanceof Error ? error.message : "Page text could not be read." });
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
      if (callbacksRef.current.owner === owner) patch({ capturing: false });
    }
  };

  const openExternal = () => {
    const url = normalizeWorkspaceBrowserUrl(browser.url);
    if (!url) return;
    void bridge.openExternal(url).catch((error: unknown) => {
      if (callbacksRef.current.owner === owner) patch({ error: error instanceof Error ? error.message : "The page could not be opened." });
    });
  };

  const changeSelectionMode = (enabled: boolean) => {
    const control = selectionControlRef.current;
    if (control?.owner === owner) void control.setMode(enabled);
  };

  const contextToolsInHeader = contextToolsContainer !== undefined;
  const contextTools = <>
    {conversationId && bridge.chatBrowser && <button type="button" className="cw-workspace-browser__context-tool cw-workspace-browser__selection-toggle" aria-label="Select page element" aria-pressed={browser.selectionMode} aria-busy={browser.selectionBusy} title={browser.selectionMode ? "Stop selecting elements. Escape also stops selection." : "Select a page element to discuss. This prevents the click from activating it."} disabled={!browser.ready || browser.isLoading || !browser.session || browser.selectionBusy || browser.url === "about:blank"} onClick={() => changeSelectionMode(!browser.selectionMode)}><svg aria-hidden="true" width={contextToolsInHeader ? 16 : 13} height={contextToolsInHeader ? 16 : 13} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 3h5M3 3v5m14-5h-5m5 0v5M3 17h5m-5 0v-5m14 5h-5m5 0v-5" /><path d="m8 7 5 6-3 .5L9 16z" fill="currentColor" strokeLinejoin="round" /></svg>{!contextToolsInHeader && <span>{browser.selectionBusy ? "Preparing…" : browser.selectionMode ? "Selecting…" : "Select"}</span>}</button>}
    <button type="button" className="cw-workspace-browser__context-tool" aria-label="Use page as context" aria-busy={browser.capturing} title={browser.capturing ? "Reading page…" : "Use page as context"} disabled={!browser.ready || browser.isLoading || browser.capturing || browser.url === "about:blank" || !!(conversationId && bridge.chatBrowser && !browser.session)} onClick={() => void usePageAsContext()}><CursorIcon name="chat" size={contextToolsInHeader ? 16 : 13} />{!contextToolsInHeader && <span>{browser.capturing ? "Reading…" : "Context"}</span>}</button>
  </>;

  return <section className="cw-workspace-browser" aria-label="Browser" data-browser-id={id}>
    {contextToolsInHeader && contextToolsContainer && createPortal(contextTools, contextToolsContainer)}
    <div className="cw-workspace-browser__toolbar">
      <button type="button" className="cw-workspace-browser__icon-button" title="Back" aria-label="Back" disabled={!browser.ready || !browser.canGoBack} onClick={() => runNavigation("back")}><CursorIcon name="back" size={14} /></button>
      <button type="button" className="cw-workspace-browser__icon-button" title="Forward" aria-label="Forward" disabled={!browser.ready || !browser.canGoForward} onClick={() => runNavigation("forward")}><CursorIcon name="forward" size={14} /></button>
      <button type="button" className="cw-workspace-browser__icon-button" title={browser.isLoading ? "Stop loading" : "Reload"} aria-label={browser.isLoading ? "Stop loading" : "Reload"} disabled={!browser.mountUrl} onClick={() => runNavigation("reload")}><CursorIcon name={browser.isLoading ? "close" : "refresh"} size={14} /></button>
      <form className="cw-workspace-browser__address" onSubmit={navigate}>
        <CursorIcon name="globe" size={13} />
        <input aria-label="Website address" value={browser.address} placeholder="Enter website address" autoComplete="off" spellCheck={false} onChange={(event) => patch({ address: event.target.value })} onFocus={(event) => event.currentTarget.select()} onKeyDown={(event) => { if (event.key === "Escape") { patch({ address: browser.url === "about:blank" ? "" : browser.url, error: "" }); event.currentTarget.blur(); } }} />
      </form>
      <button type="button" className="cw-workspace-browser__icon-button" title="Open in default browser" aria-label="Open in default browser" disabled={!normalizeWorkspaceBrowserUrl(browser.url)} onClick={openExternal}><CursorIcon name="link-external" size={14} /></button>
    </div>
    {(!contextToolsInHeader || browser.selectionMode && !browser.selection || browser.contextNotice) && <div className="cw-workspace-browser__context-bar">
      {!contextToolsInHeader && contextTools}
      {browser.selectionMode && !browser.selection && <span className="cw-workspace-browser__context-notice" role="status">Click an element, then describe the change in chat. Escape exits.</span>}
      {browser.contextNotice && <span className="cw-workspace-browser__context-notice" role="status">{browser.contextNotice}</span>}
    </div>}
    {browser.selection && <div className="cw-workspace-browser__selection" role="status" aria-label="Selected page element">
      <span className="cw-workspace-browser__selection-tag">{browser.selection.tag}</span>
      <div className="cw-workspace-browser__selection-description"><strong>{browser.selection.label || browser.selection.text || "Selected element"}</strong><code title={browser.selection.selector}>{browser.selection.selector}</code></div>
      <button type="button" className="cw-workspace-browser__icon-button" aria-label="Clear selected element" title="Clear selected element" disabled={browser.selectionBusy} onClick={() => changeSelectionMode(false)}><CursorIcon name="close" size={13} /></button>
    </div>}
    {browser.error && <div className="cw-workspace-browser__error" role="alert">{browser.error}</div>}
    <div className="cw-workspace-browser__content">
      {browser.isLoading && browser.mountUrl && <div className="cw-workspace-browser__loading" role="progressbar" aria-label="Loading page" />}
      <div className="cw-workspace-browser__page" ref={hostRef} hidden={!partition || !browser.mountUrl} />
      {(!browser.mountUrl || browser.url === "about:blank") && <div className={`cw-workspace-browser__empty${browser.mountUrl ? " cw-workspace-browser__empty--blank" : ""}`}><CursorIcon name="globe" size={28} /><span>{conversationId ? "Enter a website address or ask an agent to open a page." : "Enter a website address above."}</span></div>}
      {browser.mountUrl && browser.url !== "about:blank" && !partition && !browser.error && <div className="cw-workspace-browser__empty" role="status">Opening browser…</div>}
    </div>
  </section>;
}
