import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const require = createRequire(import.meta.url);
const agentRoot = path.dirname(path.dirname(require.resolve("@praxa/agent-sdk/contracts")));
const platformRoot = path.dirname(path.dirname(fileURLToPath(import.meta.resolve("@praxa/sdk"))));
const directory = await mkdtemp(path.join(os.tmpdir(), "praxa-platform-transcript-"));
const outfile = path.join(directory, "transcript.mjs");
await build({
  stdin: { contents: `export { createPraxaPlatformTranscript } from "./source/node-agent-coordinator/praxa-platform-transcript.ts";
    export { createPraxaTranscript } from "./source/node-agent-coordinator/praxa-transcript.ts";
    export { PraxaError, decodedBase64Size, createPraxaClient, parseQueueSubmitInput, parseSubmitInput } from "@praxa/sdk";`, resolveDir: fileURLToPath(new URL("../", import.meta.url)), loader: "ts" },
  bundle: true, outfile, platform: "node", format: "esm", target: "node22", logLevel: "silent",
  alias: { "@praxa/agent-sdk/contracts": path.join(agentRoot, "src/contracts.ts"),
    "@praxa/agent-sdk": path.join(agentRoot, "src/client/transport.ts"),
    "@praxa/sdk": path.join(platformRoot, "src/index.ts") },
});
const { createPraxaPlatformTranscript, createPraxaTranscript, PraxaError, decodedBase64Size,
  createPraxaClient, parseQueueSubmitInput, parseSubmitInput } = await import(pathToFileURL(outfile).href);
const cleanups = [];
after(async () => { for (const cleanup of cleanups) cleanup(); await rm(directory, { recursive: true, force: true }); });
const stamp = "2026-10-08T12:00:00Z";
const address = { desktopId: "platform-chat", conversationId: "platform-chat", agentId: "default-agent",
  productId: "praxa-desktop", kind: "direct", participants: [] };
const request = { prompt: "Handle the original request", clientNonce: "original-key" };
const record = overrides => ({ id: "original-submission", conversationId: address.conversationId,
  model: "gpt-6.1-sol", status: "accepted", createdAt: stamp, idempotencyKey: request.clientNonce, ...overrides });
const assistantId = id => {
  const bytes = createHash("sha256").update(`praxa:assistant:${id}`).digest();
  bytes[6] = (bytes[6] & 15) | 128; bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};
const flush = () => new Promise(resolve => setImmediate(resolve));
const rejection = error => error.code === "admission-rejected";
const unconfirmed = error => error.code === "admission-unconfirmed";

function fixture(options = {}) {
  const state = { calls: [], submissions: [], messages: [], streamEvents: [], events: [], busy: [], onSubmit: undefined,
    onEnqueue: undefined, onGet: undefined };
  const client = {
    models: { list: async () => [{ id: "gpt-6.1-sol" }] },
    questions: { list: async () => [] },
    conversations: {
      ...(options.queued ? { enqueue: async (id, input) => {
        state.calls.push(["enqueue", id, input]);
        if (state.onEnqueue) return state.onEnqueue(id, input);
        const item = record({ id: `submission-${input.idempotencyKey}`, idempotencyKey: input.idempotencyKey,
          model: input.model ?? "gpt-6.1-sol", status: "queued" });
        state.submissions.push(item);
        state.messages.push({ id: item.id, conversationId: id, role: "user", content: input.message, createdAt: stamp });
        return structuredClone(item);
      } } : {}),
      messages: async () => structuredClone(state.messages),
      submissions: async () => structuredClone(state.submissions),
      submit: async (id, input) => {
        state.calls.push(["submit", id, input]);
        if (state.onSubmit) return state.onSubmit(id, input);
        const item = record({ id: `submission-${input.idempotencyKey}`, idempotencyKey: input.idempotencyKey });
        state.submissions.push(item);
        state.messages.push({ id: item.id, conversationId: id, role: "user", content: input.message, createdAt: stamp });
        return structuredClone(item);
      },
    },
    submissions: {
      byKey: async (id, nonce) => { state.calls.push(["lookup", id, nonce]);
        return structuredClone(state.submissions.find(item => item.conversationId === id && item.idempotencyKey === nonce) ?? null); },
      get: async id => { state.calls.push(["get", id]); return state.onGet ? state.onGet(id)
        : structuredClone(state.submissions.find(item => item.id === id)); },
      cancel: async id => { state.calls.push(["cancel", id]); const item = state.submissions.find(item => item.id === id);
        assert.ok(item); item.status = "cancelled"; return structuredClone(item); },
      observe: async function* (id, { signal, after }) {
        state.calls.push(["observe", id, after]);
        for (const event of state.streamEvents) yield structuredClone(event);
        if (!signal.aborted) await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
      },
    },
  };
  const adapter = createPraxaPlatformTranscript({ client, apiUrl: "https://agents.praxa.io", assertCurrent: () => {},
    postEvent: (family, value) => state.events.push([family, structuredClone(value)]),
    onBusyChange: (id, value) => state.busy.push([id, structuredClone(value)]), ...options });
  cleanups.push(() => adapter.dispose());
  return { state, client, adapter };
}

