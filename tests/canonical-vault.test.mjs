import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { build } from "esbuild";

let directory, createCanonicalVaultService, parseBrowserCookieJson;
before(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "praxa-canonical-vault-"));
  await build({ entryPoints: ["source/electron-main/agent-credentials/canonical-vault-service.ts", "source/electron-main/agent-credentials/browser-cookie-import.ts"],
    outdir: directory, bundle: true, platform: "node", format: "esm", outExtension: { ".js": ".mjs" }, logLevel: "silent" });
  ({ createCanonicalVaultService } = await import(pathToFileURL(path.join(directory, "canonical-vault-service.mjs")).href));
  ({ parseBrowserCookieJson } = await import(pathToFileURL(path.join(directory, "browser-cookie-import.mjs")).href));
});
after(async () => { await rm(directory, { recursive: true, force: true }); });

function metadata(input, id = "item-a") {
  return { id, itemClass: input.itemClass, storage: input.storage, label: input.label, websiteOrigin: input.websiteOrigin,
    selectedAccountId: input.selectedAccountId, accountLabel: input.accountLabel, state: "active", revision: 1,
    lastUsedAt: null, createdAt: "2026-10-06T00:00:00Z", updatedAt: "2026-10-06T00:00:00Z" };
}
async function fixture() {
  const dataDir = await mkdtemp(path.join(directory, "case-")), exportPath = path.join(dataDir, "passwords.csv");
  await writeFile(exportPath, 'name,url,username,password\nExample,https://example.com/login,alice,"fake-private,pw"\n');
  const current = { account: "owner-a", approved: true, creates: 0, enrolls: 0, removals: 0, selections: 0,
    items: [], requestedIds: [], capturedIntents: [], throwAfterCreate: false, hidden: false, capturedPassword: null };
  const client = {
    accounts: { enroll: async input => { current.enrolls++; return { account: { id: "account-a", toolkit: "website", status: "unknown", revision: 1, label: input.label, grantedScopes: [], scopeState: "unknown", verifiedAt: null } }; } },
    vault: {
      lockState: async () => ({ state: "unlocked", keyEpoch: 1, safeToSnapshot: false, recoveryRequired: false }),
      list: async () => ({ items: current.hidden ? [] : [...current.items] }),
      get: async id => { current.requestedIds.push(id); const item = current.hidden ? undefined : current.items.find(item => item.id === id); if (!item) throw { code: "vault_item_not_found", status: 404 }; return item; },
      create: async input => {
        current.creates++; current.capturedPassword = input.secret.password;
        const intentDir = path.join(dataDir, "canonical-vault-imports");
        const file = (await readdir(intentDir)).find(name => name.endsWith(".json"));
        current.capturedIntents.push(JSON.parse(await readFile(path.join(intentDir, file), "utf8")));
        const item = metadata(input, input.clientItemId); current.items.push(item);
        if (current.throwAfterCreate) throw new Error("provider exposed fake-private,pw"); return item;
      },
      remove: async (id, input) => { current.removals++; assert.equal(input.expectedRevision, current.items.find(item => item.id === id).revision); current.items = current.items.filter(item => item.id !== id); return { removed: true }; },
    },
  };
  const ports = { dataDir, getAccountScope: () => current.account,
    resolveContext: async agentId => { assert.equal(agentId, "chat-a"); const owner = current.account; return { ownerId: owner, productId: "praxa", conversationId: "conv-a", client,
      assertCurrent: async () => { if (current.account !== owner) throw new Error("Owner changed"); } }; },
    pickImport: async kind => { current.selections++; assert.equal(kind, "passwords"); return exportPath; },
    approveImport: async request => { assert.deepEqual(request.origins, ["https://example.com"]); return current.approved; },
    approveRemove: async () => current.approved,
  };
  return { ports, current, client, exportPath, service: createCanonicalVaultService(ports) };
}

