import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, isAbsolute } from "node:path";
import { mcpToolMetadata, routedMcpEnvelope } from "../../shared/node/mcp/mcp-routed-metadata.js";

type ObjectValue = Record<string, unknown>;
type Permission = "always" | "ask" | "never";
type ServerConfig = {
  command?: string; args?: string[]; cwd?: string; env?: Record<string, string>;
  url?: string; headers?: Record<string, string>; bearerTokenEnv?: string; oauth?: boolean | ObjectValue;
};
type SavedServer = { id: string; name: string; config: ServerConfig; enabled: boolean; disabledTools: string[]; customInstructions: string };
type Tool = { name: string; description: string; inputSchema: ObjectValue; title?: string; outputSchema?: ObjectValue; annotations?: ObjectValue; _meta?: ObjectValue; icons?: unknown[] };
type Runtime = { transport: RpcTransport; tools: Tool[]; toolsDirty: boolean };
interface RpcTransport { readonly failure?: TransportError | undefined; request(method: string, params?: ObjectValue): Promise<unknown>; notify(method: string, params?: ObjectValue): Promise<void>; close(): void }
export interface CustomMcpManagerOptions {
  readonly filePath: string;
  readonly getPermission: () => Permission;
  readonly confirmAction: (action: { serverName: string; toolName: string; args: ObjectValue }) => Promise<boolean>;
  readonly requestTimeoutMs?: number;
}
const PREFIX = "custom-mcp-";
const MAX_REPLY = 4 * 1024 * 1024;
const MAX_CONFIG = 64 * 1024;
const PROTOCOL_VERSION = "2025-03-26";
export function isCustomMcpServerIdentifier(id: unknown): id is string { return typeof id === "string" && id.startsWith(PREFIX); }
function object(value: unknown, message = "Expected a JSON object."): ObjectValue {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error(message);
  return value as ObjectValue;
}
function text(value: unknown, label: string, max: number, empty = false): string {
  if (typeof value !== "string" || (!empty && !value.trim()) || value.length > max || value.includes("\0")) throw new Error(`Invalid ${label}.`);
  return value;
}
function stringMap(value: unknown, label: string): Record<string, string> | undefined {
  if (value === undefined) return undefined;
  const entries = Object.entries(object(value));
  if (entries.length > 100) throw new Error(`Too many ${label} entries.`);
  return Object.fromEntries(entries.map(([key, item]) => [text(key, label, 256), text(item, label, 8192, true)]));
}
function parseConfig(configJson: unknown): ServerConfig {
  const config = object(JSON.parse(text(configJson, "server configuration", MAX_CONFIG)));
  const allowed = new Set(["command", "args", "cwd", "env", "url", "headers", "bearerTokenEnv", "oauth", "type", "transport"]);
  if (Object.keys(config).some(key => !allowed.has(key))) throw new Error("Unknown MCP configuration field. Configure command/args/cwd/env or url/headers/bearerTokenEnv.");
  if (config.command !== undefined && config.url !== undefined) throw new Error("Choose either a command or a URL for the server.");
  if (config.command !== undefined) {
    if (config.type !== undefined && config.type !== "stdio" || config.transport !== undefined && config.transport !== "stdio") throw new Error("Command servers use the stdio transport.");
    if ([config.headers, config.bearerTokenEnv, config.oauth].some(value => value !== undefined)) throw new Error("HTTP authentication settings cannot be used with a command server.");
    const command = text(config.command, "command", 4096);
    const args = config.args === undefined ? [] : config.args;
    if (!Array.isArray(args) || args.length > 100) throw new Error("Command arguments must be an array of at most 100 strings.");
    const cwd = config.cwd === undefined ? undefined : text(config.cwd, "working directory", 4096);
    if (cwd !== undefined && !isAbsolute(cwd)) throw new Error("The working directory must be an absolute path.");
    const env = stringMap(config.env, "environment");
    if (env && Object.keys(env).some(key => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key))) throw new Error("Invalid environment variable name.");
    return { command, args: args.map(value => text(value, "command argument", 8192, true)), ...(cwd === undefined ? {} : { cwd }), ...(env === undefined ? {} : { env }) };
  }
  if (config.url === undefined) throw new Error("An MCP server requires a command or URL.");
  if ([config.args, config.cwd, config.env].some(value => value !== undefined)) throw new Error("Command settings cannot be used with an HTTP server.");
  for (const value of [config.type, config.transport]) if (value !== undefined && value !== "http" && value !== "streamable-http") throw new Error("URL servers require streamable HTTP; legacy SSE transport is not supported.");
  const url = new URL(text(config.url, "server URL", 8192));
  if (url.username || url.password || url.hash || (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))) throw new Error("Use HTTPS, or HTTP on localhost, without embedded credentials or a fragment.");
  const headers = stringMap(config.headers, "header");
  if (headers && Object.entries(headers).some(([key, value]) => !/^[!#$%&'*+.^_`|~0-9a-z-]+$/i.test(key) || /[\r\n]/.test(value) || ["host", "content-length", "connection", "mcp-session-id", "mcp-protocol-version"].includes(key.toLowerCase()))) throw new Error("Invalid or reserved HTTP header.");
  const bearerTokenEnv = config.bearerTokenEnv === undefined ? undefined : text(config.bearerTokenEnv, "token environment variable", 256);
  if (bearerTokenEnv !== undefined && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(bearerTokenEnv)) throw new Error("Invalid token environment variable.");
  const oauth = config.oauth;
  if (oauth !== undefined && typeof oauth !== "boolean") object(oauth, "OAuth configuration must be a boolean or object.");
  return { url: url.toString(), ...(headers === undefined ? {} : { headers }), ...(bearerTokenEnv === undefined ? {} : { bearerTokenEnv }), ...(oauth === undefined ? {} : { oauth: oauth as boolean | ObjectValue }) };
}
class TransportError extends Error {
  constructor(message: string, readonly needsAuth = false) { super(message); }
}
function rpcResult(raw: unknown, id: number): unknown {
  const response = object(raw, "Invalid MCP response.");
  if (response.jsonrpc !== "2.0" || response.id !== id) throw new TransportError("The MCP server returned an invalid response ID.");
  // Remote error text may contain headers, tokens or command environment values.
  if (response.error !== undefined) throw new TransportError(`The MCP server rejected the request (code ${typeof object(response.error).code === "number" ? object(response.error).code : "unknown"}).`);
  if (!("result" in response)) throw new TransportError("The MCP server returned no result.");
  return response.result;
}

class StdioTransport implements RpcTransport {
  failure: TransportError | undefined;
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void; timer: NodeJS.Timeout }>();
  private buffer = "";
  private sequence = 0;
  private closed = false;
  constructor(config: ServerConfig, private readonly timeout: number, private readonly changed: () => void) {
    this.child = spawn(config.command!, config.args ?? [], { cwd: config.cwd, env: { ...process.env, ...config.env }, stdio: "pipe", shell: false, windowsHide: true });
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (chunk: string) => this.receive(chunk));
    // Drain stderr without logging secrets or retaining unbounded process output.
    this.child.stderr.resume();
    this.child.on("error", () => this.fail(new TransportError("Could not start the MCP command. Check the executable and working directory.")));
    this.child.on("exit", () => this.fail(new TransportError("The MCP command exited. Restart the server in settings.")));
    this.child.stdin.on("error", () => this.fail(new TransportError("The MCP command input stream closed.")));
  }
  private receive(chunk: string): void {
    this.buffer += chunk;
    if (Buffer.byteLength(this.buffer) > MAX_REPLY) { this.fail(new TransportError("MCP output exceeded the response limit.")); return; }
    let newline: number;
    while ((newline = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, newline).trim(); this.buffer = this.buffer.slice(newline + 1);
      if (!line) continue;
      let message: ObjectValue;
      try { message = object(JSON.parse(line)); } catch { this.fail(new TransportError("The MCP command wrote non-JSON data to stdout.")); return; }
      if (message.method === "notifications/tools/list_changed") this.changed();
      if (message.method !== undefined && message.id !== undefined) {
        // Sampling, elicitation, roots and other server-initiated requests are not silently approved.
        this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Client capability not supported" } })}\n`);
      } else if (typeof message.id === "number") {
        const pending = this.pending.get(message.id);
        if (!pending) continue;
        this.pending.delete(message.id); clearTimeout(pending.timer);
        try { pending.resolve(rpcResult(message, message.id)); } catch (error) { pending.reject(error as Error); }
      }
    }
  }
  private fail(error: Error): void {
    this.failure = error instanceof TransportError ? error : new TransportError("The MCP command is disconnected.");
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(error); }
    this.pending.clear(); this.close();
  }
  async request(method: string, params: ObjectValue = {}): Promise<unknown> {
    if (this.closed) throw new TransportError("The MCP command is disconnected. Restart it in settings.");
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new TransportError("The MCP request timed out; its outcome may be unknown. It was not retried.")); }, this.timeout);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }
  async notify(method: string, params: ObjectValue = {}): Promise<void> {
    if (this.closed) throw new TransportError("The MCP command is disconnected.");
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(new TransportError("MCP connection closed.")); }
    this.pending.clear(); this.child.stdin.destroy(); this.child.kill("SIGTERM");
    const child = this.child;
    const timer = setTimeout(() => { if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); }, 1500);
    timer.unref();
  }
}

