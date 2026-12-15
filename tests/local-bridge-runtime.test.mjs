import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sdkRoot = path.dirname(path.dirname(fileURLToPath(import.meta.resolve("@praxa/sdk"))));
const accountScope = createHash("sha256").update("local-bridge-runtime-test-account").digest("hex");
const otherScope = createHash("sha256").update("another-runtime-account").digest("hex");
const approvedOrigin = "https://accounts.example.com";
let bundleDirectory, modules;

before(async () => {
  bundleDirectory = await mkdtemp(path.join(os.tmpdir(), "praxa-local-runtime-bundle-"));
  const entry = path.join(bundleDirectory, "entry.ts"), output = path.join(bundleDirectory, "runtime.mjs");
  await writeFile(entry, [
    `export { startLocalBridgeRuntime, LOCAL_BRIDGE_CONTROL_PORT } from ${JSON.stringify(path.join(root, "source/electron-main/local-bridge/runtime.ts"))};`,
    `export { createLocalBridgeCredentialStore } from ${JSON.stringify(path.join(root, "source/electron-main/local-bridge/credential-store.ts"))};`,
    `export { localBridgeConfigPath, localBridgeOwnerPath, localBridgeSessionPath, localBridgeStatusPath } from ${JSON.stringify(path.join(root, "source/shared/local-bridge.ts"))};`,
  ].join("\n"));
  await build({ entryPoints: [entry], outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", logLevel: "silent", external: ["electron"],
    alias: { "@praxa/sdk": path.join(sdkRoot, "src/index.ts"), "@praxa/sdk/contracts": path.join(sdkRoot, "src/contracts/index.ts") } });
  modules = await import(pathToFileURL(output).href);
});
after(async () => { if (bundleDirectory) await rm(bundleDirectory, { recursive: true, force: true }); });

function encryptedSafeStorage() {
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
  };
}

async function fixture(overrides = {}) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "praxa-local-runtime-test-"));
  const dataDir = path.join(directory, "data"), selectedFolder = path.join(directory, "Documents");
  await mkdir(selectedFolder);
  const safeStorage = encryptedSafeStorage();
  const credentials = { deviceId: "device-runtime-test", userId: "user-runtime-test", deviceToken: "private-runtime-device-token",
    signingSecret: randomBytes(32).toString("base64url"),
    tunnel: { id: "tunnel-runtime-test", hostname: "runtime.bridge.example.com", token: "private-runtime-cloudflare-token", accessAudience: "runtime-audience", accessTeamDomain: "praxa-test.cloudflareaccess.com" } };
  const config = { schemaVersion: 1, enabled: true, revision: "runtime-test-revision-12345", accountScope,
    userDataDir: path.join(directory, "profile"), dataDir, apiUrl: "https://agent.example.com", productId: "praxa-test",
    device: { id: credentials.deviceId, userId: credentials.userId, label: "Runtime test computer", platform: "darwin", state: "offline", generation: 1,
      roots: [{ id: "documents", label: "Documents" }], capabilities: ["files.read", "browser.act"], browserOrigins: [approvedOrigin],
      backgroundEnabled: true, transport: "outbound", createdAt: "2026-10-09T00:00:00Z", updatedAt: "2026-10-09T00:00:00Z" },
    roots: [{ id: "documents", label: "Documents", path: selectedFolder }] };
  const owner = { accountScope, userId: credentials.userId, deviceId: credentials.deviceId, sessionNonce: "runtime-session-nonce" };
  const session = { signedIn: true, accountScope, userId: credentials.userId, nonce: owner.sessionNonce };
  const state = { current: true, helperStarts: [], helperStops: 0, browserCalls: [], browserDisposals: 0, getBrowserCurrent: undefined };
  const vault = modules.createLocalBridgeCredentialStore({ dataDir, safeStorage });
  await vault.write(accountScope, credentials);
  const saveConfig = () => writeFile(modules.localBridgeConfigPath(dataDir), JSON.stringify(config));
  await saveConfig();
  await writeFile(modules.localBridgeOwnerPath(dataDir), JSON.stringify(owner));
  await writeFile(modules.localBridgeSessionPath(dataDir), JSON.stringify(session));
  const options = { config, safeStorage, isCurrent: () => state.current,
    helperFactory: async helperOptions => {
      state.helperStarts.push(helperOptions);
      return { url: "http://127.0.0.1:18473", port: 18473, stop: async () => { state.helperStops++; }, getStatus: () => ({ status: "online", inflight: 0 }) };
    },
    browserFactory: async (_config, getCurrent) => {
      state.getBrowserCurrent = getCurrent;
      return { execute: async () => ({ status: "needs_user" }), openForSignIn: async origin => { state.browserCalls.push(origin); return { status: "needs_user" }; },
        dispose: async () => { state.browserDisposals++; } };
    }, ...overrides };
  let runtime;
  return { directory, config, credentials, owner, session, state, options, saveConfig,
    start: async () => { runtime = await modules.startLocalBridgeRuntime(options); return runtime; },
    cleanup: async () => { await runtime?.stop(); await rm(directory, { recursive: true, force: true }); } };
}

async function until(check, message) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail(message);
}

