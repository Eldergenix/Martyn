import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { before, after, test } from "node:test";
import { build } from "esbuild";

let directory, createDocumentSearchService;
before(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "praxa-document-search-"));
  const outfile = path.join(directory, "service.mjs");
  await build({ entryPoints: ["source/electron-main/attachments/document-search-service.ts"], outfile, bundle: true, platform: "node", format: "esm", logLevel: "silent" });
  ({ createDocumentSearchService } = await import(pathToFileURL(outfile).href));
});
after(async () => { await rm(directory, { recursive: true, force: true }); });

async function fixture() {
  const dataDir = await mkdtemp(path.join(directory, "case-"));
  const sourcePath = path.join(dataDir, "notes.md");
  await writeFile(sourcePath, "# Searchable notes\nThe launch color is violet.\n");
  const current = { account: "alice", key: "private-key-a", paths: [sourcePath], indexed: false, now: 1_800_000_000_000, failDelete: false, reveal: [], revoked: [] };
  const requests = [];
  const defaultFetch = async (url, init) => {
    const request = { path: String(url).replace("https://api.openai.com/v1", ""), method: init.method ?? "GET", init };
    requests.push(request);
    assert.equal(new Headers(init.headers).get("authorization"), `Bearer ${current.key}`);
    if (request.method === "DELETE") return current.failDelete ? Response.json({ error: { message: "temporarily unavailable" } }, { status: 503 }) : Response.json({ deleted: true });
    if (request.path === "/vector_stores") return Response.json({ id: "vs_test" });
    if (request.path === "/vector_stores/vs_test") return Response.json({ id: "vs_test", status: "completed" });
    if (request.path === "/files") return Response.json({ id: "file-test" });
    if (request.path === "/vector_stores/vs_test/files") return Response.json({ id: "file-test", status: "in_progress" });
    if (request.path === "/vector_stores/vs_test/files/file-test") return Response.json({ id: "file-test", status: current.indexed ? "completed" : "in_progress" });
    throw new Error(`Unexpected request ${request.method} ${request.path}`);
  };
  const ports = {
    dataDir,
    getAccountScope: () => current.account,
    getCredential: async () => ({ apiKey: current.key, projectId: "project-a" }),
    assertRoomAccess: async agentId => { if (!["room-a", "room-b"].includes(agentId)) throw new Error("No room access"); },
    pickPaths: async () => current.paths,
    revealFile: file => current.reveal.push(file),
    onAccessRevoked: (room, accountScope) => current.revoked.push({ room, accountScope }),
    fetch: defaultFetch,
    now: () => current.now,
  };
  return { current, requests, ports, sourcePath, service: createDocumentSearchService(ports) };
}

test("selected documents use owned stores, await indexing, persist metadata, and resolve exact-room citations", async () => {
  const { service, current, requests, ports } = await fixture();
  const uploaded = await service.dispatch("pickAndIndex", { agentId: "room-a", path: "/untrusted/path", vectorStoreId: "vs_foreign" });
  assert.equal(uploaded.documents[0].status, "indexing");
  assert.equal(uploaded.documents[0].filename, "notes.md");
  assert.equal("fileId" in uploaded.documents[0], false);
  assert.equal("sourcePath" in uploaded.documents[0], false);
  assert.equal((await service.getConfig("room-a")).tool, undefined);
  const createStore = JSON.parse(requests[0].init.body);
  assert.deepEqual(createStore.expires_after, { anchor: "last_active_at", days: 30 });
  const file = requests.find(request => request.path === "/files").init.body;
  assert.equal(file.get("expires_after[seconds]"), "2592000");
  assert.equal(file.get("purpose"), "assistants");
  assert.match(await file.get("file").text(), /violet/);
  const attach = JSON.parse(requests.find(request => request.path === "/vector_stores/vs_test/files").init.body);
  assert.equal(attach.attributes.document_id, uploaded.documents[0].id);
  current.indexed = true;
  assert.equal((await service.dispatch("list", { agentId: "room-a" })).documents[0].status, "ready");
  const restored = createDocumentSearchService(ports);
  const config = await restored.getConfig("room-a");
  assert.deepEqual(config.tool.filters, { type: "in", key: "document_id", value: [uploaded.documents[0].id] });
  assert.deepEqual(config.citations, [{ documentId: uploaded.documents[0].id, fileId: "file-test", filename: "notes.md" }]);
  assert.equal((await restored.resolveCitation("room-a", "file-test")).id, uploaded.documents[0].id);
  assert.equal(await restored.resolveCitation("room-b", "file-test"), undefined);
  await assert.rejects(restored.dispatch("resolveCitation", { agentId: "room-a", fileId: "file-foreign" }), /no longer available/);
  const manifest = await readFile(path.join(ports.dataDir, "document-search", (await readdir(path.join(ports.dataDir, "document-search")))[0]), "utf8");
  assert.equal(manifest.includes(current.key), false);
});

