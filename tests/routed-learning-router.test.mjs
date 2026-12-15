import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const at = Date.parse("2026-10-05T18:00:00Z");
const scope = createHash("sha256").update("learning-test-account").digest("hex");
const debounce = { name: "learning-router-fixture", wrap: fn => Object.assign(fn, { dispose() {} }) };
const connected = (name = "read_status") => ({ name, toolName: name, providerIdentifier: "connected:reports", description: `Read report status with ${name}.`, inputSchema: { type: "object", properties: { report: { type: "string" } }, required: ["report"], additionalProperties: false } });
const toolReceipt = { result: { case: "success", value: { content: [{ content: { case: "text", value: { text: "Report read successfully." } } }] } } };
let temporary, runtime;
before(async () => {
  temporary = await mkdtemp(path.join(os.tmpdir(), "grok-learning-router-"));
  const outfile = path.join(temporary, "runtime.mjs");
  await build({ stdin: { contents: [
    'export { createCoordinatorInferenceRouter } from "./source/node-agent-coordinator/inference-router.ts";',
    'export { reviewRoutedLearning } from "./source/node-agent-coordinator/routed-learning-review.ts";',
    'export { createRoutedLearningService } from "./source/host/routed-learning-service.ts";',
    'export { MemoryService } from "./source/host/extensions/memory/memory-service.ts";',
    'export { FileWorkflowStore } from "./source/host/workflows/workflow-store.ts";',
    'export { SAND_GATEWAY_COMMANDS } from "./source/host/gateway-protocol.ts";',
  ].join("\n"), resolveDir: root, sourcefile: "learning-router-entry.ts" }, outfile, bundle: true, platform: "node", format: "esm", target: "node22", logLevel: "silent" });
  runtime = await import(pathToFileURL(outfile).href);
});
after(async () => { if (temporary) await rm(temporary, { recursive: true, force: true }); });

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 400; attempt++) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  throw new Error("Learning router did not reach the expected state.");
}
function deferred() { let resolve; const promise = new Promise(value => { resolve = value; }); return { promise, resolve }; }

async function fixture(runProvider, { provider = "openai", tools = [connected()], originals = {} } = {}) {
  const directory = await mkdtemp(path.join(temporary, "state-"));
  const ids = ["bot-a", "bot-b", "group-ab"];
  await mkdir(path.join(directory, "agents"), { recursive: true });
  for (const id of ids) await mkdir(path.join(directory, "agents", id));
  const memory = new runtime.MemoryService({ sandRoot: directory, agentsRootDir: path.join(directory, "agents"), debounce });
  const workflows = id => new runtime.FileWorkflowStore(path.join(directory, "agents", id), path.join(directory, "workflows"));
  const roster = ids.map(id => ({ id, name: id === "bot-a" ? "Learning helper" : id, description: "Help the user with their current task.", ...(id === "group-ab" ? { isGroup: true, memberIds: ["bot-a", "bot-b"] } : {}) }));
  const manager = {
    async listAgents() { return roster; },
    async getAgentWorkflows(id) { return workflows(id).listAll(); },
    async createAgentWorkflow(id, spec) { workflows(id).create(spec); return workflows(id).listAll(); },
    async updateAgentWorkflow(id, workflowId, spec) { workflows(id).update(workflowId, spec); return workflows(id).listAll(); },
    async deleteAgentWorkflow(id, workflowId) { workflows(id).remove(workflowId); return workflows(id).listAll(); },
  };
  const service = runtime.createRoutedLearningService({ memory, manager, now: () => at });
  const api = {
    getRoutedLearningState: args => service.getState(args),
    mutateRoutedLearning: args => service.mutate(args),
    prepareRoutedLearning: args => service.prepare(args),
    applyRoutedLearning: args => service.apply(args),
    recordRoutedWorkflowUse: args => service.recordWorkflowUse(args),
  };
  const calls = [], events = [];
  let settings = { version: 1, inferenceProvider: provider, mcpCustomInstructionsAccountScope: scope };
  const settingsPath = path.join(directory, "settings.json");
  await writeFile(settingsPath, JSON.stringify(settings));
  const dispatchRemote = async (method, args) => {
    calls.push({ method, args: structuredClone(args) });
    if (method in api) return runtime.SAND_GATEWAY_COMMANDS[method](api, JSON.stringify(args));
    if (method === "listAgents") return roster;
    if (["getAgentTranscriptTail", "getAgentTranscriptWindow"].includes(method)) return { entries: (originals[args.id] ?? []).slice(-200) };
    if (method === "getAgentTranscript") return originals[args.id] ?? [];
    if (method === "listRoutedMcpTools") return tools;
    if (method === "executeRoutedMcpTool") return toolReceipt;
    if (method === "getAgentAutomations") return [];
    if (["releaseLocalDesktopComputerSession", "cancelLocalDesktopComputerCall"].includes(method)) return;
    throw new Error(`Unexpected learning fixture method ${method}`);
  };
  const router = runtime.createCoordinatorInferenceRouter({ dataDir: directory, now: () => at, dispatchRemote, runProvider, postEvent: (family, payload) => events.push({ family, payload: structuredClone(payload) }) });
  return {
    directory, calls, events, service, router,
    async changeSettings(patch) { settings = { ...settings, ...patch }; await writeFile(settingsPath, JSON.stringify(settings)); },
    async send(prompt = "Help with this task.", agentId = "bot-a") {
      await router.dispatch("sendPrompt", { agentId, prompt, clientNonce: `fixture-${Date.now()}-${Math.random()}` });
      await waitFor(() => !router.isAgentBusy(agentId));
    },
    async stored(id = "bot-a") { return JSON.parse(await readFile(path.join(directory, "inference-router-transcript.json"), "utf8")).agents[id] ?? []; },
    async dispose() { router.dispose(); await rm(directory, { recursive: true, force: true }); },
  };
}

