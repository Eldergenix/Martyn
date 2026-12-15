import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test, { after } from "node:test";
import { build } from "esbuild";

const require = createRequire(import.meta.url);
const directory = await mkdtemp(join(tmpdir(), "praxa-approval-contract-"));
after(async () => { await rm(directory, { recursive: true, force: true }); });
const output = join(directory, "approvals.mjs");
await build({
  stdin: { contents: [
    'export { createPraxaApprovals } from "./source/node-agent-coordinator/praxa-approvals.ts";',
    'export { createPraxaPlatformApprovals } from "./source/node-agent-coordinator/praxa-platform-approvals.ts";',
    'export { parsePraxaApprovalSnapshot, parsePraxaApprovalView, parsePraxaApprovalReview, parsePraxaExecReview } from "./source/shared/praxa-approvals.ts";',
    'export { parsePraxaApprovalReviewInput } from "./source/shared/praxa-approval-review.ts";',
    'export { ApprovalSchema, OperationSchema, ApprovalDecisionRequestSchema } from "@praxa/agent-sdk/contracts";',
  ].join("\n"), resolveDir: process.cwd(), loader: "ts" },
  bundle: true, outfile: output, platform: "node", format: "esm",
  alias: { "@praxa/agent-sdk/contracts": require.resolve("@praxa/agent-sdk/contracts") },
});
const { createPraxaApprovals, createPraxaPlatformApprovals, parsePraxaApprovalSnapshot, parsePraxaApprovalView, parsePraxaApprovalReview, parsePraxaApprovalReviewInput, parsePraxaExecReview, ApprovalSchema, OperationSchema, ApprovalDecisionRequestSchema } = await import(pathToFileURL(output).href);
const secret = "private-test-value-never-send-to-renderer";

const hotelSearchUrl = "https://www.booking.com/searchresults.html?ss=Chicago%2C%20Illinois%2C%20United%20States&checkin=2026-10-16&checkout=2026-10-18&group_adults=1&no_rooms=1&group_children=0";
function platformBrowserFixture(url = hotelSearchUrl) {
  const state = { current: true, calls: [], approval: { id: "native-approval", operationId: "submission:browser:original-call",
    userId: "native-user", productId: "native-product", conversationId: "native-conversation", submissionId: "native-submission",
    revision: 0, status: "pending", intent: { hash: "exact-intent-hash", toolName: "praxa_browser_navigate",
      summary: "Review browser navigate on about:blank.", arguments: { action: { type: "navigate", url }, pageUrl: "about:blank", element: null } } } };
  const approvals = createPraxaPlatformApprovals({ userId: "native-user", productId: "native-product",
    client: { approvals: {
      list: async () => [structuredClone(state.approval)], get: async () => structuredClone(state.approval),
      respond: async (id, request) => { state.calls.push([id, request]); state.approval = { ...state.approval,
        revision: state.approval.revision + 1, status: request.decision === "approve" ? "approved" : "rejected" };
        return structuredClone(state.approval); },
    } }, assertCurrent: () => { if (!state.current) throw new Error("The account changed."); },
    resolveConversation: async () => ({ conversationId: "native-conversation" }), isPlatform: async () => true });
  const dispatch = (method, args) => approvals.dispatch(method, args, new AbortController().signal);
  const read = async () => (await dispatch("getPraxaApprovals", { agentId: "native-desktop" })).value.items[0];
  const args = view => ({ agentId: "native-desktop", approvalId: view.id, operationId: view.operationId,
    expectedRevision: view.revision, expectedOperationRevision: view.operationRevision, actionFingerprint: view.actionFingerprint,
    snapshotFingerprint: view.snapshotFingerprint, operationIdentity: view.operationIdentity });
  return { state, dispatch, read, args };
}

