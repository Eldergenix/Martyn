import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const screenshot = { imageUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6M4sAAAAASUVORK5CYII=", width: 1, height: 1 };
const capture = [{ type: "screenshot" }];
const click = [{ type: "click", button: "left", x: 0, y: 0 }];
const checks = [{ id: "safety-1", code: "sensitive_action", message: "Confirm this action." }];
const call = (callId, actions = capture, pendingSafetyChecks = []) => ({ callId, actions, pendingSafetyChecks });
const request = (callId, actions = capture, sessionId = "session-a", pendingSafetyChecks = []) => ({ ...call(callId, actions, pendingSafetyChecks), agentId: "bot-a", sessionId, taskPrompt: "Use the requested computer." });
const account = () => Promise.resolve({ kind: "logged-in", authId: "account-a" });
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

let temporary;
let createRoutedComputer;
let createRoutedComputerController;
before(async () => {
  temporary = await mkdtemp(path.join(os.tmpdir(), "grok-routed-computer-"));
  for (const [name, entry] of [
    ["route", "source/node-agent-coordinator/routed-computer.ts"],
    ["controller", "source/electron-main/computer/routed-computer-controller.ts"],
  ]) {
    const output = path.join(temporary, `${name}.mjs`);
    await build({ entryPoints: [path.join(repoRoot, entry)], outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", external: ["electron"] });
    const module = await import(pathToFileURL(output).href);
    if (name === "route") createRoutedComputer = module.createRoutedComputer;
    else createRoutedComputerController = module.createRoutedComputerController;
  }
});
after(async () => { if (temporary) await rm(temporary, { recursive: true, force: true }); });

test("routed computer requires a fresh capture on each target change and releases its local session once", async () => {
  const rpc = [];
  const route = createRoutedComputer({ agentId: "bot-a", conversationId: "chat-a", taskPrompt: "Use my desktop.", signal: new AbortController().signal, dispatchRemote: async (method, args) => { rpc.push({ method, args }); return screenshot; } });
  try {
    await assert.rejects(route.computer(call("before-capture", click)), /Capture a screenshot/);
    assert.equal(rpc.length, 0);
    await route.computer(call("isolated-capture"));
    assert.equal(rpc[0].method, "executeOpenAIComputerCall");
    const { sessionId } = rpc[0].args;
    assert.equal(rpc[0].args.agentId, "bot-a");
    assert.equal(rpc[0].args.conversationId, "chat-a", "approvals reach the requesting chat while the bot keeps desktop ownership");
    assert.equal((await route.selectTarget({ target: "local-desktop" })).approvalPolicy, "local-tool-setting");
    await assert.rejects(route.computer(call("wrong-desktop-coordinates", click)), /Capture a screenshot/);
    await route.computer(call("local-capture"));
    await route.computer(call("local-click", click));
    assert.equal(rpc[1].method, "executeLocalDesktopComputerCall");
    assert.equal(rpc[2].method, "executeLocalDesktopComputerCall");
    assert.equal(rpc[1].args.sessionId, sessionId);
    assert.equal(rpc[2].args.sessionId, sessionId);
    await route.selectTarget({ target: "isolated" });
    assert.deepEqual(rpc.at(-1), { method: "releaseLocalDesktopComputerSession", args: { agentId: "bot-a", sessionId } });
    await assert.rejects(route.computer(call("stale-isolated-capture", click)), /Capture a screenshot/);
    await route.computer(call("isolated-recapture"));
    await route.close();
    await route.close();
    assert.equal(rpc.at(-1).args.callId, "isolated-recapture");
    assert.equal(rpc.filter(item => item.method === "releaseLocalDesktopComputerSession").length, 1);
    await assert.rejects(route.computer(call("after-close")), /session has ended/);
  } finally { await route.close(); }
});

test("lost X11 display clears stale coordinates and reports a concise failure without replaying input", async () => {
  const rpc = [];
  const failure = new Error("Command failed: ffmpeg -f x11grab -i :6\nffmpeg version 7.1.5\n[x11grab] Cannot open display :6, error 1.");
  const route = createRoutedComputer({ agentId: "bot-a", taskPrompt: "Use the isolated computer.", signal: new AbortController().signal, dispatchRemote: async (method, args) => {
    rpc.push({ method, args });
    if (args.callId === "lost-screen") throw failure;
    return screenshot;
  } });
  try {
    await route.computer(call("initial-screen"));
    await assert.rejects(route.computer(call("lost-screen", click)), error => {
      assert.match(error.message, /screen became unavailable/);
      assert.match(error.message, /input may have completed/);
      assert.doesNotMatch(error.message, /ffmpeg|x11grab/);
      assert.equal(error.cause, failure);
      return true;
    });
    assert.equal(rpc.length, 2);
    await assert.rejects(route.computer(call("stale-coordinates", click)), /Capture a screenshot/);
    assert.equal(rpc.length, 2);
    await route.computer(call("fresh-screen"));
    await route.computer(call("new-action", click));
    assert.deepEqual(rpc.map(item => item.args.callId), ["initial-screen", "lost-screen", "fresh-screen", "new-action"]);
  } finally { await route.close(); }
});

test("unrelated computer failures retain their original error and also require a fresh capture", async () => {
  const failure = new Error("Computer approval was denied.");
  let executions = 0;
  const route = createRoutedComputer({ agentId: "bot-a", taskPrompt: "Use the isolated computer.", signal: new AbortController().signal, dispatchRemote: async () => {
    executions += 1;
    if (executions === 2) throw failure;
    return screenshot;
  } });
  try {
    await route.computer(call("initial-screen"));
    await assert.rejects(route.computer(call("denied-action", click)), error => error === failure);
    await assert.rejects(route.computer(call("stale-coordinates", click)), /Capture a screenshot/);
    assert.equal(executions, 2);
  } finally { await route.close(); }
});

test("pending isolated safety checks gate all host execution, and denial or mismatched acknowledgement stops the action", async () => {
  const rpc = [];
  const approvalStarted = deferred();
  const approval = deferred();
  const route = createRoutedComputer({ agentId: "bot-a", taskPrompt: "Use the isolated computer.", signal: new AbortController().signal, dispatchRemote: async (method, args) => {
    rpc.push({ method, args });
    if (method === "approveOpenAIComputerSafetyChecks") { approvalStarted.resolve(); return approval.promise; }
    return screenshot;
  } });
  try {
    const pending = route.computer(call("checked-capture", capture, checks));
    await approvalStarted.promise;
    assert.deepEqual(rpc.map(item => item.method), ["approveOpenAIComputerSafetyChecks"]);
    approval.resolve({ acknowledgedSafetyChecks: checks });
    const result = await pending;
    assert.deepEqual(result.acknowledgedSafetyChecks, checks);
    assert.deepEqual(rpc.map(item => item.method), ["approveOpenAIComputerSafetyChecks", "executeOpenAIComputerCall"]);
  } finally { await route.close(); }
  for (const verdict of [null, { acknowledgedSafetyChecks: [] }]) {
    const methods = [];
    const denied = createRoutedComputer({ agentId: "bot-a", taskPrompt: "Check before acting.", signal: new AbortController().signal, dispatchRemote: async method => { methods.push(method); return verdict; } });
    try {
      await assert.rejects(denied.computer(call("denied", capture, checks)), /not approved/);
      assert.deepEqual(methods, ["approveOpenAIComputerSafetyChecks"]);
    } finally { await denied.close(); }
  }
});

test("routed cancellation targets the active isolated, local, or safety approval RPC", async () => {
  for (const [target, safetyChecks, executeMethod, cancelMethod] of [
    ["isolated", [], "executeOpenAIComputerCall", "cancelOpenAIComputerCall"],
    ["local-desktop", [], "executeLocalDesktopComputerCall", "cancelLocalDesktopComputerCall"],
    ["isolated", checks, "approveOpenAIComputerSafetyChecks", "cancelOpenAIComputerSafetyChecks"],
  ]) {
    const rpc = [];
    const started = deferred();
    const adapter = deferred();
    const controller = new AbortController();
    const route = createRoutedComputer({ agentId: "bot-a", taskPrompt: "Do this once.", signal: controller.signal, dispatchRemote: async (method, args) => {
      rpc.push({ method, args });
      if (method === executeMethod) { started.resolve(); return adapter.promise; }
      return null;
    } });
    try {
      await route.selectTarget({ target });
      const pending = route.computer(call("cancelled-capture", capture, safetyChecks));
      const rejected = assert.rejects(pending, /stopped by the user/);
      await started.promise;
      controller.abort(new Error("stopped by the user"));
      await rejected;
      assert.deepEqual(rpc.map(item => item.method), [executeMethod, cancelMethod]);
      assert.deepEqual(rpc[1].args, rpc[0].args);
      adapter.resolve(screenshot);
      await route.close();
      if (target === "local-desktop") assert.equal(rpc.at(-1).method, "releaseLocalDesktopComputerSession");
    } finally { adapter.resolve(screenshot); await route.close(); }
  }
});

test("main controller prevents capture and input after human denial or an account change during approval", async () => {
  for (const action of [capture, click]) {
    let executions = 0;
    let approvals = 0;
    const controller = createRoutedComputerController({ getAccount: account, approve: async () => action === click && ++approvals === 1, createComputer: () => ({ execute: async () => { executions += 1; return screenshot; } }) });
    try {
      if (action === click) await controller.executeLocalDesktopComputerCall(request("approved-capture"));
      await assert.rejects(controller.executeLocalDesktopComputerCall(request("denied", action)), /denied by the user/);
      assert.equal(executions, action === capture ? 0 : 1);
      await assert.rejects(controller.executeLocalDesktopComputerCall(request("denied", action)), /will not be replayed/);
    } finally { controller.dispose(); }
  }
  for (const [action, reset] of [[capture, false], [capture, true], [click, false], [click, true]]) {
    let authId = "account-a";
    let executions = 0;
    let gateApproval = false;
    const approvalStarted = deferred();
    const approval = deferred();
    const controller = createRoutedComputerController({ getAccount: async () => ({ kind: "logged-in", authId }), approve: async () => { if (!gateApproval) return true; approvalStarted.resolve(); return approval.promise; }, createComputer: () => ({ execute: async () => { executions += 1; return screenshot; } }) });
    try {
      if (action === click) await controller.executeLocalDesktopComputerCall(request("approved-capture"));
      gateApproval = true;
      const pending = controller.executeLocalDesktopComputerCall(request("account-change", action));
      const rejected = assert.rejects(pending, /account changed|session has ended/);
      await approvalStarted.promise;
      authId = "account-b";
      if (reset) controller.reset();
      approval.resolve(true);
      await rejected;
      assert.equal(executions, action === capture ? 0 : 1);
    } finally { approval.resolve(true); controller.dispose(); }
  }
});

test("main desktop lease belongs to one bot session and attempted calls cannot be replayed", async () => {
  let executions = 0;
  let approvals = 0;
  const controller = createRoutedComputerController({ getAccount: account, approve: async () => { approvals += 1; return true; }, createComputer: () => ({ execute: async () => { executions += 1; return screenshot; } }) });
  try {
    const first = request("capture-a");
    await controller.executeLocalDesktopComputerCall(first);
    await assert.rejects(controller.executeLocalDesktopComputerCall(first), /will not be replayed/);
    await assert.rejects(controller.executeLocalDesktopComputerCall(request("capture-b", capture, "session-b")), /Another bot is using/);
    controller.releaseLocalDesktopComputerSession({ agentId: "bot-b", sessionId: "session-a" });
    await assert.rejects(controller.executeLocalDesktopComputerCall(request("capture-b", capture, "session-b")), /Another bot is using/);
    assert.equal(approvals, 1);
    assert.equal(executions, 1);
    await controller.executeLocalDesktopComputerCall(request("click-a", click));
    controller.releaseLocalDesktopComputerSession({ agentId: "bot-a", sessionId: "session-a" });
    await controller.executeLocalDesktopComputerCall(request("capture-b", capture, "session-b"));
    assert.equal(executions, 3);
  } finally { controller.dispose(); }
});

test("cancellation retains local desktop busy state until the input adapter settles", async () => {
  const adapterStarted = deferred();
  const adapter = deferred();
  let executionSignal;
  let executions = 0;
  const controller = createRoutedComputerController({ getAccount: account, approve: async () => true, createComputer: () => ({ execute: async (_actions, signal) => {
    executions += 1;
    if (executions !== 1) return screenshot;
    executionSignal = signal;
    adapterStarted.resolve();
    return adapter.promise;
  } }) });
  try {
    const first = request("cancelled");
    const pending = controller.executeLocalDesktopComputerCall(first);
    let settled = false;
    void pending.then(() => { settled = true; }, () => { settled = true; });
    const rejected = assert.rejects(pending, /abort|session has ended/i);
    await adapterStarted.promise;
    assert.deepEqual(controller.cancelLocalDesktopComputerCall(first), { cancelled: true });
    assert.equal(executionSignal.aborted, true);
    await assert.rejects(controller.executeLocalDesktopComputerCall(request("while-busy", click)), /action is running/);
    controller.releaseLocalDesktopComputerSession({ agentId: "bot-a", sessionId: "session-a" });
    await assert.rejects(controller.executeLocalDesktopComputerCall(request("next-session", capture, "session-b")), /action is running/);
    assert.equal(settled, false);
    assert.equal(executions, 1);
    adapter.resolve(screenshot);
    await rejected;
    await controller.executeLocalDesktopComputerCall(request("next-session", capture, "session-b"));
    assert.equal(executions, 2);
  } finally { adapter.resolve(screenshot); controller.dispose(); }
});

function permissionFixture(initialPermission = "ask", initialDecision = true) {
  const state = { permission: initialPermission, decision: initialDecision, slot: "account-a", scopeId: "app-a/display-a", approvals: [], preparations: 0, executions: 0, failPreparation: false };
  const controller = createRoutedComputerController({
    getAccount: async () => ({ kind: "logged-in", authId: state.slot }),
    getLocalToolPermission: () => state.permission,
    approve: async approval => { state.approvals.push(approval); return state.decision; },
    createComputer: () => ({
      prepareApproval: async () => {
        state.preparations += 1;
        if (state.failPreparation) throw new Error("The frontmost desktop app changed since the last screenshot.");
        return { scopeId: state.scopeId };
      },
      execute: async () => { state.executions += 1; return screenshot; },
    }),
  });
  return { controller, state };
}

test("effective Always allow skips routine desktop consent but never OpenAI safety checks", async () => {
  const { controller, state } = permissionFixture("always");
  try {
    await controller.executeLocalDesktopComputerCall(request("capture"));
    await controller.executeLocalDesktopComputerCall(request("click", click));
    assert.equal(state.approvals.length, 0);
    const result = await controller.executeLocalDesktopComputerCall(request("checked-click", click, "session-a", checks));
    assert.deepEqual(result.acknowledgedSafetyChecks, checks);
    assert.equal(state.approvals.length, 1);
    assert.equal(state.approvals[0].canAllowTask, false);
    state.decision = false;
    await assert.rejects(controller.executeLocalDesktopComputerCall(request("denied-safety", click, "session-a", checks)), /denied by the user/);
    assert.equal(state.executions, 3);
    await assert.rejects(controller.executeLocalDesktopComputerCall(request("denied-safety", click, "session-a", checks)), /will not be replayed/);
  } finally { controller.dispose(); }
});

test("effective Never allow blocks desktop preparation and invalidates prior task consent", async () => {
  const { controller, state } = permissionFixture("never");
  try {
    await assert.rejects(controller.executeLocalDesktopComputerCall(request("disabled")), /disabled in settings/);
    assert.equal(state.preparations, 0);
    assert.equal(state.executions, 0);
    assert.equal(state.approvals.length, 0);
    state.permission = "ask";
    state.decision = "allow-task";
    await controller.executeLocalDesktopComputerCall(request("consent"));
    state.permission = "never";
    await assert.rejects(controller.executeLocalDesktopComputerCall(request("disabled-click", click)), /disabled in settings/);
    state.permission = "ask";
    await controller.executeLocalDesktopComputerCall(request("new-consent"));
    assert.equal(state.approvals.length, 2);
    assert.equal(state.approvals[1].firstCapture, true);
  } finally { controller.dispose(); }
});

test("Ask offers explicit task consent while keeping one-shot consent and individual safety checks", async () => {
  const { controller, state } = permissionFixture("ask", "allow-task");
  try {
    await controller.executeLocalDesktopComputerCall(request("capture"));
    assert.equal(state.approvals[0].canAllowTask, true);
    assert.equal(state.approvals[0].firstCapture, true);
    await controller.executeLocalDesktopComputerCall(request("click", click));
    await controller.executeLocalDesktopComputerCall(request("recapture"));
    assert.equal(state.approvals.length, 1);
    state.decision = true;
    await controller.executeLocalDesktopComputerCall(request("safety", click, "session-a", checks));
    assert.equal(state.approvals.length, 2);
    assert.equal(state.approvals[1].canAllowTask, false);
    await controller.executeLocalDesktopComputerCall(request("next-click", click));
    assert.equal(state.approvals.length, 2);
    controller.releaseLocalDesktopComputerSession({ agentId: "bot-a", sessionId: "session-a" });
    await controller.executeLocalDesktopComputerCall(request("one-shot-capture"));
    await controller.executeLocalDesktopComputerCall(request("one-shot-click", click));
    assert.equal(state.approvals.length, 4);
  } finally { controller.dispose(); }
});

test("task consent is revoked on release, cancellation, reset, account/task changes or stale focus", async () => {
  for (const reason of ["release", "cancel", "reset", "account", "task", "stale-focus"]) {
    const { controller, state } = permissionFixture("ask", "allow-task");
    try {
      await controller.executeLocalDesktopComputerCall(request("capture"));
      if (reason === "release") controller.releaseLocalDesktopComputerSession({ agentId: "bot-a", sessionId: "session-a" });
      if (reason === "cancel") controller.cancelLocalDesktopComputerCall(request("capture"));
      if (reason === "reset") controller.reset();
      if (reason === "account") {
        state.slot = "account-b";
        await assert.rejects(controller.executeLocalDesktopComputerCall(request("changed-account", click)), /account or task changed/);
      }
      if (reason === "task") await assert.rejects(controller.executeLocalDesktopComputerCall({ ...request("changed-task", click), taskPrompt: "A different task." }), /account or task changed/);
      if (reason === "stale-focus") {
        state.failPreparation = true;
        await assert.rejects(controller.executeLocalDesktopComputerCall(request("stale-focus", click)), /frontmost desktop app changed/);
        state.failPreparation = false;
      }
      await controller.executeLocalDesktopComputerCall(request("new-capture"));
      assert.equal(state.approvals.length, 2, reason);
      assert.equal(state.approvals[1].firstCapture, true, reason);
    } finally { controller.dispose(); }
  }
});

test("a changed app or display scope requires a fresh capture and new task consent", async () => {
  for (const nextScope of ["app-b/display-a", "app-a/display-b"]) {
    const { controller, state } = permissionFixture("ask", "allow-task");
    try {
      await controller.executeLocalDesktopComputerCall(request("capture"));
      state.scopeId = nextScope;
      await assert.rejects(controller.executeLocalDesktopComputerCall(request("stale-input", click)), /app or display changed/);
      assert.equal(state.executions, 1);
      await controller.executeLocalDesktopComputerCall(request("new-capture"));
      assert.equal(state.approvals.length, 2);
      assert.equal(state.approvals[1].firstCapture, true);
      await controller.executeLocalDesktopComputerCall(request("new-input", click));
      assert.equal(state.approvals.length, 2);
    } finally { controller.dispose(); }
  }
});

test("Always allow is rechecked immediately before desktop input when a setting changes during account binding", async () => {
  let bindings = 0;
  let permission = "always";
  let executions = 0;
  const controller = createRoutedComputerController({
    getAccount: async () => { if (++bindings === 3) permission = "ask"; return { kind: "logged-in", authId: "account-a" }; },
    getLocalToolPermission: () => permission,
    approve: async () => assert.fail("There is no approval for an action that began under Always allow."),
    createComputer: () => ({ execute: async () => { executions += 1; return screenshot; } }),
  });
  try {
    await assert.rejects(controller.executeLocalDesktopComputerCall(request("permission-changed")), /permission changed/);
    assert.equal(executions, 0);
  } finally { controller.dispose(); }
});
