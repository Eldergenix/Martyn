import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, test } from "node:test";
import { build } from "esbuild";

const directory = await mkdtemp(path.join(os.tmpdir(), "praxa-transcript-activity-"));
const outfile = path.join(directory, "activity.mjs");
await build({ stdin: { contents: `export * from "./frontend/src/recovered/features/conversation/workspace/transcript-activity.ts";
  export * from "./frontend/src/recovered/features/conversation/workspace/transcript-tool-groups.ts";
  export { createConversationOutlineProvider } from "./frontend/src/recovered/features/conversation/workspace/conversation-outline-provider.ts";
  export { conversationOutlineActivity } from "./frontend/src/recovered/features/conversation/workspace/conversation-outline-activity.ts";
  export { projectTranscriptEntry } from "./frontend/src/production/model.ts";`, resolveDir: process.cwd(), loader: "ts" }, outfile, bundle: true, format: "esm", platform: "node" });
const { activityDuration, activityElapsed, conversationActivity, conversationOutlineActivity, createConversationOutlineProvider, isEmptyStreamingResponse, toolActivityPresentation, toolActivityPreview, transcriptTerminalOutcome, transcriptTerminalOutcomes, projectTranscriptEntry, transcriptToolGroups, isVisibleTranscriptToolGroupItem } = await import(pathToFileURL(outfile).href);
after(() => rm(directory, { recursive: true, force: true }));
const prompt = { kind: "message", id: "u1", role: "user", text: "Continue", author: "You", timestampMs: 1000 };
const tool = summary => ({ kind: "tool-call", id: "t1", name: "browser", status: "done", summary, timestampMs: 1100 });
const thinking = { kind: "thinking", id: "r1", text: "Reviewing the requested changes", isStreaming: true, timestampMs: 1100 };
const empty = { kind: "send-message", id: "a1", message: { type: "text", content: "" }, streaming: true, timestampMs: 1100 };

test("tool groups preserve ownership and blocking rows while aggregating reported categories", () => {
  const identity = { nativeAgentId: "agent", nativeSubmissionId: "turn" };
  const call = (id, kind, overrides = {}) => ({ kind: "tool-call", id, name: "public_tool", status: "done", timestampMs: 1,
    ...identity, activity: { kind, target: kind === "edit" ? "/project/shared.ts" : "/project" }, ...overrides });
  const entries = [call("edit-1", "edit"), call("edit-2", "edit"), call("search", "search"), call("command", "command"),
    call("approval", "integration", { summary: "Waiting for approval." }), call("read", "read"), call("read-2", "read"),
    call("child", "agent"), call("running", "command", { status: "running" }), call("reading", "read", { status: "pending" }),
    call("unresolved", "integration", { summary: "Operation pending." }), call("failed", "command", { status: "failed" }),
    call("other-turn", "command", { nativeSubmissionId: "other" }), call("other-agent", "command", { nativeAgentId: "other" })];
  const groups = transcriptToolGroups(entries, transcriptTerminalOutcomes(entries));
  assert.deepEqual(groups.map(group => group.items.map(item => item.entry.id)), [
    ["edit-1", "edit-2", "search", "command"], ["read", "read-2"], ["running", "reading"]]);
  assert.equal(groups[0].summary, "Edited a file, read files, ran a command", "repeated reported path selects singular; counts are not printed");
  assert.equal(groups[2].activeItem.entry.id, "reading");
  assert.equal(isVisibleTranscriptToolGroupItem(groups[2].items[1]), false);
  assert.equal(isVisibleTranscriptToolGroupItem(groups[2].items[0]), true);
  const childScopes = [call("a", "command", { activity: { kind: "command", parentToolCallId: "parent-a" } }),
    call("b", "command", { activity: { kind: "command", parentToolCallId: "parent-b" } })];
  assert.equal(transcriptToolGroups(childScopes, transcriptTerminalOutcomes(childScopes)).length, 0,
    "separate parent ownership prevents grouping; completed singleton commands remain standalone");
  const integrations = [call("slack-1", "integration", { activity: { kind: "integration", target: "Slack", detail: "search" } }),
    call("slack-2", "integration", { activity: { kind: "integration", target: "Slack", detail: "read" } }),
    call("linear", "integration", { activity: { kind: "integration", target: "Linear" } }),
    call("unnamed", "integration", { activity: { kind: "integration" } })];
  assert.equal(transcriptToolGroups(integrations, transcriptTerminalOutcomes(integrations))[0].summary,
    "Used Slack and Linear integrations, called a tool");
  const childBoundary = [call("before", "command"), call("reported-child", "generic", {
    subagent: { observationId: "praxa-child:" + "a".repeat(64), title: "Reader", status: "running" } }), call("after", "command")];
  assert.equal(transcriptToolGroups(childBoundary, transcriptTerminalOutcomes(childBoundary)).length, 0,
    "a real reported child remains a standalone navigation row even under a generic routed tool name");
  const reported = { observationId: "praxa-child:" + "a".repeat(64), title: "Reader", status: "running" };
  const projectChild = subagent => projectTranscriptEntry({ kind: "tool-call", id: "parent", name: "spawn_agent", status: "done", timestampMs: 1, subagent });
  assert.deepEqual(projectChild(reported).subagent, reported);
  for (const observationId of ["actor-123", "task-456"]) assert.equal(projectChild({ ...reported, observationId }).subagent, undefined,
    "private actor/task ids are not reported child navigation addresses");
  const singleCases = [
    [call("completed-command", "command"), false], [call("pending-command", "command", { status: "pending" }), true],
    [call("single-file", "edit"), false], [call("multiple-files", "edit", { activity: { kind: "edit", targets: ["/a.ts", "/b.ts"] } }), true],
  ];
  for (const [entry, grouped] of singleCases) assert.equal(transcriptToolGroups([entry], transcriptTerminalOutcomes([entry])).length === 1, grouped, entry.id);
});