test("platform browser review reveals the complete saved public navigation without URL normalization and approves once", async () => {
  for (const url of [hotelSearchUrl, "https://example.com", "https://example.com/public/reference"]) {
    const f = platformBrowserFixture(url), view = await f.read();
    assert.equal(view.canApprove, true); assert.equal(view.requiresReveal, true);
    await assert.rejects(f.dispatch("decidePraxaApproval", { ...f.args(view), decision: "approve" }), /Reveal the exact saved action/);
    assert.equal(f.state.calls.length, 0);
    const reveal = (await f.dispatch("revealPraxaApproval", f.args(view))).value;
    assert.equal(reveal.argumentsJson, JSON.stringify(f.state.approval.intent.arguments, null, 2));
    assert.equal(JSON.parse(reveal.argumentsJson).action.url, url);
    const approved = (await f.dispatch("decidePraxaApproval", { ...f.args(view), decision: "approve" })).value;
    assert.equal(approved.state, "approved"); assert.equal(approved.canDecide, false);
    assert.deepEqual(f.state.calls, [[view.id, { decision: "approve", intentHash: "exact-intent-hash", expectedRevision: 0 }]]);
    await assert.rejects(f.dispatch("decidePraxaApproval", { ...f.args(view), decision: "approve" }), /approval changed/);
    assert.equal(f.state.calls.length, 1);
  }
});

test("platform browser review withholds credential URLs, unknown queries and payloads while retaining denial", async () => {
  const changes = [
    args => { args.action.url += "&token=private"; },
    args => { args.action.url += "&signature=private"; },
    args => { args.action.url += "&filter=private"; },
    args => { args.action.url += "&ss=Chicago"; },
    args => { args.action.url = "https://private:password@www.booking.com/searchresults.html?ss=Chicago"; },
    args => { args.action.url += "#access_token=private"; },
    args => { args.action.url = "https://www.booking.com/searchresults.html?ss=sk-livecredential"; },
    args => { args.action.url = "https://www.booking.com/searchresults.html?ss=Bearer%20private"; },
    args => { args.action.url = "https://www.booking.com/searchresults.html?ss=%2573%256b%252dprivate"; },
    args => { args.action.url = "https://www.booking.com/searchresults.html?ss=Chicago&checkin=2026-02-30"; },
    args => { args.action.url = "https://other.example/search?ss=Chicago"; },
    args => { args.action.url = "javascript:alert(1)"; },
    args => { args.action.url = "https://example.com/private?key=private"; },
    args => { args.action.url = "https://example.com/%73%6b-private"; },
    args => { args.action.url = "https://example.com/" + "x".repeat(8192); },
    args => { args.action.extra = "unknown saved input"; },
    args => { args.privateInput = "unknown saved input"; },
    args => { args.element = { id: "unknown" }; },
    args => { args.pageUrl = "https://example.com/?token=private"; },
  ];
  for (const change of changes) {
    const f = platformBrowserFixture(); change(f.state.approval.intent.arguments);
    const view = await f.read(); assert.equal(view.canApprove, false); assert.equal(view.canDecide, true);
    await assert.rejects(f.dispatch("revealPraxaApproval", f.args(view)), /unavailable for review/);
    await assert.rejects(f.dispatch("decidePraxaApproval", { ...f.args(view), decision: "approve" }), /Reveal the exact saved action/);
    assert.equal(f.state.calls.length, 0);
    assert.equal((await f.dispatch("decidePraxaApproval", { ...f.args(view), decision: "deny" })).value.state, "denied");
    assert.equal(f.state.calls.length, 1);
  }
});

test("platform browser review accepts the same verified public page for exact target actions and preserves secret guards", async () => {
  for (const action of [{ type: "click", snapshotId: "saved-snapshot", elementId: "saved-element" },
    { type: "fill", snapshotId: "saved-snapshot", elementId: "saved-element", value: "Chicago" },
    { type: "press", snapshotId: "saved-snapshot", elementId: "saved-element", key: "Enter" }]) {
    const f = platformBrowserFixture(); f.state.approval.intent.toolName = `praxa_browser_${action.type}`;
    f.state.approval.intent.arguments = { action, pageUrl: hotelSearchUrl,
      element: { id: "saved-element", tag: "button", role: "button", type: "", text: "Search", href: "" } };
    const view = await f.read(); assert.equal(view.canApprove, true);
    const review = (await f.dispatch("revealPraxaApproval", f.args(view))).value;
    assert.deepEqual(JSON.parse(review.argumentsJson), f.state.approval.intent.arguments);
    for (const change of [args => { args.element.type = "password"; }, args => { args.element.extra = "unknown"; },
      args => { args.element.href = "https://example.com/?token=private"; }, args => { args.element.id = "other-element"; },
      args => { args.element.text = "Bearer private"; }, args => { args.action.secret = "private"; }]) {
      const saved = structuredClone(f.state.approval.intent.arguments); change(f.state.approval.intent.arguments);
      assert.equal((await f.read()).canApprove, false); f.state.approval.intent.arguments = saved;
    }
  }
});

