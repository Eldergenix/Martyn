import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { ToolSpec } from "./notholy.js";

/**
 * A reply's tools, served to the Claude Code or Codex CLI as an MCP server, so every call the CLI makes goes
 * through Martyn: goals, the polling breaker, budgets and sub-agents apply as in Martyn's own loop, and no
 * provider key reaches the CLI. Streamable HTTP with JSON responses only, on 127.0.0.1, for one reply.
 * Requests need the random bearer token; any request a browser could send (one with an Origin) is refused.
 */
export type ServedTools = { url: string; token: string; names: string[]; close(): Promise<void> };
export type ServeCall = (name: string, args: unknown, signal: AbortSignal) => Promise<string>;

const bodyLimit = 1024 * 1024;
const protocols = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
/** A tool call can run for minutes (a sub-agent), so its response is a stream that sends a comment this often until the result. */
export const keepAlive = { ms: 15000 };

type Rpc = { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };

function readBody(req: IncomingMessage) {
  return new Promise<string>((resolve, reject) => {
    let size = 0;
    const parts: Buffer[] = [];
    req.on("data", (part: Buffer) => {
      size += part.length;
      if (size > bodyLimit) { reject(new Error("too large")); req.destroy(); return; }
      parts.push(part);
    });
    req.on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
    req.on("error", reject);
  });
}

export async function serveTools(tools: ToolSpec[], call: ServeCall): Promise<ServedTools> {
  const token = randomBytes(32).toString("hex");
  const expected = Buffer.from("Bearer " + token);
  const names = tools.map(tool => tool.name);
  const offered = new Set(names);
  const calls = new Set<AbortController>();

  async function answer(message: Rpc, signal: AbortSignal): Promise<object | undefined> {
    const method = typeof message.method === "string" ? message.method : "";
    const id = message.id;
    // Notifications get no reply.
    if (id === undefined || id === null) return;
    const ok = (result: object) => ({ jsonrpc: "2.0", id, result });
    const fail = (code: number, text: string) => ({ jsonrpc: "2.0", id, error: { code, message: text } });
    const params = message.params && typeof message.params === "object" ? message.params as Record<string, unknown> : {};
    if (method === "initialize") {
      return ok({ protocolVersion: protocols.includes(params.protocolVersion as string) ? params.protocolVersion : protocols[0],
        capabilities: { tools: { listChanged: false } }, serverInfo: { name: "martyn", version: "1" } });
    }
    if (method === "ping") return ok({});
    if (method === "tools/list") return ok({ tools: tools.map(tool => ({ name: tool.name, description: tool.description, inputSchema: tool.parameters })) });
    if (method === "tools/call") {
      const name = typeof params.name === "string" ? params.name : "";
      if (!offered.has(name)) return ok({ content: [{ type: "text", text: "This tool is not available in this reply." }], isError: true });
      const text = await call(name, params.arguments ?? {}, signal);
      return ok({ content: [{ type: "text", text }], isError: false });
    }
    return fail(-32601, "Method not found");
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const auth = Buffer.from(req.headers.authorization ?? "");
    if (req.url !== "/mcp" || req.headers.origin !== undefined || auth.length !== expected.length || !timingSafeEqual(auth, expected)) {
      res.writeHead(401).end();
      return;
    }
    if (req.method === "DELETE") { res.writeHead(200).end(); return; }
    if (req.method !== "POST") { res.writeHead(405, { Allow: "POST, DELETE" }).end(); return; }
    let parsed: unknown;
    try { parsed = JSON.parse(await readBody(req)); }
    catch { res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })); return; }
    // A call stops when the CLI gives up on it or the reply ends.
    const controller = new AbortController();
    calls.add(controller);
    res.on("close", () => { if (!res.writableEnded) controller.abort(); });
    try {
      // A single tool call answers as an event stream when the client takes one: headers go out at once and comments keep
      // the connection alive, so an HTTP client's own wait for a response can't end a long call.
      const single = !Array.isArray(parsed) && parsed && typeof parsed === "object" ? parsed as Rpc : undefined;
      if (single?.method === "tools/call" && single.id !== undefined && single.id !== null && /text\/event-stream/.test(req.headers.accept ?? "")) {
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
        res.flushHeaders();
        const timer = setInterval(() => res.write(": keep-alive\n\n"), keepAlive.ms);
        res.on("close", () => clearInterval(timer));
        try {
          const reply = await answer(single, controller.signal);
          if (!res.writableEnded && !res.destroyed) res.end("event: message\ndata: " + JSON.stringify(reply) + "\n\n");
        } finally { clearInterval(timer); }
        return;
      }
      const batch = Array.isArray(parsed);
      const messages: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
      const replies = (await Promise.all(messages.map(item => answer((item ?? {}) as Rpc, controller.signal))))
        .filter((reply): reply is object => reply !== undefined);
      if (!replies.length) { res.writeHead(202).end(); return; }
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(batch ? replies : replies[0]));
    } catch {
      if (!res.headersSent) res.writeHead(500).end();
      else res.end();
    } finally {
      calls.delete(controller);
    }
  }

  // Restore the owning reply and worker when a CLI issues a fresh HTTP request.
  const dispatch = AsyncLocalStorage.bind(handle);
  const server = createServer((req, res) => { void dispatch(req, res); });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  const port = address && typeof address === "object" ? address.port : 0;
  return {
    url: "http://127.0.0.1:" + port + "/mcp", token, names,
    close: () => new Promise<void>(resolve => {
      for (const controller of calls) controller.abort();
      server.close(() => resolve());
      server.closeAllConnections();
    }),
  };
}
