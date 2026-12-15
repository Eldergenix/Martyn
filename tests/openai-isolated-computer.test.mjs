import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = await mkdtemp(path.join(os.tmpdir(), "grok-openai-isolated-computer-"));
const entry = path.join(temporary, "entry.ts");
const exports = [
  ["createHostGatewayApi", "source/host/host-gateway-api.ts"],
  ["SAND_GATEWAY_COMMANDS", "source/host/gateway-protocol.ts"],
  ["AutoReviewService", "source/host/extensions/auto-review/auto-review-service.ts"],
  ["computerUseExecutorResource", "source/packages/agent-exec/computer-use.ts"],
  ["shellExecutorResource", "source/packages/agent-exec/shell.ts"],
  ["noMonitorComputerUseExecutor", "source/host/ports/box.ts"],
  ["SmartModeClassifierDecision", "source/packages/proto/generated/agent/v1/smart_mode_classifier_exec_pb.ts"],
  ["MouseButton, ScrollDirection", "source/packages/proto/generated/agent/v1/computer_use_tool_pb.ts"],
];
await writeFile(entry, exports.map(([names, file]) => `export { ${names} } from ${JSON.stringify(path.join(root, file))};`).join("\n"));
const output = path.join(temporary, "module.cjs");
await build({ entryPoints: [entry], outfile: output, bundle: true, format: "cjs", platform: "node", target: "node22" });
const modules = createRequire(import.meta.url)(output);
after(() => rm(temporary, { recursive: true, force: true }));
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==";

function fixture(options = {}) {
  const executions = [], classifications = [], updates = [], events = [], audits = [], owners = [], transcriptReads = [], awaiting = new Map();
  const running = new Set();
  const session = { id: "agent-a", dbPath: "/fixture/agent-a/transcript.db" };
  const conversation = { id: "chat-a", dbPath: "/fixture/chat-a/transcript.db" };
  let conversationOwner = options.conversationOwner ?? "agent-a";
  let pageUrl = "https://example.invalid/form", display = 2;
  let approvalListener;
  const modes = options.mode ?? "enforce";
  const instructions = { isEnabled: true, allowInstructions: ["Use the test website."], blockInstructions: ["Do not submit payments."] };
  const autoReview = new modules.AutoReviewService({
    auth: {}, hostGeneration: "fixture-host", localMode: modes,
    experiments: { checkFeatureGate: () => true }, settings: { getAutoReviewInstructions: () => instructions },
    telemetry: { reportAutoReviewDisplayRecheckFailed: () => {}, reportAutoReviewApproval: () => {} },
    awaitingSink: { trySetForTab: (id, state) => awaiting.set(id, state), clearForTab: id => awaiting.delete(id) },
    transcript: { settleStaleAutoReviewCard: async () => false },
    createClassifierExecutor: () => ({ execute: async (ctx, args) => {
      ctx.signal.throwIfAborted(); classifications.push(args);
      if (options.classifierUnavailable) throw new Error("Cursor classifier is unavailable.");
      return { result: { case: "success", value: { decision: options.block ? modules.SmartModeClassifierDecision.BLOCK : modules.SmartModeClassifierDecision.ALLOW, blockReason: "Sensitive form submission." } } };
    } }),
  });
  const manager = {
    sessions: {
      isAgentGone: id => id !== "agent-a" && !(options.childChat && id === "chat-a"),
      resolveBackgroundSession: async id => id === "chat-a" ? conversation : session,
    },
    sessionStore: { getAgentProfileText: id => id === "chat-a" && options.childChat ? { entityKind: "chat", ownerAgentId: conversationOwner } : undefined },
    runLifecycle: { liveRunningAgentIds: () => running },
    groupChat: { isRemoteRoomSession: () => options.remote === true, isGroupSession: () => false },
    getAgentTranscriptTail: id => { transcriptReads.push(id); return { entries: [{ kind: "message", role: "user", content: "Open the test website." }] }; },
    handleAgentUpdate(update, target) { updates.push({ update, target }); if (update.message?.type === "auto-review-approval") approvalListener?.(update); },
    createAssetImagePersister: target => { assert.equal(target, session); return async () => ({ fileUrl: "/fixture/screenshot.webp" }); },
  };
  const remoteAccessor = { get(resource) {
    if (resource === modules.computerUseExecutorResource) return options.noMonitor ? modules.noMonitorComputerUseExecutor : { execute: async (ctx, args) => {
      ctx.signal.throwIfAborted(); executions.push({ ctx, args });
      if (options.pauseExecutor) await new Promise((resolve, reject) => ctx.signal.addEventListener("abort", () => reject(ctx.signal.reason), { once: true }));
      return { result: { case: "success", value: options.noScreenshot ? {} : { screenshot: PNG } } };
    } };
    if (resource === modules.shellExecutorResource) return { execute: async ctx => {
      ctx.signal.throwIfAborted();
      if (options.pageStateResult != null) return { result: options.pageStateResult };
      return { result: { case: "success", value: { exitCode: 0, stdout: JSON.stringify([{ type: "page", id: "page-1", url: pageUrl }]), stderr: "" } } };
    } };
    throw new Error("Unexpected resource.");
  } };
  const box = {
    ensureReady: async (ctx, id) => { ctx.signal.throwIfAborted(); owners.push(id); return { vncUrl: "ws://fixture/vnc", remoteAccessor }; },
    maxWindows: () => 4, getAgentWindowIndex: id => id === "agent-a" ? display : undefined,
    isPreparing: () => false, getTerminalsFolder: () => "/fixture/terminals",
  };
  const apis = { transcript: manager, "auto-review": autoReview, "forever-box": { box }, "action-audit": { record: record => audits.push(record) }, experiments: { isUnicodeTypingEnabled: () => true } };
  const disposers = [];
  const api = modules.createHostGatewayApi({
    extensions: { api: id => apis[id] ?? {} }, hostEvents: { emit: () => {} },
    emitGatewayEvent: event => events.push(event), onDispose: callback => disposers.push(callback),
    decorateForeverBoxStatus: status => status, getHealth: () => ({ isBusy: false }), kickstartIfPending: async () => false,
    requestDiskSaverAudit: async () => false, releaseAgentBox: async () => {}, handleDesktopMcpAuthCompletion: async () => {}, forgetLocalToolPermission: () => {},
  });
  return {
    api, autoReview, executions, classifications, updates, events, audits, owners, transcriptReads, awaiting, running,
    setPageUrl: url => { pageUrl = url; }, setDisplay: value => { display = value; },
    setConversationOwner: value => { conversationOwner = value; },
    nextApproval: () => new Promise(resolve => { approvalListener = resolve; }),
    dispose: () => { for (const dispose of disposers) dispose(); autoReview.stop(); },
  };
}

