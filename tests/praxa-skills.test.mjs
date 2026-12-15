import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

let temporary, module;
before(async () => {
  temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-skills-"));
  const outfile = path.join(temporary, "skills.mjs");
  await build({ stdin: { contents: `
    export { createPraxaSkills, projectPraxaSkill } from "./source/node-agent-coordinator/praxa-skills.ts";
    export { projectWorkflowSuggestions } from "./frontend/src/recovered/features/conversation/workspace/editor-suggestion-provider.ts";
    export { pluginPrivateSkillsFromCoordinator } from "./frontend/src/recovered/features/plugins/overlay/model.ts";
    export { resolveComposerReferenceContext } from "./source/node-agent-coordinator/composer-reference-context.ts";
  `, resolveDir: process.cwd(), loader: "ts" }, outfile, bundle: true, platform: "node", format: "esm", target: "node22", logLevel: "silent" });
  module = await import(pathToFileURL(outfile).href);
});
after(async () => { await rm(temporary, { recursive: true, force: true }); });

function fixture() {
  const timestamp = "2026-10-06T10:00:00.000Z", digest = "a".repeat(64), calls = [];
  const procedure = { id: "recipe-one", userId: "owner-one", productId: "praxa-ios", name: "edit-copy",
    description: "Edit existing page copy", instructions: "Read the requested page and edit only the selected copy.",
    audience: { kind: "personal" }, taskScopes: [], version: 2, revision: 4, status: "active", allowedActions: [],
    originKind: "imported", plugin: { id: "plugin-one", revision: 2, contentDigest: digest },
    origins: [{ kind: "user", id: "owner-one", observedAt: timestamp }],
    claimEvidence: [{ kind: "user", id: "owner-one", observedAt: timestamp }], createdAt: timestamp, updatedAt: timestamp };
  const reference = { id: procedure.id, name: procedure.name, description: procedure.description, version: 2, revision: 4 };
  const plugin = { id: "plugin-one", userId: procedure.userId, productId: procedure.productId, revision: 7,
    name: "copy-tools", version: "1.0.0", source: { id: "local-import" }, sourceLabel: "local-import", enabled: true,
    contentDigest: digest, dependencies: [], procedures: [reference], capabilityNotes: [], createdAt: timestamp, updatedAt: timestamp };
  const state = { current: true, catalog: async () => ({ items: [structuredClone(plugin)] }),
    body: async () => structuredClone(procedure) };
  const client = { plugins: { list: async (query, request) => {
    calls.push(["plugins", query, request.signal]); return state.catalog(query);
  } }, procedures: { get: async (id, request) => {
    calls.push(["procedure", id, request.signal]); return state.body(id);
  } } };
  const adapter = module.createPraxaSkills({ client, userId: procedure.userId,
    resolveContext: async (id, signal) => {
      calls.push(["scope", id, signal]);
      if (!["owned-chat", "owned-profile"].includes(id)) throw new Error("Unknown owned profile or chat");
      return { productId: "praxa-ios", ...(id === "owned-chat" ? { conversationId: "chat-one" } : {}) };
    }, assertCurrent: () => { if (!state.current) throw new Error("Account epoch changed"); } });
  const signal = new AbortController().signal;
  const read = (id = "owned-chat") => adapter.dispatch("getAgentWorkflows", { id }, signal);
  return { state, adapter, read, plugin, procedure, calls, signal };
}

