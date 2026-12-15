import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { before, after, test } from "node:test";
import { build } from "esbuild";

let directory, createAgentCredentialsService;
before(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "praxa-agent-credentials-"));
  const outfile = path.join(directory, "service.mjs");
  await build({ entryPoints: ["source/electron-main/agent-credentials/agent-credentials-service.ts"], outfile, bundle: true, platform: "node", format: "esm", logLevel: "silent" });
  ({ createAgentCredentialsService } = await import(pathToFileURL(outfile).href));
});
after(async () => { await rm(directory, { recursive: true, force: true }); });
async function fixture() {
  const dataDir = await mkdtemp(path.join(directory, "case-")), passwordPath = path.join(dataDir, "passwords.csv"), historyPath = path.join(dataDir, "BrowserHistory.json");
  await writeFile(passwordPath, 'name,url,username,password,note\r\nExample,https://example.com/login,alice,"private,pw""value",unused\r\nUnsafe,http://unsafe.com,u,p,\r\n');
  await writeFile(historyPath, JSON.stringify({ BrowserHistory: [{ title: "Visited a project", url: "https://example.com/project?token=never-expose#fragment", time_usec: 1_800_000_000_000_000 }, { title: "No scheme", url: "javascript:bad" }] }));
  const key = randomBytes(32);
  const current = { account: "alice-account", encrypted: true, backend: "keychain", selectedPath: null, origin: "https://example.com", approved: true, filled: [], revoked: [], originCalls: 0 };
  const ports = { dataDir, getAccountScope: () => current.account,
    resolveAgentScope: async agentId => { if (!["agent-a", "agent-b", "child-a"].includes(agentId)) throw new Error("No agent access"); return { agentId, ...(agentId === "child-a" ? { ownerAgentId: "agent-a" } : {}) }; },
    safeStorage: { isEncryptionAvailable: () => current.encrypted, getSelectedStorageBackend: () => current.backend,
      encryptString: value => { const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key, iv); const bytes = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]); return Buffer.concat([iv, cipher.getAuthTag(), bytes]); },
      decryptString: bytes => { const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12)); cipher.setAuthTag(bytes.subarray(12, 28)); return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString("utf8"); } },
    pickImport: async kind => current.selectedPath ?? (kind === "passwords" ? passwordPath : historyPath),
    browser: { getOrigin: async () => { current.originCalls++; return current.origin; }, approveFill: async () => current.approved, fill: async (request, signal) => { signal.throwIfAborted(); await request.assertCurrent(); current.filled.push({ origin: request.expectedOrigin, username: request.username, password: request.password }); } },
    onAccessRevoked: (owner, account) => current.revoked.push({ owner, account }),
  };
  return { ports, current, service: createAgentCredentialsService(ports), passwordPath, historyPath };
}

test("imports are encrypted, explicit per-agent grants can be reused, and no password is returned", async () => {
  const { service, ports, current } = await fixture();
  const imported = await service.dispatch("importPasswords", { agentId: "agent-a", path: "/ignored/model/path" });
  assert.equal(imported.passwordCount, 1);
  assert.deepEqual(imported.grants, { history: false, passwords: true });
  assert.equal(JSON.stringify(imported).includes("private"), false);
  const files = await readdir(path.join(ports.dataDir, "agent-credentials"));
  assert.equal(files.filter(name => name.endsWith(".vault")).length, 1);
  const disk = await readFile(path.join(ports.dataDir, "agent-credentials", files.find(name => name.endsWith(".vault"))));
  assert.equal(disk.includes(Buffer.from('private,pw"value')), false);
  const accounts = await service.listAutofillAccounts("child-a", current.origin);
  assert.deepEqual(Object.keys(accounts[0]).sort(), ["id", "label", "origin", "username"]);
  await assert.rejects(service.listAutofillAccounts("agent-b", current.origin), /Enable passwords/);
  const before = await service.dispatch("status", { agentId: "agent-b" });
  assert.equal(before.passwordCount, 1);
  await service.dispatch("setGrant", { agentId: "agent-b", kind: "passwords", enabled: true });
  assert.equal((await service.listAutofillAccounts("agent-b", current.origin)).length, 1);
  current.account = "bob-account";
  assert.equal((await service.dispatch("status", { agentId: "agent-a" })).passwordCount, 0);
});

