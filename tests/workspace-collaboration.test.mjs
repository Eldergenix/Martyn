import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-workspace-collaboration-"));
await build({ entryPoints: ["workspace-collaboration", "workspace-runtime"].map((name) => path.join(repoRoot, `frontend/src/production/codex-workspace/${name}.ts`)), outdir: temporary, bundle: true, format: "esm", platform: "node", target: "node22", outExtension: { ".js": ".mjs" } });
const { createWorkspacePageCollaborationController } = await import(pathToFileURL(path.join(temporary, "workspace-collaboration.mjs")).href);
const { createLocalWorkspaceRuntime } = await import(pathToFileURL(path.join(temporary, "workspace-runtime.mjs")).href);
test.after(() => rm(temporary, { recursive: true, force: true }));
const tick = () => new Promise((resolve) => setImmediate(resolve));
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const doc = (revisionId = "r1", markdown = "Original text") => ({ id: "google-doc", title: "Shared page", markdown, revisionId, documentUrl: "https://docs.google.com/document/d/google-doc/edit", role: "owner", canEdit: true, canShare: true });
const ref = (document = doc()) => ({ provider: "google-drive", accountId: "drive-account", documentId: document.id, documentUrl: document.documentUrl, revisionId: document.revisionId, role: document.role, syncedAt: 1, syncedTitle: document.title, syncedMarkdown: document.markdown });
async function fixture({ linked = true, capabilities = { collaborationCapabilitiesVersion: 1 } } = {}) {
  let saved = { id: "local-page", title: "Shared page", markdown: "Original text", createdAt: 1, updatedAt: 1, ...(linked ? { collaboration: ref() } : {}) };
  const writes = [];
  const runtime = createLocalWorkspaceRuntime({ workspaceContent: { async dispatch(action, args) {
    if (action === "list") return { pages: [saved], browsers: [], pageCapabilitiesVersion: 2, ...capabilities };
    writes.push({ action, args });
    if (action === "updatePage") { saved = { ...saved, ...args, updatedAt: saved.updatedAt + 1 }; return saved; }
    throw new Error(`Unexpected native action ${action}`);
  } } }, "test-account");
  await runtime.load();
  return { runtime, writes, page: () => runtime.getSnapshot().pages[0] };
}

test("shared saves serialize acknowledged revisions and preserve local edits made while remote writes are pending", async () => {
  const { runtime, page } = await fixture();
  const saves = [];
  const controller = createWorkspacePageCollaborationController({ runtime, pageId: page().id, transport: { request(action, args) {
    if (action === "read") return Promise.resolve({ document: doc() });
    assert.equal(action, "save");
    const pending = deferred(); saves.push({ args, ...pending }); return pending.promise;
  } } });
  try {
    await controller.open();
    const first = controller.updatePage({ markdown: "First edit" });
    const second = controller.updatePage({ markdown: "Second edit" });
    await tick();
    assert.equal(saves.length, 1);
    assert.equal(saves[0].args.revisionId, "r1");
    assert.equal(saves[0].args.markdown, "First edit");
    assert.equal(page().markdown, "Second edit");
    saves[0].resolve({ document: doc("r2", "First edit") });
    await first;
    await tick();
    assert.equal(saves.length, 2);
    assert.equal(saves[1].args.revisionId, "r2");
    assert.equal(saves[1].args.markdown, "Second edit");
    await runtime.updatePage(page().id, { markdown: "Newer local edit" });
    saves[1].resolve({ document: doc("r3", "Second edit") });
    await second;
    assert.equal(page().markdown, "Newer local edit");
    assert.equal(page().collaboration.revisionId, "r3");
    assert.equal(page().collaboration.syncedMarkdown, "Second edit");
    await assert.rejects(controller.updatePage({ title: "Rename remotely" }), /Rename shared pages in Google Docs/);
    assert.equal(page().title, "Shared page");

    const uncertain = controller.updatePage({ markdown: "Unsure whether saved" });
    const queued = controller.updatePage({ markdown: "Retain the later draft" });
    const uncertainFailure = assert.rejects(uncertain, /Connection lost/);
    const queuedFailure = assert.rejects(queued, /Connection lost/);
    await tick();
    saves[2].reject(new Error("Connection lost after sending"));
    await Promise.all([uncertainFailure, queuedFailure]);
    assert.equal(saves.length, 3, "An uncertain write must not automatically retry or release queued writes");
    assert.equal(page().markdown, "Retain the later draft");
    assert.equal(page().collaboration.revisionId, "r3");
    assert.equal(controller.getSnapshot().document.canEdit, false);
  } finally { controller.dispose(); runtime.dispose(); }
});

