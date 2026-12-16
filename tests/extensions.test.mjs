import assert from "node:assert/strict";
import dns from "node:dns";
import https from "node:https";
import { EventEmitter } from "node:events";
import { syncBuiltinESMExports } from "node:module";
import { Readable } from "node:stream";
import test from "node:test";
import { listResources, readResource } from "../source/electron-main/nullwright/extensions.ts";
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
        const { id, method, params } = JSON.parse(text);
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
  for (const url of ["https://localhost/", "https://[::1]/", "https://user:password@example.org/mcp",
    "https://example.org/mcp?token=example", "http://example.org/"]) await assert.rejects(listResources(url), /public HTTPS/);
});

test("MCP does not follow redirects to another host", async t => {
  server(t, () => ({ status: 302 }));
  await assert.rejects(listResources("https://test.example.org/mcp"), /HTTP 302/);
});