test("platform browser review invalidates a reveal after saved identity, arguments or authority changes", async () => {
  for (const change of [state => { state.approval.revision++; }, state => { state.approval.intent.hash = "different"; },
    state => { state.approval.intent.arguments.action.url = "https://example.com/different"; },
    state => { state.approval.userId = "other"; }, state => { state.approval.conversationId = "other"; },
    state => { state.current = false; }]) {
    const f = platformBrowserFixture(), view = await f.read();
    await f.dispatch("revealPraxaApproval", f.args(view)); change(f.state);
    await assert.rejects(f.dispatch("decidePraxaApproval", { ...f.args(view), decision: "approve" }));
    assert.equal(f.state.calls.length, 0);
  }
});

function fixture() {
  const state = { current: true, calls: [], failAfterDecision: false, decisionOperationState: "completed",
    computer: { id: "computer-one", generation: "generation-one", state: "running" },
    chat: { productId: "product-one", conversationId: "conversation-one", kind: "dm", desktopId: "desktop-one", participants: [] },
    approval: ApprovalSchema.parse({ id: "approval-one", productId: "product-one", conversationId: "conversation-one",
      operationId: "operation-one", revision: 1, state: "pending", expiresAt: new Date(Date.now() + 600_000).toISOString(),
      actionFingerprint: "action-one", snapshotFingerprint: "snapshot-one", summary: secret,
      snapshot: { capability: "computer", action: "exec", arguments: { cwd: "/workspace/artifacts", timeoutMs: 10_000,
        command: `python3 -c 'print("${secret}")'`, env: { TASK_PRIVATE: secret } } } }),
    operation: OperationSchema.parse({ id: "operation-one", conversationId: "conversation-one", capability: "computer", action: "exec",
      state: "waiting_for_approval", revision: 1, approvalId: "approval-one", actionFingerprint: "action-one", snapshotFingerprint: "snapshot-one",
      idempotencyKey: "original-command-key", resource: { kind: "computer", id: "computer-one", generation: "generation-one", revision: 1 },
      result: { privateValue: secret } }),
  };
  const client = {
    approvals: {
      list: async query => { state.calls.push(["list", query]); return { items: [structuredClone(state.approval)], nextCursor: "older-page" }; },
      get: async id => { state.calls.push(["approval.get", id]); return structuredClone(state.approval); },
      decide: async (id, raw) => {
        const request = ApprovalDecisionRequestSchema.parse(raw);
        state.calls.push(["decide", id, request]);
        state.approval = ApprovalSchema.parse({ ...state.approval, state: request.decision === "approve" ? "approved" : "denied", revision: state.approval.revision + 1 });
        state.operation = OperationSchema.parse({ ...state.operation, state: request.decision === "approve" ? state.decisionOperationState : "cancelled", revision: state.operation.revision + 1 });
        if (state.failAfterDecision) throw new Error(`Transport lost after decision: ${secret}`);
        return structuredClone(state.approval);
      },
    },
    operations: {
      get: async id => { state.calls.push(["operation.get", id]); return structuredClone(state.operation); },
      execute: async () => { state.calls.push(["execute"]); throw new Error("A replacement command must never be submitted"); },
      resume: async (id, request) => { state.calls.push(["resume", id, request]); return structuredClone(state.operation); },
      reconcile: async id => { state.calls.push(["reconcile", id]); state.operation = OperationSchema.parse({ ...state.operation, state: "completed", revision: state.operation.revision + 1 }); return structuredClone(state.operation); },
    },
    computer: { get: async () => { state.calls.push(["computer.get"]); return structuredClone(state.computer); } },
  };
  const approvals = createPraxaApprovals({ client, productId: "product-one", resolveConversation: async id => {
    assert.equal(id, "desktop-one"); return structuredClone(state.chat);
  }, assertCurrent: () => { if (!state.current) throw new Error("The account changed."); } });
  const dispatch = (method, args) => approvals.dispatch(method, args, new AbortController().signal);
  const read = async () => {
    const snapshot = parsePraxaApprovalSnapshot((await dispatch("getPraxaApprovals", { agentId: "desktop-one" })).value);
    assert.ok(snapshot); return snapshot.items[0];
  };
  const args = view => ({ agentId: "desktop-one", approvalId: view.id, operationId: view.operationId,
    expectedRevision: view.revision, expectedOperationRevision: view.operationRevision,
    actionFingerprint: view.actionFingerprint, snapshotFingerprint: view.snapshotFingerprint, operationIdentity: view.operationIdentity });
  return { state, client, approvals, dispatch, read, args };
}

