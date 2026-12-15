import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const directory = await mkdtemp(path.join(os.tmpdir(), "praxa-intelligent-ui-state-"));
const output = path.join(directory, "intelligent-ui-state.mjs");
await build({ entryPoints: ["frontend/src/recovered/features/conversation/workspace/intelligent-ui-state.ts"], outfile: output,
  bundle: true, format: "esm", platform: "node" });
const { createIntelligentUiDraftStore, intelligentUiDraftStorageKey, INTELLIGENT_UI_DRAFT_LIMITS } = await import(pathToFileURL(output).href);
test.after(() => rm(directory, { recursive: true, force: true }));

const fields = { amount: { type: "number", min: 0, max: 1_000 }, done: { type: "boolean" },
  tab: { type: "choice", options: ["summary", "details"] }, open: { type: "boolean" } };
const scope = overrides => ({ accountKey: "account-a", conversationId: "conversation-a", messageId: "message-a", blockId: "block-1",
  componentId: "scenario", schemaSignature: "schema-1", ...overrides });
function memoryStorage() {
  const values = new Map();
  return { values, getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}

test("numeric drafts, checklists, tabs and disclosures restore after reload with full transcript identity isolation", () => {
  const storage = memoryStorage(), store = createIntelligentUiDraftStore(storage), handle = store.snapshotsFor(scope(), fields);
  handle.setValue("amount", "125.50"); handle.setValue("done", true); handle.setValue("tab", "details"); handle.setValue("open", true);
  const reloaded = createIntelligentUiDraftStore(storage);
  assert.deepEqual(reloaded.snapshotsFor(scope(), fields).get(), { amount: "125.50", done: true, tab: "details", open: true });
  for (const identity of ["accountKey", "conversationId", "messageId", "blockId", "componentId"]) {
    assert.deepEqual(reloaded.snapshotsFor(scope({ [identity]: "other" }), fields).get(), {}, identity);
  }
  assert.equal(storage.values.has(intelligentUiDraftStorageKey("other")), false);
});

test("schema revisions preserve compatible user edits and remove changed bounds, removed fields and invalid selections", () => {
  const store = createIntelligentUiDraftStore(memoryStorage()), previous = store.snapshotsFor(scope(), fields);
  previous.setValue("amount", "900"); previous.setValue("done", true); previous.setValue("tab", "details"); previous.setValue("open", false);
  const revised = store.snapshotsFor(scope({ schemaSignature: "schema-2" }), {
    amount: { type: "number", min: 0, max: 100 }, done: fields.done, tab: { type: "choice", options: ["summary"] }
  });
  assert.deepEqual(revised.get(), { done: true });
  previous.setValue("done", false); // An old mounted revision cannot overwrite the newer control contract.
  assert.deepEqual(revised.get(), { done: true });
  revised.setValue("amount", "75");
  assert.deepEqual(store.snapshotsFor(scope({ schemaSignature: "schema-2" }), {
    amount: { type: "number", min: 0, max: 100 }, done: fields.done, tab: { type: "choice", options: ["summary"] }
  }).get(), { done: true, amount: "75" });
});

test("blank editing survives reload while out-of-range numbers stay local and reset persists removal", () => {
  const storage = memoryStorage(), store = createIntelligentUiDraftStore(storage), handle = store.snapshotsFor(scope(), fields);
  handle.setValue("amount", "");
  assert.equal(createIntelligentUiDraftStore(storage).snapshotsFor(scope(), fields).get().amount, "");
  handle.setValue("amount", "1200");
  assert.equal(handle.get().amount, "1200");
  assert.deepEqual(createIntelligentUiDraftStore(storage).snapshotsFor(scope(), fields).get(), {});
  handle.setValue("done", true); handle.reset();
  assert.deepEqual(createIntelligentUiDraftStore(storage).snapshotsFor(scope(), fields).get(), {});
});

test("storage failures and malformed records do not block edits or permit arbitrary values", () => {
  const storage = { getItem() { throw new Error("Unavailable"); }, setItem() { throw new Error("Quota"); } };
  const handle = createIntelligentUiDraftStore(storage).snapshotsFor(scope(), fields);
  handle.setValue("amount", "42"); handle.setValue("done", true);
  assert.deepEqual(handle.get(), { amount: "42", done: true });
  handle.setValue("amount", "password"); handle.setValue("unknown", "secret"); handle.setValue("tab", "arbitrary text"); handle.setValue("done", "true");
  assert.deepEqual(handle.get(), { amount: "42", done: true });
  for (const source of ["not json", JSON.stringify({ schemaVersion: 2, entries: [] }), " ".repeat(INTELLIGENT_UI_DRAFT_LIMITS.bytes + 1)]) {
    const corrupt = memoryStorage(); corrupt.values.set(intelligentUiDraftStorageKey("account-a"), source);
    assert.deepEqual(createIntelligentUiDraftStore(corrupt).snapshotsFor(scope(), fields).get(), {});
  }
  const tampered = memoryStorage();
  tampered.values.set(intelligentUiDraftStorageKey("account-a"), JSON.stringify({ schemaVersion: 1, entries: [{
    key: JSON.stringify(["conversation-a", "message-a", "block-1", "scenario"]), signature: "schema-1", fields,
    values: { amount: "secret", done: true, tab: "secret", open: "true", unknown: "secret" }
  }] }));
  assert.deepEqual(createIntelligentUiDraftStore(tampered).snapshotsFor(scope(), fields).get(), { done: true });
});

test("only bounded recent draft entries are persisted and account storage keys cannot collide", () => {
  const storage = memoryStorage(), store = createIntelligentUiDraftStore(storage);
  for (let index = 0; index < INTELLIGENT_UI_DRAFT_LIMITS.entries + 10; index++) {
    store.snapshotsFor(scope({ messageId: `message-${index}` }), fields).setValue("amount", String(index));
  }
  const persisted = storage.values.get(intelligentUiDraftStorageKey("account-a"));
  assert.equal(JSON.parse(persisted).entries.length, INTELLIGENT_UI_DRAFT_LIMITS.entries);
  assert.ok(persisted.length <= INTELLIGENT_UI_DRAFT_LIMITS.bytes);
  const reloaded = createIntelligentUiDraftStore(storage);
  assert.deepEqual(reloaded.snapshotsFor(scope({ messageId: "message-0" }), fields).get(), {});
  assert.equal(reloaded.snapshotsFor(scope({ messageId: "message-137" }), fields).get().amount, "137");
  assert.notEqual(intelligentUiDraftStorageKey("account.a"), intelligentUiDraftStorageKey("account%2Ea"));
});
