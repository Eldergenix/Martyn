import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-workspace-runtime-"));
const output = path.join(temporary, "workspace-runtime.mjs");
await build({ entryPoints: [path.join(repoRoot, "frontend/src/production/codex-workspace/workspace-runtime.ts")], outfile: output, bundle: true, format: "esm", platform: "node", target: "node22" });
const { createLocalWorkspaceRuntime } = await import(pathToFileURL(output).href);
test.after(() => rm(temporary, { recursive: true, force: true }));

const page = (id, values = {}) => ({ id, title: id, markdown: "Original content", createdAt: 1, updatedAt: 1, ...values });
async function fixture(pages, capabilities = { pageCapabilitiesVersion: 2 }) {
  const calls = [];
  const runtime = createLocalWorkspaceRuntime({ workspaceContent: { dispatch(action, args) {
    if (action === "list") return Promise.resolve({ pages, browsers: [], ...capabilities });
    return new Promise((resolve, reject) => calls.push({ action, args, resolve, reject }));
  } } }, "test-account");
  await runtime.load();
  return { runtime, calls };
}

test("page saves preserve newer partial edits and accept canonical revisions despite reordered acknowledgments", async () => {
  const original = page("page-a");
  const { runtime, calls } = await fixture([original]);
  try {
    assert.equal(runtime.getSnapshot().pageCapabilitiesVersion, 2);
    const titleSave = runtime.updatePage(original.id, { title: " Updated title " });
    const markdownSave = runtime.updatePage(original.id, { markdown: "Updated content" });
    assert.deepEqual(runtime.getSnapshot().savingPageIds, [original.id]);
    const firstSaved = { ...original, title: "Updated title", updatedAt: 2, revisions: [{ id: "r1", title: original.title, markdown: original.markdown, savedAt: 1 }] };
    const latestSaved = { ...firstSaved, markdown: "Updated content", updatedAt: 3, revisions: [{ id: "r2", title: firstSaved.title, markdown: original.markdown, savedAt: 2 }, ...firstSaved.revisions] };

    calls[1].resolve(latestSaved);
    assert.deepEqual(await markdownSave, latestSaved);
    assert.equal(runtime.getSnapshot().pages[0].title, " Updated title ");
    calls[0].resolve(firstSaved);
    await titleSave;
    assert.deepEqual(runtime.getSnapshot().pages[0], latestSaved);
    assert.deepEqual(runtime.getSnapshot().savingPageIds, []);

    const favoriteSave = runtime.updatePage(original.id, { favorite: true });
    const newerTitleSave = runtime.updatePage(original.id, { title: "Newest title" });
    calls[2].resolve({ ...latestSaved, favorite: true, updatedAt: 4 });
    await favoriteSave;
    assert.equal(runtime.getSnapshot().pages[0].title, "Newest title");
    assert.equal(runtime.getSnapshot().pages[0].favorite, true);
    calls[3].resolve({ ...latestSaved, title: "Newest title", favorite: true, updatedAt: 5 });
    await newerTitleSave;
    assert.equal(runtime.getSnapshot().pages[0].updatedAt, 5);
    assert.equal(runtime.getSnapshot().error, undefined);
  } finally { runtime.dispose(); }
});

test("legacy stores receive complete text drafts and reject explicit Spaces metadata before changing pages", async () => {
  const upgrade = /Restart Praxa with the updated local native app to use Spaces organization, comments, and history\./;
  for (const capabilities of [{}, { pageCapabilitiesVersion: 1 }]) {
    const original = page("legacy-page");
    const { runtime, calls } = await fixture([original], capabilities);
    try {
      assert.equal(runtime.getSnapshot().pageCapabilitiesVersion, capabilities.pageCapabilitiesVersion);
      const titleSave = runtime.updatePage(original.id, { title: "Retitled" });
      assert.deepEqual(calls[0].args, { id: original.id, title: "Retitled", markdown: original.markdown });
      calls[0].reject(new Error("Retry this save"));
      await assert.rejects(titleSave, /Retry this save/);
      const textSave = runtime.updatePage(original.id, { markdown: "Edited text" });
      assert.deepEqual(calls[1].args, { id: original.id, title: "Retitled", markdown: "Edited text" });
      calls[1].resolve({ ...original, title: "Retitled", markdown: "Edited text", updatedAt: 3 });
      await textSave;
      assert.equal(runtime.getSnapshot().error, undefined);

      const pagesBefore = runtime.getSnapshot().pages;
      const savingBefore = runtime.getSnapshot().savingPageIds;
      for (const metadata of [{ kind: "page" }, { parentId: null }, { favorite: false }, { trashedAt: null }, { icon: "" }, { url: "" }, { comments: [] }]) {
        await assert.rejects(runtime.updatePage(original.id, { title: "Do not apply", ...metadata }), upgrade);
        await assert.rejects(runtime.createPage("Do not create", "", metadata), upgrade);
        await assert.rejects(runtime.createPage({ title: "Do not create", ...metadata }), upgrade);
        assert.equal(calls.length, 2);
        assert.equal(runtime.getSnapshot().pages, pagesBefore);
        assert.equal(runtime.getSnapshot().savingPageIds, savingBefore);
      }
      const create = runtime.createPage({ title: "Plain page", markdown: "Plain text" });
      assert.deepEqual(calls[2].args, { title: "Plain page", markdown: "Plain text" });
      calls[2].resolve(page("plain-page", { title: "Plain page", markdown: "Plain text" }));
      await create;
    } finally { runtime.dispose(); }
  }

  const calls = [];
  const runtime = createLocalWorkspaceRuntime({ workspaceContent: { dispatch(action, args) {
    calls.push({ action, args });
    return Promise.resolve(page(args.id ?? "before-load", args));
  } } }, "test-account");
  try {
    await assert.rejects(runtime.createPage({ title: "Too early", kind: "page" }), upgrade);
    assert.equal(calls.length, 0);
    const created = await runtime.createPage("Before load", "Keep this text");
    await runtime.updatePage(created.id, { title: "Safe before load" });
    assert.deepEqual(calls[1], { action: "updatePage", args: { id: created.id, title: "Safe before load", markdown: "Keep this text" } });
  } finally { runtime.dispose(); }
});

