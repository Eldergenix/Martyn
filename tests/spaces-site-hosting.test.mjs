import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const bundled = await build({ stdin: { contents: 'export { createPraxaSites } from "./source/electron-main/spaces/site-hosting.ts"; export { PraxaApiError } from "@praxa/agent-sdk";', resolveDir: fileURLToPath(new URL("..", import.meta.url)), loader: "ts" }, bundle: true, write: false, platform: "node", format: "esm", target: "es2022", logLevel: "silent" });
const { createPraxaSites, PraxaApiError } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);
const sha256 = "a".repeat(64), stamp = "2026-10-11T12:00:00.000Z";
const site = (extra = {}) => ({ id: "site-one", revision: 1, artifactId: "artifact-one", artifactSha256: sha256, title: "My Site", slug: "my-site", state: "draft", customDomainEligible: false, createdAt: stamp, updatedAt: stamp, ...extra });
const operation = (extra = {}) => ({ id: "operation-one", resource: { kind: "site", id: "site-one", revision: 1 }, capability: "sites", action: "publish", state: "outcome_unknown", revision: 0, actionFingerprint: "action-fingerprint", snapshotFingerprint: "snapshot-fingerprint", idempotencyKey: "attempt:publish", ...extra });
const approval = (extra = {}) => ({ id: "approval-one", productId: "product-one", operationId: "operation-one", revision: 0, state: "pending", actionFingerprint: "action-fingerprint", snapshotFingerprint: "snapshot-fingerprint", summary: "Publish My Site", expiresAt: "2099-01-01T00:00:00.000Z", snapshot: { capability: "sites", action: "publish", resource: { kind: "site", id: "site-one", revision: 1 }, arguments: { siteId: "site-one", artifactId: "artifact-one", sha256, title: "My Site", slug: "my-site" } }, ...extra });
const artifact = (extra = {}) => ({ id: "artifact-one", source: "canonical", purpose: "private_file", state: "available", name: "attempt.html", mediaType: "text/html", size: 12, sha256, createdAt: stamp, ...extra });
const unexpected = async () => { throw new Error("Unexpected mutation"); };
function fixture(overrides = {}, assertCurrent = () => {}) {
  const client = {
    sites: { get: async () => site(), list: async () => [], create: unexpected, prepareAction: unexpected, ...overrides.sites },
    artifacts: { get: async () => artifact(), list: async () => ({ items: [] }), upload: unexpected, ...overrides.artifacts },
    operations: { get: async () => operation(), byKey: async () => null, reconcile: unexpected, ...overrides.operations },
    approvals: { get: async () => approval(), decide: unexpected, ...overrides.approvals },
  };
  const service = createPraxaSites({ client, productId: "product-one", assertCurrent });
  return { ...service, call: async request => (await service.dispatch("spacesSiteHosting", request)).value };
}
const observe = { kind: "observe", siteId: "site-one", idempotencyKey: "attempt:publish" };
const decide = { kind: "decide", siteId: "site-one", operationId: "operation-one", approvalId: "approval-one", decision: "approve", expectedRevision: 0, actionFingerprint: "action-fingerprint", snapshotFingerprint: "snapshot-fingerprint" };
const act = { kind: "act", siteId: "site-one", action: "publish", expectedRevision: 1, idempotencyKey: "attempt:publish" };

test("unknown lookup never adopts another pending operation and wrong-site or wrong-key records cannot reconcile", async () => {
  let gets = 0, reconciles = 0;
  const missing = fixture({ sites: { get: async () => site({ operationId: "other-pending" }) }, operations: { get: async () => { gets++; return operation(); } } });
  assert.equal((await missing.call({ ...observe, reconcile: true })).operation, null);
  assert.equal(gets, 0);
  for (const wrong of [operation({ resource: { kind: "site", id: "other-site", revision: 1 } }), operation({ idempotencyKey: "other-key" })]) {
    const owner = fixture({ operations: { byKey: async () => wrong, reconcile: async () => { reconciles++; return wrong; } } });
    assert.equal((await owner.call({ ...observe, reconcile: true })).hostingError.code, "site_operation_mismatch");
  }
  assert.equal(reconciles, 0);
  const complete = fixture({ operations: { byKey: async () => operation({ state: "completed" }), reconcile: async () => { reconciles++; } } });
  assert.equal((await complete.call({ ...observe, reconcile: true })).operation.state, "completed");
  assert.equal(reconciles, 0);
});

