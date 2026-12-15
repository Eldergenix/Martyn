import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, rm, stat, symlink, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { build } from "esbuild";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function loadModule(entryName) {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "grok-workspace-context-module-"));
  const output = path.join(temporary, "workspace-context.mjs");
  try {
    await build({
      entryPoints: [path.join(repoRoot, `source/electron-main/${entryName}.ts`)],
      outfile: output,
      bundle: true,
      format: "esm",
      platform: "node",
      target: "node22",
    });
    const module = await import(pathToFileURL(output).href);
    return { module, dispose: () => rm(temporary, { recursive: true, force: true }) };
  } catch (error) {
    await rm(temporary, { recursive: true, force: true });
    throw error;
  }
}

test("local Pages and browser context persist by issued ID with account isolation and stale-write fencing", async () => {
  const loaded = await loadModule("workspace/workspace-content");
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "grok-workspace-content-fixture-"));
  let currentAccount = "fixture-account-a";
  const options = { dataDir, getAccountKey: () => currentAccount };
  const pageReference = id => ({ providerId: "local-workspace", kind: "page", id });
  const browserReference = id => ({ providerId: "local-workspace", kind: "browser", id });
  try {
    let store = loaded.module.createWorkspaceContentStore(options);
    const page = await store.createPage({ title: "Proposal", markdown: "# Proposal\n\nOriginal account A content." });
    const browser = await store.saveBrowser({ id: "fixture-browser-1", title: "Reference", url: "https://example.invalid/reference", textContent: "Captured browser reference." });

    // A second instance reads the durable data without depending on renderer state.
    store = loaded.module.createWorkspaceContentStore(options);
    assert.deepEqual(await store.list(), { pages: [page], browsers: [browser], pageCapabilitiesVersion: 2, collaborationCapabilitiesVersion: 1 });
    assert.deepEqual(await store.resolveReference(pageReference(page.id)), { label: "Proposal", content: page.markdown, mimeType: "text/markdown" });
    assert.deepEqual(await store.resolveReference(browserReference(browser.id)), { label: "Reference", content: browser.textContent, url: browser.url, mimeType: "text/plain" });
    assert.equal(await store.resolveReference(pageReference("unknown-page")), null);
    assert.equal(await store.resolveReference({ ...pageReference(page.id), providerId: "forged-provider" }), null);
    const files = await readdir(path.join(dataDir, "workspace-content"));
    assert.equal(files.length, 1);
    assert.match(files[0], /^[a-f0-9]{64}\.json$/);
    assert.equal((await stat(path.join(dataDir, "workspace-content", files[0]))).mode & 0o777, 0o600);

    currentAccount = "fixture-account-b";
    store.reset();
    assert.deepEqual(await store.list(), { pages: [], browsers: [], pageCapabilitiesVersion: 2, collaborationCapabilitiesVersion: 1 });
    assert.equal(await store.resolveReference(pageReference(page.id)), null);
    assert.equal(await store.resolveReference(browserReference(browser.id)), null);
    const otherPage = await store.createPage({ title: "Account B", markdown: "Private account B content." });

    currentAccount = "fixture-account-a";
    store.reset();
    assert.deepEqual(await store.list(), { pages: [page], browsers: [browser], pageCapabilitiesVersion: 2, collaborationCapabilitiesVersion: 1 });
    assert.equal(await store.resolveReference(pageReference(otherPage.id)), null);

    // The request captures A synchronously, but cannot write after the trusted
    // session switches to B before its queued transaction begins.
    const staleWrite = store.updatePage({ id: page.id, markdown: "Stale request must not overwrite A." });
    currentAccount = "fixture-account-b";
    store.reset();
    await assert.rejects(staleWrite, /account changed/i);
    assert.deepEqual(await store.list(), { pages: [otherPage], browsers: [], pageCapabilitiesVersion: 2, collaborationCapabilitiesVersion: 1 });
    currentAccount = "fixture-account-a";
    store.reset();
    assert.deepEqual(await store.list(), { pages: [page], browsers: [browser], pageCapabilitiesVersion: 2, collaborationCapabilitiesVersion: 1 });
  } finally {
    await rm(dataDir, { recursive: true, force: true });
    await loaded.dispose();
  }
});

