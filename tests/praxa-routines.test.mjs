import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

let temporary, module;
before(async () => {
  temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-routines-"));
  const outfile = path.join(temporary, "routines.mjs");
  await build({ stdin: {
    contents: 'export { createPraxaRoutines } from "./source/node-agent-coordinator/praxa-routines.ts"; export { RoutineOccurrencePageSchema } from "@praxa/agent-sdk/contracts";',
    resolveDir: process.cwd(), loader: "ts",
  }, outfile, bundle: true, platform: "node", format: "esm", target: "node22" });
  module = await import(pathToFileURL(outfile).href);
});
after(async () => { await rm(temporary, { recursive: true, force: true }); });

const clone = value => structuredClone(value);
const timestamp = "2026-10-06T10:00:00.000Z";
const future = () => new Date(Date.now() + 86_400_000).toISOString();
const trigger = { kind: "schedule", cadence: "daily", hour: 9, minute: 0, usefulForMinutes: 60 };
const occurrence = (id, state = "completed") => ({ id, routineId: "routine-one", occurredAt: timestamp,
  usefulUntil: timestamp, source: "schedule", state, evidence: {} });

function fixture() {
  const expiry = future(), calls = [], events = [];
  const grant = { id: "grant-one", conversationId: "conversation-one", capabilities: ["routines"],
    actions: ["routines.read"], selectedAccountIds: [], dataScope: { dataScope: ["routine.context"] },
    expiresAt: expiry, revision: 0, usedOperations: 0, createdAt: timestamp };
  const saved = { id: "routine-one", ownerId: "owner-one", productId: "praxa-ios", conversationId: "conversation-one",
    title: "Morning", purpose: "Read the routine context", trigger, timezone: "America/New_York", grantId: grant.id,
    selectedAccountIds: [], attachmentIds: [], dataScope: ["routine.context"],
    notificationPolicy: { delivery: "in_app", categories: ["completion"], urgency: "normal" },
    budget: { maxRunsPerDay: 1, maxConcurrentRuns: 1 }, expiresAt: expiry, status: "active", revision: 0,
    lastCompletedOccurrence: null, nextOccurrence: expiry, createdAt: timestamp, updatedAt: timestamp };
  const client = {
    grants: { get: async () => clone(grant), list: async () => ({ items: [clone(grant)] }),
      create: async input => { calls.push(["grant", clone(input)]); return clone(grant); } },
    routines: {
      get: async () => clone(saved), list: async () => ({ items: [clone(saved)] }),
      create: async input => { calls.push(["create", clone(input)]); return clone(saved); },
      update: async (id, input) => { calls.push(["update", id, clone(input)]);
        assert.equal(input.expectedRevision, saved.revision);
        const { expectedRevision, ...changes } = input;
        Object.assign(saved, changes, { revision: expectedRevision + 1 }); return clone(saved); },
      pause: async (id, input) => { calls.push(["pause", id, clone(input)]);
        assert.equal(input.expectedRevision, saved.revision);
        saved.status = "paused"; saved.revision++; return clone(saved); },
      resume: async (id, input) => { calls.push(["resume", id, clone(input)]);
        assert.equal(input.expectedRevision, saved.revision);
        saved.status = "active"; saved.revision++; return clone(saved); },
      occurrences: async () => ({ items: [], complete: true }),
      run: async (id, input) => { calls.push(["run", id, clone(input)]); return occurrence(`run-${calls.length}`); },
    },
  };
  const options = { client, resolveConversation: async () => ({ conversationId: "conversation-one" }),
    getRoster: () => [{ id: "desktop-chat", conversationId: "conversation-one", entityKind: "chat" }],
    assertCurrent() {}, postEvent: (family, payload) => events.push({ family, payload }) };
  const adapter = module.createPraxaRoutines(options);
  const signal = new AbortController().signal;
  const dispatch = (method, args = {}) => adapter.dispatch(method, args, signal);
  const spec = { name: saved.title, prompt: saved.purpose, trigger: clone(trigger), isEnabled: true,
    cloud: { conversationId: saved.conversationId, grantId: grant.id, timezone: saved.timezone,
      expiresAt: expiry, expectedRevision: 0, intentId: "save-one" } };
  return { adapter, options, client, saved, grant, spec, calls, events, dispatch };
}