test("approval decisions keep the exact current product, site, operation and fingerprints", async () => {
  let decisions = 0, decided = false;
  const waiting = () => operation({ approvalId: "approval-one", state: decided ? "outcome_unknown" : "waiting_for_approval", revision: decided ? 2 : 0 });
  for (const changed of [approval({ productId: "another-product" }), approval({ actionFingerprint: "different" })]) {
    const denied = fixture({ operations: { get: async () => waiting() }, approvals: { get: async () => changed, decide: async () => { decisions++; } } });
    assert.equal((await denied.call(decide)).hostingError.code, "site_approval_mismatch");
  }
  assert.equal(decisions, 0);
  const owner = fixture({ operations: { get: async () => waiting() }, approvals: { decide: async (id, input) => {
    assert.equal(id, "approval-one");
    assert.deepEqual(input, { decision: "approve", expectedRevision: 0, actionFingerprint: "action-fingerprint", snapshotFingerprint: "snapshot-fingerprint" });
    decisions++; decided = true; return approval({ state: "approved", revision: 1 });
  } } });
  const result = await owner.call(decide);
  assert.equal(result.operation.id, "operation-one");
  assert.equal(result.operation.state, "outcome_unknown");
  assert.equal(result.approval.state, "approved");
  assert.equal(decisions, 1);
});

test("uploads hash exact UTF-8 bytes and never report a mismatched or lost response as no effect", async () => {
  const html = "<p>🌐</p>", bytes = Buffer.from(html), expected = createHash("sha256").update(bytes).digest("hex");
  let uploads = 0;
  const request = { kind: "upload", html, filename: "attempt.html", idempotencyKey: "attempt:upload" };
  const owner = fixture({ artifacts: { upload: async input => {
    uploads++; assert.equal(input.purpose, "private_file"); assert.equal(input.mediaType, "text/html");
    assert.deepEqual(Buffer.from(input.data, "base64"), bytes);
    return artifact({ size: bytes.length, sha256: expected });
  } } });
  assert.deepEqual(await owner.call(request), { artifactId: "artifact-one", sha256: expected, size: bytes.length });
  assert.equal((await owner.call({ ...request, conversationId: "other-chat" })).hostingError.noEffect, true);
  assert.equal(uploads, 1);
  const mismatch = fixture({ artifacts: { upload: async () => artifact({ size: bytes.length, sha256: "b".repeat(64) }) } });
  assert.equal((await mismatch.call(request)).hostingError.noEffect, false);
  const lost = fixture({ artifacts: { upload: async () => { throw new Error("network disconnected"); } } });
  assert.equal((await lost.call(request)).hostingError.noEffect, false);
  const unconfigured = fixture({ sites: { create: async () => { throw new PraxaApiError(503, { error: { code: "sites_hosting_not_configured", message: "private diagnostic" } }); } } });
  const error = (await unconfigured.call({ kind: "register", artifactId: "artifact-one", title: "My Site", slug: "my-site", idempotencyKey: "attempt:register" })).hostingError;
  assert.equal(error.noEffect, true); assert.equal(error.code, "sites_hosting_not_configured"); assert(!error.message.includes("private diagnostic"));
});

test("lost uploads recover only one exact canonical private file within bounded pages", async () => {
  const query = { kind: "findUpload", filename: "attempt.html", sha256, size: 12 };
  let pages = 0;
  const owner = fixture({ artifacts: { list: async input => {
    pages++; assert.equal(input.limit, 50); assert.equal(input.search, "attempt.html");
    return input.cursor ? { items: [artifact()] } : { items: [artifact({ source: "legacy" }), artifact({ id: "other-chat", purpose: "conversation", conversationId: "chat" })], nextCursor: "next" };
  } } });
  assert.deepEqual(await owner.call(query), { artifactId: "artifact-one", sha256, size: 12 });
  assert.equal(pages, 2);
  const ambiguous = fixture({ artifacts: { list: async () => ({ items: [artifact(), artifact({ id: "another" })] }) } });
  assert.equal((await ambiguous.call(query)).hostingError.code, "site_upload_lookup_ambiguous");
  const cycle = fixture({ artifacts: { list: async () => ({ items: [], nextCursor: "repeat" }) } });
  assert.equal((await cycle.call(query)).hostingError.code, "site_upload_lookup_incomplete");
});

test("account changes and disposal fence pending reads before any later effect", async () => {
  let current = true, finish, writes = 0;
  const owner = fixture({ sites: { get: () => new Promise(resolve => { finish = resolve; }), prepareAction: async () => { writes++; return operation(); } } }, () => { if (!current) throw new Error("account changed"); });
  const pending = owner.call(act); current = false; finish(site());
  await assert.rejects(pending, /account changed/); assert.equal(writes, 0);
  let complete, capturedSignal;
  const disposed = fixture({ sites: { get: (_id, { signal }) => { capturedSignal = signal; return new Promise(resolve => { complete = resolve; }); } } });
  const closed = disposed.call({ kind: "get", siteId: "site-one" }); disposed.dispose(); complete(site());
  await assert.rejects(closed, /workspace changed/); assert.equal(capturedSignal.aborted, true);
  const domain = fixture({ sites: { get: async () => site({ domainAccount: { id: "cloudflare-one", revision: 1 } }), prepareAction: async () => { writes++; return operation(); } } });
  assert.equal((await domain.call(act)).hostingError.code, "site_domain_connection_required"); assert.equal(writes, 0);
});
