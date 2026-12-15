import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const at = Date.parse("2026-10-05T18:00:00Z");
const debounce = { name: "routed-learning-fixture", wrap: fn => Object.assign(fn, { dispose() {} }) };
let temporary, runtime;
before(async () => {
  temporary = await mkdtemp(path.join(os.tmpdir(), "grok-routed-learning-"));
  const outfile = path.join(temporary, "learning.mjs");
  await build({ stdin: { contents: [
    'export { createRoutedLearningService, routedLearningContainsCredentials } from "./source/host/routed-learning-service.ts";',
    'export { MemoryService, FileMemoryStore, memoryIdFor } from "./source/host/extensions/memory/memory-service.ts";',
    'export { FileWorkflowStore } from "./source/host/workflows/workflow-store.ts";',
    'export { parseRoutedLearningState } from "./source/shared/routed-learning.ts";',
  ].join("\n"), resolveDir: root, sourcefile: "routed-learning-fixture.ts" }, outfile, bundle: true, platform: "node", format: "esm", target: "node22", logLevel: "silent" });
  runtime = await import(pathToFileURL(outfile).href);
});
after(async () => { if (temporary) await rm(temporary, { recursive: true, force: true }); });

async function fixture() {
  const directory = await mkdtemp(path.join(temporary, "state-"));
  const ids = ["bot-a", "bot-b", "group-ab"];
  await mkdir(path.join(directory, "agents"), { recursive: true });
  for (const id of ids) await mkdir(path.join(directory, "agents", id));
  const memory = new runtime.MemoryService({ sandRoot: directory, agentsRootDir: path.join(directory, "agents"), debounce });
  const store = id => new runtime.FileWorkflowStore(path.join(directory, "agents", id), path.join(directory, "workflows"));
  const manager = {
    async listAgents() { return ids.map(id => ({ id, name: id, isGroup: id.startsWith("group"), memberIds: id.startsWith("group") ? ["bot-a", "bot-b"] : undefined })); },
    async getAgentWorkflows(id) { return store(id).listAll(); },
    async createAgentWorkflow(id, spec) { store(id).create(spec); return store(id).listAll(); },
    async updateAgentWorkflow(id, workflowId, spec) { store(id).update(workflowId, spec); return store(id).listAll(); },
    async deleteAgentWorkflow(id, workflowId) { store(id).remove(workflowId); return store(id).listAll(); },
  };
  const service = runtime.createRoutedLearningService({ memory, manager, now: () => at });
  const mutate = (operation, id = "bot-a") => service.mutate({ id, operation });
  const apply = async ({ id = "bot-a", snapshot, memories = [], workflows = [], evidence = [{ id: "u1", role: "user", content: "I prefer concise replies and the completed report process should be reusable." }] }) => {
    const prepared = snapshot ?? (await service.prepare({ id })).snapshot;
    return service.apply({ id, snapshot: prepared, memories, workflows, evidence });
  };
  return { directory, ids, memory, manager, service, store, mutate, apply };
}

test("explicit origins and deletion tombstones survive with native dreaming disabled", async () => {
  const f = await fixture();
  let state = await f.mutate({ action: "remember", content: "Use concise replies.", kind: "profile" });
  assert.equal(state.memories[0].origin, "explicit");
  const explicit = state.memories[0];
  const refused = await f.apply({ memories: [{ action: "update", id: explicit.id, content: "Use long replies.", kind: "profile", sourceEvidenceIds: ["u1"] }] });
  assert.equal(refused.outcome, "invalid");
  await f.mutate({ action: "forget", memoryId: explicit.id, expectedContent: explicit.content });
  const staleFact = await f.apply({ memories: [{ action: "create", content: explicit.content, kind: "profile", sourceEvidenceIds: ["u1"] }] });
  assert.equal(staleFact.outcome, "committed");
  assert.equal(staleFact.state.memories.length, 0, "A cited proposal cannot revive a directly forgotten memory");
  state = await f.mutate({ action: "remember", content: explicit.content });
  assert.equal(state.memories[0].origin, "explicit", "Only a direct remember operation clears the tombstone");
});

test("private bot memories stay out of group context, while native user and joined project shards are shared", async () => {
  const f = await fixture();
  await mkdir(path.join(f.directory, "projects", "shared"), { recursive: true });
  for (const id of ["bot-a", "group-ab"]) await writeFile(path.join(f.directory, "agents", id, "projects.json"), JSON.stringify({ projects: ["shared"] }));
  await f.mutate({ action: "remember", content: "Private personal note." });
  await f.mutate({ action: "remember", content: "The user's timezone is New York.", scope: "user" });
  await f.mutate({ action: "remember", content: "The project delivery is Tuesday.", scope: "project", project: "shared" });
  const state = await f.service.getState({ id: "group-ab" });
  assert.equal(state.memories.some(memory => memory.content === "Private personal note."), false);
  assert.equal(state.memories.filter(memory => memory.agentId === "bot-a").length, 2);
  assert.deepEqual(state.projects, ["shared"]);
  const shared = state.memories.find(memory => memory.scope === "user");
  await f.mutate({ action: "correct_memory", memoryId: shared.id, agentId: shared.agentId, scope: "user", expectedContent: shared.content, content: "The user's timezone is Eastern." }, "group-ab");
  assert.equal((await f.service.getState({ id: "bot-a" })).memories.find(memory => memory.scope === "user").content, "The user's timezone is Eastern.");
  await assert.rejects(f.mutate({ action: "remember", scope: "project", project: "unjoined", content: "Forbidden." }), /Join the project/);
  await assert.rejects(f.mutate({ action: "forget", scope: "agent", agentId: "bot-a", memoryId: runtime.memoryIdFor("Private personal note."), expectedContent: "Private personal note." }, "group-ab"), /private memory/);
  await assert.rejects(f.service.getState({ id: "../bot-a" }), /valid existing assistant/);
  await assert.rejects(f.service.getState({ id: "missing-bot" }), /no longer accessible/);
});

