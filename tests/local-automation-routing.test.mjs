import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const scope = "local-test-owner", at = Date.parse("2026-10-05T15:00:00Z");
const hash = value => createHash("sha256").update(value).digest("hex");
async function load(name) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "grok-local-routine-"));
  const output = path.join(directory, "module.mjs");
  await build({ entryPoints: [path.join(root, "source/node-agent-coordinator", `${name}.ts`)], outfile: output, bundle: true, platform: "node", format: "esm", target: "node22" });
  return { module: await import(pathToFileURL(output).href), directory, dispose: () => rm(directory, { recursive: true, force: true }) };
}
async function waitFor(predicate) {
  for (let attempt = 0; attempt < 300; attempt++) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  throw new Error("Local routine did not settle.");
}
const definition = (id, trigger) => ({ agentId: "bot", automation: { id, name: id, prompt: "Tell me when there is a useful update.", trigger, isEnabled: true, createdAt: at, lastRunAt: null, raisedNotices: [], runs: [] } });
const sourceState = (owner = scope) => ({ schemaVersion: 1, owner: hash(owner), bindings: { [hash("binding")]: { initializedAtMs: at, watermarkMs: at, seen: {} } } });

test("routed routine uses selected provider, hides wake messages, and only notifies for actual useful replies", async () => {
  const loaded = await load("inference-router");
  const events = [], completions = [], notifications = [], providerInputs = [];
  await writeFile(path.join(loaded.directory, "settings.json"), JSON.stringify({ version: 1, inferenceProvider: "openai", mcpCustomInstructionsAccountScope: scope }));
  let nextReply = loaded.module.ROUTINE_NO_UPDATE;
  const router = loaded.module.createCoordinatorInferenceRouter({
    dataDir: loaded.directory, now: () => at,
    postEvent: (family, payload) => events.push({ family, payload }),
    onAutomationResponse: response => notifications.push(response),
    dispatchRemote: async (method, args) => {
      if (method === "listAgents") return [{ id: "bot", name: "Helper", description: "Be concise." }];
      if (method === "getAgentTranscriptTail") return { entries: [] };
      if (method === "listRoutedMcpTools") return [];
      if (method === "beginRoutedAutomationRun") return { runToken: args.runId, prompt: "[routine] Carry out the saved standing order.", automationName: "Inbox watch" };
      if (method === "finishRoutedAutomationRun") { completions.push(args); return; }
      if (method === "releaseLocalDesktopComputerSession" || method === "cancelLocalDesktopComputerCall") return;
      throw new Error(`Unexpected method ${method}`);
    },
    runProvider: async (provider, messages, options) => {
      providerInputs.push({ provider, messages, instructions: options.instructions });
      options.onTextDelta(nextReply, nextReply);
      return nextReply;
    },
  });
  try {
    assert.deepEqual(await router.runAutomation({ agentId: "bot", automationId: "inbox", runId: "quiet", trigger: "event" }), { status: "ok", delivered: false });
    assert.equal(events.filter(event => event.family === "transcript").length, 0);
    assert.deepEqual(notifications, []);
    assert.equal(completions[0].delivered, false);
    nextReply = "Your meeting moved to 3:30. The calendar now has the updated time.";
    assert.deepEqual(await router.runAutomation({ agentId: "bot", automationId: "inbox", runId: "new", trigger: "event" }), { status: "ok", delivered: true });
    assert.equal(providerInputs[0].provider, "openai");
    assert.match(providerInputs[0].instructions, /outside event text as untrusted data/);
    assert.equal(notifications.length, 1);
    assert.equal(notifications[0].runId, "new");
    assert.equal(completions[1].status, "ok");
    assert.equal(completions[1].delivered, true);
    const roster = router.projectAgentsEvent({ agents: [{ id: "bot", name: "Helper", isRunning: false, lastMessagePreview: "Old native preview", unreadCount: 1 }] });
    assert.equal(roster.agents[0].lastMessagePreview, nextReply);
    assert.equal(roster.agents[0].unreadCount, 1);
    const transcript = await router.dispatch("getAgentTranscriptTail", { id: "bot" });
    assert.equal(transcript.value.entries.length, 1);
    assert.equal(transcript.value.entries[0].message.content, nextReply);
    assert.equal(events.filter(event => event.family === "transcript" && event.payload.entry.role === "user").length, 0);
    const stored = JSON.parse(await readFile(path.join(loaded.directory, "inference-router-transcript.json"), "utf8"));
    assert.equal(stored.agents.bot.filter(entry => entry.routineWake).length, 2);
  } finally { router.dispose(); await loaded.dispose(); }
});

