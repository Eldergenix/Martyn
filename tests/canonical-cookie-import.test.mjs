import assert from "node:assert/strict";
import { createDecipheriv, createECDH, createHash, hkdfSync, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { build } from "esbuild";

let directory, createCanonicalCookieImportDriver, sealCanonicalBrowserCookies;
before(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "praxa-cookie-driver-"));
  const outfile = path.join(directory, "driver.mjs");
  await build({ entryPoints: ["source/electron-main/agent-credentials/canonical-cookie-import-driver.ts"], outfile, bundle: true, platform: "node", format: "esm", logLevel: "silent" });
  ({ createCanonicalCookieImportDriver, sealCanonicalBrowserCookies } = await import(pathToFileURL(outfile).href));
});
after(async () => { await rm(directory, { recursive: true, force: true }); });

const payload = () => ({ version: 1, cookies: [{ name: "session", value: "fakeCookieValue", path: "/", secure: true, httpOnly: true, sameSite: "Lax" }] });
function sortedUpload(upload) { return JSON.stringify({ challengeId: upload.challengeId, clientPublicKey: upload.clientPublicKey, sealedCombined: upload.sealedCombined }); }
function makeDescriptor(binding, operationId) {
  const hostKey = createECDH("prime256v1"), publicKey = hostKey.generateKeys().toString("base64url");
  const descriptor = { operation: "cookie_import", challengeId: randomUUID(), nonce: randomBytes(12).toString("base64url"),
    expiresAt: new Date(Date.now() + 45000).toISOString(), leaseId: binding.request.leaseId,
    reference: { accountId: binding.request.accountId, accountRevision: binding.request.accountRevision, origin: binding.request.origin, keyEpoch: binding.keyEpoch },
    target: { sessionId: binding.request.sessionId, profileRevision: binding.request.profileRevision },
    version: 1, userId: "owner-a", productId: "praxa", computerId: binding.resource.id, generation: binding.resource.generation,
    operationId, publicKey, salt: randomBytes(32).toString("base64url"), uploadPath: "/v1/computer/cookies/upload" };
  // Noncompact AAD catches a client that incorrectly reserializes instead of authenticating exact bytes.
  return { hostKey, descriptor: { ...descriptor, aadBase64url: Buffer.from(JSON.stringify(descriptor, null, 2)).toString("base64url") } };
}
function openEnvelope(hostKey, descriptor, upload) {
  const combined = Buffer.from(upload.sealedCombined, "base64url"), nonce = Buffer.from(descriptor.nonce, "base64url");
  assert.deepEqual(combined.subarray(0, 12), nonce);
  const shared = hostKey.computeSecret(Buffer.from(upload.clientPublicKey, "base64url"));
  const key = Buffer.from(hkdfSync("sha256", shared, Buffer.from(descriptor.salt, "base64url"), Buffer.from("praxa-cookie-import:v1"), 32));
  const decipher = createDecipheriv("aes-256-gcm", key, nonce);
  decipher.setAAD(Buffer.from(descriptor.aadBase64url, "base64url")); decipher.setAuthTag(combined.subarray(-16));
  const plaintext = Buffer.concat([decipher.update(combined.subarray(12, -16)), decipher.final()]);
  try { return JSON.parse(plaintext.toString("utf8")); } finally { shared.fill(0); key.fill(0); plaintext.fill(0); }
}
async function fixture() {
  const dataDir = await mkdtemp(path.join(directory, "case-")), exportPath = path.join(dataDir, "cookies.json"), takeoverId = randomUUID();
  await writeFile(exportPath, JSON.stringify([{ ...payload().cookies[0], domain: "example.com", hostOnly: true }]));
  const binding = { resource: { kind: "computer", id: "computer-a", revision: 3, generation: "generation-a" },
    request: { leaseId: "lease-a", sessionId: "session-a", profileRevision: 2, accountId: "account-a", accountRevision: 4, origin: "https://example.com" },
    itemId: "item-a", itemRevision: 1, keyEpoch: 7, takeoverOperationId: takeoverId, leaseExpiresAt: new Date(Date.now() + 120000).toISOString() };
  const current = { owner: "owner-a", prepares: 0, uploads: 0, selections: 0, reconciles: 0, throwAfterUpload: false, wrongReceipt: false, approved: true, descriptorMutation: null, observationMutation: null, cookieOperation: null, decrypted: null };
  const takeover = { id: takeoverId, resource: binding.resource, conversationId: "conv-a", capability: "computer", action: "browserTakeover", state: "completed", revision: 1, actionFingerprint: "takeover-fp",
    confirmation: { source: "human-browser", reference: takeoverId, observedAt: "2026-10-06T00:00:00Z" },
    result: { value: { status: "completed", private: true, url: "https://example.com/login?token=fakeCookieValue", leaseId: "lease-a", sessionId: "session-a", profileRevision: 2, expiresAt: binding.leaseExpiresAt } } };
  const client = {
    baseUrl: "https://api.example.com/v1",
    computer: {
      get: async () => ({ id: binding.resource.id, generation: binding.resource.generation, revision: binding.resource.revision, state: "running", browserAvailable: true, desktopAvailable: true, updatedAt: "2026-10-06T00:00:00Z" }),
      prepareCookieImport: async (resource, request, context) => {
        current.prepares++; assert.deepEqual(resource, binding.resource); assert.deepEqual(request, binding.request);
        const id = randomUUID(), created = makeDescriptor(binding, id); current.hostKey = created.hostKey; current.descriptor = created.descriptor;
        if (current.descriptorMutation) current.descriptorMutation(created.descriptor);
        current.cookieOperation = { id, resource, capability: "computer", action: "browserCookieImport", state: "waiting_for_device", revision: 5,
          idempotencyKey: context.idempotencyKey, actionFingerprint: "cookie-fp", selectedAccountId: request.accountId, accountRevision: request.accountRevision,
          result: { phase: "cookie_import", challenge: created.descriptor } };
        return current.cookieOperation;
      },
      uploadCookies: async (operationId, upload, expectedRevision) => {
        current.uploads++; assert.equal(operationId, current.cookieOperation.id); assert.equal(expectedRevision, 5);
        assert.equal(JSON.stringify(upload).includes("fakeCookieValue"), false);
        current.decrypted = openEnvelope(current.hostKey, current.descriptor, upload);
        const receipt = { operation: "cookie_import", operationId, challengeId: upload.challengeId, accountId: "account-a", accountRevision: 4, origin: "https://example.com",
          sessionId: "session-a", profileRevision: 2, payloadHash: createHash("sha256").update(sortedUpload(upload)).digest("hex"), status: "imported", resultProfileRevision: 3,
          importedCount: current.decrypted.cookies.length, observedAt: new Date().toISOString() };
        if (current.wrongReceipt) receipt.sessionId = "foreign-session";
        current.cookieOperation = { ...current.cookieOperation, state: "completed", revision: 6, result: { receipt } };
        if (current.throwAfterUpload) throw new Error("provider leaked fakeCookieValue");
        return current.cookieOperation;
      },
    },
    operations: {
      list: async () => ({ items: [takeover] }),
      get: async id => { if (id === takeoverId) { if (current.observationMutation) current.observationMutation(takeover); return takeover; } return current.cookieOperation; },
      byKey: async key => current.cookieOperation?.idempotencyKey === key ? current.cookieOperation : null,
      reconcile: async () => { current.reconciles++; return current.cookieOperation; },
    },
    vault: {
      get: async () => ({ id: "item-a", itemClass: "agent_account", storage: "hosted", label: "Example", websiteOrigin: "https://example.com", selectedAccountId: "account-a", accountLabel: "Alice", state: "active", revision: 1, lastUsedAt: null, createdAt: "2026-10-06T00:00:00Z", updatedAt: "2026-10-06T00:00:00Z" }),
      lockState: async () => ({ state: "unlocked", keyEpoch: 7, safeToSnapshot: false, recoveryRequired: false }),
    },
    accounts: { get: async () => ({ id: "account-a", toolkit: "website", label: "Alice", revision: 4, status: "connected", grantedScopes: [], scopeState: "known", verifiedAt: null }) },
  };
  const context = { agentId: "chat-a", ownerId: "owner-a", productId: "praxa", conversationId: "conv-a", ownerKey: "owner-key", client, signal: new AbortController().signal,
    assertCurrent: async () => { if (current.owner !== "owner-a") throw new Error("Owner changed"); } };
  const options = { dataDir, pickImport: async () => { current.selections++; return exportPath; }, approveImport: async request => { assert.deepEqual(request.origins, ["https://example.com"]); return current.approved; } };
  return { options, context, binding, current, client, exportPath, driver: createCanonicalCookieImportDriver(options),
    selection: { takeoverOperationId: takeoverId, itemId: "item-a", expectedItemRevision: 1 } };
}

