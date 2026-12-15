import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const require = createRequire(import.meta.url);
const sdkRoot = process.env.PRAXA_AGENT_SDK_SOURCE ?? path.dirname(path.dirname(require.resolve("@praxa/agent-sdk/contracts")));
const bundleDir = await mkdtemp(path.join(os.tmpdir(), "praxa-transcript-check-"));
const outfile = path.join(bundleDir, "transcript.mjs");
await build({
  stdin: { contents: `export { createPraxaTranscript } from "./source/node-agent-coordinator/praxa-transcript.ts";
    export { createPraxaTranscriptSender } from "./source/node-agent-coordinator/praxa-transcript-send.ts";
    export { createPraxaTranscriptPresentations } from "./source/node-agent-coordinator/praxa-transcript-presentation.ts";
    export { GenUiSurfaceSchema } from "@praxa/agent-sdk/contracts";
    export { compileIntelligentUi } from "./source/shared/intelligent-ui.ts";
    export { PraxaApiError } from "@praxa/agent-sdk";`,
    resolveDir: fileURLToPath(new URL("../", import.meta.url)), loader: "ts" },
  bundle: true, outfile, platform: "node", format: "esm", target: "node22",
  alias: { "@praxa/agent-sdk/contracts": path.join(sdkRoot, "src/contracts.ts"),
    "@praxa/agent-sdk": path.join(sdkRoot, "src/client/transport.ts") },
});
const { createPraxaTranscript, createPraxaTranscriptSender, createPraxaTranscriptPresentations, PraxaApiError, GenUiSurfaceSchema, compileIntelligentUi } = await import(pathToFileURL(outfile).href);
const cleanups = [];
after(async () => { for (const cleanup of cleanups) cleanup(); await rm(bundleDir, { recursive: true, force: true }); });

const stamp = "2026-10-06T10:00:00Z";
const direct = { desktopId: "shared-chat", conversationId: "shared-chat", agentId: "agent-one", productId: "praxa-ios", kind: "direct", participants: [] };
const clone = value => structuredClone(value);
const native = (id, role, text, state = "done", submissionId = "native-one") => ({
  id, role, purpose: role === "user" ? "user" : "assistant", display: "visible", submissionId,
  parts: [{ type: "text", text, state }],
});
const record = (overrides = {}) => ({ id: "logical-one", productId: "praxa-ios", agentId: "agent-one", conversationId: "shared-chat",
  idempotencyKey: "retained-message-key", nativeSubmissionId: "native-one", nativeUid: "uid-one",
  state: "accepted", operationIds: [], acceptedAt: stamp, updatedAt: stamp, ...overrides });
const receipt = row => ({ streamUrl: `https://api.example/v1/agents/${row.agentId}/conversations/${row.conversationId}`,
  offset: "offset-one", submissionId: row.nativeSubmissionId, uid: row.nativeUid, logicalSubmissionId: row.id });
const mention = id => JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "mention", attrs: { id } }] }] });

function fixture(address = direct, presentationOptions) {
  const state = { current: true, address: clone(address), calls: [], events: [], activity: [], received: [], viewed: [], submissions: [], historical: [], handles: new Map(),
    lookups: new Map(), onLookup: undefined, onSend: undefined, onHistorical: undefined, onGet: undefined };
  function handle(agentId) {
    if (state.handles.has(agentId)) return state.handles.get(agentId);
    let snapshot = { phase: "live", conversation: { conversationId: address.conversationId, messages: [], settlements: [] } };
    const listeners = new Set();
    const result = { closed: false, getSnapshot: () => snapshot, subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
      refresh() { state.calls.push(["refresh", agentId]); }, close() { result.closed = true; listeners.clear(); },
      emit(next) { snapshot = next; for (const listener of listeners) listener(); } };
    state.handles.set(agentId, result); return result;
  }
  const client = {
    conversation: target => ({
      observe: options => { state.calls.push(["observe", clone(target)]); assert.ok(options.signal); return handle(target.agentId); },
      send: async input => { state.calls.push(["send", clone(target), input]);
        if (state.onSend) return state.onSend(target, input);
        const row = record({ ...target, idempotencyKey: input.idempotencyKey });
        state.submissions.push(row); state.lookups.set(`${target.agentId}:${input.idempotencyKey}`, { submission: row, receipt: receipt(row) }); return receipt(row); },
      attachment: async id => { state.calls.push(["attachment", clone(target), id]); return new Response(Buffer.from([255, 216, 255, 217]), { headers: { "content-type": "image/jpeg" } }); },
    }),
    conversations: { historical: async (id, query) => { state.calls.push(["historical", id, query]);
      return state.onHistorical ? state.onHistorical(id, query) : { items: clone(state.historical) }; } },
    participants: { list: async () => ({ items: clone(state.address.participants) }) },
    submissions: {
      list: async query => { state.calls.push(["submissions", query]); return { items: clone(state.submissions) }; },
      get: async (id, options) => { state.calls.push(["submission-get", id]); assert.ok(options.signal);
        return state.onGet ? state.onGet(id, options) : clone(state.submissions.find(item => item.id === id)); },
      byKey: async query => { state.calls.push(["lookup", query]); return state.onLookup ? state.onLookup(query) : clone(state.lookups.get(`${query.agentId}:${query.idempotencyKey}`) ?? { submission: null }); },
      cancel: async (id, options) => { state.calls.push(["cancel", id, options]);
        const row = state.submissions.find(item => item.id === id); assert.ok(row); row.state = "cancelled"; return clone(row); },
    },
  };
  const assertCurrent = () => { if (!state.current) throw new Error("The signed-in account changed."); };
  const adapter = createPraxaTranscript({ client, resolveConversation: async () => clone(state.address), assertCurrent,
    ...(presentationOptions === undefined ? {} : { presentations: createPraxaTranscriptPresentations({ ...presentationOptions, assertCurrent }) }),
    postEvent: (family, payload) => { state.events.push([family, clone(payload)]); },
    onAssistantMessage: address => state.received.push(clone(address)),
    onConversationViewed: address => state.viewed.push(clone(address)),
    onBusyChange: (id, activity) => { state.activity.push([id, clone(activity)]); } });
  cleanups.push(() => adapter.dispose());
  return { state, adapter, handle, client };
}

function boundedSender(fixture, timeouts = {}) {
  const sender = createPraxaTranscriptSender({ client: fixture.client, resolveConversation: async () => clone(fixture.state.address),
    assertCurrent: () => { if (!fixture.state.current) throw new Error("The signed-in account changed."); },
    getActiveId: () => direct.desktopId, attach: () => {}, noteSubmission: () => {}, noteReceipt: () => {}, refresh: () => {},
    sendTimeoutMs: 30, statusTimeoutMs: 30, ...timeouts });
  cleanups.push(() => sender.dispose()); return sender;
}

test("assistant arrival signals exclude hydration and stream updates; only activation reads a conversation", async () => {
  const f = fixture(), snapshot = messages => ({ phase: "live", conversation: { conversationId: direct.conversationId, messages, settlements: [] } });
  const saved = native("saved-reply", "assistant", "Saved history");
  f.handle(direct.agentId).emit(snapshot([saved]));
  await f.adapter.dispatch("getAgentTranscript", { id: direct.desktopId });
  assert.equal(f.state.received.length, 0);
  assert.equal(f.state.viewed.length, 0, "background reads do not mark a conversation viewed");
  const empty = native("new-reply", "assistant", "", "streaming");
  f.handle(direct.agentId).emit(snapshot([saved, native("user-one", "user", "A prompt"), empty,
    { ...native("hidden-reply", "assistant", "Private"), display: "hidden" }]));
  assert.equal(f.state.received.length, 0, "user messages and empty or hidden assistant entries do not notify");
  f.handle(direct.agentId).emit(snapshot([saved, native("new-reply", "assistant", "Hello", "streaming")]));
  assert.deepEqual(f.state.received, [direct]);
  f.handle(direct.agentId).emit(snapshot([saved, native("new-reply", "assistant", "Hello again", "done")]));
  assert.equal(f.state.received.length, 1, "streaming and settlement update the same received message");
  await f.adapter.dispatch("openAgentWindowed", { id: direct.desktopId });
  assert.deepEqual(f.state.viewed, [direct]);
});

