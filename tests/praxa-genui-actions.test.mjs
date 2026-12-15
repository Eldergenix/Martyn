import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test, { after } from "node:test";
import { build } from "esbuild";

const require = createRequire(import.meta.url);
const directory = await mkdtemp(join(tmpdir(), "praxa-genui-action-contract-"));
after(async () => { await rm(directory, { recursive: true, force: true }); });
const output = join(directory, "genui-actions.mjs");
await build({
  stdin: { contents: [
    'export { createPraxaGenUiActions, currentPraxaGenUiSurface } from "./source/node-agent-coordinator/praxa-genui-actions.ts";',
    'export { GenUiSurfaceSchema, OperationSchema, GenUiActionRequestSchema } from "@praxa/agent-sdk/contracts";',
  ].join("\n"), resolveDir: process.cwd(), loader: "ts" },
  bundle: true, outfile: output, platform: "node", format: "esm",
  alias: { "@praxa/agent-sdk/contracts": require.resolve("@praxa/agent-sdk/contracts") },
});
const { createPraxaGenUiActions, currentPraxaGenUiSurface, GenUiSurfaceSchema, OperationSchema,
  GenUiActionRequestSchema } = await import(pathToFileURL(output).href);
const secret = "private-result-and-authority-never-send-to-renderer";
const observedAt = new Date().toISOString();

function taskSurface(overrides = {}) {
  return GenUiSurfaceSchema.parse({ schemaVersion: 1, surfaceId: "surface-one", revision: 3, family: "plan_task",
    data: { taskId: "task-one", title: "Saved task", state: "running", steps: [] },
    sources: [
      { kind: "resource", resourceId: "resource-one", revision: 7, observedAt },
      { kind: "operation", operationId: "operation-one", observedAt },
    ], artifacts: [], actions: [{ actionId: "action-one", kind: "task.cancel", label: "Cancel task",
      operationId: "operation-one", resourceId: "resource-one", resourceRevision: 7, surfaceRevision: 3,
      expiresAt: new Date(Date.now() + 600_000).toISOString() }], ...overrides });
}

function message(surface, overrides = {}) {
  return { id: "message-one", role: "assistant", display: "visible",
    parts: [{ type: "data-praxa.genui", data: [surface] }], ...overrides };
}

function fixture() {
  const state = { current: true, calls: [], surface: taskSurface(),
    address: { agentId: "agent-one", productId: "product-one", conversationId: "conversation-one",
      kind: "direct", desktopId: "desktop-one", participants: [] },
    original: OperationSchema.parse({ id: "operation-one", conversationId: "conversation-one",
      capability: "task", action: "run", state: "completed", revision: 4,
      actionFingerprint: "original-action", idempotencyKey: "original-task-key", grantId: secret,
      selectedAccountId: "private-account", accountRevision: 2, result: { secret } }),
    result: OperationSchema.parse({ id: "cancel-operation", conversationId: "conversation-one",
      capability: "task", action: "cancel", state: "waiting_for_approval", revision: 1,
      actionFingerprint: "cancel-action", approvalId: "approval-one", grantId: secret,
      selectedAccountId: "private-account", accountRevision: 2, result: { secret } }),
  };
  const client = {
    operations: { get: async (id, options) => {
      assert.ok(options.signal instanceof AbortSignal);
      state.calls.push(["operation.get", id]); return structuredClone(state.original);
    } },
    actions: { invoke: async (raw, options) => {
      assert.ok(options.signal instanceof AbortSignal);
      const input = GenUiActionRequestSchema.parse(raw);
      state.calls.push(["invoke", input]); return structuredClone(state.result);
    } },
  };
  const actions = createPraxaGenUiActions({ client, productId: "product-one",
    resolveConversation: async (id, signal) => {
      assert.equal(id, "desktop-one"); assert.ok(signal instanceof AbortSignal);
      state.calls.push(["resolve", id]); return structuredClone(state.address);
    },
    readSurface: async (address, id, signal) => {
      assert.ok(signal instanceof AbortSignal);
      state.calls.push(["readSurface", address.conversationId, id]); return structuredClone(state.surface);
    },
    assertCurrent: () => { if (!state.current) throw new Error("The account changed."); },
  });
  const args = { agentId: "desktop-one", surfaceId: "surface-one", surfaceRevision: 3,
    actionId: "action-one", idempotencyKey: "exact-renderer-click-key" };
  const dispatch = (raw = args, signal = new AbortController().signal) => actions.dispatch("invokePraxaGenUiAction", raw, signal);
  return { state, client, actions, args, dispatch };
}

