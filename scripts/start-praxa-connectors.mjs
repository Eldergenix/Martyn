import { createServer } from "node:http";
import { createRequire } from "node:module";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseEnv } from "node:util";

// Run the actual authenticated Praxa route locally. Keys stay in this server
// process; no proxy route, user override, or alternate execution path is added.
const ENDPOINT = "/api/composio/desktop";
const MAX_REQUEST_BYTES = 128 * 1024;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const REQUEST_DEADLINE_MS = 120_000;

const options = {
  "--praxa-root": path.join(os.homedir(), "development", "chat-template-main"),
  "--env-file": process.env.PRAXA_ENV_FILE,
  "--source-archive": process.env.PRAXA_CONNECTORS_SOURCE_ARCHIVE,
  "--port": process.env.PRAXA_CONNECTORS_PORT || "8791",
};
for (let index = 2; index < process.argv.length; index += 2) {
  const flag = process.argv[index];
  if (flag === "--help") {
    console.log("Usage: node scripts/start-praxa-connectors.mjs [--praxa-root /path/to/chat-template-main] [--env-file /path/to/.env] [--source-archive /path/to/preserved-source] [--port 8791]\nBinds only 127.0.0.1. Stop with Ctrl+C. Supabase Bearer authentication is required.");
    process.exit(0);
  }
  if (!Object.hasOwn(options, flag) || !process.argv[index + 1] || process.argv[index + 1].startsWith("--")) {
    console.error("Invalid arguments. Use --help for supported options.");
    process.exit(1);
  }
  options[flag] = process.argv[index + 1];
}
const praxaRoot = path.resolve(options["--praxa-root"]);
const envFile = path.resolve(options["--env-file"] || path.join(praxaRoot, ".env"));
const sourceArchive = options["--source-archive"] ? path.resolve(options["--source-archive"]) : undefined;
const port = Number(options["--port"]);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error("Port must be an integer from 1 to 65535.");
  process.exit(1);
}
const origin = `http://127.0.0.1:${port}`;
let temporary;
let server;
let stage = "load the server environment";
const active = new Set();
let stopping = false;

function sendJson(response, status, error) {
  if (response.destroyed || response.writableEnded) return;
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify({ error }));
}

async function boundedBody(stream, limit) {
  const parts = [];
  let length = 0;
  for await (const chunk of stream.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > limit) throw new RangeError("request_size_limit");
    parts.push(chunk);
  }
  return Buffer.concat(parts, length);
}

async function boundedResponse(response) {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const parts = [];
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return Buffer.concat(parts, length);
      length += value.byteLength;
      if (length > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new RangeError("response_size_limit");
      }
      parts.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
}

async function shutdown() {
  if (stopping) return;
  stopping = true;
  for (const controller of active) controller.abort();
  const force = setTimeout(() => server?.closeAllConnections(), 5000);
  force.unref();
  if (server?.listening) await new Promise(resolve => server.close(resolve));
  clearTimeout(force);
  if (temporary) await rm(temporary, { recursive: true, force: true });
  console.log("Praxa connector server stopped.");
  process.exit(0);
}