test("cloud routine writes require the exact conversation and current grant; edits and pause/resume use saved revisions", async () => {
  const f = fixture(), args = { id: "desktop-chat", automationId: "routine-one" };
  const foreign = clone(f.spec); foreign.cloud.conversationId = "foreign-chat";
  await assert.rejects(f.dispatch("createAgentAutomation", { id: args.id, spec: foreign }), /exact chat/);
  f.grant.revokedAt = timestamp;
  await assert.rejects(f.dispatch("createAgentAutomation", { id: args.id, spec: f.spec }), /standing permission/);
  assert.equal(f.calls.length, 0);
  delete f.grant.revokedAt;
  const created = await f.dispatch("createAgentAutomation", { id: args.id, spec: f.spec });
  assert.equal(created.value[0].cloud.conversationId, "conversation-one");
  assert.deepEqual(created.value[0].trigger, trigger);
  await f.dispatch("setAgentAutomationEnabled", { ...args, isEnabled: false });
  assert.equal(f.calls.find(row => row[0] === "pause")[2].expectedRevision, 0);
  assert.equal(f.events.at(-1).payload.automations[0].isEnabled, false);
  await assert.rejects(f.dispatch("updateAgentAutomation", { ...args, spec: f.spec }), /another device/);
  assert.equal(f.calls.filter(row => row[0] === "update").length, 0);
  f.spec.cloud.expectedRevision = 1; f.spec.prompt = "Updated purpose"; f.spec.isEnabled = false;
  await f.dispatch("updateAgentAutomation", { ...args, spec: f.spec });
  await f.dispatch("setAgentAutomationEnabled", { ...args, isEnabled: true });
  assert.equal(f.calls.find(row => row[0] === "resume")[2].expectedRevision, 2);
  assert.equal(f.events.at(-1).payload.automations[0].prompt, "Updated purpose");
  f.adapter.dispose();
});

test("manual runs reconcile every history page and fence older unresolved work after reconnect", async () => {
  const f = fixture(), reads = [], first = Array.from({ length: 100 }, (_, index) => occurrence(`old-${index}`));
  let older = [occurrence("old-100")];
  f.client.routines.occurrences = async (_id, query) => {
    reads.push(query.cursor);
    return query.cursor ? { items: clone(older), complete: true }
      : { items: clone(first), complete: false, nextCursor: "older" };
  };
  const args = { id: "desktop-chat", automationId: "routine-one" };
  await f.dispatch("runAgentAutomationNow", args);
  assert.ok(reads.includes("older")); assert.equal(f.calls.filter(row => row[0] === "run").length, 1);
  f.adapter.dispose();
  older = [occurrence("unfinished", "outcome_unknown")];
  const reconnected = module.createPraxaRoutines(f.options);
  await assert.rejects(reconnected.dispatch("runAgentAutomationNow", args, new AbortController().signal), /unfinished.*outcome unknown/);
  assert.equal(f.calls.filter(row => row[0] === "run").length, 1);
  reconnected.dispose();
});

test("a modern full terminal page permits a run while legacy truncated history remains fenced", async () => {
  const f = fixture(), rows = Array.from({ length: 100 }, (_, index) => occurrence(`old-${index}`));
  const args = { id: "desktop-chat", automationId: "routine-one" };
  f.client.routines.occurrences = async () => module.RoutineOccurrencePageSchema.parse({ items: rows });
  await assert.rejects(f.dispatch("runAgentAutomationNow", args), /incomplete run history/);
  assert.equal(f.calls.length, 0);
  f.client.routines.occurrences = async () => module.RoutineOccurrencePageSchema.parse({ items: rows, complete: true });
  await f.dispatch("runAgentAutomationNow", args);
  assert.equal(f.calls.filter(row => row[0] === "run").length, 1);
  f.adapter.dispose();
});

test("an ambiguous run response retries the same cloud identity until its occurrence is terminal", async () => {
  const f = fixture(), keys = []; let history = [];
  f.client.routines.occurrences = async () => ({ items: clone(history), complete: true });
  f.client.routines.run = async (_id, input) => {
    keys.push(input.idempotencyKey);
    if (keys.length === 1) throw new Error("response lost");
    const result = occurrence(keys.length === 2 ? "in-flight" : "next-run", "admitted");
    history = [result]; return clone(result);
  };
  const args = { id: "desktop-chat", automationId: "routine-one" };
  await assert.rejects(f.dispatch("runAgentAutomationNow", args), /response lost/);
  await f.dispatch("runAgentAutomationNow", args);
  assert.equal(keys[0], keys[1]);
  history[0].state = "completed";
  await f.dispatch("runAgentAutomationNow", args);
  assert.notEqual(keys[1], keys[2]);
  f.adapter.dispose();
});
