export const WORKSPACE_BROWSER_PARTITION_PREFIX = "persist:praxa-workspace-browser-";
export const WORKSPACE_BROWSER_OPEN_TAB_EVENT = "praxa-workspace-browser-open-tab";

interface PreventableBrowserEvent { preventDefault(): void }

export interface WorkspaceBrowserGuest {
  readonly id: number;
  readonly session?: unknown;
  getLastWebPreferences(): { readonly partition?: unknown } | undefined;
  setWindowOpenHandler(handler: (details: { readonly url: string }) => { readonly action: "deny" }): void;
  on(event: "input-event", listener: (event: unknown, input: { readonly type: string }) => void): void;
  on(event: "will-navigate" | "will-redirect", listener: (event: PreventableBrowserEvent, url: string) => void): void;
  on(event: "will-frame-navigate", listener: (event: PreventableBrowserEvent & { readonly isMainFrame: boolean; readonly url: string }) => void): void;
}

export interface WorkspaceBrowserEmbedder {
  isDestroyed(): boolean;
  executeJavaScript(script: string, userGesture: boolean): Promise<unknown>;
  on(event: "will-attach-webview", listener: (event: PreventableBrowserEvent, preferences: Record<string, unknown>, params: Record<string, unknown>) => void): void;
  on(event: "did-attach-webview", listener: (event: unknown, guest: WorkspaceBrowserGuest) => void): void;
}

function isWorkspaceBrowserPartition(value: unknown): value is string {
  return typeof value === "string" && /^persist:praxa-workspace-browser-[a-f0-9]{64}$/.test(value);
}

function safeBrowserUrl(value: string): string | null {
  if (value === "about:blank") return value;
  if (value.length > 8_192) return null;
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

/** Register after the VNC attach guard so regular browser pages receive no preload. */
export function installWorkspaceBrowserSecurity(contents: WorkspaceBrowserEmbedder, getSession?: (partition: string) => unknown): void {
  const approvedPartitions = new Set<string>();
  contents.on("will-attach-webview", (event, preferences, params) => {
    if (typeof params.partition !== "string" || !params.partition.startsWith(WORKSPACE_BROWSER_PARTITION_PREFIX)) return;
    if (!isWorkspaceBrowserPartition(params.partition) || typeof params.src !== "string" || safeBrowserUrl(params.src) == null) {
      event.preventDefault();
      return;
    }
    delete preferences.preload;
    delete preferences.preloadURL;
    preferences.partition = params.partition;
    preferences.nodeIntegration = false;
    preferences.nodeIntegrationInSubFrames = false;
    preferences.nodeIntegrationInWorker = false;
    preferences.contextIsolation = true;
    preferences.sandbox = true;
    preferences.webSecurity = true;
    preferences.allowRunningInsecureContent = false;
    preferences.webviewTag = false;
    approvedPartitions.add(params.partition);
  });

  contents.on("did-attach-webview", (_event, guest) => {
    // Electron consumes the partition into Session and can omit it from preferences.
    const partition = getSession == null ? guest.getLastWebPreferences()?.partition
      : [...approvedPartitions].find((candidate) => guest.session === getSession(candidate));
    if (!isWorkspaceBrowserPartition(partition)) return;
    let lastUserInputAt = 0;
    guest.on("input-event", (_inputEvent, input) => {
      if (input.type === "mouseDown" || input.type === "keyDown") lastUserInputAt = Date.now();
    });
    const guardNavigation = (event: PreventableBrowserEvent, url: string) => {
      if (safeBrowserUrl(url) == null) event.preventDefault();
    };
    guest.on("will-navigate", guardNavigation);
    guest.on("will-redirect", guardNavigation);
    guest.on("will-frame-navigate", (event) => {
      // Harmless blank/srcdoc frames are used by standard sites; main-page URLs
      // and every other frame destination stay within the web protocols.
      if (!event.isMainFrame && (event.url === "about:blank" || event.url === "about:srcdoc")) return;
      guardNavigation(event, event.url);
    });
    guest.setWindowOpenHandler(({ url }) => {
      const safeUrl = safeBrowserUrl(url);
      if (safeUrl != null && lastUserInputAt !== 0 && Date.now() - lastUserInputAt <= 1_500 && !contents.isDestroyed()) {
        const detail = JSON.stringify({ guestId: guest.id, url: safeUrl });
        // Only an account-owned guest id and a validated URL cross into the
        // trusted renderer; the page receives no desktop IPC or Node bridge.
        void contents.executeJavaScript(`window.dispatchEvent(new CustomEvent(${JSON.stringify(WORKSPACE_BROWSER_OPEN_TAB_EVENT)}, { detail: ${detail} }));`, false).catch(() => undefined);
      }
      return { action: "deny" };
    });
  });
}
