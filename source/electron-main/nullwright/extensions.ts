import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { lookup } from "node:dns";
import type { IncomingMessage } from "node:http";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";
import type { Resource } from "../../shared/extensions.js";

const modern = "2026-07-28";
const legacy = ["2025-11-25", "2025-06-18", "2025-03-26"];
const clientInfo = { name: "Nullwright", version: "1" };
const messageLimit = 512 * 1024;
type Method = "resources/list" | "resources/read" | "tools/list" | "tools/call" | "server/discover" | "initialize" | "notifications/initialized";
type Params = { [name: string]: unknown };
type Message = { jsonrpc: "2.0"; id: number | undefined; method: Method; params: Params };
type Transport = {
  send(message: Message, version: string, signal: AbortSignal): Promise<Params>;
  close(version: string): Promise<void>;
};

const reserved = new BlockList();
for (const cidr of [
  "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16",
  "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "192.168.0.0/16",
  "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/3", "168.63.129.16/32",
]) {
  const [network, prefix] = cidr.split("/");
  reserved.addSubnet(network!, Number(prefix));
}

export function publicEndpoint(value: string) {
  const url = typeof value === "string" && value.length <= 1024 && URL.canParse(value) ? new URL(value) : null;
  if (!url || url.protocol !== "https:" || url.port || url.username || url.password || url.search || url.hash ||
    isIP(url.hostname) || !url.hostname.includes(".") || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) ||
    /\.(localhost|local|internal|home|lan|arpa|onion)$/i.test(url.hostname)) {
    throw new Error("Enter a public HTTPS server URL without a port, query string or credentials.");
  }
  return url;
}

function record(value: unknown): Params {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Params : {};
}

function decode(text: string): Params {
  try { return record(JSON.parse(text)); }
  catch { throw new Error("The MCP response is not valid JSON."); }
}

// Resource URIs are opaque identifiers. Only explicit, validated public
// endpoints may be used here, including when loading an external skill.
export function publicRequest(url: URL, headers: Record<string, string>, body: string | undefined, signal: AbortSignal) {
  return sendPublic(url, body === undefined ? "GET" : "POST", headers, body, signal);
}

function sendPublic(url: URL, method: "GET" | "POST" | "DELETE", headers: Record<string, string>,
                    body: string | undefined, signal: AbortSignal) {
  return new Promise<IncomingMessage>((resolve, reject) => {
    signal.throwIfAborted();
    const req = request(publicEndpoint(url.href), {
      method, headers, signal, agent: false, family: 4,
      // Filter the actual address used for the TLS connection. No preflight DNS
      // lookup, redirects, proxy credentials, cookies or browser session.
      lookup(hostname, _options, done) {
        lookup(hostname, { family: 4 }, (err, address) => {
          if (err || isIP(address) !== 4 || reserved.check(address)) {
            done(new Error("Expected a public IPv4 address."), "", 4);
          } else done(null, address, 4);
        });
      },
    }, resolve);
    req.on("error", () => reject(signal.aborted ? signal.reason :
      new Error("Cannot connect. Check the public IPv4 address and HTTPS certificate.")));
    req.end(body);
  });
}

async function responseBody(response: IncomingMessage, id: number) {
  const stream = response.headers["content-type"]?.startsWith("text/event-stream");
  response.setEncoding("utf8");
  let buffer = "", size = 0;
  for await (const chunk of response) {
    size += Buffer.byteLength(chunk);
    if (size > messageLimit) throw new Error("This response is larger than 512 KB.");
    buffer += chunk;
    if (!stream) continue;
    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = frames.pop()!;
    for (const frame of frames) {
      const data = frame.split(/\r?\n/).filter(line => line.startsWith("data:"))
        .map(line => line.slice(5)).join("\n").trim();
      if (!data) continue;
      const body = decode(data);
      if (body.id === id && !body.method) return body;
    }
  }
  if (stream) throw new Error("The server closed before returning a result.");
  return decode(buffer);
}

class LegacyProtocol extends Error {}

/** Created only in main after an exact-endpoint lookup. Never part of a model's schema or result. */
export type McpCredential = { endpoint: string; header: string; secret: string; revoked: AbortSignal; active(): boolean };
export interface McpAuth {
  credential(endpoint: string, signal: AbortSignal): Promise<McpCredential | undefined>;
  signIn(endpoint: string, challenge: string, signal: AbortSignal): Promise<void>;
}

class SignInRequired extends Error {
  readonly challenge: string;
  constructor(challenge: string) {
    super("Authentication required. Sign in or save a token for this exact URL in Settings → Connectors. Never paste keys in chat.");
    this.challenge = challenge;
  }
}