test("native isolated actions use assigned generated resources, review, events and a final executor screenshot", async () => {
  const h = fixture();
  try {
    const actions = [
      { type: "click", x: 10, y: 20, button: "back", keys: ["CTRL"] },
      { type: "double_click", x: 30, y: 40 },
      { type: "drag", path: [{ x: 10, y: 20 }, { x: 30, y: 40 }], keys: ["SHIFT"] },
      { type: "move", x: 50, y: 60 },
      { type: "scroll", x: 50, y: 60, scroll_x: -200, scroll_y: 300, keys: ["ALT"] },
      { type: "keypress", keys: ["CTRL", "L"] }, { type: "type", text: "hello" }, { type: "wait" }, { type: "screenshot" },
    ];
    const taskPrompt = "Please inspect the current account form without submitting it.";
    const request = { agentId: "agent-a", callId: "call-1", actions, taskPrompt };
    const result = await modules.SAND_GATEWAY_COMMANDS.executeOpenAIComputerCall(h.api, JSON.stringify(request));
    assert.deepEqual(result, { imageUrl: `data:image/png;base64,${PNG}`, width: 1, height: 1, displayId: "2" });
    const executed = h.executions.map(({ args }) => args.actions[0].action);
    assert.deepEqual(executed.map(action => action.case), ["click", "click", "drag", "mouseMove", "scroll", "scroll", "key", "type", "wait", "screenshot"]);
    assert.equal(executed[0].value.button, modules.MouseButton.BACK);
    assert.equal(executed[0].value.modifierKeys, "ctrl");
    assert.equal(executed[1].value.count, 2);
    assert.equal(executed[2].value.modifierKeys, "shift");
    assert.deepEqual(executed.slice(4, 6).map(action => [action.value.direction, action.value.amount, action.value.modifierKeys]), [[modules.ScrollDirection.DOWN, 3, "alt"], [modules.ScrollDirection.LEFT, 2, "alt"]]);
    assert.equal(executed[6].value.key, "ctrl+l");
    assert.ok(h.executions.every(({ args }) => args.actions.at(-1).action.case === "screenshot"));
    assert.ok(h.owners.every(id => id === "agent-a"));
    assert.equal(h.classifications.length, 5);
    assert.ok(h.classifications.every(args => args.parentConversationId === "agent-a"));
    const target = h.classifications[0].target.arguments.toJson();
    assert.equal(target.modifier_keys, "ctrl");
    assert.deepEqual(target.project_permissions.auto_run.block_instructions, ["Do not submit payments."]);
    assert.equal(h.classifications[0].conversationContext[0].content, "Open the test website.");
    assert.ok(h.classifications.every(args => args.conversationContext.at(-1).role === "user" && args.conversationContext.at(-1).content === taskPrompt));
    assert.ok(target.declared_purpose.includes(taskPrompt));
    assert.equal(h.updates.length, 0);
    assert.ok(h.events.some(event => event.channel === "computer-action" && event.payload.agentId === "agent-a"));
    assert.ok(h.audits.some(record => record.action.kind === "computerUseSession" && record.action.actionCount === 10));
    await assert.rejects(h.api.executeOpenAIComputerCall(request), /already been attempted/);
    assert.equal(h.executions.length, 10);
  } finally { h.dispose(); }
});