test("native-selected CSV goes to canonical hosted custody without secrets in IPC metadata or local intents", async () => {
  const { service, ports, current } = await fixture();
  const state = await service.dispatch("importPasswords", { agentId: "chat-a", path: "/ignored/model/path" });
  assert.equal(current.enrolls, 1); assert.equal(current.creates, 1);
  assert.equal(current.capturedPassword, "fake-private,pw");
  assert.equal(state.items[0].storage, "hosted"); assert.equal(state.items[0].itemClass, "agent_account");
  assert.equal(state.pendingImports.length, 0); assert.equal(state.passwordImportAvailable, true);
  assert.equal(current.capturedIntents[0].pending.itemId, state.items[0].id, "exact UUID must exist on disk before POST");
  assert.equal(current.capturedIntents[0].pending.accountId, state.items[0].selectedAccountId);
  assert.equal(current.capturedIntents[0].pending.state, "custody_requested");
  assert.equal(JSON.stringify(state).includes("fake-private"), false);
  const intents = await readdir(path.join(ports.dataDir, "canonical-vault-imports"));
  assert.equal(intents.length, 1);
  assert.equal((await readFile(path.join(ports.dataDir, "canonical-vault-imports", intents[0]), "utf8")).includes("fake-private"), false);
  await assert.rejects(service.dispatch("importCookies", { agentId: "chat-a" }), /protected browser-session import/);
  assert.equal(current.selections, 1, "unsupported cookie transfer must not read a secret export");
});

test("uncertain custody survives restart; incomplete inventory never authorizes replay", async () => {
  const { service, ports, current } = await fixture(); current.throwAfterCreate = true; current.hidden = true;
  const uncertain = await service.dispatch("importPasswords", { agentId: "chat-a" });
  assert.equal(uncertain.pendingImports[0].state, "custody_requested");
  assert.equal(JSON.stringify(uncertain).includes("fake-private"), false);
  const intentDir = path.join(ports.dataDir, "canonical-vault-imports"), file = (await readdir(intentDir)).find(name => name.endsWith(".json"));
  const originalIntent = await readFile(path.join(intentDir, file), "utf8");
  const restarted = createCanonicalVaultService(ports);
  const stillUnknown = await restarted.dispatch("reconcileImports", { agentId: "chat-a" });
  assert.equal(stillUnknown.pendingImports.length, 1);
  assert.deepEqual(current.requestedIds, [current.items[0].id]);
  assert.equal(await readFile(path.join(intentDir, file), "utf8"), originalIntent, "404 cannot alter the original fence");
  await assert.rejects(restarted.dispatch("importPasswords", { agentId: "chat-a" }), /uncertain password request will not be replayed/);
  current.hidden = false;
  const confirmed = await restarted.dispatch("reconcileImports", { agentId: "chat-a" });
  assert.equal(confirmed.pendingImports.length, 0); assert.equal(current.creates, 1);
  assert.equal(current.selections, 1, "reconciliation must never request the password export again");
});

test("exact import identity refuses mismatched, changed, or conflicting item metadata", async () => {
  for (const changed of [
    { id: "unrelated-item" }, { selectedAccountId: "another-account" }, { websiteOrigin: "https://other.example" },
    { storage: "device" }, { itemClass: "personal_password" }, { state: "revoked" }, { revision: 2 },
  ]) {
    const item = await fixture(); item.current.throwAfterCreate = true;
    await item.service.dispatch("importPasswords", { agentId: "chat-a" });
    Object.assign(item.current.items[0], changed);
    const checked = await createCanonicalVaultService(item.ports).dispatch("reconcileImports", { agentId: "chat-a" });
    assert.equal(checked.pendingImports.length, 1, JSON.stringify(changed));
    assert.equal(checked.passwordImportAvailable, false); assert.equal(item.current.creates, 1);
  }
  const conflict = await fixture();
  conflict.client.vault.create = async input => {
    conflict.current.creates++; conflict.current.items.push(metadata(input, input.clientItemId));
    throw { code: "record_conflict", status: 409, message: "fake-private,pw" };
  };
  const rejected = await conflict.service.dispatch("importPasswords", { agentId: "chat-a" });
  assert.deepEqual(rejected.pendingImports[0].failure, { code: "record_conflict", status: 409 });
  const checked = await createCanonicalVaultService(conflict.ports).dispatch("reconcileImports", { agentId: "chat-a" });
  assert.equal(checked.pendingImports.length, 1); assert.match(checked.notices.join(" "), /conflict/);
  assert.equal(conflict.current.requestedIds.length, 0, "an older colliding ID cannot prove changed credentials stored");
  assert.equal(conflict.current.creates, 1); assert.equal(JSON.stringify([rejected, checked]).includes("fake-private"), false);
});

