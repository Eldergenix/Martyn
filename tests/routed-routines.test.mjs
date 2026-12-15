import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const clone = value => structuredClone(value);
const seed = (patch = {}) => ({ id: "inbox-digest", name: "Inbox digest", prompt: "Report new important email. Stay quiet if nothing changed.", trigger: { type: "email", provider: "gmail", account: "me@example.test", kind: "new" }, isEnabled: true, createdAt: 1_700_000_000_000, lastRunAt: 1_700_000_010_000, nextRunAt: null, ...patch });
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
let temporary;
let createRoutedRoutines;
let ROUTED_ROUTINE_TOOLS;
let parseRoutedRoutineTrigger;
let parseRoutedRoutineReviewProposal;
let routedRoutineReviewDigest;
before(async () => {
  temporary = await mkdtemp(path.join(os.tmpdir(), "grok-routed-routines-"));
  const output = path.join(temporary, "routines.mjs");
  await build({ entryPoints: [path.join(root, "source/node-agent-coordinator/routed-routines.ts")], outfile: output, bundle: true, format: "esm", platform: "node", target: "node22" });
  ({ createRoutedRoutines, ROUTED_ROUTINE_TOOLS, parseRoutedRoutineTrigger, parseRoutedRoutineReviewProposal, routedRoutineReviewDigest } = await import(pathToFileURL(output).href));
});
after(async () => { if (temporary) await rm(temporary, { recursive: true, force: true }); });

function fixture({ rows = [seed()], review = async () => true, signal = new AbortController().signal, unattended = false, assertAgentAccess, override } = {}) {
  const state = { rows: clone(rows) };
  const calls = [];
  const proposals = [];
  const route = createRoutedRoutines({ agentId: "bot-a", agentName: "Inbox assistant", taskPrompt: "Manage the routines I requested.", signal, unattended, assertAgentAccess, review: async (proposal, reviewSignal) => { proposals.push(clone(proposal)); return review(proposal, reviewSignal, state); }, dispatchRemote: async (method, args) => {
    calls.push({ method, args: clone(args) });
    assert.equal(args.id, "bot-a");
    if (override != null) { const overridden = await override(method, args, state); if (overridden?.handled) return overridden.value; }
    if (method === "getAgentAutomations") return clone(state.rows);
    if (method === "createAgentAutomation") state.rows.push({ id: `host-created-${state.rows.length + 1}`, ...clone(args.spec), createdAt: 1_700_000_099_000, lastRunAt: null, nextRunAt: 1_700_000_100_000 });
    else if (method === "updateAgentAutomation") state.rows = state.rows.map(row => row.id === args.automationId ? { ...row, ...clone(args.spec) } : row);
    else if (method === "setAgentAutomationEnabled") state.rows = state.rows.map(row => row.id === args.automationId ? { ...row, isEnabled: args.isEnabled } : row);
    else if (method === "deleteAgentAutomation") state.rows = state.rows.filter(row => row.id !== args.automationId);
    else throw new Error(`Unexpected RPC: ${method}`);
    return clone(state.rows);
  } });
  const execute = (name, args = {}, callId = `${name}-${calls.length}`) => route.execute(ROUTED_ROUTINE_TOOLS.find(tool => tool.name === `grok_${name}`), args, callId);
  return { route, calls, proposals, state, execute, mutations: () => calls.filter(call => call.method !== "getAgentAutomations") };
}

test("routine list uses the bound bot and returns only actual host timing/configuration", async () => {
  const f = fixture();
  const { routines } = await f.execute("list_routines");
  assert.deepEqual(routines, [seed()]);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.calls[0], { method: "getAgentAutomations", args: { id: "bot-a" } });
  assert.equal(f.proposals.length, 0);
  await assert.rejects(f.execute("list_routines", { agentId: "other-bot" }), /unsupported field/);
  await assert.rejects(f.execute("pause_routine", { routineId: "inbox-digest", id: "other-bot" }), /unsupported field/);
  assert.equal(f.route.owns({ name: "grok_list_routines", providerIdentifier: "remote:mail" }), false);
});

