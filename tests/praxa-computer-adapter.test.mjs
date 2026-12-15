import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const require = createRequire(import.meta.url);
const sdkContracts = process.env.PRAXA_AGENT_SDK_SOURCE
  ? resolve(process.env.PRAXA_AGENT_SDK_SOURCE, "src/contracts.ts")
  : require.resolve("@praxa/agent-sdk/contracts");
const bundled = await build({
  entryPoints: [fileURLToPath(new URL("../source/electron-main/box/praxa-computer.ts", import.meta.url))],
  bundle: true, write: false, platform: "node", format: "esm", target: "node22",
  alias: { "@praxa/agent-sdk/contracts": sdkContracts },
});
const { createPraxaComputerAdapter, praxaWorkspacePath } = await import(
  `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].contents).toString("base64")}`);

const computer = { id: "computer-one", state: "running", generation: "generation-one", revision: 1,
  browserAvailable: true, desktopAvailable: true, updatedAt: "2026-10-06T10:00:00Z" };
const resource = { kind: "computer", id: computer.id, generation: computer.generation, revision: computer.revision };
const context = { idempotencyKey: "retained-computer-key", conversationId: "shared-conversation" };
const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
const artifact = { id: "artifact-one", name: "screen.jpg", mediaType: "image/jpeg", size: bytes.length,
  sha256: createHash("sha256").update(bytes).digest("hex"), createdAt: "2026-10-06T10:00:00Z", state: "available" };
const operation = { id: "operation-one", capability: "computer", action: "desktop", state: "completed", resource,
  result: { value: { status: "completed", frameId: "frame-one", width: 2, height: 2, artifact } } };
const image = (body = bytes) => new Response(body, { headers: { "content-type": "image/jpeg" } });

function fixture(overrides = {}) {
  const state = { session: { userId: "user-one", epoch: 1 }, calls: [], operation };
  const client = { computer: {
    get: async () => computer,
    wake: async () => { state.calls.push("wake"); return computer; },
    takeover: async (...args) => { state.calls.push(["takeover", ...args]); return state.operation; },
    input: async (...args) => { state.calls.push(["input", ...args]); return state.operation; },
    resume: async (...args) => { state.calls.push(["resume", ...args]); return state.operation; },
    view: async (...args) => { state.calls.push(["view", ...args]); return new Response(bytes, { headers: {
      "content-type": "image/jpeg", "x-praxa-width": "2", "x-praxa-height": "2" } }); },
  }, operations: {
    get: async (...args) => { state.calls.push(["operation", ...args]); return state.operation; },
    execute: async (...args) => { state.calls.push(["execute", ...args]); return state.operation; },
  }, artifacts: { download: async (...args) => { state.calls.push(["download", ...args]); return image(); } } };
  overrides.configure?.(client, state);
  const adapter = createPraxaComputerAdapter({ getSession: () => state.session,
    getClient: (userId) => { assert.equal(userId, state.session.userId); return client; } });
  return { state, adapter };
}

test("workspace operations retain the exact idempotency key and canonical resource", async () => {
  const { adapter, state } = fixture();
  state.operation = { ...operation, state: "waiting_for_approval" };
  const result = await adapter.dispatch("executePraxaComputerAction", {
    computer, context, action: "writeFile", input: { path: "plans/task.txt", content: "Shared workspace" } });
  assert.equal(result.state, "waiting_for_approval");
  assert.equal(state.calls.length, 1);
  assert.deepEqual(state.calls[0][1], { ...context, resource, capability: "computer", action: "writeFile",
    arguments: { path: "/workspace/plans/task.txt", content: "Shared workspace", encoding: "utf8" } });
  await assert.rejects(adapter.dispatch("executePraxaComputerAction", {
    computer, context, action: "readFile", input: { path: "../../secret" } }), /inside your Praxa Computer workspace/);
  assert.equal(state.calls.length, 1);
  assert.equal(praxaWorkspacePath("/workspace/a/../b"), "/workspace/b");
});