test("invocation completion retains pending and uncertain operation outcomes", () => {
  for (const [summary, phase] of [["Waiting for approval.", "approval"], ["Waiting for device.", "device"], ["Waiting for provider.", "provider"], ["Operation needs reconciliation.", "reconciling"], ["Operation status unconfirmed.", "unavailable"]]) {
    assert.equal(toolActivityPresentation(tool(summary)).state, phase);
    assert.equal(conversationActivity([prompt, tool(summary)], false, false).phase, phase);
  }
  assert.equal(toolActivityPresentation(tool("Operation failed.")).state, "failed");
  assert.equal(toolActivityPresentation(tool("Operation cancelled.")).state, "stopped");
  assert.equal(toolActivityPresentation(tool("Operation completed.")).state, "completed");
  assert.equal(toolActivityPresentation(tool("echo 'waiting for approval'")).state, "completed");
  assert.equal(toolActivityPresentation(tool("Waiting for approval.\nThis is literal command output.")).state, "completed");
  assert.equal(toolActivityPresentation(tool("Operation failed.\nThe command printed this text.")).state, "completed");
  assert.equal(toolActivityPresentation({ ...tool("Waiting for approval."), status: "failed" }).state, "failed");
});

test("tool previews suppress only redundant whole summaries", () => {
  for (const [summary, status] of [
    ["Operation completed.", "done"], ["Tool completed.", "done"],
    ["Operation failed.", "done"], ["Tool failed.", "failed"],
    ["Operation cancelled.", "done"], ["  Tool completed.\n", "done"],
  ]) {
    const entry = { ...tool(summary), status };
    assert.equal(toolActivityPreview(entry, toolActivityPresentation(entry)), "", summary);
  }
  for (const [summary, status] of [
    ["Waiting for approval.", "done"], ["Approval required.", "done"],
    ["Waiting for device.", "done"], ["Waiting for provider.", "done"],
    ["Operation pending.", "done"], ["Operation needs reconciliation.", "done"],
    ["Operation status unconfirmed.", "done"], ["Operation outcome_unknown.", "done"],
    ["Tool failed: operator_stream_unavailable.", "failed"],
    ["Tool failed.\noperator_stream_unavailable", "failed"],
    ["Operation failed.\nThis is literal command output.", "done"],
    ["Completed\r\nSaved the report to /workspace/report.csv.", "done"],
    ["Operation completed. Saved two files.", "done"],
    ["Found three sources for the requested comparison.", "done"],
    ["Tool completed.", "running"], ["Operation completed.", "failed"],
    ["Operation cancelled.", "failed"], ["Tool failed.", "done"],
  ]) {
    const entry = { ...tool(summary), status };
    assert.equal(toolActivityPreview(entry, toolActivityPresentation(entry)), summary, summary);
  }
  assert.equal(toolActivityPreview(tool(undefined), { state: "completed" }), "");
});

test("native reasoning stream flags survive projection and an empty answer cannot obscure thinking", () => {
  const projected = projectTranscriptEntry({ ...thinking, streaming: true });
  assert.equal(projected.isStreaming, true);
  const active = conversationActivity([prompt, projected, empty], true, false);
  assert.equal(active.phase, "thinking");
  assert.equal(active.thinkingId, "r1");
  assert.equal(active.hideEmptyResponses, true);
  const settled = projectTranscriptEntry({ ...thinking, streaming: false });
  assert.equal(settled.isStreaming, false);
  assert.equal(conversationActivity([prompt, settled], true, false).phase, "working");
  assert.equal(conversationActivity([prompt, projected, { ...empty, message: { type: "text", content: "The answer" } }], true, false).phase, "responding");
});

