import { SPACES_PREVIEW_DOCUMENT_PREFIX, SPACES_PREVIEW_PARTITION_PREFIX } from "../../shared/spaces-preview.js";
import type { WorkspaceBrowserEmbedder } from "../browser/workspace-browser-security.js";

interface PreviewSession {
  setPermissionRequestHandler(handler: (contents: unknown, permission: string, callback: (allowed: boolean) => void) => void): void;
  setPermissionCheckHandler(handler: () => boolean): void;
  webRequest: { onBeforeRequest(handler: (details: { url: string }, callback: (result: { cancel: boolean }) => void) => void): void };
}
const dataPrefix = "data:text/html;charset=utf-8;base64,";
export function validSpacesPreviewUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 1_500_000 || !value.startsWith(dataPrefix)) return false;
  const encoded = value.slice(dataPrefix.length);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return false;
  const bytes = Buffer.from(encoded, "base64");
  return bytes.toString("base64") === encoded && bytes.toString("utf8").startsWith(SPACES_PREVIEW_DOCUMENT_PREFIX);
}

/** Generated code gets no preload, desktop session, network, or permissions. */
export function installSpacesPreviewSecurity(contents: WorkspaceBrowserEmbedder, getSession?: (partition: string) => unknown): void {
  const approved = new Map<unknown, string>();
  contents.on("will-attach-webview", (event, preferences, params) => {
    if (typeof params.partition !== "string" || !params.partition.startsWith(SPACES_PREVIEW_PARTITION_PREFIX)) return;
    if (!/^praxa-spaces-preview-[a-f0-9]{32}$/.test(params.partition) || !validSpacesPreviewUrl(params.src) || !getSession) { event.preventDefault(); return; }
    const session = getSession(params.partition) as PreviewSession | undefined;
    if (!session?.setPermissionRequestHandler || !session.setPermissionCheckHandler || !session.webRequest?.onBeforeRequest) { event.preventDefault(); return; }
    delete preferences.preload;
    delete preferences.preloadURL;
    Object.assign(preferences, { partition: params.partition, nodeIntegration: false, nodeIntegrationInSubFrames: false,
      nodeIntegrationInWorker: false, contextIsolation: true, sandbox: true, webSecurity: true,
      allowRunningInsecureContent: false, webviewTag: false, devTools: false });
    session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.setPermissionCheckHandler(() => false);
    session.webRequest.onBeforeRequest(({ url }, callback) => callback({ cancel: !url.startsWith("data:") && !url.startsWith("blob:") && url !== "about:blank" }));
    approved.set(session, params.src);
  });
  contents.on("did-attach-webview", (_event, guest) => {
    const session = guest.session;
    const source = approved.get(session);
    if (!source) return;
    (guest as unknown as { once(event: "destroyed", callback: () => void): void }).once("destroyed", () => {
      if (approved.get(session) === source) approved.delete(session);
    });
    guest.setWindowOpenHandler(() => ({ action: "deny" }));
    const guard = (event: { preventDefault(): void }, url: string) => { if (url !== source && !url.startsWith(`${source}#`)) event.preventDefault(); };
    guest.on("will-navigate", guard);
    guest.on("will-redirect", guard);
    guest.on("will-frame-navigate", event => { if (!event.isMainFrame) event.preventDefault(); else guard(event, event.url); });
  });
}