async function providerTools(options) {
  if (!options.mcpServerUrl) return { tools: options.tools, async call(name, args, callId = name) {
    const direct = options.tools.find(tool => tool.name === name);
    if (direct != null) return options.executeTool(direct, args, callId);
    assert.equal(typeof options.toolSearch, "function", `No callable definition or discovery for ${name}`);
    const matches = await options.toolSearch({ arguments: { query: name } });
    const discovered = matches.find(tool => tool.source.name === name || tool.name === name);
    assert.ok(discovered, `Authorized discovery did not return ${name}`);
    assert.equal(discovered.source.nativeDiscoveredName, discovered.name);
    return options.executeTool(discovered.source, args, callId);
  } };
  let sequence = 0;
  const rpc = async (method, params) => (await (await fetch(options.mcpServerUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++sequence, method, params }) })).json()).result;
  const listed = await rpc("tools/list", {});
  return { tools: listed.tools, async call(name, args) {
    const result = await rpc("tools/call", { name, arguments: args });
    if (result.isError) throw new Error(result.content[0].text);
    return JSON.parse(result.content[0].text);
  } };
}

test("all routed providers load native memory and invoke real learning RPCs, including the Claude MCP bridge", async () => {
  for (const provider of ["openai", "codex", "claude-code", "openrouter"]) {
    let calls = 0;
    const f = await fixture(async (selected, messages, options) => {
      calls++;
      assert.equal(selected, provider);
      assert.doesNotMatch(options.instructions, /Use concise answers/);
      assert.match(messages[0].content, /Use concise answers/);
      assert.equal(messages.at(-1).content, "Remember that report workflows should be reusable.");
      const tools = await providerTools(options);
      assert.ok(tools.tools.some(tool => tool.name === "grok_search_conversation"));
      const before = await tools.call("grok_list_memories", {}), saved = before.memories.find(item => item.content === "Use concise answers.");
      assert.equal(saved.origin, "explicit");
      await assert.rejects(tools.call("grok_remember", { content: "Foreign fact.", kind: "profile", agentId: "bot-b" }), /unsupported field/);
      await tools.call("grok_correct_memory", { memoryId: saved.id, expectedContent: saved.content, content: "Use concise answers with sources." });
      await tools.call("grok_remember", { content: "Report workflows should be reusable.", kind: "profile" });
      await tools.call("grok_save_skill", { name: "Report recipe", body: "Read the approved report. Summarize the findings." });
      const skills = await tools.call("grok_list_skills", {}), skill = skills.workflows.find(item => item.name === "Report recipe");
      assert.equal((await tools.call("grok_read_skill", { workflowId: skill.id })).workflow.body, "Read the approved report. Summarize the findings.");
      return "The memory and report workflow are saved.";
    }, { provider });
    try {
      await f.service.mutate({ id: "bot-a", operation: { action: "remember", content: "Use concise answers.", kind: "profile" } });
      await f.service.mutate({ id: "bot-a", operation: { action: "set_learning", automaticLearning: false } });
      await f.send("Remember that report workflows should be reusable.");
      assert.equal(calls, 1);
      assert.equal((await f.stored()).at(-1).content, "The memory and report workflow are saved.");
      const state = await f.service.getState({ id: "bot-a" });
      assert.equal(state.workflows.find(item => item.name === "Report recipe").useCount, 1);
      assert.ok(state.memories.some(item => item.content === "Use concise answers with sources."));
      assert.ok(f.calls.filter(item => item.method === "mutateRoutedLearning").every(item => item.args.id === "bot-a"));
    } finally { await f.dispose(); }
  }
});