test("approval and input pauses take precedence over response placeholders and settle cleanly", () => {
  const approval = { kind: "send-message", id: "approval", message: { type: "auto-review-approval", approval: { requestId: "request", status: "pending", surface: "host_shell", summary: "Read the file" } } };
  const activity = conversationActivity([prompt, thinking, approval, empty], true, false);
  assert.equal(activity.phase, "approval");
  assert.equal(activity.targetEntryId, "approval");
  assert.equal(activity.thinkingId, null);
  assert.equal(conversationActivity([prompt, { ...approval, message: { ...approval.message, approval: { ...approval.message.approval, status: "approved" } } }], false, false).phase, "idle");
  const question = { kind: "send-message", id: "question", message: { type: "widget", widget: { options: [{ label: "One", value: "one" }] } } };
  assert.equal(conversationActivity([prompt, question], false, false).phase, "input");
  assert.equal(conversationActivity([prompt, { ...question, respondedValue: "one" }], false, false).phase, "idle");
});

test("historical activity cannot drive the latest prompt and reconnecting pauses live output", () => {
  assert.equal(conversationActivity([thinking, tool("Waiting for approval."), prompt], true, false).phase, "working");
  const response = { ...empty, message: { type: "text", content: "An answer so far" } };
  assert.equal(conversationActivity([prompt, response], true, true).phase, "reconnecting");
  assert.equal(conversationActivity([prompt, { ...response, streaming: false }], false, true).phase, "idle");
  assert.equal(conversationActivity([prompt, thinking], false, false).thinkingId, null);
});

test("the latest meaningful output owns activity instead of an earlier streaming flag", () => {
  const response = { ...empty, message: { type: "text", content: "An earlier commentary response" } };
  const laterThinking = { ...thinking, id: "later-reasoning", timestampMs: 2000 };
  const next = conversationActivity([prompt, response, laterThinking, empty], true, false);
  assert.equal(next.phase, "thinking");
  assert.equal(next.thinkingId, laterThinking.id);
  const call = { ...tool("Waiting for tool result."), id: "later-tool", status: "pending" };
  assert.equal(conversationActivity([prompt, response, call], true, false).phase, "tool");
  const settledResponse = { ...response, id: "final-response", streaming: false };
  assert.equal(conversationActivity([prompt, response, settledResponse], false, false).phase, "idle");
  assert.equal(conversationActivity([prompt, call, laterThinking], true, false).phase, "thinking");
  // Before any visible content arrives, keep a progress indicator and hide the empty answer.
  const preparing = conversationActivity([prompt, empty], true, false);
  assert.equal(preparing.phase, "working");
  assert.equal(preparing.hideEmptyResponses, true);
});

test("pending validated operations remain visible after invocation and suspend on disconnect", () => {
  const pending = tool("Operation pending.");
  assert.equal(conversationActivity([prompt, pending], false, false).phase, "tool");
  assert.equal(conversationActivity([prompt, pending], false, false).label, "Pending");
  assert.equal(conversationActivity([prompt, pending], false, true).phase, "reconnecting");
  assert.equal(conversationActivity([prompt, tool("Waiting for provider.")], false, true).phase, "reconnecting");
  assert.equal(conversationActivity([prompt, tool("Operation needs reconciliation."), pending], false, false).phase, "reconciling");
  // A pending invocation without a live roster signal does not prove a running turn.
  assert.equal(conversationActivity([prompt, { ...pending, status: "pending", summary: "Waiting for tool result." }], false, false).phase, "idle");
});

const nativeIdentity = { nativeSubmissionId: "submission:/%:opaque", nativeAgentId: "agent:/%:opaque" };
const nativeNotice = outcome => ({ kind: "notice", id: "terminal", content: "The response ended.", outcome, timestampMs: 2000, ...nativeIdentity });
const project = entry => projectTranscriptEntry(entry, 0, "Praxa", nativeIdentity.nativeAgentId);

test("native identity survives the production boundary only as an exact complete pair", () => {
  const rows = [
    { ...prompt, ...nativeIdentity },
    { ...thinking, streaming: true, ...nativeIdentity },
    { ...tool("Waiting for tool result."), status: "pending", ...nativeIdentity },
    { ...empty, ...nativeIdentity },
    { ...empty, ...nativeIdentity, author: { id: "member", name: "Member" } },
    { kind: "message", id: "answer", role: "assistant", text: "A response", isStreaming: true, ...nativeIdentity },
    nativeNotice("aborted"),
  ];
  for (const row of rows) {
    const projected = project(row);
    assert.equal(projected.nativeSubmissionId, nativeIdentity.nativeSubmissionId);
    assert.equal(projected.nativeAgentId, nativeIdentity.nativeAgentId);
  }
  assert.equal(project(nativeNotice("aborted")).outcome, "aborted");
  assert.equal(project(nativeNotice("failed")).outcome, "failed");
  for (const malformed of [
    { nativeAgentId: undefined }, { nativeSubmissionId: undefined },
    { nativeAgentId: "" }, { nativeSubmissionId: "" },
    { nativeAgentId: 1 }, { nativeSubmissionId: {} },
  ]) {
    const projected = project({ ...nativeNotice("failed"), ...malformed });
    assert.equal(projected.nativeSubmissionId, undefined);
    assert.equal(projected.nativeAgentId, undefined);
    assert.equal(transcriptTerminalOutcomes([projected]).size, 0);
  }
  const unsupported = project(nativeNotice("completed"));
  assert.equal(unsupported.outcome, undefined);
  assert.equal(transcriptTerminalOutcomes([unsupported]).size, 0);
});