try {
  // Existing shell values win, just as with the project's normal env loader.
  const fileEnvironment = parseEnv(await readFile(envFile, "utf8"));
  for (const [name, value] of Object.entries(fileEnvironment)) {
    if (process.env[name] === undefined) process.env[name] = value;
  }

  stage = "compile the protected Praxa desktop route";
  const praxaRequire = createRequire(path.join(praxaRoot, "package.json"));
  const esbuild = praxaRequire("esbuild");
  temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-desktop-connectors-"));
  const modulePath = path.join(temporary, "desktop-route.cjs");
  const result = await esbuild.build({
    absWorkingDir: praxaRoot,
    entryPoints: [path.join(praxaRoot, "src/app/api/composio/desktop+api.ts")],
    tsconfig: path.join(praxaRoot, "tsconfig.json"),
    bundle: true,
    packages: "external",
    platform: "node",
    format: "cjs",
    target: "node22",
    write: false,
    logLevel: "silent",
    // A source cleanup can leave the desktop entry in place while moving its
    // dependencies to an archive. Resolve only missing imports from an explicit
    // archive; retain current files and never copy old code into the checkout.
    plugins: sourceArchive == null ? [] : [{
      name: "preserved-connector-source",
      setup(build) {
        build.onResolve({ filter: /^(?:@\/|\.\.?\/)/ }, async (args) => {
          if (args.pluginData?.resolvingPreservedSource) return;
          const resolveOptions = { kind: args.kind, importer: args.importer, resolveDir: args.resolveDir,
            pluginData: { resolvingPreservedSource: true } };
          const current = await build.resolve(args.path, resolveOptions);
          if (current.errors.length === 0 && !current.external) return current;
          const fromArchive = args.resolveDir.startsWith(sourceArchive + path.sep);
          const sourceRoot = fromArchive ? sourceArchive : praxaRoot;
          const relative = args.path.startsWith("@/") ? path.join("src", args.path.slice(2))
            : path.relative(sourceRoot, path.resolve(args.resolveDir, args.path));
          if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) return current;
          const fallbackRoot = args.path.startsWith("@/") ? sourceArchive : fromArchive ? praxaRoot : sourceArchive;
          const preserved = await build.resolve(path.join(fallbackRoot, relative), resolveOptions);
          return preserved.errors.length === 0 ? preserved : current;
        });
      },
    }],
    // External dependencies resolve from Praxa, including when it uses a
    // symlinked package store. The temporary bundle contains no env values.
    banner: { js: `require = require("node:module").createRequire(${JSON.stringify(path.join(praxaRoot, "package.json"))});` },
  });
  esbuild.stop();
  await writeFile(modulePath, result.outputFiles[0].contents, { mode: 0o600 });
  stage = "load the protected Praxa desktop route";
  const route = praxaRequire(modulePath);
  if (typeof route.GET !== "function" || typeof route.POST !== "function") throw new Error("missing_route_handlers");

  server = createServer({ maxHeaderSize: 16 * 1024, requestTimeout: REQUEST_DEADLINE_MS }, async (incoming, outgoing) => {
    const controller = new AbortController();
    active.add(controller);
    const timer = setTimeout(() => {
      controller.abort();
      sendJson(outgoing, 504, "Request timed out; its outcome may be unknown. Do not retry an action automatically.");
    }, REQUEST_DEADLINE_MS);
    const disconnected = () => { if (!outgoing.writableEnded) controller.abort(); };
    incoming.once("aborted", disconnected);
    outgoing.once("close", disconnected);
    try {
      if (stopping) { sendJson(outgoing, 503, "Server is stopping."); return; }
      if (incoming.headers.host !== new URL(origin).host || (incoming.headers.origin && incoming.headers.origin !== origin)) {
        sendJson(outgoing, 403, "Loopback requests only."); return;
      }
      const url = new URL(incoming.url || "/", origin);
      if (url.origin === origin && url.pathname === `${ENDPOINT}/health` && incoming.method === "GET") {
        outgoing.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        outgoing.end(JSON.stringify({ service: "praxa-desktop-connectors", ready: true }));
        return;
      }
      if (url.origin !== origin || url.pathname !== ENDPOINT) { sendJson(outgoing, 404, "Not found."); return; }
      if (incoming.method !== "GET" && incoming.method !== "POST") { sendJson(outgoing, 405, "GET or POST required."); return; }
      // This only rejects absent credentials early. Actual token verification,
      // user/account ownership, and action policy remain in the Praxa route.
      if (!/^Bearer\s+\S+$/i.test(incoming.headers.authorization || "")) { sendJson(outgoing, 401, "Unauthorized."); return; }
      const headers = new Headers();
      headers.set("authorization", incoming.headers.authorization);
      if (incoming.headers["content-type"]) headers.set("content-type", incoming.headers["content-type"]);
      const body = incoming.method === "POST" ? await boundedBody(incoming, MAX_REQUEST_BYTES) : undefined;
      controller.signal.throwIfAborted();
      const request = new Request(url, { method: incoming.method, headers, body, signal: controller.signal });
      const response = await route[incoming.method](request);
      if (!(response instanceof Response)) throw new Error("invalid_route_response");
      const output = await boundedResponse(response);
      // Keep local execution diagnostics to action/status metadata, never arguments
      // or provider data. A successful HTTP response alone is not tool success.
      if (response.ok && body) {
        try {
          const input = JSON.parse(body.toString("utf8"));
          const result = JSON.parse(output.toString("utf8")).result;
          const slug = input.args?.toolSlug;
          if (input.action === "call" && input.toolName === "COMPOSIO_SEARCH_TOOLS") {
            const slugs = (Array.isArray(result?.tools) ? result.tools : []).map(tool => tool.toolSlug)
              .filter(value => typeof value === "string" && /^[A-Z][A-Z0-9_]{1,150}$/.test(value));
            console.log(`Praxa connector discovery returned: ${slugs.join(", ") || "no actions"}.`);
          }
          if (input.action === "call" && input.toolName === "COMPOSIO_EXECUTE_TOOL" &&
              typeof slug === "string" && /^[A-Z][A-Z0-9_]{1,150}$/.test(slug)) {
            const status = result?.successful === true ? "succeeded" : result?.successful === false ? "failed" : "unconfirmed";
            console.log(`Praxa connector action ${slug}: ${status}.`);
          }
        } catch {}
      }
      if (!response.ok) {
        let code = "request_failed";
        try { const value = JSON.parse(output.toString("utf8")).code; if (typeof value === "string" && /^[a-z_]{1,64}$/.test(value)) code = value; } catch {}
        console.error(`Praxa connector request failed: HTTP ${response.status} (${code}).`);
      }
      if (controller.signal.aborted || outgoing.destroyed || outgoing.writableEnded) return;
      const responseHeaders = { "content-type": response.headers.get("content-type") || "application/json", "cache-control": "no-store" };
      const retryAfter = response.headers.get("retry-after");
      if (retryAfter && /^\d{1,4}$/.test(retryAfter)) responseHeaders["retry-after"] = retryAfter;
      outgoing.writeHead(response.status, responseHeaders);
      outgoing.end(output);
    } catch (error) {
      if (error instanceof RangeError && error.message === "request_size_limit") sendJson(outgoing, 413, "Request is too large.");
      else if (error instanceof RangeError && error.message === "response_size_limit") sendJson(outgoing, 502, "Response is too large; an action may already have completed. Do not retry automatically.");
      else if (!controller.signal.aborted) sendJson(outgoing, 500, "Connector request failed; an action may already have completed. Do not retry automatically.");
      // Never send or log raw exception messages, tokens, provider output, or env.
    } finally {
      clearTimeout(timer);
      active.delete(controller);
      incoming.off("aborted", disconnected);
      outgoing.off("close", disconnected);
      if (!incoming.complete) incoming.resume();
    }
  });
  server.keepAliveTimeout = 5000;
  server.on("clientError", (_error, socket) => socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"));
  stage = "listen on the loopback port (it may already be in use)";
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); });
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  console.log(`Praxa connector server listening at ${origin}${ENDPOINT}`);
  console.log(`Use PRAXA_API_ORIGIN=${origin} for the desktop app. Stop with Ctrl+C.`);
} catch (error) {
  if (temporary) await rm(temporary, { recursive: true, force: true });
  const code = typeof error?.code === "string" && /^[A-Z][A-Z0-9_]{0,63}$/.test(error.code) ? ` (${error.code})` : "";
  console.error(`Could not ${stage}${code}. No server was started. Check the selected Praxa checkout, installed dependencies, and server env file.`);
  const missingModule = error?.code === "MODULE_NOT_FOUND" && /^Cannot find module '([^'\r\n]+)'/.exec(error.message)?.[1];
  if (missingModule && /^[\w@./:+ -]{1,300}$/.test(missingModule)) console.error(`Missing dependency: ${missingModule}`);
  process.exit(1);
}