function savedAction(candidate, action, argumentsValue, capability = "computer") {
  candidate.state.operation.capability = capability; candidate.state.operation.action = action;
  candidate.state.approval.snapshot = { capability, action, arguments: argumentsValue };
  if (capability !== "computer") delete candidate.state.operation.resource;
  return candidate;
}

test("fresh exact approval reads the original saved operation without executing or submitting a replacement", async () => {
  const { state, read, args, dispatch } = fixture();
  const view = await read();
  assert.equal(view.canApprove, true); assert.equal(view.canDecide, true);
  assert.match(view.reviewNotice, /entire original command, including hidden content/);
  assert.equal(JSON.stringify(view).includes(secret), false);
  assert.equal("snapshot" in view, false); assert.equal("result" in view, false);
  assert.ok(view.details.some(item => item.label === "Folder" && item.value === "/workspace/artifacts"));
  await dispatch("revealPraxaApprovalExec", args(view));
  state.calls.length = 0;
  const saved = parsePraxaApprovalView((await dispatch("decidePraxaApproval", { ...args(view), decision: "approve" })).value);
  assert.ok(saved); assert.equal(saved.operationId, view.operationId); assert.equal(saved.operationIdentity, view.operationIdentity);
  assert.equal(saved.state, "approved"); assert.equal(saved.operationState, "completed");
  assert.deepEqual(state.calls.map(call => call[0]), ["approval.get", "operation.get", "computer.get", "decide", "operation.get"]);
  assert.deepEqual(state.calls.find(call => call[0] === "decide"), ["decide", view.id, { decision: "approve", expectedRevision: view.revision, actionFingerprint: view.actionFingerprint, snapshotFingerprint: view.snapshotFingerprint }]);
  assert.equal(state.calls.some(call => call[0] === "execute" || call[0] === "resume"), false);
});

test("stale revisions, original identity, account, product, chat and Computer generation are fenced before a decision", async () => {
  const cases = [
    state => { state.approval.revision += 1; },
    state => { state.operation.revision += 1; },
    state => { state.operation.idempotencyKey = "replacement-key"; },
    state => { state.operation.grantId = "replacement-grant"; },
    state => { state.operation.approvalId = "another-approval"; },
    state => { state.current = false; },
    state => { state.approval.productId = "another-product"; },
    state => { state.chat.productId = "another-product"; },
    state => { state.approval.conversationId = "another-chat"; },
    state => { state.operation.conversationId = "another-chat"; },
    state => { state.computer.generation = "another-generation"; },
    state => { state.approval.expiresAt = new Date(Date.now() - 1000).toISOString(); },
  ];
  for (const change of cases) {
    const { state, read, args, dispatch } = fixture();
    const view = await read(); await dispatch("revealPraxaApprovalExec", args(view)); state.calls.length = 0; change(state);
    await assert.rejects(dispatch("decidePraxaApproval", { ...args(view), decision: "approve" }));
    assert.equal(state.calls.some(call => ["decide", "resume", "execute"].includes(call[0])), false);
  }
});

