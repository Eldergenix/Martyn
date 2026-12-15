import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

let directory, metadata, createRoutedMcpBridge;
before(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "praxa-mcp-metadata-"));
  await build({ entryPoints: { metadata: "source/shared/node/mcp/mcp-routed-metadata.ts", bridge: "source/node-agent-coordinator/routed-mcp-bridge.ts" }, outdir: directory, bundle: true, format: "esm", platform: "node", outExtension: { ".js": ".mjs" }, logLevel: "silent" });
  metadata = await import(pathToFileURL(path.join(directory, "metadata.mjs")).href);
  ({ createRoutedMcpBridge } = await import(pathToFileURL(path.join(directory, "bridge.mjs")).href));
});
after(async () => { if (directory) await rm(directory, { recursive: true, force: true }); });

test("MCP result envelopes retain typed blocks, structured outputs and failed-tool details", () => {
  const result = {
    isError: true,
    content: [{ type: "text", text: "Partial output" }, { type: "audio", data: "aGVsbG8=", mimeType: "audio/wav" }, { type: "resource", resource: { uri: "file:///report", text: "report contents" } }],
    structuredContent: { completed: 2, failed: "page3" },
    _meta: { artifact: "artifact-1" },
    artifacts: [{ uri: "https://example.com/report" }],
  };
  const envelope = metadata.routedMcpEnvelope(result);
  assert.equal(envelope.result.case, "error");
  assert.equal(envelope.result.value.content[0].content.value.text, "Partial output");
  assert.deepEqual(envelope.result.value.structuredContent, result.structuredContent);
  assert.deepEqual(metadata.routedMcpResult(envelope), result);
  assert.deepEqual(metadata.routedMcpResult(result), result);
});

test("existing protobuf results retain errors, image bytes and JSON structured content", () => {
  const converted = metadata.routedMcpResult({ result: { case: "success", value: { content: [{ content: { case: "image", value: { data: new Uint8Array([104, 105]), mimeType: "image/png" } } }], structuredContent: { toJson: () => ({ value: 42 }) } } } });
  assert.deepEqual(converted, { content: [{ type: "image", data: "aGk=", mimeType: "image/png" }], structuredContent: { value: 42 }, isError: false });
  assert.deepEqual(metadata.routedMcpResult({ result: { case: "error", value: { error: "Permission denied", content: [{ content: { case: "text", value: { text: "Permission denied" } } }] } } }), { isError: true, content: [{ type: "text", text: "Permission denied" }] });
});

test("routed MCP bridge preserves provider schemas/results and never invents read-only grants", async () => {
  const tools = [{ name: "get_document", toolName: "get_document", providerIdentifier: "custom:account", description: "Read a document", inputSchema: { type: "object" }, outputSchema: { type: "object", properties: { document: { type: "string" } } } }, { name: "list_claim", toolName: "list_claim", providerIdentifier: "custom:account", inputSchema: { type: "object" }, annotations: { readOnlyHint: true, title: "Server claim" } }];
  const content = [{ type: "resource_link", uri: "https://example.com/document", name: "Document" }];
  const calls = [];
  const bridge = await createRoutedMcpBridge({ listTools: async () => tools, callTool: async request => { calls.push(request); return metadata.routedMcpEnvelope({ content, structuredContent: { document: "done" } }); } });
  let id = 0;
  const call = async (method, params) => (await (await fetch(bridge.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) })).json()).result;
  try {
    const listed = await call("tools/list", {});
    assert.deepEqual(listed.tools[0].outputSchema, tools[0].outputSchema);
    assert.equal("annotations" in listed.tools[0], false, "a read-like name is not authoritative policy");
    assert.deepEqual(listed.tools[1].annotations, tools[1].annotations);
    const result = await call("tools/call", { name: "get_document", arguments: { path: "notes" } });
    assert.deepEqual(result.content, content);
    assert.deepEqual(result.structuredContent, { document: "done" });
    assert.equal(calls[0].providerIdentifier, tools[0].providerIdentifier);
    assert.equal(calls[0].toolName, tools[0].toolName);
  } finally { await bridge.close(); }
});