test("observation timing preserves decoded text and terminal delivery when logging throws", async () => {
  const previousTrace = process.env.PRAXA_CLIENT_TRANSPORT_TRACE, originalInfo = console.info;
  const timings = [], submissionId = "submission-original-key", secretText = "fixture answer content";
  process.env.PRAXA_CLIENT_TRANSPORT_TRACE = "1";
  console.info = line => {
    if (typeof line === "string" && line.startsWith("[praxa-client-observation] ")) {
      timings.push(JSON.parse(line.slice("[praxa-client-observation] ".length)));
      throw new Error("fixture logger unavailable");
    }
  };
  let f;
  try {
    f = fixture({ queued: true });
    f.state.streamEvents.push(
      { id: "delta-one", submissionId, type: "message.delta", createdAt: stamp,
        data: { messageId: assistantId(submissionId), delta: secretText } },
      { id: "terminal-one", submissionId, type: "submission.completed", createdAt: stamp, data: {} });
    await f.adapter.send(address, request);
    await flush();
    const entries = await f.adapter.read(address);
    assert.ok(entries.some(entry => entry.kind === "send-message" && entry.message.content === secretText && entry.streaming === false));
    assert.equal(f.state.calls.filter(([kind]) => kind === "enqueue").length, 1);
    const first = timings.filter(item => item.stage === "first-decoded-event");
    assert.equal(first.length, 1);
    assert.equal(first[0].eventId, "delta-one");
    assert.equal(first[0].observationKind, "live");
    assert.equal(first[0].elapsedClock, "monotonic");
    assert.equal(JSON.stringify(timings).includes(secretText), false);
    f.adapter.dispose(); await flush();
    assert.ok(timings.some(item => item.stage === "observe-complete" && item.aborted === true));
  } finally {
    f?.adapter.dispose();
    console.info = originalInfo;
    if (previousTrace === undefined) delete process.env.PRAXA_CLIENT_TRANSPORT_TRACE;
    else process.env.PRAXA_CLIENT_TRANSPORT_TRACE = previousTrace;
  }
});

test("platform assistant arrival signals exclude initial history and repeated refreshes", async () => {
  const received = [], f = fixture({ onAssistantMessage: value => received.push(structuredClone(value)) });
  f.state.messages.push({ id: "saved-reply", conversationId: address.conversationId,
    role: "assistant", content: "Saved history", createdAt: stamp });
  await f.adapter.read(address);
  assert.equal(received.length, 0);
  f.state.messages.push({ id: "new-user", conversationId: address.conversationId,
    role: "user", content: "A prompt", createdAt: stamp });
  await f.adapter.read(address);
  assert.equal(received.length, 0);
  f.state.messages.push({ id: "new-reply", conversationId: address.conversationId,
    role: "assistant", content: "Received reply", createdAt: stamp });
  await f.adapter.read(address);
  assert.deepEqual(received, [address]);
  f.state.messages.at(-1).content = "Received reply updated";
  await f.adapter.read(address);
  assert.equal(received.length, 1);
  assert.equal(f.state.calls.filter(([kind]) => kind === "submit").length, 0);
});

test("uncertain durable admissions reconcile, stream their original identity and remain stoppable", async () => {
  const f = fixture();
  const original = record({ status: "outcome_unknown" }); f.state.submissions.push(original);
  f.state.streamEvents.push({ id: "delta-one", submissionId: original.id, type: "message.delta", createdAt: stamp,
    data: { messageId: assistantId(original.id), delta: "The original response is running" } });
  await f.adapter.send(address, request); await flush();
  assert.ok(f.state.calls.some(([kind, id]) => kind === "get" && id === original.id));
  assert.ok(f.state.calls.some(([kind, id]) => kind === "observe" && id === original.id));
  assert.ok(f.state.busy.at(-1)[1].isBusy);
  assert.ok((await f.adapter.read(address)).some(entry => entry.kind === "send-message" && entry.streaming
    && entry.message.content === "The original response is running"));
  const status = await f.adapter.status(address, { ...request, accountSlot: "account" });
  assert.equal(status.record.status, "accepted");
  const stopped = await f.adapter.cancel(address, request);
  assert.equal(stopped.cancelled, true);
  assert.deepEqual(stopped.submissionIds, [original.id]);
  assert.equal(f.state.calls.filter(([kind]) => kind === "submit").length, 0);
});