test("unavailable classifier pauses on the ordinary manual approval card before an action", async () => {
  for (const mode of ["enforce", "shadow"]) {
    const h = fixture({ classifierUnavailable: true, mode });
    try {
      const approval = h.nextApproval();
      const work = h.api.executeOpenAIComputerCall({ agentId: "agent-a", callId: `manual-${mode}`, actions: [{ type: "click", x: 10, y: 20, button: "left" }] });
      const update = await approval;
      assert.equal(h.executions.length, 0);
      assert.match(update.message.approval.reason, /review manually/);
      assert.equal(h.updates[0].target.id, "agent-a");
      await h.autoReview.resolveApproval({ requestId: update.message.approval.requestId, resolution: "approved", agentId: "agent-a", entryId: "entry-1" });
      await work;
      assert.equal(h.executions.length, 1);
      assert.equal(h.awaiting.size, 0);
    } finally { h.dispose(); }
  }
});

test("routed child chats receive actionable approval cards while the saved agent retains its desktop", async () => {
  const h = fixture({ childChat: true, classifierUnavailable: true });
  try {
    const approval = h.nextApproval();
    const work = h.api.executeOpenAIComputerCall({ agentId: "agent-a", conversationId: "chat-a", callId: "child-approval", actions: [{ type: "click", x: 10, y: 20, button: "left" }] });
    const update = await approval;
    assert.equal(h.executions.length, 0);
    assert.equal(h.updates[0].target.id, "chat-a");
    assert.deepEqual([...h.awaiting.keys()], ["chat-a"]);
    assert.ok(h.transcriptReads.every(id => id === "chat-a"));
    assert.equal(h.classifications[0].parentConversationId, "chat-a");
    assert.equal(h.classifications[0].target.arguments.toJson().box.box_id, "agent-a");
    await h.autoReview.resolveApproval({ requestId: update.message.approval.requestId, resolution: "approved", agentId: "chat-a", entryId: "entry-1" });
    await work;
    assert.equal(h.executions.length, 1);
    assert.ok(h.owners.every(id => id === "agent-a"));
    assert.ok(h.updates.every(({ target }) => target.id === "chat-a"));
    assert.equal(h.awaiting.size, 0);
    assert.ok(h.audits.some(record => record.agentId === "agent-a" && record.action.actionCount === 1));
  } finally { h.dispose(); }
});

