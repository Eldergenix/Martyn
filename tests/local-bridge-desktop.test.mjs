import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sdkRoot = path.dirname(path.dirname(fileURLToPath(import.meta.resolve("@praxa/sdk"))));
const accountScope = createHash("sha256").update("local-bridge-desktop-test-account").digest("hex");
const otherScope = createHash("sha256").update("another-local-bridge-account").digest("hex");
const signingSecret = randomBytes(32).toString("base64url");
const credentials = {
  deviceId: "device-desktop-test", userId: "user-desktop-test", deviceToken: "desktop-device-token-".repeat(4), signingSecret,
  tunnel: { id: "tunnel-desktop-test", hostname: "desktop-test.bridge.example.com", token: "private-cloudflared-token-".repeat(4), accessAudience: "desktop-test-audience", accessTeamDomain: "praxa-test.cloudflareaccess.com" },
};
let bundleDirectory, modules;

before(async () => {
  bundleDirectory = await mkdtemp(path.join(os.tmpdir(), "praxa-local-desktop-bundle-"));
  const entry = path.join(bundleDirectory, "entry.ts"), output = path.join(bundleDirectory, "desktop.mjs");
  await writeFile(entry, [
    `export { createLocalBridgeCredentialStore } from ${JSON.stringify(path.join(root, "source/electron-main/local-bridge/credential-store.ts"))};`,
    `export { createLocalBridgeService } from ${JSON.stringify(path.join(root, "source/electron-main/local-bridge/service.ts"))};`,
    `export { localBridgeOwnerPath, localBridgeSessionPath, localBridgeOwnerMatches, readLocalBridgeConfig } from ${JSON.stringify(path.join(root, "source/shared/local-bridge.ts"))};`,
  ].join("\n"));
  await build({ entryPoints: [entry], outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", logLevel: "silent", external: ["electron"],
    alias: { "@praxa/sdk": path.join(sdkRoot, "src/index.ts"), "@praxa/sdk/contracts": path.join(sdkRoot, "src/contracts/index.ts") } });
  modules = await import(pathToFileURL(output).href);
});
after(async () => { if (bundleDirectory) await rm(bundleDirectory, { recursive: true, force: true }); });

// Exercise the vault format with authenticated encryption; OS keychain behavior is injected separately.
function encryptedSafeStorage(overrides = {}) {
  const key = randomBytes(32);
  return {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "keychain",
    encryptString(value) {
      const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key, iv);
      const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
    },
    decryptString(value) {
      const decipher = createDecipheriv("aes-256-gcm", key, value.subarray(0, 12));
      decipher.setAuthTag(value.subarray(12, 28));
      return Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString("utf8");
    },
    ...overrides,
  };
}