test("review omits heredoc bodies and common unquoted credential arguments while retaining typed bounds", async () => {
  for (const command of [
    `python3 <<'PY'\nprivate_note = ${secret}\nPY`,
    `curl --user short-private-password https://example.com/report?token=${secret}`,
    `TASK_PRIVATE=short-private-password python3 -c '${secret}'`,
  ]) {
    const { state, read } = fixture();
    state.approval.snapshot.arguments.command = command;
    const view = await read();
    assert.equal(view.canApprove, true); assert.equal(view.previewRedacted, true);
    assert.equal(JSON.stringify(view).includes(secret), false);
    assert.equal(JSON.stringify(view).includes("short-private-password"), false);
    assert.ok(view.details.some(item => item.label === "Time limit" && item.value === "10 seconds"));
  }
});

test("account changes while canonical data is being read reject the decision", async () => {
  const { state, client, read, args, dispatch } = fixture();
  const view = await read(); state.calls.length = 0;
  client.approvals.get = async id => { state.calls.push(["approval.get", id]); state.current = false; return structuredClone(state.approval); };
  await assert.rejects(dispatch("decidePraxaApproval", { ...args(view), decision: "approve" }), /account changed/);
  assert.deepEqual(state.calls.map(call => call[0]), ["approval.get"]);
});

test("an unconfirmed decision never replays; a fresh canonical read permits only reconciliation of an uncertain original", async () => {
  const { state, read, args, dispatch } = fixture();
  const view = await read(); await dispatch("revealPraxaApprovalExec", args(view)); state.calls.length = 0; state.failAfterDecision = true; state.decisionOperationState = "outcome_unknown";
  await assert.rejects(dispatch("decidePraxaApproval", { ...args(view), decision: "approve" }), error => !error.message.includes(secret));
  assert.equal(state.calls.filter(call => call[0] === "decide").length, 1);
  await assert.rejects(dispatch("decidePraxaApproval", { ...args(view), decision: "approve" }), /out of date/);
  assert.equal(state.calls.filter(call => call[0] === "decide").length, 1);
  const refreshed = await read();
  assert.equal(refreshed.state, "approved"); assert.equal(refreshed.canDecide, false); assert.equal(refreshed.canResume, false); assert.equal(refreshed.canReconcile, true);
  await assert.rejects(dispatch("resumePraxaApprovedOperation", args(refreshed)), /cannot be resumed/);
  assert.equal(state.calls.some(call => call[0] === "resume" || call[0] === "execute"), false);
  const reconciled = parsePraxaApprovalView((await dispatch("reconcilePraxaApprovalOperation", args(refreshed))).value);
  assert.equal(reconciled.operationId, view.operationId); assert.equal(reconciled.operationState, "completed");
  assert.deepEqual(state.calls.filter(call => call[0] === "reconcile"), [["reconcile", view.operationId]]);
});

test("explicit exec reveal reads only the exact current pair and fences stale or oversized private input", async () => {
  const current = fixture();
  current.state.approval.snapshot.arguments.command = "cat > /workspace/script.py <<'PY'\nprint(2 + 4 + 6 + 8)\nPY";
  const view = await current.read();
  await assert.rejects(current.dispatch("decidePraxaApproval", { ...current.args(view), decision: "approve" }), /Reveal the exact saved command/);
  current.state.calls.length = 0;
  const raw = (await current.dispatch("revealPraxaApprovalExec", current.args(view))).value;
  const review = parsePraxaExecReview(raw, view);
  assert.ok(review);
  assert.equal(review.command, current.state.approval.snapshot.arguments.command);
  assert.equal(review.cwd, "/workspace/artifacts");
  assert.equal(review.timeoutMs, 10_000);
  assert.deepEqual(review.environmentKeys, ["TASK_PRIVATE"]);
  assert.deepEqual(Object.keys(raw).sort(), ["approvalId", "operationId", "operationIdentity", "revision", "operationRevision",
    "actionFingerprint", "snapshotFingerprint", "productId", "conversationId", "command", "cwd", "timeoutMs", "environmentKeys"].sort());
  assert.equal(JSON.stringify(raw).includes(secret), false);
  assert.deepEqual(current.state.calls, [["approval.get", view.id], ["operation.get", view.operationId]]);
  assert.equal(parsePraxaExecReview(raw, { ...view, operationRevision: view.operationRevision + 1 }), null);
  const saved = (await current.dispatch("decidePraxaApproval", { ...current.args(view), decision: "approve" })).value;
  assert.equal(saved.state, "approved");
  assert.equal(current.state.calls.filter(call => call[0] === "decide").length, 1);
  assert.equal(current.state.calls.some(call => call[0] === "execute"), false);

  for (const change of [
    state => { state.approval.revision += 1; },
    state => { state.operation.revision += 1; },
    state => { state.operation.idempotencyKey = "another-command"; },
    state => { state.approval.productId = "another-product"; },
    state => { state.approval.conversationId = "another-chat"; },
    state => { state.operation.approvalId = "another-approval"; },
    state => { state.approval.snapshot.arguments.command = "x".repeat(32769); },
    state => { state.current = false; },
  ]) {
    const candidate = fixture();
    const original = await candidate.read(); candidate.state.calls.length = 0; change(candidate.state);
    await assert.rejects(candidate.dispatch("revealPraxaApprovalExec", candidate.args(original)));
    assert.equal(candidate.state.calls.some(call => ["decide", "execute", "resume", "reconcile"].includes(call[0])), false);
  }
  const drift = fixture();
  const original = await drift.read(); drift.state.calls.length = 0;
  drift.client.operations.get = async () => { drift.state.current = false; return structuredClone(drift.state.operation); };
  await assert.rejects(drift.dispatch("revealPraxaApprovalExec", drift.args(original)), /account changed/);
  assert.equal(drift.state.calls.some(call => ["decide", "execute"].includes(call[0])), false);
});