test("canonical app references bind exact message accounts before POST and receipt recovery never reselects", async () => {
  const f = fixture();
  let reads = 0, supported = true, revision = 0;
  f.client.connections = { list: async query => { reads += 1;
    assert.deepEqual(query, { conversationId: direct.conversationId, messageAccountBinding: "per-message-v1" });
    return { availability: "known", ...(supported ? { messageAccountBinding: "per-message-v1" } : {}),
      accounts: [{ id: "b122bc90-b460-4b78-81aa-98b8a84821a8", toolkit: "gmail", label: "Work", revision, status: "connected" }],
      selectedByToolkit: { gmail: { accountId: "other-mailbox", revision: 4 } } };
  } };
  const app = overrides => ({ type: "contextReference", attrs: { kind: "app", id: "b122bc90-b460-4b78-81aa-98b8a84821a8", label: "Gmail",
    providerId: "praxa-connected-account", accountId: "b122bc90-b460-4b78-81aa-98b8a84821a8", accountToolkit: "gmail",
    accountRevision: 0, conversationId: direct.conversationId, ...overrides } });
  const document = (...nodes) => JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: nodes }] });
  const args = { agentId: direct.desktopId, prompt: "@Gmail give me an email brief", clientNonce: "canonical-account-message",
    richText: document(app()) };
  const sender = boundedSender(f, { sendTimeoutMs: 1_000 });
  const first = await sender.send(args);
  const sent = f.state.calls.find(call => call[0] === "send")[2];
  assert.deepEqual(sent.message.connectorAccounts, [{ toolkit: "gmail", accountId: "b122bc90-b460-4b78-81aa-98b8a84821a8", revision: 0 }]);
  assert.equal(sent.message.body, args.prompt); assert.equal(reads, 1);
  assert.equal(f.client.connections.select, undefined, "a chip never changes the conversation's later account choice");
  revision = 1;
  assert.deepEqual(await sender.send(args), first);
  assert.deepEqual(await boundedSender(f, { sendTimeoutMs: 1_000 }).send(args), first);
  assert.equal(reads, 1, "cached and restored receipts retain the original admitted account intent");
  await assert.rejects(sender.send({ ...args, richText: document(app({ accountRevision: 1 })) }),
    error => error.code === "admission-unconfirmed" && /NONCE_DIGEST_MISMATCH/.test(error.message));
  await assert.rejects(sender.send({ ...args, clientNonce: "stale-account" }),
    error => error.code === "admission-rejected" && /changed or is unavailable/.test(error.message));
  revision = 0; supported = false;
  await assert.rejects(sender.send({ ...args, clientNonce: "unsupported-binding" }),
    error => error.code === "admission-rejected" && /hasn't been sent/.test(error.message));
  for (const [clientNonce, richText, expected] of [
    ["foreign-chat-reference", document(app({ conversationId: "other-chat" })), /another chat/],
    ["legacy-account-reference", document({ type: "contextReference", attrs: { kind: "app", id: "praxa:gmail:legacy-id", label: "Gmail" } }), /earlier account list/],
    ["ambiguous-app-reference", document(app(), app({ id: "67e5d693-2835-4a1c-a65b-2e689c39c18f", accountId: "67e5d693-2835-4a1c-a65b-2e689c39c18f" })), /Choose one account/],
    ["malformed-app-reference", document(app({ accountRevision: null })), /incomplete/],
  ]) await assert.rejects(sender.send({ ...args, clientNonce, richText }),
    error => error.code === "admission-rejected" && expected.test(error.message));
  assert.equal(f.state.calls.filter(call => call[0] === "send").length, 1);
});

function researchSurface(overrides = {}) {
  return GenUiSurfaceSchema.parse({ schemaVersion: 1, surfaceId: "recorded-report", revision: 1, family: "research",
    data: { title: "Observed results", query: "Compare the source", state: "ready", summary: "The recorded report is available.",
      sections: [{ title: "Finding", body: "The source reports 20 minutes.", sourceUrls: ["https://example.test/report"] }],
      observedAt: stamp, warnings: [] },
    sources: [{ kind: "url", url: "https://example.test/report", retrievedAt: stamp, label: "Recorded report" }],
    artifacts: [], actions: [], ...overrides });
}

test("governed native GenUI streams, updates one surface, and restores from SDK history", async () => {
  const { adapter, handle } = fixture();
  await adapter.dispatch("openAgentWindowed", { id: direct.desktopId });
  const surface = researchSurface();
  const message = { ...native("native-report", "assistant", "Here are the results.", "streaming"),
    parts: [{ type: "text", text: "Here are the results.", state: "streaming" }, { type: "data-praxa.genui", data: [surface] }] };
  const snapshot = messages => ({ phase: "live", conversation: { conversationId: direct.conversationId, messages, settlements: [] } });
  handle(direct.agentId).emit(snapshot([message]));
  const live = (await adapter.dispatch("getAgentTranscript", { id: direct.desktopId })).value;
  const result = live.find(entry => typeof entry.surfaceRevision === "number");
  assert.ok(result, "Actual SDK GenUI data reaches the desktop transcript");
  assert.equal(result.id, "genui:agent-one:recorded-report");
  assert.equal(result.nativeSubmissionId, "native-one");
  assert.equal(result.surfaceRevision, 1);
  assert.deepEqual(result.message.genUiSurface, surface, "Typed canonical data reaches the native renderer without flattening");
  const block = /```praxa-ui\n([\s\S]*?)\n```/u.exec(result.message.content)[1];
  assert.ok(compileIntelligentUi(block).every(segment => segment.kind === "component"));
  assert.match(result.message.content, /20 minutes/);
  assert.match(result.message.content, /\[Recorded report\]\(https:\/\/example\.test\/report\)/);
  assert.equal(live.find(entry => entry.id === "native-report").message.content, "Here are the results.");

  const newer = researchSurface({ revision: 2, data: { ...surface.data,
    sections: [{ ...surface.data.sections[0], body: "The updated source reports 25 minutes." }] } });
  const latestMessage = { ...native("native-report-next", "assistant", "Updated results."),
    parts: [{ type: "text", text: "Updated results.", state: "done" }, { type: "data-praxa.genui", data: [newer] }] };
  handle(direct.agentId).emit(snapshot([message, latestMessage]));
  const current = (await adapter.dispatch("getAgentTranscript", { id: direct.desktopId })).value.filter(entry => entry.surfaceRevision !== undefined);
  assert.equal(current.length, 1, "Saved surface-list republishing does not duplicate old cards");
  assert.equal(current[0].id, result.id);
  assert.equal(current[0].surfaceRevision, 2);
  assert.deepEqual(current[0].message.genUiSurface, newer);
  assert.match(current[0].message.content, /25 minutes/);
  assert.doesNotMatch(current[0].message.content, /20 minutes/);

  const reloaded = fixture();
  reloaded.handle(direct.agentId).emit(snapshot([message, latestMessage]));
  const history = (await reloaded.adapter.dispatch("openAgentWindowed", { id: direct.desktopId })).value.entries;
  assert.deepEqual(history.find(entry => entry.id === result.id), current[0], "SDK history alone restores the same surface");
});

test("native GenUI rejects unsafe surfaces and never exposes governed action payloads", async () => {
  const { adapter, handle } = fixture();
  await adapter.dispatch("openAgentWindowed", { id: direct.desktopId });
  const emit = data => handle(direct.agentId).emit({ phase: "live", conversation: { conversationId: direct.conversationId,
    messages: [{ ...native("native-report", "assistant", "Text stays available."),
      parts: [{ type: "text", text: "Text stays available.", state: "done" }, { type: "data-praxa.genui", data }] }], settlements: [] } });
  const surface = researchSurface();
  for (const unsafe of [
    [{ ...surface, html: "<script>doSomething()</script>" }],
    [{ ...surface, sources: [{ kind: "url", url: "javascript:alert(1)", retrievedAt: stamp }] }],
    [{ ...surface, data: { ...surface.data, sections: [{ title: "Untrusted", body: "No source", sourceUrls: ["file:///private/key"] }] } }],
    Array.from({ length: 21 }, (_, index) => ({ ...surface, surfaceId: `surface-${index}` })),
    [surface, surface],
  ]) {
    emit(unsafe);
    const entries = (await adapter.dispatch("getAgentTranscript", { id: direct.desktopId })).value;
    assert.equal(entries.filter(entry => entry.surfaceRevision !== undefined).length, 0);
    assert.equal(entries.find(entry => entry.id === "native-report").message.content, "Text stays available.");
  }
  const pending = GenUiSurfaceSchema.parse({ ...surface, surfaceId: "pending-task", family: "plan_task",
    data: { taskId: "private-task-reference", title: "Awaiting a decision", state: "awaiting_approval", steps: [] },
    sources: [{ kind: "operation", operationId: "private-operation-reference", observedAt: stamp, label: "Recorded task" }],
    actions: [{ actionId: "private-action-reference", kind: "task.cancel", label: "Cancel", operationId: "private-operation-reference",
      resourceId: "private-resource-reference", resourceRevision: 1, surfaceRevision: 1, expiresAt: "2026-10-07T10:00:00Z" }] });
  emit([pending]);
  const card = (await adapter.dispatch("getAgentTranscript", { id: direct.desktopId })).value.find(entry => entry.surfaceRevision !== undefined);
  assert.match(card.message.content, /awaiting approval/);
  assert.doesNotMatch(card.message.content, /private-(?:action|resource|operation|task)-reference|task\.cancel|completed/);
});

