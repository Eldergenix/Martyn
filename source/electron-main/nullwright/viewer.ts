import { dialog, session, WebContentsView, type BrowserWindow } from "electron";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import type { ViewerAction, ViewerBounds, ViewerState } from "../../shared/viewer.js";

function https(value: string) {
  if (typeof value !== "string" || value.length > 8192) return;
  const url = URL.parse(value);
  if (url?.protocol === "https:" && !url.username && !url.password) return url.href;
}

// The view is a native sibling of the workspace, so it does not inherit DOM
// clipping. Keep it within the content area and hide it under modal dialogs.
function place(host: BrowserWindow, view: WebContentsView, rect: ViewerBounds | null) {
  if (!rect) { view.setVisible(false); return; }
  const { x, y, width, height } = rect;
  if (![x, y, width, height].every(Number.isFinite)) throw new Error("Invalid browser dimensions.");
  const area = host.getContentBounds();
  const zoom = host.webContents.zoomFactor;
  const left = Math.max(0, Math.round(x * zoom));
  const top = Math.max(84, Math.round(y * zoom));
  const right = Math.min(area.width, Math.round((x + width) * zoom));
  const bottom = Math.min(area.height, Math.round((y + height) * zoom));
  if (bottom <= top || right <= left) { view.setVisible(false); return; }
  view.setBounds({ x: left, y: top, width: right - left, height: bottom - top });
  view.setVisible(true);
}

function openBrowser(host: BrowserWindow, tabId: string, onDispose: () => void) {
  const isolated = session.fromPartition("nullwright-browser-" + randomUUID(), { cache: false });
  isolated.setPermissionRequestHandler((_contents, _permission, allow) => allow(false));
  isolated.setPermissionCheckHandler(() => false);
  isolated.setDevicePermissionHandler(() => false);
  isolated.setDisplayMediaRequestHandler((_request, respond) => respond({}));
  isolated.webRequest.onBeforeRequest(({ url }, respond) => respond({ cancel: !https(url) }));
  const view = new WebContentsView({
    webPreferences: {
      session: isolated, sandbox: true, contextIsolation: true, nodeIntegration: false,
      webSecurity: true, webviewTag: false, plugins: false, devTools: false,
      disableDialogs: true, spellcheck: false, navigateOnDragDrop: false,
    },
  });
  view.setVisible(false);
  view.setBorderRadius(9);
  let parent = host;
  function transfer(target: BrowserWindow) {
    if (parent === target || target.isDestroyed()) return;
    view.setVisible(false);
    if (!parent.isDestroyed()) parent.contentView.removeChildView(view);
    parent = target;
    target.contentView.addChildView(view);
  }
  host.contentView.addChildView(view);
  const page = view.webContents;
  const owner = host.webContents;
  const history = page.navigationHistory;
  let error = "";
  let address = "";
  let closed = false;

  function publish() {
    if (closed || page.isDestroyed() || owner.isDestroyed()) return;
    const state: ViewerState = {
      tabId, url: address, loading: page.isLoadingMainFrame(), error,
      back: history.canGoBack(), forward: history.canGoForward(),
    };
    // Keep URL history only. Chromium's pageState can include private form data.
    const index = history.getActiveIndex();
    if (index >= 0 && !state.loading) {
      const urls = history.getAllEntries().map(entry => https(entry.url));
      if (urls.every((url): url is string => !!url)) state.history = { urls, index };
    }
    owner.send("nullwright:viewerState", state);
  }
  function reject(message: string) { error = message; publish(); }
  function guard(event: { url: string; isMainFrame: boolean; preventDefault(): void }) {
    if (https(event.url)) return;
    event.preventDefault();
    if (event.isMainFrame) reject("Only HTTPS pages can open here.");
  }
  function loaded() {
    address = https(page.getURL()) ?? address;
    publish();
  }
  page.setWindowOpenHandler(() => {
    reject("This page tried to open a new window. Pop-ups are disabled.");
    return { action: "deny" };
  });
  page.on("will-frame-navigate", guard);
  page.on("will-redirect", guard);
  page.on("login", (event, _details, _auth, reply) => { event.preventDefault(); reply(); });
  page.on("did-start-navigation", event => {
    if (!event.isMainFrame) return;
    error = "";
    address = https(event.url) ?? address;
    publish();
  });
  page.on("did-navigate", loaded);
  page.on("did-navigate-in-page", loaded);
  page.on("did-start-loading", publish);
  page.on("did-stop-loading", publish);
  page.on("did-fail-load", (_event, code, _description, _url, main) => {
    if (main && code !== -3) reject("Could not load this page. Check the address and connection.");
  });
  page.on("render-process-gone", () => reject("The page stopped responding. Reload to try again."));
  function blockDownload(event: Electron.Event) {
    event.preventDefault();
    reject("Downloads are disabled in this panel.");
  }
  isolated.on("will-download", blockDownload);
  function dispose() {
    if (closed) return;
    closed = true;
    onDispose();
    host.off("closed", dispose);
    owner.off("did-start-navigation", dispose);
    owner.off("render-process-gone", dispose);
    if (!parent.isDestroyed()) parent.contentView.removeChildView(view);
    if (!page.isDestroyed()) page.close({ waitForBeforeUnload: false });
    isolated.off("will-download", blockDownload);
    void Promise.allSettled([isolated.clearData(), isolated.clearAuthCache(), isolated.closeAllConnections()]);
  }
  host.once("closed", dispose);
  owner.once("did-start-navigation", dispose);
  owner.once("render-process-gone", dispose);
  page.once("destroyed", dispose);

  return { view, dispose, transfer };
}