test("Spaces retain legacy pages, metadata and bounded history while fencing invalid moves and trash references", async () => {
  const loaded = await loadModule("workspace/workspace-content");
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "praxa-spaces-content-fixture-"));
  const account = "spaces-account";
  const directory = path.join(dataDir, "workspace-content");
  const filename = path.join(directory, `${createHash("sha256").update(account).digest("hex")}.json`);
  const reference = id => ({ providerId: "local-workspace", kind: "page", id });
  try {
    await mkdir(directory);
    await writeFile(filename, JSON.stringify({ version: 1, pages: [{ id: "legacy-page", title: "Existing notes", markdown: "Original notes", createdAt: 1, updatedAt: 2 }], browsers: [] }));
    const store = loaded.module.createWorkspaceContentStore({ dataDir, getAccountKey: () => account });
    const legacy = (await store.list()).pages[0];
    assert.equal(legacy.kind, "page");
    assert.equal(legacy.parentId, null);
    assert.equal(legacy.trashedAt, null);
    assert.equal(legacy.collaboration, null);
    assert.deepEqual(legacy.revisions, []);
    const folder = await store.createPage({ title: "Writing", kind: "folder", icon: "folder" });
    const child = await store.updatePage({ id: legacy.id, parentId: folder.id, favorite: true, comments: [{ id: "comment-1", text: "Keep the original introduction.", createdAt: 3 }] });
    assert.equal(child.favorite, true);
    assert.deepEqual(child.revisions, []);
    await assert.rejects(store.updatePage({ id: folder.id, parentId: child.id }), /inside itself/i);
    await assert.rejects(store.updatePage({ id: folder.id, kind: "site" }), /sites cannot contain/i);
    await assert.rejects(store.createPage({ parentId: "missing-parent" }), /parent page/i);
    await assert.rejects(store.updatePage({ id: child.id, favorite: "yes" }), /favorite setting/i);
    await assert.rejects(store.createPage({ kind: "unknown" }), /item kind/i);
    await assert.rejects(store.updatePage({ id: child.id, comments: [{ id: "repeat", text: "A", createdAt: 3 }, { id: "repeat", text: "B", createdAt: 4 }] }), /duplicate.*comments/i);
    await assert.rejects(store.updatePage({ id: child.id, revisions: [] }), /maintained automatically/i);
    await assert.rejects(store.createPage({ kind: "site", url: "javascript:alert(1)" }), /http or https/i);
    await assert.rejects(store.createPage({ kind: "site", url: "https://user:secret@example.invalid" }), /http or https/i);
    const sharedDocument = { provider: "google-drive", accountId: JSON.stringify(["praxa:googledrive:fixture-drive", "praxa:googledocs:fixture-docs"]), documentId: "fixture_document", documentUrl: "https://docs.google.com/document/d/fixture_document/edit", revisionId: "revision-one", role: "writer", syncedAt: 10, syncedTitle: child.title, syncedMarkdown: child.markdown };
    await store.updatePage({ id: child.id, collaboration: sharedDocument });
    await assert.rejects(store.updatePage({ id: child.id, collaboration: { ...sharedDocument, documentUrl: "https://example.invalid/document" } }), /shared document address/i);
    await assert.rejects(store.updatePage({ id: child.id, collaboration: { ...sharedDocument, accountId: "forged-connection" } }), /shared page connection/i);
    await assert.rejects(store.updatePage({ id: child.id, collaboration: { ...sharedDocument, provider: "other-provider" } }), /shared page provider/i);
    await assert.rejects(store.updatePage({ id: child.id, kind: "site" }), /only pages/i);
    const site = await store.createPage({ kind: "site", title: "Reference site", url: "https://example.invalid" });
    assert.equal(site.url, "https://example.invalid/");
    assert.equal(await store.resolveReference(reference(site.id)), null);
    assert.equal(await store.resolveReference(reference(folder.id)), null);
    let edited = await store.updatePage({ id: child.id, markdown: "Revised notes" });
    assert.equal(edited.revisions[0].markdown, "Original notes");
    assert.equal(edited.comments[0].text, child.comments[0].text);
    assert.deepEqual(edited.collaboration, sharedDocument);
    await store.updatePage({ id: folder.id, trashedAt: 100 });
    assert.equal(await store.resolveReference(reference(child.id)), null);
    await assert.rejects(store.createPage({ parentId: folder.id }), /restore the parent/i);
    await store.updatePage({ id: folder.id, trashedAt: null });
    assert.equal((await store.resolveReference(reference(child.id))).content, "Revised notes");
    for (let version = 0; version < 32; version += 1) edited = await store.updatePage({ id: child.id, markdown: `Version ${version}` });
    assert.equal(edited.revisions.length, 30);
    assert.equal(edited.revisions[0].markdown, "Version 30");
    // Large edits retain the newest history within the combined character bound.
    for (let version = 0; version < 3; version += 1) edited = await store.updatePage({ id: child.id, markdown: `${version}${"a".repeat(260_000)}` });
    assert.ok(edited.revisions.reduce((size, entry) => size + entry.title.length + entry.markdown.length, 0) <= 524_288);
    const reopened = loaded.module.createWorkspaceContentStore({ dataDir, getAccountKey: () => account });
    assert.deepEqual((await reopened.list()).pages.find(page => page.id === child.id), edited);
    await reopened.removePage({ id: folder.id });
    const preservedChild = (await reopened.list()).pages.find(page => page.id === child.id);
    assert.equal(preservedChild.parentId, null);
    assert.equal(preservedChild.markdown, edited.markdown);
    await reopened.updatePage({ id: child.id, trashedAt: 200 });
    assert.equal(await reopened.resolveReference(reference(child.id)), null);
    await reopened.updatePage({ id: child.id, trashedAt: null });
    assert.ok(await reopened.resolveReference(reference(child.id)));
  } finally {
    await rm(dataDir, { recursive: true, force: true });
    await loaded.dispose();
  }
});