test("reopening an uncertain saved turn uses a read-only runtime snapshot to settle it", async () => {
  const f = fixture(); const original = record({ status: "outcome_unknown" }); f.state.submissions.push(original);
  f.state.onGet = async () => record({ status: "completed" });
  f.state.messages.push({ id: assistantId(original.id), conversationId: address.conversationId,
    role: "assistant", content: "Saved completed reply", createdAt: stamp });
  f.state.streamEvents.push({ id: "saved-terminal", submissionId: original.id,
    type: "submission.completed", createdAt: stamp, data: {} });
  const entries = await f.adapter.read(address);
  assert.ok(entries.some(entry => entry.kind === "send-message" && entry.message.content === "Saved completed reply" && !entry.streaming));
  assert.equal(f.state.busy.at(-1)[1].isBusy, false);
  assert.equal(f.state.calls.filter(([kind]) => kind === "get").length, 1);
  assert.equal(f.state.calls.filter(([kind]) => ["submit", "cancel"].includes(kind)).length, 0);
});

test("reopening terminal history restores exact tool results without reviving old approvals or replacing the saved answer", async () => {
  const received = [], f = fixture({ onAssistantMessage: value => received.push(structuredClone(value)) });
  const original = record({ status: "completed" }); f.state.submissions.push(original);
  const saved = { id: assistantId(original.id), conversationId: address.conversationId,
    submissionId: original.id, role: "assistant", content: "The saved final answer", createdAt: stamp };
  f.state.messages.push(saved);
  const event = (id, type, data) => ({ id, submissionId: original.id, type, data, createdAt: stamp });
  f.state.streamEvents.push(
    event("saved-delta", "message.delta", { messageId: saved.id, delta: "Obsolete draft" }),
    event("saved-approval", "approval.required", { approvalId: "old-approved-request" }),
    event("tabs-start", "tool.started", { toolCallId: "tabs-call", toolName: "praxa_browser_tabs",
      activity: { kind: "browser", detail: "List browser tabs" } }),
    event("tabs-complete", "tool.completed", { toolCallId: "tabs-call", toolName: "praxa_browser_tabs" }),
    event("saved-interaction", "interaction.required", { interactionId: "old-resolved-question" }),
    event("navigate-start", "tool.started", { toolCallId: "navigate-call", toolName: "praxa_browser_navigate" }),
    event("navigate-complete", "tool.completed", { toolCallId: "navigate-call", nativeFailed: true }),
    // A historical runtime/accounting payload must not replace durable settlement.
    event("old-terminal", "submission.failed", { message: { ...saved, content: "Obsolete runtime result" } }),
  );
  const entries = await f.adapter.read(address);
  assert.deepEqual(entries.filter(entry => entry.kind === "tool-call").map(entry => ({
    id: entry.id, nativeSubmissionId: entry.nativeSubmissionId, name: entry.name, status: entry.status, activity: entry.activity,
  })), [
    { id: `${original.id}:tool:tabs-call`, nativeSubmissionId: original.id, name: "praxa_browser_tabs", status: "done",
      activity: { kind: "browser", detail: "List browser tabs" } },
    { id: `${original.id}:tool:navigate-call`, nativeSubmissionId: original.id, name: "praxa_browser_navigate", status: "failed",
      activity: undefined },
  ]);
  assert.deepEqual(entries.filter(entry => entry.kind === "send-message").map(entry => [entry.message.content, entry.streaming]),
    [[saved.content, false]]);
  assert.ok(f.state.busy.length > 0);
  assert.ok(f.state.busy.every(([, state]) => !state.isBusy && !state.awaitingUserResponse));
  assert.equal(entries.some(entry => entry.id === `settlement:${original.id}`), false);
  assert.equal(f.state.events.some(([family, value]) => family === "praxa-chat-observation"
    && ["approval.required", "interaction.required"].includes(value.phase)), false);
  assert.equal(received.length, 0);
  assert.deepEqual(await f.adapter.read(address), entries);
  assert.deepEqual(f.state.calls, [["observe", original.id, undefined]], "history reopens once and never admits or cancels execution");
});

test("pending terminal history cannot occupy the live response stream slots", async () => {
  const f = fixture(), observed = [], finished = [];
  for (let index = 0; index < 4; index += 1) f.state.submissions.push(record({
    id: `history-${index}`, idempotencyKey: `history-key-${index}`, status: "completed",
  }));
  f.client.submissions.observe = async function* (id, { signal }) {
    observed.push(id);
    if (!signal.aborted) await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
    finished.push(id);
  };
  const history = f.adapter.read(address).then(value => ({ value }), error => ({ error }));
  try {
    await flush();
    assert.deepEqual(observed, ["history-0", "history-1", "history-2", "history-3"]);
    const accepted = await f.adapter.send(address, { ...request, clientNonce: "live-after-history" });
    assert.deepEqual(finished, [], "the saved history reads remain pending");
    assert.ok(observed.includes(accepted.submissionId), "a new live response must begin streaming before old history resolves");
    assert.equal(f.state.calls.filter(([kind]) => kind === "submit").length, 1);
  } finally {
    f.adapter.dispose();
    await history;
  }
});