test("live observers survive admission while every non-live phase can refresh", async () => {
  const { adapter, state, handle } = fixture();
  await adapter.dispatch("getAgentTranscript", { id: direct.desktopId });
  await adapter.dispatch("sendPrompt", { agentId: direct.desktopId, prompt: "One message", clientNonce: "warm-observer-key" });
  assert.equal(state.calls.filter(call => call[0] === "refresh").length, 0);
  let count = 0;
  for (const phase of ["connecting", "loading", "absent", "error", "closed"]) {
    handle(direct.agentId).emit({ phase, conversation: { conversationId: direct.conversationId, messages: [], settlements: [] } });
    adapter.refresh(direct.desktopId);
    assert.equal(state.calls.filter(call => call[0] === "refresh").length, ++count);
  }
  state.current = false;
  assert.throws(() => adapter.refresh(direct.desktopId), /account changed/);
  assert.equal(state.calls.filter(call => call[0] === "refresh").length, count);
});

test("a lost admission response recovers the exact receipt and never replays its POST", async () => {
  const { adapter, state, handle } = fixture();
  state.onSend = async (target, input) => {
    const row = record({ ...target, idempotencyKey: input.idempotencyKey });
    state.submissions.push(row); state.lookups.set(`${target.agentId}:${input.idempotencyKey}`, { submission: row, receipt: receipt(row) });
    handle(target.agentId).emit({ phase: "live", conversation: { conversationId: target.conversationId,
      messages: [native("user-one", "user", input.message.body)], settlements: [] } });
    throw new Error("admission response disconnected");
  };
  const args = { agentId: direct.desktopId, prompt: "Use our shared workspace", clientNonce: "retained-message-key" };
  const first = await adapter.dispatch("sendPrompt", args);
  assert.equal(first.value.accepted, true); assert.equal(first.value.submissionId, "logical-one");
  await adapter.dispatch("sendPrompt", args);
  assert.equal(state.calls.filter(call => call[0] === "send").length, 1);
  assert.ok(state.calls.filter(call => call[0] === "lookup").every(call => call[1].agentId === direct.agentId && call[1].conversationId === direct.conversationId));
  const messages = (await adapter.dispatch("getAgentTranscript", { id: direct.desktopId })).value;
  assert.equal(messages.find(item => item.id === "user-one").clientNonce, args.clientNonce);
  await assert.rejects(adapter.dispatch("sendPrompt", { ...args, prompt: "A different message" }), /NONCE_DIGEST_MISMATCH/);
  assert.equal(state.calls.filter(call => call[0] === "send").length, 1);
});

test("native rich input reopens only for its exact owned admission and conflicting retries never dispatch", async () => {
  const dataDir = path.join(bundleDir, "native-input-presentations");
  const session = { apiUrl: "https://api.example/v1", productId: direct.productId, userId: "own-user", accountScope: "own-account" };
  const text = "@Google Calendar UI preview check\nhttps://example.test/info\n\n| Item | Status |\n| --- | --- |\n| Calendar | Ready |";
  const document = { type: "doc", content: [{ type: "paragraph", content: [
    { type: "mention", attrs: { id: "mcp:google-calendar", label: "Google Calendar", connectorId: "connected-calendar" } },
    { type: "text", text: " UI preview check" }, { type: "hardBreak" },
    { type: "text", text: "https://example.test/info", marks: [{ type: "link", attrs: { href: "https://example.test/info" } }] },
    { type: "text", text: "\n\n| Item | Status |\n| --- | --- |\n| Calendar | Ready |" },
  ] }] };
  const richText = `${JSON.stringify(document, null, 2)}\n`;
  const args = { agentId: direct.desktopId, prompt: text, richText, clientNonce: "retained-rich-input-key" };
  const row = record({ idempotencyKey: args.clientNonce });
  const snapshot = (address = direct, body = text) => ({ phase: "live", conversation: {
    conversationId: address.conversationId, messages: [native("user-rich-input", "user", body)], settlements: [],
  } });
  const own = fixture(direct, { dataDir, session });
  own.state.onSend = async (target, input) => {
    assert.deepEqual(input.message, { kind: "user", body: text }, "The native SDK receives its supported input, without UI metadata");
    const files = (await readdir(dataDir, { recursive: true })).filter(name => name.endsWith(".json"));
    assert.equal(files.length, 1, "The editor document is persisted before native dispatch");
    const savedPath = path.join(dataDir, files[0]);
    const saved = JSON.parse(await readFile(savedPath, "utf8"));
    assert.equal(saved.richText, richText, "Formatting, opaque chip identity and original document bytes remain intact");
    assert.equal(saved.clientNonce, args.clientNonce);
    assert.equal(saved.agentId, target.agentId);
    assert.equal(saved.conversationId, target.conversationId);
    assert.equal(saved.productId, direct.productId);
    if (process.platform !== "win32") assert.equal((await stat(savedPath)).mode & 0o777, 0o600);
    own.state.submissions.push(row);
    own.state.lookups.set(`${target.agentId}:${input.idempotencyKey}`, { submission: row, receipt: receipt(row) });
    own.handle(target.agentId).emit(snapshot());
    throw new Error("Lost native admission response");
  };
  const accepted = await own.adapter.dispatch("sendPrompt", args);
  assert.equal(accepted.value.accepted, true);
  assert.equal(own.state.calls.filter(call => call[0] === "send").length, 1, "Receipt recovery never resends the original POST");
  const initial = (await own.adapter.dispatch("getAgentTranscript", { id: direct.desktopId })).value.find(entry => entry.id === "user-rich-input");
  assert.equal(initial.richText, richText);
  assert.equal(initial.content, text);
  assert.equal(initial.clientNonce, args.clientNonce);
  assert.equal(initial.nativeSubmissionId, row.nativeSubmissionId);
  own.adapter.dispose();

  const reopened = fixture(direct, { dataDir, session });
  reopened.state.submissions = [clone(row)];
  reopened.state.lookups.set(`${direct.agentId}:${args.clientNonce}`, { submission: row, receipt: receipt(row) });
  reopened.handle(direct.agentId).emit(snapshot());
  const restored = (await reopened.adapter.dispatch("openAgentWindowed", { id: direct.desktopId })).value.entries.find(entry => entry.id === initial.id);
  assert.deepEqual(restored, initial, "A new store and observer recover the same chip from disk and canonical admission identity");
  const conflicting = clone(document);
  conflicting.content[0].content[0].attrs.connectorId = "different-calendar";
  const lookups = reopened.state.calls.filter(call => call[0] === "lookup").length;
  await assert.rejects(reopened.adapter.dispatch("sendPrompt", { ...args, richText: JSON.stringify(conflicting) }),
    error => error.code === "admission-unconfirmed" && /NONCE_DIGEST_MISMATCH/.test(error.message));
  assert.equal(reopened.state.calls.filter(call => call[0] === "lookup").length, lookups, "Conflicting chip metadata is rejected before network lookup or dispatch");
  assert.equal(reopened.state.calls.filter(call => call[0] === "send").length, 0);
  await reopened.adapter.dispatch("sendPrompt", args);
  assert.equal(reopened.state.calls.filter(call => call[0] === "send").length, 0, "The rejected conflict cannot poison an exact retry of the original admission");
  assert.equal((await reopened.adapter.dispatch("getAgentTranscript", { id: direct.desktopId })).value.find(entry => entry.id === initial.id).richText, richText);

  const variants = [
    { name: "body", body: `${text}\n` },
    { name: "nonce", row: { idempotencyKey: "different-original-key" } },
    { name: "conversation", address: { desktopId: "other-chat", conversationId: "other-chat" }, row: { conversationId: "other-chat" } },
    { name: "native agent", address: { agentId: "agent-two" }, row: { agentId: "agent-two" } },
    { name: "product", address: { productId: "other-product" }, session: { productId: "other-product" }, row: { productId: "other-product" } },
    { name: "user", session: { userId: "another-user" } },
    { name: "account scope", session: { accountScope: "another-account" } },
    { name: "API", session: { apiUrl: "https://another.example/v1" } },
    { name: "foreign conversation metadata", row: { conversationId: "outside-conversation" } },
    { name: "foreign product metadata", row: { productId: "outside-product" } },
  ];
  for (const variant of variants) {
    const address = { ...direct, ...variant.address };
    const isolated = fixture(address, { dataDir, session: { ...session, ...variant.session } });
    isolated.state.submissions = [record({ ...row, ...variant.row })];
    isolated.handle(address.agentId).emit(snapshot(address, variant.body ?? text));
    const entry = (await isolated.adapter.dispatch("openAgentWindowed", { id: address.desktopId })).value.entries.find(item => item.id === initial.id);
    assert.ok(entry, `${variant.name}: canonical text remains visible`);
    assert.equal(entry.richText, undefined, `${variant.name}: another identity or changed body cannot inherit the retained chip`);
    assert.equal(isolated.state.calls.filter(call => call[0] === "send").length, 0);
    isolated.adapter.dispose();
  }

  const legacy = fixture(direct, { dataDir, session });
  const legacyArgs = { ...args, clientNonce: "legacy-unconfirmed-key" };
  const legacyRow = record({ idempotencyKey: legacyArgs.clientNonce, nativeUid: undefined, state: "needs_reconciliation" });
  legacy.state.submissions = [legacyRow];
  legacy.state.lookups.set(`${direct.agentId}:${legacyArgs.clientNonce}`, { submission: legacyRow });
  legacy.handle(direct.agentId).emit(snapshot());
  await assert.rejects(legacy.adapter.dispatch("sendPrompt", legacyArgs), error => error.code === "admission-unconfirmed");
  let entries = (await legacy.adapter.dispatch("getAgentTranscript", { id: direct.desktopId })).value;
  assert.equal(entries.find(entry => entry.id === initial.id).richText, undefined, "A missing original receipt cannot attach newly supplied formatting");
  const recoveredRow = { ...legacyRow, nativeUid: "legacy-uid", state: "completed" };
  legacy.state.lookups.set(`${direct.agentId}:${legacyArgs.clientNonce}`, { submission: recoveredRow, receipt: receipt(recoveredRow) });
  await legacy.adapter.dispatch("sendPrompt", legacyArgs);
  entries = (await legacy.adapter.dispatch("getAgentTranscript", { id: direct.desktopId })).value;
  assert.equal(entries.find(entry => entry.id === initial.id).richText, undefined, "A recovered legacy admission with no saved editor document stays plain");
  assert.equal(legacy.state.calls.filter(call => call[0] === "send").length, 0);
  assert.equal((await readdir(dataDir, { recursive: true })).filter(name => name.endsWith(".json")).length, 1,
    "Identity failures and old admissions create no invented local presentation records");
  reopened.state.current = false;
  await assert.rejects(reopened.adapter.dispatch("getAgentTranscript", { id: direct.desktopId }), /account changed/);
});

