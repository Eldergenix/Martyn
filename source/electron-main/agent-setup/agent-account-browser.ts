import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { BrowserWindow, BrowserWindowConstructorOptions } from "electron";
import type { AgentAccountServiceId } from "../../shared/agent-setup.js";
import { withAutomationFileLock } from "../../shared/node/automation-process-lease.js";
import { WORKSPACE_BROWSER_PARTITION_PREFIX } from "../browser/workspace-browser-security.js";

type SignInWindow = Pick<BrowserWindow, "webContents" | "loadURL" | "isDestroyed" | "close" | "focus" | "show" | "on">;
type Definition = { name: string; url: string; hosts: readonly string[] };
const PROVIDERS: Record<string, Definition> = {
  google: { name: "Google account", url: "https://accounts.google.com/", hosts: ["google.com"] },
  link: { name: "LINK by Stripe", url: "https://app.link.com/", hosts: ["link.com", "stripe.com"] },
  x: { name: "X", url: "https://x.com/i/flow/login", hosts: ["x.com", "twitter.com"] },
  instagram: { name: "Instagram", url: "https://www.instagram.com/accounts/login/", hosts: ["instagram.com", "facebook.com"] },
  facebook: { name: "Facebook", url: "https://www.facebook.com/login/", hosts: ["facebook.com"] },
  discord: { name: "Discord", url: "https://discord.com/login", hosts: ["discord.com"] },
  tiktok: { name: "TikTok", url: "https://www.tiktok.com/login", hosts: ["tiktok.com"] },
  slack: { name: "Slack", url: "https://slack.com/signin", hosts: ["slack.com"] },
  linkedin: { name: "LinkedIn", url: "https://www.linkedin.com/login", hosts: ["linkedin.com"] },
  github: { name: "GitHub", url: "https://github.com/login", hosts: ["github.com"] },
};
const IDENTITY_HOSTS = ["accounts.google.com", "appleid.apple.com", "account.apple.com", "login.microsoftonline.com", "login.live.com"];
const hash = (value: string): string => createHash("sha256").update(value).digest("hex");
const validId = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 500 && !/[\0\r\n]/.test(value);
function provider(id: AgentAccountServiceId, url: string): Definition {
  const definition = Object.hasOwn(PROVIDERS, id) ? PROVIDERS[id] : undefined;
  if (!definition || url !== definition.url) throw new Error("This account does not have a supported browser sign-in.");
  return definition;
}
function allowedUrl(value: string, hosts: readonly string[]): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port && hosts.some(host => url.hostname === host || url.hostname.endsWith(`.${host}`));
  } catch { return false; }
}
interface ConfirmedAccount { sessionId: string; serviceId: AgentAccountServiceId; confirmedAt: number }
interface SavedAccounts { version: 1; account: string; accounts: ConfirmedAccount[] }
interface Pending { readonly account: string; readonly agentId: string; readonly serviceId: AgentAccountServiceId; readonly sessionId: string; readonly window: SignInWindow; readonly definition: Definition }
export interface AgentAccountBrowserOptions {
  readonly dataDir: string;
  readonly getAccountKey: () => string | null | undefined | Promise<string | null | undefined>;
  readonly createWindow: (options: BrowserWindowConstructorOptions) => SignInWindow;
  readonly assertAgentAccess?: (agentId: string) => Promise<void>;
}