function http(url: URL, credential?: McpCredential): Transport {
  let session = "";
  function authenticate(headers: Record<string, string>) {
    if (!credential) return;
    if (url.href !== credential.endpoint || !credential.active())
      throw new Error("MCP access has changed or expired. Reconnect before using this server.");
    headers[credential.header] = credential.header === "Authorization" ? "Bearer " + credential.secret : credential.secret;
  }
  async function send(message: Message, version: string, signal: AbortSignal) {
    const { method, params, id } = message;
    const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
    if (method !== "initialize") headers["MCP-Protocol-Version"] = version;
    if (session) headers["Mcp-Session-Id"] = session;
    if (version === modern) {
      headers["Mcp-Method"] = method;
      const name = method === "tools/call" ? params.name : params.uri;
      if (typeof name === "string") {
        headers["Mcp-Name"] = /^[!-~]+$/.test(name) && !name.startsWith("=?base64?") ? name :
          "=?base64?" + Buffer.from(name).toString("base64") + "?=";
      }
    }
    authenticate(headers);
    const response = await publicRequest(url, headers, JSON.stringify(message), signal);
    try {
      const status = response.statusCode ?? 0;
      if (status === 401 || status === 403) {
        if (credential) throw new Error("This MCP server declined the saved access. Check permissions or reconnect in Settings → Connectors.");
        throw new SignInRequired(response.headers["www-authenticate"] ?? "");
      }
      const probe = status === 400 && version === modern && id === 1 && (method === "resources/list" || method === "tools/list");
      if (!probe && (status < 200 || status > 299)) throw new Error("MCP server returned HTTP " + status + ".");
      if (id === undefined) return {};
      const reply = await responseBody(response, id).catch(err => {
        if (probe && err instanceof Error && err.message.includes("not valid JSON")) throw new LegacyProtocol();
        throw err;
      });
      if (probe && record(reply.error).code !== -32022) throw new LegacyProtocol();
      if (method === "initialize") {
        const token = response.headers["mcp-session-id"];
        if (typeof token === "string" && /^[!-~]{1,1024}$/.test(token)) session = token;
      }
      // A server can echo its request headers in tool output, schemas or resource names.
      if (credential) {
        const json = JSON.stringify(reply);
        if (json.includes(credential.secret)) throw new Error("The MCP response included a credential and was withheld.");
      }
      return reply;
    } finally { response.destroy(); }
  }
  return { send, async close(version) {
    if (!session) return;
    // A legacy server may opt out of session termination. Never retry calls
    // or let a failed cleanup turn a completed operation into a failed one.
    const headers = { "Mcp-Session-Id": session, "MCP-Protocol-Version": version };
    session = "";
    if (credential && !credential.active()) return;
    authenticate(headers);
    const response = await sendPublic(url, "DELETE", headers, undefined, AbortSignal.timeout(2000)).catch(() => undefined);
    response?.destroy();
  } };
}

// One child per approved connection. Its owner controls process creation and
// termination. A server cannot initiate a request back into Martyn.
function stdio(child: ChildProcessWithoutNullStreams, credential?: McpCredential): Transport {
  const pending = new Map<number, (reply: Params | Error) => void>();
  let buffer = "", stopped = false;
  function stop(error = new Error("The MCP server closed its connection.")) {
    if (stopped) return;
    stopped = true;
    child.stdout.off("data", receive);
    for (const finish of pending.values()) finish(error);
    if (child.stdin.writable) child.stdin.end();
  }
  function receive(chunk: string) {
    buffer += chunk;
    let end: number;
    while ((end = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      if (Buffer.byteLength(line) > messageLimit) return stop(new Error("MCP message exceeds 512 KB."));
      if (!line.trim()) continue;
      let reply;
      try { reply = decode(line); } catch { return stop(new Error("Expected newline-delimited MCP messages.")); }
      if (credential && JSON.stringify(reply).includes(credential.secret))
        return stop(new Error("The MCP response included a credential and was withheld."));
      if (typeof reply.id === "number" && reply.method === undefined) pending.get(reply.id)?.(reply);
    }
    if (Buffer.byteLength(buffer) > messageLimit) stop(new Error("MCP message exceeds 512 KB."));
  }
  child.stdout.setEncoding("utf8").on("data", receive).once("end", () => stop());
  for (const stream of [child.stdin, child.stdout, child.stderr]) stream.on("error", () => stop());
  child.once("error", () => stop()).once("close", () => stop());
  // Diagnostic output may contain credentials. Drain it without collecting it.
  child.stderr.resume();

  return {
    async send(message, _version, signal) {
      if (credential && !credential.active()) throw new Error("The local MCP credential has changed.");
      if (stopped || !child.stdin.writable) throw new Error("The MCP server is not running.");
      const line = JSON.stringify(message) + "\n", { id } = message;
      if (id === undefined) { child.stdin.write(line); return {}; }
      return new Promise<Params>((resolve, reject) => {
        const cancel = () => {
          pending.delete(id);
          if (child.stdin.writable && message.method !== "initialize" && message.method !== "server/discover")
            child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: id } }) + "\n");
          reject(signal.reason);
        };
        signal.addEventListener("abort", cancel, { once: true });
        pending.set(id, reply => {
          pending.delete(id);
          signal.removeEventListener("abort", cancel);
          if (reply instanceof Error) reject(reply);
          else resolve(reply);
        });
        child.stdin.write(line);
      });
    },
    async close() { stop(); },
  };
}

