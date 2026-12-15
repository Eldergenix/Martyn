import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { AgentAccountConnection, AgentAccountService, AgentAccountServiceId, AgentSetupAction, AgentSetupActionArgs, AgentSetupState } from "../../shared/agent-setup.js";
import { withAutomationFileLock } from "../../shared/node/automation-process-lease.js";
import { praxaConnectorId, praxaConnectorProvider, type PraxaConnectorAccountInventory } from "../../shared/node/praxa-connectors.js";

type Definition = Omit<AgentAccountService, "connections" | "connectMethod"> & { readonly aliases: readonly string[]; readonly signInUrl?: string };
const DEFINITIONS: readonly Definition[] = [
  { id: "google", name: "Google account", description: "Use the Google services you connect, such as Gmail, Calendar, and Drive.", category: "account", domain: "google.com", aliases: ["googlesuper", "google", "google_super", "gmail", "googlecalendar", "google_calendar", "googledrive", "google_drive", "gdrive", "googledocs", "google_docs", "googlesheets"], signInUrl: "https://accounts.google.com/" },
  { id: "link", name: "LINK by Stripe", description: "Use your Link account at supported checkouts. Payments still require your approval.", category: "payments", domain: "link.com", aliases: ["link", "stripe_link", "link_by_stripe"], signInUrl: "https://app.link.com/" },
  { id: "x", name: "X", description: "Connect an X account.", category: "social", domain: "x.com", aliases: ["twitter", "x"], signInUrl: "https://x.com/i/flow/login" },
  { id: "instagram", name: "Instagram", description: "Connect an Instagram account.", category: "social", domain: "instagram.com", aliases: ["instagram"], signInUrl: "https://www.instagram.com/accounts/login/" },
  { id: "facebook", name: "Facebook", description: "Connect a Facebook account.", category: "social", domain: "facebook.com", aliases: ["facebook"], signInUrl: "https://www.facebook.com/login/" },
  { id: "discord", name: "Discord", description: "Connect a Discord account.", category: "social", domain: "discord.com", aliases: ["discord"], signInUrl: "https://discord.com/login" },
  { id: "tiktok", name: "TikTok", description: "Connect a TikTok account.", category: "social", domain: "tiktok.com", aliases: ["tiktok", "tik_tok"], signInUrl: "https://www.tiktok.com/login" },
  { id: "slack", name: "Slack", description: "Connect a Slack workspace.", category: "social", domain: "slack.com", aliases: ["slack"], signInUrl: "https://slack.com/signin" },
  { id: "linkedin", name: "LinkedIn", description: "Connect a LinkedIn account.", category: "social", domain: "linkedin.com", aliases: ["linkedin"], signInUrl: "https://www.linkedin.com/login" },
  { id: "github", name: "GitHub", description: "Connect a GitHub account.", category: "account", domain: "github.com", aliases: ["github"], signInUrl: "https://github.com/login" },
];
type StoredAgent = { phase: "in-progress" | "complete"; step: AgentSetupState["step"]; grants: string[]; pendingBrowser?: { serviceId: AgentAccountServiceId; sessionId: string; url: string } };
type BrowserAccount = { id: string; serviceId: AgentAccountServiceId; sessionId: string; label: string; confirmation: "user" };
type Store = { version: 1; account: string; agents: Record<string, StoredAgent>; browserAccounts: BrowserAccount[] };
type Scope = { account: string; agentId: string; ownerAgentId: string; requiresSetup: boolean; path: string; assertCurrent(): Promise<void> };
export interface AgentSetupServiceOptions {
  readonly dataDir: string;
  readonly getAccountScope: () => string | null | undefined;
  /** Resolve against the current account's roster; null identifies a general chat or group. */
  readonly resolveAgentScope: (agentId: string) => Promise<{ agentId: string; ownerAgentId?: string; requiresSetup?: boolean } | null>;
  readonly connectors: {
    getAccountInventory(): Promise<PraxaConnectorAccountInventory>;
    authenticateServer(serverId: string, accountKey?: string): Promise<unknown>;
  };
  readonly openAuthorizationUrl?: (url: string) => Promise<unknown>;
  readonly startBrowserSignIn?: (request: { agentId: string; serviceId: AgentAccountServiceId; url: string }) => Promise<{ sessionId: string }>;
  /** Called only from the explicit native-renderer confirmation action. Verify this exact owned session. */
  readonly confirmBrowserSignIn?: (request: { agentId: string; serviceId: AgentAccountServiceId; sessionId: string; url: string }) => Promise<{ label?: string }>;
  readonly isBrowserSessionAvailable?: (sessionId: string) => Promise<boolean>;
  readonly cancelBrowserSignIn?: (request: { agentId: string }) => Promise<void>;
  readonly onGrantsChanged?: (agentId: string, accountScope: string) => void;
}
const record = (value: unknown): Record<string, unknown> | undefined => value != null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const hash = (value: string): string => createHash("sha256").update(value).digest("hex");
const validId = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 500 && !/[\0\r\n]/.test(value);
const isConnected = (status: string): boolean => ["active", "connected"].includes(status.toLowerCase());
function authorizationUrl(value: unknown): string {
  if (typeof value !== "string" || value.length > 8192) throw new Error("The connector did not provide a secure sign-in URL.");
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("The connector did not provide a secure sign-in URL.");
  return url.href;
}
function parseStore(raw: unknown, account: string): Store {
  const value = record(raw);
  if (value?.version !== 1 || value.account !== account || record(value.agents) == null || !Array.isArray(value.browserAccounts)) throw new Error("Agent account settings could not be read safely.");
  const agents: Record<string, StoredAgent> = Object.create(null);
  for (const [id, rawAgent] of Object.entries(value.agents as Record<string, unknown>)) {
    const agent = record(rawAgent);
    if (!validId(id) || !agent || !["in-progress", "complete"].includes(String(agent.phase)) || !["connections", "data", "ready"].includes(String(agent.step)) || !Array.isArray(agent.grants) || !agent.grants.every(validId)) throw new Error("Agent account settings are invalid.");
    const pending = record(agent.pendingBrowser);
    if (pending && (!validId(pending.serviceId) || !validId(pending.sessionId) || typeof pending.url !== "string")) throw new Error("Saved account sign-in is invalid.");
    agents[id] = { phase: agent.phase as StoredAgent["phase"], step: agent.step as StoredAgent["step"], grants: [...new Set(agent.grants as string[])], ...(pending == null ? {} : { pendingBrowser: pending as StoredAgent["pendingBrowser"] & {} }) };
  }
  const browserAccounts = value.browserAccounts.map(rawAccount => {
    const row = record(rawAccount);
    if (!row || !validId(row.id) || !validId(row.serviceId) || !validId(row.sessionId) || !validId(row.label) || row.confirmation !== "user") throw new Error("Saved browser account settings are invalid.");
    return row as BrowserAccount;
  });
  return { version: 1, account, agents, browserAccounts };
}

