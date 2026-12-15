import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setImmediate } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const directory = await mkdtemp(path.join(os.tmpdir(), "praxa-composer-drafts-"));
const output = path.join(directory, "draft-state.mjs");
await build({ entryPoints: ["frontend/src/recovered/features/conversation/workspace/draft-state.ts"], outfile: output, bundle: true, format: "esm", platform: "node" });
const { createComposerDraftStateStore } = await import(pathToFileURL(output).href);
const submissionOutput = path.join(directory, "submission.mjs");
await build({ entryPoints: ["frontend/src/recovered/features/conversation/workspace/submission.ts"], outfile: submissionOutput, bundle: true, format: "esm", platform: "node" });
const { createComposerSubmissionQueue, submitComposerDraft } = await import(pathToFileURL(submissionOutput).href);
test.after(() => rm(directory, { recursive: true, force: true }));

const draft = prompt => ({ prompt, attachments: [] });
const envelope = agents => JSON.stringify({ schemaVersion: 1, value: { agents } });
const savedDraft = prompt => ({ draft: draft(prompt), draftId: `saved-${prompt}`, recovery: null });
function deferred() {
  let resolve;
  const promise = new Promise(accept => { resolve = accept; });
  return { promise, resolve };
}
function memoryPersistence() {
  const values = new Map(), calls = [];
  return {
    values, calls,
    read: async slot => values.get(slot) ?? null,
    write: async (slot, value) => { calls.push({ slot, value }); values.set(slot, envelope(value.agents)); },
    clear: async slot => { values.delete(slot); },
  };
}

test("continuous typing saves within a bounded window without delaying in-memory draft identity", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const persistence = memoryPersistence(), store = createComposerDraftStateStore(persistence);
  await store.restore("account-a");
  store.setDraft("chat-a", draft("first"));
  const firstIdentity = store.identifyDraft({ agentId: "chat-a", draft: draft("first") });
  t.mock.timers.tick(150);
  for (let index = 0; index < 30; index++) store.setDraft("chat-a", draft(`edit ${index}`));
  assert.equal(store.snapshotsFor("chat-a").get().draft.prompt, "edit 29");
  assert.equal(store.clearDraftIfCurrent(firstIdentity), false);
  assert.equal(persistence.calls.length, 0);
  t.mock.timers.tick(50);
  await store.flush();
  assert.equal(persistence.calls.length, 1);
  assert.equal(persistence.calls[0].value.agents["chat-a"].draft.prompt, "edit 29");
  store.dispose();
});

test("a slow save retains only the latest pending edit and an accepted clear cannot resurrect it", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const persistence = memoryPersistence(), blocked = deferred();
  const write = persistence.write;
  persistence.write = async (slot, value) => {
    if (persistence.calls.length === 0) { persistence.calls.push({ slot, value }); await blocked.promise; persistence.values.set(slot, envelope(value.agents)); }
    else await write(slot, value);
  };
  const store = createComposerDraftStateStore(persistence);
  await store.restore("account-a");
  store.setDraft("chat-a", draft("first"));
  t.mock.timers.tick(200);
  store.setDraft("chat-a", draft("middle"));
  t.mock.timers.tick(200);
  store.setDraft("chat-a", draft("latest"));
  t.mock.timers.tick(1000);
  assert.equal(persistence.calls.length, 1);
  blocked.resolve();
  await setImmediate();
  await store.flush();
  assert.equal(persistence.calls.length, 2);
  assert.equal(persistence.calls[1].value.agents["chat-a"].draft.prompt, "latest");
  const identity = store.identifyDraft({ agentId: "chat-a", draft: draft("latest") });
  assert.equal(store.clearDraftIfCurrent(identity), true);
  await store.flush();
  t.mock.timers.tick(1000);
  assert.deepEqual(JSON.parse(persistence.values.get("account-a")).value.agents, {});
  store.dispose();
});