test("cookie driver uploads a host-decryptable envelope with original AAD and returns only confirmed metadata", async () => {
  const item = await fixture();
  const before = await item.driver.readState(item.context);
  assert.equal(before.cookieImportAvailable, true); assert.equal(JSON.stringify(before).includes("fakeCookieValue"), false);
  const notices = await item.driver.importCookies(item.context, item.selection);
  assert.match(notices.join(" "), /1 cookies were confirmed/); assert.equal(JSON.stringify(notices).includes("fakeCookieValue"), false);
  assert.deepEqual(item.current.decrypted, payload()); assert.equal(item.current.prepares, 1); assert.equal(item.current.uploads, 1);
  const files = await readdir(path.join(item.options.dataDir, "canonical-vault-imports")); assert.deepEqual(files, []);
});

test("descriptor ownership, Computer, challenge AAD, profile, lease and expiry mismatches prevent upload", async () => {
  const item = await fixture(), operationId = randomUUID(), created = makeDescriptor(item.binding, operationId);
  for (const change of [value => { value.userId = "foreign-owner"; }, value => { value.productId = "foreign-product"; }, value => { value.generation = "foreign-generation"; }, value => { value.computerId = "foreign-computer"; }, value => { value.target.profileRevision++; }, value => { value.target.sessionId = "foreign-session"; }, value => { value.reference.accountRevision++; }, value => { value.reference.origin = "https://foreign.example"; }, value => { value.reference.keyEpoch++; }, value => { value.challengeId = randomUUID(); }, value => { value.expiresAt = new Date(Date.now() - 1000).toISOString(); }, value => { value.expiresAt = new Date(Date.now() + 120000).toISOString(); }]) {
    const altered = structuredClone(created.descriptor); change(altered);
    assert.throws(() => sealCanonicalBrowserCookies(altered, { ownerId: "owner-a", productId: "praxa", binding: item.binding, operationId }, payload()));
  }
  item.current.descriptorMutation = descriptor => { descriptor.userId = "foreign-owner"; };
  const notices = await item.driver.importCookies(item.context, item.selection);
  assert.match(notices.join(" "), /could not be confirmed/); assert.equal(item.current.uploads, 0);
  assert.equal((await item.driver.readState(item.context)).pendingCookieImport.state, "outcome_unknown");
});