test("missing receipts retain uncertain delivery, while a provider-specific no-effect verdict is definitive", async () => {
  const unknown = fixture();
  unknown.state.onSend = async () => { throw new Error("network interrupted"); };
  const args = { agentId: direct.desktopId, prompt: "One request", clientNonce: "uncertain-message-key" };
  await assert.rejects(unknown.adapter.dispatch("sendPrompt", args), error => error.code === "admission-unconfirmed" && /Delivery unconfirmed/.test(error.message));
  await assert.rejects(unknown.adapter.dispatch("sendPrompt", args), error => error.code === "admission-unconfirmed" && /missing receipt does not prove/.test(error.message));
  assert.equal(unknown.state.calls.filter(call => call[0] === "send").length, 1);
  const definitive = fixture();
  definitive.state.onSend = async (target, input) => {
    const row = record({ ...target, idempotencyKey: input.idempotencyKey, state: "failed", error: { code: "quota_exceeded", message: "This account has no remaining quota." } });
    definitive.state.lookups.set(`${target.agentId}:${input.idempotencyKey}`, { submission: row, noEffect: true });
    throw new Error("admission response interrupted");
  };
  await assert.rejects(definitive.adapter.dispatch("sendPrompt", args), error => error.code === "admission-rejected"
    && /This account has no remaining quota/.test(error.message) && /quota_exceeded/.test(error.message));
  assert.equal(definitive.state.calls.filter(call => call[0] === "send").length, 1);
});

test("sender deadlines settle ignored cancellation and exact status recovery never replays a POST", { timeout: 2_000 }, async () => {
  const f = fixture(), sender = boundedSender(f);
  const args = { agentId: direct.desktopId, prompt: "One bounded message", clientNonce: "deadline-message-key" };
  f.state.onSend = async () => new Promise(() => {});
  await assert.rejects(sender.send(args), error => error.code === "admission-unconfirmed" && /deadline/.test(error.message));
  await assert.rejects(sender.send(args), error => error.code === "admission-unconfirmed" && /missing receipt/.test(error.message));
  assert.equal(f.state.calls.filter(call => call[0] === "send").length, 1);
  f.state.onLookup = async () => new Promise(() => {});
  await assert.rejects(sender.status(args), error => error.code === "admission-unconfirmed" && /deadline/.test(error.message));
  assert.equal(f.state.calls.filter(call => call[0] === "send").length, 1);
  f.state.onLookup = undefined;
  const row = record({ idempotencyKey: args.clientNonce });
  f.state.lookups.set(`${direct.agentId}:${args.clientNonce}`, { submission: row, receipt: receipt(row) });
  const recovered = await sender.status(args);
  assert.equal(recovered.record.status, "accepted"); assert.equal(recovered.record.clientNonce, args.clientNonce);
  await sender.send(args);
  assert.equal(f.state.calls.filter(call => call[0] === "send").length, 1);
  assert.ok(f.state.calls.filter(call => call[0] === "lookup").every(call => call[1].agentId === direct.agentId
    && call[1].conversationId === direct.conversationId && call[1].idempotencyKey === args.clientNonce));
  const beforeDispatch = fixture(), waiting = boundedSender(beforeDispatch);
  beforeDispatch.state.onLookup = async () => new Promise(() => {});
  await assert.rejects(waiting.send(args), error => error.code === "admission-unconfirmed");
  assert.equal(beforeDispatch.state.calls.filter(call => call[0] === "send").length, 0);
  const cancelled = fixture(), aborted = new AbortController(), abortSender = boundedSender(cancelled, { sendTimeoutMs: 1_000 });
  cancelled.state.onSend = async () => { aborted.abort(new Error("Caller cancelled admission")); return new Promise(() => {}); };
  const abortResults = await Promise.allSettled([abortSender.send(args, aborted.signal), abortSender.send(args)]);
  assert.ok(abortResults.every(result => result.status === "rejected" && result.reason.code === "admission-unconfirmed"));
  assert.match(abortResults[0].reason.message, /cancelled/);
  assert.equal(cancelled.state.calls.filter(call => call[0] === "send").length, 1);
});