test("stale content, snapshots, and pinned learned facts are protected across service instances", async () => {
  const f = await fixture();
  const learned = await f.apply({ memories: [{ action: "create", content: "Use concise replies.", kind: "profile", sourceEvidenceIds: ["u1"] }] });
  assert.equal(learned.outcome, "committed");
  assert.equal(learned.state.memories[0].origin, "synthesis");
  assert.deepEqual(learned.state.memories[0].sourceEvidenceIds, ["u1"]);
  const prepared = await f.service.prepare({ id: "bot-a" });
  const memory = learned.state.memories[0];
  await f.mutate({ action: "pin_memory", memoryId: memory.id, expectedContent: memory.content, pinned: true });
  const restarted = runtime.createRoutedLearningService({ memory: f.memory, manager: f.manager, now: () => at });
  assert.equal((await restarted.getState({ id: "bot-a" })).memories[0].pinned, true);
  assert.equal((await f.apply({ snapshot: prepared.snapshot, memories: [{ action: "remove", id: memory.id, sourceEvidenceIds: ["u1"] }] })).outcome, "stale");
  assert.equal((await f.apply({ memories: [{ action: "remove", id: memory.id, sourceEvidenceIds: ["u1"] }] })).outcome, "invalid");
  await assert.rejects(f.mutate({ action: "correct_memory", memoryId: memory.id, expectedContent: "old wording", content: "Different." }), /content changed/);
  await f.mutate({ action: "set_learning", automaticLearning: false });
  assert.equal((await f.apply({ memories: [] })).outcome, "disabled");
  assert.equal((await restarted.getState({ id: "bot-a" })).settings.automaticLearning, false);
});

test("native synthesis validates the complete batch and rereads fact line positions", async () => {
  const f = await fixture(), store = f.memory.storeForAgent("bot-a");
  const first = store.prepareSynthesis();
  assert.equal(store.applySynthesis(first, [
    { action: "create", content: "First dated fact.", kind: "log" },
    { action: "create", content: "Second dated fact.", kind: "log" },
    { action: "create", content: "Third dated fact.", kind: "log" },
  ], at), "committed");
  let snapshot = store.prepareSynthesis();
  const firstId = runtime.memoryIdFor("First dated fact."), secondId = runtime.memoryIdFor("Second dated fact.");
  assert.equal(store.applySynthesis(snapshot, [{ action: "remove", id: firstId }, { action: "remove", id: "missing" }], at), "invalid");
  assert.equal(store.listMemories().length, 3, "An invalid later change cannot partially remove earlier facts");
  snapshot = store.prepareSynthesis();
  assert.equal(store.applySynthesis(snapshot, [{ action: "remove", id: firstId }, { action: "remove", id: secondId }], at), "committed");
  assert.deepEqual(store.listMemories().map(memory => memory.content), ["Third dated fact."]);
});

test("automatic skills remain scoped to their original bot through native list and direct get", async () => {
  const f = await fixture();
  const applied = await f.apply({ workflows: [{ action: "create", name: "Prepare report", description: "Reuse the completed report method.", body: "Read the approved source. Summarize it. Ask for review before sending externally.", sourceEvidenceIds: ["u1"] }] });
  assert.equal(applied.outcome, "committed");
  const workflow = applied.state.workflows.find(workflow => workflow.name === "Prepare report");
  assert.equal(workflow.origin, "learned");
  assert.equal(workflow.creatorAgentId, "bot-a");
  assert.equal((await f.service.getState({ id: "group-ab" })).workflows.some(value => value.id === workflow.id), false);
  assert.equal(f.store("bot-b").get(workflow.id), null);
  assert.equal(f.store("bot-b").remove(workflow.id), false);
  f.ids.push("future-bot"); await mkdir(path.join(f.directory, "agents", "future-bot"));
  assert.equal(f.store("future-bot").listAll().some(value => value.id === workflow.id), false);
  await f.service.recordWorkflowUse({ id: "bot-a", workflowId: workflow.id, entryId: "turn-one" });
  await f.service.recordWorkflowUse({ id: "bot-a", workflowId: workflow.id, entryId: "turn-one" });
  assert.equal((await f.service.getState({ id: "bot-a" })).workflows.find(value => value.id === workflow.id).useCount, 1);
  await f.mutate({ action: "save_workflow", name: "Shared explicit recipe", body: "Ask the user which destination to use." });
  assert.equal((await f.service.getState({ id: "group-ab" })).workflows.some(value => value.name === "Shared explicit recipe"), true);
});