async function temporaryDirectory(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "praxa-local-desktop-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

async function fixture(t, overrides = {}) {
  const directory = await temporaryDirectory(t), dataDir = path.join(directory, "data"), userDataDir = path.join(directory, "profile");
  const selectedFolder = path.join(directory, "Selected projects");
  await mkdir(selectedFolder);
  const safeStorage = encryptedSafeStorage();
  const session = { userId: credentials.userId, accountScope, epoch: 1, accessToken: "desktop-session-token", apiUrl: "https://agent.example.com", productId: "praxa-test" };
  const state = { pairs: [], updates: [], revokes: [], runtimeStarts: [], runtimeStops: [], osCalls: [], pickerCalls: 0, device: undefined, beforeUpdate: undefined };
  const client = {
    async pair(request, options) {
      state.pairs.push({ request: structuredClone(request), options: structuredClone(options) });
      const timestamp = new Date().toISOString();
      state.device = { id: credentials.deviceId, userId: session.userId, ...structuredClone(request), state: "offline", generation: 1, createdAt: timestamp, updatedAt: timestamp };
      return { device: structuredClone(state.device), deviceToken: credentials.deviceToken, signingSecret: credentials.signingSecret,
        ...(request.transport === "cloudflare-tunnel" ? { tunnel: structuredClone(credentials.tunnel) } : {}) };
    },
    async update(deviceId, patch, options) {
      state.updates.push({ deviceId, patch: structuredClone(patch), options: structuredClone(options) });
      await state.beforeUpdate?.();
      state.device = { ...state.device, ...structuredClone(patch), generation: state.device.generation + 1, updatedAt: new Date().toISOString() };
      return structuredClone(state.device);
    },
    async revoke(deviceId, options) {
      state.revokes.push({ deviceId, options: structuredClone(options) });
      state.device = { ...state.device, state: "revoked", generation: state.device.generation + 1 };
      return structuredClone(state.device);
    },
  };
  const options = { dataDir, userDataDir, executable: "/Applications/Praxa.app/Contents/MacOS/Praxa", platform: "linux", safeStorage,
    getSession: async () => session, clientFactory: () => client, findCloudflared: async () => "/usr/local/bin/cloudflared",
    pickFolders: async () => { state.pickerCalls++; return [selectedFolder]; },
    runtimeFactory: async runtimeOptions => {
      const index = state.runtimeStarts.push(runtimeOptions) - 1;
      return { stop: async () => { state.runtimeStops.push(index); }, getStatus: () => ({ status: "online" }), openForSignIn: async () => {} };
    },
    run: async (executable, args) => { state.osCalls.push({ executable, args: [...args] }); }, ...overrides };
  const services = [];
  const createService = (patch = {}) => {
    const service = modules.createLocalBridgeService({ ...options, ...patch });
    services.push(service); return service;
  };
  const service = createService();
  t.after(async () => {
    for (const current of services.reverse()) { await current.accountDeparted(); await current.dispose(); }
    for (const current of services) {
      await rm(path.join(os.homedir(), "Library/LaunchAgents", `${current.serviceName}.plist`), { force: true });
      await rm(path.join(os.homedir(), "Library/Logs/Praxa", `${current.serviceName}.log`), { force: true });
    }
  });
  return { directory, dataDir, selectedFolder, safeStorage, session, state, service, createService,
    vault: modules.createLocalBridgeCredentialStore({ dataDir, safeStorage }) };
}

test("credential vault round-trips encrypted account data with private atomic files", async t => {
  const dataDir = await temporaryDirectory(t), safeStorage = encryptedSafeStorage();
  const vault = modules.createLocalBridgeCredentialStore({ dataDir, safeStorage });
  assert.equal(await vault.read(accountScope), null);
  await vault.write(accountScope, credentials);
  assert.deepEqual(await vault.read(accountScope), credentials);
  const directory = path.join(dataDir, "local-bridge/credentials"), file = path.join(directory, `${accountScope}.vault`);
  const stored = await readFile(file);
  for (const secret of [credentials.deviceToken, credentials.signingSecret, credentials.tunnel.token]) assert.equal(stored.includes(Buffer.from(secret)), false);
  assert.deepEqual(await readdir(directory), [`${accountScope}.vault`], "Atomic-write temporary files are removed");
  if (process.platform !== "win32") {
    assert.equal((await stat(directory)).mode & 0o777, 0o700);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
  }
  await vault.remove(accountScope);
  assert.equal(await vault.read(accountScope), null);
});

test("credential vault fails closed for unavailable or plaintext OS storage and invalid credentials", async t => {
  const dataDir = await temporaryDirectory(t);
  for (const safeStorage of [encryptedSafeStorage({ isEncryptionAvailable: () => false }), encryptedSafeStorage({ getSelectedStorageBackend: () => "basic_text" })]) {
    const vault = modules.createLocalBridgeCredentialStore({ dataDir, safeStorage });
    await assert.rejects(vault.write(accountScope, credentials), /encryption is unavailable/);
    await assert.rejects(vault.read(accountScope), /encryption is unavailable/);
  }
  const vault = modules.createLocalBridgeCredentialStore({ dataDir, safeStorage: encryptedSafeStorage() });
  await assert.rejects(vault.write("../another-account", credentials), /account scope/);
  await assert.rejects(vault.write(accountScope, { ...credentials, deviceToken: "" }), /credentials are invalid/);
  await assert.rejects(vault.write(accountScope, { ...credentials, signingSecret: `${"A".repeat(42)}B` }), /signing credentials are invalid/);
  assert.equal(existsSync(path.join(dataDir, "local-bridge/credentials")), false);
});

test("credential vault rejects symlinks, another account's envelope and oversized files", async t => {
  const dataDir = await temporaryDirectory(t), safeStorage = encryptedSafeStorage();
  const vault = modules.createLocalBridgeCredentialStore({ dataDir, safeStorage });
  await vault.write(accountScope, credentials);
  const directory = path.join(dataDir, "local-bridge/credentials"), file = path.join(directory, `${accountScope}.vault`);
  const encrypted = await readFile(file);
  await writeFile(path.join(directory, `${otherScope}.vault`), encrypted);
  await assert.rejects(vault.read(otherScope), /different account/);
  await rm(file);
  const target = path.join(dataDir, "unrelated.bin"); await writeFile(target, encrypted);
  await symlink(target, file);
  await assert.rejects(vault.read(accountScope), /vault is invalid/);
  await assert.rejects(vault.write(accountScope, credentials), /vault is invalid/);
  await assert.rejects(vault.remove(accountScope), /vault is invalid/);
  assert.deepEqual(await readFile(target), encrypted, "A rejected symlink cannot alter its target");
  await rm(file); await writeFile(file, Buffer.alloc(128 * 1024 + 1));
  await assert.rejects(vault.read(accountScope), /size limit/);
});

test("missing cloudflared prevents tunnel provisioning and folder selection", async t => {
  const f = await fixture(t, { findCloudflared: async () => undefined });
  await assert.rejects(f.service.connect({ transport: "cloudflare-tunnel" }), /Install cloudflared/);
  assert.equal(f.state.pairs.length, 0);
  assert.equal(f.state.pickerCalls, 0);
  assert.equal(await f.vault.read(accountScope), null);
  assert.equal((await f.service.getStatus()).enabled, false);
});

test("native folder grants keep absolute paths and pairing secrets off remote and public records", async t => {
  const f = await fixture(t);
  await assert.rejects(f.service.connect({ transport: "outbound", roots: [{ path: f.selectedFolder }] }), /Invalid Local Bridge settings/);
  const status = await f.service.connect({ label: "Test computer", transport: "outbound", capabilities: ["files.read", "files.write"] });
  const canonical = await realpath(f.selectedFolder), configText = await readFile(f.service.configPath, "utf8"), config = JSON.parse(configText);
  assert.equal(f.state.pickerCalls, 1);
  assert.equal(config.roots[0].path, canonical);
  assert.deepEqual(f.state.pairs[0].request.roots, [{ id: config.roots[0].id, label: "Selected projects" }]);
  assert.deepEqual(status.folders, [{ id: config.roots[0].id, label: "Selected projects" }]);
  assert.equal(JSON.stringify(f.state.pairs).includes(canonical), false);
  assert.equal(JSON.stringify(status).includes(canonical), false);
  for (const secret of [credentials.deviceToken, credentials.signingSecret, credentials.tunnel.token, f.session.accessToken]) assert.equal(configText.includes(secret), false);
  assert.equal(await modules.localBridgeOwnerMatches(config), true);
  assert.equal((await f.vault.read(accountScope)).deviceToken, credentials.deviceToken);
});

test("reconnect and restart reuse the paired device and native folder grants", async t => {
  const f = await fixture(t);
  const first = await f.service.connect({ transport: "outbound" });
  const initialCredentials = await f.vault.read(accountScope);
  const resumed = await f.service.connect({ transport: "outbound" });
  assert.equal(resumed.deviceId, first.deviceId);
  assert.equal(f.state.pairs.length, 1);
  assert.equal(f.state.pickerCalls, 1);
  assert.deepEqual(await f.vault.read(accountScope), initialCredentials);
  await f.service.dispose();
  const restarted = f.createService();
  const restored = await restarted.initialize();
  assert.equal(restored.deviceId, first.deviceId);
  assert.equal(restored.enabled, true);
  assert.equal(f.state.pairs.length, 1);
  assert.equal(f.state.pickerCalls, 1);
  assert.equal(f.state.runtimeStarts.length, 3);
  assert.equal(await modules.localBridgeOwnerMatches(await modules.readLocalBridgeConfig(f.dataDir)), true);
});

test("permission updates fence old grants and sign-out immediately invalidates runtime ownership", async t => {
  const f = await fixture(t);
  await f.service.connect({ transport: "outbound", capabilities: ["files.read", "files.write"] });
  f.state.beforeUpdate = async () => {
    assert.equal((await modules.readLocalBridgeConfig(f.dataDir)).enabled, false, "Old grants stop before the remote update");
    assert.equal(f.state.runtimeStops.includes(0), true);
  };
  const updated = await f.service.updatePermissions({ capabilities: ["files.read"], browserOrigins: [] });
  assert.deepEqual(updated.capabilities, ["files.read"]);
  assert.equal(f.state.updates.length, 1);
  const activeRuntime = f.state.runtimeStarts.at(-1);
  assert.equal(activeRuntime.isCurrent(), true);
  const departure = f.service.accountDeparted();
  assert.equal(activeRuntime.isCurrent(), false, "Sign-out fences the runtime before queued cleanup");
  assert.equal(existsSync(modules.localBridgeOwnerPath(f.dataDir)), false);
  assert.equal(existsSync(modules.localBridgeSessionPath(f.dataDir)), false);
  await departure;
  assert.equal((await modules.readLocalBridgeConfig(f.dataDir)).enabled, false);
  assert.equal(await f.vault.read(accountScope), null);
  assert.equal(f.state.revokes.length, 0, "Local account departure does not borrow a departed cloud identity");
});

test("background launch arguments reference only the runtime and private config; disconnect revokes", async t => {
  const f = await fixture(t, { platform: "darwin" });
  await f.service.connect({ transport: "cloudflare-tunnel", backgroundEnabled: true });
  const bootstrap = f.state.osCalls.find(call => call.args[0] === "bootstrap");
  assert.ok(bootstrap);
  assert.equal(bootstrap.executable, "/bin/launchctl");
  const launch = await readFile(bootstrap.args[2], "utf8");
  assert.match(launch, /<key>ProgramArguments<\/key>/);
  assert.match(launch, /\/Applications\/Praxa\.app\/Contents\/MacOS\/Praxa/);
  assert.equal(launch.includes(`--praxa-local-bridge=${f.service.configPath}`), true);
  assert.match(launch, /<key>KeepAlive<\/key>/);
  for (const secret of [credentials.deviceToken, credentials.signingSecret, credentials.tunnel.token, f.session.accessToken]) {
    assert.equal(launch.includes(secret), false);
    assert.equal(JSON.stringify(f.state.osCalls).includes(secret), false);
    assert.equal((await readFile(f.service.configPath, "utf8")).includes(secret), false);
  }
  assert.equal(f.state.runtimeStarts.length, 0, "Background work belongs to the supervised helper");
  await f.service.disconnect();
  assert.equal(f.state.revokes.length, 1);
  assert.equal(f.state.revokes[0].deviceId, credentials.deviceId);
  assert.equal((await modules.readLocalBridgeConfig(f.dataDir)).enabled, false);
  assert.equal(await f.vault.read(accountScope), null);
  assert.equal(existsSync(bootstrap.args[2]), false);
});
