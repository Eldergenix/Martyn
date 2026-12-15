import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const at = Date.parse("2026-10-05T15:00:00Z");
const routineNames = ["grok_list_routines", "grok_create_routine", "grok_update_routine", "grok_pause_routine", "grok_resume_routine", "grok_delete_routine"];
const clone = value => structuredClone(value);
const spec = (patch = {}) => ({ name: "Daily status", prompt: "Report a useful status update each day.", trigger: { type: "cron", schedule: "CRON_TZ=America/New_York 0 9 * * *" }, isEnabled: true, ...patch });
const config = routine => ({ name: routine.name, prompt: routine.prompt, trigger: routine.trigger, isEnabled: routine.isEnabled });
let temporary, runtime;

before(async () => {
  temporary = await mkdtemp(path.join(os.tmpdir(), "grok-routed-routine-integration-"));
  const output = path.join(temporary, "runtime.mjs");
  await build({
    stdin: {
      contents: [
        'export { createCoordinatorInferenceRouter } from "./source/node-agent-coordinator/inference-router.ts";',
        'export { parseRoutedRoutineReviewProposal, routedRoutineReviewDigest } from "./source/node-agent-coordinator/routed-routines.ts";',
        'export { FileAutomationStore } from "./source/host/automations/automation-store.ts";',
      ].join("\n"),
      resolveDir: root,
      sourcefile: "routed-routine-integration-entry.ts",
    },
    outfile: output, bundle: true, platform: "node", format: "esm", target: "node22",
  });
  runtime = await import(pathToFileURL(output).href);
});
after(async () => { if (temporary) await rm(temporary, { recursive: true, force: true }); });

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 600; attempt++) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  throw new Error("Routed routine integration turn did not settle.");
}

function createHost(directory, { roster = [{ id: "bot-a", name: "Helper", description: "Carry out the user's standing orders." }], discover, remoteResult } = {}) {
  const stores = new Map(roster.filter(agent => !agent.isGroup).map(agent => [agent.id, new runtime.FileAutomationStore(path.join(directory, "host", agent.id, "automations"), () => "America/New_York")]));
  const calls = [], proposals = [];
  const storeFor = id => { const store = stores.get(id); assert.ok(store, `Unknown host bot ${id}`); return store; };
  return {
    stores, calls, proposals, storeFor,
    dispatchRemote: async (method, args) => {
      calls.push({ method, args: clone(args) });
      if (method === "listAgents") return clone(roster);
      if (method === "getAgentTranscriptTail") return { entries: [] };
      if (method === "listRoutedMcpTools") {
        if (discover) return discover();
        throw new TypeError("fetch failed", { cause: Object.assign(new Error("Connector backend is offline"), { code: "ECONNREFUSED" }) });
      }
      if (method === "reviewRoutedRoutineMutation") {
        // Only this injected test command supplies an approval; production review remains in main.
        const proposal = runtime.parseRoutedRoutineReviewProposal(args);
        assert.equal(runtime.routedRoutineReviewDigest(proposal), proposal.digest);
        const saved = storeFor(proposal.agentId).list();
        if (proposal.before != null) assert.deepEqual(config(saved.find(row => row.id === proposal.routineId)), config(proposal.before));
        proposals.push(clone(proposal));
        return { approved: true };
      }
      if (method === "executeRoutedMcpTool") {
        assert.ok(remoteResult, "Built-in routine calls must not reach the connected tool executor");
        return remoteResult(args);
      }
      if (method === "releaseLocalDesktopComputerSession" || method === "cancelLocalDesktopComputerCall") return;
      const store = storeFor(args.id);
      if (method === "getAgentAutomations") return clone(store.list());
      if (method === "createAgentAutomation") {
        assert.ok(proposals.some(proposal => proposal.action === "create" && proposal.agentId === args.id && JSON.stringify(proposal.after) === JSON.stringify(args.spec)), "Create must follow review of the exact configuration");
        assert.ok(store.upsert(args.spec, at));
      } else if (method === "updateAgentAutomation") {
        assert.ok(proposals.some(proposal => proposal.action === "update" && proposal.agentId === args.id && proposal.routineId === args.automationId && JSON.stringify(proposal.after) === JSON.stringify(args.spec)), "Update must follow review of the exact saved id and configuration");
        assert.ok(store.update(args.automationId, args.spec));
      } else if (method === "setAgentAutomationEnabled") assert.ok(store.setEnabled(args.automationId, args.isEnabled));
      else throw new Error(`Unexpected host method ${method}`);
      return clone(store.list());
    },
    dispose() { for (const store of stores.values()) store.dir.stopWatching(); },
  };
}