test("failed text stays editable through later metadata saves and reports the error until retried", async () => {
  const original = page("page-a");
  const { runtime, calls } = await fixture([original]);
  try {
    const failedSave = runtime.updatePage(original.id, { markdown: "Keep my unsaved text" });
    calls[0].reject(new Error("Disk is full"));
    await assert.rejects(failedSave, /Disk is full/);
    assert.equal(runtime.getSnapshot().pages[0].markdown, "Keep my unsaved text");
    assert.equal(runtime.getSnapshot().error, "Disk is full");
    assert.deepEqual(runtime.getSnapshot().savingPageIds, []);

    const favoriteSave = runtime.updatePage(original.id, { favorite: true });
    calls[1].resolve({ ...original, favorite: true, updatedAt: 2 });
    await favoriteSave;
    assert.equal(runtime.getSnapshot().pages[0].markdown, "Keep my unsaved text");
    assert.equal(runtime.getSnapshot().pages[0].favorite, true);
    assert.equal(runtime.getSnapshot().error, "Disk is full");

    const retry = runtime.updatePage(original.id, { markdown: "Keep my unsaved text" });
    const saved = { ...original, favorite: true, markdown: "Keep my unsaved text", updatedAt: 3 };
    calls[2].resolve(saved);
    assert.deepEqual(await retry, saved);
    assert.deepEqual(runtime.getSnapshot().pages[0], saved);
    assert.equal(runtime.getSnapshot().error, undefined);
  } finally { runtime.dispose(); }
});

test("Spaces creation metadata and failures are exposed, with ancestor trash and permanent removal reflected in context", async () => {
  const parent = page("parent", { trashedAt: 10 });
  const child = page("child", { parentId: parent.id });
  const nested = page("nested", { parentId: child.id });
  const visible = page("visible");
  const { runtime, calls } = await fixture([parent, child, nested, visible, page("folder", { kind: "folder" }), page("site", { kind: "site" })]);
  const sourceIds = () => runtime.sources[0].getEntries().map((entry) => entry.insert.id);
  try {
    assert.deepEqual(sourceIds(), [visible.id]);
    const create = runtime.createPage("Project", "Project notes", { kind: "folder", icon: "folder", favorite: true });
    assert.deepEqual(calls[0].args, { title: "Project", markdown: "Project notes", kind: "folder", favorite: true, icon: "folder" });
    calls[0].reject(new Error("Unable to create page"));
    await assert.rejects(create, /Unable to create page/);
    assert.equal(runtime.getSnapshot().error, "Unable to create page");

    const created = page("new-page", { title: "New note", parentId: visible.id });
    const createRetry = runtime.createPage({ title: "New note", parentId: visible.id });
    calls[1].resolve(created);
    assert.deepEqual(await createRetry, created);
    assert.equal(runtime.getSnapshot().error, undefined);

    const failedRemoval = runtime.removePage(parent.id);
    calls[2].reject(new Error("Unable to remove page"));
    await assert.rejects(failedRemoval, /Unable to remove page/);
    assert.equal(runtime.getSnapshot().error, "Unable to remove page");
    assert.equal(runtime.getSnapshot().pages.some((value) => value.id === parent.id), true);

    const removal = runtime.removePage(parent.id);
    calls[3].resolve(true);
    assert.equal(await removal, true);
    assert.equal(runtime.getSnapshot().pages.find((value) => value.id === child.id).parentId, null);
    assert.equal(runtime.getSnapshot().pages.find((value) => value.id === nested.id).parentId, child.id);
    assert.deepEqual(sourceIds(), [created.id, child.id, nested.id, visible.id]);
    assert.equal(runtime.getSnapshot().error, undefined);

    const trash = runtime.updatePage(child.id, { trashedAt: 20 });
    assert.deepEqual(sourceIds(), [created.id, visible.id]);
    assert.equal(runtime.getSnapshot().pages.find((value) => value.id === nested.id).trashedAt, undefined);
    calls[4].resolve({ ...child, parentId: null, trashedAt: 20, updatedAt: 20 });
    await trash;
    const restore = runtime.updatePage(child.id, { trashedAt: null });
    calls[5].resolve({ ...child, parentId: null, trashedAt: null, updatedAt: 21 });
    await restore;
    assert.deepEqual(sourceIds(), [created.id, child.id, nested.id, visible.id]);

    await assert.rejects(runtime.updatePage("missing-page", { title: "Missing" }), /no longer available/);
    assert.equal(runtime.getSnapshot().pages.some((value) => value.id === "missing-page"), false);
    assert.match(runtime.getSnapshot().error, /no longer available/);
  } finally { runtime.dispose(); }
});