test("unsupported review types can be denied but cannot be approved through this desktop projection", async () => {
  const { state, read, args, dispatch } = fixture();
  state.operation.capability = "travel"; state.operation.action = "book";
  state.approval.snapshot = { capability: "travel", action: "book", arguments: { privateValue: secret } };
  const view = await read();
  assert.equal(view.canDecide, true); assert.equal(view.canApprove, false); assert.equal(JSON.stringify(view).includes(secret), false);
  await assert.rejects(dispatch("decidePraxaApproval", { ...args(view), decision: "approve" }), /supported review/);
  assert.equal(state.calls.some(call => call[0] === "decide"), false);
  const denied = parsePraxaApprovalView((await dispatch("decidePraxaApproval", { ...args(view), decision: "deny" })).value);
  assert.equal(denied.state, "denied"); assert.equal(denied.operationState, "cancelled");
  assert.equal(state.calls.filter(call => call[0] === "decide").length, 1);
});

test("canonical file review requires Reveal of the exact full input and forwards only the original decision", async () => {
  for (const [action, input] of [
    ["mkdir", { path: `/workspace/${secret}`, recursive: true }],
    ["mkdir", { path: "/workspace/reports" }],
    ["writeFile", { path: `/workspace/${secret}.csv`, content: `name,value\n${secret},é\n`, encoding: "utf8" }],
    ["writeFile", { path: "/workspace/boundary.txt", content: "é".repeat(16384) }],
    ["writeFile", { path: "/workspace/bom.csv", content: "\ufeffname,city\nÉlodie,Paris\n" }],
    ["writeFile", { path: "/workspace/empty.csv", content: "" }],
  ]) {
    const candidate = savedAction(fixture(), action, input);
    const view = await candidate.read();
    assert.equal(view.canApprove, true); assert.equal(view.requiresReveal, true); assert.equal(view.reviewKind, action);
    assert.equal(JSON.stringify(view).includes(secret), false);
    await assert.rejects(candidate.dispatch("decidePraxaApproval", { ...candidate.args(view), decision: "approve" }), /Reveal the exact saved path/);
    await assert.rejects(candidate.dispatch("revealPraxaApprovalExec", candidate.args(view)));
    candidate.state.calls.length = 0;
    const raw = (await candidate.dispatch("revealPraxaApproval", candidate.args(view))).value;
    const review = parsePraxaApprovalReview(raw, view);
    assert.ok(review); assert.equal(review.kind, action); assert.equal(review.path, input.path);
    if (action === "writeFile") {
      assert.equal(review.content, input.content); assert.equal(review.encoding, "utf8");
      assert.equal(review.utf8Bytes, Buffer.byteLength(input.content, "utf8"));
      assert.equal(parsePraxaApprovalReview({ ...raw, content: `${input.content}x` }, view), null);
    } else assert.equal(review.recursive, input.recursive);
    assert.deepEqual(candidate.state.calls, [["approval.get", view.id], ["operation.get", view.operationId]]);
    candidate.state.calls.length = 0;
    const saved = (await candidate.dispatch("decidePraxaApproval", { ...candidate.args(view), decision: "approve" })).value;
    assert.equal(saved.operationId, view.operationId); assert.equal(saved.operationState, "completed");
    assert.deepEqual(candidate.state.calls.map(call => call[0]), ["approval.get", "operation.get", "computer.get", "decide", "operation.get"]);
    assert.deepEqual(candidate.state.calls.find(call => call[0] === "decide"), ["decide", view.id, { decision: "approve", expectedRevision: view.revision, actionFingerprint: view.actionFingerprint, snapshotFingerprint: view.snapshotFingerprint }]);
  }
});