test("local preparation is rejected, prior keys stay fenced, and only concrete native no-effect permits rejection", async () => {
  const args = { agentId: direct.desktopId, prompt: "One message", clientNonce: "validation-message-key" };
  const local = fixture(), sender = boundedSender(local, { sendTimeoutMs: 1_000 });
  await assert.rejects(sender.send({ ...args, richText: mention("another-agent") }), error => error.code === "admission-rejected");
  assert.equal(local.state.calls.filter(call => call[0] === "lookup" || call[0] === "send").length, 0);
  local.state.onSend = async () => { throw new Error("Disconnected after dispatch"); };
  await assert.rejects(sender.send(args), error => error.code === "admission-unconfirmed");
  await assert.rejects(sender.send({ ...args, richText: mention("another-agent") }), error => error.code === "admission-unconfirmed");
  await assert.rejects(sender.send({ ...args, prompt: "Changed message" }), error => error.code === "admission-unconfirmed" && /NONCE_DIGEST_MISMATCH/.test(error.message));
  assert.equal(local.state.calls.filter(call => call[0] === "send").length, 1);
  const definite = fixture();
  definite.state.onSend = async () => { throw new PraxaApiError(503, { error: { code: "native_admission_rejected",
    message: "Rejected before native dispatch", details: { admissionEffect: "none", noEffect: true } } }); };
  await assert.rejects(boundedSender(definite).send(args), error => error.code === "admission-rejected" && /native_admission_rejected/.test(error.message));
  const ambiguous = fixture();
  ambiguous.state.onSend = async () => { throw new PraxaApiError(503, { error: { code: "admission_outcome_unknown",
    message: "No receipt yet", details: { admissionEffect: "none" } } }); };
  await assert.rejects(boundedSender(ambiguous).send(args), error => error.code === "admission-unconfirmed" && /admission_outcome_unknown/.test(error.message));
});

test("pending admission needs attention while admitted work remains busy across disconnect", async () => {
  const { adapter, state, handle } = fixture();
  state.submissions = [record({ state: "needs_reconciliation", nativeUid: undefined }),
    record({ id: "foreign-chat", conversationId: "another-chat", nativeUid: undefined, idempotencyKey: "foreign-chat-key" }),
    record({ id: "foreign-product", productId: "another-product", nativeUid: undefined, idempotencyKey: "foreign-product-key" })];
  await adapter.dispatch("getAgentTranscript", { id: direct.desktopId });
  assert.equal(state.activity.at(-1)[1].isBusy, false);
  assert.equal(state.activity.at(-1)[1].waitingReason, "Delivery unconfirmed");
  assert.deepEqual(state.activity.at(-1)[1].unconfirmedClientNonces, ["retained-message-key"]);
  state.submissions = [record({ state: "accepted" })];
  adapter.refresh(direct.desktopId);
  await adapter.dispatch("getAgentTranscript", { id: direct.desktopId });
  handle(direct.agentId).emit({ phase: "error", error: new Error("Observer disconnected"),
    conversation: { conversationId: direct.conversationId, messages: [], settlements: [] } });
  assert.equal(state.activity.at(-1)[1].isBusy, true);
  assert.equal(state.activity.at(-1)[1].waitingReason, undefined);
  assert.deepEqual(state.activity.at(-1)[1].unconfirmedClientNonces, []);
});

test("failed metadata reads retain exact cloud admission keys and explicit retries coalesce without stale account publication", async () => {
  const f = fixture();
  f.state.submissions = [record({ state: "needs_reconciliation", nativeUid: undefined })];
  f.state.historical = [{ id: "recovered-history", role: "user", text: "Private historical message", createdAt: stamp }];
  f.state.onHistorical = async () => { throw new Error("Saved history temporarily unavailable"); };
  await assert.rejects(f.adapter.dispatch("getAgentTranscript", { id: direct.desktopId }), /history temporarily unavailable/);
  assert.deepEqual(f.state.activity.at(-1)[1].unconfirmedClientNonces, ["retained-message-key"]);
  assert.ok(!JSON.stringify(f.state.activity).includes("Private historical message"));
  let finishHistory;
  const history = new Promise(resolve => { finishHistory = resolve; });
  f.state.onHistorical = () => history;
  const reads = [f.adapter.dispatch("getAgentTranscript", { id: direct.desktopId }),
    f.adapter.dispatch("getAgentTranscript", { id: direct.desktopId })];
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.state.calls.filter(call => call[0] === "historical").length, 2);
  assert.equal(f.state.calls.filter(call => call[0] === "submissions").length, 2);
  finishHistory({ items: clone(f.state.historical) });
  const replies = await Promise.all(reads);
  assert.ok(replies.every(reply => reply.value.some(entry => entry.id === "recovered-history")));
  assert.equal(f.state.calls.filter(call => call[0] === "send").length, 0);

  let finishStaleHistory, finishStaleSubmissions;
  f.state.onHistorical = () => new Promise(resolve => { finishStaleHistory = resolve; });
  f.client.submissions.list = query => { f.state.calls.push(["submissions", query]);
    return new Promise(resolve => { finishStaleSubmissions = resolve; }); };
  f.adapter.refresh(direct.desktopId);
  const staleRead = f.adapter.dispatch("getAgentTranscript", { id: direct.desktopId });
  await new Promise(resolve => setImmediate(resolve));
  const published = f.state.events.length, activityCount = f.state.activity.length;
  f.state.current = false;
  finishStaleHistory({ items: clone(f.state.historical) }); finishStaleSubmissions({ items: clone(f.state.submissions) });
  await assert.rejects(staleRead, /account changed/);
  assert.equal(f.state.events.length, published); assert.equal(f.state.activity.length, activityCount);
});

test("room sends and observation use active participants; stop cancels only exact submissions in this chat", async () => {
  const room = { ...direct, agentId: "removed-owner", kind: "room", participants: [
    { id: "removed-member", kind: "agent", agentId: "removed-owner", conversationId: direct.conversationId, displayName: "Removed", state: "removed", revision: 1 },
    { id: "peer-member", kind: "agent", agentId: "active-peer", conversationId: direct.conversationId, displayName: "Peer", state: "active", revision: 0 },
  ] };
  const { adapter, state } = fixture(room);
  await adapter.dispatch("sendPrompt", { agentId: room.desktopId, prompt: "Handle the request", clientNonce: "retained-message-key", richText: mention("active-peer") });
  const sends = state.calls.filter(call => call[0] === "send");
  assert.equal(sends.length, 1); assert.equal(sends[0][1].agentId, "active-peer"); assert.equal(sends[0][2].recipientParticipantId, "peer-member");
  assert.deepEqual(state.calls.filter(call => call[0] === "observe").map(call => call[1]), [{ agentId: "active-peer", conversationId: room.conversationId }]);
  await assert.rejects(adapter.dispatch("sendPrompt", { agentId: room.desktopId, prompt: "Removed recipient", clientNonce: "another-key", richText: mention("removed-owner") }), /no longer an active agent/);
  state.submissions.push(record({ id: "other-chat", conversationId: "outside-chat", state: "running" }),
    record({ id: "other-product", productId: "outside-product", state: "running" }), record({ id: "already-completed", state: "completed" }));
  const stopped = await adapter.dispatch("cancelPrompt", { agentId: room.desktopId, clientNonce: "retained-message-key" });
  assert.equal(stopped.value.cancelRequested, true); assert.deepEqual(stopped.value.submissionIds, ["logical-one"]);
  assert.deepEqual(state.calls.filter(call => call[0] === "cancel").map(call => call[1]), ["logical-one"]);
});

test("confirmed own-send composition time fills live timestamps without business metadata or reordering native rows", async () => {
  const { adapter, state, handle } = fixture();
  const composedAtMs = Date.parse("2026-10-06T12:00:00Z"), olderAtMs = composedAtMs - 60_000;
  const messages = [native("user-one", "user", "One message"), native("assistant-one", "assistant", "Working", "streaming"),
    { ...native("assistant-older-clock", "assistant", "Other native response", "done", "native-other"), metadata: { timestamp: olderAtMs } }];
  state.onSend = (target, input) => {
    handle(target.agentId).emit({ phase: "live", conversation: { conversationId: target.conversationId, messages,
      settlements: [{ submissionId: "native-one", outcome: "failed" }] } });
    // The stream arrives before receipt confirmation; the metadata GET still has no business row.
    const beforeReceipt = state.events.filter(([family]) => family === "transcript")
      .flatMap(([, event]) => event.entries ?? (event.entry ? [event.entry] : []));
    assert.equal(beforeReceipt.find(entry => entry.id === "user-one").timestampMs, 0);
    return receipt(record({ ...target, idempotencyKey: input.idempotencyKey }));
  };
  await adapter.dispatch("sendPrompt", { agentId: direct.desktopId, prompt: "One message", clientNonce: "composed-time-key",
    composedAtMs, enterEpochMs: composedAtMs + 1_000 });
  const initial = (await adapter.dispatch("getAgentTranscript", { id: direct.desktopId })).value;
  assert.deepEqual(initial.map(entry => entry.id), ["user-one", "assistant-one", "settlement:native-one", "assistant-older-clock"]);
  assert.ok(initial.slice(0, 3).every(entry => entry.timestampMs === composedAtMs));
  assert.equal(initial[3].timestampMs, olderAtMs);
  // A later canonical admission timestamp replaces the own-send fallback, without changing order.
  const acceptedAt = "2026-10-06T12:00:02Z";
  state.submissions = [record({ idempotencyKey: "composed-time-key", acceptedAt })];
  adapter.refresh(direct.desktopId);
  const canonical = (await adapter.dispatch("getAgentTranscript", { id: direct.desktopId })).value;
  assert.deepEqual(canonical.map(entry => entry.id), initial.map(entry => entry.id));
  assert.ok(canonical.slice(0, 3).every(entry => entry.timestampMs === Date.parse(acceptedAt)));
});