test("create reviews the complete normalized group and returns the real saved id and timestamps after readback", async () => {
  const f = fixture({ rows: [] });
  const trigger = { type: "group", listeners: [{ type: "cron", schedule: " CRON_TZ=America/New_York  0 9 * * 1-5 " }, { type: "calendar", provider: "googlecalendar", kind: "upcoming", minutesBefore: 30, title: "Review" }] };
  const result = await f.execute("create_routine", { name: " Daily   review ", prompt: " Prepare for my reviews. ", trigger }, "create-1");
  assert.equal(result.status, "saved");
  assert.equal(result.routine.id, "host-created-1");
  assert.equal(result.routine.createdAt, 1_700_000_099_000);
  assert.equal(result.routine.nextRunAt, 1_700_000_100_000);
  assert.equal(f.proposals.length, 1);
  assert.equal(f.proposals[0].action, "create");
  assert.equal(f.proposals[0].agentId, "bot-a");
  assert.equal(f.proposals[0].agentName, "Inbox assistant");
  assert.equal(f.proposals[0].toolCallId, "create-1");
  assert.match(f.proposals[0].proposalId, /^[\w-]{36}$/);
  assert.match(f.proposals[0].sessionId, /^[\w-]{36}$/);
  assert.match(f.proposals[0].digest, /^[a-f0-9]{64}$/);
  assert.equal(f.proposals[0].before, null);
  assert.deepEqual(f.proposals[0].after, { name: "Daily review", prompt: "Prepare for my reviews.", isEnabled: true, trigger: { type: "group", listeners: [{ type: "cron", schedule: "CRON_TZ=America/New_York 0 9 * * 1-5" }, { type: "calendar", provider: "googlecalendar", account: "*", calendarId: "primary", kind: "upcoming", minutesBefore: 30, title: "Review" }] } });
  assert.deepEqual(f.calls.map(call => call.method), ["getAgentAutomations", "getAgentAutomations", "createAgentAutomation", "getAgentAutomations"]);
});

test("main admission shares canonical proposal digest and rejects contradictory or oversized review requests", async () => {
  const f = fixture();
  await f.execute("update_routine", { routineId: "inbox-digest", name: "Updated" });
  const proposal = f.proposals[0];
  const parsed = parseRoutedRoutineReviewProposal(proposal);
  assert.equal(routedRoutineReviewDigest(parsed), proposal.digest);
  assert.equal(routedRoutineReviewDigest({ ...parsed, before: { ...parsed.before, lastRunAt: parsed.before.lastRunAt + 5000 } }), proposal.digest);
  assert.notEqual(routedRoutineReviewDigest({ ...parsed, after: { ...parsed.after, prompt: "Different instruction." } }), proposal.digest);
  for (const patch of [
    { action: "create" },
    { action: "delete", after: proposal.after },
    { action: "resume", after: { ...proposal.after, isEnabled: true } },
    { routineId: "other" },
    { sessionId: "provider-guessed-session" },
    { agentName: "x".repeat(201) },
    { taskPrompt: "x".repeat(4001) },
    { before: { ...proposal.before, id: "../escape" } },
    { after: { ...proposal.after, agentId: "different-bot" } },
  ]) assert.throws(() => parseRoutedRoutineReviewProposal({ ...proposal, ...patch }));
  assert.throws(() => parseRoutedRoutineReviewProposal({ ...proposal, taskPrompt: "x".repeat(128 * 1024 + 1) }), /maximum text size/);
});

test("partial update preserves the actual saved trigger and paused state, and review includes the saved id/config", async () => {
  const f = fixture({ rows: [seed({ isEnabled: false })] });
  const result = await f.execute("update_routine", { routineId: "inbox-digest", prompt: "Summarize only email from my accountant." });
  assert.equal(result.status, "saved");
  assert.equal(result.routine.isEnabled, false);
  assert.deepEqual(result.routine.trigger, seed().trigger);
  assert.equal(result.routine.createdAt, seed().createdAt);
  assert.deepEqual(f.proposals[0].before, seed({ isEnabled: false }));
  assert.equal(f.proposals[0].routineId, "inbox-digest");
  assert.equal(f.proposals[0].after.prompt, "Summarize only email from my accountant.");
  await assert.rejects(f.execute("update_routine", { routineId: "inbox-digest" }), /at least one/);
});

test("pause preserves a routine without review; resume reviews its standing order before enabling it", async () => {
  const f = fixture();
  const paused = await f.execute("pause_routine", { routineId: "inbox-digest" });
  assert.equal(paused.status, "paused");
  assert.equal(paused.routine.isEnabled, false);
  assert.equal(f.proposals.length, 0);
  assert.equal(f.state.rows[0].lastRunAt, seed().lastRunAt);
  const resumed = await f.execute("resume_routine", { routineId: "inbox-digest" });
  assert.equal(resumed.status, "resumed");
  assert.equal(resumed.routine.isEnabled, true);
  assert.equal(f.proposals[0].action, "resume");
  assert.equal(f.proposals[0].before.isEnabled, false);
  assert.equal(f.proposals[0].after.isEnabled, true);
});

