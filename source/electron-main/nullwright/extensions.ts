import { lookup } from "node:dns";
import type { IncomingMessage } from "node:http";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";
import type { Resource } from "../../shared/extensions.js";

const modern = "2026-07-28";
const legacy = ["2025-11-25", "2025-06-18", "2025-03-26"];
const clientInfo = { name: "Nullwright", version: "1" };
type Method = "resources/list" | "resources/read" | "initialize" | "notifications/initialized";
type Params = { [name: string]: unknown };

const reserved = new BlockList();
for (const cidr of [
  "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16",
  "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "192.168.0.0/16",
  "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/3", "168.63.129.16/32",
]) {
  const [network, prefix] = cidr.split("/");
  reserved.addSubnet(network!, Number(prefix));
}

function publicEndpoint(value: string) {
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

// The MCP endpoint is the only network destination. Resource URIs are opaque
// identifiers and are never passed to a URL handler or opened on this machine.
function post(url: URL, headers: Record<string, string>, body: string, signal: AbortSignal) {
  return new Promise<IncomingMessage>((resolve, reject) => {
    const req = request(url, {
      method: "POST", headers, signal, agent: false, family: 4,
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
    req.on("error", () => reject(new Error(signal.aborted ? "MCP request timed out." :
      "Cannot connect. Check the public IPv4 address and HTTPS certificate.")));
    req.end(body);
  });
}

async function responseBody(response: IncomingMessage, id: number) {
  const stream = response.headers["content-type"]?.startsWith("text/event-stream");
  response.setEncoding("utf8");
  let buffer = "", size = 0;
  for await (const chunk of response) {
    size += Buffer.byteLength(chunk);
    if (size > 512 * 1024) throw new Error("This response is larger than 512 KB.");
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

// Streamable HTTP. The 2026 revision uses stateless per-request metadata.
// Older servers negotiate during initialize and may assign a session ID.
function client(url: URL) {
  let version = modern, session = "", serial = 0;
  const signal = AbortSignal.timeout(20000);
  async function rpc(method: Method, params: Params = {}): Promise<Params> {
    const notification = method === "notifications/initialized";
    const id = ++serial;
    const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
    if (method !== "initialize") headers["MCP-Protocol-Version"] = version;
    if (session) headers["Mcp-Session-Id"] = session;
    if (version === modern) {
      headers["Mcp-Method"] = method;
      if (typeof params.uri === "string") {
        headers["Mcp-Name"] = /^[!-~]+$/.test(params.uri) && !params.uri.startsWith("=?base64?") ? params.uri :
          "=?base64?" + Buffer.from(params.uri).toString("base64") + "?=";
      }
      params = { ...params, _meta: {
        "io.modelcontextprotocol/protocolVersion": modern,
        "io.modelcontextprotocol/clientInfo": clientInfo,
        "io.modelcontextprotocol/clientCapabilities": {},
      } };
    }
    const body = JSON.stringify({ jsonrpc: "2.0", id: notification ? undefined : id, method, params });
    const response = await post(url, headers, body, signal);
    try {
      const status = response.statusCode ?? 0;
      if (status === 401 || status === 403) throw new Error("This connector requires a public, sign-in-free server.");
      const probe = status === 400 && version === modern && method === "resources/list" && id === 1;
      if (!probe && (status < 200 || status > 299)) throw new Error("MCP server returned HTTP " + status + ".");
      if (notification) return {};
      const reply = await responseBody(response, id).catch(err => {
        if (probe && err instanceof Error && err.message.includes("not valid JSON")) throw new LegacyProtocol();
        throw err;
      });
      const code = record(reply.error).code;
      if (code === -32022) throw new Error("The server requested an unsupported MCP version.");
      if (probe) throw new LegacyProtocol();
      if (reply.id !== id || reply.jsonrpc !== "2.0" || reply.error || !reply.result)
        throw new Error("The server did not return an MCP result for " + method + ".");
      if (method === "initialize") {
        const token = response.headers["mcp-session-id"];
        if (typeof token === "string" && /^[!-~]{1,1024}$/.test(token)) session = token;
      }
      return record(reply.result);
    } finally { response.destroy(); }
  }

  async function initialize() {
    version = legacy[0]!;
    const info = await rpc("initialize", { protocolVersion: version, capabilities: {}, clientInfo });
    if (typeof info.protocolVersion !== "string" || !legacy.includes(info.protocolVersion))
      throw new Error("This server uses an unsupported MCP version.");
    version = info.protocolVersion;
    if (!record(info.capabilities).resources) throw new Error("This MCP server does not offer resources.");
    await rpc("notifications/initialized");
  }

  return { rpc, initialize };
}

const catalogs = new Map<string, { legacy: boolean; uris: Set<string> }>();

export async function listResources(endpoint: string): Promise<Resource[]> {
  const url = publicEndpoint(endpoint);
  const { rpc, initialize } = client(url);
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

export async function readResource(endpoint: string, uri: string): Promise<string> {
  const url = publicEndpoint(endpoint);
  const catalog = catalogs.get(url.href);
  if (!catalog?.uris.has(uri)) throw new Error("Refresh the catalog and choose a listed resource.");
  const { rpc, initialize } = client(url);
  if (catalog.legacy) await initialize();
  const result = await rpc("resources/read", { uri });
  if (!Array.isArray(result.contents)) throw new Error("This resource needs additional input.");
  const text = result.contents.map(item => record(item).text).filter(value => typeof value === "string").join("\n\n").trim();
  if (!text) throw new Error("This resource contains no text to attach.");
  return text;
}
