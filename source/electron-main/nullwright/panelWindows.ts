import { app, nativeTheme, screen, type BrowserWindow } from "electron";
import type { ViewerBounds } from "../../shared/viewer.js";

// Open only empty, same-origin panel documents. All rendering, commands and
// persistence still belong to the original workspace. No second app bootstrap.
const namePattern = /^nw-pane:([a-f0-9-]{36}):(-?\d{1,7}),(-?\d{1,7}),(\d{1,6}),(\d{1,6})$/i;

function onScreen(box: ViewerBounds) {
  const area = screen.getDisplayMatching(box).workArea;
  const width = Math.min(area.width, Math.max(330, box.width));
  const height = Math.min(area.height, Math.max(240, box.height));
  return {
    x: Math.min(area.x + area.width - width, Math.max(area.x, box.x)),
    y: Math.min(area.y + area.height - height, Math.max(area.y, box.y)),
    width, height,
  };
}

export function createPanelWindows(host: BrowserWindow, rendererURL: string,
  transfer: (id: string, target: BrowserWindow) => void) {
  const page = host.webContents;
  const windows = new Map<string, BrowserWindow>();
  let quitting = false;
  const quit = () => { quitting = true; };
  app.on("before-quit", quit);

  page.setWindowOpenHandler(({ url, frameName, postBody }) => {
    const match = namePattern.exec(frameName);
    if (!match || postBody || url !== "about:blank" || page.getURL() !== rendererURL || windows.has(match[1]!))
      return { action: "deny" };
    const [, , x, y, width, height] = match;
    return {
      action: "allow",
      overrideBrowserWindowOptions: {
        ...onScreen({ x: Number(x), y: Number(y), width: Number(width), height: Number(height) }),
        minWidth: 330, minHeight: 240, show: true, frame: true, resizable: true,
        backgroundColor: nativeTheme.shouldUseDarkColors ? "#202021" : "#ffffff",
        ...(process.platform === "darwin" ? { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 14, y: 14 } } : { autoHideMenuBar: true }),
        webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true, webviewTag: false, navigateOnDragDrop: false },
      },
    };
  });

  page.on("did-create-window", (child, { frameName }) => {
    const id = namePattern.exec(frameName)?.[1];
    if (!id || windows.has(id)) { child.destroy(); return; }
    windows.set(id, child);
    child.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    child.webContents.on("will-navigate", event => event.preventDefault());
    child.webContents.on("before-input-event", (event, input) => {
      // This is a document owned by its opener. A stand-alone reload would empty it.
      if (input.key === "F5" || ((input.meta || input.control) && input.key.toLowerCase() === "r")) event.preventDefault();
    });
    transfer(id, child);
    function send(bounds?: ViewerBounds) {
      if (!quitting && !page.isDestroyed() && windows.get(id!) === child)
        page.send("nullwright:panelChanged", { id, bounds });
    }
    function remember() {
      if (!child.isDestroyed() && !child.isMinimized()) send(child.getNormalBounds());
    }
    child.on("resize", remember);
    child.on("move", remember);
    child.on("close", event => {
      if (!quitting && windows.get(id) === child && !page.isDestroyed()) {
        event.preventDefault();
        send(); // Redock first so the live document is safe when the window closes.
      }
    });
    child.on("closed", () => {
      if (windows.get(id) !== child) return;
      send();
      windows.delete(id);
    });
    remember();
  });

  function dismiss(id: string, window: BrowserWindow) {
    windows.delete(id);
    if (!host.isDestroyed()) transfer(id, host);
    if (!window.isDestroyed()) window.destroy();
  }
  function clean() {
    for (const [id, window] of windows) dismiss(id, window);
  }
  page.on("did-start-loading", clean);
  page.on("render-process-gone", clean);
  host.once("closed", () => { app.off("before-quit", quit); clean(); });
  return {
    get: (id: string) => windows.get(id),
    control(id: string, action: "focus" | "release") {
      const window = windows.get(id);
      if (!window) return;
      if (action === "release") dismiss(id, window);
      else if (action === "focus") {
        if (window.isMinimized()) window.restore();
        window.focus();
      }
    },
  };
}