/** User-driven browser sign-in; never claims OAuth verification or reads passwords, page text, or cookies. */
export function createAgentAccountBrowser(options: AgentAccountBrowserOptions) {
  const pending = new Map<string, Pending>();
  let generation = 0, disposed = false;
  const accountScope = async () => {
    const epoch = generation, account = await options.getAccountKey();
    if (disposed || !account || epoch !== generation) throw new Error("Sign in before connecting an account.");
    return { account, file: join(options.dataDir, "agent-browser-accounts", `${hash(account)}.json`), assertCurrent: async () => {
      if (disposed || generation !== epoch || await options.getAccountKey() !== account) throw new Error("The signed-in account changed.");
    } };
  };
  async function read(scope: Awaited<ReturnType<typeof accountScope>>): Promise<SavedAccounts> {
    await scope.assertCurrent();
    let raw: unknown;
    try { raw = JSON.parse(await readFile(scope.file, "utf8")); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, account: hash(scope.account), accounts: [] }; throw error; }
    const value = raw as Partial<SavedAccounts> | null;
    if (!value || value.version !== 1 || value.account !== hash(scope.account) || !Array.isArray(value.accounts) || !value.accounts.every(row => row && validId(row.sessionId) && typeof row.serviceId === "string" && Object.hasOwn(PROVIDERS, row.serviceId) && Number.isFinite(row.confirmedAt))) throw new Error("Saved browser account confirmations are invalid.");
    await scope.assertCurrent();
    return value as SavedAccounts;
  }
  const close = (entry: Pending): void => {
    if (pending.get(entry.agentId) === entry) pending.delete(entry.agentId);
    if (!entry.window.isDestroyed()) entry.window.close();
  };
  const service = {
    async startBrowserSignIn(request: { agentId: string; serviceId: AgentAccountServiceId; url: string }): Promise<{ sessionId: string }> {
      if (!validId(request.agentId)) throw new Error("Choose a Praxa agent.");
      const definition = provider(request.serviceId, request.url), scope = await accountScope();
      await options.assertAgentAccess?.(request.agentId); await scope.assertCurrent();
      const existing = pending.get(request.agentId);
      if (existing && existing.account === scope.account && existing.serviceId === request.serviceId && !existing.window.isDestroyed()) {
        existing.window.show(); existing.window.focus(); return { sessionId: existing.sessionId };
      }
      if (existing) close(existing);
      const window = options.createWindow({ width: 1040, height: 780, minWidth: 480, minHeight: 520, show: true, title: `Connect ${definition.name} · Praxa`, autoHideMenuBar: true,
        webPreferences: { partition: `${WORKSPACE_BROWSER_PARTITION_PREFIX}${hash(scope.account)}`, nodeIntegration: false, nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false, contextIsolation: true, sandbox: true, webSecurity: true, allowRunningInsecureContent: false, webviewTag: false, devTools: false } });
      // One shared profile per Praxa account means reconnection preserves the same opaque identity.
      const entry: Pending = { account: scope.account, agentId: request.agentId, serviceId: request.serviceId, sessionId: `pba-${hash(`${scope.account}\0${request.serviceId}`)}`, window, definition };
      pending.set(request.agentId, entry);
      const allowedHosts = [...definition.hosts, ...IDENTITY_HOSTS];
      window.webContents.on("will-navigate", (event, url) => { if (!allowedUrl(url, allowedHosts)) event.preventDefault(); });
      window.webContents.on("will-redirect", (event, url) => { if (!allowedUrl(url, allowedHosts)) event.preventDefault(); });
      window.webContents.on("will-frame-navigate", event => {
        if (!event.isMainFrame && (event.url === "about:blank" || event.url === "about:srcdoc")) return;
        if (!allowedUrl(event.url, allowedHosts)) event.preventDefault();
      });
      window.webContents.setWindowOpenHandler(({ url }) => {
        // OAuth popups remain in the same isolated sign-in window and session; no arbitrary external launch.
        if (allowedUrl(url, allowedHosts)) void (async () => { await scope.assertCurrent(); if (!window.isDestroyed() && pending.get(request.agentId) === entry) await window.loadURL(url); })().catch(() => undefined);
        return { action: "deny" };
      });
      window.on("closed", () => { if (pending.get(request.agentId) === entry) pending.delete(request.agentId); });
      try { await window.loadURL(definition.url); await scope.assertCurrent(); }
      catch (error) { close(entry); throw error; }
      return { sessionId: entry.sessionId };
    },
    async confirmBrowserSignIn(request: { agentId: string; serviceId: AgentAccountServiceId; sessionId: string; url: string }): Promise<{ label: string }> {
      provider(request.serviceId, request.url);
      const scope = await accountScope(), entry = pending.get(request.agentId);
      await options.assertAgentAccess?.(request.agentId); await scope.assertCurrent();
      if (!entry || entry.account !== scope.account || entry.serviceId !== request.serviceId || entry.sessionId !== request.sessionId || entry.window.isDestroyed() || !allowedUrl(entry.window.webContents.getURL(), entry.definition.hosts)) throw new Error("Complete sign-in in this agent's account window, return to the account website, then confirm.");
      await withAutomationFileLock(scope.file, async () => {
        const saved = await read(scope);
        saved.accounts = [...saved.accounts.filter(row => row.sessionId !== entry.sessionId), { sessionId: entry.sessionId, serviceId: entry.serviceId, confirmedAt: Date.now() }];
        await mkdir(dirname(scope.file), { recursive: true, mode: 0o700 });
        const temporary = `${scope.file}.${process.pid}.${randomUUID()}.tmp`;
        try { await writeFile(temporary, `${JSON.stringify(saved)}\n`, { flag: "wx", mode: 0o600 }); await scope.assertCurrent(); await rename(temporary, scope.file); }
        finally { await unlink(temporary).catch(error => { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }); }
      });
      close(entry);
      return { label: `${entry.definition.name} browser profile · confirmed by you` };
    },
    async isBrowserSessionAvailable(sessionId: string): Promise<boolean> {
      if (!validId(sessionId)) return false;
      const scope = await accountScope(), saved = await read(scope);
      return saved.accounts.some(row => row.sessionId === sessionId);
    },
    async cancelBrowserSignIn(request: { agentId: string }): Promise<void> {
      const scope = await accountScope(), entry = pending.get(request.agentId);
      if (entry && entry.account === scope.account) close(entry);
    },
    reset(): void { generation++; for (const entry of [...pending.values()]) close(entry); },
    dispose(): void { disposed = true; service.reset(); },
  };
  return service;
}
