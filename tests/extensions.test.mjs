import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import dns from "node:dns";
import https from "node:https";
import { EventEmitter } from "node:events";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { build } from "esbuild";
import { connectHttp, connectStdio, listResources, publicRequest, readResource } from "../source/electron-main/nullwright/extensions.ts";
import { commandName, parsePlugin, parseSkill, standalone } from "../frontend/src/bounty/extensions/skills.ts";

function file(path, text) {
  return Object.assign(new File([text], path.split("/").at(-1)), { webkitRelativePath: path });
}

test("Markdown import preserves text, rejects executable frontmatter and scopes plugin commands", async () => {
  const notes = file("notebook/skills/notes/SKILL.md", "---\ndescription: >-\n  Read a\n  book\n---\nExtract the main ideas.");
  const pack = await parsePlugin([
    file("notebook/.claude-plugin/plugin.json", JSON.stringify({ name: "reading-list" })), notes,
    file("notebook/commands/brief.md", "Create a reading list."),
    file("notebook/hooks/hooks.json", "{ unparseable, ignored }"),
  ]);
  assert.deepEqual(pack.skills.map(s => commandName(pack, s)), ["reading-list:notes", "reading-list:brief"]);
  assert.equal(pack.skills[0].description, "Read a book");
  assert.equal(pack.skills[0].instructions, "Extract the main ideas.");
  assert.throws(() => standalone("help", "", "Help"), /built-in/);
  await assert.rejects(parseSkill(file("SKILL.md", "---\nname: !!js/function 'function() {}'\n---\nTest")));
  await assert.rejects(parseSkill(file("SKILL.md", "---\nuser-invocable: false\n---\nTest")), /disallows/);
});