class HttpTransport implements RpcTransport {
  private sequence = 0;
  private session: string | undefined;
  private protocol = PROTOCOL_VERSION;
  private closed = false;
  private readonly active = new Set<AbortController>();
  constructor(private readonly config: ServerConfig, private readonly timeout: number, private readonly changed: () => void) {}
  setProtocol(version: string): void { this.protocol = version; }
  private async post(method: string, params: ObjectValue, id?: number): Promise<unknown> {
    if (this.closed) throw new TransportError("The MCP HTTP connection is closed.");
    const controller = new AbortController(); this.active.add(controller);
    const timer = setTimeout(() => controller.abort(), this.timeout);
    try {
      const headers = new Headers(this.config.headers);
      headers.set("Content-Type", "application/json"); headers.set("Accept", "application/json, text/event-stream");
      if (this.config.bearerTokenEnv) {
        const token = process.env[this.config.bearerTokenEnv];
        if (!token) throw new TransportError("The configured bearer-token environment variable is missing. Restart the app after setting it.", true);
        headers.set("Authorization", `Bearer ${token}`);
      }
      if (this.session) headers.set("Mcp-Session-Id", this.session);
      if (method !== "initialize") headers.set("MCP-Protocol-Version", this.protocol);
      const response = await fetch(this.config.url!, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", ...(id === undefined ? {} : { id }), method, params }), redirect: "error", signal: controller.signal });
      if (!response.ok) throw new TransportError(response.status === 401 || response.status === 403 ? "Authentication is required. Configure an authorization header or bearer-token environment variable; OAuth sign-in is not supported for custom servers." : `The MCP server returned HTTP ${response.status}.`, response.status === 401 || response.status === 403);
      const session = response.headers.get("mcp-session-id");
      if (session) { if (session.length > 2048 || /[^\x21-\x7e]/.test(session)) throw new TransportError("Invalid MCP session header."); this.session = session; }
      if (id === undefined) { await response.body?.cancel(); return undefined; }
      if (!response.body) throw new TransportError("The MCP server returned an empty response.");
      const reader = response.body.getReader(), decoder = new TextDecoder();
      const sse = response.headers.get("content-type")?.includes("text/event-stream") ?? false;
      let bytes = 0, buffer = "";
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > MAX_REPLY) throw new TransportError("MCP output exceeded the response limit.");
          buffer += decoder.decode(value, { stream: true });
          if (sse) {
            buffer = buffer.replace(/\r\n/g, "\n");
            let boundary: number;
            while ((boundary = buffer.indexOf("\n\n")) >= 0) {
              const event = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
              const data = event.split("\n").filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
              if (!data) continue;
              const message = object(JSON.parse(data));
              if (message.method === "notifications/tools/list_changed") this.changed();
              if (message.id === id) return rpcResult(message, id);
            }
          }
        }
        if (sse) throw new TransportError("The MCP event stream ended before the response arrived.");
        return rpcResult(JSON.parse(buffer + decoder.decode()), id);
      } finally { await reader.cancel().catch(() => {}); }
    } catch (error) {
      if (error instanceof TransportError) throw error;
      throw new TransportError(controller.signal.aborted ? "The MCP request timed out or closed; its outcome may be unknown. It was not retried." : "Could not complete the MCP HTTP request. Check the endpoint and connection.");
    } finally { clearTimeout(timer); this.active.delete(controller); }
  }
  request(method: string, params: ObjectValue = {}): Promise<unknown> { return this.post(method, params, ++this.sequence); }
  async notify(method: string, params: ObjectValue = {}): Promise<void> { await this.post(method, params); }
  close(): void { this.closed = true; for (const controller of this.active) controller.abort(); this.active.clear(); }
}