test("compaction persists a checkpoint while recall still retrieves originals beyond the 200-entry tail", async () => {
  const originals = { "bot-a": Array.from({ length: 225 }, (_, index) => ({ kind: "message", id: `native-${index}`, role: index % 2 ? "assistant" : "user", content: index === 0 ? "The original delivery decision was cobalt Tuesday." : `Original note ${index}: ${"Context details. ".repeat(35)}`, timestampMs: at - 300_000 + index * 1_000 })), "bot-b": [{ kind: "message", id: "foreign-secret", role: "user", content: "Private other-bot cobalt detail.", timestampMs: at - 50_000 }] };
  let summaries = 0;
  const f = await fixture(async (_provider, messages, options) => {
    if (!options.onTextDelta) {
      summaries++;
      assert.equal(options.tools, undefined);
      assert.equal(options.executeTool, undefined);
      return JSON.stringify({ goals: [], constraints: [], decisions: [{ id: "native-0", quote: originals["bot-a"][0].content }], reportedOutcomes: [], unresolved: [] });
    }
    assert.equal(messages.at(-1).content, "What was our original delivery decision?");
    assert.ok(messages.length < 200);
    const tools = await providerTools(options);
    const found = await tools.call("grok_search_conversation", { query: "cobalt Tuesday" });
    assert.ok(found.messages.some(item => item.id === "native-0" && item.source.conversationId === "bot-a"));
    assert.ok(found.messages.every(item => item.id !== "foreign-secret"));
    const original = await tools.call("grok_read_conversation", { messageIds: ["native-0"] });
    assert.equal(original.messages[0].content, originals["bot-a"][0].content);
    await assert.rejects(tools.call("grok_search_conversation", { query: "cobalt", agentId: "bot-b" }), /not allowed|unsupported/);
    return "The original delivery decision was cobalt Tuesday (native-0).";
  }, { originals });
  try {
    await f.send("What was our original delivery decision?");
    assert.equal(summaries, 1);
    assert.ok(f.calls.some(item => item.method === "getAgentTranscript" && item.args.id === "bot-a"));
    assert.ok(f.calls.filter(item => item.method === "getAgentTranscript").every(item => item.args.id === "bot-a"));
    const checkpoint = JSON.parse(await readFile(path.join(f.directory, `routed-context-${createHash("sha256").update(scope).digest("hex")}.json`), "utf8"));
    assert.equal(checkpoint.agents["bot-a"].agentId, "bot-a");
    assert.match(checkpoint.agents["bot-a"].summary, /cobalt Tuesday/);
  } finally { await f.dispose(); }
});