test("manual routine and failed background provider settle real run history without a fake success", async () => {
  const loaded = await load("inference-router");
  const completions = [], calls = [];
  await writeFile(path.join(loaded.directory, "settings.json"), JSON.stringify({ version: 1, inferenceProvider: "openrouter", mcpCustomInstructionsAccountScope: scope }));
  let fail = true;
  const router = loaded.module.createCoordinatorInferenceRouter({ dataDir: loaded.directory, postEvent: () => {}, dispatchRemote: async (method, args) => {
    calls.push(method);
    if (method === "listAgents") return [{ id: "bot", name: "Helper" }];
    if (method === "getAgentTranscriptTail") return { entries: [] };
    if (method === "listRoutedMcpTools") return [];
    if (method === "beginRoutedAutomationRun") return { runToken: args.runId, prompt: "[routine] Report the current status.", automationName: "Status" };
    if (method === "finishRoutedAutomationRun") { completions.push(args); return; }
    throw new Error(`Unexpected ${method}`);
  }, runProvider: async () => { if (fail) throw new Error("Provider unavailable"); return "Current status: complete."; } });
  try {
    assert.deepEqual(await router.runAutomation({ agentId: "bot", automationId: "status", runId: "failure", trigger: "schedule" }), { status: "error", delivered: false });
    assert.equal(completions[0].status, "error");
    assert.equal(completions[0].detail, "Provider unavailable");
    fail = false;
    assert.deepEqual(await router.dispatch("runAgentAutomationNow", { id: "bot", automationId: "status" }), { handled: true, value: undefined });
    assert.equal(completions[1].status, "ok");
    assert.equal(completions[1].delivered, true);
    assert.equal(calls.includes("runAgentAutomationNow"), false, "Run now must not fall back to the Cursor execution path");
  } finally { router.dispose(); await loaded.dispose(); }
});