test("account and credential changes cannot adopt documents, and selection changes fail closed", async () => {
  const { service, current, ports, requests } = await fixture();
  await service.dispatch("pickAndIndex", { agentId: "room-a" });
  current.indexed = true;
  await service.dispatch("list", { agentId: "room-a" });
  current.account = "bob";
  assert.equal((await service.getConfig("room-a")).tool, undefined);
  current.account = "alice"; current.key = "private-key-b";
  assert.equal((await service.getConfig("room-a")).tool, undefined);
  current.key = "private-key-a";
  assert.ok((await service.getConfig("room-a")).tool);
  const before = requests.length;
  const changed = createDocumentSearchService({ ...ports, pickPaths: async () => { current.account = "bob"; return current.paths; } });
  await assert.rejects(changed.dispatch("pickAndIndex", { agentId: "room-a" }), /account or OpenAI credential changed/);
  assert.equal(requests.length, before);
  current.account = "";
  await assert.rejects(service.getConfig("room-a"), /Sign in/);
});

test("revocation removes a file from the allowlist before remote deletion and retries failures", async () => {
  const { service, current, ports } = await fixture();
  const uploaded = await service.dispatch("pickAndIndex", { agentId: "room-a" });
  current.indexed = true;
  await service.dispatch("list", { agentId: "room-a" });
  current.failDelete = true;
  const removed = await service.dispatch("remove", { agentId: "room-a", documentId: uploaded.documents[0].id });
  assert.equal(removed.documents[0].status, "removal-pending");
  assert.match(removed.documents[0].error, /Excluded from search/);
  assert.equal((await service.getConfig("room-a")).tool, undefined);
  assert.equal(await service.resolveCitation("room-a", "file-test"), undefined);
  assert.deepEqual(current.revoked, [{ room: "room-a", accountScope: "alice" }]);
  const restored = createDocumentSearchService(ports);
  assert.equal((await restored.getConfig("room-a")).tool, undefined);
  current.failDelete = false;
  assert.deepEqual((await restored.dispatch("list", { agentId: "room-a" })).documents, []);
});

test("removal while upload is pending never makes its eventual file searchable", async () => {
  const item = await fixture();
  let uploaded, release;
  const started = new Promise(resolve => { uploaded = resolve; });
  const blocked = new Promise(resolve => { release = resolve; });
  const service = createDocumentSearchService({ ...item.ports, fetch: async (url, init) => {
    if (String(url).endsWith("/files") && init.body instanceof FormData) { uploaded(); await blocked; }
    return item.ports.fetch(url, init);
  } });
  const adding = service.dispatch("pickAndIndex", { agentId: "room-a" });
  await started;
  const pending = await service.dispatch("list", { agentId: "room-a" });
  await service.dispatch("remove", { agentId: "room-a", documentId: pending.documents[0].id });
  release();
  await adding;
  assert.equal((await service.getConfig("room-a")).tool, undefined);
  assert.ok(item.requests.some(request => request.path === "/files/file-test" && request.method === "DELETE"));
  assert.equal(item.requests.some(request => request.path === "/vector_stores/vs_test/files" && request.method === "POST"), false);
});

test("expiry suppresses access and original-file reveal rejects changed files and symlinks", async () => {
  const { service, current, sourcePath } = await fixture();
  const uploaded = await service.dispatch("pickAndIndex", { agentId: "room-a" });
  const documentId = uploaded.documents[0].id;
  current.indexed = true;
  await service.dispatch("list", { agentId: "room-a" });
  await service.dispatch("reveal", { agentId: "room-a", documentId });
  assert.deepEqual(current.reveal, [sourcePath]);
  await writeFile(sourcePath, "Changed contents");
  await assert.rejects(service.dispatch("reveal", { agentId: "room-a", documentId }), /changed after indexing/);
  await unlink(sourcePath);
  await symlink("/etc/hosts", sourcePath);
  await assert.rejects(service.dispatch("reveal", { agentId: "room-a", documentId }), /changed after indexing/);
  current.now += 31 * 86_400_000;
  assert.equal((await service.getConfig("room-a")).tool, undefined);
  assert.equal(await service.resolveCitation("room-a", "file-test"), undefined);
  assert.equal((await service.dispatch("list", { agentId: "room-a" })).documents[0].status, "expired");
});