/** Stores identities and grants only. OAuth tokens and browser credentials remain with their existing owners. */
export function createAgentSetupService(options: AgentSetupServiceOptions) {
  let generation = 0;
  async function scopeFor(rawAgentId: unknown, required = true): Promise<Scope | null> {
    if (!validId(rawAgentId)) throw new Error("Choose a Praxa agent.");
    const account = options.getAccountScope(), startedGeneration = generation;
    if (!account) throw new Error("Sign in before setting up an agent.");
    const resolved = await options.resolveAgentScope(rawAgentId);
    if (generation !== startedGeneration || account !== options.getAccountScope()) throw new Error("The signed-in account changed.");
    if (resolved == null) { if (required) throw new Error("Account setup is available for Praxa agents."); return null; }
    const ownerAgentId = resolved.ownerAgentId ?? resolved.agentId;
    if (!validId(ownerAgentId)) throw new Error("The Praxa agent is unavailable.");
    const assertCurrent = async () => {
      if (generation !== startedGeneration || account !== options.getAccountScope()) throw new Error("The signed-in account changed.");
      const current = await options.resolveAgentScope(rawAgentId);
      if (current == null || (current.ownerAgentId ?? current.agentId) !== ownerAgentId || account !== options.getAccountScope()) throw new Error("The agent's account access changed.");
    };
    return { account, agentId: rawAgentId, ownerAgentId, requiresSetup: resolved.requiresSetup === true, path: join(options.dataDir, "agent-setup", `${hash(account)}.json`), assertCurrent };
  }
  async function load(scope: Scope): Promise<Store> {
    await scope.assertCurrent();
    try { return parseStore(JSON.parse(await readFile(scope.path, "utf8")), scope.account); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; return { version: 1, account: scope.account, agents: Object.create(null), browserAccounts: [] }; }
  }
  async function mutate(scope: Scope, update: (store: Store) => void): Promise<Store> {
    return withAutomationFileLock(scope.path, async () => {
      const store = await load(scope); update(store);
      await mkdir(dirname(scope.path), { recursive: true, mode: 0o700 });
      const temporary = `${scope.path}.${process.pid}.${randomUUID()}.tmp`;
      try { await writeFile(temporary, `${JSON.stringify(store)}\n`, { mode: 0o600, flag: "wx" }); await scope.assertCurrent(); await rename(temporary, scope.path); }
      finally { await unlink(temporary).catch(error => { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }); }
      return store;
    });
  }
  function ensureAgent(store: Store, id: string): StoredAgent { return store.agents[id] ??= { phase: "in-progress", step: "connections", grants: [] }; }
  async function inventory(scope: Scope): Promise<{ value: PraxaConnectorAccountInventory; warning?: string }> {
    try { const value = await options.connectors.getAccountInventory(); await scope.assertCurrent(); return { value }; }
    catch (error) { await scope.assertCurrent(); return { value: { catalog: [], connections: [] }, warning: error instanceof Error ? error.message.slice(0, 300) : "Connected accounts are currently unavailable." }; }
  }
  function definitions(value: PraxaConnectorAccountInventory): Definition[] {
    const known = new Set(DEFINITIONS.flatMap(item => item.aliases));
    return [...DEFINITIONS, ...value.catalog.filter(item => !known.has(item.slug.toLowerCase())).map(item => ({ id: `connector:${item.slug}` as const, name: item.name, description: item.description, category: "account" as const, domain: "", aliases: [item.slug], ...(item.logoUrl == null ? {} : { iconUrl: item.logoUrl }) }))];
  }
  async function state(scope: Scope, detail?: { serviceId: AgentAccountServiceId; text: string }): Promise<AgentSetupState> {
    const store = await load(scope), catalog = await inventory(scope), agent = store.agents[scope.ownerAgentId];
    const availableBrowser = new Set<string>();
    if (options.isBrowserSessionAvailable) for (const row of store.browserAccounts) if (await options.isBrowserSessionAvailable(row.sessionId)) availableBrowser.add(row.id);
    await scope.assertCurrent();
    const services = definitions(catalog.value).map((definition): AgentAccountService => {
      const aliases = new Set(definition.aliases.map(value => value.toLowerCase()));
      const catalogEntry = definition.aliases.map(alias => catalog.value.catalog.find(entry => entry.slug.toLowerCase() === alias)).find(Boolean);
      const connections: AgentAccountConnection[] = catalog.value.connections.filter(item => aliases.has(item.slug.toLowerCase())).map(item => {
        const id = praxaConnectorProvider(item);
        return { id, label: item.name || "Default account", connected: isConnected(item.status), enabled: agent?.grants.includes(id) ?? false, kind: "connector", providerIdentifier: id, confirmation: "provider" };
      });
      connections.push(...store.browserAccounts.filter(item => item.serviceId === definition.id).map(item => ({ id: item.id, label: item.label, connected: availableBrowser.has(item.id), enabled: agent?.grants.includes(item.id) ?? false, kind: "browser" as const, confirmation: "user" as const })));
      const { aliases: _aliases, signInUrl, ...publicDefinition } = definition;
      return { ...publicDefinition, ...(catalogEntry?.logoUrl ? { iconUrl: catalogEntry.logoUrl } : {}), connections,
        connectMethod: catalogEntry ? "oauth" : signInUrl && options.startBrowserSignIn && options.confirmBrowserSignIn ? "browser" : "unavailable",
        ...(detail?.serviceId === definition.id ? { detail: detail.text } : definition.id === "link" ? { detail: "Link is a consumer payment account. Connecting Stripe merchant tools does not connect Link or approve purchases." } : {}) };
    });
    return { agentId: scope.agentId, ownerAgentId: scope.ownerAgentId, phase: agent?.phase ?? "not-started", step: agent?.step ?? "connections", services,
      ...(agent?.pendingBrowser == null ? {} : { browserSignIn: agent.pendingBrowser }), ...(catalog.warning == null ? {} : { warning: catalog.warning }) };
  }
  async function dispatch<Action extends AgentSetupAction>(action: Action, args: AgentSetupActionArgs[Action]): Promise<AgentSetupState> {
    const request = record(args);
    const scope = (await scopeFor(request?.agentId))!;
    if (action === "read") return state(scope);
    if (action === "begin") { await mutate(scope, store => { ensureAgent(store, scope.ownerAgentId); }); options.onGrantsChanged?.(scope.ownerAgentId, scope.account); return state(scope); }
    if (action === "setStep") {
      if (!["connections", "data", "ready"].includes(String(request?.step))) throw new Error("Choose a valid setup step.");
      await mutate(scope, store => { ensureAgent(store, scope.ownerAgentId).step = request!.step as AgentSetupState["step"]; }); return state(scope);
    }
    if (action === "finish") { await mutate(scope, store => { const agent = ensureAgent(store, scope.ownerAgentId); agent.phase = "complete"; agent.step = "ready"; }); return state(scope); }
    if (action === "cancelBrowserSignIn") { await options.cancelBrowserSignIn?.({ agentId: scope.ownerAgentId }); await scope.assertCurrent(); await mutate(scope, store => { delete ensureAgent(store, scope.ownerAgentId).pendingBrowser; }); return state(scope); }
    if (!validId(request?.serviceId)) throw new Error("Choose an account service.");
    const current = await state(scope), service = current.services.find(row => row.id === request.serviceId);
    if (!service) throw new Error("This account service is unavailable.");
    if (action === "setGrant") {
      if (!validId(request.connectionId) || typeof request.enabled !== "boolean") throw new Error("Choose a connected account and whether to enable it.");
      const connection = service.connections.find(row => row.id === request.connectionId);
      if (!connection || (request.enabled && !connection.connected)) throw new Error("Reconnect this account before enabling it for the agent.");
      await mutate(scope, store => { const agent = ensureAgent(store, scope.ownerAgentId); agent.grants = request.enabled ? [...new Set([...agent.grants, connection.id])] : agent.grants.filter(id => id !== connection.id); });
      options.onGrantsChanged?.(scope.ownerAgentId, scope.account); return state(scope);
    }
    if (action === "confirmBrowserSignIn") {
      const store = await load(scope), pending = store.agents[scope.ownerAgentId]?.pendingBrowser;
      if (!pending || pending.serviceId !== service.id || !options.confirmBrowserSignIn) throw new Error("Start this account's sign-in in the agent's browser first.");
      const confirmed = await options.confirmBrowserSignIn({ agentId: scope.ownerAgentId, ...pending }); await scope.assertCurrent();
      const id = `browser:${service.id}:${hash(pending.sessionId).slice(0, 24)}`;
      await mutate(scope, next => {
        const agent = ensureAgent(next, scope.ownerAgentId);
        if (agent.pendingBrowser?.sessionId !== pending.sessionId) throw new Error("The account sign-in changed. Open setup again.");
        next.browserAccounts = [...next.browserAccounts.filter(row => row.id !== id), { id, serviceId: service.id, sessionId: pending.sessionId, label: confirmed.label?.slice(0, 200) || `${service.name} · signed in by you`, confirmation: "user" }];
        agent.grants = [...new Set([...agent.grants, id])]; delete agent.pendingBrowser;
      });
      options.onGrantsChanged?.(scope.ownerAgentId, scope.account); return state(scope);
    }
    if (action !== "connect") throw new Error("Unknown agent setup action.");
    // Reusing a confirmed connection is a local grant change, never another OAuth flow.
    const existing = service.connections.filter(row => row.connected);
    if (existing.length === 1) return dispatch("setGrant", { agentId: scope.agentId, serviceId: service.id, connectionId: existing[0]!.id, enabled: true });
    if (existing.length > 1) return state(scope, { serviceId: service.id, text: "Choose the account switches you want to enable for this agent." });
    const catalog = await inventory(scope), definition = definitions(catalog.value).find(row => row.id === service.id)!;
    const entry = definition.aliases.map(alias => catalog.value.catalog.find(row => row.slug.toLowerCase() === alias)).find(Boolean);
    await mutate(scope, store => { ensureAgent(store, scope.ownerAgentId); });
    if (entry) {
      const result = record(await options.connectors.authenticateServer(praxaConnectorId(entry.slug), "default")); await scope.assertCurrent();
      if (result?.status === "already-authenticated") return state(scope, { serviceId: service.id, text: "Connected. Enable the account switch to give this agent access." });
      if (result?.status !== "started" || !options.openAuthorizationUrl) throw new Error(typeof result?.message === "string" ? result.message : "This account's sign-in is unavailable.");
      await options.openAuthorizationUrl(authorizationUrl(result.authorizationUrl)); await scope.assertCurrent();
      return state(scope, { serviceId: service.id, text: "Complete sign-in, then enable the connected account for this agent." });
    }
    if (!definition.signInUrl || !options.startBrowserSignIn || !options.confirmBrowserSignIn) throw new Error("This account is not available through the connected-app service yet.");
    const started = await options.startBrowserSignIn({ agentId: scope.ownerAgentId, serviceId: service.id, url: definition.signInUrl }); await scope.assertCurrent();
    if (!validId(started.sessionId)) throw new Error("The account browser did not start.");
    await mutate(scope, store => { ensureAgent(store, scope.ownerAgentId).pendingBrowser = { serviceId: service.id, sessionId: started.sessionId, url: definition.signInUrl! }; });
    return state(scope, { serviceId: service.id, text: "Sign in yourself in the browser, then confirm here. Praxa does not receive your password." });
  }
  async function filterTools(agentId: string, tools: unknown): Promise<unknown[]> {
    const scope = await scopeFor(agentId, false), rows = Array.isArray(tools) ? tools : [];
    if (!scope) return rows;
    const store = await load(scope), agent = store.agents[scope.ownerAgentId]; await scope.assertCurrent();
    if (!agent && !scope.requiresSetup) return rows;
    const grants = new Set(agent?.grants ?? []);
    return rows.filter(row => { const provider = record(row)?.providerIdentifier; return typeof provider === "string" && (!provider.startsWith("praxa:") || grants.has(provider)); });
  }
  async function assertToolAccess(agentId: string, providerIdentifier: string): Promise<void> {
    if (!validId(providerIdentifier)) throw new Error("A connected account identity is required.");
    const scope = await scopeFor(agentId, false);
    if (!scope || !providerIdentifier.startsWith("praxa:")) return;
    const agent = (await load(scope)).agents[scope.ownerAgentId]; await scope.assertCurrent();
    if ((agent || scope.requiresSetup) && !agent?.grants.includes(providerIdentifier)) throw new Error("This account is not enabled for this Praxa agent. Enable it in the agent's account setup.");
  }
  async function assertBrowserAccess(agentId: string, rawUrl: string): Promise<void> {
    const scope = await scopeFor(agentId, false);
    if (!scope) return;
    const store = await load(scope), agent = store.agents[scope.ownerAgentId];
    if (!agent && !scope.requiresSetup) return;
    const url = new URL(rawUrl), host = url.hostname.toLowerCase();
    const domainMatches = (domain: string) => host === domain || host.endsWith(`.${domain}`);
    const service = DEFINITIONS.find(row => domainMatches(row.domain)
      || (row.id === "x" && domainMatches("twitter.com"))
      || (row.id === "google" && ["gmail.com", "youtube.com"].some(domainMatches))
      || (row.id === "link" && host === "checkout.stripe.com"));
    if (!service) return;
    const accounts = store.browserAccounts.filter(row => row.serviceId === service.id && agent?.grants.includes(row.id));
    let allowed = false;
    if (options.isBrowserSessionAvailable) for (const account of accounts) if (await options.isBrowserSessionAvailable(account.sessionId)) { allowed = true; break; }
    await scope.assertCurrent();
    if (!allowed) throw new Error(`Enable the ${service.name} browser account in this agent's setup before allowing it to use that signed-in site.`);
  }
  return { dispatch, filterTools, assertToolAccess, assertBrowserAccess, reset: () => { generation++; }, dispose: () => { generation++; } };
}