test("selected-folder file references reject forged IDs, traversal, outside symlinks and obsolete root/account capabilities", async () => {
  const loaded = await loadModule("workspace-files/workspace-files");
  const fixture = await mkdtemp(path.join(os.tmpdir(), "grok-workspace-files-fixture-"));
  const firstFolder = path.join(fixture, "first");
  const secondFolder = path.join(fixture, "second");
  const outsideFile = path.join(fixture, "outside.md");
  const firstFile = path.join(firstFolder, "notes.md");
  const escapedLink = path.join(firstFolder, "outside-link.md");
  let currentAccount = "fixture-account-a";
  let chosenFolder = firstFolder;
  try {
    await mkdir(firstFolder);
    await mkdir(secondFolder);
    await writeFile(firstFile, "# Selected workspace\n\nAllowed file content.");
    await writeFile(path.join(secondFolder, "other.md"), "Second selected folder content.");
    await writeFile(outsideFile, "Outside-root content must never be returned.");
    await symlink(outsideFile, escapedLink);
    const service = loaded.module.createWorkspaceFilesService({ getAccountKey: () => currentAccount, pickDirectory: async () => chosenFolder });
    const root = await service.pickRoot();
    assert.ok(root);
    const directory = await service.listDirectory({ rootId: root.id });
    const file = directory.entries.find(entry => entry.name === "notes.md");
    assert.ok(file?.reference);
    assert.equal(directory.entries.some(entry => entry.name === "outside-link.md"), false);
    const reference = await service.resolveReference({ reference: file.reference });
    assert.equal(reference.kind, "text");
    assert.equal(reference.text, "# Selected workspace\n\nAllowed file content.");

    await assert.rejects(service.resolveReference({ reference: "workspace-file:forged" }), /does not belong/i);
    await assert.rejects(service.resolveReference({ reference: outsideFile }), /unavailable/i);
    await assert.rejects(service.readText({ rootId: root.id, path: `${root.path}/../outside.md` }), /outside.*workspace folder/i);
    await assert.rejects(service.readText({ rootId: root.id, path: path.join(root.path, "outside-link.md") }), /outside.*workspace folder/i);

    // A trusted issued ID still must be fenced when an asynchronous read loses
    // its owning account. B has neither A's root nor A's issued references.
    const staleRead = service.resolveReference({ reference: file.reference });
    currentAccount = "fixture-account-b";
    await assert.rejects(staleRead, /account.*changed/i);
    assert.equal(await service.getRoot(), null);
    await assert.rejects(service.resolveReference({ reference: file.reference }), /unavailable/i);
    const otherAccountRoot = await service.pickRoot();
    assert.ok(otherAccountRoot);
    await assert.rejects(service.resolveReference({ reference: file.reference }), /does not belong/i);

    currentAccount = "fixture-account-a";
    // Replacing an already referenced file with an escaping symlink cannot
    // reuse the earlier capability to read outside the selected folder.
    await unlink(firstFile);
    await symlink(outsideFile, firstFile);
    await assert.rejects(service.resolveReference({ reference: file.reference }), /outside.*workspace folder/i);

    chosenFolder = secondFolder;
    const replacementRoot = await service.pickRoot();
    assert.ok(replacementRoot);
    assert.notEqual(replacementRoot.id, root.id);
    await assert.rejects(service.listDirectory({ rootId: root.id }), /no longer selected/i);
    await assert.rejects(service.resolveReference({ reference: file.reference }), /does not belong/i);
    const replacementDirectory = await service.listDirectory({ rootId: replacementRoot.id });
    const replacementFile = replacementDirectory.entries.find(entry => entry.name === "other.md");
    assert.ok(replacementFile?.reference);
    assert.equal((await service.resolveReference({ reference: replacementFile.reference })).text, "Second selected folder content.");
  } finally {
    await rm(fixture, { recursive: true, force: true });
    await loaded.dispose();
  }
});