test("only visible assistant SDK data parts supply the latest authoritative surface", () => {
  const surface = taskSurface();
  const newer = taskSurface({ revision: 4, actions: [], data: { ...surface.data, title: "Updated saved task" } });
  const invalid = { ...surface, schemaVersion: 99 };
  const sources = [{ agentId: "agent-one", messages: [
    message(surface, { role: "user" }), message(surface, { display: "hidden" }),
    message(surface, { parts: [{ type: "text", text: `\`\`\`praxa-ui\n${JSON.stringify(surface)}\n\`\`\`` }] }),
    message(surface, { parts: [{ type: "data-praxa.genui", data: [invalid] }] }),
    message(surface, { parts: [{ type: "data-praxa.genui", data: [surface, surface] }] }),
  ] }];
  assert.equal(currentPraxaGenUiSurface(sources, surface.surfaceId), undefined);
  sources[0].messages.push(message(newer), message(surface));
  assert.deepEqual(currentPraxaGenUiSurface(sources, surface.surfaceId), newer);
  assert.equal(currentPraxaGenUiSurface(sources, "missing-surface"), undefined);
});

test("surface ownership and conflicting content at one revision fail closed", () => {
  const surface = taskSurface();
  assert.throws(() => currentPraxaGenUiSurface([
    { agentId: "agent-one", messages: [message(surface)] },
    { agentId: "agent-two", messages: [message(surface)] },
  ], surface.surfaceId), /conflicting agent ownership/);
  const changed = taskSurface({ data: { ...surface.data, title: "Conflicting task" } });
  assert.throws(() => currentPraxaGenUiSurface([
    { agentId: "agent-one", messages: [message(surface), message(changed)] },
  ], surface.surfaceId), /conflicting saved content/);
});

test("an explicit click forwards only saved identities and preserves its exact idempotency key", async () => {
  const { state, actions, args, dispatch } = fixture();
  assert.deepEqual(await actions.dispatch("unrelatedMethod", {}, new AbortController().signal), { handled: false });
  assert.equal(state.calls.length, 0);
  const result = await dispatch();
  assert.deepEqual(state.calls.map(call => call[0]), ["resolve", "readSurface", "operation.get", "readSurface", "invoke"]);
  assert.deepEqual(state.calls.find(call => call[0] === "invoke"), ["invoke", {
    conversationId: "conversation-one", surfaceId: "surface-one", surfaceRevision: 3, actionId: "action-one",
    resourceId: "resource-one", expectedRevision: 7, operationId: "operation-one", idempotencyKey: args.idempotencyKey,
  }]);
  assert.deepEqual(result, { handled: true, value: { status: "waiting_for_approval", operationId: "cancel-operation",
    revision: 1, approvalId: "approval-one" } });
  assert.equal(JSON.stringify(result).includes(secret), false);
  assert.equal("result" in result.value, false); assert.equal("grantId" in result.value, false);
  assert.equal("selectedAccountId" in result.value, false); assert.equal("capability" in result.value, false);
});

test("renderer requests cannot inject resource, operation, authority, or executable arguments", async () => {
  for (const extra of [
    { resourceId: "replacement-resource" }, { operationId: "replacement-operation" }, { expectedRevision: 99 },
    { conversationId: "replacement-chat" }, { grantId: "replacement-grant" }, { arguments: { command: "replacement" } },
  ]) {
    const { state, args, dispatch } = fixture();
    await assert.rejects(dispatch({ ...args, ...extra }));
    assert.equal(state.calls.length, 0);
  }
  for (const change of [args => ({ ...args, surfaceRevision: -1 }), args => ({ ...args, idempotencyKey: "" }),
    args => ({ ...args, actionId: "" })]) {
    const { state, args, dispatch } = fixture();
    await assert.rejects(dispatch(change(args))); assert.equal(state.calls.length, 0);
  }
});

test("stale, expired, account, product, chat, and operation fences prevent invoking an action", async () => {
  for (const change of [
    state => { state.surface = undefined; },
    state => { state.surface.revision += 1; },
    state => { state.surface.actions[0].surfaceRevision += 1; },
    state => { state.surface.actions[0].expiresAt = new Date(Date.now() - 1_000).toISOString(); },
    state => { state.surface.actions = []; },
    state => { state.surface.actions.push(structuredClone(state.surface.actions[0])); },
    state => { state.surface.sources = state.surface.sources.filter(source => source.kind !== "resource"); },
    state => { state.surface.sources = state.surface.sources.filter(source => source.kind !== "operation"); },
    state => { state.current = false; },
    state => { state.address.productId = "another-product"; },
    state => { state.original.conversationId = "another-chat"; },
    state => { state.original.id = "another-operation"; },
  ]) {
    const { state, dispatch } = fixture(); change(state);
    await assert.rejects(dispatch());
    assert.equal(state.calls.some(call => call[0] === "invoke"), false);
  }
});

