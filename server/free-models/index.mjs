import { createServer } from "node:http";
import { freeRoutes, GatewayError } from "./routes.mjs";

async function readChat(req) {
  if (req.headers["content-type"]?.split(";")[0]?.trim() !== "application/json") throw new GatewayError(415);
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 256 * 1024) throw new GatewayError(413);
    chunks.push(chunk);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new GatewayError(400); }
  const { id, messages } = body ?? {};
  if (typeof id !== "string" || id.length > 270 || !id.startsWith("sponsored:") ||
      !Array.isArray(messages) || messages.length > 60 || messages.at(-1)?.role !== "user" ||
      Object.keys(body).length !== 2) throw new GatewayError(400);
  let length = 0;
  for (const line of messages) {
    if ((line?.role !== "user" && line?.role !== "assistant") || typeof line.content !== "string" ||
        !line.content.trim() || Object.keys(line).length !== 2) throw new GatewayError(400);
    length += line.content.length;
    // Leave room for the desktop's instructions and optional project notes.
    if ((line.role === "user" && line.content.length > 18_000) || length > 54_000) throw new GatewayError(413);
  }
  return { id, messages };
}

// Single-process limits. Never trust client-supplied forwarding headers for quota decisions.
function limits() {
  let minute = 0, day = 0, sent = 0, daily = 0, listed = 0;
  const clients = new Map();
  return (address, chat) => {
    const now = Date.now();
    if (minute !== Math.floor(now / 60_000)) {
      minute = Math.floor(now / 60_000);
      clients.clear();
      sent = listed = 0;
    }
    if (day !== Math.floor(now / 86_400_000)) {
      day = Math.floor(now / 86_400_000);
      daily = 0;
    }
    const client = clients.get(address) ?? { sent: 0, listed: 0 };
    if (chat ? sent >= 20 || daily >= 50 || client.sent >= 5 : listed >= 60 || client.listed >= 15) {
      throw new GatewayError(429);
    }
    if (chat) { daily++; sent++; client.sent++; }
    else { listed++; client.listed++; }
    clients.set(address, client);
  };
}

export function createGateway(env, transport = fetch) {
  const routes = freeRoutes(env, transport);
  const admit = limits();
  let active = 0;
  return createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "no-store");
    const chat = req.url === "/chat" && req.method === "POST";
    const closing = new AbortController();
    res.once("close", () => closing.abort());
    const signal = AbortSignal.any([closing.signal, AbortSignal.timeout(chat ? 90_000 : 10_000)]);
    try {
      if (req.headers.origin) throw new GatewayError(403);
      if (!chat && (req.url !== "/models" || req.method !== "GET")) throw new GatewayError(404);
      if (active >= 4) throw new GatewayError(429);
      active++;
      try {
        const body = chat ? await readChat(req) : undefined;
        admit(req.socket.remoteAddress, chat);
        const reply = body ? { text: await routes.chat(body.id, body.messages, signal) }
          : { models: await routes.models(signal) };
        res.end(JSON.stringify(reply));
      } finally { active--; }
    } catch (error) {
      if (!res.destroyed) {
        res.statusCode = error instanceof GatewayError ? error.status : 502;
        res.end(JSON.stringify({ error: "Request unavailable" }));
      }
    }
  });
}

if (import.meta.main) {
  const port = Number(process.env.NULLWRIGHT_FREE_PORT || 8787);
  createGateway(process.env).listen(port, "127.0.0.1", () => {
    console.log(`Free chat gateway listening on http://127.0.0.1:${port}`);
  });
}
