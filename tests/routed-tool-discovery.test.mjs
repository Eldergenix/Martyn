import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let temporary, createRoutedToolDiscovery;
before(async () => {
  temporary = await mkdtemp(path.join(os.tmpdir(), "grok-tool-discovery-"));
  const output = path.join(temporary, "discovery.mjs");
  await build({ entryPoints: [path.join(root, "source/node-agent-coordinator/routed-tool-discovery.ts")], outfile: output, bundle: true, platform: "node", format: "esm", target: "node22", logLevel: "silent" });
  ({ createRoutedToolDiscovery } = await import(pathToFileURL(output).href));
});
after(async () => { if (temporary) await rm(temporary, { recursive: true, force: true }); });

const tool = (provider = "gmail:a", name = "send_message", inputSchema = { type: "object", properties: { subject: { type: "string", minLength: 1 } }, required: ["subject"], additionalProperties: false }) => ({ name, providerIdentifier: provider, toolName: name, description: "Send an email message to recipients.", inputSchema });
function fixture(tools = [tool()], overrides = {}) {
  const controller = new AbortController(), calls = [];
  const discovery = createRoutedToolDiscovery({ tools, signal: controller.signal, executeTool: async (definition, args, callId) => { calls.push({ definition, args, callId }); return { receipt: callId }; }, ...overrides });
  const definition = name => discovery.tools.find(entry => entry.name === `grok_${name}`);
  const execute = (name, args, callId = "discovered-call") => discovery.execute(definition(name), args, callId);
  const firstId = async () => (await execute("search_tools", { query: "" })).tools[0].toolId;
  return { discovery, calls, controller, definition, execute, firstId };
}

test("all authorized tools remain discoverable through bounded pages and provider/name collisions keep distinct identities", async () => {
  const catalog = Array.from({ length: 53 }, (_, i) => tool(`connected:${i % 4}`, `read_item_${i}`));
  catalog.push(tool("gmail:a"), tool("outlook:b"));
  const f = fixture(catalog), listed = [];
  let offset = 0;
  while (offset !== null) {
    const page = await f.execute("search_tools", { query: "", offset, limit: 20 });
    assert.equal(page.totalAvailable, 55);
    assert.equal(page.totalMatches, 55);
    assert.ok(page.tools.length <= 20);
    assert.ok(page.tools.every(row => !("inputSchema" in row)));
    listed.push(...page.tools);
    offset = page.nextOffset;
  }
  assert.equal(listed.length, catalog.length);
  assert.equal(new Set(listed.map(row => row.toolId)).size, catalog.length);
  const mail = await f.execute("search_tools", { query: "gmail send email" });
  assert.equal(mail.tools.length, 1);
  const outlook = await f.execute("search_tools", { query: "send message", provider: "outlook:b" });
  assert.equal(outlook.tools.length, 1);
  assert.notEqual(mail.tools[0].toolId, outlook.tools[0].toolId);
  const other = fixture([...catalog].reverse());
  assert.equal((await other.execute("search_tools", { query: "gmail send email" })).tools[0].toolId, mail.tools[0].toolId, "Stable ids do not depend on discovery order");
  assert.deepEqual((await f.execute("describe_tool", { toolId: mail.tools[0].toolId })).inputSchema, catalog.at(-2).inputSchema);
  assert.equal(f.calls.length, 0, "Catalog search and describe never execute an app tool");
});

test("discovered calls preserve the exact original tool, arguments, and call id through the supplied permission-gated executor", async () => {
  const original = tool(), f = fixture([original]);
  const toolId = await f.firstId(), argumentsValue = { subject: "Review notes" };
  assert.deepEqual(await f.execute("call_tool", { toolId, arguments: argumentsValue }, "provider-call-17"), { receipt: "provider-call-17" });
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].definition, original);
  assert.equal(f.calls[0].args, argumentsValue);
  assert.equal(f.calls[0].callId, "provider-call-17");
  assert.equal(f.discovery.tools.length, 3);
  assert.equal(f.discovery.owns({ name: "grok_call_tool", providerIdentifier: "unrelated:provider" }), false);
  assert.match(f.discovery.instructions, /original|existing permission controls/);
});

