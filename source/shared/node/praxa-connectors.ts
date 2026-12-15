import { createHash, randomUUID } from "node:crypto";

const PREFIX = "praxa:";
const ENDPOINT = "/api/composio/desktop";
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_ARGUMENT_BYTES = 128 * 1024;

type JsonRecord = Record<string, unknown>;
export interface PraxaConnectorCatalogEntry {
  readonly slug: string; readonly name: string; readonly description: string;
  readonly logoUrl?: string; readonly toolkit?: string;
}
export interface PraxaConnectorConnection {
  readonly id: string; readonly slug: string; readonly toolkit: string;
  readonly name: string; readonly status: string; readonly isDefault: boolean;
}
export interface PraxaConnectorAccountInventory { readonly catalog: readonly PraxaConnectorCatalogEntry[]; readonly connections: readonly PraxaConnectorConnection[] }
interface Snapshot { readonly userId: string; readonly catalog: PraxaConnectorCatalogEntry[]; readonly connections: PraxaConnectorConnection[] }
export interface PraxaConnectorTool {
  readonly name: string; readonly providerIdentifier: string; readonly clientKey: string;
  readonly toolName: string; readonly description: string; readonly inputSchema: JsonRecord;
}
export interface PraxaConnectorResult {
  readonly result: { readonly case: "success" | "error"; readonly value: JsonRecord };
  readonly connectorApproval?: JsonRecord;
}
export interface PraxaConnectorSettings {
  scopeToAccount?(scope: string): void;
  getPraxaConnectorInstallSlugs?(accountScope: string): readonly string[];
  setPraxaConnectorInstallSlugs?(accountScope: string, slugs: readonly string[]): void;
  getMcpDisabledToolsByServerId(): Record<string, string[]>;
  setMcpDisabledToolsByServerId(value: Record<string, string[]>): void;
  getMcpCustomInstructionsByServerId(): Record<string, string>;
  setMcpCustomInstructionByServerId(args: { serverId: string; displayName: string; value: string; mirrorLegacyName: boolean }): void;
}
export interface PraxaConnectorAuthCallback { readonly redirectUri: string; readonly completed: Promise<void>; close(): void }
export interface PraxaConnectorAdapterOptions {
  readonly apiOrigin?: string;
  /** The auth service validates this token; the adapter always supplies the explicit Praxa origin. */
  readonly getAccessToken: (options: { backendUrl: string }) => Promise<string>;
  readonly settingsStore?: PraxaConnectorSettings;
  readonly fetch?: typeof fetch;
  readonly startAuthCallback?: () => Promise<PraxaConnectorAuthCallback>;
  /** Native user confirmation only. Never expose this callback as a model tool. */
  readonly confirmAction?: (action: JsonRecord) => Promise<boolean>;
  readonly onConnectorAuth?: (event: JsonRecord) => void;
  readonly requestTimeoutMs?: number;
  readonly authPollIntervalMs?: number;
  readonly authTimeoutMs?: number;
}