test("matching failed and stopped receipts settle stale activity without changing its source flags", () => {
  for (const outcome of ["failed", "aborted"]) {
    const response = project({ ...empty, message: { type: "text", content: "A partial response" }, ...nativeIdentity });
    const reasoning = project({ ...thinking, streaming: true, ...nativeIdentity });
    const call = project({ ...tool("Waiting for tool result."), status: "pending", ...nativeIdentity });
    const placeholder = project({ ...empty, ...nativeIdentity });
    const terminal = project(nativeNotice(outcome));
    const entries = [project({ ...prompt, ...nativeIdentity }), response, reasoning, call, placeholder, terminal];
    const outcomes = transcriptTerminalOutcomes(entries);
    for (const entry of [response, reasoning, call, placeholder]) assert.equal(transcriptTerminalOutcome(entry, outcomes), outcome);
    const activity = conversationActivity(entries, true, true, outcomes);
    assert.equal(activity.phase, "idle");
    assert.equal(activity.thinkingId, null);
    assert.equal(activity.hideEmptyResponses, true);
    assert.equal(toolActivityPresentation(call, transcriptTerminalOutcome(call, outcomes)).state, outcome === "aborted" ? "stopped" : "failed");
    assert.equal(isEmptyStreamingResponse({ ...placeholder, streaming: false }, outcomes), true);
    assert.equal(isEmptyStreamingResponse({ ...response, streaming: false }, outcomes), false);
    assert.equal(reasoning.isStreaming, true);
    assert.equal(response.streaming, true);
    assert.equal(call.status, "pending");
    // A new prompt has no relationship to the old native receipt.
    assert.equal(conversationActivity([...entries, { ...prompt, id: "next-prompt" }], true, false, outcomes).phase, "working");
  }
});

test("foreign, malformed, and prose-only notices cannot settle another runtime turn", () => {
  const reasoning = project({ ...thinking, streaming: true, ...nativeIdentity });
  const unrelated = [
    { ...nativeNotice("aborted"), nativeAgentId: "another-agent" },
    { ...nativeNotice("aborted"), nativeSubmissionId: "another-submission" },
    { ...nativeNotice("aborted"), nativeAgentId: undefined },
    { ...nativeNotice("aborted"), nativeSubmissionId: "" },
    { ...nativeNotice(undefined), content: "The agent's response was stopped." },
    { ...nativeNotice("outcome_unknown"), content: "The agent's response failed." },
    { kind: "notice", id: `settlement:${encodeURIComponent(nativeIdentity.nativeSubmissionId)}`, content: "The agent's response was stopped.", outcome: "aborted" },
  ];
  for (const notice of unrelated) {
    const entries = [prompt, reasoning, project(notice)];
    const outcomes = transcriptTerminalOutcomes(entries);
    assert.equal(transcriptTerminalOutcome(reasoning, outcomes), null);
    assert.equal(conversationActivity(entries, true, false, outcomes).phase, "thinking");
  }
  // Identity validation also applies to callers that already have typed entries.
  assert.equal(transcriptTerminalOutcomes([{ ...nativeNotice("aborted"), nativeAgentId: 1 }]).size, 0);
  const settled = project(nativeNotice("aborted"));
  const nextReasoning = { ...reasoning, id: "next-thinking", nativeSubmissionId: "next-submission" };
  const next = conversationActivity([project({ ...prompt, ...nativeIdentity }), reasoning, settled, nextReasoning], true, false);
  assert.equal(next.phase, "thinking");
  assert.equal(next.thinkingId, "next-thinking");
  const foreignResponse = { ...empty, id: "other-agent-response", ...nativeIdentity, nativeAgentId: "another-agent", message: { type: "text", content: "Another member is responding" } };
  assert.equal(conversationActivity([prompt, foreignResponse, reasoning, settled], true, false).phase, "responding");
});

test("late output and a terminal receipt from an older submission cannot settle a newer native prompt", () => {
  const newerPrompt = project({ ...prompt, id: "new-native-prompt", ...nativeIdentity, nativeSubmissionId: "newer-submission" });
  const olderResponse = project({ ...empty, ...nativeIdentity, message: { type: "text", content: "A delayed older response" } });
  const olderTerminal = project(nativeNotice("aborted"));
  const activity = conversationActivity([newerPrompt, olderResponse, olderTerminal], true, false);
  assert.equal(activity.phase, "working");
  assert.equal(activity.thinkingId, null);
  assert.equal(activity.hideEmptyResponses, true);
});