test("uncertain encrypted upload is fenced across restart and only original receipt can settle it", async () => {
  const item = await fixture(); item.current.throwAfterUpload = true;
  const notices = await item.driver.importCookies(item.context, item.selection);
  assert.equal(JSON.stringify(notices).includes("fakeCookieValue"), false);
  const journalPath = path.join(item.options.dataDir, "canonical-vault-imports", "owner-key.cookies.json"), journal = await readFile(journalPath, "utf8");
  assert.equal(journal.includes("fakeCookieValue"), false); assert.equal(journal.includes("sealedCombined"), false);
  assert.match(journal, /payloadHash/);
  const restarted = createCanonicalCookieImportDriver(item.options);
  await assert.rejects(restarted.importCookies(item.context, item.selection), /uncertain cookie operation will be replayed/);
  const settled = await restarted.reconcile(item.context);
  assert.match(settled.join(" "), /confirmed without resubmitting/); assert.equal(item.current.prepares, 1); assert.equal(item.current.uploads, 1); assert.equal(item.current.selections, 1);
  assert.equal((await restarted.readState(item.context)).pendingCookieImport, undefined);
  const mismatched = await fixture(); mismatched.current.wrongReceipt = true;
  await mismatched.driver.importCookies(mismatched.context, mismatched.selection);
  assert.match((await mismatched.driver.reconcile(mismatched.context)).join(" "), /unknown outcome/);
  assert.equal((await mismatched.driver.readState(mismatched.context)).pendingCookieImport.state, "outcome_unknown");
  assert.equal(mismatched.current.uploads, 1);
});

test("native consent, current owner, exact account revision and human takeover authority cannot be bypassed", async () => {
  const changed = await fixture();
  const driver = createCanonicalCookieImportDriver({ ...changed.options, approveImport: async () => { changed.current.owner = "owner-b"; return true; } });
  await assert.rejects(driver.importCookies(changed.context, changed.selection));
  assert.equal(changed.current.prepares, 0); assert.equal(changed.current.uploads, 0);
  const declined = await fixture(); declined.current.approved = false;
  assert.match((await declined.driver.importCookies(declined.context, declined.selection)).join(" "), /cancelled/);
  assert.equal(declined.current.prepares, 0);
  const stale = await fixture(); stale.current.observationMutation = operation => { operation.confirmation.source = "agent-browser"; };
  await assert.rejects(stale.driver.importCookies(stale.context, stale.selection), /human-controlled browser/);
  assert.equal(stale.current.selections, 0); assert.equal(stale.current.prepares, 0);
  const expired = await fixture(); expired.current.observationMutation = operation => { operation.result.value.expiresAt = new Date(Date.now() - 1000).toISOString(); };
  await assert.rejects(expired.driver.importCookies(expired.context, expired.selection), /unavailable or expired/);
  assert.equal(expired.current.selections, 0);
  const revision = await fixture(); revision.client.accounts.get = async () => ({ id: "account-a", toolkit: "website", label: "Alice", revision: 9, status: "connected", grantedScopes: [], scopeState: "known", verifiedAt: null });
  // Binding is read from the owner's API; changing it during native consent must be detected again.
  const changing = createCanonicalCookieImportDriver({ ...revision.options, approveImport: async () => { revision.client.accounts.get = async () => ({ id: "account-a", toolkit: "website", label: "Alice", revision: 10, status: "connected", grantedScopes: [], scopeState: "known", verifiedAt: null }); return true; } });
  await assert.rejects(changing.importCookies(revision.context, revision.selection), /could not be imported/);
  assert.equal(revision.current.prepares, 0); assert.equal(revision.current.uploads, 0);
});