class ConnectorHttpError extends Error {
  constructor(readonly status: number, payload?: unknown) {
    const reason = payload != null && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as JsonRecord).reason ?? (payload as JsonRecord).code : undefined;
    super(status === 402 && reason === "connector_limit_reached"
      ? "Connector limit reached for your plan — upgrade to connect more apps."
      : `Praxa connectors request failed (${status}).`);
  }
}
function record(value: unknown): JsonRecord {
  if (value == null || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid Praxa connectors response.");
  return value as JsonRecord;
}
function text(value: unknown, maximum = 2048): string {
  if (typeof value !== "string" || !value || value.length > maximum) throw new Error("Invalid Praxa connector identifier or text.");
  return value;
}
function optionalText(value: unknown, maximum = 4096): string | undefined { return typeof value === "string" && value.length <= maximum ? value : undefined; }
function httpsUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 8192) return undefined;
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password ? url.toString() : undefined; }
  catch { return undefined; }
}
export function praxaConnectorOrigin(value: string): string {
  const url = new URL(value);
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash ||
    (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))) {
    throw new Error("PRAXA_API_ORIGIN must be an HTTPS origin; HTTP is allowed only on loopback.");
  }
  return url.origin;
}
export function isPraxaConnectorIdentifier(value: unknown): value is string { return typeof value === "string" && value.startsWith(PREFIX); }
export function praxaConnectorId(slug: string): string {
  if (!/^[a-z0-9][a-z0-9_-]{0,79}$/.test(slug)) throw new Error("Invalid Praxa connector slug.");
  return `${PREFIX}${slug}`;
}
export function praxaConnectorProvider(connection: Pick<PraxaConnectorConnection, "slug" | "id">): string { return `${praxaConnectorId(connection.slug)}:${encodeURIComponent(connection.id)}`; }
function slugFromId(id: string): string {
  if (!isPraxaConnectorIdentifier(id) || id.slice(PREFIX.length).includes(":")) throw new Error("Unknown Praxa connector.");
  const slug = text(id.slice(PREFIX.length), 80);
  if (praxaConnectorId(slug) !== id) throw new Error("Invalid Praxa connector identifier.");
  return slug;
}
function connected(connection: PraxaConnectorConnection): boolean { return ["active", "connected"].includes(connection.status.toLowerCase()); }
function toolAlias(provider: string, toolName: string): string {
  const key = createHash("sha256").update(`${provider}\0${toolName}`).digest("hex").slice(0, 20);
  return `mcp__praxa_${key}_${toolName.replace(/[^a-zA-Z0-9_]/g, "_").slice(0, 32)}`;
}
function errorResult(message: string, connectorApproval?: JsonRecord): PraxaConnectorResult {
  return { result: { case: "error", value: { error: message } }, ...(connectorApproval == null ? {} : { connectorApproval }) };
}
function memorySettings(): PraxaConnectorSettings {
  let disabled: Record<string, string[]> = {}, instructions: Record<string, string> = {};
  const installs = new Map<string, string[]>();
  return {
    scopeToAccount: () => { disabled = {}; instructions = {}; },
    getPraxaConnectorInstallSlugs: (scope) => [...(installs.get(scope) ?? [])],
    setPraxaConnectorInstallSlugs: (scope, slugs) => { installs.set(scope, [...slugs]); },
    getMcpDisabledToolsByServerId: () => disabled,
    setMcpDisabledToolsByServerId: (value) => { disabled = value; },
    getMcpCustomInstructionsByServerId: () => instructions,
    setMcpCustomInstructionByServerId: ({ serverId, value }) => { instructions = { ...instructions, [serverId]: value }; },
  };
}
function subject(token: string): string {
  try { return text(record(JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"))).sub, 200); }
  catch { throw new Error("Praxa connectors require an authenticated user session."); }
}
async function boundedJson(response: Response): Promise<unknown> {
  if (!response.body) throw new Error("Praxa connectors returned an empty response.");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.byteLength;
      if (size > MAX_RESPONSE_BYTES) { await reader.cancel(); throw new Error("Praxa connectors response exceeded the size limit."); }
      chunks.push(item.value);
    }
  } finally { reader.releaseLock(); }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/** Composio account and tool facade. Existing local/custom MCP managers remain separate. */
export class PraxaConnectorAdapter {
  readonly apiOrigin: string;
  private settings: PraxaConnectorSettings;
  private owner: string | undefined;
  private generation = 0;
  private disposed = false;
  private lifetime = new AbortController();
  private snapshot: Snapshot | undefined;
  private readonly sessions = new Map<string, Promise<string>>();
  private readonly tools = new Map<string, Promise<PraxaConnectorTool[]>>();
  private readonly callbacks = new Set<PraxaConnectorAuthCallback>();
  private readonly installedSlugs = new Set<string>();
  private observer: ((event: JsonRecord) => void) | undefined;

  constructor(private readonly options: PraxaConnectorAdapterOptions) {
    this.apiOrigin = options.apiOrigin?.trim() ? praxaConnectorOrigin(options.apiOrigin) : "";
    this.settings = options.settingsStore ?? memorySettings();
  }
  setSettingsStore(settings: PraxaConnectorSettings): void { this.settings = settings; }
  private assertCurrent(generation: number): void {
    if (this.disposed || generation !== this.generation) throw new Error("Praxa connector account changed during the request.");
  }
  private clearAccount(): void {
    this.generation++;
    this.lifetime.abort(); this.lifetime = new AbortController();
    this.snapshot = undefined; this.sessions.clear(); this.tools.clear(); this.installedSlugs.clear();
    for (const callback of this.callbacks) callback.close();
    this.callbacks.clear();
  }
  private async credentials(): Promise<{ token: string; owner: string; generation: number }> {
    if (this.disposed) throw new Error("Praxa connectors are closed.");
    if (!this.apiOrigin) throw new Error("Praxa connectors require PRAXA_API_ORIGIN to point to the authenticated connector backend.");
    const initialGeneration = this.generation, initialOwner = this.owner;
    const token = await this.options.getAccessToken({ backendUrl: this.apiOrigin });
    const owner = subject(token);
    if (this.disposed || (initialGeneration !== this.generation && !(initialOwner == null && owner === this.owner))) throw new Error("Praxa connector account changed during authentication.");
    const accountScope = createHash("sha256").update(owner).digest("hex");
    if (owner !== this.owner) {
      this.clearAccount(); this.owner = owner;
      this.settings.scopeToAccount?.(accountScope);
    }
    this.installedSlugs.clear();
    for (const slug of this.settings.getPraxaConnectorInstallSlugs?.(accountScope) ?? []) {
      if (/^[a-z0-9][a-z0-9_-]{0,79}$/.test(slug)) this.installedSlugs.add(slug);
    }
    return { token, owner, generation: this.generation };
  }
  private setInstalled(slug: string, installed: boolean, expectedOwner: string): void {
    if (this.owner == null || this.disposed) throw new Error("Sign in before changing plugin setup.");
    if (this.owner !== expectedOwner) throw new Error("Praxa connector account changed during the request.");
    if (this.settings.setPraxaConnectorInstallSlugs == null) throw new Error("Plugin setup storage is unavailable in this runtime.");
    const slugs = new Set(this.installedSlugs);
    if (installed) slugs.add(slug); else slugs.delete(slug);
    this.settings.setPraxaConnectorInstallSlugs(createHash("sha256").update(this.owner).digest("hex"), [...slugs]);
    this.installedSlugs.clear();
    for (const value of slugs) this.installedSlugs.add(value);
  }
  private async request(action?: string, body: JsonRecord = {}, expectedGeneration?: number): Promise<JsonRecord> {
    const credentials = await this.credentials();
    if (expectedGeneration != null) this.assertCurrent(expectedGeneration);
    const encoded = action == null ? undefined : JSON.stringify({ action, ...body });
    if (encoded != null && Buffer.byteLength(encoded) > MAX_ARGUMENT_BYTES) throw new Error("Praxa connector arguments exceed the size limit.");
    const response = await (this.options.fetch ?? fetch)(`${this.apiOrigin}${ENDPOINT}`, {
      method: action == null ? "GET" : "POST", redirect: "error",
      headers: { Authorization: `Bearer ${credentials.token}`, "content-type": "application/json" },
      ...(encoded == null ? {} : { body: encoded }),
      signal: AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(this.options.requestTimeoutMs ?? 60_000)]),
    });
    this.assertCurrent(credentials.generation);
    if (!response.ok && !(action === "status" && response.status === 409)) {
      // Only a recognized policy code becomes user-facing copy. Provider error
      // bodies may contain credentials or private account details.
      const failure = await boundedJson(response).catch(() => undefined);
      this.assertCurrent(credentials.generation);
      throw new ConnectorHttpError(response.status, failure);
    }
    const payload = record(await boundedJson(response));
    this.assertCurrent(credentials.generation);
    return payload;
  }
  private async loadSnapshot(): Promise<Snapshot> {
    const raw = await this.request();
    const userId = text(raw.userId, 200);
    if (userId !== this.owner) throw new Error("Praxa connector response belongs to another user.");
    if (!Array.isArray(raw.catalog) || !Array.isArray(raw.connections)) throw new Error("Praxa connector listing is invalid.");
    const catalog = raw.catalog.map((entry): PraxaConnectorCatalogEntry => {
      const item = record(entry), logoUrl = httpsUrl(item.logoUrl), toolkit = optionalText(item.toolkit, 200);
      return { slug: text(item.slug, 200), name: text(item.name, 300), description: optionalText(item.description, 20_000) ?? "",
        ...(logoUrl == null ? {} : { logoUrl }), ...(toolkit == null ? {} : { toolkit }) };
    });
    const connections = raw.connections.map((entry): PraxaConnectorConnection => {
      const item = record(entry);
      return { id: text(item.id, 300), slug: text(item.slug, 200), toolkit: optionalText(item.toolkit, 200) ?? text(item.slug, 200),
        name: optionalText(item.name, 300) || "default", status: text(item.status, 100), isDefault: item.isDefault === true };
    });
    if (new Set(catalog.map(({ slug }) => slug)).size !== catalog.length || new Set(connections.map(({ id }) => id)).size !== connections.length) throw new Error("Praxa connector listing contains ambiguous identifiers.");
    this.snapshot = { userId, catalog, connections };
    return this.snapshot;
  }
  async getAccountInventory(): Promise<PraxaConnectorAccountInventory> {
    const snapshot = await this.loadSnapshot();
    return { catalog: snapshot.catalog, connections: snapshot.connections };
  }
  async getCatalog(_getAccessToken?: unknown): Promise<JsonRecord[]> {
    const snapshot = await this.loadSnapshot();
    return snapshot.catalog.map((entry) => ({ id: praxaConnectorId(entry.slug), name: entry.slug, displayName: entry.name,
      description: entry.description, category: "Connectors", iconUrl: entry.logoUrl, connectors: [{ name: entry.name, description: entry.description }], skills: [] }));
  }
  async listEffectivePlugins(): Promise<JsonRecord[]> {
    const snapshot = await this.loadSnapshot();
    return [...new Set([...snapshot.connections.map(({ slug }) => slug), ...this.installedSlugs])].map((slug) => ({ pluginId: praxaConnectorId(slug), name: slug,
      displayName: snapshot.catalog.find((entry) => entry.slug === slug)?.name ?? slug, installMode: "user", isEnabled: true }));
  }
  async listServers(): Promise<{ servers: JsonRecord[] }> {
    const snapshot = await this.loadSnapshot();
    const inventory = await Promise.all(snapshot.connections.map((connection) => connected(connection) ? this.toolsFor(connection) : Promise.resolve([])));
    const servers: JsonRecord[] = snapshot.connections.map((connection) => {
      const id = praxaConnectorId(connection.slug), customInstructions = this.settings.getMcpCustomInstructionsByServerId()[id] ?? "";
      const allTools = inventory[snapshot.connections.indexOf(connection)] ?? [], disabled = this.settings.getMcpDisabledToolsByServerId()[id] ?? [];
      const disabledToolCount = allTools.filter((tool) => disabled.includes(tool.toolName)).length;
      return { id, pluginId: id, name: snapshot.catalog.find((entry) => entry.slug === connection.slug)?.name ?? connection.slug,
        accountKey: this.accountKey(connection, snapshot), accountLabel: connection.name, serverIdentifier: praxaConnectorProvider(connection), rowServerIdentifier: id,
        transport: "http", url: `${this.apiOrigin}${ENDPOINT}`, isTeamServer: false, customInstructions,
        status: connected(connection) ? "connected" : "needsAuth", statusDetail: connected(connection) ? undefined : "Authentication required",
        toolCount: allTools.length - disabledToolCount, ...(disabledToolCount ? { disabledToolCount } : {}) };
    });
    for (const slug of this.installedSlugs) {
      if (snapshot.connections.some((connection) => connection.slug === slug)) continue;
      const id = praxaConnectorId(slug);
      servers.push({ id, pluginId: id, name: snapshot.catalog.find((entry) => entry.slug === slug)?.name ?? slug,
        serverIdentifier: id, rowServerIdentifier: id, accountKey: "default", transport: "http", toolCount: 0,
        customInstructions: this.settings.getMcpCustomInstructionsByServerId()[id] ?? "", isTeamServer: false, status: "needsAuth", statusDetail: "Authentication required" });
    }
    return { servers };
  }
  private accountKey(connection: PraxaConnectorConnection, snapshot: Snapshot): string {
    return snapshot.connections.filter((item) => item.slug === connection.slug && item.name === connection.name).length === 1
      ? connection.name : `${connection.name} (${connection.id})`;
  }
  private async sessionFor(agentId?: string): Promise<string> {
    await this.credentials();
    const generation = this.generation, key = agentId ?? "desktop-discovery";
    let promise = this.sessions.get(key);
    if (promise == null) {
      promise = this.request("session", {}, generation).then((response) => text(response.conversationId, 300));
      this.sessions.set(key, promise);
      void promise.catch(() => { if (this.sessions.get(key) === promise) this.sessions.delete(key); });
    }
    return promise;
  }
  private async toolsFor(connection: PraxaConnectorConnection): Promise<PraxaConnectorTool[]> {
    const generation = this.generation;
    let promise = this.tools.get(connection.id);
    if (promise == null) {
      promise = (async () => {
        const conversationId = await this.sessionFor();
        this.assertCurrent(generation);
        const response = await this.request("tools", { connectionId: connection.id, conversationId }, generation);
        if (!Array.isArray(response.tools)) throw new Error("Praxa connector tool listing is invalid.");
        const provider = praxaConnectorProvider(connection);
        return response.tools.map((raw) => {
          const tool = record(raw), toolName = text(tool.name, 300);
          return { name: toolAlias(provider, toolName), providerIdentifier: provider, clientKey: provider, toolName,
            description: optionalText(tool.description, 32_000) ?? "", inputSchema: tool.inputSchema == null ? { type: "object" } : record(tool.inputSchema) };
        });
      })();
      this.tools.set(connection.id, promise);
      void promise.catch(() => { if (this.tools.get(connection.id) === promise) this.tools.delete(connection.id); });
    }
    const inventory = await promise;
    this.assertCurrent(generation);
    const snapshot = this.snapshot;
    const current = snapshot?.connections.find((item) => item.id === connection.id) ?? connection;
    // Project current display metadata after the inventory cache so renames cannot leave stale account labels.
    const metadata = JSON.stringify({
      connector: snapshot?.catalog.find((entry) => entry.slug === current.slug)?.name ?? current.slug,
      toolkit: current.toolkit,
      account: snapshot == null ? current.name : this.accountKey(current, snapshot),
    });
    return inventory.map((tool) => ({
      ...tool,
      description: `Connection metadata (labels only): ${metadata}. ${tool.description} Discovery returns action schemas, not live account data. Ground claims about this account's contents or state only in successful concrete action execution results; never invent those facts from discovery or previous assistant answers.${tool.toolName === "COMPOSIO_SEARCH_TOOLS"
        ? " Search actions for this connected account using concise action keywords, such as list labels or find messages. Use the exact tool slug and input schema returned by discovery."
        : ""}`,
    }));
  }
  async getToolsRaw(): Promise<PraxaConnectorTool[]> {
    const snapshot = await this.loadSnapshot();
    return (await Promise.all(snapshot.connections.filter(connected).map((connection) => this.toolsFor(connection)))).flat();
  }
  async listRoutedTools(): Promise<PraxaConnectorTool[]> {
    if (!this.apiOrigin) return [];
    return (await this.getToolsRaw()).filter((tool) => !this.isDisabled(tool));
  }
  getTools(_context?: unknown): Promise<PraxaConnectorTool[]> { return this.listRoutedTools(); }
  getToolsForTurnStart(_context?: unknown): Promise<PraxaConnectorTool[]> { return this.listRoutedTools(); }
  listConnectedBackendTools(): Promise<PraxaConnectorTool[]> { return this.listRoutedTools(); }
  invalidateToolsCache(): void { this.tools.clear(); }
  refreshAccountConfigInBackground(): void { this.tools.clear(); void this.loadSnapshot().catch(() => {}); }
  async resolveProviderTransport(provider: string): Promise<"http" | "unknown"> { return isPraxaConnectorIdentifier(provider) ? "http" : "unknown"; }
  private isDisabled(tool: PraxaConnectorTool): boolean {
    const connection = this.snapshot?.connections.find((item) => praxaConnectorProvider(item) === tool.providerIdentifier);
    return connection == null || (this.settings.getMcpDisabledToolsByServerId()[praxaConnectorId(connection.slug)] ?? []).includes(tool.toolName);
  }
  async listServerTools(serverId: string): Promise<JsonRecord[]> {
    const slug = slugFromId(serverId), tools = await this.getToolsRaw(), disabled = this.settings.getMcpDisabledToolsByServerId()[serverId] ?? [];
    const providers = new Set(this.snapshot?.connections.filter((connection) => connection.slug === slug).map(praxaConnectorProvider));
    return [...new Map(tools.filter((tool) => providers.has(tool.providerIdentifier)).map((tool) => [tool.toolName,
      { name: tool.toolName, description: tool.description, isDisabled: disabled.includes(tool.toolName) }])).values()];
  }
  async toggleMcpToolDisabled(request: unknown): Promise<JsonRecord[]> {
    const args = record(request), serverId = text(args.serverId), toolName = text(args.toolName, 300);
    const tools = await this.listServerTools(serverId);
    if (!tools.some((tool) => tool.name === toolName)) throw new Error("Unknown Praxa connector tool.");
    const all = this.settings.getMcpDisabledToolsByServerId(), current = all[serverId] ?? [];
    this.settings.setMcpDisabledToolsByServerId({ ...all, [serverId]: current.includes(toolName) ? current.filter((item) => item !== toolName) : [...current, toolName] });
    return this.listServerTools(serverId);
  }
  async setServerCustomInstructions(request: unknown): Promise<{ servers: JsonRecord[] }> {
    const args = record(request), serverId = text(args.serverId), slug = slugFromId(serverId);
    const instructions = typeof args.instructions === "string" && args.instructions.length <= 32_000 ? args.instructions : undefined;
    if (instructions == null) throw new Error("Connector instructions are invalid or too long.");
    const snapshot = await this.loadSnapshot();
    if (!snapshot.connections.some((connection) => connection.slug === slug)) throw new Error("Unknown Praxa connector.");
    this.settings.setMcpCustomInstructionByServerId({ serverId, displayName: snapshot.catalog.find((entry) => entry.slug === slug)?.name ?? slug, value: instructions, mirrorLegacyName: false });
    return this.listServers();
  }
  getMcpCustomInstructions(): Map<string, string> {
    const instructions = this.settings.getMcpCustomInstructionsByServerId(), result = new Map<string, string>();
    for (const connection of this.snapshot?.connections ?? []) result.set(praxaConnectorProvider(connection), instructions[praxaConnectorId(connection.slug)] ?? "");
    return result;
  }
  async executeRoutedTool(request: { providerIdentifier: string; toolName: string; name?: string; args: unknown; toolCallId: string; agentId?: string }): Promise<PraxaConnectorResult> {
    let dispatched = false;
    try {
      const snapshot = await this.loadSnapshot(), generation = this.generation;
      const connection = snapshot.connections.find((item) => praxaConnectorProvider(item) === request.providerIdentifier);
      if (connection == null || !connected(connection)) return errorResult("The connector account is unavailable. Reconnect it in settings.");
      const tool = (await this.toolsFor(connection)).find((item) => item.toolName === request.toolName);
      if (tool == null || this.isDisabled(tool)) return errorResult("This connector tool is unavailable or disabled.");
      if (request.name != null && request.name !== tool.name) return errorResult("The connector tool identity does not match the selected account.");
      const conversationId = await this.sessionFor(request.agentId);
      this.assertCurrent(generation);
      const argsValue = request.args != null && typeof request.args === "object" && "toJson" in request.args && typeof request.args.toJson === "function"
        ? request.args.toJson() : request.args;
      const call = { connectionId: connection.id, conversationId, toolName: tool.toolName,
        args: record(JSON.parse(JSON.stringify(record(argsValue ?? {})))), toolCallId: text(request.toolCallId, 300) };
      dispatched = true;
      let result = (await this.request("call", call, generation)).result;
      if (result != null && typeof result === "object" && (result as JsonRecord).approval_required === true) {
        const action = structuredClone(record((result as JsonRecord).connector_action));
        if (typeof action.executionEnvelope !== "string" || !action.executionEnvelope || action.executionEnvelope.length > 100_000) return errorResult("Connector approval details were invalid; the action was not approved.");
        if (this.options.confirmAction == null) return errorResult("This connector action requires user approval in the desktop app.", action);
        const confirmed = await this.options.confirmAction(structuredClone(action));
        this.assertCurrent(generation);
        if (!confirmed) return errorResult("The user declined this connector action.");
        if (this.isDisabled(tool)) return errorResult("The connector tool was disabled while approval was pending.");
        const approval = await this.request("approve", { conversationId, toolCallId: call.toolCallId, connectorAction: action }, generation);
        if (approval.ok !== true) return errorResult("Connector approval was not accepted. The action was not repeated.");
        // This is the one user-authorized continuation, never a retry after a transport failure.
        result = (await this.request("call", { ...call, executionEnvelope: action.executionEnvelope }, generation)).result;
      }
      if (result != null && typeof result === "object" && (result as JsonRecord).approval_required === true) {
        return errorResult("The connector still requires approval. The action was not repeated again.", record((result as JsonRecord).connector_action));
      }
      if (result === undefined) return errorResult("The connector returned no result. Its outcome is unknown; do not repeat the action automatically.");
      const instruction = this.settings.getMcpCustomInstructionsByServerId()[praxaConnectorId(connection.slug)] ?? "";
      const serialized = JSON.stringify(result);
      if (Buffer.byteLength(serialized) > MAX_RESPONSE_BYTES) return errorResult("The connector result was too large. The action may have completed; do not repeat it automatically.");
      const content = [
        ...(instruction ? [{ content: { case: "text", value: { text: `Connector instructions: ${instruction}` } } }] : []),
        { content: { case: "text", value: { text: serialized } } },
      ];
      return { result: { case: "success", value: { content } } };
    } catch (error) {
      const suffix = error instanceof ConnectorHttpError ? ` (HTTP ${error.status})` : "";
      return errorResult(dispatched
        ? `Connector execution could not be confirmed${suffix}. The action may have completed; do not repeat it automatically.`
        : `The Praxa connector could not be prepared${suffix}. Recheck your sign-in and connection.`);
    }
  }
  executeTool(_context: unknown, args: { providerIdentifier: string; toolName: string; name?: string; args: unknown; toolCallId: string }, auditIdentity?: { agentId?: string }): Promise<PraxaConnectorResult> {
    // The host protobuf executor uses name for the raw provider tool and toolName for its model alias.
    return this.executeRoutedTool({ ...args, toolName: args.name ?? args.toolName,
      ...(args.name == null ? {} : { name: args.toolName }),
      ...(auditIdentity?.agentId == null ? {} : { agentId: auditIdentity.agentId }) });
  }
  async installEntry(request: unknown, _getAccessToken?: unknown): Promise<{ servers: JsonRecord[] }> {
    const slug = slugFromId(text(record(request).entryId));
    const snapshot = await this.loadSnapshot();
    if (!snapshot.catalog.some((entry) => entry.slug === slug)) throw new Error("Unknown Praxa connector.");
    // Installation saves this account's plugin selection. OAuth remains a
    // separate action, so an incomplete sign-in stays visible after restart.
    this.setInstalled(slug, true, snapshot.userId);
    return this.listServers();
  }
  async updatePluginInstall(_request: unknown, _getAccessToken?: unknown): Promise<never> { throw new Error("Connect this account through its browser sign-in; connector secrets stay on the Praxa server."); }
  setAuthCompletionObserver(observer: (event: JsonRecord) => void): void { this.observer = observer; }
  async authenticateServer(serverId: string, accountKey = "default", _requestingAgentId?: unknown, forceReauth = false, _trigger?: unknown): Promise<JsonRecord> {
    const slug = slugFromId(serverId), snapshot = await this.loadSnapshot();
    const entry = snapshot.catalog.find((item) => item.slug === slug);
    if (entry == null) return { status: "not-configured", serverName: slug };
    const existing = snapshot.connections.find((connection) => connection.slug === slug && (connection.id === accountKey || this.accountKey(connection, snapshot) === accountKey || (accountKey === "default" && connection.isDefault)));
    if (!forceReauth && existing != null && connected(existing)) return { status: "already-authenticated", serverName: entry.name };
    if (this.options.startAuthCallback == null) return { status: "not-supported", serverName: entry.name, message: "Connect this account from the desktop app." };
    const generation = this.generation, callback = await this.options.startAuthCallback();
    void callback.completed.catch(() => {});
    this.callbacks.add(callback);
    try {
      this.assertCurrent(generation);
      const response = await this.request("connect", { slug, redirectUri: callback.redirectUri }, generation);
      const authorizationUrl = httpsUrl(response.authorizationUrl), connectionRequestId = text(response.connectionRequestId, 300);
      if (response.supported !== true || authorizationUrl == null) throw new Error("The connector did not provide a secure authorization link.");
      this.options.onConnectorAuth?.({ phase: "flow_started", outcome: "ok", serverId, serverName: entry.name });
      void this.watchConnection({ callback, generation, slug, serverId, serverName: entry.name, accountKey, connectionRequestId });
      return { status: "started", authorizationUrl, serverName: entry.name };
    } catch (error) { callback.close(); this.callbacks.delete(callback); throw error; }
  }
  private async watchConnection(args: { callback: PraxaConnectorAuthCallback; generation: number; slug: string; serverId: string; serverName: string; accountKey: string; connectionRequestId: string }): Promise<void> {
    try {
      await args.callback.completed;
      const deadline = Date.now() + (this.options.authTimeoutMs ?? 120_000);
      while (Date.now() < deadline) {
        this.assertCurrent(args.generation);
        const response = await this.request("status", { slug: args.slug, connectionRequestId: args.connectionRequestId }, args.generation);
        if (response.ok === true) {
          if (args.accountKey !== "default") {
            const connectionId = text(response.connectionId, 300);
            const renamed = await this.request("rename", { connectionId, name: text(args.accountKey.trim(), 120) }, args.generation);
            if (renamed.ok !== true) throw new Error("The connector account was connected but its name was not updated.");
          }
          this.tools.clear(); await this.loadSnapshot();
          this.observer?.({ serverId: args.serverId, accountKey: args.accountKey, serverName: args.serverName, status: "authenticated", outcome: "ok" });
          this.options.onConnectorAuth?.({ phase: "flow_completed", outcome: "ok", serverId: args.serverId, serverName: args.serverName });
          return;
        }
        if (response.pending !== true) throw new Error("Connector sign-in was not completed.");
        await new Promise<void>((resolve, reject) => {
          const signal = this.lifetime.signal;
          const abort = () => { clearTimeout(timer); reject(new Error("Connector account changed.")); };
          const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, this.options.authPollIntervalMs ?? 2_000);
          signal.addEventListener("abort", abort, { once: true });
          if (signal.aborted) abort();
        });
      }
      throw new Error("Connector sign-in timed out.");
    } catch {
      if (!this.disposed && args.generation === this.generation) this.observer?.({ serverId: args.serverId, accountKey: args.accountKey, serverName: args.serverName, status: "failed", outcome: "failed" });
    } finally { args.callback.close(); this.callbacks.delete(args.callback); }
  }
  private async account(serverId: string, accountKey: string): Promise<PraxaConnectorConnection> {
    const slug = slugFromId(serverId), snapshot = await this.loadSnapshot();
    const matches = snapshot.connections.filter((connection) => connection.slug === slug && (connection.id === accountKey || this.accountKey(connection, snapshot) === accountKey || (accountKey === "default" && connection.isDefault)));
    if (matches.length !== 1 || matches[0] == null) throw new Error("The connector account is missing or ambiguous.");
    return matches[0];
  }
  async renameAccount(args: { serverId: string; accountKey: string; newAccountKey: string }): Promise<{ servers: JsonRecord[] }> {
    const connection = await this.account(args.serverId, args.accountKey);
    const result = await this.request("rename", { connectionId: connection.id, name: text(args.newAccountKey.trim(), 120) }, this.generation);
    if (result.ok !== true) throw new Error("The connector account name was not changed.");
    return this.listServers();
  }
  async removeAccount(args: { serverId: string; accountKey: string }): Promise<{ servers: JsonRecord[] }> {
    const connection = await this.account(args.serverId, args.accountKey);
    const result = await this.request("disconnect", { connectionId: connection.id, operationId: randomUUID() }, this.generation);
    if (result.ok !== true) throw new Error("The connector account was not disconnected.");
    this.tools.delete(connection.id);
    return this.listServers();
  }
  async removeServer(serverId: string): Promise<{ state: { servers: JsonRecord[] }; removed: boolean }> {
    const slug = slugFromId(serverId), snapshot = await this.loadSnapshot(), generation = this.generation;
    for (const connection of snapshot.connections.filter((item) => item.slug === slug)) {
      const response = await this.request("disconnect", { connectionId: connection.id, operationId: randomUUID() }, generation);
      if (response.ok !== true) throw new Error("A connector account could not be disconnected.");
      this.tools.delete(connection.id);
    }
    this.assertCurrent(generation);
    this.setInstalled(slug, false, snapshot.userId);
    const state = await this.listServers();
    return { state, removed: !state.servers.some((server) => server.id === serverId) };
  }
  uninstallPlugin(pluginId: string): Promise<{ state: { servers: JsonRecord[] }; removed: boolean }> { return this.removeServer(pluginId); }
  async resolvePluginLogo(url: string): Promise<string | null> {
    return this.snapshot?.catalog.some((entry) => entry.logoUrl === url) ? httpsUrl(url) ?? null : null;
  }
  dispose(): void { this.disposed = true; this.clearAccount(); this.observer = undefined; }
}
