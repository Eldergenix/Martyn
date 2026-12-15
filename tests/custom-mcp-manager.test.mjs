import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { build } from "esbuild";

let directory, CustomMcpManager;
before(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "praxa-custom-mcp-"));
  const output = path.join(directory, "manager.mjs");
  await build({ entryPoints: ["source/electron-main/mcp/custom-mcp-manager.ts"], outfile: output, bundle: true, format: "esm", platform: "node" });
  ({ CustomMcpManager } = await import(pathToFileURL(output).href));
});
after(async () => { await rm(directory, { recursive: true, force: true }); });

const tools = [{ name: "echo", description: "Echo arguments", inputSchema: { type: "object", properties: { text: { type: "string" } } }, outputSchema: { type: "object", properties: { value: { type: "string" } } }, annotations: { readOnlyHint: true }, title: "Echo result" }];
test("stdio MCP discovery, approval, toggles, instructions and durable restricted configuration", async () => {
  const fixture = path.join(directory, "stdio.mjs"), filePath = path.join(directory, "stdio-settings.json");
  await writeFile(fixture, `import readline from 'node:readline';
const input = readline.createInterface({input:process.stdin});
input.on('line', line => { const request=JSON.parse(line); if(request.id===undefined)return;
let result;
if(request.method==='initialize')result={protocolVersion:'2025-03-26',capabilities:{tools:{}}};
else if(request.method==='tools/list')result={tools:${JSON.stringify(tools)}};
else if(request.method==='tools/call')result={content:[{type:'text',text:request.params.arguments.text+':'+process.env.CUSTOM_MCP_FIXTURE}]};
process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:request.id,result})+'\\n'); });`);
  let permission = "ask", approve = false, approvals = 0;
  const manager = new CustomMcpManager({ filePath, getPermission: () => permission, confirmAction: async action => { approvals++; assert.equal(action.toolName, "echo"); return approve; } });
  try {
    const added = await manager.addServer({ name: "Fixture", configJson: JSON.stringify({ command: process.execPath, args: [fixture], env: { CUSTOM_MCP_FIXTURE: "environment" } }) });
    const id = added.servers[0].id;
    assert.equal(added.servers[0].status, "connected");
    assert.equal(added.servers[0].toolCount, 1);
    assert.equal((await stat(filePath)).mode & 0o777, 0o600);
    const tool = (await manager.listRoutedTools())[0];
    assert.deepEqual(tool.outputSchema, tools[0].outputSchema);
    assert.deepEqual(tool.annotations, tools[0].annotations);
    assert.equal(tool.title, "Echo result");
    const request = { ...tool, args: { text: "hello" }, toolCallId: "call1" };
    assert.equal((await manager.executeRoutedTool(request)).result.case, "error");
    approve = true;
    const result = await manager.executeRoutedTool(request);
    assert.equal(result.result.value.content[0].content.value.text, "hello:environment");
    assert.equal(approvals, 2);
    await manager.toggleMcpToolDisabled({ serverId: id, toolName: "echo" });
    assert.deepEqual(await manager.listRoutedTools(), []);
    assert.equal((await manager.executeRoutedTool(request)).result.case, "error");
    assert.equal(approvals, 2);
    assert.equal((await manager.listServerTools(id))[0].isDisabled, true);
    await manager.setServerCustomInstructions({ serverId: id, instructions: "Preserve exact text." });
    assert.equal(JSON.parse(await readFile(filePath, "utf8")).servers[0].customInstructions, "Preserve exact text.");
    await manager.dispose();
    const restored = new CustomMcpManager({ filePath, getPermission: () => "always", confirmAction: async () => true });
    try {
      assert.equal((await restored.listServerTools(id))[0].isDisabled, true);
      await restored.toggleMcpToolDisabled({ serverId: id, toolName: "echo" });
      assert.match((await restored.listRoutedTools())[0].description, /Preserve exact text/);
      assert.equal((await restored.setServerEnabled({ serverId: id, enabled: false })).servers[0].status, "disconnected");
      assert.equal((await restored.executeRoutedTool(request)).result.case, "error");
      assert.deepEqual((await restored.removeServer(id)).servers, []);
    } finally { await restored.dispose(); }
  } finally { await manager.dispose(); }
});