test("legacy no-ID imports remain unchanged and post-dispatch account changes preserve the prewritten ID", async () => {
  const legacy = await fixture(); legacy.current.throwAfterCreate = true; legacy.current.hidden = true;
  await legacy.service.dispatch("importPasswords", { agentId: "chat-a" });
  const dir = path.join(legacy.ports.dataDir, "canonical-vault-imports"), file = (await readdir(dir)).find(name => name.endsWith(".json"));
  const intent = JSON.parse(await readFile(path.join(dir, file), "utf8")); delete intent.pending.itemId;
  const bytes = JSON.stringify(intent); await writeFile(path.join(dir, file), bytes);
  const unknown = await createCanonicalVaultService(legacy.ports).dispatch("reconcileImports", { agentId: "chat-a" });
  assert.equal(unknown.pendingImports.length, 1); assert.equal(legacy.current.requestedIds.length, 0);
  assert.equal(await readFile(path.join(dir, file), "utf8"), bytes);
  assert.equal(legacy.current.creates, 1);

  const switched = await fixture(), originalCreate = switched.client.vault.create;
  switched.client.vault.create = async input => { const result = await originalCreate(input); switched.service.reset(); return result; };
  await assert.rejects(switched.service.dispatch("importPasswords", { agentId: "chat-a" }), /active account changed/);
  const restored = await createCanonicalVaultService(switched.ports).dispatch("reconcileImports", { agentId: "chat-a" });
  assert.equal(restored.pendingImports.length, 0);
  assert.deepEqual(switched.current.requestedIds, [switched.current.capturedIntents[0].pending.itemId]);
  assert.equal(switched.current.creates, 1);
});

test("bounded machine diagnostics preserve unknown custody without exposing provider data or enabling replay", async () => {
  for (const { cause, invalidResponse, expected } of [
    { cause: { code: "vault_kms_unavailable", status: 503, message: "fake-private,pw", details: { password: "fake-private,pw" }, ref: "fake-private,pw" }, expected: { code: "vault_kms_unavailable", status: 503 } },
    { cause: { code: "fake-private,pw", status: 502, message: "fake-private,pw" }, expected: { code: "unrecognized_api_error", status: 502 } },
    { cause: { code: "fake-private,pw", status: "fake-private,pw", message: "fake-private,pw" }, expected: { code: "unclassified_failure" } },
    { invalidResponse: { label: "fake-private,pw" }, expected: { code: "invalid_contract_response" } },
  ]) {
    const item = await fixture();
    item.client.vault.create = async () => { item.current.creates++; if (invalidResponse) return invalidResponse; throw cause; };
    const uncertain = await item.service.dispatch("importPasswords", { agentId: "chat-a" });
    assert.deepEqual(uncertain.pendingImports[0].failure, expected);
    assert.equal(uncertain.passwordImportAvailable, false);
    const [file] = await readdir(path.join(item.ports.dataDir, "canonical-vault-imports"));
    const intentPath = path.join(item.ports.dataDir, "canonical-vault-imports", file);
    const journal = JSON.parse(await readFile(intentPath, "utf8"));
    assert.deepEqual(journal.pending.failure, expected);
    assert.equal(JSON.stringify([uncertain, journal]).includes("fake-private"), false);
    const restarted = createCanonicalVaultService(item.ports);
    const checked = await restarted.dispatch("reconcileImports", { agentId: "chat-a" });
    assert.deepEqual(checked.pendingImports[0].failure, expected);
    assert.equal(JSON.parse(await readFile(intentPath, "utf8")).pending.enrollmentReference, journal.pending.enrollmentReference);
    await assert.rejects(restarted.dispatch("importPasswords", { agentId: "chat-a" }), /uncertain password request will not be replayed/);
    assert.equal(item.current.creates, 1); assert.equal(item.current.selections, 1);
    // Existing pending records have no response diagnostic. Read them without changing their authority or contents.
    delete journal.pending.failure;
    const legacy = JSON.stringify(journal); await writeFile(intentPath, legacy);
    const legacyState = await restarted.dispatch("status", { agentId: "chat-a" });
    assert.equal(legacyState.pendingImports[0].failure, undefined);
    assert.equal(legacyState.passwordImportAvailable, false);
    assert.equal(await readFile(intentPath, "utf8"), legacy);
  }
});