test("a runtime terminal receipt cannot clear distinct operation approval or unknown outcomes", () => {
  const terminal = project(nativeNotice("aborted"));
  for (const [summary, phase] of [
    ["Waiting for approval.", "approval"], ["Waiting for device.", "device"],
    ["Waiting for provider.", "provider"], ["Operation needs reconciliation.", "reconciling"],
    ["Operation status unconfirmed.", "unavailable"], ["Operation pending.", "tool"],
  ]) {
    const operation = project({ ...tool(summary), ...nativeIdentity });
    const entries = [project({ ...prompt, ...nativeIdentity }), operation, terminal];
    assert.equal(conversationActivity(entries, true, false).phase, phase);
    assert.equal(toolActivityPresentation(operation, "aborted").state, phase === "tool" ? "pending" : phase);
  }
  const approval = { kind: "send-message", id: "approval", ...nativeIdentity, message: { type: "auto-review-approval", approval: { requestId: "request", status: "pending", surface: "host_shell", summary: "Read the file" } } };
  assert.equal(conversationActivity([prompt, approval, terminal], true, false).phase, "approval");
});

test("elapsed labels use Codex whole seconds and the live one-second threshold", () => {
  const instantaneous = project({ ...thinking, streaming: false, durationMs: 0 });
  assert.equal(instantaneous.durationMs, 0);
  assert.equal(activityDuration(instantaneous.durationMs), "0s");
  assert.equal(conversationActivity([prompt, instantaneous], true, false).phase, "working");
  for (const durationMs of [undefined, -1, Infinity, NaN]) {
    assert.equal(project({ ...thinking, durationMs }).durationMs, undefined);
  }
  assert.equal(activityDuration(0), "0s");
  assert.equal(activityDuration(999), "0s");
  assert.equal(activityDuration(59_999), "59s");
  assert.equal(activityDuration(60_000), "1m");
  assert.equal(activityDuration(3_661_999), "1h 1m 1s");
  assert.equal(activityDuration(86_400_000), "1d");
  assert.equal(activityElapsed(1000, 1999), null);
  assert.equal(activityElapsed(1000, 2000), "1s");
  assert.equal(activityElapsed(1000, 60_999), "59s");
  assert.equal(activityElapsed(undefined, 2000), null);
  assert.equal(activityElapsed(0, 2000), null);
  assert.equal(activityElapsed(Infinity, 2000), null);
  assert.equal(activityElapsed(2000, 1000), null);
});

async function parsedOutline(items) {
  const scopeId = "subagent:/%:exact";
  const provider = createConversationOutlineProvider({
    accountKey: "account",
    coordinator: { async getConversationOutline(args) { assert.deepEqual(args, { id: scopeId }); return items; } },
    events: { subscribe() { return () => {}; }, subscribeTransportState() { return () => {}; } },
  });
  const release = provider.retain(scopeId);
  try {
    const snapshot = await provider.refresh(scopeId);
    assert.equal(snapshot.status, "ready");
    return snapshot.items;
  } finally { release(); provider.dispose(); }
}

test("outline provider preserves actual stream, zero duration, terminal outcome, and paired identity", async () => {
  const items = await parsedOutline([
    { kind: "user", id: "request", text: "Continue", ...nativeIdentity },
    { kind: "thinking", id: "reasoning", text: "Already thought", durationMs: 0, isStreaming: false, ...nativeIdentity },
    { kind: "assistant-text", id: "placeholder", text: "", isStreaming: true, ...nativeIdentity },
    { kind: "assistant-text", id: "receipt", text: "Response ended", outcome: "failed", ...nativeIdentity },
  ]);
  for (const item of items) {
    assert.equal(item.nativeAgentId, nativeIdentity.nativeAgentId);
    assert.equal(item.nativeSubmissionId, nativeIdentity.nativeSubmissionId);
  }
  assert.equal(items[1].durationMs, 0);
  assert.equal(items[1].isStreaming, false);
  assert.equal(items[2].text, "");
  assert.equal(items[2].isStreaming, true);
  assert.equal(items[3].outcome, "failed");
  const activity = conversationOutlineActivity(items, true, false);
  assert.equal(activity.activity.phase, "idle");
  assert.equal(activity.currentTerminalOutcome, "failed");
  const malformed = await parsedOutline([
    { kind: "thinking", id: "invalid-duration", text: "Reasoning", durationMs: Infinity, isStreaming: "false", ...nativeIdentity, nativeAgentId: 1 },
    { kind: "assistant-text", id: "invalid-outcome", text: "The response stopped", outcome: "completed", ...nativeIdentity, nativeSubmissionId: "" },
  ]);
  assert.equal(malformed[0].durationMs, undefined);
  assert.equal(malformed[0].isStreaming, undefined);
  assert.equal(malformed[1].outcome, undefined);
  for (const item of malformed) {
    assert.equal(item.nativeAgentId, undefined);
    assert.equal(item.nativeSubmissionId, undefined);
  }
});

