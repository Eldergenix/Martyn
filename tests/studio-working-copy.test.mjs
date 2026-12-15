import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { Window } from "happy-dom";
import { STUDIO_MODELS } from "../source/shared/content-studio-models.ts";

let temporary, api, browser;
const originalGlobals = new Map();
before(async () => {
  browser = new Window({ url: "https://studio.test" });
  for (const [name, value] of Object.entries({ window: browser, document: browser.document, IS_REACT_ACT_ENVIRONMENT: true })) {
    originalGlobals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-working-copy-"));
  const output = path.join(temporary, "working-copy.mjs");
  await build({ stdin: { contents: `
    export * from "./frontend/src/production/codex-workspace/studio-working-copy";
    import { act, createElement, useEffect, useState } from "react";
    import { createRoot } from "react-dom/client";
    import { useStudioWorkingCopy } from "./frontend/src/production/codex-workspace/useStudioWorkingCopy";
    export function mountEditor(initialContext, initialCreation, storage) {
      let current;
      function Editor({ context }) {
        const [creation, setCreation] = useState(initialCreation);
        useEffect(() => { setCreation({ ...initialCreation, prompt: "" }); }, [context.accountKey, context.campaignId]);
        const state = useStudioWorkingCopy({ ...context, creation, ready: true, storage, onRestore: setCreation });
        current = { state, creation, setCreation };
        return null;
      }
      const root = createRoot(document.createElement("div"));
      const render = context => act(() => root.render(createElement(Editor, { context })));
      render(initialContext);
      return {
        render,
        get state() { return current.state; },
        get creation() { return current.creation; },
        edit(prompt) { act(() => current.setCreation(value => ({ ...value, prompt }))); },
        save() { let result; act(() => { result = current.state.saveNow(); }); return result; },
        retry() { act(() => current.state.retry()); },
        discard() { act(() => current.state.discard()); },
        unmount() { act(() => root.unmount()); },
      };
    }
  `, resolveDir: process.cwd(), loader: "tsx", sourcefile: "working-copy-fixture.tsx" }, outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", jsx: "automatic" });
  api = await import(pathToFileURL(output).href);
});
after(async () => {
  for (const [name, descriptor] of originalGlobals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
  await browser?.happyDOM.close();
  if (temporary) await rm(temporary, { recursive: true, force: true });
});

function memoryStorage() {
  const values = new Map();
  return { values, getItem: key => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); }, removeItem: key => { values.delete(key); } };
}
const context = (accountKey = "account-a", campaignId = "campaign-a", assets = []) => ({ accountKey, campaignId, models: STUDIO_MODELS, assets });
const creation = (prompt = "A product in soft morning light", overrides = {}) => ({ modelId: "higgsfield/marketing-studio/image", prompt, aspectRatio: "auto", duration: null, references: [], settings: { resolution: "2k" }, presetMode: false, ...overrides });
const asset = (id, projectId, kind = "image") => ({ id, projectId, kind, name: id, jobId: null, url: `https://assets.test/${id}`, createdAt: 1 });

test("working copies isolate accounts and campaigns, including unassigned creation", () => {
  const storage = memoryStorage();
  for (const [index, scope] of [context(), context("account-a", "unassigned"), context("account-b")].entries()) {
    const saved = api.saveStudioWorkingCopy(scope, creation(`Direction ${index}`), null, storage, index + 1);
    assert.equal(saved.kind, "saved");
    assert.equal(api.readStudioWorkingCopy(scope, storage).copy.creation.prompt, `Direction ${index}`);
  }
  assert.equal(storage.values.size, 3);
  assert.notEqual(api.studioWorkingCopyStorageKey(context('a", "b', "c")), api.studioWorkingCopyStorageKey(context("a", 'b", "c')));
  assert.equal(api.readStudioWorkingCopy(context("account-c"), storage).kind, "empty");
});

test("malformed, future and oversized records remain untouched until scoped discard", () => {
  const storage = memoryStorage(), scope = context(), other = context("account-a", "campaign-b");
  const otherSaved = api.saveStudioWorkingCopy(other, creation("Keep the other campaign"), null, storage, 1);
  for (const invalid of ["not json", JSON.stringify({ version: 2 }), "x".repeat(131073)]) {
    storage.setItem(api.studioWorkingCopyStorageKey(scope), invalid);
    assert.equal(api.readStudioWorkingCopy(scope, storage).kind, "blocked");
    assert.equal(api.saveStudioWorkingCopy(scope, creation(), null, storage).kind, "blocked");
    assert.equal(storage.getItem(api.studioWorkingCopyStorageKey(scope)), invalid);
  }
  const raw = storage.getItem(api.studioWorkingCopyStorageKey(scope));
  assert.equal(api.discardStudioWorkingCopy(scope, raw, storage).kind, "discarded");
  assert.equal(api.readStudioWorkingCopy(scope, storage).kind, "empty");
  assert.equal(storage.getItem(api.studioWorkingCopyStorageKey(other)), otherSaved.revision);
  assert.equal(api.saveStudioWorkingCopy(scope, creation("x".repeat(8001)), null, storage).kind, "blocked");
  assert.equal(api.readStudioWorkingCopy(scope, storage).kind, "empty");
});

test("unavailable models retain recoverable direction and campaign asset validation cannot cross scopes", () => {
  const storage = memoryStorage(), scope = context();
  const saved = api.saveStudioWorkingCopy(scope, creation(), null, storage, 2);
  const unavailable = api.readStudioWorkingCopy({ ...scope, models: [] }, storage);
  assert.equal(unavailable.kind, "blocked");
  assert.equal(unavailable.recoverablePrompt, creation().prompt);
  assert.equal(api.saveStudioWorkingCopy({ ...scope, models: [] }, creation(), saved.revision, storage).kind, "blocked");
  assert.equal(storage.getItem(api.studioWorkingCopyStorageKey(scope)), saved.revision);
  const scoped = context("account-a", "campaign-b", [asset("product", "campaign-b"), asset("foreign-model", "campaign-a")]);
  const referenceCreation = creation("Campaign B", { presetMode: true, settings: { resolution: "2k", presetId: "look-a", productAssetId: "product", modelAssetId: "foreign-model" } });
  assert.equal(api.saveStudioWorkingCopy(scoped, referenceCreation, null, storage).kind, "saved");
  const restored = api.readStudioWorkingCopy(scoped, storage).copy.creation;
  assert.equal(restored.settings.productAssetId, "product");
  assert.equal(restored.settings.modelAssetId, undefined);
});

test("serialization excludes request authority and refuses stale writers or unavailable device storage", () => {
  const storage = memoryStorage(), scope = context();
  const value = creation("Safe local direction", { requestKey: "should-not-persist", providerRequestId: "should-not-persist", approved: true, settings: { resolution: "2k", credentials: "should-not-persist", request_id: "should-not-persist" } });
  const first = api.saveStudioWorkingCopy(scope, value, null, storage, 3);
  assert.equal(first.kind, "saved");
  assert.doesNotMatch(first.revision, /should-not-persist|requestKey|providerRequestId|approved|credentials|request_id/);
  const external = api.saveStudioWorkingCopy(scope, creation("Another window"), first.revision, storage, 4);
  assert.equal(external.kind, "saved");
  assert.equal(api.saveStudioWorkingCopy(scope, creation("Stale editor"), first.revision, storage).kind, "blocked");
  assert.equal(storage.getItem(api.studioWorkingCopyStorageKey(scope)), external.revision);
  assert.equal(api.discardStudioWorkingCopy(scope, first.revision, storage).kind, "blocked");
  const inaccessible = { getItem() { throw new Error("Unavailable"); } };
  assert.equal(api.readStudioWorkingCopy(scope, inaccessible).kind, "error");
  assert.equal(api.saveStudioWorkingCopy(scope, creation(), null, inaccessible).kind, "error");
});

test("editor navigation flushes the old scope, waits for reset, and restores after remount", () => {
  const storage = memoryStorage(), first = context(), second = context("account-a", "campaign-b");
  const editor = api.mountEditor(first, creation(""), storage);
  editor.edit("Campaign A pending direction");
  assert.equal(editor.state.status, "saving");
  editor.render(second);
  assert.equal(api.readStudioWorkingCopy(first, storage).copy.creation.prompt, "Campaign A pending direction");
  assert.equal(editor.creation.prompt, "");
  editor.save();
  assert.equal(api.readStudioWorkingCopy(second, storage).copy.creation.prompt, "");
  editor.edit("Campaign B pending direction");
  editor.unmount();
  assert.equal(api.readStudioWorkingCopy(second, storage).copy.creation.prompt, "Campaign B pending direction");
  const restored = api.mountEditor(first, creation(""), storage);
  assert.equal(restored.creation.prompt, "Campaign A pending direction");
  assert.equal(restored.state.status, "saved");
  restored.unmount();
});

test("blocked editor storage never overwrites on mount and explicit recovery preserves current edits", () => {
  const storage = memoryStorage(), scope = context();
  storage.setItem(api.studioWorkingCopyStorageKey(scope), "unreadable saved work");
  const editor = api.mountEditor(scope, creation(""), storage);
  editor.edit("Keep this recovery direction");
  assert.equal(editor.state.status, "blocked");
  assert.equal(editor.save(), false);
  assert.equal(storage.getItem(api.studioWorkingCopyStorageKey(scope)), "unreadable saved work");
  editor.discard();
  assert.equal(editor.state.status, "saved");
  assert.equal(api.readStudioWorkingCopy(scope, storage).copy.creation.prompt, "Keep this recovery direction");
  const setItem = storage.setItem;
  storage.setItem = () => { throw new Error("Quota exhausted"); };
  editor.edit("A temporarily unsavable direction");
  assert.equal(editor.save(), false);
  assert.equal(editor.state.status, "error");
  editor.edit("The most recent direction");
  storage.setItem = setItem;
  editor.retry();
  assert.equal(editor.state.status, "saved");
  assert.equal(api.readStudioWorkingCopy(scope, storage).copy.creation.prompt, "The most recent direction");
  editor.unmount();
});