test("native updates survive disconnect without a completed reply, and stale owners cannot publish", async () => {
  const { adapter, state, handle } = fixture();
  state.historical = [{ id: "imported-one", role: "user", text: "Earlier mobile conversation", createdAt: "2026-10-05T10:00:00Z" }];
  state.submissions = [record()];
  const stream = handle(direct.agentId);
  stream.emit({ phase: "live", conversation: { conversationId: direct.conversationId,
    messages: [native("user-one", "user", "Continue"), { ...native("assistant-one", "assistant", "Working", "streaming"),
      parts: [{ type: "reasoning", text: "Reviewing the request", state: "streaming" }, { type: "text", text: "Working", state: "streaming" }] }], settlements: [] } });
  const initial = (await adapter.dispatch("getAgentTranscript", { id: direct.desktopId })).value;
  assert.equal(initial.find(entry => entry.id === "imported-one").readOnly, true);
  const initialOutline = (await adapter.dispatch("getConversationOutline", { id: direct.desktopId })).value;
  assert.equal(initialOutline.find(entry => entry.kind === "thinking").isStreaming, true);
  assert.equal(initialOutline.find(entry => entry.id === "assistant-one").isStreaming, true);
  stream.emit({ phase: "live", conversation: { conversationId: direct.conversationId,
    messages: [native("user-one", "user", "Continue"), { ...native("assistant-one", "assistant", "Working on it", "streaming"),
      parts: [{ type: "reasoning", text: "Reviewing the request", state: "streaming" }, { type: "text", text: "Working on it", state: "streaming" }] }], settlements: [] } });
  assert.ok(state.events.some(([family, event]) => family === "transcript" && event.type === "updated" && event.entry.id === "assistant-one"));
  stream.emit({ ...stream.getSnapshot(), phase: "connecting", error: Object.assign(new Error("private owner detail"),
    { status: 403, body: { error: { code: "computer_generation_fenced" } } }) });
  assert.equal(state.activity.at(-1)[1].currentActivity, "Reconnecting to your shared chat");
  assert.ok(!state.events.filter(([family]) => family === "transcript").some(([, event]) => event.entry?.connectionFailure
    || event.entries?.some(entry => entry.connectionFailure)));
  stream.emit({ ...stream.getSnapshot(), phase: "error" });
  const disconnected = (await adapter.dispatch("getAgentTranscript", { id: direct.desktopId })).value;
  assert.equal(disconnected.find(entry => entry.id === "assistant-one").streaming, true);
  assert.equal(disconnected.find(entry => entry.id === "assistant-one").message.content, "Working on it");
  assert.equal(state.activity.at(-1)[1].isBusy, true);
  assert.deepEqual(state.activity.at(-1)[1].currentActivity, { kind: "chat-connection", state: "unavailable", reason: "computer", agentId: direct.agentId });
  const connectionNotice = disconnected.find(entry => entry.connectionFailure);
  assert.ok(connectionNotice);
  assert.equal(connectionNotice.kind, "notice");
  assert.equal(connectionNotice.outcome, undefined);
  assert.equal(connectionNotice.nativeSubmissionId, undefined);
  assert.equal(connectionNotice.nativeAgentId, undefined);
  assert.equal(disconnected.find(entry => entry.kind === "thinking").streaming, true);
  assert.equal(disconnected.at(-1).id, connectionNotice.id);
  assert.ok(!JSON.stringify(disconnected).includes("private owner detail"));
  const retained = (await adapter.dispatch("getAgentTranscript", { id: direct.desktopId })).value;
  assert.equal(retained.find(entry => entry.connectionFailure).timestampMs, connectionNotice.timestampMs);
  const disconnectedOutline = (await adapter.dispatch("getConversationOutline", { id: direct.desktopId })).value;
  assert.deepEqual(disconnectedOutline.find(entry => entry.connectionFailure), {
    kind: "assistant-text", id: connectionNotice.id, text: connectionNotice.content, connectionFailure: connectionNotice.connectionFailure,
  }, "The reader receives a safe observation marker rather than an assistant reply or terminal receipt");
  for (const phase of ["connecting", "loading"]) {
    stream.emit({ ...stream.getSnapshot(), phase, error: { status: 401, message: "PRIVATE_RETRY_SESSION_DETAILS" } });
    const refreshCount = state.calls.filter(([kind]) => kind === "refresh").length;
    adapter.refresh(direct.desktopId);
    assert.deepEqual(state.calls.filter(([kind]) => kind === "refresh").slice(refreshCount), [["refresh", direct.agentId]],
      "Retry observes the original agent without choosing another chat or submitting work");
    const retrying = (await adapter.dispatch("getAgentTranscript", { id: direct.desktopId })).value;
    const retryNotice = retrying.find(entry => entry.connectionFailure);
    assert.ok(retryNotice, `${phase} must retain its reported failure until live recovery`);
    assert.equal(retryNotice.id, connectionNotice.id);
    assert.equal(retryNotice.timestampMs, connectionNotice.timestampMs);
    assert.equal(retryNotice.content, connectionNotice.content);
    assert.deepEqual(retryNotice.connectionFailure, { ...connectionNotice.connectionFailure, retrying: true },
      "Retry retains the terminal failure metadata instead of reclassifying transient error fields");
    assert.equal(retryNotice.outcome, undefined);
    assert.equal(retryNotice.nativeSubmissionId, undefined);
    assert.equal(retryNotice.nativeAgentId, undefined);
    assert.equal(retrying.find(entry => entry.id === "assistant-one").streaming, true);
    assert.equal(retrying.find(entry => entry.kind === "thinking").streaming, true);
    assert.ok(!retrying.some(entry => entry.kind === "notice" && entry.outcome), "A read retry cannot settle admitted work");
    const outline = (await adapter.dispatch("getConversationOutline", { id: direct.desktopId })).value;
    assert.deepEqual(outline.find(entry => entry.connectionFailure), {
      kind: "assistant-text", id: connectionNotice.id, text: connectionNotice.content, connectionFailure: retryNotice.connectionFailure,
    });
    assert.equal(outline.find(entry => entry.id === "assistant-one").isStreaming, true);
    assert.equal(outline.find(entry => entry.kind === "thinking").isStreaming, true);
    assert.ok(!JSON.stringify({ retrying, outline }).includes("PRIVATE_RETRY_SESSION_DETAILS"));
    assert.equal(state.activity.at(-1)[1].isBusy, true);
    assert.deepEqual(state.activity.at(-1)[1].currentActivity, retryNotice.connectionFailure);
  }
  assert.ok(!state.calls.some(([kind]) => ["send", "cancel"].includes(kind)));
  stream.emit({ phase: "live", conversation: { ...stream.getSnapshot().conversation,
    settlements: [{ submissionId: "native-one", outcome: "failed", error: { message: "private provider error" } }] } });
  const failed = (await adapter.dispatch("getAgentTranscript", { id: direct.desktopId })).value;
  assert.ok(!failed.some(entry => entry.connectionFailure), "Only the live receipt removes this connection failure");
  assert.equal(failed.find(entry => entry.id === "assistant-one").streaming, false);
  const reasoning = failed.find(entry => entry.kind === "thinking");
  assert.equal(reasoning.streaming, false);
  assert.equal(reasoning.nativeSubmissionId, "native-one");
  assert.equal(reasoning.nativeAgentId, direct.agentId);
  const settlement = failed.find(entry => entry.kind === "notice" && entry.outcome === "failed");
  assert.equal(settlement.nativeSubmissionId, "native-one");
  assert.equal(settlement.nativeAgentId, direct.agentId);
  const failedOutline = (await adapter.dispatch("getConversationOutline", { id: direct.desktopId })).value;
  const outlineReasoning = failedOutline.find(entry => entry.kind === "thinking");
  assert.equal(outlineReasoning.isStreaming, false);
  assert.equal(outlineReasoning.nativeSubmissionId, "native-one");
  assert.equal(outlineReasoning.nativeAgentId, direct.agentId);
  assert.equal(failedOutline.find(entry => entry.id === "assistant-one").isStreaming, false);
  assert.deepEqual(failedOutline.find(entry => entry.outcome === "failed"), {
    kind: "assistant-text", id: settlement.id, text: "The agent's response failed.",
    nativeSubmissionId: "native-one", nativeAgentId: direct.agentId, outcome: "failed",
  });
  assert.equal(failed.filter(entry => entry.kind === "notice" && entry.content.includes("failed")).length, 1);
  assert.ok(!JSON.stringify(failed).includes("private provider error"));
  const count = state.events.length;
  state.current = false;
  stream.emit({ phase: "live", conversation: { conversationId: direct.conversationId,
    messages: [native("assistant-one", "assistant", "Late account result")], settlements: [{ submissionId: "native-one", outcome: "completed" }] } });
  assert.equal(state.events.length, count);
  await assert.rejects(adapter.dispatch("getAgentTranscript", { id: direct.desktopId }), /account changed/);
  adapter.dispose(); assert.equal(stream.closed, true);

  const empty = fixture();
  await empty.adapter.dispatch("getAgentTranscript", { id: direct.desktopId });
  for (const [status, reason] of [[401, "session"], [403, "access"]]) {
    empty.handle(direct.agentId).emit({ phase: "error", error: { status, message: "private credentials" } });
    const event = empty.state.events.filter(([family]) => family === "transcript").at(-1)[1];
    const notice = event.entries?.find(entry => entry.connectionFailure) ?? event.entry;
    assert.equal(notice.connectionFailure.reason, reason);
    assert.equal(empty.state.activity.at(-1)[1].isBusy, false);
    assert.ok(!JSON.stringify(notice).includes("private credentials"));
  }
});