function toolAlias(provider: string, name: string): string {
  return `mcp__local_${createHash("sha256").update(`${provider}\0${name}`).digest("hex").slice(0, 16)}_${name.replace(/[^a-zA-Z0-9_]/g, "_").slice(0, 32)}`;
}
function errorResult(message: string) { return { result: { case: "error" as const, value: { error: message, content: [{ content: { case: "text", value: { text: message } } }] } } }; }
function safeError(error: unknown): string { return error instanceof TransportError ? error.message : "Could not connect to this MCP server. Check its configuration and restart it."; }

/** Local user-configured servers; account connector implementations remain independent. */
export class CustomMcpManager {
  private servers: SavedServer[] = [];
  private readonly loaded: Promise<void>;
  private writes: Promise<unknown> = Promise.resolve();
  private readonly runtimes = new Map<string, Promise<Runtime>>();
  private readonly errors = new Map<string, { message: string; needsAuth: boolean }>();
  private readonly transports = new Map<string, RpcTransport>();
  private disposed = false;
  constructor(private readonly options: CustomMcpManagerOptions) { this.loaded = this.load(); }
  private async load(): Promise<void> {
    let raw: string;
    try { raw = await readFile(this.options.filePath, "utf8"); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
    if (Buffer.byteLength(raw) > 4 * 1024 * 1024) throw new Error("The custom MCP settings file is too large.");
    const data = object(JSON.parse(raw));
    if (data.version !== 1 || !Array.isArray(data.servers) || data.servers.length > 50) throw new Error("Invalid custom MCP settings file.");
    this.servers = data.servers.map(value => {
      const server = object(value), id = text(server.id, "server ID", 128);
      if (!isCustomMcpServerIdentifier(id)) throw new Error("Invalid custom MCP server ID.");
      const disabled = server.disabledTools ?? [];
      if (!Array.isArray(disabled) || disabled.length > 2000) throw new Error("Invalid disabled MCP tool list.");
      return { id, name: text(server.name, "server name", 100), config: parseConfig(JSON.stringify(server.config)), enabled: server.enabled !== false,
        disabledTools: disabled.map(value => text(value, "tool name", 300)), customInstructions: text(server.customInstructions ?? "", "custom instructions", 32000, true) };
    });
    if (new Set(this.servers.map(server => server.id)).size !== this.servers.length) throw new Error("Duplicate custom MCP server IDs.");
  }
  private async save(next: SavedServer[]): Promise<void> {
    const temporary = `${this.options.filePath}.${randomUUID()}.tmp`;
    await mkdir(dirname(this.options.filePath), { recursive: true, mode: 0o700 });
    try { await writeFile(temporary, JSON.stringify({ version: 1, servers: next }, null, 2), { encoding: "utf8", mode: 0o600, flag: "wx" }); await rename(temporary, this.options.filePath); }
    finally { await unlink(temporary).catch(() => {}); }
    this.servers = next;
  }
  private async mutate<T>(action: () => Promise<T>): Promise<T> {
    const result = this.writes.then(async () => { await this.loaded; if (this.disposed) throw new Error("MCP manager is closed."); return action(); });
    this.writes = result.catch(() => {}); return result;
  }
  private async server(id: string): Promise<SavedServer> {
    await this.loaded;
    const server = this.servers.find(item => item.id === id);
    if (!server || this.disposed) throw new Error("Custom MCP server not found.");
    return server;
  }
  private stop(id: string): void { this.runtimes.delete(id); this.transports.get(id)?.close(); this.transports.delete(id); this.errors.delete(id); }
  private async discover(transport: RpcTransport): Promise<Tool[]> {
    const tools: Tool[] = [], cursors = new Set<string>(); let cursor: string | undefined;
    do {
      const response = object(await transport.request("tools/list", cursor ? { cursor } : {}));
      if (!Array.isArray(response.tools)) throw new TransportError("The MCP server returned an invalid tool list.");
      for (const raw of response.tools) {
        const tool = object(raw); tools.push({ name: text(tool.name, "tool name", 300), description: typeof tool.description === "string" ? tool.description.slice(0, 32000) : "", inputSchema: object(tool.inputSchema ?? { type: "object" }), ...(typeof tool.title === "string" ? { title: tool.title.slice(0, 300) } : {}),
          ...(tool.outputSchema === undefined ? {} : { outputSchema: object(tool.outputSchema) }),
          ...(tool.annotations === undefined ? {} : { annotations: object(tool.annotations) }),
          ...(tool._meta === undefined ? {} : { _meta: object(tool._meta) }),
          ...(Array.isArray(tool.icons) ? { icons: tool.icons } : {}),
        });
        if (tools.length > 2000) throw new TransportError("The MCP server tool inventory exceeded the limit.");
      }
      cursor = response.nextCursor === undefined ? undefined : text(response.nextCursor, "tool-list cursor", 8192);
      if (cursor && (cursors.has(cursor) || cursors.size >= 30)) throw new TransportError("The MCP server returned invalid tool pagination.");
      if (cursor) cursors.add(cursor);
    } while (cursor);
    return [...new Map(tools.map(tool => [tool.name, tool])).values()];
  }
  private async runtime(server: SavedServer): Promise<Runtime> {
    if (this.disposed) throw new TransportError("MCP manager is closed.");
    if (!server.enabled) throw new TransportError("This MCP server is disabled.");
    let pending = this.runtimes.get(server.id);
    const previousError = this.errors.get(server.id);
    if (!pending && previousError) throw new TransportError(previousError.message, previousError.needsAuth);
    if (!pending) {
      const timeout = Math.max(100, Math.min(this.options.requestTimeoutMs ?? 30_000, 120_000));
      pending = (async () => {
        if (server.config.oauth && !server.config.bearerTokenEnv && !Object.keys(server.config.headers ?? {}).some(key => key.toLowerCase() === "authorization")) throw new TransportError("This server requires OAuth. Custom-server OAuth sign-in is not supported; configure a bearer token or authorization header.", true);
        let runtime: Runtime | undefined;
        const changed = () => { if (runtime) runtime.toolsDirty = true; };
        const transport = server.config.command ? new StdioTransport(server.config, timeout, changed) : new HttpTransport(server.config, timeout, changed);
        this.transports.set(server.id, transport);
        try {
          const initialized = object(await transport.request("initialize", { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "Praxa", version: "0.18.0" } }));
          const version = text(initialized.protocolVersion, "MCP protocol version", 40);
          if (!["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"].includes(version)) throw new TransportError("The MCP server selected an unsupported protocol version.");
          if (transport instanceof HttpTransport) transport.setProtocol(version);
          await transport.notify("notifications/initialized");
          const capabilities = object(initialized.capabilities ?? {});
          runtime = { transport, tools: capabilities.tools === undefined ? [] : await this.discover(transport), toolsDirty: false };
          if (this.disposed || this.transports.get(server.id) !== transport) throw new TransportError("The MCP configuration changed while connecting.");
          this.errors.delete(server.id); return runtime;
        } catch (error) { transport.close(); throw error; }
      })();
      this.runtimes.set(server.id, pending);
      void pending.catch(error => {
        if (this.runtimes.get(server.id) !== pending) return;
        this.runtimes.delete(server.id); this.transports.delete(server.id);
        this.errors.set(server.id, { message: safeError(error), needsAuth: error instanceof TransportError && error.needsAuth });
      });
    }
    const runtime = await pending;
    try {
      if (runtime.transport.failure) throw runtime.transport.failure;
      if (runtime.toolsDirty) { runtime.tools = await this.discover(runtime.transport); runtime.toolsDirty = false; }
    } catch (error) {
      this.stop(server.id);
      this.errors.set(server.id, { message: safeError(error), needsAuth: error instanceof TransportError && error.needsAuth });
      throw error;
    }
    return runtime;
  }
  async listServers() {
    await this.loaded;
    return { servers: await Promise.all(this.servers.map(async server => {
      let tools: Tool[] = [];
      if (server.enabled) try { tools = (await this.runtime(server)).tools; } catch { /* A failed server must not hide the remaining inventory. */ }
      const failure = this.errors.get(server.id), disabledToolCount = tools.filter(tool => server.disabledTools.includes(tool.name)).length;
      const url = server.config.url ? new URL(server.config.url) : undefined;
      return { id: server.id, name: server.name, serverIdentifier: server.id, rowServerIdentifier: server.id, accountKey: "default", isTeamServer: false, isCustom: true,
        enabled: server.enabled, transport: server.config.command ? "stdio" : "http", ...(server.config.command ? { command: server.config.command } : { url: url ? `${url.origin}${url.pathname}` : undefined }),
        toolCount: tools.length - disabledToolCount, disabledToolCount, customInstructions: server.customInstructions,
        status: !server.enabled ? "disconnected" : failure ? failure.needsAuth ? "needsAuth" : "error" : "connected",
        statusDetail: !server.enabled ? "Disabled in settings" : failure?.message };
    })) };
  }
  async listServerTools(id: string) {
    const server = await this.server(id);
    if (!server.enabled) return [];
    return (await this.runtime(server)).tools.map(tool => ({ name: tool.name, description: tool.description, title: tool.title, isDisabled: server.disabledTools.includes(tool.name) }));
  }
  async listRoutedTools() {
    await this.loaded;
    return (await Promise.all(this.servers.filter(server => server.enabled).map(async server => {
      try { return (await this.runtime(server)).tools.filter(tool => !server.disabledTools.includes(tool.name)).map(tool => ({ name: toolAlias(server.id, tool.name), providerIdentifier: server.id, clientKey: server.id, toolName: tool.name,
        description: `${tool.description}${server.customInstructions ? `\nCustom instructions for this connector: ${server.customInstructions}` : ""}`, inputSchema: tool.inputSchema, ...mcpToolMetadata(tool) })); }
      catch { return []; }
    }))).flat();
  }
  async executeRoutedTool(request: { providerIdentifier: string; toolName: string; name?: string; args: unknown; toolCallId: string; agentId?: string }) {
    try {
      const server = await this.server(request.providerIdentifier);
      if (!server.enabled) return errorResult("This MCP server is disabled.");
      if (this.options.getPermission() === "never") return errorResult("Local tools are disabled in settings.");
      const tool = (await this.runtime(server)).tools.find(item => item.name === request.toolName);
      if (!tool || server.disabledTools.includes(tool.name)) return errorResult("This MCP tool is unavailable or disabled.");
      if (request.name && request.name !== toolAlias(server.id, tool.name) && request.name !== tool.name) return errorResult("The MCP tool identity does not match the selected server.");
      const rawArgs = request.args != null && typeof request.args === "object" && "toJson" in request.args && typeof request.args.toJson === "function" ? request.args.toJson() : request.args;
      const args = object(rawArgs ?? {});
      if (Buffer.byteLength(JSON.stringify(args)) > 128 * 1024) return errorResult("MCP arguments exceeded the size limit.");
      if (this.options.getPermission() === "ask" && !await this.options.confirmAction({ serverName: server.name, toolName: tool.name, args })) return errorResult("The MCP tool request was declined.");
      const current = await this.server(server.id);
      if (current !== server || !current.enabled || current.disabledTools.includes(tool.name) || this.options.getPermission() === "never") return errorResult("MCP settings changed while awaiting approval. Submit the request again.");
      const result = object(await (await this.runtime(server)).transport.request("tools/call", { name: tool.name, arguments: args }));
      return routedMcpEnvelope(result);
    } catch (error) {
      if (error instanceof TransportError && error.needsAuth) {
        this.stop(request.providerIdentifier);
        this.errors.set(request.providerIdentifier, { message: error.message, needsAuth: true });
      }
      return errorResult(safeError(error));
    }
  }
  async addServer(request: { name: string; configJson: string }) {
    const server: SavedServer = { id: `${PREFIX}${randomUUID()}`, name: text(request.name, "server name", 100).trim(), config: parseConfig(request.configJson), enabled: true, disabledTools: [], customInstructions: "" };
    await this.mutate(async () => { if (this.servers.length >= 50) throw new Error("At most 50 custom MCP servers are supported."); await this.save([...this.servers, server]); });
    return this.listServers();
  }
  async getServerConfig(id: string) { const server = await this.server(id); return { name: server.name, configJson: JSON.stringify(server.config, null, 2) }; }
  async updateServer(request: { serverId: string; name: string; configJson: string }) {
    const name = text(request.name, "server name", 100).trim(), config = parseConfig(request.configJson);
    await this.mutate(async () => { const server = await this.server(request.serverId); await this.save(this.servers.map(item => item === server ? { ...server, name, config } : item)); this.stop(server.id); });
    return this.listServers();
  }
  async removeServer(id: string) { await this.mutate(async () => { await this.server(id); await this.save(this.servers.filter(server => server.id !== id)); this.stop(id); }); return this.listServers(); }
  async restartServer(id: string) { await this.server(id); this.stop(id); return this.listServers(); }
  async setServerEnabled(request: { serverId: string; enabled: boolean }) {
    if (typeof request.enabled !== "boolean") throw new Error("Invalid server enabled state.");
    await this.mutate(async () => { const server = await this.server(request.serverId); await this.save(this.servers.map(item => item === server ? { ...server, enabled: request.enabled } : item)); this.stop(server.id); });
    return this.listServers();
  }
  async toggleMcpToolDisabled(request: unknown) {
    const args = object(request), id = text(args.serverId, "server ID", 128), toolName = text(args.toolName, "tool name", 300);
    const tools = await this.listServerTools(id);
    if (!tools.some(tool => tool.name === toolName)) throw new Error("Unknown MCP tool.");
    await this.mutate(async () => { const server = await this.server(id); await this.save(this.servers.map(item => item === server ? { ...server, disabledTools: server.disabledTools.includes(toolName) ? server.disabledTools.filter(name => name !== toolName) : [...server.disabledTools, toolName] } : item)); });
    return this.listServerTools(id);
  }
  async setServerCustomInstructions(request: unknown) {
    const args = object(request), id = text(args.serverId, "server ID", 128), instructions = text(args.instructions, "custom instructions", 32000, true);
    await this.mutate(async () => { const server = await this.server(id); await this.save(this.servers.map(item => item === server ? { ...server, customInstructions: instructions } : item)); });
    return this.listServers();
  }
  async dispose(): Promise<void> { this.disposed = true; for (const id of this.transports.keys()) this.stop(id); await this.writes; }
}