test("learning starts after the visible reply, retains the user's evidence after long tool tasks, and commits only verified native changes", async () => {
  let reviews = 0;
  const f = await fixture(async (_provider, _messages, options) => {
    if (options.onTextDelta) {
      const tools = await providerTools(options);
      for (let index = 0; index < 13; index++) await tools.call("read_status", { report: `approved-${index}` }, `read-${index}`);
      return "The approved reports are summarized.";
    }
    reviews++;
    assert.equal(options.tools, undefined);
    assert.equal(options.executeTool, undefined);
    assert.equal(options.computer, undefined);
    assert.ok(f.events.some(item => item.family === "transcript" && item.payload.entry.streaming === false && item.payload.entry.message?.content === "The approved reports are summarized."));
    const input = JSON.parse(_messages[0].content);
    const user = input.evidence.find(item => item.role === "user");
    assert.ok(user, "A long tool task must not evict the original user evidence");
    assert.equal(input.evidence.filter(item => item.role === "tool").length, 6);
    if (reviews === 1) return JSON.stringify({ memories: [{ action: "create", content: "The user prefers concise reports.", kind: "profile", sourceEvidenceIds: [user.id] }], workflows: [{ action: "create", name: "Report check", description: "Read approved report statuses.", body: "Read statuses for the approved reports and summarize the results.", sourceEvidenceIds: [user.id, input.evidence.find(item => item.role === "tool").id] }] });
    return '{"approved":true}';
  });
  try {
    await f.send("From now on I prefer concise reports. Read my approved reports.");
    await waitFor(() => f.events.some(item => item.family === "learning"));
    assert.equal(reviews, 2);
    const state = await f.service.getState({ id: "bot-a" });
    assert.equal(state.memories.find(item => item.content === "The user prefers concise reports.").origin, "synthesis");
    assert.equal(state.workflows.find(item => item.name === "Report check").creatorAgentId, "bot-a");
    assert.equal((await f.stored())[0].toolEvidence.length, 13);
  } finally { await f.dispose(); }
});

test("account changes fence manual memory writes and an in-flight background review before commit", async () => {
  const f = await fixture(async (_provider, _messages, options) => {
    const tools = await providerTools(options);
    await f.changeSettings({ mcpCustomInstructionsAccountScope: "different-account" });
    await assert.rejects(tools.call("grok_remember", { content: "Stale account fact.", kind: "profile" }), /changed account\/provider/);
    return "A stale reply.";
  });
  try {
    await f.send();
    assert.equal(f.calls.some(item => item.method === "mutateRoutedLearning"), false);
    assert.equal((await f.stored()).some(item => item.content === "A stale reply."), false);
  } finally { await f.dispose(); }
  const gate = deferred();
  let started = false;
  const background = await fixture(async (_provider, messages, options) => {
    if (options.onTextDelta) return "I will keep reports concise.";
    started = true;
    await gate.promise;
    return JSON.stringify({ memories: [{ action: "create", content: "Concise reports are preferred.", kind: "profile", sourceEvidenceIds: [JSON.parse(messages[0].content).evidence[0].id] }], workflows: [] });
  });
  try {
    await background.send("From now on I prefer concise reports.");
    await waitFor(() => started);
    await background.changeSettings({ mcpCustomInstructionsAccountScope: "different-account" });
    gate.resolve();
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal(background.calls.some(item => item.method === "applyRoutedLearning"), false);
    assert.equal((await background.service.getState({ id: "bot-a" })).memories.length, 0);
  } finally { gate.resolve(); await background.dispose(); }
});