test("account transitions and disposal flush the captured slot before clearing live records", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const persistence = memoryPersistence(), store = createComposerDraftStateStore(persistence);
  await store.restore("account-a");
  store.setDraft("chat-a", draft("keep account a"));
  await store.restore("account-b");
  assert.equal(JSON.parse(persistence.values.get("account-a")).value.agents["chat-a"].draft.prompt, "keep account a");
  assert.equal(store.snapshotsFor("chat-a").get().draft, null);
  store.setDraft("chat-b", draft("keep account b"));
  store.dispose();
  await store.flush();
  t.mock.timers.tick(1000);
  assert.equal(JSON.parse(persistence.values.get("account-b")).value.agents["chat-b"].draft.prompt, "keep account b");
  assert.equal(persistence.calls.length, 2);
});

test("typing during a delayed restore wins over its saved copy while other chats are recovered", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const persistence = memoryPersistence(), loaded = deferred();
  persistence.read = () => loaded.promise;
  const store = createComposerDraftStateStore(persistence);
  const restoring = store.restore("account-a");
  await Promise.resolve();
  store.setDraft("chat-a", draft("new typing"));
  t.mock.timers.tick(200);
  assert.equal(persistence.calls.length, 0);
  loaded.resolve(envelope({ "chat-a": savedDraft("old typing"), "chat-b": savedDraft("other chat") }));
  await restoring;
  assert.equal(store.snapshotsFor("chat-a").get().draft.prompt, "new typing");
  assert.equal(store.snapshotsFor("chat-b").get().draft.prompt, "other chat");
  await store.flush();
  assert.equal(JSON.parse(persistence.values.get("account-a")).value.agents["chat-b"].draft.prompt, "other chat");
  store.dispose();
});

test("switching accounts during restore persists edited keys without erasing untouched chats", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const persistence = memoryPersistence(), loaded = deferred();
  const read = persistence.read;
  persistence.read = slot => slot === "account-a" ? loaded.promise : read(slot);
  const store = createComposerDraftStateStore(persistence);
  const oldRestore = store.restore("account-a");
  await Promise.resolve();
  store.setDraft("chat-a", draft("new typing"));
  t.mock.timers.tick(200);
  store.setDraft("chat-a", draft("latest typing"));
  const newRestore = store.restore("account-b");
  loaded.resolve(envelope({ "chat-a": savedDraft("old typing"), "chat-b": savedDraft("untouched chat") }));
  await Promise.all([oldRestore, newRestore]);
  const persisted = JSON.parse(persistence.values.get("account-a")).value.agents;
  assert.equal(persisted["chat-a"].draft.prompt, "latest typing");
  assert.equal(persisted["chat-b"].draft.prompt, "untouched chat");
  assert.equal(store.snapshotsFor("chat-a").get().draft, null);
  assert.equal(store.snapshotsFor("chat-b").get().draft, null);
  store.dispose();
});

test("a stale restore cannot cross account generations and failed saves do not block later drafts", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const persistence = memoryPersistence(), oldRead = deferred();
  const read = persistence.read, write = persistence.write;
  persistence.read = slot => slot === "account-a" ? oldRead.promise : read(slot);
  let rejected = false;
  persistence.write = async (slot, value) => {
    if (!rejected) { rejected = true; throw new Error("Disk unavailable"); }
    await write(slot, value);
  };
  const store = createComposerDraftStateStore(persistence);
  const staleRestore = store.restore("account-a");
  await Promise.resolve();
  await store.restore("account-b");
  oldRead.resolve(envelope({ "chat-a": savedDraft("old account") }));
  await staleRestore;
  assert.equal(store.snapshotsFor("chat-a").get().draft, null);
  store.setDraft("chat-b", draft("failed save"));
  await store.flush();
  store.setDraft("chat-b", draft("later save"));
  await store.flush();
  assert.equal(persistence.calls[0].slot, "account-b");
  assert.equal(persistence.calls[0].value.agents["chat-b"].draft.prompt, "later save");
  store.dispose();
});