test("outline activity settles only exact receipts and preserves later or foreign agent activity", async () => {
  const items = await parsedOutline([
    { kind: "user", id: "request", text: "Continue", ...nativeIdentity },
    { kind: "thinking", id: "reasoning", text: "Older reasoning", isStreaming: true, ...nativeIdentity },
    { kind: "tool-call", id: "same-tool-id", name: "browser", status: "pending", summary: "Waiting for tool result.", ...nativeIdentity },
    { kind: "assistant-text", id: "receipt", text: "Stopped", outcome: "aborted", ...nativeIdentity },
    { kind: "tool-call", id: "same-tool-id", name: "browser", status: "pending", summary: "Waiting for tool result.", ...nativeIdentity, nativeAgentId: "foreign-agent" },
  ]);
  const activity = conversationOutlineActivity(items, true, false);
  assert.equal(activity.activity.phase, "tool");
  assert.equal(activity.terminalOutcomeByItem.get(items[2]), "aborted");
  assert.equal(activity.terminalOutcomeByItem.has(items[4]), false);
  assert.equal(conversationOutlineActivity(items.slice(0, 4), true, true).activity.phase, "idle");
  const newerPrompt = { ...items[0], nativeSubmissionId: "new-native-submission" };
  const newer = conversationOutlineActivity([newerPrompt, items[1], items[3]], true, false);
  assert.equal(newer.activity.phase, "working");
  assert.equal(newer.currentTerminalOutcome, null);
  const approval = { ...items[2], status: "done", summary: "Waiting for approval." };
  assert.equal(conversationOutlineActivity([items[0], approval, items[3]], true, false).activity.phase, "approval");
  const explicitlySettled = { ...items[1], isStreaming: false };
  assert.equal(conversationOutlineActivity([items[0], explicitlySettled], true, false).activity.phase, "working");
});

function pendingOutlineRead() {
  const scopeId = "subagent:/%:exact";
  let emit;
  let resolve;
  let reject;
  let signal;
  let callCount = 0;
  const history = new Promise((fulfill, fail) => { resolve = fulfill; reject = fail; });
  const provider = createConversationOutlineProvider({
    accountKey: "account",
    coordinator: { getConversationOutline(args, options) {
      assert.deepEqual(args, { id: scopeId });
      signal = options.signal;
      callCount += 1;
      return history;
    } },
    events: { subscribe(_family, listener) { emit = listener; return () => {}; }, subscribeTransportState() { return () => {}; } },
  });
  const snapshot = provider.snapshotsFor(scopeId);
  const release = provider.retain(scopeId);
  const read = provider.refresh(scopeId);
  return { scopeId, provider, snapshot, release, read, emit: event => emit({ agentId: scopeId, ...event }), resolve: items => resolve(items), reject: error => reject(error), signal: () => signal, callCount: () => callCount };
}

test("outline reads rebase ordered live deltas onto complete history without duplicate IDs or stale text", async () => {
  const pending = pendingOutlineRead();
  const history = [
    { kind: "user", id: "history-request", text: "Earlier request" },
    { kind: "assistant-text", id: "history-answer", text: "Earlier answer" },
    { kind: "user", id: "request", text: "Continue", ...nativeIdentity },
    { kind: "thinking", id: "reasoning", text: "Queued", isStreaming: true, ...nativeIdentity },
    { kind: "tool-call", id: "call", name: "browser", status: "pending", summary: "Waiting for tool result.", ...nativeIdentity },
    { kind: "assistant-text", id: "answer", text: "", isStreaming: true, ...nativeIdentity },
  ];
  const answer = { ...history[5], text: "First streamed text" };
  const settledReasoning = { ...history[3], text: "Latest reasoning", durationMs: 0, isStreaming: false };
  const operation = { ...history[4], status: "done", summary: "Waiting for approval." };
  try {
    assert.equal(pending.provider.refresh(pending.scopeId), pending.read);
    // Delivery can precede RPC dispatch. The request journal must already exist.
    pending.emit({ type: "updated", item: { ...history[3], text: "Thinking in progress" } });
    pending.emit({ type: "appended", item: answer });
    pending.emit({ type: "updated", item: operation });
    pending.emit({ type: "updated", item: { ...answer, text: "Latest streamed text" } });
    pending.emit({ type: "updated", item: settledReasoning });
    pending.emit({ type: "appended", item: { kind: "assistant-text", id: "new-answer", text: "Another block", isStreaming: true, ...nativeIdentity } });
    pending.resolve(history);
    const snapshot = await pending.read;
    assert.equal(pending.callCount(), 1);
    assert.equal(snapshot.status, "ready");
    assert.deepEqual(snapshot.items.map(item => item.id), [...history.map(item => item.id), "new-answer"]);
    assert.equal(snapshot.items[1].text, "Earlier answer");
    assert.deepEqual(snapshot.items[3], settledReasoning);
    assert.deepEqual(snapshot.items[4], operation);
    assert.equal(snapshot.items[5].text, "Latest streamed text");
    assert.equal(snapshot.items[5].isStreaming, true);
    assert.equal(conversationOutlineActivity(snapshot.items, true, false).activity.phase, "approval");
  } finally { pending.release(); pending.provider.dispose(); }
});