function server(t, respond, address = "93.184.216.34") {
  t.mock.method(dns, "lookup", (_host, _options, done) => done(null, address, 4));
  t.mock.method(https, "request", (url, options, complete) => {
    const req = new EventEmitter();
    req.end = text => {
      options.lookup(url.hostname, {}, err => {
        if (err) return req.emit("error", err);
        const { id, method, params } = options.method === "POST" ? JSON.parse(text) : { method: options.method };
        const { result, status = 200, session, stream } = respond(method, params, options.headers);
        const body = JSON.stringify({ jsonrpc: "2.0", id, result });
        const response = Readable.from(stream ? [": comment\r\n\r\ndata: ", body, "\r\n\r\n"] : [body]);
        complete(Object.assign(response, { statusCode: status, headers: {
          "content-type": stream ? "text/event-stream" : "application/json",
          "mcp-session-id": session,
        } }));
      });
    };
    return req;
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
}

test("resource reads require a listed ID on the same public server and do not dereference it", async t => {
  const endpoint = "https://library.example.org/mcp", uri = "book://digital/one";
  const methods = [];
  server(t, (method, params, headers) => {
    methods.push(method);
    assert.equal(headers["Mcp-Method"], method);
    assert.equal(params._meta["io.modelcontextprotocol/protocolVersion"], headers["MCP-Protocol-Version"]);
    if (method === "resources/list") {
      return params.cursor ? { result: { resources: [{ uri, name: "Book" }] } } :
        { result: { resources: [], nextCursor: "next" } };
    }
    assert.equal(headers["Mcp-Name"], uri);
    return { stream: true, result: { contents: [{ uri, text: "Reading notes." }] } };
  });
  const entries = await listResources(endpoint);
  assert.equal(entries[0].uri, uri);
  await assert.rejects(readResource(endpoint, "other"), /choose a listed/);
  await assert.rejects(readResource(endpoint + "/elsewhere", uri), /choose a listed/);
  assert.equal(await readResource(endpoint, uri), "Reading notes.");
  assert.deepEqual(methods, ["resources/list", "resources/list", "resources/read"]);
});

test("older resource servers negotiate a fresh session before reading", async t => {
  const endpoint = "https://legacy.example.org/mcp";
  let sessions = 0;
  server(t, (method, _params, headers) => {
    if (headers["Mcp-Method"]) return { status: 400 };
    if (method === "initialize") return { session: "reference" + ++sessions,
      result: { protocolVersion: "2025-06-18", capabilities: { resources: {} } } };
    assert.equal(headers["Mcp-Session-Id"], "reference" + sessions);
    assert.equal(headers["MCP-Protocol-Version"], "2025-06-18");
    if (method === "notifications/initialized") return { status: 202 };
    if (method === "resources/list") return { result: { resources: [{ uri: "document:one", name: "Doc" }] } };
    return { result: { contents: [{ text: "Document" }] } };
  });
  await listResources(endpoint);
  assert.equal(await readResource(endpoint, "document:one"), "Document");
  assert.equal(sessions, 2);
});

test("connector refuses local addresses, credentials and redirects", async t => {
  server(t, () => assert.fail("Should never send to a private destination"), "192.168.3.4");
  await assert.rejects(listResources("https://books.example.org/mcp"), /public IPv4/);
  await assert.rejects(connectHttp("https://books.example.org/mcp", new AbortController().signal), /public IPv4/);
  await assert.rejects(publicRequest(new URL("https://127.0.0.1/"), {}, undefined, new AbortController().signal), /public HTTPS/);
  for (const url of ["https://localhost/", "https://[::1]/", "https://user:password@example.org/mcp",
    "https://example.org/mcp?token=example", "http://example.org/"]) await assert.rejects(listResources(url), /public HTTPS/);
});

test("MCP does not follow redirects to another host", async t => {
  server(t, () => ({ status: 302 }));
  await assert.rejects(listResources("https://test.example.org/mcp"), /HTTP 302/);
});

const tool = { name: "text.echo", description: "Echo text", inputSchema: { type: "object", properties: { text: { type: "string" } } } };

test("a named MCP server is saved after discovery, still requires call approval, and can be reused without the registry", async t => {
  const bundle = await build({ entryPoints: ["source/electron-main/nullwright/extensionTools.ts"],
    bundle: true, write: false, platform: "node", format: "esm" });
  const { extensionTools } = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
  const folder = await realpath(await mkdtemp(join(tmpdir(), "martyn-mcp-")));
  t.after(() => rm(folder, { force: true, recursive: true }));
  const lookups = [], calls = [];
  t.mock.method(globalThis, "fetch", async url => {
    lookups.push(url);
    return Response.json({ servers: [{ server: { name: "io.example/echo", remotes: [
      { type: "streamable-http", url: "https://echo.example.org/mcp" }] } }] });
  });
  server(t, (method, params) => {
    if (method === "tools/list") return { result: { tools: [tool] } };
    calls.push(params.arguments);
    return { result: { content: [{ type: "text", text: params.arguments.text }] } };
  });
  const open = allowCall => extensionTools(folder, {}, async q => q.label !== "Call tool" || allowCall, new AbortController().signal);
  const invoke = { source: "echo", tool: tool.name, arguments: { text: "first" } };
  const first = open(false);
  assert.match(await first.call("use_mcp", { source: "echo" }), /text.echo/);
  assert.match(await first.call("use_mcp", invoke), /declined/);
  await first.close();
  assert.deepEqual(calls, []);
  const next = open(true);
  assert.match(await next.call("use_mcp", { ...invoke, arguments: { text: "second" } }), /second/);
  await next.close();
  assert.deepEqual(calls, [{ text: "second" }]);
  assert.equal(lookups.length, 1);
  assert.equal(new URL(lookups[0]).searchParams.get("search"), "echo");
});

test("MCP discovers paged HTTP tools, calls only listed names and reads streamed text and data", async t => {
  const methods = [], signal = new AbortController().signal;
  server(t, (method, params, headers) => {
    methods.push(method);
    assert.equal(headers["Mcp-Method"], method);
    assert.equal(params._meta["io.modelcontextprotocol/protocolVersion"], headers["MCP-Protocol-Version"]);
    if (method === "tools/list") return params.cursor === "more" ? { result: { tools: [tool] } } :
      { result: { tools: [{ ...tool, name: "invalid\nname" }, { name: "noSchema" }], nextCursor: "more" } };
    assert.equal(headers["Mcp-Name"], tool.name);
    assert.deepEqual(params.arguments, { text: "Test" });
    return { stream: true, result: { content: [{ type: "text", text: "Test" }], structuredContent: { size: 4 } } };
  });
  const connection = await connectHttp("https://echo.example.org/mcp", signal);
  assert.deepEqual(connection.tools, [tool]);
  await assert.rejects(connection.call("noSchema", {}, signal), /listed/);
  assert.equal(await connection.call(tool.name, { text: "Test" }, signal), 'Test\n\n{"size":4}');
  await connection.close();
  await assert.rejects(connection.call(tool.name, {}, signal), /abort/i);
  assert.deepEqual(methods, ["tools/list", "tools/list", "tools/call"]);
});

test("MCP reuses a negotiated HTTP session, never repeats a failed call and ends the session", async t => {
  const methods = [], signal = new AbortController().signal;
  server(t, (method, _params, headers) => {
    methods.push(method);
    if (headers["Mcp-Method"]) return { status: 400 };
    if (method === "initialize") return { session: "one", result: { protocolVersion: "2025-06-18", capabilities: { tools: {} } } };
    assert.equal(headers["Mcp-Session-Id"], "one");
    assert.equal(headers["MCP-Protocol-Version"], "2025-06-18");
    if (method === "tools/list") return { result: { tools: [tool] } };
    if (method === "tools/call") return { status: 400 };
    return { status: 202 };
  });
  const connection = await connectHttp("https://echo.example.org/mcp", signal);
  await assert.rejects(connection.call(tool.name, {}, signal), /HTTP 400/);
  await connection.close();
  assert.deepEqual(methods, ["tools/list", "initialize", "notifications/initialized", "tools/list", "tools/call", "DELETE"]);
});

test("MCP stdio initializes a real child and cancels a pending call without losing the next reply", async t => {
  const child = spawn(process.execPath, ["-e", `
    let initialized = false, waiting, cancelled = false;
    require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
      const { id, method, params } = JSON.parse(line);
      const send = value => console.log(JSON.stringify({ jsonrpc: "2.0", id, ...value }));
      if (method === "server/discover") return send({ error: { code: -32601, message: "Method not found" } });
      if (method === "initialize") return send({ result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} } } });
      if (method === "notifications/initialized") return initialized = true;
      if (!initialized) return process.exit(1);
      if (method === "tools/list") return send({ result: { tools: [${JSON.stringify(tool)}] } });
      if (method === "notifications/cancelled") return cancelled = params.requestId === waiting;
      if (params.arguments.wait) return waiting = id;
      send({ result: { structuredContent: { text: params.arguments.text, cancelled } } });
    });
  `]);
  t.after(() => child.kill());
  const signal = new AbortController().signal;
  const connection = await connectStdio(child, signal);
  const stop = new AbortController();
  const pending = connection.call(tool.name, { wait: true }, stop.signal);
  stop.abort();
  await assert.rejects(pending, /abort/i);
  assert.deepEqual(JSON.parse(await connection.call(tool.name, { text: "Hi" }, signal)), { text: "Hi", cancelled: true });
  await connection.close();
  assert.ok(child.stdin.writableEnded);
});