test("file review fences reject stale, foreign or changed canonical input before forwarding a decision", async () => {
  const changes = [
    state => { state.approval.revision += 1; }, state => { state.operation.revision += 1; },
    state => { state.operation.idempotencyKey = "another-write"; }, state => { state.operation.approvalId = "another-approval"; },
    state => { state.approval.productId = "another-product"; }, state => { state.approval.conversationId = "another-chat"; },
    state => { state.current = false; }, state => { state.computer.generation = "another-generation"; },
    state => { state.approval.expiresAt = new Date(Date.now() - 1000).toISOString(); },
    state => { state.approval.snapshot.arguments.content = "different complete contents"; },
    state => { state.approval.snapshot.arguments.path = "/workspace/different.csv"; },
  ];
  for (const change of changes) {
    const candidate = savedAction(fixture(), "writeFile", { path: "/workspace/report.csv", content: "a,b\n1,2\n" });
    const view = await candidate.read();
    const raw = (await candidate.dispatch("revealPraxaApproval", candidate.args(view))).value;
    for (const mismatch of [{ productId: "other" }, { conversationId: "other" }, { revision: view.revision + 1 }, { operationRevision: view.operationRevision + 1 }, { actionFingerprint: "other" }, { snapshotFingerprint: "other" }]) {
      assert.equal(parsePraxaApprovalReview({ ...raw, ...mismatch }, view), null);
    }
    candidate.state.calls.length = 0; change(candidate.state);
    await assert.rejects(candidate.dispatch("decidePraxaApproval", { ...candidate.args(view), decision: "approve" }));
    assert.equal(candidate.state.calls.some(call => ["decide", "execute", "resume"].includes(call[0])), false);
  }
  const drift = savedAction(fixture(), "writeFile", { path: "/workspace/report.csv", content: "complete" });
  const view = await drift.read();
  drift.client.operations.get = async () => { drift.state.current = false; return structuredClone(drift.state.operation); };
  await assert.rejects(drift.dispatch("revealPraxaApproval", drift.args(view)), /account changed/);
});

test("file review keeps oversized, non-UTF8, malformed and other writes unsupported and denyable", async () => {
  assert.equal(parsePraxaApprovalReviewInput("computer", "writeFile", { path: "/workspace/report.csv", content: "x".repeat(32769) }), null);
  for (const [action, input] of [
    ["writeFile", { path: "/workspace/report.csv", content: "é".repeat(16385) }],
    ["writeFile", { path: "/workspace/report.csv", content: "aGVsbG8=", encoding: "base64" }],
    ["writeFile", { path: "/workspace/report.csv", content: "\ud800" }],
    ["writeFile", { path: "/workspace/report.csv", content: "complete", arbitraryArgument: true }],
    ["mkdir", { path: "/workspace/\0bad" }], ["mkdir", { path: "/workspace/report", recursive: "true" }],
    ["rm", { path: "/workspace/report.csv" }],
  ]) {
    const candidate = savedAction(fixture(), action, input);
    const view = await candidate.read(); assert.equal(view.canApprove, false); assert.equal(view.canDecide, true);
    await assert.rejects(candidate.dispatch("revealPraxaApproval", candidate.args(view)));
    await assert.rejects(candidate.dispatch("decidePraxaApproval", { ...candidate.args(view), decision: "approve" }), /supported review/);
    const denied = (await candidate.dispatch("decidePraxaApproval", { ...candidate.args(view), decision: "deny" })).value;
    assert.equal(denied.state, "denied"); assert.equal(denied.operationId, view.operationId);
    assert.equal(candidate.state.calls.filter(call => call[0] === "decide").length, 1);
    assert.equal(candidate.state.calls.some(call => ["execute", "resume", "reconcile"].includes(call[0])), false);
  }
});