test("reopening history recovers exact older turns outside the capped submission list and rejects foreign records", async () => {
  for (const foreign of [false, true]) {
    const f = fixture();
    const recent = record({ id: "recent-submission", status: "completed" });
    const older = record({ id: "older-submission", status: "completed", idempotencyKey: "older-key" });
    f.state.submissions.push(recent);
    f.state.messages.push({ id: assistantId(older.id), submissionId: older.id,
      conversationId: address.conversationId, role: "assistant", content: "Older saved answer", createdAt: stamp });
    f.client.conversations.submissions = async (id, { limit }) => {
      assert.equal(id, address.conversationId); assert.equal(limit, 200);
      return structuredClone(f.state.submissions);
    };
    f.state.onGet = async id => {
      assert.equal(id, older.id);
      return { ...older, ...(foreign ? { conversationId: "another-chat" } : {}) };
    };
    f.client.submissions.observe = async function* (id, { after }) {
      f.state.calls.push(["observe", id, after]);
      if (id === older.id) yield { id: "older-tool", submissionId: id, type: "tool.completed", createdAt: stamp,
        data: { toolCallId: "older-read", toolName: "praxa_workspace_read", activity: { kind: "read", target: "/workspace/notes.md" } } };
      yield { id: `${id}-terminal`, submissionId: id, type: "submission.completed", createdAt: stamp, data: {} };
    };
    const entries = await f.adapter.read(address);
    const answer = entries.find(entry => entry.kind === "send-message");
    assert.equal(answer.message.content, "Older saved answer");
    assert.equal(answer.streaming, false);
    const tool = entries.find(entry => entry.kind === "tool-call");
    if (foreign) {
      assert.equal(answer.nativeSubmissionId, undefined);
      assert.equal(tool, undefined);
      assert.equal(f.state.calls.some(([kind, id]) => kind === "observe" && id === older.id), false);
    } else {
      assert.equal(answer.nativeSubmissionId, older.id);
      assert.equal(tool.id, `${older.id}:tool:older-read`);
      assert.equal(tool.nativeSubmissionId, older.id);
      assert.deepEqual(tool.activity, { kind: "read", target: "/workspace/notes.md" });
      await f.adapter.read(address);
      assert.equal(f.state.calls.filter(([kind, id]) => kind === "get" && id === older.id).length, 1);
      assert.equal(f.state.calls.filter(([kind, id]) => kind === "observe" && id === older.id).length, 1);
    }
    assert.ok(f.state.busy.every(([, state]) => !state.isBusy && !state.awaitingUserResponse));
    assert.equal(f.state.calls.some(([kind]) => ["submit", "cancel"].includes(kind)), false);
    f.adapter.dispose();
  }
});