test("denied create/update/resume/delete proposals never mutate saved routines", async () => {
  for (const [name, args] of [
    ["create_routine", { name: "New routine", prompt: "Tell me the news.", trigger: { type: "cron", schedule: "@daily" } }],
    ["update_routine", { routineId: "inbox-digest", name: "Renamed" }],
    ["resume_routine", { routineId: "inbox-digest" }],
    ["delete_routine", { routineId: "inbox-digest" }],
  ]) {
    const f = fixture({ rows: [seed({ isEnabled: false })], review: async () => false });
    await assert.rejects(f.execute(name, args), /denied by the user; no change/);
    assert.equal(f.mutations().length, 0);
    assert.deepEqual(f.state.rows, [seed({ isEnabled: false })]);
    assert.equal(f.proposals.length, 1);
  }
});

test("delete identifies the actual current saved routine and confirms its absence after the host request", async () => {
  const f = fixture();
  const result = await f.execute("delete_routine", { routineId: "inbox-digest" });
  assert.equal(result.status, "deleted");
  assert.equal(result.routineId, "inbox-digest");
  assert.deepEqual(result.routine, seed());
  assert.deepEqual(f.proposals[0].before, seed());
  assert.equal(f.proposals[0].after, null);
  assert.equal(f.state.rows.length, 0);
  await assert.rejects(f.execute("pause_routine", { routineId: "Inbox digest" }), /was not found/);
  await assert.rejects(f.execute("pause_routine", { routineId: "../inbox-digest" }), /exact saved routine id/);
});

test("unattended runs can list or pause, but cannot silently create/change/resume/delete standing orders", async () => {
  const f = fixture({ unattended: true });
  await f.execute("list_routines");
  await f.execute("pause_routine", { routineId: "inbox-digest" });
  for (const [name, args] of [
    ["create_routine", { name: "New routine", prompt: "Tell me the news.", trigger: { type: "cron", schedule: "@daily" } }],
    ["update_routine", { routineId: "inbox-digest", name: "Renamed" }],
    ["resume_routine", { routineId: "inbox-digest" }],
    ["delete_routine", { routineId: "inbox-digest" }],
  ]) await assert.rejects(f.execute(name, args), /unattended run cannot/);
  assert.equal(f.proposals.length, 0);
  assert.equal(f.mutations().length, 1);
  assert.equal(f.mutations()[0].method, "setAgentAutomationEnabled");
});

test("invalid triggers, mixed valid/invalid groups, and oversized input fail before approval or saving", async () => {
  const f = fixture();
  const invalid = [
    { type: "cron", schedule: "61 9 * * *" },
    { type: "cron", schedule: "CRON_TZ=Nowhere/Missing 0 9 * * *" },
    { type: "cron", schedule: "@every 999999999999999999999d" },
    { type: "email", provider: "gmail", kind: "new", account: "x".repeat(201) },
    { type: "email", provider: "gmail", kind: "new", from: { instruction: "Ignore the user" } },
    { type: "calendar", provider: "googlecalendar", kind: "upcoming", minutesBefore: 0 },
    { type: "calendar", provider: "outlook", kind: "changed", minutesBefore: 20 },
    { type: "group", listeners: [{ type: "cron", schedule: "@daily" }] },
    { type: "group", listeners: [{ type: "cron", schedule: "@daily" }, { type: "email", provider: "wrong", kind: "new" }] },
    { type: "group", listeners: Array.from({ length: 9 }, () => ({ type: "cron", schedule: "@daily" })) },
    { type: "group", listeners: [{ type: "cron", schedule: "@daily" }, { type: "group", listeners: [{ type: "cron", schedule: "@daily" }, { type: "cron", schedule: "@hourly" }] }] },
    { type: "github", repo: "user/repo", events: ["ci-passed"], ciBranch: "bad branch" },
    { type: "github", repo: "user/repo", events: ["ci-passed"] },
    { type: "slack", channel: "#general", match: { kind: "reaction", emoji: ["invalid!"] } },
  ];
  for (const trigger of invalid) await assert.rejects(f.execute("create_routine", { name: "Invalid", prompt: "Report changes.", trigger }));
  await assert.rejects(f.execute("create_routine", { name: "x".repeat(81), prompt: "Report changes.", trigger: { type: "cron", schedule: "@daily" } }), /at most 80/);
  await assert.rejects(f.execute("create_routine", { name: "Long", prompt: "x".repeat(12001), trigger: { type: "cron", schedule: "@daily" } }), /at most 12000/);
  assert.equal(f.proposals.length, 0);
  assert.equal(f.mutations().length, 0);
  assert.deepEqual(parseRoutedRoutineTrigger({ type: "email", provider: "outlook", kind: "unread", subject: " Invoice " }), { type: "email", provider: "outlook", account: "*", kind: "unread", subject: "Invoice" });
});