async function fixture(provider, runProvider, hostOptions) {
  const directory = await mkdtemp(path.join(temporary, `${provider}-`));
  await writeFile(path.join(directory, "settings.json"), JSON.stringify({ version: 1, inferenceProvider: provider, mcpCustomInstructionsAccountScope: "routine-test-owner" }));
  const host = createHost(directory, hostOptions);
  const events = [];
  let providerFailure;
  const router = runtime.createCoordinatorInferenceRouter({
    dataDir: directory, now: () => at,
    postEvent: (family, payload) => events.push({ family, payload }),
    dispatchRemote: host.dispatchRemote,
    runProvider: async (...args) => {
      try { return await runProvider(host, ...args); }
      catch (error) { providerFailure = error; throw error; }
    },
  });
  return {
    router, host, events, directory,
    async send(agentId = "bot-a", prompt = "Create the requested daily status routine, update its instruction, and pause it.", nonce = "test-turn") {
      assert.deepEqual(await router.dispatch("sendPrompt", { agentId, prompt, clientNonce: nonce }), { handled: true, value: { accepted: true, clientNonce: nonce, provider } });
      await waitFor(() => !router.isAgentBusy(agentId));
      if (providerFailure) throw providerFailure;
      const transcript = await router.dispatch("getAgentTranscriptTail", { id: agentId });
      assert.equal(transcript.handled, true);
      assert.doesNotMatch(JSON.stringify(transcript.value.entries), /Router error|Response failed/);
      return transcript.value.entries;
    },
    async dispose() { router.dispose(); host.dispose(); await rm(directory, { recursive: true, force: true }); },
  };
}

function assertRoutineDefinitions(tools) {
  assert.deepEqual(tools.filter(tool => tool.providerIdentifier === "grok:routines").map(tool => tool.name).sort(), [...routineNames].sort());
  for (const name of routineNames) {
    const tool = tools.find(tool => tool.name === name);
    assert.equal(tool.inputSchema.type, "object");
    assert.equal(tool.inputSchema.additionalProperties, false);
  }
}

for (const provider of ["openai", "openrouter", "codex"]) test(`${provider} keeps local routine tools available during a connector outage and saves only reviewed host state`, async () => {
  let createdId, updated, paused, providerCalls = 0;
  const f = await fixture(provider, async (host, selected, messages, options) => {
    providerCalls++;
    assert.equal(selected, provider);
    assertRoutineDefinitions(options.tools);
    assert.match(options.instructions, /Connected app tools are unavailable/);
    assert.match(options.instructions, /Never claim a schedule was saved.*actual host readback/);
    assert.equal(messages.at(-1).role, "user");
    const call = (name, args, callId) => options.executeTool(options.tools.find(tool => tool.name === name), args, callId);
    const initial = await call("grok_list_routines", {}, "list-before");
    assert.equal(initial.routines.length, 1);
    const created = await call("grok_create_routine", spec(), "create-one");
    createdId = created.routine.id;
    assert.equal(created.status, "saved");
    assert.equal(createdId, "daily-status-2", "The tool must return the id chosen by the host rather than infer one from the name");
    assert.equal(created.routine.createdAt, host.storeFor("bot-a").get(createdId).createdAt);
    assert.equal(created.routine.nextRunAt, host.storeFor("bot-a").get(createdId).nextRunAt);
    assert.ok(Number.isFinite(created.routine.nextRunAt));
    const listed = await call("grok_list_routines", {}, "list-after");
    assert.equal(listed.routines.find(row => row.id === createdId).prompt, spec().prompt);
    updated = await call("grok_update_routine", { routineId: createdId, prompt: "Report only a newly changed status." }, "update-one");
    assert.equal(updated.status, "saved");
    assert.deepEqual(updated.routine.trigger, created.routine.trigger);
    paused = await call("grok_pause_routine", { routineId: createdId }, "pause-one");
    assert.equal(paused.status, "paused");
    assert.equal(paused.routine.isEnabled, false);
    assert.equal(paused.routine.prompt, updated.routine.prompt);
    return "Saved, updated, and paused the routine.";
  });
  const existing = f.host.storeFor("bot-a").upsert(spec({ prompt: "Keep this existing reminder unchanged." }), at - 1_000);
  try {
    const transcript = await f.send();
    assert.equal(providerCalls, 1);
    assert.equal(transcript.at(-1).message.content, "Saved, updated, and paused the routine.");
    assert.deepEqual(f.host.proposals.map(proposal => proposal.action), ["create", "update"]);
    assert.ok(f.host.proposals.every(proposal => proposal.agentId === "bot-a" && proposal.agentName === "Helper"));
    assert.equal(f.host.proposals[1].routineId, createdId);
    assert.deepEqual(config(f.host.proposals[1].before), spec());
    assert.equal(f.host.calls.filter(call => call.method === "listRoutedMcpTools").length, 1);
    assert.equal(f.host.calls.filter(call => call.method === "executeRoutedMcpTool").length, 0);
    assert.deepEqual(f.host.calls.filter(call => ["createAgentAutomation", "updateAgentAutomation", "setAgentAutomationEnabled"].includes(call.method)).map(call => call.args.id), ["bot-a", "bot-a", "bot-a"]);
    const saved = JSON.parse(await readFile(f.host.storeFor("bot-a").configPath(createdId), "utf8"));
    assert.equal(saved.prompt, updated.routine.prompt);
    assert.equal(saved.enabled, false);
    assert.equal(saved.schedule, spec().trigger.schedule);
    assert.equal(f.host.storeFor("bot-a").get(existing.id).prompt, existing.prompt);
  } finally { await f.dispose(); }
});