test("platform child history routes exact scoped roster and transcripts without changing the parent or dispatching actions", async () => {
  const f = fixture(); const original = record({ status: "completed" }); f.state.submissions.push(original);
  f.state.messages.push({ id: assistantId(original.id), submissionId: original.id, conversationId: address.conversationId,
    role: "assistant", content: "Durable parent answer", createdAt: stamp });
  const event = (id, type, data) => ({ id, submissionId: original.id, type, data, createdAt: stamp });
  const scope = { parentToolCallId: "delegate-call", taskId: "actual-task-identity", title: "Read workspace" };
  f.state.streamEvents.push(
    event("delegated", "tool.started", { toolCallId: "delegate-call", toolName: "praxa_agent",
      activity: { kind: "agent" }, subagent: { ...scope, status: "running" } }),
    event("child-delta", "message.delta", { messageId: "actual-child-message", delta: "Read child draft", subagent: scope }),
    event("child-read", "tool.completed", { toolCallId: "child-read-call", toolName: "praxa_workspace_read",
      activity: { kind: "read", target: "/workspace/notes.md", parentToolCallId: scope.parentToolCallId }, subagent: scope }),
    event("child-reset", "message.delta", { messageId: "actual-child-message", reset: true, content: "Child saved result", subagent: scope }),
    event("child-finished", "tool.completed", { toolCallId: scope.parentToolCallId, toolName: "praxa_agent",
      subagentLifecycle: true, subagent: { ...scope, status: "done" } }),
    event("root-finished", "submission.completed", {}),
  );
  let current = true; const resolutions = [];
  const adapter = createPraxaTranscript({ client: f.client, platform: f.client, platformBaseUrl: "https://agent.praxa.io",
    isPlatformConversation: async () => true, resolveConversation: async id => {
      resolutions.push(id); assert.equal(id, address.desktopId); return address;
    }, assertCurrent: () => { if (!current) throw new Error("Account changed"); }, postEvent: () => {} });
  cleanups.push(() => adapter.dispose());
  const parent = (await adapter.dispatch("getAgentTranscript", { id: address.desktopId })).value;
  assert.deepEqual(parent.filter(entry => entry.kind === "send-message").map(entry => entry.message.content), ["Durable parent answer"]);
  assert.deepEqual(parent.filter(entry => entry.kind === "tool-call").map(entry => entry.name), ["praxa_agent"]);
  const roster = (await adapter.dispatch("getSubagents", { id: address.desktopId })).value;
  assert.equal(roster.length, 1); assert.equal(roster[0].status, "done"); assert.equal(roster[0].title, scope.title);
  assert.match(roster[0].subagentId, /^praxa-child:[a-f0-9]{64}$/u);
  assert.notEqual(roster[0].subagentId, scope.taskId, "Task identity is not an execution actor or chat ID");
  assert.deepEqual(parent.find(entry => entry.kind === "tool-call").subagent,
    { observationId: roster[0].subagentId, title: scope.title, status: "done" });
  const resolveCount = resolutions.length;
  const child = (await adapter.dispatch("getConversationOutline", { id: roster[0].subagentId })).value;
  assert.deepEqual(child.map(entry => entry.kind), ["assistant-text", "tool-call"]);
  assert.equal(child[0].text, "Child saved result"); assert.equal(child[0].isStreaming, false);
  assert.equal(child[0].nativeAgentId, undefined, "No native child actor was reported");
  assert.equal(child[1].activity.target, "/workspace/notes.md");
  const tail = (await adapter.dispatch("getAgentTranscriptWindow", { id: roster[0].subagentId, limit: 1 })).value;
  assert.equal(tail.entries[0].kind, "tool-call"); assert.ok(tail.nextBeforeSeq);
  const older = (await adapter.dispatch("getAgentTranscriptWindow", { id: roster[0].subagentId, limit: 1,
    beforeSeq: tail.nextBeforeSeq })).value;
  assert.equal(older.entries[0].message.content, "Child saved result");
  assert.equal(resolutions.length, resolveCount, "Child reads never resolve or allocate another conversation");
  await assert.rejects(adapter.dispatch("getAgentTranscriptWindow", { id: address.desktopId,
    beforeSeq: tail.nextBeforeSeq }), /another chat/u);
  await assert.rejects(adapter.dispatch("sendPrompt", { id: address.desktopId, agentId: roster[0].subagentId }), /conflicting identities/u);
  for (const method of ["sendPrompt", "cancelPrompt", "respondToWidget", "switchAgent"]) {
    await assert.rejects(adapter.dispatch(method, { agentId: roster[0].subagentId, prompt: "Unsafe child action" }), /read-only/u);
  }
  assert.equal(f.state.calls.some(([kind]) => ["submit", "cancel"].includes(kind)), false);
  current = false;
  await assert.rejects(adapter.dispatch("getConversationOutline", { id: roster[0].subagentId }), /Account changed/u);
});

test("platform child background acknowledgement stays running and rejects unbound parent activity", async () => {
  const f = fixture(); const original = record(); f.state.submissions.push(original);
  const scope = { parentToolCallId: "background-agent", taskId: "task-one", title: "Background read" };
  const event = (id, type, data) => ({ id, submissionId: original.id, type, data, createdAt: stamp });
  f.state.streamEvents.push(
    event("start", "tool.started", { toolCallId: scope.parentToolCallId, toolName: "praxa_agent", subagent: { ...scope, status: "running" } }),
    event("ack", "tool.completed", { toolCallId: scope.parentToolCallId, toolName: "praxa_agent", subagent: { ...scope, status: "running" } }),
    event("child-text", "message.delta", { messageId: "child-message", delta: "Working child", subagent: scope }),
  );
  await f.adapter.read(address); await flush();
  const roster = await f.adapter.getSubagents(address);
  assert.equal(roster[0].status, "running"); assert.equal(roster[0].completedAtMs, undefined);
  assert.equal((await f.adapter.read(address)).find(entry => entry.kind === "tool-call").status, "pending");
  assert.equal((await f.adapter.readChild(roster[0].subagentId))[0].streaming, true);
  await assert.rejects(f.adapter.readChild(`praxa-child:${"f".repeat(64)}`), /current account/u);
  const foreign = fixture(); foreign.state.submissions.push(record({ status: "completed" }));
  foreign.state.streamEvents.push(event("unbound", "message.delta", { messageId: "foreign-child", delta: "Wrong child",
    subagent: { parentToolCallId: "another-parent" } }));
  await foreign.adapter.read(address);
  assert.deepEqual(await foreign.adapter.getSubagents(address), []);
  assert.equal(foreign.state.events.some(([family, value]) => family === "praxa-chat-observation" && value.phase === "error"), true);
  assert.equal(f.state.calls.some(([kind]) => ["submit", "cancel"].includes(kind)), false);
});