test("attachment metadata survives draft snapshots, recovery and account restore without hiding metadata edits", async () => {
  const persistence = memoryPersistence(), store = createComposerDraftStateStore(persistence);
  const original = { prompt: "Inspect this image", attachments: [{ path: "opaque-staged-path", name: "Screenshot", size: 2048, mimeType: "image/png" }] };
  await store.restore("account-a");
  store.setDraft("chat-a", original);
  assert.deepEqual(store.snapshotsFor("chat-a").get().draft, original);
  const identity = store.identifyDraft({ agentId: "chat-a", draft: original });
  const updated = { ...original, attachments: [{ ...original.attachments[0], size: 3072, mimeType: "image/webp" }] };
  store.setDraft("chat-a", updated);
  assert.equal(store.clearDraftIfCurrent(identity), false);
  store.recoverDraft("chat-a", original);
  await store.flush();
  await store.restore("account-b");
  assert.equal(store.snapshotsFor("chat-a").get().draft, null);
  await store.restore("account-a");
  assert.deepEqual(store.snapshotsFor("chat-a").get(), { draft: updated, recovery: original });
  store.dispose();
});

test("send handoff clears the captured full draft before admission and leaves later typing intact", async () => {
  const persistence = memoryPersistence(), store = createComposerDraftStateStore(persistence), admission = deferred();
  await store.restore("account-a");
  const fullDraft = { prompt: "Inspect @Drive", richText: JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "workflowReference", attrs: { id: "mcp:drive", label: "Drive" } }] }] }), attachments: [{ path: "staged", name: "Screenshot", size: 2048, mimeType: "image/png" }], replyToId: "original", isFork: true };
  store.setDraft("chat-a", fullDraft);
  store.recoverDraft("chat-a", draft("older recovery"));
  const sent = [], phases = [];
  const queue = createComposerSubmissionQueue({ isTransportDown: () => false, send: input => { sent.push(input); return admission.promise; }, onPhase: input => phases.push(input.phase) });
  const submission = { ...fullDraft, nonce: "message-1", agentId: "chat-a", createdAtMs: 1 };
  try {
    const receipt = submitComposerDraft({ queue, drafts: store, draft: fullDraft, submission });
    assert.equal(receipt.cleared, true);
    assert.deepEqual(store.snapshotsFor("chat-a").get(), { draft: null, recovery: null });
    assert.deepEqual(phases, ["pending"]);
    assert.deepEqual(sent, [submission]);
    await store.flush();
    assert.deepEqual(JSON.parse(persistence.values.get("account-a")).value.agents, {});
    const newer = draft("Next message");
    store.setDraft("chat-a", newer);
    admission.resolve();
    assert.equal(await receipt.completion, "sent");
    assert.deepEqual(store.snapshotsFor("chat-a").get().draft, newer);
  } finally { queue.dispose(); store.dispose(); await store.flush(); }
});

test("send handoff fences intervening edits and offline cancellation retains the original rich draft", async () => {
  const store = createComposerDraftStateStore(memoryPersistence());
  await store.restore("account-a");
  const original = { ...draft("Original"), richText: "saved-rich-document", replyToId: "original-message", isFork: true, attachments: [{ path: "staged", name: "file", mimeType: "text/plain", size: 42 }] };
  const submission = { ...original, nonce: "message-1", agentId: "chat-a", createdAtMs: 1 };
  const newer = draft("Newer draft");
  store.setDraft("chat-a", original);
  let editOnPhase = true;
  const queue = createComposerSubmissionQueue({ isTransportDown: () => true, send: () => { throw new Error("Offline sends must not dispatch"); }, onPhase: input => { if (input.phase === "queued" && editOnPhase) store.setDraft("chat-a", newer); } });
  try {
    const first = submitComposerDraft({ queue, drafts: store, draft: original, submission });
    assert.equal(first.cleared, false);
    assert.deepEqual(store.snapshotsFor("chat-a").get().draft, newer);
    assert.equal(queue.cancelQueued(submission.nonce), true);
    assert.equal(await first.completion, "cancelled");
    editOnPhase = false;
    store.setDraft("chat-a", original);
    const second = submitComposerDraft({ queue, drafts: store, draft: original, submission: { ...submission, nonce: "message-2" } });
    assert.equal(second.cleared, true);
    const captured = queue.snapshot()[0];
    assert.deepEqual(captured, { ...submission, nonce: "message-2", phase: "queued" });
    assert.equal(queue.cancelQueued(captured.nonce), true);
    store.recoverDraft(captured.agentId, captured);
    assert.equal(await second.completion, "cancelled");
    assert.deepEqual(store.snapshotsFor("chat-a").get().draft, original);
  } finally { queue.dispose(); store.dispose(); await store.flush(); }
});