test("outline reads yield to a live full snapshot and preserve subsequent updates and appends", async () => {
  const pending = pendingOutlineRead();
  const request = { kind: "user", id: "request", text: "Current request", ...nativeIdentity };
  const answer = { kind: "assistant-text", id: "answer", text: "Current answer", isStreaming: true, ...nativeIdentity };
  const call = { kind: "tool-call", id: "call", name: "browser", status: "done", summary: "Operation needs reconciliation.", ...nativeIdentity };
  try {
    pending.emit({ type: "appended", item: { kind: "thinking", id: "transient", text: "Before the authoritative snapshot" } });
    pending.emit({ type: "snapshot", items: [request, answer] });
    pending.emit({ type: "updated", item: { ...answer, text: "Latest answer", isStreaming: false } });
    pending.emit({ type: "appended", item: call });
    pending.resolve([{ ...answer, text: "Old RPC answer" }]);
    const snapshot = await pending.read;
    assert.equal(snapshot.status, "ready");
    assert.deepEqual(snapshot.items, [request, { ...answer, text: "Latest answer", isStreaming: false }, call]);
    assert.equal(conversationOutlineActivity(snapshot.items, true, false).activity.phase, "reconciling");
  } finally { pending.release(); pending.provider.dispose(); }
});

test("outline reads cannot replace current live data with a late failure; unrelated or malformed events cannot hide a real failure", async () => {
  for (const eventType of ["snapshot", "updated", "unrelated"]) {
    const pending = pendingOutlineRead();
    const item = { kind: "thinking", id: "reasoning", text: "Latest streamed reasoning", isStreaming: true, ...nativeIdentity };
    const failure = new Error("Older history read failed");
    try {
      if (eventType === "snapshot") pending.emit({ type: "snapshot", items: [item] });
      else if (eventType === "updated") pending.emit({ type: "updated", item });
      else {
        pending.emit({ type: "updated", agentId: "different-subagent", item });
        pending.emit({ type: "updated", item: { ...item, text: 1 } });
      }
      pending.reject(failure);
      if (eventType === "unrelated") {
        await assert.rejects(pending.read, error => error === failure);
        assert.equal(pending.snapshot.get().status, "error");
        assert.equal(pending.snapshot.get().error, failure);
      } else {
        const snapshot = await pending.read;
        assert.equal(snapshot.status, "ready");
        assert.equal(snapshot.error, null);
        assert.deepEqual(snapshot.items, [item]);
      }
    } finally { pending.release(); pending.provider.dispose(); }
  }
});

test("outline reads and their live journals remain fenced after release, account change, reset, or disposal", async () => {
  for (const fence of ["release", "account", "reset", "dispose"]) {
    const pending = pendingOutlineRead();
    try {
      // Let coordinator dispatch so cancellation of its actual signal is tested.
      await Promise.resolve();
      pending.emit({ type: "updated", item: { kind: "thinking", id: "reasoning", text: "Before cancellation", isStreaming: true } });
      if (fence === "release") pending.release();
      else if (fence === "account") pending.provider.setAccount("other-account");
      else if (fence === "reset") pending.provider.reset();
      else pending.provider.dispose();
      assert.equal(pending.signal().aborted, true);
      const fenced = pending.snapshot.get();
      pending.resolve([{ kind: "user", id: "stale-history", text: "Must not be restored" }]);
      assert.deepEqual(await pending.read, fenced);
      assert.deepEqual(pending.snapshot.get(), fenced);
      if (fence === "account" || fence === "reset") {
        const current = pending.provider.snapshotsFor(pending.scopeId).get();
        assert.equal(current.accountKey, fence === "account" ? "other-account" : "account");
        assert.equal(current.status, "idle");
        assert.deepEqual(current.items, []);
      }
    } finally { pending.release(); pending.provider.dispose(); }
  }
});