test("group memory stays room-scoped and progressive discovery preserves the speaking member's connected-tool identity", async () => {
  const catalog = Array.from({ length: 14 }, (_, index) => connected(`read_report_${index}`));
  let speakers = 0;
  const f = await fixture(async (_provider, messages, options) => {
    speakers++;
    assert.doesNotMatch(options.instructions, /Private DM preference|Shared group delivery preference/);
    assert.doesNotMatch(JSON.stringify(messages), /Private DM preference/);
    assert.match(messages[0].content, /Shared group delivery preference/);
    const tools = await providerTools(options);
    assert.ok(!tools.tools.some(tool => tool.name === "read_report_13"));
    const page = await tools.call("grok_search_tools", { query: "read_report_13" });
    const target = page.tools.find(item => item.name === "read_report_13");
    const described = await tools.call("grok_describe_tool", { toolId: target.toolId });
    assert.deepEqual(described.inputSchema, catalog[13].inputSchema);
    await tools.call("grok_call_tool", { toolId: target.toolId, arguments: { report: "approved" } }, `group-${speakers}`);
    const result = await tools.call("grok_list_memories", {});
    assert.ok(result.memories.every(item => item.agentId === "group-ab"));
    const recall = await tools.call("grok_search_conversation", { query: "private" });
    assert.equal(recall.messages.length, 0);
    return "(pass)";
  }, { provider: "openrouter", tools: catalog });
  try {
    await f.service.mutate({ id: "bot-a", operation: { action: "remember", content: "Private DM preference." } });
    await f.service.mutate({ id: "group-ab", operation: { action: "remember", content: "Shared group delivery preference." } });
    await f.send("Check approved report status.", "group-ab");
    assert.equal(speakers, 2);
    assert.deepEqual(new Set(f.calls.filter(item => item.method === "executeRoutedMcpTool").map(item => item.args.agentId)), new Set(["bot-a", "bot-b"]));
    assert.ok(f.calls.filter(item => ["getRoutedLearningState", "getAgentTranscript"].includes(item.method)).every(item => item.args.id === "group-ab"));
  } finally { await f.dispose(); }
});

test("OpenAI follow-ups reauthorize discovered tools from replay and revoke them when the current catalog changes", async () => {
  const catalog = [connected()];
  let turn = 0, searches = 0, discovered;
  const f = await fixture(async (_provider, messages, options) => {
    turn++;
    assert.equal(_provider, "openai");
    if (turn === 1) {
      assert.ok(!options.tools.some(tool => tool.name === "read_status"), "connected tools are discovered on demand");
      const matches = await options.toolSearch({ arguments: { query: "read_status" } });
      searches++;
      discovered = matches.find(tool => tool.source.name === "read_status");
      assert.ok(discovered);
      await options.executeTool(discovered.source, { report: "approved" }, "first-read");
      const reply = "Report checked.";
      options.onTextDelta(reply, reply);
      await options.onResponseState({ responseId: "resp-first-report", inputItems: [
        ...messages,
        { type: "reasoning", id: "reasoning-first", encrypted_content: "OPAQUE_REPORT_REASONING", summary: [] },
        { type: "tool_search_call", id: "search-first", call_id: "search-call", execution: "client", status: "completed", arguments: { query: "read_status" } },
        { type: "tool_search_output", call_id: "search-call", execution: "client", status: "completed", tools: [{ type: "function", name: discovered.name, description: discovered.description, parameters: discovered.parameters, strict: discovered.strict }] },
        { type: "function_call", call_id: "first-read", name: discovered.name, arguments: '{"report":"approved"}' },
        { type: "function_call_output", call_id: "first-read", output: JSON.stringify(toolReceipt) },
        { type: "message", id: "reply-first", role: "assistant", content: [{ type: "output_text", text: reply, annotations: [] }] },
      ] });
      return reply;
    }
    if (turn === 2) {
      assert.ok(options.inputItems.some(item => item.encrypted_content === "OPAQUE_REPORT_REASONING"));
      const restored = options.tools.find(tool => tool.nativeDiscoveredName === discovered.name);
      assert.ok(restored, "prior discovery is rebound to today's authorized catalog");
      assert.equal(restored.name, discovered.name);
      assert.equal(restored.deferLoading, true);
      await options.executeTool(restored, { report: "approved-follow-up" }, "follow-up-read");
      return "The follow-up report is read.";
    }
    assert.equal(options.inputItems, undefined, "a changed catalog invalidates the old provider context");
    assert.equal(options.tools.some(tool => tool.nativeDiscoveredName === discovered.name), false);
    assert.deepEqual(await options.toolSearch({ arguments: { query: "read_status" } }), []);
    await assert.rejects(options.executeTool(discovered.source, { report: "revoked" }, "revoked-read"), /Unknown or unauthorized/);
    return "That app tool is no longer available.";
  }, { tools: catalog });
  try {
    await f.service.mutate({ id: "bot-a", operation: { action: "set_learning", automaticLearning: false } });
    await f.send("Read the approved report status.");
    await f.send("Read the approved report status again.");
    assert.equal(searches, 1, "the follow-up uses reauthorized prior discovery without another search");
    catalog.splice(0);
    await f.send("Read the approved report status once more.");
    assert.equal(turn, 3);
    assert.deepEqual(f.calls.filter(item => item.method === "executeRoutedMcpTool").map(item => [item.args.name, item.args.toolCallId]), [["read_status", "first-read"], ["read_status", "follow-up-read"]]);
    assert.deepEqual((await f.stored()).filter(item => item.role === "assistant").map(item => item.content), ["Report checked.", "The follow-up report is read.", "That app tool is no longer available."]);
  } finally { await f.dispose(); }
});