// Runtime instances share a fixed loopback control port, so these tests remain sequential.
test("runtime refuses mismatched account ownership or sign-in session before starting a helper", async t => {
  for (const mismatch of ["owner-account", "session-account", "session-user", "session-nonce", "signed-out"]) {
    await t.test(mismatch, async () => {
      const f = await fixture();
      try {
        if (mismatch === "owner-account") f.owner.accountScope = otherScope;
        if (mismatch === "session-account") f.session.accountScope = otherScope;
        if (mismatch === "session-user") f.session.userId = "another-user";
        if (mismatch === "session-nonce") f.session.nonce = "another-sign-in";
        if (mismatch === "signed-out") f.session.signedIn = false;
        await writeFile(modules.localBridgeOwnerPath(f.config.dataDir), JSON.stringify(f.owner));
        await writeFile(modules.localBridgeSessionPath(f.config.dataDir), JSON.stringify(f.session));
        await assert.rejects(f.start(), /paired account is no longer signed in/);
        assert.equal(f.state.helperStarts.length, 0);
        assert.equal(f.state.getBrowserCurrent, undefined);
      } finally { await f.cleanup(); }
    });
  }
});

test("runtime configuration fences a removed config, removed session, or retired foreground account", async t => {
  for (const change of ["config-removed", "session-removed", "account-retired"]) {
    await t.test(change, async () => {
      const f = await fixture();
      try {
        const runtime = await f.start(), helperOptions = f.state.helperStarts[0];
        assert.deepEqual(await helperOptions.getConfiguration(), { device: f.config.device, roots: f.config.roots });
        if (change === "config-removed") await rm(modules.localBridgeConfigPath(f.config.dataDir));
        if (change === "session-removed") await rm(modules.localBridgeSessionPath(f.config.dataDir));
        if (change === "account-retired") f.state.current = false;
        assert.equal(await helperOptions.getConfiguration(), null);
        assert.equal(f.state.getBrowserCurrent(), undefined);
        await assert.rejects(runtime.openForSignIn(approvedOrigin), /Enable local browser access/);
        assert.deepEqual(f.state.browserCalls, []);
      } finally { await f.cleanup(); }
      assert.equal(f.state.helperStops, 1);
      assert.equal(f.state.browserDisposals, 1);
      assert.equal(f.state.helperStarts[0].signal.aborted, true);
    });
  }
});

test("Cloudflare runtime passes a private token file, observes readiness, and removes it on stop", async () => {
  const spawns = [], child = new EventEmitter();
  child.stderr = new EventEmitter(); child.exitCode = null;
  const kills = [];
  child.kill = signal => {
    kills.push(signal ?? "SIGTERM");
    setImmediate(() => { child.exitCode = 0; child.emit("exit", 0, signal ?? "SIGTERM"); });
    return true;
  };
  const f = await fixture({ spawn: (executable, args, options) => { spawns.push({ executable, args, options }); return child; } });
  f.config.device.transport = "cloudflare-tunnel";
  f.config.cloudflaredPath = "/usr/local/bin/cloudflared";
  await f.saveConfig();
  let tokenPath;
  try {
    const runtime = await f.start();
    assert.equal(spawns.length, 1);
    assert.equal(spawns[0].executable, f.config.cloudflaredPath);
    assert.deepEqual(spawns[0].args.slice(0, 4), ["tunnel", "--no-autoupdate", "run", "--token-file"]);
    assert.equal(spawns[0].args.length, 5);
    tokenPath = spawns[0].args[4];
    assert.equal(path.isAbsolute(tokenPath), true);
    assert.equal(spawns[0].args.includes(f.credentials.tunnel.token), false);
    assert.equal(await readFile(tokenPath, "utf8"), f.credentials.tunnel.token);
    if (process.platform !== "win32") assert.equal((await stat(tokenPath)).mode & 0o777, 0o600);
    await until(async () => JSON.parse(await readFile(modules.localBridgeStatusPath(f.config.dataDir), "utf8").catch(() => "{}")).state === "connecting", "Runtime should report the tunnel as connecting before readiness");
    child.stderr.emit("data", Buffer.from("Registered tunnel connection connIndex=0\n"));
    await until(async () => JSON.parse(await readFile(modules.localBridgeStatusPath(f.config.dataDir), "utf8")).state === "online", "Connector readiness should make the runtime online");
    assert.deepEqual(runtime.getStatus(), { status: "online", inflight: 0 });
    await runtime.stop();
    assert.deepEqual(kills, ["SIGTERM"]);
    await assert.rejects(readFile(tokenPath), { code: "ENOENT" });
    const status = await readFile(modules.localBridgeStatusPath(f.config.dataDir), "utf8");
    assert.equal(JSON.parse(status).state, "offline");
    assert.equal(status.includes(f.credentials.tunnel.token), false);
    assert.equal(f.state.helperStops, 1);
  } finally { await f.cleanup(); }
});

test("loopback sign-in requires the device bearer token and an approved origin", async () => {
  const f = await fixture();
  try {
    await f.start();
    const endpoint = `http://127.0.0.1:${modules.LOCAL_BRIDGE_CONTROL_PORT}/sign-in`;
    const request = async (origin, headers = {}) => {
      const response = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ origin }) });
      await response.text(); return response.status;
    };
    assert.equal(await request(approvedOrigin), 403);
    assert.equal(await request(approvedOrigin, { authorization: "Bearer another-device" }), 403);
    const authorization = `Bearer ${f.credentials.deviceToken}`;
    assert.equal(await request(approvedOrigin, { authorization, origin: approvedOrigin }), 403);
    assert.equal(await request("https://unapproved.example.com", { authorization }), 409);
    assert.deepEqual(f.state.browserCalls, []);
    assert.equal(await request(approvedOrigin, { authorization }), 200);
    assert.deepEqual(f.state.browserCalls, [approvedOrigin]);
    await rm(modules.localBridgeSessionPath(f.config.dataDir));
    assert.equal(await request(approvedOrigin, { authorization }), 409);
    assert.deepEqual(f.state.browserCalls, [approvedOrigin]);
  } finally { await f.cleanup(); }
});