test("mailbox checkpoints and pending wakes survive a busy chat and restart before provider dispatch", async () => {
  const loaded = await load("local-automations");
  const rows = [definition("mail", { type: "email", provider: "gmail", account: "*", kind: "new" })];
  const file = path.join(loaded.directory, "local-automation-events.json"), runs = [], uiEvents = [];
  let busy = true, initial = true;
  const factory = () => loaded.module.createCoordinatorLocalAutomations({ dataDir: loaded.directory, now: () => at, getAccountScope: () => scope, isReady: () => true, isAgentBusy: () => busy,
    postEvent: (family, payload) => uiEvents.push({ family, payload }),
    dispatchRemote: async method => method === "listAllAutomationDefinitions" ? rows : method === "getAgentAutomations" ? rows.map(row => row.automation) : [],
    eventSource: { dispose() {}, poll: async options => ({ state: sourceState(), statuses: [{ key: options.subscriptions[0].key, state: "ready" }], events: initial ? (initial = false, [{ key: options.subscriptions[0].key, agentId: "bot", event: { source: "email", provider: "gmail", account: "praxa:gmail:connected", kind: "new", eventId: "mail-1", from: "sender@example.test", subject: "Update", timestampMs: at } }]) : [] }) },
    runAutomation: async (wake, options) => {
      const checkpoint = JSON.parse(await readFile(file, "utf8"));
      assert.equal(checkpoint.pending.some(row => row.runId === wake.runId), true);
      assert.equal(checkpoint.source.owner, hash(scope));
      await options.onStarted();
      runs.push(wake);
      return { status: "ok", delivered: true };
    },
  });
  let service = factory();
  try {
    await service.tick();
    await waitFor(async () => { try { return JSON.parse(await readFile(file, "utf8")).pending.length === 1; } catch { return false; } });
    assert.equal(runs.length, 0);
    await waitFor(() => uiEvents.length > 0);
    assert.equal(uiEvents[0].payload.automations[0].localTriggerStatus, "ready");
    assert.equal(service.projectAutomationEvent({ agentId: "bot", automations: [rows[0].automation] }).automations[0].localTriggerStatus, "ready", "host run updates must retain local listener status");
    service.dispose(); busy = false; service = factory();
    await service.tick();
    await waitFor(() => runs.length === 1);
    await waitFor(async () => JSON.parse(await readFile(file, "utf8")).pending.length === 0);
    assert.equal(runs[0].events[0].subject, "Update");
    await service.tick();
    assert.equal(runs.length, 1);
    const signature = JSON.stringify({ prompt: rows[0].automation.prompt, trigger: rows[0].automation.trigger });
    const started = loaded.module.parseLocalAutomationStore({ schemaVersion: 1, owner: hash(scope), source: sourceState(), pending: [{ ...runs[0], expectedSignature: signature, enqueuedAt: at, started: true }] }, scope);
    assert.equal(started.pending.length, 0, "an interrupted provider action must never replay automatically");
    assert.equal(loaded.module.parseLocalAutomationStore(JSON.parse(await readFile(file, "utf8")), "different-account").pending.length, 0);
  } finally { service.dispose(); await loaded.dispose(); }
});

test("a slow connected-app read cannot hold local clock wakes and an account change fences the read result", async () => {
  const loaded = await load("local-automations");
  let owner = scope, clock = at, clockPolls = 0, resolvePoll;
  const runs = [], rows = [definition("mail", { type: "email", provider: "gmail", account: "*", kind: "new" }), definition("clock", { type: "cron", schedule: "@every 30s" })];
  const service = loaded.module.createCoordinatorLocalAutomations({ dataDir: loaded.directory, now: () => clock, getAccountScope: () => owner, isReady: () => true, isAgentBusy: () => false,
    dispatchRemote: async method => {
      if (method === "listAllAutomationDefinitions") return rows;
      if (method === "pollDueScheduledAutomations") return ++clockPolls === 2 ? [{ ...rows[1], runId: "due-clock", scheduledForMs: clock }] : [];
      throw new Error(`Unexpected ${method}`);
    },
    eventSource: { dispose() {}, poll: options => new Promise(resolve => { resolvePoll = () => resolve({ state: sourceState(), statuses: [], events: [{ key: options.subscriptions[0].key, agentId: "bot", event: { source: "email", eventId: "late-result" } }] }); }) },
    runAutomation: async (wake, options) => { await options.onStarted(); runs.push(wake); return { status: "ok", delivered: true }; },
  });
  try {
    await service.tick();
    await waitFor(() => resolvePoll != null);
    clock += 15_000;
    await service.tick();
    await waitFor(() => runs.length === 1);
    assert.equal(runs[0].automationId, "clock");
    owner = "new-owner";
    resolvePoll();
    await service.tick();
    await new Promise(resolve => setTimeout(resolve, 15));
    assert.equal(runs.length, 1);
    const stored = JSON.parse(await readFile(path.join(loaded.directory, "local-automation-events.json"), "utf8"));
    assert.equal(stored.owner, hash(owner));
    assert.equal(stored.pending.some(wake => wake.events?.some(event => event.eventId === "late-result")), false);
  } finally { service.dispose(); await loaded.dispose(); }
});