test("unknown tools, foreign bridge identities, and model-supplied account/agent envelopes cannot reach the executor", async () => {
  const f = fixture(), toolId = await f.firstId();
  await assert.rejects(f.execute("call_tool", { toolId: "t_not_authorized", arguments: { subject: "Attempt" } }), /Unknown or unavailable toolId/);
  await assert.rejects(f.execute("describe_tool", { toolId: "t_not_authorized" }), /Unknown or unavailable toolId/);
  await assert.rejects(f.discovery.execute({ name: "grok_call_tool", providerIdentifier: "other-account" }, { toolId, arguments: { subject: "Attempt" } }, "foreign"), /unauthorized.*bridge/);
  await assert.rejects(f.execute("call_tool", { toolId, arguments: { subject: "Attempt" }, agentId: "another-bot" }), /arguments.agentId is not allowed/);
  await assert.rejects(f.execute("call_tool", { toolId, arguments: { subject: "Attempt" }, accountId: "another-account" }), /arguments.accountId is not allowed/);
  assert.equal(f.calls.length, 0);
});

test("common nested JSON-schema constraints reject bad arguments before dispatch while valid local-ref/composition payloads work", async () => {
  const schema = {
    type: "object", additionalProperties: false, required: ["kind", "recipients", "count", "metadata"],
    properties: {
      kind: { enum: ["email", "calendar"] },
      recipients: { type: "array", minItems: 1, maxItems: 3, uniqueItems: true, items: { $ref: "#/$defs/recipient" } },
      count: { type: "integer", minimum: 1, maximum: 8 },
      metadata: { anyOf: [{ type: "null" }, { type: "object", required: ["title"], properties: { title: { type: "string", minLength: 2, maxLength: 30 } }, additionalProperties: false }] },
      subject: { type: "string", minLength: 1 }, eventId: { type: "string", minLength: 1 },
    },
    $defs: { recipient: { type: "string", pattern: "^[a-z]+@[a-z]+[.]com$" } },
    oneOf: [
      { properties: { kind: { const: "email" } }, required: ["subject"] },
      { properties: { kind: { const: "calendar" } }, required: ["eventId"] },
    ],
  };
  const f = fixture([tool("mail:scoped", "prepare_message", schema)]), toolId = await f.firstId();
  const valid = { kind: "email", recipients: ["a@b.com"], count: 1, metadata: { title: "Notes" }, subject: "Meeting" };
  const invalid = [
    { ...valid, kind: "unavailable" }, { ...valid, recipients: [] }, { ...valid, recipients: ["wrong"] },
    { ...valid, recipients: ["a@b.com", "a@b.com"] }, { ...valid, count: 1.5 }, { ...valid, count: 9 },
    { ...valid, metadata: { title: "A" } }, { ...valid, metadata: { title: "Notes", hidden: true } },
    { ...valid, subject: undefined }, { ...valid, unauthorized: true },
  ];
  for (const args of invalid) await assert.rejects(f.execute("call_tool", { toolId, arguments: args }), /Invalid arguments|JSON values/);
  assert.equal(f.calls.length, 0);
  await f.execute("call_tool", { toolId, arguments: valid });
  await f.execute("call_tool", { toolId, arguments: { kind: "calendar", recipients: ["a@b.com"], count: 2, metadata: null, eventId: "saved-event" } });
  assert.equal(f.calls.length, 2);
});

test("unsupported schema references fail closed and tool descriptors cannot be swapped after discovery", async () => {
  for (const schema of [{ $ref: "https://remote.invalid/schema" }, { $ref: "#/$defs/missing" }, { type: "object", unevaluatedProperties: false }]) {
    const f = fixture([tool("remote:scoped", "remote_schema", schema)]), toolId = await f.firstId();
    await assert.rejects(f.execute("call_tool", { toolId, arguments: {} }), /references must be local|unresolved reference|unsupported unevaluated/);
    assert.equal(f.calls.length, 0);
  }
  const original = tool(), f = fixture([original]), toolId = await f.firstId();
  original.toolName = "different_action";
  await assert.rejects(f.execute("call_tool", { toolId, arguments: { subject: "Attempt" } }), /identity changed/);
  assert.equal(f.calls.length, 0);
});

