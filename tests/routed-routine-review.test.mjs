import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = await mkdtemp(path.join(os.tmpdir(), "grok-routine-review-"));
test.after(() => rm(temporary, { recursive: true, force: true }));
await build({
  entryPoints: {
    controller: path.join(root, "source/electron-main/automations/routed-routine-review.ts"),
    proposal: path.join(root, "source/node-agent-coordinator/routed-routines.ts"),
  },
  outdir: temporary, bundle: true, format: "esm", platform: "node", target: "node22", outExtension: { ".js": ".mjs" },
  plugins: [{ name: "test-electron-dialog", setup(builder) {
    builder.onResolve({ filter: /^electron$/ }, () => ({ path: "electron", namespace: "test-electron-dialog" }));
    builder.onLoad({ filter: /.*/, namespace: "test-electron-dialog" }, () => ({ contents: `
      export const BrowserWindow = {
        getFocusedWindow: () => globalThis.__routineReviewDialog?.window ?? null,
        getAllWindows: () => globalThis.__routineReviewDialog?.windows ?? [],
      };
      export const dialog = { showMessageBox: async (window, options) => {
        const state = globalThis.__routineReviewDialog;
        state.calls.push({ window, options });
        return { response: state.response ?? 0 };
      } };
    `, loader: "js" }));
  } }],
});
const { createRoutedRoutineReviewController } = await import(pathToFileURL(path.join(temporary, "controller.mjs")));
const { routedRoutineReviewDigest } = await import(pathToFileURL(path.join(temporary, "proposal.mjs")));

const saved = { id: "inbox-watch", name: "Inbox follow-up", prompt: "Report only messages needing my reply.", trigger: { type: "email", provider: "gmail", account: "*", kind: "new" }, isEnabled: false, createdAt: 1_000, lastRunAt: null, nextRunAt: null };
const sessionId = randomUUID();
function proposal(overrides = {}) {
  const value = { proposalId: randomUUID(), sessionId, digest: "", toolCallId: "call-1", agentId: "bot-a", agentName: "Provider supplied name", taskPrompt: "Please enable my inbox follow-up.", action: "resume", routineId: saved.id, before: structuredClone(saved), after: { name: saved.name, prompt: saved.prompt, trigger: structuredClone(saved.trigger), isEnabled: true }, ...overrides };
  value.digest = routedRoutineReviewDigest(value);
  return value;
}
function fixture(overrides = {}) {
  const state = { account: { kind: "logged-in", authId: "account-a" }, agent: { agentName: "Actual inbox bot", routines: [structuredClone(saved)] }, approvals: [], reads: 0 };
  const controller = createRoutedRoutineReviewController({
    getAccount: async () => state.account,
    getAgentRoutines: async () => { state.reads += 1; return state.agent; },
    approve: async (shown, signal) => { state.approvals.push({ shown, signal }); return true; },
    ...overrides,
  });
  return { controller, state };
}
function deferred() { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; }

test("review shows actual bot and exact configuration, ignores timing updates, and consumes each proposal or tool call once", async () => {
  const f = fixture({ approve: async (shown, signal) => {
    f.state.approvals.push({ shown, signal });
    f.state.agent.routines[0].lastRunAt = 5_000;
    f.state.agent.routines[0].nextRunAt = 6_000;
    return true;
  } });
  try {
    const request = proposal();
    assert.deepEqual(await f.controller.reviewRoutedRoutineMutation(request), { approved: true });
    assert.equal(f.state.reads, 2);
    assert.equal(f.state.approvals[0].shown.agentName, "Actual inbox bot");
    assert.deepEqual(f.state.approvals[0].shown.after, request.after);
    assert.equal(f.state.approvals[0].shown.digest, routedRoutineReviewDigest(f.state.approvals[0].shown));
    assert.equal(f.state.agent.routines[0].isEnabled, false, "review authority does not save or enable a routine");
    await assert.rejects(f.controller.reviewRoutedRoutineMutation(request), /will not be replayed/);
    await assert.rejects(f.controller.reviewRoutedRoutineMutation(proposal()), /tool call was already reviewed/);
    assert.equal(f.state.approvals.length, 1);
    assert.deepEqual(await f.controller.reviewRoutedRoutineMutation(proposal({ sessionId: randomUUID() })), { approved: true });
  } finally { f.controller.dispose(); }
});