test("platform child nested delegation stays within its enclosing transcript and scopes reused native call IDs", async () => {
  const f = fixture(); const original = record({ status: "completed" }); f.state.submissions.push(original);
  const event = (id, type, data) => ({ id, submissionId: original.id, type, data, createdAt: stamp });
  const scope = { parentToolCallId: "first-child", title: "First child" };
  const nested = { parentToolCallId: "nested-child", title: "Nested child", agentId: "reported-native-child" };
  f.state.streamEvents.push(
    event("first-start", "tool.started", { toolCallId: scope.parentToolCallId, toolName: "praxa_agent", subagent: { ...scope, status: "running" } }),
    event("nested-start", "tool.started", { toolCallId: nested.parentToolCallId, toolName: "praxa_agent",
      activity: { kind: "agent", parentToolCallId: scope.parentToolCallId }, subagent: { ...nested, status: "running" } }),
    event("nested-text", "message.delta", { messageId: "reused-native-message", delta: "Only nested result", subagent: nested }),
    event("nested-end", "tool.completed", { toolCallId: nested.parentToolCallId, toolName: "praxa_agent",
      activity: { kind: "agent", parentToolCallId: scope.parentToolCallId }, subagent: { ...nested, status: "done" } }),
    event("first-end", "tool.completed", { toolCallId: scope.parentToolCallId, toolName: "praxa_agent", subagent: { ...scope, status: "done" } }),
    event("parent-end", "submission.completed", {}),
  );
  const parent = await f.adapter.read(address);
  assert.deepEqual(parent.filter(entry => entry.kind === "tool-call").map(entry => entry.id), [`${original.id}:tool:first-child`]);
  const roster = await f.adapter.getSubagents(address);
  assert.equal(roster.length, 2);
  const first = roster.find(row => row.title === scope.title), second = roster.find(row => row.title === nested.title);
  assert.deepEqual((await f.adapter.readChild(first.subagentId)).map(entry => entry.kind), ["tool-call"]);
  const nestedEntries = await f.adapter.readChild(second.subagentId);
  assert.equal(nestedEntries[0].message.content, "Only nested result");
  assert.equal(nestedEntries[0].nativeAgentId, nested.agentId);
  assert.deepEqual((await f.adapter.readChild(first.subagentId))[0].subagent,
    { observationId: second.subagentId, title: nested.title, status: "done" });
  const differentChat = { ...address, desktopId: "second-chat", conversationId: "second-chat" };
  const other = fixture(); other.state.submissions.push(record({ status: "completed", conversationId: differentChat.conversationId }));
  other.state.streamEvents.push(...f.state.streamEvents);
  await other.adapter.read(differentChat);
  const otherRoster = await other.adapter.getSubagents(differentChat);
  assert.notEqual(otherRoster[0].subagentId, first.subagentId, "Opaque UI addresses include exact conversation scope");
  await assert.rejects(other.adapter.readChild(first.subagentId), /current account/u);
});

test("explicit no-effect refusal is rejected and can retry after the account issue is corrected", async () => {
  const f = fixture();
  f.state.onSubmit = async () => { throw new PraxaError("account_access_denied", "The selected account is unavailable.", 403,
    { admissionEffect: "none", noEffect: true }); };
  await assert.rejects(f.adapter.send(address, request), rejection);
  const status = await f.adapter.status(address, { ...request, accountSlot: "account" });
  assert.equal(status.record.status, "rejected");
  assert.equal(status.record.rejectionCode, "account_access_denied");
  f.state.onSubmit = undefined;
  const admitted = await f.adapter.send(address, request);
  assert.equal(admitted.submissionId, "submission-original-key");
  assert.equal(f.state.calls.filter(([kind]) => kind === "submit").length, 2);
});

test("lost admission response stays fenced; retry and status never replay the POST", async () => {
  const f = fixture(); f.state.onSubmit = async () => { throw new Error("Connection lost after dispatch"); };
  await assert.rejects(f.adapter.send(address, request), unconfirmed);
  await assert.rejects(f.adapter.send(address, request), unconfirmed);
  assert.deepEqual(await f.adapter.status(address, request), { outcome: "unknown-durability" });
  assert.equal(f.state.calls.filter(([kind]) => kind === "submit").length, 1);
});

test("concurrent identical renderer sends share one admission POST", async () => {
  const f = fixture();
  const [first, second] = await Promise.all([f.adapter.send(address, request), f.adapter.send(address, request)]);
  assert.deepEqual(first, second);
  assert.equal(f.state.calls.filter(([kind]) => kind === "submit").length, 1);
});