test("account changes during canonical operation reads reject before invoking", async () => {
  const { state, client, dispatch } = fixture();
  client.operations.get = async id => {
    state.calls.push(["operation.get", id]); state.current = false; return structuredClone(state.original);
  };
  await assert.rejects(dispatch(), /account changed/);
  assert.deepEqual(state.calls.map(call => call[0]), ["resolve", "readSurface", "operation.get"]);
});

test("approval and browser takeover surfaces retain their dedicated action owners", async () => {
  for (const family of ["approval", "browser_takeover"]) {
    const { state, dispatch } = fixture();
    state.surface = GenUiSurfaceSchema.parse({ ...state.surface, family,
      data: family === "approval"
        ? { approvalId: "approval-one", operationId: "operation-one", intentId: "intent-one", state: "pending",
          effect: "metadata_write", summary: "Review the saved task", expiresAt: state.surface.actions[0].expiresAt }
        : { sessionId: "session-one", state: "active", controller: "agent", title: "Computer control" },
      actions: [{ ...state.surface.actions[0], kind: family === "approval" ? "approval.approve" : "browser.takeover" }],
    });
    await assert.rejects(dispatch(), /existing approval review or Computer control/);
    assert.equal(state.calls.some(call => ["operation.get", "invoke"].includes(call[0])), false);
  }
});

test("an uncertain original operation returns bounded exact status without invocation or replay", async () => {
  for (const status of ["outcome_unknown", "needs_reconciliation"]) {
    const { state, dispatch } = fixture();
    state.original.state = status; state.original.approvalId = "original-approval";
    assert.deepEqual(await dispatch(), { handled: true, value: { status, operationId: "operation-one",
      revision: 4, approvalId: "original-approval" } });
    assert.deepEqual(state.calls.map(call => call[0]), ["resolve", "readSurface", "operation.get"]);
    assert.equal(state.calls.some(call => call[0] === "invoke"), false);
  }
});

test("a surface mutation between trusted reads rejects the saved click", async () => {
  for (const change of [
    state => { state.surface.data.title = "Updated during review"; },
    state => { state.surface.actions[0].resourceRevision += 1; },
    state => { state.surface.actions[0].expiresAt = new Date(Date.now() - 1_000).toISOString(); },
  ]) {
    const { state, client, dispatch } = fixture();
    client.operations.get = async id => { state.calls.push(["operation.get", id]); change(state); return structuredClone(state.original); };
    await assert.rejects(dispatch(), /changed while its action was being reviewed/);
    assert.deepEqual(state.calls.map(call => call[0]), ["resolve", "readSurface", "operation.get", "readSurface"]);
  }
});

test("simultaneous clicks cannot invoke the same saved action twice", async () => {
  const { state, client, dispatch } = fixture();
  let entered;
  const invoked = new Promise(resolve => { entered = resolve; });
  let release;
  client.actions.invoke = async raw => {
    state.calls.push(["invoke", GenUiActionRequestSchema.parse(raw)]); entered();
    await new Promise(resolve => { release = resolve; }); return structuredClone(state.result);
  };
  const first = dispatch(); await invoked;
  await assert.rejects(dispatch(), /already pending/);
  release(); await first;
  assert.equal(state.calls.filter(call => call[0] === "invoke").length, 1);
});

test("closed and aborted workspaces do not begin an action, and conflicting response identities stay hidden", async () => {
  const closed = fixture(); closed.actions.dispose();
  await assert.rejects(closed.dispatch(), /workspace changed/); assert.equal(closed.state.calls.length, 0);
  const aborted = fixture(); const controller = new AbortController(); controller.abort();
  await assert.rejects(aborted.dispatch(aborted.args, controller.signal)); assert.equal(aborted.state.calls.length, 0);
  const wrongChat = fixture(); wrongChat.state.result.conversationId = "another-chat";
  await assert.rejects(wrongChat.dispatch(), /response belongs to another chat/);
  assert.equal(wrongChat.state.calls.filter(call => call[0] === "invoke").length, 1);
  const replacement = fixture(); replacement.state.surface.actions[0].kind = "task.provide_input";
  await assert.rejects(replacement.dispatch(), /changed the original saved operation/);
  assert.equal(replacement.state.calls.filter(call => call[0] === "invoke").length, 1);
});