test("archive and restore retain exact workflow id and helper directory contents", async () => {
  const f = await fixture();
  let state = await f.mutate({ action: "save_workflow", name: "Prepare report", body: "Read approved source and summarize it." });
  const workflow = state.workflows.find(workflow => workflow.name === "Prepare report");
  const folder = path.join(f.directory, "workflows", workflow.id);
  await mkdir(path.join(folder, "helpers"));
  await writeFile(path.join(folder, "helpers", "format.py"), "print('preserved')\n");
  await f.mutate({ action: "pin_workflow", workflowId: workflow.id, expectedBody: workflow.body, pinned: true });
  state = await f.mutate({ action: "archive_workflow", workflowId: workflow.id, expectedBody: workflow.body });
  assert.equal(state.workflows.some(value => value.id === workflow.id), false);
  assert.equal(state.archivedWorkflows.find(value => value.id === workflow.id).pinned, true);
  assert.equal((await f.apply({ workflows: [{ action: "create", name: workflow.name, body: workflow.body, sourceEvidenceIds: ["u1"] }] })).outcome, "invalid");
  await assert.rejects(f.mutate({ action: "restore_workflow", workflowId: workflow.id, expectedBody: "stale recipe" }), /content changed/);
  state = await f.mutate({ action: "restore_workflow", workflowId: workflow.id, expectedBody: workflow.body });
  assert.equal(state.workflows.find(value => value.id === workflow.id).body, workflow.body);
  assert.equal(await readFile(path.join(folder, "helpers", "format.py"), "utf8"), "print('preserved')\n");
  assert.equal(state.archivedWorkflows.length, 0);
  const rejected = await f.apply({ workflows: [{ action: "update", id: workflow.id, name: workflow.name, body: "Overwrite explicit workflow.", sourceEvidenceIds: ["u1"] }] });
  assert.equal(rejected.outcome, "invalid");
});

test("credentials, unknown evidence and shared-scope automatic writes are rejected before mutation", async () => {
  const f = await fixture();
  for (const content of ["api_key: sk_test_123456789012345", "Bearer abcdefghijklmnop", "https://example.com/?access_token=abc", "-----BEGIN PRIVATE KEY-----"]) {
    await assert.rejects(f.mutate({ action: "remember", content }), /credentials/);
    assert.equal((await f.apply({ memories: [{ action: "create", content, kind: "profile", sourceEvidenceIds: ["u1"] }] })).outcome, "invalid");
  }
  assert.equal(runtime.routedLearningContainsCredentials("Ask for authorization before sending. Keep a small token budget."), false);
  assert.equal((await f.apply({ memories: [{ action: "create", content: "Unsupported fact.", kind: "profile", sourceEvidenceIds: ["not-issued"] }] })).outcome, "invalid");
  assert.equal((await f.apply({ memories: [{ action: "create", scope: "user", content: "Cross-bot inferred preference.", kind: "profile", sourceEvidenceIds: ["u1"] }] })).outcome, "invalid");
  const state = await f.service.getState({ id: "bot-a" });
  assert.equal(state.memories.length, 0);
  assert.deepEqual(runtime.parseRoutedLearningState(state), state);
  assert.equal(runtime.parseRoutedLearningState({ ...state, memories: [{ id: "forged" }] }), null);
});

test("installed entries and duplicate procedural proposals cannot be overwritten or partially committed", async () => {
  const f = await fixture();
  const originalList = f.manager.getAgentWorkflows;
  const installed = { id: "managed-recipe", name: "Managed recipe", description: "Installed skill", body: "Use the installed procedure.", source: "managed", isEnabledForAgent: true, createdAt: at, helperScripts: [], filePath: path.join(f.directory, "managed", "SKILL.md") };
  f.manager.getAgentWorkflows = async id => [...await originalList(id), installed];
  await assert.rejects(f.mutate({ action: "save_workflow", workflowId: installed.id, name: "Changed", body: "Overwrite.", expectedBody: installed.body }), /Installed skills/);
  await assert.rejects(f.mutate({ action: "archive_workflow", workflowId: installed.id, expectedBody: installed.body }), /Installed skills/);
  const invalid = await f.apply({
    memories: [{ action: "create", content: "This must not partly save.", kind: "profile", sourceEvidenceIds: ["u1"] }],
    workflows: [
      { action: "create", name: "Same name", body: "One recipe.", sourceEvidenceIds: ["u1"] },
      { action: "create", name: "Same name", body: "A different recipe.", sourceEvidenceIds: ["u1"] },
    ],
  });
  assert.equal(invalid.outcome, "invalid");
  assert.equal((await f.service.getState({ id: "bot-a" })).memories.length, 0);
});