test("duplicate shared facts have exact row selectors, and automatic review rejects unknown evidence, refused audits, and incomplete recipe updates", async () => {
  const f = await fixture(async (_provider, _messages, options) => {
    const tools = await providerTools(options);
    const listed = await tools.call("grok_list_memories", { scope: "user" });
    assert.equal(listed.memories.length, 2);
    assert.notEqual(listed.memories[0].memoryRef, listed.memories[1].memoryRef);
    const selected = listed.memories[0];
    await tools.call("grok_correct_memory", { memoryId: selected.id, memoryRef: selected.memoryRef, expectedContent: selected.content, scope: "user", content: "Corrected shared preference." });
    return "The selected shared fact is corrected.";
  });
  try {
    for (const id of ["bot-a", "bot-b"]) await f.service.mutate({ id, operation: { action: "remember", content: "Duplicate shared preference.", scope: "user" } });
    await f.send();
    const state = await f.service.getState({ id: "bot-a" });
    assert.ok(state.memories.some(item => item.content === "Duplicate shared preference."));
    assert.ok(state.memories.some(item => item.content === "Corrected shared preference."));
  } finally { await f.dispose(); }

  for (const mode of ["unknown-evidence", "refused-audit", "long-recipe"]) {
    let generations = 0, applies = 0;
    const fakeCredential = "ghp_" + "x".repeat(32);
    const prepared = { snapshot: { fingerprint: "unchanged", stores: [] }, state: { memories: [{ id: "m", scope: "agent", content: fakeCredential, kind: "profile", origin: "legacy", pinned: false }], workflows: [{ id: "long", origin: "learned", creatorAgentId: "bot-a", body: "A".repeat(4_500), name: "Long recipe", description: "", pinned: false }], settings: { automaticLearning: true } } };
    const outcome = await runtime.reviewRoutedLearning({ agentId: "bot-a", evidence: [{ id: "u", role: "user", content: `From now on I prefer concise reports. ${fakeCredential}` }, { id: "receipt", role: "tool", content: '{"success":true}' }], completedUserTurns: 1, toolCalls: 3, signal: new AbortController().signal, assertCurrent() {},
      async dispatchRemote(method) { if (method === "prepareRoutedLearning") return prepared; if (method === "applyRoutedLearning") { applies++; return { outcome: "committed" }; } throw new Error(method); },
      async generate(messages) {
        generations++;
        assert.ok(!messages[0].content.includes(fakeCredential), "Evidence and existing state must be redacted before either auxiliary call");
        if (generations > 1) return '{"approved":false}';
        return JSON.stringify({ memories: mode === "long-recipe" ? [] : [{ action: "create", content: "Concise reports are preferred.", kind: "profile", sourceEvidenceIds: [mode === "unknown-evidence" ? "invented" : "u"] }], workflows: mode === "long-recipe" ? [{ action: "update", id: "long", name: "Long recipe", body: "A shorter rewrite", sourceEvidenceIds: ["u", "receipt"] }] : [] });
      },
    });
    assert.equal(outcome, "invalid");
    assert.equal(applies, 0);
    assert.equal(generations, mode === "refused-audit" ? 2 : 1);
  }
});