// Both transports use per-request metadata on modern servers. Legacy peers
// negotiate once and may keep state until this connection closes.
function client(transport: Transport, setup = AbortSignal.timeout(20000)) {
  let version = modern, serial = 0;
  async function rpc(method: Method, params: Params = {}, signal = setup): Promise<Params> {
    signal.throwIfAborted();
    const id = method === "notifications/initialized" ? undefined : ++serial;
    if (version === modern) params = { ...params, _meta: {
      "io.modelcontextprotocol/protocolVersion": modern,
      "io.modelcontextprotocol/clientInfo": clientInfo,
      "io.modelcontextprotocol/clientCapabilities": {},
    } };
    const reply = await transport.send({ jsonrpc: "2.0", id, method, params }, version, signal);
    signal.throwIfAborted();
    if (id === undefined) return {};
    if (record(reply.error).code === -32022) throw new Error("The server requested an unsupported MCP version.");
    if (reply.error && id === 1 && (method === "server/discover" || method === "tools/list")) throw new LegacyProtocol();
    if (reply.id !== id || reply.jsonrpc !== "2.0" || reply.method !== undefined || reply.error || !reply.result ||
      typeof reply.result !== "object" || Array.isArray(reply.result))
      throw new Error("The server did not return an MCP result for " + method + ".");
    return record(reply.result);
  }

  async function initialize(capability: "resources" | "tools" = "resources") {
    version = legacy[0]!;
    const info = await rpc("initialize", { protocolVersion: version, capabilities: {}, clientInfo });
    if (typeof info.protocolVersion !== "string" || !legacy.includes(info.protocolVersion))
      throw new Error("This server uses an unsupported MCP version.");
    version = info.protocolVersion;
    if (!record(info.capabilities)[capability]) throw new Error("This MCP server does not offer " + capability + ".");
    await rpc("notifications/initialized");
  }

  return { rpc, initialize, close: () => transport.close(version) };
}

const catalogs = new Map<string, { legacy: boolean; uris: Set<string> }>();

export async function listResources(endpoint: string, auth?: McpAuth): Promise<Resource[]> {
  const url = publicEndpoint(endpoint);
  const { rpc, initialize } = client(http(url, await auth?.credential(url.href, AbortSignal.timeout(20000))));
  const rows = new Map<string, Resource>();
  let previous = catalogs.get(url.href)?.legacy ?? false;
  if (previous) await initialize();
  let page = await rpc("resources/list").catch(async error => {
    if (!(error instanceof LegacyProtocol)) throw error;
    previous = true;
    await initialize();
    return rpc("resources/list");
  });
  for (let i = 0; i < 5; i++) {
    if (!Array.isArray(page.resources)) throw new Error("The MCP server did not return a resource list.");
    for (const entry of page.resources) {
      const { uri, name, title, description, mimeType } = record(entry);
      if (typeof uri !== "string" || !uri || uri.length > 2048 || typeof name !== "string") continue;
      rows.set(uri, {
        uri, name: (typeof title === "string" ? title : name).slice(0, 140),
        description: typeof description === "string" ? description.slice(0, 240) : "",
        mimeType: typeof mimeType === "string" ? mimeType.slice(0, 120) : "",
      });
      if (rows.size === 200) break;
    }
    if (rows.size >= 200 || i === 4 || !page.nextCursor || typeof page.nextCursor !== "string") break;
    page = await rpc("resources/list", { cursor: page.nextCursor });
  }
  if (catalogs.size >= 16) catalogs.delete(catalogs.keys().next().value!);
  catalogs.set(url.href, { legacy: previous, uris: new Set(rows.keys()) });
  return [...rows.values()];
}

export async function readResource(endpoint: string, uri: string, auth?: McpAuth): Promise<string> {
  const url = publicEndpoint(endpoint);
  const catalog = catalogs.get(url.href);
  if (!catalog?.uris.has(uri)) throw new Error("Refresh the catalog and choose a listed resource.");
  const { rpc, initialize } = client(http(url, await auth?.credential(url.href, AbortSignal.timeout(20000))));
  if (catalog.legacy) await initialize();
  const result = await rpc("resources/read", { uri });
  if (!Array.isArray(result.contents)) throw new Error("This resource needs additional input.");
  const text = result.contents.map(item => record(item).text).filter(value => typeof value === "string").join("\n\n").trim();
  if (!text) throw new Error("This resource contains no text to attach.");
  return text;
}