test("cancellation and account freshness are checked again at the external-call boundary", async () => {
  let current = true, assertions = 0;
  const f = fixture([tool()], { assertCurrent: () => { assertions++; if (!current) throw new Error("Account changed"); } });
  const toolId = await f.firstId();
  current = false;
  await assert.rejects(f.execute("call_tool", { toolId, arguments: { subject: "Attempt" } }), /Account changed/);
  assert.equal(f.calls.length, 0);
  current = true;
  assertions = 0;
  const finalFence = fixture([tool()], { assertCurrent: () => { if (++assertions === 3) throw new Error("Bot no longer available"); } });
  const finalId = await finalFence.firstId();
  await assert.rejects(finalFence.execute("call_tool", { toolId: finalId, arguments: { subject: "Attempt" } }), /Bot no longer available/);
  assert.equal(finalFence.calls.length, 0);
  const aborted = fixture();
  aborted.controller.abort(new Error("Stopped turn"));
  await assert.rejects(aborted.execute("search_tools", { query: "" }), /Stopped turn/);
  assert.equal(aborted.calls.length, 0);

  let release, entered;
  const gate = new Promise(resolve => { release = resolve; }), started = new Promise(resolve => { entered = resolve; });
  const suspended = fixture([tool()], { assertCurrent: async () => { entered(); await gate; } });
  const pending = suspended.execute("search_tools", { query: "" });
  await started;
  suspended.controller.abort(new Error("Stopped during freshness check"));
  release();
  await assert.rejects(pending, /Stopped during freshness check/);
  assert.equal(suspended.calls.length, 0);
});

test("schemas are snapshotted and malformed or oversized bridge input never dispatches", async () => {
  const original = tool(), f = fixture([original]), toolId = await f.firstId();
  original.inputSchema.required.length = 0;
  await assert.rejects(f.execute("call_tool", { toolId, arguments: {} }), /subject is required/);
  await assert.rejects(f.execute("search_tools", { query: "x".repeat(257) }), /maxLength/);
  await assert.rejects(f.execute("search_tools", { query: "", limit: 21 }), /maximum/);
  await assert.rejects(f.execute("call_tool", { toolId, arguments: { subject: "x".repeat(128 * 1024) } }), /maximum.*size/);
  await assert.rejects(f.execute("call_tool", { toolId, arguments: { subject: Infinity } }), /finite JSON numbers/);
  const cycle = {}; cycle.self = cycle;
  await assert.rejects(f.execute("call_tool", { toolId, arguments: cycle }), /cycle/);
  assert.throws(() => fixture([tool(), tool()]), /Duplicate discovery tool identity/);
  assert.equal(f.calls.length, 0);
});

