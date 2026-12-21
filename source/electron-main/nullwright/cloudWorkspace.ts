import { stripeHandoff, type Billing, type BillingAction, type HostedAction, type HostedResult } from "../../../apps/shared/plans.js";
import { BrowserWindow, dialog, session, shell } from "electron";
import type { AccountProvider, MartynAccount } from "../../shared/nullwright.js";

const origin = "https://app.martyn-ai.com";
const home = origin + "/?desktop=1";
const device = /^https:\/\/app\.martyn-ai\.com\/device\?code=[A-Z0-9]{4}-[A-Z0-9]{4}(?:&provider=(?:apple|google))?$/;
const signup = origin + "/signup?desktop=1";
const isHome = (url: string) => [home, signup].includes(url.split("#", 1)[0] ?? "");
const profileForCloud = () => session.fromPartition("persist:martyn-cloud", { cache: false });
let workspace: BrowserWindow | undefined;

// Email credentials are entered only in Martyn's hosted, sandboxed page.
// It shares neither the local preload nor the browsing panel's session.
export async function openCloudWorkspace(mode?: "login" | "signup") {
  const target = mode === "signup" ? signup : home;
  if (workspace && !workspace.isDestroyed()) {
    if (mode && workspace.webContents.getURL() !== target && !(await cloudAccount()).user) {
      if (workspace && !workspace.isDestroyed()) await workspace.loadURL(target);
    }
    if (!workspace || workspace.isDestroyed()) return;
    if (workspace.isMinimized()) workspace.restore();
    workspace.show();
    workspace.focus();
    return;
  }
  const profile = profileForCloud();
  profile.setPermissionRequestHandler((_contents, _permission, allow) => allow(false));
  profile.setPermissionCheckHandler(() => false);
  profile.setDevicePermissionHandler(() => false);
  profile.setDisplayMediaRequestHandler((_request, respond) => respond({}));
  profile.webRequest.onBeforeRequest(({ url, resourceType }, respond) => {
    const allowed = resourceType === "mainFrame" ? isHome(url)
      : resourceType !== "subFrame" && url.startsWith(origin + "/");
    respond({ cancel: !allowed });
  });

  const win = new BrowserWindow({
    title: "Martyn • Cloud workspace", width: 1280, height: 820, minWidth: 390, minHeight: 540,
    backgroundColor: "#000000", autoHideMenuBar: true,
    webPreferences: {
      session: profile, sandbox: true, contextIsolation: true, nodeIntegration: false,
      webSecurity: true, webviewTag: false, navigateOnDragDrop: false, spellcheck: false,
      devTools: false, disableDialogs: true,
    },
  });
  workspace = win;
  win.once("closed", () => { if (workspace === win) workspace = undefined; });
  const page = win.webContents;
  page.on("will-frame-navigate", event => { if (!event.isMainFrame || !isHome(event.url)) event.preventDefault(); });
  page.on("will-redirect", event => event.preventDefault());
  page.on("login", (event, _details, _auth, reply) => { event.preventDefault(); reply(); });
  page.setWindowOpenHandler(({ url, postBody }) => {
    // Only browser pairing and Stripe-hosted account pages may leave the cloud window.
    if (!postBody && isHome(page.getURL()) && (device.test(url) || stripeHandoff(url))) {
      void shell.openExternal(url).catch(() => {
        if (!win.isDestroyed()) void dialog.showMessageBox(win, {
          type: "warning", message: "Could not open your browser.",
          detail: "Check your default browser settings and try again.",
        });
      });
    }
    return { action: "deny" };
  });
  try {
    await win.loadURL(target);
  } catch {
    if (win.isDestroyed()) return;
    win.destroy();
    throw new Error("Could not open Cloud workspace. Check your connection and try again.");
  }
}

// The Chromium partition owns both HttpOnly cookies. Only display fields
// and the short public comparison code may reach the local renderer.
async function request(route: "session" | "device/start" | "device/poll" | "logout" | "profile" | "billing" | "chat", cancel?: AbortSignal, owner?: string, data?: object) {
  let response: Response;
  try {
    response = await profileForCloud().fetch(origin + "/api/" + route, {
      credentials: "include", cache: "no-store", redirect: "error",
      signal: AbortSignal.any([AbortSignal.timeout(route === "chat" ? 105000 : route === "billing" ? 45000 : 15000), ...(cancel ? [cancel] : [])]),
      ...(route !== "session" && {
        method: "POST", headers: { Origin: origin, "Content-Type": "application/json",
          ...(owner && { "X-Martyn-Account": owner }) }, body: JSON.stringify(data ?? {}),
      }),
    });
  } catch { throw new Error("Couldn’t reach Martyn. Check your connection and try again."); }
  if (response.status === 410) throw new Error("This code expired. Start sign-in again.");
  if (response.status === 429) throw new Error("Too many attempts. Wait a minute and try again.");
  const result = await response.json().catch(() => null);
  if (!response.ok && typeof result?.error === "string") throw new Error(result.error);
  if (!response.ok) throw new Error("Could not update your Martyn account. Try again.");
  if (!result || typeof result !== "object") throw new Error("Martyn couldn’t confirm your account. Try again.");
  return result;
}