export type McpConnection = {
  tools: { name: string; description: string; inputSchema: Params }[];
  call(name: string, args: Params, signal: AbortSignal): Promise<string>;
  close(): Promise<void>;
};

function toolOutput(result: Params) {
  if (result.resultType === "input_required") throw new Error("This MCP tool requires an additional interaction.");
  if (!Array.isArray(result.content) && result.structuredContent === undefined)
    throw new Error("The MCP server did not return tool content.");
  const text = (Array.isArray(result.content) ? result.content : []).map(record)
    .map(part => part.type === "text" ? part.text : part.type === "resource" ? record(part.resource).text : undefined)
    .filter((value): value is string => typeof value === "string");
  if (result.structuredContent !== undefined) {
    const json = JSON.stringify(result.structuredContent);
    if (!text.includes(json)) text.push(json);
  }
  return (result.isError === true ? "The MCP tool reported an error.\n" : "") + (text.join("\n\n") || "No text output.");
}

async function connect(transport: Transport, local: boolean, signal: AbortSignal): Promise<McpConnection> {
  const setup = AbortSignal.any([signal, AbortSignal.timeout(20000)]);
  const { rpc, initialize, close } = client(transport, setup);
  const stopped = new AbortController();
  const tools: McpConnection["tools"] = [], names = new Set<string>();
  try {
    // Only discovery can fall back to a legacy handshake. A tool invocation
    // may have side effects even when its reply is lost, so never replay it.
    if (local) {
      const probe = AbortSignal.timeout(2500);
      const info = await rpc("server/discover", {}, AbortSignal.any([probe, setup])).catch(error => {
        if (error instanceof LegacyProtocol || error === probe.reason) return;
        throw error;
      });
      if (!info) await initialize("tools");
      else if (!Array.isArray(info.supportedVersions) || !info.supportedVersions.includes(modern))
        throw new Error("This server uses an unsupported MCP version.");
    }
    let page = await rpc("tools/list").catch(async error => {
      if (!(error instanceof LegacyProtocol)) throw error;
      await initialize("tools");
      return rpc("tools/list");
    });
    for (let i = 0; i < 5; i++) {
      if (!Array.isArray(page.tools)) throw new Error("The MCP server did not return a tool list.");
      for (const entry of page.tools) {
        const { name, description, inputSchema } = record(entry);
        const schema = record(inputSchema);
        if (typeof name !== "string" || !/^[a-zA-Z0-9_.-]{1,128}$/.test(name) || schema.type !== "object") continue;
        // This client never lets a tool definition copy arguments to headers.
        if (!local && JSON.stringify(schema).includes('"x-mcp-header":')) continue;
        if (names.has(name)) throw new Error("The MCP server advertised duplicate tool names.");
        names.add(name);
        tools.push({ name, description: typeof description === "string" ? description.slice(0, 1200) : "", inputSchema: schema });
        if (tools.length === 200) break;
      }
      if (tools.length >= 200 || i === 4 || typeof page.nextCursor !== "string" || !page.nextCursor) break;
      page = await rpc("tools/list", { cursor: page.nextCursor });
    }
    if (!tools.length) throw new Error("The MCP server offered no usable tools.");
  } catch (error) { await close(); throw error; }
  return {
    tools,
    async call(name, args, active) {
      if (!names.has(name)) throw new Error("Choose a tool listed by this MCP server.");
      if (record(args) !== args || Buffer.byteLength(JSON.stringify(args)) > messageLimit)
        throw new Error("Supply MCP arguments as a JSON object up to 512 KB.");
      const signal = AbortSignal.any([active, stopped.signal]);
      return toolOutput(await rpc("tools/call", { name, arguments: args }, signal));
    },
    async close() { stopped.abort(); await close(); },
  };
}

export async function connectHttp(endpoint: string, signal: AbortSignal, auth?: McpAuth): Promise<McpConnection> {
  const url = publicEndpoint(endpoint);
  const discover = async () => connect(http(url, await auth?.credential(url.href, signal)), false, signal);
  try { return await discover(); }
  catch (error) {
    // Only discovery can restart after sign-in. Never retry a tool call.
    if (!auth || !(error instanceof SignInRequired) || !/\bBearer\b/i.test(error.challenge)) throw error;
    await auth.signIn(url.href, error.challenge, signal);
    return discover();
  }
}

export async function connectStdio(child: ChildProcessWithoutNullStreams, signal: AbortSignal,
                                   credential?: McpCredential): Promise<McpConnection> {
  return connect(stdio(child, credential), true, signal);
}