test("account epoch changes fence results even when an in-flight SDK ignores cancellation", async () => {
  let resolveGet;
  const pending = new Promise(resolve => { resolveGet = resolve; });
  const { adapter, state } = fixture({ configure: client => { client.computer.get = () => pending; } });
  const request = adapter.dispatch("getPraxaComputerStatus");
  state.session = { userId: "user-one", epoch: 2 };
  resolveGet(computer);
  await assert.rejects(request, /account changed/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(adapter.dispatch("wakePraxaComputer", {}, controller.signal), /abort/i);
  assert.equal(state.calls.length, 0);
});

test("uncertain execution failures do not repeat the external action", async () => {
  const { adapter, state } = fixture({ configure: (client, state) => {
    client.operations.execute = async request => { state.calls.push(request); throw new Error("transport unavailable"); };
  } });
  await assert.rejects(adapter.dispatch("navigatePraxaComputer", { computer, context, url: "https://example.com/" }), /transport unavailable/);
  assert.equal(state.calls.length, 1);
  assert.equal(state.calls[0].idempotencyKey, context.idempotencyKey);
});

test("known Computer reconciliation observes only the original scoped operation", async () => {
  const original = { ...operation, ...context, state: "needs_reconciliation", revision: 2,
    actionFingerprint: "original-action", snapshotFingerprint: "original-snapshot" };
  const args = { computer, operation: original };
  const setup = (change = () => {}) => fixture({ configure: (client, state) => {
    state.operation = original;
    client.computer.get = async () => { state.calls.push(["computer"]); return computer; };
    client.operations.reconcile = async id => {
      state.calls.push(["reconcile", id]);
      return { ...original, revision: 3, state: "completed" };
    };
    change(client, state);
  } });
  const successful = setup();
  assert.equal((await successful.adapter.dispatch("reconcilePraxaComputerOperation", args)).state, "completed");
  assert.deepEqual(successful.state.calls.map(call => call[0]), ["operation", "computer", "reconcile", "computer"]);
  assert.equal(successful.state.calls[2][1], original.id);

  const unknown = setup(client => {
    client.operations.reconcile = async id => {
      unknown.state.calls.push(["reconcile", id]);
      return { ...original, state: "outcome_unknown", revision: 3 };
    };
  });
  assert.equal((await unknown.adapter.dispatch("reconcilePraxaComputerOperation", args)).state, "outcome_unknown");
  assert.equal(unknown.state.calls.some(call => ["execute", "download"].includes(call[0])), false);

  for (const state of ["completed", "running", "waiting_for_approval", "failed"]) {
    const settled = setup((_client, saved) => { saved.operation = { ...original, state }; });
    assert.equal((await settled.adapter.dispatch("reconcilePraxaComputerOperation", args)).state, state);
    assert.deepEqual(settled.state.calls.map(call => call[0]), ["operation"]);
  }
  const changedScope = setup((_client, state) => { state.operation = { ...original, actionFingerprint: "another-action" }; });
  await assert.rejects(changedScope.adapter.dispatch("reconcilePraxaComputerOperation", args), /does not match/);
  assert.deepEqual(changedScope.state.calls.map(call => call[0]), ["operation"]);

  const changedGeneration = setup(client => { client.computer.get = async () => ({ ...computer, generation: "replacement" }); });
  await assert.rejects(changedGeneration.adapter.dispatch("reconcilePraxaComputerOperation", args), /different Computer generation/);
  assert.equal(changedGeneration.state.calls.some(call => call[0] === "reconcile"), false);

  const changedAccount = setup((client, state) => {
    client.computer.get = async () => { state.session = { userId: "user-two", epoch: 2 }; return computer; };
  });
  await assert.rejects(changedAccount.adapter.dispatch("reconcilePraxaComputerOperation", args), /account changed/);
  assert.equal(changedAccount.state.calls.some(call => call[0] === "reconcile"), false);

  const foreignResult = setup(client => {
    client.operations.reconcile = async () => ({ ...original, id: "another-operation", state: "completed" });
  });
  await assert.rejects(foreignResult.adapter.dispatch("reconcilePraxaComputerOperation", args), /does not match/);
  const replacedDuringRead = setup(client => {
    client.operations.reconcile = async () => {
      client.computer.get = async () => ({ ...computer, generation: "replacement" });
      return { ...original, state: "completed" };
    };
  });
  await assert.rejects(replacedDuringRead.adapter.dispatch("reconcilePraxaComputerOperation", args), /different Computer generation/);
});

test("native Computer reconciliation retains the original submission and server generation fence", async () => {
  const { resource: _resource, ...withoutResource } = operation;
  const original = { ...withoutResource, ...context, submissionId: "original-submission", state: "needs_reconciliation",
    revision: 2, actionFingerprint: "native-action", snapshotFingerprint: "native-snapshot" };
  const args = { computer, operation: original };
  const setup = (change = () => {}) => fixture({ configure: (client, state) => {
    state.operation = original;
    client.computer.get = async () => { state.calls.push(["computer"]); return computer; };
    client.operations.reconcile = async (...values) => {
      state.calls.push(["reconcile", ...values]);
      return { ...original, state: "completed", revision: 3 };
    };
    change(client, state);
  } });
  const native = setup();
  const read = await native.adapter.dispatch("getPraxaComputerOperation", { operationId: original.id });
  assert.deepEqual(read, original);
  native.state.calls.length = 0;
  const result = await native.adapter.dispatch("reconcilePraxaComputerOperation", args);
  assert.equal(result.state, "completed");
  assert.equal(result.submissionId, original.submissionId);
  assert.equal(Object.hasOwn(result, "resource"), false);
  assert.equal(Object.hasOwn(original, "resource"), false);
  assert.deepEqual(native.state.calls, [["operation", original.id, { signal: undefined }], ["computer"],
    ["reconcile", original.id, { signal: undefined }], ["computer"]]);
  for (const change of [
    value => ({ ...value, conversationId: undefined }), value => ({ ...value, submissionId: undefined }),
    value => ({ ...value, conversationId: "other-chat" }), value => ({ ...value, submissionId: "other-submission" }),
    value => ({ ...value, resource }), value => ({ ...value, capability: "product" }),
    value => ({ ...value, actionFingerprint: "changed" }), value => ({ ...value, approvalId: "other-approval" }),
    value => ({ ...value, resource: { kind: "artifact", id: "other", revision: 1 } }),
  ]) {
    const changed = setup((_client, state) => { state.operation = change(original); });
    await assert.rejects(changed.adapter.dispatch("reconcilePraxaComputerOperation", args), /does not match/);
    assert.deepEqual(changed.state.calls.map(call => call[0]), ["operation"]);
  }
  const missingSource = setup((_client, state) => { state.operation = { ...original, submissionId: undefined }; });
  await assert.rejects(missingSource.adapter.dispatch("reconcilePraxaComputerOperation", { computer, operation: missingSource.state.operation }), /does not match/);
  const serverDenial = new Error("original_runtime_generation_denied");
  const denied = setup((client, state) => {
    client.operations.reconcile = async id => { state.calls.push(["reconcile", id]); throw serverDenial; };
  });
  await assert.rejects(denied.adapter.dispatch("reconcilePraxaComputerOperation", args), error => error === serverDenial);
  assert.deepEqual(denied.state.calls.map(call => call[0]), ["operation", "computer", "reconcile"]);
  const changedComputer = setup(client => { client.computer.get = async () => ({ ...computer, generation: "replacement" }); });
  await assert.rejects(changedComputer.adapter.dispatch("reconcilePraxaComputerOperation", args), /different Computer generation/);
  assert.equal(changedComputer.state.calls.some(call => call[0] === "reconcile"), false);
  const changedSession = setup((client, state) => {
    client.operations.reconcile = async () => { state.session = { userId: "user-two", epoch: 2 }; return original; };
  });
  await assert.rejects(changedSession.adapter.dispatch("reconcilePraxaComputerOperation", args), /account changed/);
});

test("frames require a completed operation on the exact current Computer generation", async () => {
  const { adapter, state } = fixture();
  const args = { computer, operationId: operation.id };
  state.operation = { ...operation, resource: { ...resource, generation: "other-generation" } };
  await assert.rejects(adapter.dispatch("getPraxaComputerFrame", args), /Computer generation/);
  state.operation = { ...operation, state: "outcome_unknown" };
  await assert.rejects(adapter.dispatch("getPraxaComputerFrame", args), /completed operation/);
  assert.equal(state.calls.filter(call => call[0] === "download").length, 0);
  state.operation = operation;
  const frame = await adapter.dispatch("getPraxaComputerFrame", args);
  assert.equal(frame.url, `data:image/jpeg;base64,${bytes.toString("base64")}`);
  assert.equal(frame.frameId, "frame-one");
  assert.equal(frame.private, false);
});

test("public frames must match their saved artifact before projection", async () => {
  const { adapter } = fixture({ configure: client => { client.artifacts.download = async () => image(Buffer.from([1, 2, 3, 4])); } });
  await assert.rejects(adapter.dispatch("getPraxaComputerFrame", { computer, operationId: operation.id }), /saved artifact/);
});

test("private frames require a completed human takeover and unexpired server-issued lease", async () => {
  const { adapter, state } = fixture();
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  state.operation = { ...operation, result: { value: { status: "completed", private: true, leaseId: "lease-one", expiresAt } } };
  const args = { computer, operationId: operation.id };
  await assert.rejects(adapter.dispatch("getPraxaComputerFrame", args), /Take control/);
  assert.equal(state.calls.filter(call => call[0] === "view").length, 0);
  state.operation = { ...state.operation, action: "browserTakeover" };
  const frame = await adapter.dispatch("getPraxaComputerFrame", args);
  assert.equal(frame.private, true);
  assert.equal(frame.leaseId, "lease-one");
  state.operation.result.value.expiresAt = "2026-01-01T00:00:00Z";
  await assert.rejects(adapter.dispatch("getPraxaComputerFrame", args), /Take control/);
  assert.equal(state.calls.filter(call => call[0] === "view").length, 1);
});