test("invalid digest, malformed proposal, missing bot, and changed or missing saved routine never reach the approval dialog", async () => {
  const f = fixture();
  try {
    for (const request of [null, [], { ...proposal(), digest: "0".repeat(64) }, { ...proposal(), after: { ...proposal().after, prompt: "Do something else." } }, proposal({ action: "delete", after: proposal().after }), proposal({ taskPrompt: "x".repeat(4_001) })]) {
      await assert.rejects(f.controller.reviewRoutedRoutineMutation(request));
    }
    assert.equal(f.state.reads, 0);
    for (const agent of [null, { agentName: "Actual inbox bot", routines: [] }, { agentName: "Actual inbox bot", routines: [{ ...saved, prompt: "A newer saved instruction." }] }]) {
      f.state.agent = agent;
      await assert.rejects(f.controller.reviewRoutedRoutineMutation(proposal({ toolCallId: randomUUID() })), /no longer available|not found uniquely|saved routine changed/);
    }
    assert.equal(f.state.approvals.length, 0);
  } finally { f.controller.dispose(); }
});

test("account departure, coordinator reset, and changed saved configuration fence approval already in progress", async () => {
  for (const mode of ["account", "signout", "reset", "dispose", "config", "deleted", "bot-name"]) {
    const started = deferred();
    const verdict = deferred();
    const f = fixture({ approve: async () => { started.resolve(); return verdict.promise; } });
    const work = f.controller.reviewRoutedRoutineMutation(proposal());
    const rejected = assert.rejects(work, /account changed|Sign in|session has ended|saved routine changed|not found uniquely|bot changed/);
    try {
      await started.promise;
      if (mode === "account") f.state.account = { kind: "logged-in", authId: "account-b" };
      else if (mode === "signout") f.state.account = { kind: "logged-out" };
      else if (mode === "reset" || mode === "dispose") f.controller[mode]();
      else if (mode === "config") f.state.agent.routines[0].trigger = { type: "cron", schedule: "0 9 * * 1-5" };
      else if (mode === "deleted") f.state.agent.routines = [];
      else f.state.agent.agentName = "Renamed bot";
      verdict.resolve(true);
      await rejected;
    } finally { verdict.resolve(false); f.controller.dispose(); }
  }
});

test("denial and targeted cancellation end review without permitting replay; unrelated cancellation cannot cancel another bot", async () => {
  const denied = fixture({ approve: async () => false });
  try {
    const request = proposal();
    assert.deepEqual(await denied.controller.reviewRoutedRoutineMutation(request), { approved: false });
    await assert.rejects(denied.controller.reviewRoutedRoutineMutation(request), /will not be replayed/);
  } finally { denied.controller.dispose(); }
  const started = deferred();
  const verdict = deferred();
  let signal;
  const f = fixture({ approve: async (_shown, current) => { signal = current; started.resolve(); return verdict.promise; } });
  try {
    const request = proposal();
    const work = f.controller.reviewRoutedRoutineMutation(request);
    const rejected = assert.rejects(work, /cancelled/);
    await started.promise;
    assert.deepEqual(f.controller.cancelRoutedRoutineMutation({ proposalId: request.proposalId, agentId: "bot-b" }), { cancelled: false });
    assert.equal(signal.aborted, false);
    await assert.rejects(f.controller.reviewRoutedRoutineMutation(proposal({ toolCallId: "another-call" })), /Another routine review is open/);
    assert.deepEqual(f.controller.cancelRoutedRoutineMutation({ proposalId: request.proposalId, agentId: request.agentId }), { cancelled: true });
    await rejected;
    assert.equal(signal.aborted, true);
    verdict.resolve(true);
    await assert.rejects(f.controller.reviewRoutedRoutineMutation(request), /will not be replayed/);
  } finally { verdict.resolve(false); f.controller.dispose(); }
});

test("default native review requires a real window, defaults to cancel, and includes complete before and after instructions and trigger scopes", async () => {
  const f = fixture({ approve: undefined });
  try {
    globalThis.__routineReviewDialog = { calls: [], windows: [] };
    await assert.rejects(f.controller.reviewRoutedRoutineMutation(proposal()), /Open the Grok Bot window/);
    const window = { isDestroyed: () => false };
    globalThis.__routineReviewDialog = { calls: [], windows: [window], response: 0 };
    assert.deepEqual(await f.controller.reviewRoutedRoutineMutation(proposal({ toolCallId: "native-review" })), { approved: false });
    const [{ window: actualWindow, options }] = globalThis.__routineReviewDialog.calls;
    assert.equal(actualWindow, window);
    assert.equal(options.defaultId, 0);
    assert.equal(options.cancelId, 0);
    assert.equal(options.signal instanceof AbortSignal, true);
    assert.match(options.message, /Resume.*Actual inbox bot/);
    for (const value of ["Current routine:", "Proposed routine:", saved.prompt, saved.name, '"account": "*"', '"provider": "gmail"', "State: Paused", "State: Enabled"]) assert.equal(options.detail.includes(value), true, value);
  } finally { delete globalThis.__routineReviewDialog; f.controller.dispose(); }
});