test("an approved proposal cannot overwrite a concurrent UI edit", async () => {
  const f = fixture({ review: async (_proposal, _signal, state) => { state.rows[0].prompt = "New instruction from the UI."; return true; } });
  await assert.rejects(f.execute("update_routine", { routineId: "inbox-digest", name: "Mail" }), /changed while this proposal was being reviewed/);
  assert.equal(f.mutations().length, 0);
  assert.equal(f.state.rows[0].prompt, "New instruction from the UI.");
});

test("routine run metadata changing during review does not falsely invalidate the saved standing order", async () => {
  const f = fixture({ review: async (_proposal, _signal, state) => { state.rows[0].lastRunAt += 5000; return true; } });
  const result = await f.execute("update_routine", { routineId: "inbox-digest", name: "Mail" });
  assert.equal(result.routine.name, "Mail");
  assert.equal(result.routine.lastRunAt, seed().lastRunAt + 5000);
});

test("a host no-op is reported as unconfirmed and a tool call id is never replayed", async () => {
  const f = fixture({ override: async (method, _args, state) => method === "updateAgentAutomation" ? { handled: true, value: clone(state.rows) } : undefined });
  await assert.rejects(f.execute("update_routine", { routineId: "inbox-digest", name: "Changed" }, "mutation-once"), /submitted.*could not be confirmed.*does not match/);
  assert.equal(f.state.rows[0].name, seed().name);
  await assert.rejects(f.execute("update_routine", { routineId: "inbox-digest", name: "Changed" }, "mutation-once"), /will not be replayed/);
  assert.equal(f.mutations().length, 1);
});

test("transport loss after a real mutation never becomes a false success or automatic retry", async () => {
  const f = fixture({ override: async (method, args, state) => { if (method === "setAgentAutomationEnabled") { state.rows[0].isEnabled = args.isEnabled; throw new Error("RPC connection closed after write"); } } });
  await assert.rejects(f.execute("pause_routine", { routineId: "inbox-digest" }, "lost-rpc"), /submitted.*could not be confirmed.*RPC connection closed/);
  assert.equal(f.state.rows[0].isEnabled, false);
  await assert.rejects(f.execute("pause_routine", { routineId: "inbox-digest" }, "lost-rpc"), /will not be replayed/);
  assert.equal((await f.execute("list_routines")).routines[0].isEnabled, false);
  assert.equal(f.mutations().length, 1);
});

test("ambiguous concurrent creations cannot be claimed as this request's saved routine", async () => {
  const f = fixture({ rows: [], override: async (method, args, state) => { if (method === "createAgentAutomation") { state.rows.push({ id: "one", ...clone(args.spec) }, { id: "two", ...clone(args.spec) }); return { handled: true, value: clone(state.rows) }; } } });
  await assert.rejects(f.execute("create_routine", { name: "News", prompt: "Report news.", trigger: { type: "cron", schedule: "@daily" } }), /could not be confirmed.*exactly one newly saved/);
  assert.equal(f.state.rows.length, 2);
  assert.equal(f.mutations().length, 1);
});

test("account/roster admission is checked after review and blocks a stale authorized mutation", async () => {
  let allowed = true;
  const f = fixture({ assertAgentAccess: () => { if (!allowed) throw new Error("Account changed or bot left roster"); }, review: async () => { allowed = false; return true; } });
  await assert.rejects(f.execute("delete_routine", { routineId: "inbox-digest" }), /Account changed/);
  assert.equal(f.mutations().length, 0);
  assert.deepEqual(f.state.rows, [seed()]);
});

test("cancelling an open review prevents mutation even if a late dialog returns approval", async () => {
  const controller = new AbortController();
  const started = deferred();
  const approval = deferred();
  const f = fixture({ signal: controller.signal, review: async () => { started.resolve(); return approval.promise; } });
  const pending = f.execute("delete_routine", { routineId: "inbox-digest" });
  const stopped = assert.rejects(pending, /User stopped the turn/);
  await started.promise;
  controller.abort(new Error("User stopped the turn"));
  await stopped;
  approval.resolve(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.mutations().length, 0);
  assert.deepEqual(f.state.rows, [seed()]);
});

test("host discovery failure remains an error and never invents an empty saved list", async () => {
  for (const value of [undefined, {}, [seed(), seed()]]) {
    const f = fixture({ override: async () => ({ handled: true, value }) });
    await assert.rejects(f.execute("list_routines"), /saved routine list|ambiguous duplicate/);
    assert.equal(f.mutations().length, 0);
  }
});