test("the platform aggregate image limit rejects before any POST and retains a definitive status", async () => {
  for (const [encoded, size] of [["AA==", 1], ["AAA=", 2], ["AAAA", 3], ["//8=", 2]]) assert.equal(decodedBase64Size(encoded), size);
  for (const encoded of ["", "AA=", "A=AA", "AB==", "AAB=", "AA-_", "AA==\n", "===="]) {
    assert.throws(() => decodedBase64Size(encoded), TypeError);
  }
  const paths = [path.join(directory, "image-one.jpg"), path.join(directory, "image-two.jpg")];
  const jpeg = Buffer.alloc(6_000_000); jpeg.set([255, 216, 255, 217]);
  await Promise.all(paths.map(file => writeFile(file, jpeg)));
  const f = fixture(); const input = { ...request, attachmentPaths: paths };
  await assert.rejects(f.adapter.send(address, input), error => rejection(error) && /attachment limits/.test(error.message));
  assert.equal((await f.adapter.status(address, input)).record.status, "rejected");
  await assert.rejects(f.adapter.send(address, input), rejection);
  assert.equal(f.state.calls.filter(([kind]) => kind === "submit").length, 0);
  const supported = fixture();
  await supported.adapter.send(address, { ...request, clientNonce: "supported-image-key", attachmentPaths: [paths[0]] });
  assert.equal(supported.state.calls.filter(([kind]) => kind === "submit").length, 1, "a supported large image must pass without regexp stack growth");
});

test("unsupported local preparation is rejected before admission", async () => {
  const file = path.join(directory, "image.gif"); await writeFile(file, Buffer.from("GIF89a0000"));
  const f = fixture();
  await assert.rejects(f.adapter.send(address, { ...request, isFork: true }), rejection);
  await assert.rejects(f.adapter.send(address, { ...request, attachmentPaths: [file] }), rejection);
  assert.equal(f.state.calls.filter(([kind]) => kind === "submit").length, 0);
});

test("new sends use fresh saved selection, explicit account mentions win, and recovery never reselects", async () => {
  const saved = "b122bc90-b460-4b78-81aa-98b8a84821a8", explicit = "6b4f9c13-95b8-4eb3-9d0e-7ade63f36600";
  let selectionReads = 0;
  const f = fixture({ getSelectedAccountId: async (selectedAddress, signal) => {
    assert.equal(selectedAddress.conversationId, address.conversationId); selectionReads += 1; return saved;
  } });
  await f.adapter.send(address, request);
  assert.equal(f.state.calls.find(([kind]) => kind === "submit")[2].selectedAccountId, saved);
  await f.adapter.send(address, request); assert.equal(selectionReads, 1);
  const richText = JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "contextReference", attrs: {
    kind: "app", id: explicit, providerId: "praxa-connected-account", accountId: explicit, accountToolkit: "gmail",
    accountRevision: 1, conversationId: address.conversationId,
  } }] }] });
  await f.adapter.send(address, { ...request, clientNonce: "explicit-key", richText });
  assert.equal(f.state.calls.filter(([kind]) => kind === "submit").at(-1)[2].selectedAccountId, explicit);
  assert.equal(selectionReads, 1);
  const recovered = fixture({ getSelectedAccountId: async () => { throw new Error("Recovery must not select a current account"); } });
  recovered.state.submissions.push(record());
  assert.equal((await recovered.adapter.send(address, request)).submissionId, "original-submission");
  assert.equal(recovered.state.calls.filter(([kind]) => kind === "submit").length, 0);
});

test("platform preparation overlaps model and account reads after recovery, and waits for account validation", async () => {
  const deferred = () => {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    return { promise, resolve };
  };
  const lookup = deferred(), models = deferred(), account = deferred(), reads = [];
  const selectedAccountId = "b122bc90-b460-4b78-81aa-98b8a84821a8";
  const f = fixture({ getSelectedAccountId: async () => { reads.push("account"); return account.promise; } });
  f.client.submissions.byKey = async () => { reads.push("lookup"); return lookup.promise; };
  f.client.models.list = async () => { reads.push("models"); return models.promise; };
  const pending = f.adapter.send(address, request);
  await flush();
  assert.deepEqual(reads, ["lookup"], "recovery must finish before selecting any current account or model");
  lookup.resolve(null);
  await flush();
  assert.deepEqual(reads, ["lookup", "models", "account"], "account lookup must start while the model request is still pending");
  models.resolve([{ id: "gpt-6.1-sol" }]);
  await flush();
  assert.equal(f.state.calls.filter(([kind]) => kind === "submit").length, 0, "model availability cannot replace fresh account validation");
  account.resolve(selectedAccountId);
  await pending;
  const posts = f.state.calls.filter(([kind]) => kind === "submit");
  assert.equal(posts.length, 1);
  assert.equal(posts[0][2].selectedAccountId, selectedAccountId);

  const recoveryReads = [];
  const recovered = fixture({ getSelectedAccountId: async () => { recoveryReads.push("account"); return selectedAccountId; } });
  recovered.client.models.list = async () => { recoveryReads.push("models"); return [{ id: "gpt-6.1-sol" }]; };
  recovered.state.submissions.push(record());
  assert.equal((await recovered.adapter.send(address, request)).submissionId, "original-submission");
  assert.deepEqual(recoveryReads, [], "recovery preserves the original immutable model and account selection");
  assert.equal(recovered.state.calls.filter(([kind]) => kind === "submit").length, 0, "recovery cannot replay admission");
});