test("refresh and conflict acceptance preserve intervening local edits, and revoked access removes stale edit permission", async () => {
  const { runtime, page } = await fixture();
  let nextRead = null;
  const calls = [];
  const controller = createWorkspacePageCollaborationController({ runtime, pageId: page().id, transport: { request(action) {
    calls.push(action);
    assert.equal(action, "read");
    return nextRead?.promise ?? Promise.resolve({ document: doc() });
  } } });
  try {
    await controller.open();
    nextRead = deferred();
    const refresh = controller.refresh();
    await runtime.updatePage(page().id, { markdown: "Typed during refresh" });
    nextRead.resolve({ document: doc("remote-r2", "A collaborator edited this") });
    await refresh;
    assert.equal(page().markdown, "Typed during refresh");
    assert.equal(page().collaboration.revisionId, "r1");
    assert.equal(controller.getSnapshot().conflict.remote.revisionId, "remote-r2");
    await controller.updatePage({ markdown: "Keep my conflicting draft" });
    assert.equal(calls.length, 2, "A conflict cannot use the fetched revision for an automatic save");
    const accept = controller.acceptRemote();
    await runtime.updatePage(page().id, { markdown: "Typed after accepting" });
    await accept;
    assert.equal(page().markdown, "Typed after accepting");
    assert.ok(controller.getSnapshot().conflict);
    await controller.acceptRemote();
    assert.equal(page().markdown, "A collaborator edited this");
    assert.equal(page().collaboration.revisionId, "remote-r2");
    assert.equal(controller.getSnapshot().conflict, undefined);

    nextRead = deferred();
    const revoked = controller.refresh();
    nextRead.reject(new Error("Google Drive access was revoked"));
    await assert.rejects(revoked, /access was revoked/);
    assert.equal(controller.getSnapshot().document, null);
    await assert.rejects(controller.updatePage({ markdown: "Cannot apply without current permission" }), /check editing access/);
    assert.equal(page().markdown, "A collaborator edited this");
  } finally { controller.dispose(); runtime.dispose(); }
});

test("publishing and collaboration metadata require native support, and account changes fence returned remote effects", async () => {
  const legacy = await fixture({ linked: false, capabilities: {} });
  const unsupportedCalls = [];
  const unsupported = createWorkspacePageCollaborationController({ runtime: legacy.runtime, pageId: legacy.page().id, transport: { async request(action) { unsupportedCalls.push(action); return { accounts: [{ id: "drive-account", label: "Drive" }] }; } } });
  try {
    await unsupported.open();
    assert.deepEqual(unsupportedCalls, ["accounts"]);
    await assert.rejects(unsupported.publish("drive-account"), /Restart Praxa/);
    await assert.rejects(legacy.runtime.updatePage(legacy.page().id, { collaboration: ref() }), /Restart Praxa/);
    await assert.rejects(legacy.runtime.createPage({ title: "Cannot lose the reference", collaboration: null }), /Restart Praxa/);
    assert.deepEqual(unsupportedCalls, ["accounts"]);
    assert.equal(legacy.writes.length, 0);
    assert.equal(legacy.page().collaboration, undefined);
  } finally { unsupported.dispose(); legacy.runtime.dispose(); }

  const { runtime, page, writes } = await fixture({ linked: false });
  const remote = deferred();
  let current = true;
  const controller = createWorkspacePageCollaborationController({ runtime, pageId: page().id, assertCurrent: () => { if (!current) throw new Error("The workspace account changed."); }, transport: { request(action) { assert.equal(action, "publish"); return remote.promise; } } });
  try {
    const publishing = controller.publish("drive-account");
    await tick();
    await assert.rejects(controller.updatePage({ title: "Rename during publish" }), /finish creating/);
    current = false;
    remote.resolve({ document: doc() });
    await assert.rejects(publishing, /account changed/);
    assert.equal(page().collaboration, undefined);
    assert.equal(writes.length, 0);
    assert.equal(page().title, "Shared page");
  } finally { controller.dispose(); runtime.dispose(); }
});

test("visible shared pages poll only when clean and stop polling on disposal", async () => {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  let poll;
  let cleared = false;
  globalThis.window = { addEventListener() {}, removeEventListener() {}, setInterval(callback, delay) { assert.equal(delay, 12_000); poll = callback; return 42; }, clearInterval(id) { assert.equal(id, 42); cleared = true; } };
  globalThis.document = { visibilityState: "hidden", addEventListener() {}, removeEventListener() {} };
  const { runtime, page } = await fixture();
  let reads = 0;
  const controller = createWorkspacePageCollaborationController({ runtime, pageId: page().id, transport: { async request(action) { assert.equal(action, "read"); reads += 1; return { document: doc() }; } } });
  try {
    await controller.open();
    assert.equal(typeof poll, "function");
    poll();
    assert.equal(reads, 1);
    globalThis.document.visibilityState = "visible";
    poll();
    await tick();
    assert.equal(reads, 2);
    await runtime.updatePage(page().id, { markdown: "An unsynced local edit" });
    poll();
    assert.equal(reads, 2);
    controller.dispose();
    assert.equal(cleared, true);
    poll();
    assert.equal(reads, 2);
  } finally {
    controller.dispose(); runtime.dispose();
    if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow;
    if (previousDocument === undefined) delete globalThis.document; else globalThis.document = previousDocument;
  }
});