test("owned installed recipes reach the composer and read-only Skills UI with their real body and canonical IDs", async () => {
  const f = fixture();
  const excluded = [ { ...f.plugin, id: "disabled", enabled: false },
    { ...f.plugin, id: "foreign-owner", userId: "other-owner" },
    { ...f.plugin, id: "foreign-product", productId: "other-product" },
    { ...f.plugin, id: "unavailable", unavailableReason: "Required plugin is disabled" } ];
  f.state.catalog = async query => query.cursor ? { items: excluded }
    : { items: [structuredClone(f.plugin)], nextCursor: "more" };
  const { value: workflows } = await f.read("owned-profile");
  assert.equal(workflows.length, 1);
  const skill = workflows[0];
  assert.equal(skill.id, f.procedure.id); assert.equal(skill.pluginId, f.plugin.id);
  assert.equal(skill.body, f.procedure.instructions);
  assert.equal(skill.revision, f.procedure.revision); assert.equal(skill.version, f.procedure.version);
  assert.equal(skill.pluginRevision, 7); assert.equal(skill.pluginContentRevision, 2);
  for (const invented of ["filePath", "helperScripts", "runs", "publishedByCurrentUser"]) assert.equal(invented in skill, false);
  assert.deepEqual(f.calls.filter(row => row[0] === "procedure").map(row => row[1]), [f.procedure.id]);
  assert.equal(module.projectWorkflowSuggestions(workflows)[0].insert.id, f.procedure.id);
  const privateSkills = module.pluginPrivateSkillsFromCoordinator(workflows);
  assert.equal(privateSkills[0].body, f.procedure.instructions); assert.equal(privateSkills[0].source, "managed");
  const context = await module.resolveComposerReferenceContext({ agentId: "owned-chat", tools: [],
    richText: JSON.stringify({ type: "doc", content: [{ type: "workflowReference", attrs: { id: skill.id, label: skill.name } }] }),
    dispatchRemote: async (method, args) => (await f.adapter.dispatch(method, args, f.signal)).value });
  assert.ok(context.includes(f.procedure.instructions));
  const reads = f.calls.length;
  assert.deepEqual(await f.adapter.dispatch("updateAgentWorkflow", { id: "owned-chat" }, f.signal), { handled: false });
  assert.equal(f.calls.length, reads);
  await assert.rejects(f.read("unknown-chat"), /Unknown owned/);
  assert.equal(f.calls.filter(row => row[0] === "procedure").length, 2);
  for (const changes of [{ userId: "other-owner" }, { productId: "other-product" }, { conversationId: "other-chat" },
    { status: "disabled" }, { originKind: "learned" }, { audience: { kind: "conversation", id: "other-chat" } }]) {
    f.state.body = async () => ({ ...structuredClone(f.procedure), ...changes });
    assert.deepEqual((await f.read()).value, []);
  }
});

test("changed versions, catalog failures and account cancellation cannot publish selectable stale recipes", async () => {
  const f = fixture();
  for (const changes of [{ revision: 5 }, { version: 3 },
    { plugin: { ...f.procedure.plugin, contentDigest: "b".repeat(64) } }]) {
    f.state.body = async () => ({ ...structuredClone(f.procedure), ...changes });
    await assert.rejects(f.read(), /skills changed while loading/);
  }
  f.state.catalog = async () => { throw new Error("Public plugin catalog is unavailable"); };
  await assert.rejects(f.read(), /Public plugin catalog is unavailable/);
  f.state.catalog = async () => ({ items: [structuredClone(f.plugin)] });
  f.state.body = async () => { throw new Error("Public recipe reader is unavailable"); };
  await assert.rejects(f.read(), /Public recipe reader is unavailable/);
  f.state.catalog = async () => ({ items: [], nextCursor: "repeated" });
  await assert.rejects(f.read(), /catalog could not finish loading/);
  f.state.catalog = async () => ({ items: [structuredClone(f.plugin)] });
  const pending = Promise.withResolvers();
  f.state.body = () => pending.promise;
  const read = f.read();
  await new Promise(resolve => setImmediate(resolve));
  f.state.current = false; pending.resolve(structuredClone(f.procedure));
  await assert.rejects(read, /Account epoch changed/);
  f.state.current = true;
  const abort = new AbortController(); abort.abort();
  const reads = f.calls.length;
  await assert.rejects(f.adapter.dispatch("getAgentWorkflows", { id: "owned-chat" }, abort.signal), { name: "AbortError" });
  f.adapter.dispose(); await assert.rejects(f.read(), /account was closed/);
  assert.equal(f.calls.length, reads);
});