test("Airbnb catalogue review requires exact Reveal of the configured read and optional private artifact write", async () => {
  for (const input of [{}, { saveArtifact: false }, { saveArtifact: true }]) {
    const candidate = savedAction(fixture(), "airbnb_discover", input, "research");
    const view = await candidate.read(); assert.equal(view.canApprove, true); assert.equal(view.requiresReveal, true);
    assert.match(view.reviewNotice, /cannot search, book or pay/);
    if (input.saveArtifact === true) {
      assert.match(view.summary, /privately save/); assert.match(view.reviewNotice, /creates one private saved catalogue artifact/);
      assert.match(view.reviewNotice, /no unattended grant/);
    } else assert.match(view.reviewNotice, /no artifact or unattended grant/);
    assert.equal(view.details.find(detail => detail.label === "Artifacts").value, input.saveArtifact === true ? "One private saved catalogue artifact" : "None");
    assert.equal(view.details.find(detail => detail.label === "Unattended grants").value, "None created");
    await assert.rejects(candidate.dispatch("decidePraxaApproval", { ...candidate.args(view), decision: "approve" }), /Reveal the exact saved catalogue read/);
    const raw = (await candidate.dispatch("revealPraxaApproval", candidate.args(view))).value;
    const review = parsePraxaApprovalReview(raw, view);
    assert.ok(review); assert.equal(review.kind, "airbnb_discover"); assert.equal(review.saveArtifact, input.saveArtifact);
    assert.equal(JSON.stringify(review.saveArtifact === undefined ? {} : { saveArtifact: review.saveArtifact }), JSON.stringify(input));
    assert.equal(parsePraxaApprovalReview({ ...raw, saveArtifact: "true" }, view), null);
    assert.equal(parsePraxaApprovalReview({ ...raw, snapshotFingerprint: "foreign" }, view), null);
    candidate.state.calls.length = 0;
    const saved = (await candidate.dispatch("decidePraxaApproval", { ...candidate.args(view), decision: "approve" })).value;
    assert.equal(saved.operationId, view.operationId); assert.equal(saved.operationState, "completed");
    assert.deepEqual(candidate.state.calls.map(call => call[0]), ["approval.get", "operation.get", "decide", "operation.get"]);
    assert.deepEqual(candidate.state.calls.find(call => call[0] === "decide"), ["decide", view.id, { decision: "approve", expectedRevision: view.revision, actionFingerprint: view.actionFingerprint, snapshotFingerprint: view.snapshotFingerprint }]);
  }
  for (const [action, input] of [["airbnb_discover", { saveArtifact: "false" }],
    ["airbnb_discover", { endpoint: "https://model-chosen.invalid/mcp" }], ["airbnb_discover", { tool: "book", arguments: {} }],
    ["airbnb_search", { tool: "search", arguments: {} }]]) {
    const candidate = savedAction(fixture(), action, input, "research");
    const view = await candidate.read(); assert.equal(view.canApprove, false); assert.equal(view.canDecide, true);
    await assert.rejects(candidate.dispatch("revealPraxaApproval", candidate.args(view)));
    await assert.rejects(candidate.dispatch("decidePraxaApproval", { ...candidate.args(view), decision: "approve" }), /supported review/);
    const denied = (await candidate.dispatch("decidePraxaApproval", { ...candidate.args(view), decision: "deny" })).value;
    assert.equal(denied.state, "denied"); assert.equal(denied.operationId, view.operationId);
    assert.equal(candidate.state.calls.some(call => ["execute", "resume", "reconcile"].includes(call[0])), false);
  }
});