test("autofill uses a single pre-approval origin lease, needs approval, and never reports secret data", async () => {
  const { service, current } = await fixture();
  await service.dispatch("importPasswords", { agentId: "agent-a" });
  const [account] = await service.listAutofillAccounts("agent-a", current.origin);
  current.originCalls = 0;
  const result = await service.fillCredential("agent-a", { credentialId: account.id, origin: current.origin });
  assert.deepEqual(result, { status: "filled", origin: current.origin, submitted: false });
  assert.equal(current.originCalls, 1);
  assert.equal(current.filled[0].password, 'private,pw"value');
  current.approved = false;
  assert.equal((await service.fillCredential("agent-a", { credentialId: account.id, origin: current.origin })).status, "declined");
  assert.equal(current.filled.length, 1);
  await assert.rejects(service.fillCredential("agent-a", { credentialId: account.id, origin: "https://other.example" }), /origin changed/);
  assert.equal(current.filled.length, 1);
});

test("account switch and permission revocation during approval prevent injection; concurrent discovery cannot replace a lease", async () => {
  const item = await fixture();
  await item.service.dispatch("importPasswords", { agentId: "agent-a" });
  const [account] = await item.service.listAutofillAccounts("agent-a", item.current.origin);
  let entered, release;
  const start = new Promise(resolve => { entered = resolve; });
  const wait = new Promise(resolve => { release = resolve; });
  const service = createAgentCredentialsService({ ...item.ports, browser: { ...item.ports.browser, approveFill: async () => { entered(); await wait; return true; } } });
  const filling = service.fillCredential("agent-a", { credentialId: account.id, origin: item.current.origin });
  await start;
  await assert.rejects(service.listAutofillAccounts("agent-a", item.current.origin), /Finish the current/);
  await service.dispatch("setGrant", { agentId: "agent-a", kind: "passwords", enabled: false });
  release();
  await assert.rejects(filling, /revoked/);
  assert.equal(item.current.filled.length, 0);
  await service.dispatch("setGrant", { agentId: "agent-a", kind: "passwords", enabled: true });
  const changed = createAgentCredentialsService({ ...item.ports, browser: { ...item.ports.browser, approveFill: async () => { item.current.account = "bob-account"; return true; } } });
  await assert.rejects(changed.fillCredential("agent-a", { credentialId: account.id, origin: item.current.origin }), /account changed/);
  assert.equal(item.current.filled.length, 0);
});

test("history strips query secrets, inherits only owner grants, and removal revokes every agent", async () => {
  const { service } = await fixture();
  const imported = await service.dispatch("importHistory", { agentId: "agent-a" });
  assert.equal(imported.historyCount, 1);
  assert.deepEqual(await service.searchHistory("child-a", "project"), [{ title: "Visited a project", url: "https://example.com/project", visitedAtMs: 1_800_000_000_000 }]);
  await assert.rejects(service.searchHistory("agent-b", "project"), /Enable imported history/);
  await service.dispatch("setGrant", { agentId: "agent-b", kind: "history", enabled: true });
  const deleted = await service.dispatch("removeImport", { agentId: "agent-a", importId: imported.imports[0].id });
  assert.equal(deleted.historyCount, 0);
  await assert.rejects(service.searchHistory("agent-b", "project"), /Enable imported history/);
});

test("plaintext OS backends, symbolic links, and changes during native selection fail closed", async () => {
  const item = await fixture();
  item.current.backend = "basic_text";
  assert.equal((await item.service.dispatch("status", { agentId: "agent-a" })).encryptionAvailable, false);
  await assert.rejects(item.service.dispatch("importPasswords", { agentId: "agent-a" }), /encryption is unavailable/);
  item.current.backend = "keychain";
  const link = path.join(item.ports.dataDir, "linked.csv");
  await symlink(item.passwordPath, link); item.current.selectedPath = link;
  await assert.rejects(item.service.dispatch("importPasswords", { agentId: "agent-a" }), /regular password/);
  const changed = createAgentCredentialsService({ ...item.ports, pickImport: async () => { item.current.account = "bob-account"; return item.passwordPath; } });
  await assert.rejects(changed.dispatch("importPasswords", { agentId: "agent-a" }), /account changed/);
  assert.equal((await item.service.dispatch("status", { agentId: "agent-a" })).passwordCount, 0);
});