test("openAgentTail Retry reconciles the original receipt while native hydration remains connecting", { timeout: 2_000 }, async () => {
  for (const outcome of ["failed", "cancelled", "needs_reconciliation", "completed"]) {
    const { adapter, state, handle } = fixture();
    state.submissions = [record({ state: "running" })];
    state.onGet = async () => record({ state: outcome, updatedAt: "2026-10-06T10:00:01Z" });
    handle(direct.agentId).emit({ phase: "connecting" });
    const abort = new AbortController();
    let settled = false;
    const retry = adapter.dispatch("openAgentTail", { id: direct.desktopId, limit: 200 }, abort.signal);
    void retry.then(() => { settled = true; }, () => { settled = true; });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(state.calls.filter(call => call[0] === "submission-get").map(call => call[1]), ["logical-one"]);
    if (["failed", "cancelled"].includes(outcome)) {
      const page = (await retry).value;
      assert.equal(settled, true);
      assert.ok(page.entries.some(entry => entry.content === "Conversation history is unavailable. Showing the saved response status."));
      assert.ok(page.entries.some(entry => entry.content === (outcome === "failed" ? "The agent's response failed." : "The agent's response was stopped.")));
      assert.equal(page.entries.some(entry => entry.kind === "send-message"), false);
      assert.equal(state.activity.at(-1)[1].isBusy, false);
    } else {
      assert.equal(settled, false, "unknown state or completion without native text is not a loaded reply");
      assert.equal(state.activity.at(-1)[1].isBusy, outcome === "needs_reconciliation");
      abort.abort(new Error("explicit test read cancellation"));
      await assert.rejects(retry, /explicit test read cancellation/);
    }
    assert.equal(state.calls.filter(call => ["send", "cancel"].includes(call[0])).length, 0);
  }
});

test("native settlement reconciles its exact admitted submission once without replay", async () => {
  const { adapter, state, handle } = fixture();
  state.submissions = [record({ state: "running" }), record({ id: "unadmitted", nativeUid: undefined, nativeSubmissionId: "reserved-only" })];
  await adapter.dispatch("getAgentTranscript", { id: direct.desktopId });
  let finish;
  state.onGet = () => new Promise(resolve => { finish = resolve; });
  const stream = handle(direct.agentId);
  const terminal = { phase: "live", conversation: { conversationId: direct.conversationId,
    messages: [native("working", "assistant", "Working", "streaming")], settlements: [{ submissionId: "native-one", outcome: "failed" }] } };
  stream.emit(terminal); stream.emit(terminal);
  assert.deepEqual(state.calls.filter(call => call[0] === "submission-get").map(call => call[1]), ["logical-one"]);
  finish(record({ state: "failed", updatedAt: "2026-10-06T10:00:01Z" }));
  await new Promise(resolve => setImmediate(resolve));
  stream.emit(terminal);
  assert.equal(state.calls.filter(call => call[0] === "submission-get").length, 1);
  assert.equal(state.calls.filter(call => ["send", "cancel"].includes(call[0])).length, 0);
});

test("disconnected native streams project only confirmed public terminal readback and retain newer server state", async () => {
  for (const outcome of ["failed", "cancelled", "completed", "needs_reconciliation"]) {
    const { adapter, state, handle } = fixture();
    state.submissions = [record({ state: "running" })];
    const stream = handle(direct.agentId);
    stream.emit({ phase: "live", conversation: { conversationId: direct.conversationId,
      messages: [native("working", "assistant", outcome === "completed" ? "" : "Working", "streaming")], settlements: [] } });
    await adapter.dispatch("getAgentTranscript", { id: direct.desktopId });
    state.onGet = async () => record({ state: outcome, updatedAt: "2026-10-06T10:00:01Z", error: { code: "private", message: "secret diagnostic" } });
    stream.emit({ ...stream.getSnapshot(), phase: "error", error: new Error("stream disconnected") });
    await new Promise(resolve => setImmediate(resolve));
    const entries = (await adapter.dispatch("getAgentTranscript", { id: direct.desktopId })).value;
    assert.equal(state.activity.at(-1)[1].isBusy, outcome === "needs_reconciliation");
    assert.equal(entries.filter(entry => entry.kind === "notice").length, ["failed", "cancelled"].includes(outcome) ? 1 : 0);
    assert.ok(!JSON.stringify(entries).includes("secret diagnostic"));
    if (outcome === "completed") assert.equal(entries.filter(entry => entry.kind === "send-message").length, 0);
    if (outcome === "needs_reconciliation") assert.equal(entries.find(entry => entry.id === "working").streaming, true);
    // A stale list cannot replace the GET; a later canonical server state can.
    adapter.refresh(direct.desktopId);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(state.activity.at(-1)[1].isBusy, outcome === "needs_reconciliation");
    state.submissions = [record({ state: "running", updatedAt: "2026-10-06T10:00:02Z" })];
    adapter.refresh(direct.desktopId);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(state.activity.at(-1)[1].isBusy, true);
    assert.equal(state.calls.filter(call => ["send", "cancel"].includes(call[0])).length, 0);
  }
});

test("submission readback rejects foreign identity and stale account results", async () => {
  for (const mismatch of [{ id: "foreign" }, { productId: "foreign" }, { conversationId: "foreign" },
    { agentId: "foreign" }, { nativeSubmissionId: "foreign" }, { nativeUid: "foreign" }, { idempotencyKey: "foreign" }, null]) {
    const { adapter, state, handle } = fixture();
    state.submissions = [record({ state: "running" })];
    await adapter.dispatch("getAgentTranscript", { id: direct.desktopId });
    let finish;
    state.onGet = () => new Promise(resolve => { finish = resolve; });
    const stream = handle(direct.agentId);
    stream.emit({ phase: "error", conversation: { conversationId: direct.conversationId,
      messages: [native("working", "assistant", "Working", "streaming")], settlements: [] } });
    const eventCount = state.events.length;
    if (mismatch === null) state.current = false;
    finish(record({ state: "failed", updatedAt: "2026-10-06T10:00:01Z", ...mismatch }));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(state.activity.at(-1)[1].isBusy, true);
    if (mismatch === null) assert.equal(state.events.length, eventCount);
    else assert.equal(state.events.at(-1)[1].phase, "submission-unavailable");
    assert.equal(state.calls.filter(call => ["send", "cancel"].includes(call[0])).length, 0);
  }
});