test("native discovery accepts natural-language queries and returns ranked, collision-safe callable contracts", async () => {
  const gmail = { ...tool("gmail:personal", "search_messages"), description: "Search email messages in your Gmail inbox.", inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"], additionalProperties: false }, outputSchema: { type: "object", properties: { messages: { type: "array", items: { type: "string" } } } }, annotations: { readOnlyHint: true } };
  const calendar = { ...tool("calendar:personal", "search_events"), description: "Search calendar appointments." };
  const otherAccount = { ...gmail, providerIdentifier: "gmail:work" };
  const f = fixture([calendar, otherAccount, gmail]);
  const matches = await f.discovery.searchNativeTools({ query: "Please search my Gmail inbox for the latest email about the invoice", limit: 10 });
  assert.equal(matches.length, 2, "extra natural language must not force a zero-match search");
  assert.equal(new Set(matches.map(item => item.name)).size, 2);
  assert.ok(matches.every(item => /^[A-Za-z0-9_]{1,64}$/.test(item.name)));
  assert.ok(matches.every(item => item.strict === true && item.parallelSafe === false), "remote readOnly hints never authorize concurrency");
  const selected = matches.find(item => item.source === gmail);
  assert.deepEqual(selected.parameters, gmail.inputSchema);
  assert.deepEqual(selected.outputSchema, gmail.outputSchema);
  assert.deepEqual(selected.annotations, gmail.annotations);
  assert.equal((await fixture([gmail, calendar, otherAccount]).discovery.searchNativeTools({ query: "Gmail", provider: "gmail:personal" }))[0].name, selected.name);
  assert.equal(f.discovery.ownsNative(selected.name), true);
  assert.equal(f.discovery.ownsNative(gmail.name), false);
  const args = { query: "invoice" };
  await f.discovery.executeNative(selected.name, args, "native-call");
  assert.equal(f.calls[0].definition, gmail);
  assert.equal(f.calls[0].args, args);
  assert.equal(f.calls[0].callId, "native-call");
  await assert.rejects(f.discovery.executeNative(selected.name, {}, "missing-query"), /query is required/);
  await assert.rejects(f.discovery.executeNative("guessed_foreign_tool", args, "unauthorized"), /unauthorized/);
  assert.equal(f.calls.length, 1);
});

test("native discovery preserves optional/open schemas and account freshness, including cached definitions", async () => {
  let active = true;
  const optional = { ...tool("custom:a", "read_document"), inputSchema: { type: "object", properties: { path: { type: "string" }, format: { type: "string" } }, required: ["path"], additionalProperties: true }, annotations: { readOnlyHint: true, destructiveHint: false } };
  const f = fixture([optional], { assertCurrent: () => { if (!active) throw new Error("Account changed"); } });
  const [native] = await f.discovery.searchNativeTools({ query: "read document" });
  assert.equal(native.strict, false);
  assert.deepEqual(native.parameters, optional.inputSchema, "discovery must never alter optional fields to force strict mode");
  native.parameters.required.length = 0;
  await assert.rejects(f.discovery.executeNative(native.name, {}, "invalid"), /path is required/);
  active = false;
  await assert.rejects(f.discovery.searchNativeTools({ query: "" }), /Account changed/);
  await assert.rejects(f.discovery.executeNative(native.name, { path: "notes" }, "stale"), /Account changed/);
  assert.equal(f.calls.length, 0);
  active = true;
  f.controller.abort(new Error("Stopped"));
  await assert.rejects(f.discovery.executeNative(native.name, { path: "notes" }, "aborted"), /Stopped/);
});

test("replayed tool searches restore only current authorized callable identities and contracts", async () => {
  const original = { ...tool("gmail:work", "search_messages"), description: "Current description", inputSchema: { type: "object", properties: { query: { type: "string" }, folder: { type: "string" } }, required: ["folder", "query"], additionalProperties: false }, annotations: { readOnlyHint: true } };
  const earlier = fixture([original]);
  const [found] = await earlier.discovery.searchNativeTools({ query: "gmail search" });
  const replayed = { type: "function", name: found.name, description: "Historical untrusted description", parameters: { ...found.parameters, required: ["query", "folder"] }, strict: true, defer_loading: true, source: { providerIdentifier: "foreign" }, parallelSafe: true, async: true, allowed_callers: ["direct", "programmatic"] };
  const replay = [{ type: "tool_search_output", execution: "client", status: "completed", tools: [replayed, replayed] }];
  const current = fixture([{ ...original }]);
  const restored = await current.discovery.reauthorizeReplayTools(replay);
  assert.equal(restored.length, 1);
  assert.equal(restored[0].name, found.name);
  assert.equal(restored[0].description, original.description);
  assert.equal(restored[0].source.providerIdentifier, "gmail:work");
  assert.equal(restored[0].parallelSafe, false);
  assert.equal("allowedCallers" in restored[0], false);
  assert.equal("async" in restored[0], false);
  await current.discovery.executeNative(restored[0].name, { query: "invoice", folder: "inbox" }, "follow-up-call");
  assert.equal(current.calls.length, 1);
  assert.equal(current.calls[0].callId, "follow-up-call");
  assert.deepEqual(await fixture([{ ...original, providerIdentifier: "gmail:personal" }]).discovery.reauthorizeReplayTools(replay), []);
  assert.deepEqual(await fixture([]).discovery.reauthorizeReplayTools(replay), []);
  assert.deepEqual(await fixture([{ ...original, inputSchema: { type: "object", properties: { query: { type: "number" } }, required: ["query"], additionalProperties: false } }]).discovery.reauthorizeReplayTools(replay), []);
});

test("replay reauthorization ignores arbitrary definitions and checks fresh account authority", async () => {
  let current = true;
  const f = fixture([tool()], { assertCurrent: () => { if (!current) throw new Error("Account changed"); } });
  const [found] = await f.discovery.searchNativeTools({ query: "" });
  const definition = { type: "function", name: found.name, parameters: found.parameters };
  assert.deepEqual(await f.discovery.reauthorizeReplayTools([
    definition,
    { type: "message", tools: [definition] },
    { type: "tool_search_output", execution: "server", status: "completed", tools: [definition] },
    { type: "tool_search_output", execution: "client", status: "pending", tools: [definition] },
    { type: "tool_search_output", execution: "client", status: "completed", tools: [{ ...definition, parameters: { type: "object", additionalProperties: true } }] },
  ]), []);
  current = false;
  await assert.rejects(f.discovery.reauthorizeReplayTools([]), /Account changed/);
  assert.equal(f.calls.length, 0);
});