export async function hostedChat(owner: string, action: HostedAction): Promise<HostedResult> {
  if (!owner || !action?.id) throw new Error("Check your account.");
  const result = await request("chat", undefined, owner, action);
  if (result.pending === true) return { pending: true };
  if (typeof result.text !== "string" || !result.usage) throw new Error("Incomplete hosted model response.");
  return result as HostedResult;
}

export async function cloudBilling(owner: string, action: BillingAction): Promise<Billing | null> {
  if (!owner || !action?.kind) throw new Error("Check your account.");
  const result = await request("billing", undefined, owner, action);
  if (action.kind === "balance" || action.kind === "approve") {
    if (!Array.isArray(result.orders)) throw new Error("Could not read your balance.");
    return result as Billing;
  }
  if (!stripeHandoff(result.url)) throw new Error("Unexpected billing link.");
  await shell.openExternal(result.url);
  return null;
}

export async function updateCloudProfile(owner: string, patch: { username: string; avatar?: string | null }) {
  if (!owner || typeof patch?.username !== "string") throw new Error("Check your profile.");
  const { user } = await request("profile", undefined, owner, { username: patch.username, avatar: patch.avatar });
  if (user?.id !== owner) throw new Error("Refresh your profile and try again.");
}

export async function cloudAccount(): Promise<MartynAccount> {
  const { user, providers } = await request("session");
  if (!providers || user !== null && (!user || typeof user.id !== "string" || typeof user.email !== "string" || typeof user.name !== "string"))
    throw new Error("Martyn returned an incomplete account. Reconnect to try again.");
  return {
    user: user && { id: user.id, name: user.name, email: user.email,
      username: typeof user.username === "string" ? user.username : null,
      avatar: typeof user.avatar === "string" && user.avatar.startsWith("data:image/jpeg;base64,") ? user.avatar : null,
      provider: user.provider === "google" || user.provider === "apple" ? user.provider : null },
    providers: { google: providers.google === true, apple: providers.apple === true },
  };
}

let pairing: { url: string; expires: number; task: AbortController } | undefined;
let pending = false;
export async function linkCloud(provider: AccountProvider) {
  if (pending) throw new Error("Sign-in is already in progress.");
  if (!["apple", "google", "browser"].includes(provider)) throw new Error("Choose a supported sign-in method.");
  pending = true;
  try {
    const { user, providers } = await cloudAccount();
    if (user) throw new Error("Already signed in. Refresh your account.");
    if (provider !== "browser" && !providers[provider]) throw new Error("This sign-in method is unavailable.");
    const { code } = await request("device/start");
    const url = origin + "/device?code=" + code + (provider === "browser" ? "" : "&provider=" + provider);
    if (typeof code !== "string" || !device.test(url)) throw new Error("Couldn’t start browser sign-in.");
    pairing = { url, expires: Date.now() + 300000, task: new AbortController() };
    return code;
  } finally { pending = false; }
}

export async function cloudPair(action: "check" | "reopen" | "cancel") {
  if (action === "cancel") { pairing?.task.abort(); pairing = undefined; return false; }
  const attempt = pairing;
  if (!attempt || Date.now() >= attempt.expires) {
    pairing = undefined;
    throw new Error("This code expired. Start sign-in again.");
  }
  if (action === "reopen") {
    await shell.openExternal(attempt.url).catch(() => { throw new Error("Couldn’t open your default browser."); });
    return false;
  }
  if (action !== "check" || pending) return false;
  pending = true;
  try {
    const state = await request("device/poll", attempt.task.signal);
    if (state.pending === true || pairing !== attempt) return false;
    if (state.ok !== true) throw new Error("Browser sign-in could not be confirmed.");
    pairing = undefined;
    if (workspace && !workspace.isDestroyed()) workspace.webContents.reload();
    return true;
  } finally { pending = false; }
}

export async function signOutCloud() {
  if (pending) throw new Error("Wait for sign-in to finish.");
  pairing = undefined;
  if ((await request("logout")).ok !== true) throw new Error("Couldn’t confirm sign-out. Please retry.");
  if (workspace && !workspace.isDestroyed()) workspace.webContents.reload();
}