test("computer approval projection rejects unrelated chats and rechecks ownership after waiting", async () => {
  const unrelated = fixture({ childChat: true, conversationOwner: "other-agent" });
  try {
    await assert.rejects(unrelated.api.executeOpenAIComputerCall({ agentId: "agent-a", conversationId: "chat-a", callId: "unrelated", actions: [{ type: "screenshot" }] }), /does not belong/);
    assert.equal(unrelated.owners.length, 0);
    assert.equal(unrelated.executions.length, 0);
  } finally { unrelated.dispose(); }
  const h = fixture({ childChat: true, classifierUnavailable: true });
  try {
    const approval = h.nextApproval();
    const work = h.api.executeOpenAIComputerCall({ agentId: "agent-a", conversationId: "chat-a", callId: "changed-owner", actions: [{ type: "click", x: 10, y: 20, button: "left" }] });
    const settled = assert.rejects(work, /could not identify this agent's own display/);
    const update = await approval;
    h.setConversationOwner("other-agent");
    await h.autoReview.resolveApproval({ requestId: update.message.approval.requestId, resolution: "approved", agentId: "chat-a", entryId: "entry-1" });
    await settled;
    assert.equal(h.executions.length, 0);
    assert.equal(h.awaiting.size, 0);
  } finally { h.dispose(); }
});

test("completed page-state probe failures retain review while incomplete and denied captures block input", async () => {
  const completedFailure = { case: "failure", value: { exitCode: 7, stdout: "", stderr: "curl: failed to connect", signal: "", aborted: false } };
  const h = fixture({ pageStateResult: completedFailure });
  try {
    await h.api.executeOpenAIComputerCall({ agentId: "agent-a", callId: "completed-probe", actions: [{ type: "click", x: 10, y: 20, button: "left" }] });
    assert.equal(h.classifications.length, 1);
    assert.equal(h.classifications[0].target.arguments.toJson().box.display_state_identity, "chrome-unreachable");
    assert.equal(h.executions.length, 1);
  } finally { h.dispose(); }

  for (const result of [
    { case: "permissionDenied", value: {} }, { case: "spawnError", value: {} },
    { case: "timeout", value: {} }, { case: "rejected", value: {} },
    { case: "failure", value: { ...completedFailure.value, aborted: true } },
    { case: "failure", value: { ...completedFailure.value, signal: "SIGTERM" } },
    { case: "failure", value: { ...completedFailure.value, exitCode: 0 } },
  ]) {
    const denied = fixture({ pageStateResult: result });
    try {
      await assert.rejects(denied.api.executeOpenAIComputerCall({ agentId: "agent-a", callId: "invalid-probe", actions: [{ type: "keypress", keys: ["ENTER"] }] }), /could not capture the current page state/);
      assert.equal(denied.classifications.length, 0);
      assert.equal(denied.executions.length, 0);
    } finally { denied.dispose(); }
  }
});

test("approval denial blocks input and changed pages return a fresh screenshot without replay", async () => {
  for (const changed of [false, true]) {
    const h = fixture({ block: true });
    try {
      const approval = h.nextApproval();
      const work = h.api.executeOpenAIComputerCall({ agentId: "agent-a", callId: `blocked-${changed}`, actions: [{ type: "type", text: "submit" }] });
      const settled = changed ? work : assert.rejects(work, /Auto-review blocked/);
      const update = await approval;
      if (changed) h.setPageUrl("https://example.invalid/different-form");
      await h.autoReview.resolveApproval({ requestId: update.message.approval.requestId, resolution: changed ? "approved" : "denied", agentId: "agent-a", entryId: "entry-1" });
      const result = await settled;
      if (changed) {
        assert.equal(result.actionError.code, "page_changed");
        assert.equal(result.actionError.completedActions, 0);
        assert.match(result.actionError.message, /blocked action and remaining steps were not executed/);
        assert.equal(h.executions.length, 1);
        assert.equal(h.executions[0].args.actions[0].action.case, "screenshot");
      } else assert.equal(h.executions.length, 0);
    } finally { h.dispose(); }
  }
});

test("page-change recovery reports earlier completed steps and skips the rest of the batch", async () => {
  const h = fixture({ block: true });
  try {
    const approval = h.nextApproval();
    const work = h.api.executeOpenAIComputerCall({ agentId: "agent-a", callId: "partial-page-change", actions: [{ type: "wait" }, { type: "click", x: 10, y: 20, button: "left" }, { type: "type", text: "must not run" }] });
    const update = await approval;
    assert.deepEqual(h.executions.map(({ args }) => args.actions[0].action.case), ["wait"]);
    h.setPageUrl("https://example.invalid/new-page");
    await h.autoReview.resolveApproval({ requestId: update.message.approval.requestId, resolution: "approved", agentId: "agent-a", entryId: "entry-1" });
    const result = await work;
    assert.equal(result.actionError.code, "page_changed");
    assert.equal(result.actionError.completedActions, 1);
    assert.match(result.actionError.message, /1 earlier host action steps completed/);
    assert.deepEqual(h.executions.map(({ args }) => args.actions[0].action.case), ["wait", "screenshot"]);
    assert.equal(h.classifications.length, 1);
    assert.equal(h.awaiting.size, 0);
    assert.ok(h.audits.some(record => record.action.kind === "computerUseSession" && record.action.actionCount === 2 && record.action.screenshotCount === 2));
  } finally { h.dispose(); }
});

test("Stop and host disposal cancel manual review and fence cancelled call replays", async () => {
  for (const stop of ["rpc", "dispose"]) {
    const h = fixture({ classifierUnavailable: true });
    try {
      const request = { agentId: "agent-a", callId: `cancel-${stop}`, actions: [{ type: "keypress", keys: ["ENTER"] }] };
      const approval = h.nextApproval();
      const work = h.api.executeOpenAIComputerCall(request);
      const settled = assert.rejects(work, /cancelled|blocked/i);
      await approval;
      if (stop === "rpc") assert.deepEqual(modules.SAND_GATEWAY_COMMANDS.cancelOpenAIComputerCall(h.api, JSON.stringify(request)), { cancelled: true });
      else h.dispose();
      await settled;
      assert.equal(h.executions.length, 0);
      assert.equal(h.awaiting.size, 0);
      assert.ok(h.updates.some(({ update }) => update.type === "auto-review-status" && update.status === "expired"));
      await assert.rejects(h.api.executeOpenAIComputerCall(request), /already been attempted|host has stopped/);
    } finally { h.dispose(); }
  }
  const h = fixture();
  try {
    const request = { agentId: "agent-a", callId: "stop-before-dispatch", actions: [{ type: "screenshot" }] };
    assert.deepEqual(h.api.cancelOpenAIComputerCall(request), { cancelled: false });
    await assert.rejects(h.api.executeOpenAIComputerCall(request), /already been attempted/);
    assert.equal(h.executions.length, 0);
  } finally { h.dispose(); }
});

test("unknown agents, busy or unassigned displays, shared rooms and invalid later actions cannot mutate", async () => {
  const action = { type: "click", x: 10, y: 20, button: "left" };
  for (const scenario of ["unknown", "busy", "unassigned", "no-monitor", "shared", "invalid-later"]) {
    const h = fixture({ remote: scenario === "shared", noMonitor: scenario === "no-monitor" });
    try {
      if (scenario === "busy") h.running.add("agent-a");
      if (scenario === "unassigned") h.setDisplay(undefined);
      const request = { agentId: scenario === "unknown" ? "other-agent" : "agent-a", callId: scenario, actions: [action, ...(scenario === "invalid-later" ? [{ type: "drag", path: [{ x: 1, y: 1 }] }] : [])] };
      await assert.rejects(h.api.executeOpenAIComputerCall(request), /does not exist|already in use|own desktop|own screen|desktop monitor|drag path/);
      assert.equal(h.executions.length, 0);
      assert.equal(h.classifications.length, 0);
    } finally { h.dispose(); }
  }
});

test("a stopped in-flight executor receives the call cancellation signal", async () => {
  const h = fixture({ pauseExecutor: true });
  try {
    const request = { agentId: "agent-a", callId: "in-flight", actions: [{ type: "screenshot" }] };
    const work = h.api.executeOpenAIComputerCall(request);
    const settled = assert.rejects(work, /cancelled/);
    for (let turn = 0; h.executions.length === 0 && turn < 30; turn += 1) await new Promise(resolve => setImmediate(resolve));
    assert.equal(h.executions.length, 1);
    h.api.cancelOpenAIComputerCall(request);
    await settled;
    assert.equal(h.executions[0].ctx.signal.aborted, true);
  } finally { h.dispose(); }
});