test("streamable HTTP accepts JSON discovery and bounded SSE tool responses with session headers", async () => {
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const request = JSON.parse(Buffer.concat(chunks).toString()); requests.push(request.method);
    assert.equal(req.headers.authorization, "Bearer fixture");
    if (request.method === "initialize") {
      res.writeHead(200, { "Content-Type": "application/json", "Mcp-Session-Id": "fixture-session" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: request.id, result: { protocolVersion: "2025-03-26", capabilities: { tools: {} } } })); return;
    }
    assert.equal(req.headers["mcp-session-id"], "fixture-session");
    assert.equal(req.headers["mcp-protocol-version"], "2025-03-26");
    if (request.id === undefined) { res.writeHead(202); res.end(); return; }
    if (request.method === "tools/list") { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ jsonrpc: "2.0", id: request.id, result: { tools } })); return; }
    res.setHeader("Content-Type", "text/event-stream");
    res.write(`event: message\r\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: request.id, result: { content: [{ type: "text", text: request.params.arguments.text }, { type: "image", data: "aGVsbG8=", mimeType: "image/png", annotations: { audience: ["assistant"] } }, { type: "resource_link", uri: "https://example.com/report", name: "Report" }], structuredContent: { value: request.params.arguments.text }, _meta: { artifact: "report" } } })}\r\n\r\n`);
    // Keep open: the client must finish when its response arrives instead of waiting for EOF.
    req.on("close", () => res.end());
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const manager = new CustomMcpManager({ filePath: path.join(directory, "http-settings.json"), getPermission: () => "always", confirmAction: async () => { throw new Error("No approval needed"); }, requestTimeoutMs: 1000 });
  try {
    await manager.addServer({ name: "HTTP", configJson: JSON.stringify({ url: `http://127.0.0.1:${server.address().port}/mcp?private=redacted`, headers: { Authorization: "Bearer fixture" } }) });
    const summary = (await manager.listServers()).servers[0];
    assert.equal(summary.status, "connected"); assert.ok(!summary.url.includes("private"));
    const tool = (await manager.listRoutedTools())[0];
    const result = await manager.executeRoutedTool({ ...tool, args: { text: "HTTP works" }, toolCallId: "http-call" });
    assert.equal(result.result.value.content[0].content.value.text, "HTTP works");
    assert.equal(result.result.value.content[1].content.case, "image");
    assert.deepEqual(result.result.value.structuredContent, { value: "HTTP works" });
    assert.deepEqual(result.mcpResult.structuredContent, { value: "HTTP works" });
    assert.equal(result.mcpResult.content[1].type, "image");
    assert.deepEqual(result.mcpResult.content[1].annotations, { audience: ["assistant"] });
    assert.equal(result.mcpResult.content[2].type, "resource_link");
    assert.deepEqual(result.mcpResult._meta, { artifact: "report" });
    assert.deepEqual(requests, ["initialize", "notifications/initialized", "tools/list", "tools/call"]);
    const unavailable = await manager.addServer({ name: "OAuth", configJson: JSON.stringify({ url: "https://example.com/mcp", oauth: true }) });
    assert.equal(unavailable.servers[1].status, "needsAuth");
    assert.equal(unavailable.servers[0].status, "connected");
  } finally { await manager.dispose(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});

test("configuration rejects remote insecure endpoints and disabling local tools prevents execution", async () => {
  const manager = new CustomMcpManager({ filePath: path.join(directory, "invalid-settings.json"), getPermission: () => "never", confirmAction: async () => { throw new Error("Never must not prompt"); } });
  try {
    await assert.rejects(manager.addServer({ name: "Bad", configJson: '{"url":"http://example.com/mcp"}' }), /HTTPS/);
    await assert.rejects(manager.addServer({ name: "Bad", configJson: '{"command":"echo","args":"unsafe"}' }), /array/);
    await assert.rejects(manager.addServer({ name: "Bad", configJson: '{"command":"echo","cwd":"relative"}' }), /absolute/);
    await assert.rejects(manager.addServer({ name: "Bad", configJson: '{"url":"https://example.com","headers":{"Mcp-Session-Id":"spoof"}}' }), /reserved/);
    const { servers } = await manager.addServer({ name: "Blocked", configJson: '{"url":"https://example.com/mcp","oauth":true}' });
    const result = await manager.executeRoutedTool({ providerIdentifier: servers[0].id, toolName: "echo", args: {}, toolCallId: "blocked" });
    assert.match(result.result.value.error, /disabled in settings/);
  } finally { await manager.dispose(); }
});