async function rpc(url, method, params, id = method) {
  const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id, method, ...(params == null ? {} : { params }) }), signal: AbortSignal.timeout(3_000) });
  assert.equal(response.status, 200);
  const message = await response.json();
  assert.equal(message.jsonrpc, "2.0");
  assert.equal(message.id, id);
  return message.result;
}
function localJson(result) {
  assert.equal(result.isError, false, "A successful local JSON routine result must not be mistaken for a remote MCP error");
  assert.equal(result.content.length, 1);
  assert.equal(result.content[0].type, "text");
  return JSON.parse(result.content[0].text);
}

test("Claude discovers and calls local routines through its real MCP bridge when connected tool discovery fails", async () => {
  let createdId;
  const f = await fixture("claude-code", async (host, provider, _messages, options) => {
    assert.equal(provider, "claude-code");
    assert.equal(options.tools, undefined);
    assert.match(options.instructions, /Connected app tools are unavailable/);
    const initialized = await rpc(options.mcpServerUrl, "initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "routine-integration-test", version: "1" } });
    assert.ok(initialized.capabilities.tools);
    const listed = await rpc(options.mcpServerUrl, "tools/list");
    assert.deepEqual(listed.tools.map(tool => tool.name).sort(), [...routineNames].sort());
    const created = localJson(await rpc(options.mcpServerUrl, "tools/call", { name: "grok_create_routine", arguments: spec() }));
    createdId = created.routine.id;
    assert.equal(created.status, "saved");
    assert.deepEqual(config(created.routine), config(host.storeFor("bot-a").get(createdId)));
    const state = localJson(await rpc(options.mcpServerUrl, "tools/call", { name: "grok_list_routines", arguments: {} }));
    assert.equal(state.routines[0].id, createdId);
    return "Saved the reviewed routine.";
  });
  try {
    await f.send("bot-a", "Create the daily status routine.");
    assert.equal(f.host.proposals.length, 1);
    assert.equal(f.host.proposals[0].action, "create");
    assert.equal(f.host.storeFor("bot-a").get(createdId).prompt, spec().prompt);
    assert.equal(f.host.calls.filter(call => call.method === "executeRoutedMcpTool").length, 0);
  } finally { await f.dispose(); }
});

test("Claude preserves connected tool error envelopes while local routine JSON uses a success envelope", async () => {
  const remote = { name: "mcp_remote_status", providerIdentifier: "connected:status", toolName: "fetch_status", description: "Read the connected status.", inputSchema: { type: "object" } };
  const f = await fixture("claude-code", async (_host, _provider, _messages, options) => {
    const listed = await rpc(options.mcpServerUrl, "tools/list");
    assert.ok(listed.tools.some(tool => tool.name === remote.name));
    assert.deepEqual(localJson(await rpc(options.mcpServerUrl, "tools/call", { name: "grok_list_routines", arguments: {} })), { routines: [] });
    const error = await rpc(options.mcpServerUrl, "tools/call", { name: remote.name, arguments: {} });
    assert.deepEqual(error, { isError: true, content: [{ type: "text", text: "Connected status read was denied." }] });
    return "The connected read was denied.";
  }, { discover: async () => [remote], remoteResult: async args => {
    assert.equal(args.agentId, "bot-a");
    assert.equal(args.providerIdentifier, remote.providerIdentifier);
    return { result: { case: "error", value: { error: "Connected status read was denied." } } };
  } });
  try {
    await f.send("bot-a", "Read the connected status.");
    assert.equal(f.host.calls.filter(call => call.method === "executeRoutedMcpTool").length, 1);
    assert.equal(f.host.proposals.length, 0);
  } finally { await f.dispose(); }
});

test("the shared Claude group bridge binds routine calls to the speaking member rather than the room", async () => {
  const roster = [{ id: "room", name: "Team", isGroup: true, memberIds: ["alpha", "beta"] }, { id: "alpha", name: "Alpha" }, { id: "beta", name: "Beta" }];
  const speakers = [];
  const f = await fixture("claude-code", async (_host, _provider, _messages, options) => {
    const member = options.instructions.startsWith("Your name is Alpha.") ? "alpha" : "beta";
    speakers.push(member);
    await rpc(options.mcpServerUrl, "tools/list");
    const state = localJson(await rpc(options.mcpServerUrl, "tools/call", { name: "grok_list_routines", arguments: {} }));
    assert.equal(state.routines.length, 1);
    assert.equal(state.routines[0].name, `${member} routine`);
    return "(pass)";
  }, { roster });
  for (const member of ["alpha", "beta"]) f.host.storeFor(member).upsert(spec({ name: `${member} routine` }), at);
  try {
    await f.send("room", "List each member's saved routines.");
    assert.deepEqual(speakers, ["alpha", "beta"]);
    assert.deepEqual(f.host.calls.filter(call => call.method === "getAgentAutomations").map(call => call.args.id), ["alpha", "beta"]);
    assert.equal(f.host.proposals.length, 0);
  } finally { await f.dispose(); }
});

test("concurrent router instances reserve distinct transcript turn ids for the same bot", async () => {
  const directory = await mkdtemp(path.join(temporary, "shared-profile-"));
  await writeFile(path.join(directory, "settings.json"), JSON.stringify({ version: 1, inferenceProvider: "openrouter", mcpCustomInstructionsAccountScope: "routine-test-owner" }));
  const host = createHost(directory);
  let release, calls = 0;
  const bothStarted = new Promise(resolve => { release = resolve; });
  const create = () => runtime.createCoordinatorInferenceRouter({
    dataDir: directory, postEvent: () => {}, dispatchRemote: host.dispatchRemote,
    runProvider: async (_provider, messages) => {
      if (++calls === 2) release();
      await bothStarted;
      return `Reply to ${messages.at(-1).content}`;
    },
  });
  const first = create(), second = create();
  try {
    await Promise.all([
      first.dispatch("sendPrompt", { agentId: "bot-a", prompt: "First independent turn", clientNonce: "first-instance" }),
      second.dispatch("sendPrompt", { agentId: "bot-a", prompt: "Second independent turn", clientNonce: "second-instance" }),
    ]);
    await waitFor(() => !first.isAgentBusy("bot-a") && !second.isAgentBusy("bot-a"));
    const stored = JSON.parse(await readFile(path.join(directory, "inference-router-transcript.json"), "utf8"));
    const users = stored.agents["bot-a"].filter(entry => entry.role === "user");
    const replies = stored.agents["bot-a"].filter(entry => entry.role === "assistant");
    assert.equal(calls, 2);
    assert.equal(users.length, 2);
    assert.equal(replies.length, 2);
    assert.equal(new Set(users.map(entry => entry.id)).size, 2);
    assert.equal(new Set(replies.map(entry => entry.id)).size, 2);
    assert.deepEqual(users.map(entry => entry.clientNonce).sort(), ["first-instance", "second-instance"]);
    for (const user of users) assert.ok(replies.some(reply => reply.id === `${user.id.slice(0, -1)}s0`));
    assert.doesNotMatch(JSON.stringify(replies), /Router error|Response failed/);
  } finally {
    first.dispose(); second.dispose(); release(); host.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});