export function createViewer(window: () => BrowserWindow | undefined, detached: (id: string) => BrowserWindow | undefined) {
  const browsers = new Map<string, ReturnType<typeof openBrowser>>();
  function dispatch(action: ViewerAction & { tabId: string }) {
    const host = window();
    if (!host || host.isDestroyed()) throw new Error("The workspace is closed.");
    const { tabId } = action;
    if (typeof tabId !== "string" || !/^[a-f0-9-]{36}$/i.test(tabId)) throw new Error("Invalid browser tab.");
    const parent = detached(tabId) ?? host;
    let browser = browsers.get(tabId);
    if (action.kind === "visit" || action.kind === "restore") {
      const { urls, index } = action.kind === "visit" ? { urls: [action.url], index: 0 } : action.history;
      if (!Array.isArray(urls) || !Number.isInteger(index) || index < 0 || index >= urls.length)
        throw new Error("Invalid browser history.");
      const entries = urls.map(value => {
        const url = https(value);
        if (!url) throw new Error("Enter an HTTPS address without credentials.");
        return { url, title: "" };
      });
      if (!browser) {
        browser = openBrowser(host, tabId, () => browsers.delete(tabId));
        browser.transfer(parent);
        browsers.set(tabId, browser);
      }
      place(parent, browser.view, action.bounds);
      const page = browser.view.webContents;
      // Restore into a fresh, isolated view only when this tab is first displayed.
      const loading = action.kind === "restore" && entries.length > 1
        ? page.navigationHistory.restore({ entries, index })
        : page.loadURL(entries[index]!.url);
      // did-fail-load reports errors. A cancelled navigation still owns a view
      // that the renderer must be able to hide when switching tabs.
      void loading.catch(() => {});
      return;
    }
    if (!browser) return;
    const page = browser.view.webContents;
    switch (action.kind) {
      case "bounds": place(parent, browser.view, action.bounds); break;
      case "back": if (page.navigationHistory.canGoBack()) page.navigationHistory.goBack(); break;
      case "forward": if (page.navigationHistory.canGoForward()) page.navigationHistory.goForward(); break;
      case "reload": page.reload(); break;
      case "stop": page.stop(); break;
      case "close": browser.dispose(); break;
      default: throw new Error("Unknown browser action.");
    }
  }
  return { dispatch, transfer: (id: string, target: BrowserWindow) => browsers.get(id)?.transfer(target) };
}

export async function exportArtifact(host: BrowserWindow | undefined, title: string, content: string, format: string) {
  if (!host || typeof title !== "string" || typeof content !== "string" || !content || content.length > 2_000_000)
    throw new Error("Invalid artifact.");
  const md = format === "markdown" || format === "md";
  const ext = md ? "md" : "txt";
  const stem = title.replace(/[^\p{L}\p{N} _-]+/gu, " ").trim().slice(0, 96) || "Artifact";
  const file = await dialog.showSaveDialog(host, {
    defaultPath: stem + "." + ext,
    filters: [{ name: md ? "Markdown" : "Plain text", extensions: [ext] }],
  });
  if (file.canceled || !file.filePath) return false;
  await writeFile(file.filePath, content, { mode: 0o600 });
  return true;
}