test("an older in-flight submission readback cannot overwrite a newer server response", async () => {
  const { adapter, state, handle } = fixture();
  state.submissions = [record({ state: "running" })];
  await adapter.dispatch("getAgentTranscript", { id: direct.desktopId });
  let finish;
  state.onGet = () => new Promise(resolve => { finish = resolve; });
  handle(direct.agentId).emit({ phase: "error", conversation: { conversationId: direct.conversationId,
    messages: [native("working", "assistant", "Working", "streaming")], settlements: [] } });
  state.submissions = [record({ state: "running", updatedAt: "2026-10-06T10:00:02Z" })];
  adapter.refresh(direct.desktopId);
  await new Promise(resolve => setImmediate(resolve));
  finish(record({ state: "failed", updatedAt: "2026-10-06T10:00:01Z" }));
  await new Promise(resolve => setImmediate(resolve));
  const entries = (await adapter.dispatch("getAgentTranscript", { id: direct.desktopId })).value;
  assert.equal(state.activity.at(-1)[1].isBusy, true);
  assert.equal(entries.some(entry => entry.kind === "notice"), false);
});

test("tool failure details display only entire fixed codes and redact private payloads", async () => {
  const { adapter, state, handle } = fixture();
  state.submissions = [record({ state: "failed" })];
  const secret = "private-test-password";
  const failures = ["current_authority_denied", "private_key_like_identifier",
    `current_authority_denied: ${secret}`, `Error: current_authority_denied\n${secret}`,
    " current_authority_denied ", `Provider rejected ${secret}`];
  const message = native("assistant-tools", "assistant", "");
  message.parts = failures.map((errorText, index) => ({ type: "dynamic-tool", toolName: "bash",
    toolCallId: `tool-${index}`, state: "output-error", errorText, input: { password: secret } }));
  message.parts.push({ type: "dynamic-tool", toolName: "bash", toolCallId: "completed-tool",
    state: "output-available", input: { password: secret }, output: { password: secret } });
  message.parts.push({ type: "dynamic-tool", toolName: "bash", toolCallId: "pending-tool",
    state: "input-available", input: { password: secret } });
  handle(direct.agentId).emit({ phase: "live", conversation: { conversationId: direct.conversationId,
    messages: [message], settlements: [{ submissionId: "native-one", outcome: "failed" }] } });
  const projected = (await adapter.dispatch("getAgentTranscript", { id: direct.desktopId })).value;
  const tools = projected.filter(entry => entry.kind === "tool-call");
  assert.equal(tools.length, 8); assert.equal(tools[0].summary, "Tool failed: current_authority_denied.");
  assert.ok(tools.slice(1, 6).every(entry => entry.summary === "Tool failed."));
  assert.equal(tools[6].summary, "Tool completed."); assert.equal(tools[7].summary, "Waiting for tool result.");
  assert.ok(tools.every(entry => entry.nativeSubmissionId === "native-one" && entry.nativeAgentId === direct.agentId));
  assert.ok(!JSON.stringify(projected).includes(secret));
  assert.ok(!JSON.stringify(projected).includes("private_key_like_identifier"));
  assert.ok(tools.every(entry => entry.input === undefined && entry.output === undefined && entry.errorText === undefined));
});

test("capability receipt labels distinguish pending and settled outcomes without exposing private content", async () => {
  const { adapter, handle } = fixture();
  const secret = "private-catalogue-result";
  const operation = { id: "saved-operation", conversationId: direct.conversationId, submissionId: "logical-one",
    capability: "research", action: "airbnb_discover", revision: 1, actionFingerprint: "fingerprint",
    result: { private: secret } };
  const cases = [
    ["waiting_for_approval", "Waiting for approval."], ["accepted", "Operation pending."],
    ["running", "Operation pending."], ["waiting_for_device", "Waiting for device."],
    ["waiting_for_provider", "Waiting for provider."],
    ["needs_reconciliation", "Operation needs reconciliation."], ["outcome_unknown", "Operation needs reconciliation."],
    ["failed", "Operation failed."], ["cancelled", "Operation cancelled."], ["completed", "Operation completed."],
  ];
  const message = native("operation-tools", "assistant", "");
  message.parts = cases.map(([state], index) => {
    const output = { operation: { ...operation, state }, output: { private: secret } };
    return { type: "dynamic-tool", toolName: "research_airbnb_discover", toolCallId: `operation-${index}`,
      state: "output-available", input: { private: secret }, output: index % 2 ? JSON.stringify(output) : output };
  });
  message.parts.push({ type: "dynamic-tool", toolName: "research_airbnb_discover", toolCallId: "malformed",
    state: "output-available", output: { operation: { state: "completed", result: secret } } });
  message.parts.push({ type: "dynamic-tool", toolName: "research_airbnb_discover", toolCallId: "outer-failure",
    state: "output-error", errorText: secret, output: { operation: { ...operation, state: "completed" } } });
  handle(direct.agentId).emit({ phase: "live", conversation: { conversationId: direct.conversationId, messages: [message] } });
  const projected = (await adapter.dispatch("getAgentTranscript", { id: direct.desktopId })).value;
  const tools = projected.filter(entry => entry.kind === "tool-call");
  assert.deepEqual(tools.map(entry => entry.summary), [...cases.map(([, label]) => label), "Operation status unconfirmed.", "Tool failed."]);
  assert.ok(tools.slice(0, -1).every(entry => entry.status === "done")); // Flue invocation lifecycle is unchanged.
  assert.equal(tools.at(-1).status, "failed");
  assert.ok(!JSON.stringify(projected).includes(secret));
  assert.ok(tools.every(entry => entry.input === undefined && entry.output === undefined));
});

test("native image uploads are explicit, and transcript page cursors retain their original snapshot", async () => {
  const { adapter, state, handle } = fixture();
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-transcript-image-"));
  try {
    const imagePath = path.join(temporary, "image.jpg"), unsupportedPath = path.join(temporary, "document.pdf");
    await writeFile(imagePath, Buffer.from([255, 216, 255, 217])); await writeFile(unsupportedPath, "%PDF-1.7");
    await adapter.dispatch("sendPrompt", { agentId: direct.desktopId, prompt: "Describe the image", clientNonce: "image-key",
      attachmentPaths: [imagePath], attachmentNames: ["image.jpg"] });
    const sent = state.calls.find(call => call[0] === "send")[2];
    assert.deepEqual(sent.message.attachments, [{ type: "image", data: "/9j/2Q==", mimeType: "image/jpeg", filename: "image.jpg" }]);
    await assert.rejects(adapter.dispatch("sendPrompt", { agentId: direct.desktopId, prompt: "Read the PDF", clientNonce: "pdf-key", attachmentPaths: [unsupportedPath] }), /Only JPEG, PNG, WebP, and GIF/);
    assert.equal(state.calls.filter(call => call[0] === "send").length, 1);
    const messages = [native("user-one", "user", "one"), native("assistant-one", "assistant", "two"), native("user-two", "user", "three")];
    handle(direct.agentId).emit({ phase: "live", conversation: { conversationId: direct.conversationId, messages, settlements: [] } });
    const tail = (await adapter.dispatch("openAgentTail", { id: direct.desktopId, limit: 1 })).value;
    assert.ok(tail.nextBeforeSeq < 0); assert.deepEqual(tail.entries.map(entry => entry.id), ["user-two"]);
    handle(direct.agentId).emit({ phase: "live", conversation: { conversationId: direct.conversationId,
      messages: [...messages, native("assistant-two", "assistant", "new live text")], settlements: [] } });
    const older = (await adapter.dispatch("getAgentTranscriptWindow", { id: direct.desktopId, limit: 2, beforeSeq: tail.nextBeforeSeq })).value;
    assert.deepEqual(older.entries.map(entry => entry.id), ["user-one", "assistant-one"]);
  } finally { await rm(temporary, { recursive: true, force: true }); }
});