test("durable admission starts observation while the original POST is still pending", { timeout: 4000 }, async () => {
  const f = fixture();
  let rejectPost;
  const post = new Promise((_, reject) => { rejectPost = reject; });
  const original = record({ id: "durable-before-post-reply" });
  f.state.onSubmit = async () => { f.state.submissions.push(original); return post; };
  const accepted = await f.adapter.send(address, request);
  assert.equal(accepted.submissionId, original.id);
  assert.ok(f.state.calls.some(([kind, id]) => kind === "observe" && id === original.id), "durable receipt opens the original stream without waiting for runtime startup");
  assert.equal(f.state.calls.filter(([kind]) => kind === "submit").length, 1);
  assert.ok(f.state.calls.filter(([kind]) => kind === "lookup").length >= 2);

  rejectPost(new Error("The original admission response was lost"));
  await flush();
  assert.equal((await f.adapter.send(address, request)).submissionId, original.id);
  assert.equal(f.state.calls.filter(([kind]) => kind === "submit").length, 1, "a late POST failure cannot replay an already admitted turn");
});

test("unavailable or ambiguous saved account fails definitively before POST", async () => {
  const f = fixture({ getSelectedAccountId: async () => { throw new Error("Choose one current app account for this message."); } });
  await assert.rejects(f.adapter.send(address, request), error => rejection(error) && /Choose one/.test(error.message));
  assert.equal((await f.adapter.status(address, request)).record.status, "rejected");
  assert.equal(f.state.calls.filter(([kind]) => kind === "submit").length, 0);
});

test("durable queued send skips network preflight and waits for the server receipt", async () => {
  const f = fixture({ queued: true, getSelectedAccountId: async () => { throw new Error("Selection belongs to atomic intake"); } });
  f.client.models.list = async () => { throw new Error("Default model belongs to atomic intake"); };
  let confirm, accepted = false;
  const saved = new Promise(resolve => { confirm = resolve; });
  f.state.onEnqueue = async () => saved;
  const pending = f.adapter.send(address, request).then(value => { accepted = true; return value; });
  await flush();
  assert.deepEqual(f.state.calls.map(([kind]) => kind), ["enqueue"], "a fresh send makes one request before its receipt");
  assert.equal(accepted, false, "UI acceptance cannot precede durable server confirmation");
  assert.deepEqual(f.state.calls[0][2], { message: request.prompt, idempotencyKey: request.clientNonce });
  const item = record({ status: "queued" });
  f.state.submissions.push(item);
  confirm(item);
  assert.equal((await pending).submissionId, item.id);
  assert.ok(f.state.calls.some(([kind, id]) => kind === "observe" && id === item.id));
  const stopped = await f.adapter.cancel(address, request);
  assert.equal(stopped.cancelled, true, "Stop can cancel the saved message before runtime admission");
  assert.equal(f.state.calls.filter(([kind]) => kind === "enqueue").length, 1);
});

test("a lost queued receipt is recovered by reads and never reposted", async () => {
  const f = fixture({ queued: true });
  f.state.onEnqueue = async () => { throw new Error("Connection lost after intake dispatch"); };
  await assert.rejects(f.adapter.send(address, request), unconfirmed);
  await assert.rejects(f.adapter.send(address, request), unconfirmed);
  assert.equal(f.state.calls.filter(([kind]) => kind === "enqueue").length, 1);
  const original = record({ status: "queued" }); f.state.submissions.push(original);
  assert.equal((await f.adapter.send(address, request)).submissionId, original.id);
  assert.equal(f.state.calls.filter(([kind]) => kind === "enqueue").length, 1);
});

test("queued SDK requests preserve optional choices and validate before dispatch", async () => {
  const calls = [];
  const client = createPraxaClient({ baseUrl: "https://agent.praxa.io", productId: "praxa-ios", getAccessToken: async () => "test-token",
    fetch: async (url, init) => { calls.push({ url: String(url), method: init.method, body: JSON.parse(init.body) });
      return Response.json(record({ status: "queued" })); } });
  const input = { message: "One saved message", idempotencyKey: "original-key" };
  assert.deepEqual(parseQueueSubmitInput(input), input);
  assert.throws(() => parseSubmitInput(input), /model/i, "synchronous admission still requires an explicit model");
  assert.throws(() => parseQueueSubmitInput({ ...input, wake: {} }), /host-controlled/);
  assert.throws(() => parseQueueSubmitInput({ ...input, model: "provider/model" }), /model/i);
  await client.conversations.enqueue(address.conversationId, input);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `https://agent.praxa.io/api/v1/conversations/${address.conversationId}/submissions?delivery=queued`);
  assert.deepEqual(calls[0].body, input);
  await assert.rejects(client.conversations.enqueue(address.conversationId, { ...input, model: "provider/model" }), /model/i);
  assert.equal(calls.length, 1, "invalid requests cannot reach the transport");
});