test("an account epoch change during native approval prevents enrollment and secret upload", async () => {
  const item = await fixture(); let service;
  service = createCanonicalVaultService({ ...item.ports, approveImport: async () => {
    item.current.account = "owner-b"; service.reset(); item.current.account = "owner-a"; return true;
  } });
  await assert.rejects(service.dispatch("importPasswords", { agentId: "chat-a" }), /active account changed/);
  assert.equal(item.current.enrolls, 0); assert.equal(item.current.creates, 0);
  const item2 = await fixture(); item2.current.approved = false;
  await item2.service.dispatch("importPasswords", { agentId: "chat-a" });
  assert.equal(item2.current.enrolls, 0); assert.equal(item2.current.creates, 0);
});

test("API user presence and revision checks remain authoritative after native approval", async () => {
  const item = await fixture();
  item.client.vault.create = async () => { item.current.creates++; throw { code: "recent_presence_required", message: "fake-private,pw" }; };
  const state = await item.service.dispatch("importPasswords", { agentId: "chat-a" });
  assert.equal(state.items.length, 0); assert.equal(state.pendingImports.length, 0);
  assert.match(state.notices.join(" "), /enrolled sign-in factor/); assert.equal(JSON.stringify(state).includes("fake-private"), false);
  const existing = metadata({ itemClass: "agent_account", storage: "hosted", label: "Example", websiteOrigin: "https://example.com", selectedAccountId: "account-a", accountLabel: "Alice" });
  item.current.items.push(existing);
  const remover = createCanonicalVaultService({ ...item.ports, approveRemove: async () => { existing.revision++; return true; } });
  await assert.rejects(remover.dispatch("removeItem", { agentId: "chat-a", itemId: existing.id, expectedRevision: 1 }), /changed during approval/);
  assert.equal(item.current.removals, 0);
});

test("cookie parsing narrows exact hosts and rejects cross-origin, partitioned or unsafe exports", () => {
  const cookie = { name: "session", value: "fakeCookieValue", domain: ".example.com", path: "/", secure: true, httpOnly: true, sameSite: "no_restriction", expirationDate: 1_900_000_000 };
  const parsed = parseBrowserCookieJson(JSON.stringify([cookie]), "https://example.com", 1_800_000_000);
  assert.equal(parsed.rows[0].url, "https://example.com/"); assert.equal(parsed.rows[0].domain, undefined); assert.equal(parsed.narrowedDomainCount, 1);
  for (const changed of [{ domain: ".other.example" }, { partitionKey: { topLevelSite: "https://example.com" } }, { path: "//evil.example/" }, { secure: false }, { value: "fakeCookieValue\nunsafe" }]) {
    assert.throws(() => parseBrowserCookieJson(JSON.stringify([{ ...cookie, ...changed }]), "https://example.com", 1_800_000_000), error => !error.message.includes("fakeCookieValue") && /unsupported or unsafe/.test(error.message));
  }
  assert.throws(() => parseBrowserCookieJson(JSON.stringify([cookie]), "https://example.com/path"), /exact HTTPS website/);
  assert.throws(() => parseBrowserCookieJson(JSON.stringify([{ ...cookie, name: "__Host-session" }]), "https://example.com", 1_800_000_000), /unsupported or unsafe/);
});

test("only native regular UTF-8 files are accepted for hosted import", async () => {
  const item = await fixture(), link = path.join(item.ports.dataDir, "link.csv");
  await symlink(item.exportPath, link);
  const linked = createCanonicalVaultService({ ...item.ports, pickImport: async () => link });
  await assert.rejects(linked.dispatch("importPasswords", { agentId: "chat-a" }), /regular password CSV/);
  await writeFile(item.exportPath, Buffer.from([0xff, 0xfe]));
  await assert.rejects(item.service.dispatch("importPasswords", { agentId: "chat-a" }), /UTF-8/);
  assert.equal(item.current.enrolls, 0); assert.equal(item.current.creates, 0);
});