test("outline connection recovery preserves unfinished work and suspends automatic reads", async () => {
  const scopeId = "child:/%:exact", requests = [], polls = new Map();
  let emit, transport, nextTimer = 0;
  const provider = createConversationOutlineProvider({
    accountKey: "account",
    coordinator: { getConversationOutline(args, options) {
      assert.deepEqual(args, { id: scopeId });
      return new Promise((resolve, reject) => requests.push({ resolve, reject, signal: options.signal }));
    } },
    scheduler: {
      setInterval(callback, intervalMs) { assert.equal(intervalMs, 2000); const id = ++nextTimer; polls.set(id, callback); return id; },
      clearInterval(id) { polls.delete(id); },
    },
    events: { subscribe(_family, listener) { emit = listener; return () => {}; }, subscribeTransportState(listener) { transport = listener; return () => {}; } },
  });
  const handle = provider.snapshotsFor(scopeId), release = provider.retain(scopeId, { pollIntervalMs: 2000 });
  const received = [
    { kind: "user", id: "request", text: "Continue", ...nativeIdentity },
    { kind: "thinking", id: "reasoning", text: "Retained reasoning", isStreaming: true, ...nativeIdentity },
    { kind: "assistant-text", id: "answer", text: "Received text", isStreaming: true, ...nativeIdentity },
  ];
  const unavailable = { kind: "assistant-text", id: "connection-unavailable", text: "private provider trace", outcome: "failed",
    connectionFailure: { kind: "chat-connection", state: "unavailable", reason: "computer", agentId: nativeIdentity.nativeAgentId } };
  try {
    const initial = provider.refresh(scopeId);
    await Promise.resolve();
    requests[0].resolve(received);
    await initial;
    const retiredPoll = [...polls.values()][0];
    emit({ type: "snapshot", agentId: scopeId, items: [...received, unavailable] });
    const failedItems = handle.get().items;
    assert.equal(polls.size, 0, "a terminal native read must stop the polling retry loop");
    assert.equal(failedItems[1].isStreaming, true);
    assert.equal(failedItems[2].text, "Received text");
    assert.match(failedItems[3].text, /Computer connection is unavailable/);
    assert.doesNotMatch(failedItems[3].text, /private provider trace/);
    assert.equal(failedItems[3].outcome, undefined, "observation availability cannot settle work");
    assert.equal(conversationOutlineActivity(failedItems, true, false).currentTerminalOutcome, null);
    retiredPoll();
    const releaseAgain = provider.retain(scopeId, { pollIntervalMs: 2000 });
    transport("connected");
    await Promise.resolve();
    assert.equal(requests.length, 1, "queued polls, remounts and transport notices cannot reset a terminal SDK read");
    releaseAgain();

    const retry = provider.refresh(scopeId);
    assert.equal(provider.refresh(scopeId), retry);
    assert.equal(handle.get().status, "loading");
    assert.equal(handle.get().items, failedItems);
    await Promise.resolve();
    assert.equal(requests.length, 2, "explicit Retry is one coalesced read of the same child");
    const retryItems = [...received, { ...unavailable, connectionFailure: { ...unavailable.connectionFailure, retrying: true } }];
    requests[1].resolve(retryItems);
    await retry;
    assert.equal(handle.get().items[3].connectionFailure.retrying, true);
    assert.equal(polls.size, 0, "a cached retry snapshot is not recovered access");

    emit({ type: "snapshot", agentId: scopeId, items: received });
    assert.equal(polls.size, 1, "fresh native data without failure resumes the retained polling policy");
    retiredPoll();
    await Promise.resolve();
    assert.equal(requests.length, 2, "a retired callback cannot claim the recovered timer owner");
    [...polls.values()][0]();
    const failedRead = provider.refresh(scopeId);
    await Promise.resolve();
    const error = { status: 403, code: "access_denied", message: "private credential diagnostic" };
    requests[2].reject(error);
    await assert.rejects(failedRead, candidate => candidate === error);
    assert.equal(handle.get().error, error);
    assert.equal(polls.size, 0);
    const retainedItems = handle.get().items;
    const retryRead = provider.refresh(scopeId);
    assert.equal(provider.refresh(scopeId), retryRead);
    assert.equal(handle.get().status, "loading");
    assert.equal(handle.get().error, error, "keep failed-read guidance mounted throughout explicit Retry");
    assert.equal(handle.get().items, retainedItems);
    await Promise.resolve();
    requests[3].resolve(received);
    await retryRead;
    assert.equal(handle.get().error, null);
    assert.equal(polls.size, 1);

    const replacedRead = provider.refresh(scopeId);
    await Promise.resolve();
    provider.setAccount("replacement-account");
    assert.equal(requests[4].signal.aborted, true);
    assert.equal(polls.size, 0);
    requests[4].resolve([{ kind: "assistant-text", id: "old-owner", text: "Must not be restored" }]);
    await replacedRead;
    const replacement = provider.snapshotsFor(scopeId).get();
    assert.equal(replacement.accountKey, "replacement-account");
    assert.equal(replacement.status, "idle");
    assert.deepEqual(replacement.items, []);
  } finally { release(); provider.dispose(); }
});
