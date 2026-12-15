import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

// Runs the changed background entry inside the installed Electron runtime.
// The account and gateway are isolated fixtures; OS encryption, launchd, the
// helper process, loopback HTTP, durable journal and filesystem are real.
// Explicit manual run: PRAXA_LOCAL_BRIDGE_NATIVE_TEST=1 node --test tests/local-bridge-native.test.mjs
const root = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(import.meta.url);
const sdkRoot = path.dirname(path.dirname(fileURLToPath(import.meta.resolve("@praxa/sdk"))));
const electron = path.join(root, "node_modules/electron/dist/Electron.app/Contents/MacOS/Electron");
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

async function command(executable, args, timeout = 15_000) {
  return new Promise((resolve, reject) => execFile(executable, args, { timeout, maxBuffer: 128 * 1024 }, (error, stdout, stderr) => {
    if (error) reject(Object.assign(new Error(`${path.basename(executable)} failed: ${stderr.trim() || error.message}`), { code: error.code }));
    else resolve(stdout);
  }));
}
async function eventually(check, message, timeout = 20_000) {
  const until = Date.now() + timeout;
  let last;
  do {
    try { if (await check()) return; } catch (error) { last = error; }
    await delay(100);
  } while (Date.now() < until);
  assert.fail(`${message}${last ? ` (${last.message})` : ""}`);
}
async function portFree(port) {
  const server = createServer();
  try {
    await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); });
    return true;
  } catch { return false; }
  finally { if (server.listening) await new Promise(resolve => server.close(resolve)); }
}
function runElectron(main, mode, fixturePath) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  return new Promise((resolve, reject) => {
    let output = "";
    const child = spawn(electron, [main, mode, fixturePath], { env, stdio: ["ignore", "pipe", "pipe"] });
    const timeout = setTimeout(() => { child.kill("SIGKILL"); reject(new Error(`Native Electron ${mode} timed out.`)); }, 25_000);
    child.stdout.on("data", chunk => { output += chunk; });
    child.stderr.on("data", chunk => { output += chunk; });
    child.once("error", error => { clearTimeout(timeout); reject(error); });
    child.once("exit", code => { clearTimeout(timeout); code === 0 ? resolve(output) : reject(new Error(`Native Electron ${mode} exited ${code}: ${output.slice(-4000)}`)); });
  });
}

test("native Electron background bridge survives foreground exit and stops when its account marker is removed", { skip: process.platform !== "darwin" || process.env.PRAXA_LOCAL_BRIDGE_NATIVE_TEST !== "1", timeout: 120_000 }, async t => {
  assert.equal(await portFree(18473), true, "The native check needs the helper port free; an existing user's helper must not be touched.");
  assert.equal(await portFree(18474), true, "The native check needs the control port free; an existing user's helper must not be touched.");
  const directory = await mkdtemp(path.join(tmpdir(), "praxa-native-bridge-"));
  const label = `com.praxa.native-bridge-test.${randomUUID()}`;
  const target = `gui/${process.getuid()}/${label}`;
  let loaded = false, gateway, modules, config;
  const results = new Map(), queue = [];
  try {
    const moduleEntry = path.join(directory, "modules.ts"), moduleBundle = path.join(directory, "modules.cjs");
    await writeFile(moduleEntry, [
      `export { startLocalBridgeIfRequested } from ${JSON.stringify(path.join(root, "source/electron-main/local-bridge/entry.ts"))};`,
      `export { createDefaultLocalBridgeBrowser } from ${JSON.stringify(path.join(root, "source/electron-main/local-bridge/runtime.ts"))};`,
      `export { createLocalBridgeCredentialStore } from ${JSON.stringify(path.join(root, "source/electron-main/local-bridge/credential-store.ts"))};`,
      `export * from ${JSON.stringify(path.join(root, "source/shared/local-bridge.ts"))};`,
      `export { backgroundAutomationLaunchAgent } from ${JSON.stringify(path.join(root, "source/electron-main/background/background-automation-service.ts"))};`,
      `export { signLocalBridgeEnvelope } from ${JSON.stringify(path.join(sdkRoot, "src/contracts/local-devices.ts"))};`,
    ].join("\n"));
    await build({ entryPoints: [moduleEntry], outfile: moduleBundle, bundle: true, format: "cjs", platform: "node", target: "node22", logLevel: "silent", external: ["electron"],
      alias: { "@praxa/sdk": path.join(sdkRoot, "src/index.ts"), "@praxa/sdk/contracts": path.join(sdkRoot, "src/contracts/index.ts") } });
    modules = require(moduleBundle);
    const dataDir = path.join(directory, "data"), userDataDir = path.join(directory, "private-electron-profile"), approvedFolder = path.join(directory, "ApprovedDocuments");
    await mkdir(approvedFolder); await mkdir(userDataDir);
    const accountScope = createHash("sha256").update(label).digest("hex");
    const credentials = { deviceId: "native-fixture-device", userId: "native-fixture-user", deviceToken: randomBytes(32).toString("base64url"), signingSecret: randomBytes(32).toString("base64url") };
    const now = new Date().toISOString();
    const device = { id: credentials.deviceId, userId: credentials.userId, label: "Temporary native test", platform: "darwin", state: "online", generation: 1,
      roots: [{ id: "documents", label: "ApprovedDocuments" }], capabilities: ["files.read", "files.write"], browserOrigins: [], backgroundEnabled: true, transport: "outbound", createdAt: now, updatedAt: now };
    let polls = 0, heartbeats = 0;
    gateway = createServer((request, response) => {
      void (async () => {
        assert.equal(request.headers.authorization, `Bearer ${credentials.deviceToken}`);
        const parts = []; for await (const part of request) parts.push(part);
        const body = JSON.parse(Buffer.concat(parts).toString("utf8"));
        response.setHeader("Content-Type", "application/json");
        if (request.url.endsWith("/poll")) { polls++; response.end(JSON.stringify({ device, envelopes: queue.splice(0) })); }
        else if (request.url.endsWith("/heartbeat")) { heartbeats++; response.end(JSON.stringify({ device })); }
        else if (request.url.endsWith("/results")) { results.set(body.envelope.operationId, body); response.end("{}"); }
        else response.writeHead(404).end();
      })().catch(error => { response.writeHead(500).end(JSON.stringify({ error: error.message })); });
    });
    await new Promise(resolve => gateway.listen(0, "127.0.0.1", resolve));
    config = { schemaVersion: 1, enabled: true, revision: randomUUID(), accountScope, userDataDir, dataDir, apiUrl: `http://127.0.0.1:${gateway.address().port}`, productId: "native-fixture-product", device,
      roots: [{ id: "documents", label: "ApprovedDocuments", path: approvedFolder }] };
    await mkdir(modules.localBridgeDirectory(dataDir), { recursive: true, mode: 0o700 });
    await writeFile(modules.localBridgeConfigPath(dataDir), JSON.stringify(config), { mode: 0o600 });
    const nonce = randomUUID();
    await writeFile(modules.localBridgeSessionPath(dataDir), JSON.stringify({ signedIn: true, accountScope, userId: device.userId, nonce }), { mode: 0o600 });
    await writeFile(modules.localBridgeOwnerPath(dataDir), JSON.stringify({ accountScope, userId: device.userId, deviceId: device.id, sessionNonce: nonce }), { mode: 0o600 });
    const fixturePath = path.join(directory, "fixture.json");
    await writeFile(fixturePath, JSON.stringify({ config, credentials }), { mode: 0o600 });
    const main = path.join(directory, "main.cjs");
    await writeFile(main, `
const { app, safeStorage, BrowserWindow } = require("electron");
const { readFile, writeFile } = require("node:fs/promises");
const modules = require("./modules.cjs");
const mode = process.argv[2];
if (mode === "background") {
  if (!modules.startLocalBridgeIfRequested({ app, safeStorage }, process.argv)) process.exit(2);
} else {
  (async () => {
    const fixture = JSON.parse(await readFile(process.argv[3], "utf8"));
    app.setPath("userData", fixture.config.userDataDir);
    app.setPath("sessionData", fixture.config.userDataDir);
    await app.whenReady();
    if (mode === "setup") {
      if (!safeStorage.isEncryptionAvailable()) throw new Error("Native OS credential encryption unavailable.");
      const vault = modules.createLocalBridgeCredentialStore({ dataDir: fixture.config.dataDir, safeStorage });
      await vault.write(fixture.config.accountScope, fixture.credentials);
      const reread = await vault.read(fixture.config.accountScope);
      if (!reread || reread.signingSecret !== fixture.credentials.signingSecret) throw new Error("Native OS vault round trip failed.");
      await writeFile(fixture.config.dataDir + "/native-setup.json", JSON.stringify({ encrypted: true, electron: process.versions.electron }), { mode: 0o600 });
    } else if (mode === "browser") {
      const config = { ...fixture.config, device: { ...fixture.config.device, capabilities: ["browser.act"], browserOrigins: ["https://example.com"] } };
      const browser = await modules.createDefaultLocalBridgeBrowser(config, () => config);
      try {
        const navigation = await browser.execute("browser.navigate", { origin: "https://example.com", url: "https://example.com/" });
        const snapshot = await browser.execute("browser.snapshot", { origin: "https://example.com" });
        const denied = await browser.execute("browser.navigate", { origin: "https://www.iana.org", url: "https://www.iana.org/" });
        await writeFile(fixture.config.dataDir + "/native-browser.json", JSON.stringify({ navigation, snapshot, denied }), { mode: 0o600 });
      } finally { await browser.dispose(); }
    } else if (mode === "foreground") {
      const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true } });
      await window.loadURL("data:text/html,<title>Isolated native bridge foreground test</title>");
      window.destroy();
      await writeFile(fixture.config.dataDir + "/foreground-exited.json", JSON.stringify({ pid: process.pid, windowDestroyed: window.isDestroyed() }), { mode: 0o600 });
    } else throw new Error("Unknown test mode.");
    app.quit();
  })().catch(error => { process.stderr.write(error.message + "\\n"); app.exit(1); });
}
`);
    await runElectron(main, "setup", fixturePath);
    assert.equal(JSON.parse(await readFile(path.join(dataDir, "native-setup.json"), "utf8")).encrypted, true);
    const vault = await readFile(path.join(modules.localBridgeDirectory(dataDir), "credentials", `${accountScope}.vault`));
    assert.equal(vault.includes(Buffer.from(credentials.signingSecret)), false);
    assert.equal(vault.includes(Buffer.from(credentials.deviceToken)), false);
    assert.equal((await stat(path.join(modules.localBridgeDirectory(dataDir), "credentials", `${accountScope}.vault`))).mode & 0o777, 0o600);
    t.diagnostic("Native Electron safeStorage encrypted and decrypted the isolated device vault.");

    const logPath = path.join(directory, "launchd.log"), plist = path.join(directory, `${label}.plist`);
    await writeFile(plist, modules.backgroundAutomationLaunchAgent({ label, arguments: [electron, main, "background", `${modules.LOCAL_BRIDGE_ARGUMENT}${modules.localBridgeConfigPath(dataDir)}`], logPath }), { mode: 0o600 });
    await command("/bin/launchctl", ["bootstrap", `gui/${process.getuid()}`, plist]); loaded = true;
    await eventually(async () => { const status = JSON.parse(await readFile(modules.localBridgeStatusPath(dataDir), "utf8")); return status.state === "online" && polls > 0 && heartbeats > 0; }, "The native background entry must connect to its fixture gateway.");
    const status = JSON.parse(await readFile(modules.localBridgeStatusPath(dataDir), "utf8"));
    await runElectron(main, "foreground", fixturePath);
    const foreground = JSON.parse(await readFile(path.join(dataDir, "foreground-exited.json"), "utf8"));
    assert.equal(foreground.windowDestroyed, true); assert.notEqual(foreground.pid, status.pid);
    assert.throws(() => process.kill(foreground.pid, 0), { code: "ESRCH" });
    process.kill(status.pid, 0);
    assert.match(await command("/bin/launchctl", ["print", target]), /state = running/);

    const sign = async (operationId, action, arguments_) => modules.signLocalBridgeEnvelope({ version: 1, operationId, userId: device.userId, deviceId: device.id, generation: device.generation,
      conversationId: "native-fixture-conversation", action, arguments: arguments_, grant: { expiresAt: new Date(Date.now() + 60_000).toISOString(), rootIds: ["documents"] },
      issuedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 60_000).toISOString() }, credentials.signingSecret);
    const content = "The real background bridge wrote this after the foreground exited.\n";
    const envelope = await sign("native-write", "files.write", { rootId: "documents", path: "native-proof.txt", contentBase64: Buffer.from(content).toString("base64") });
    queue.push(envelope);
    await eventually(() => results.get(envelope.operationId)?.status === "completed", "A queued file write must complete in the native background helper.");
    assert.equal(await readFile(path.join(approvedFolder, "native-proof.txt"), "utf8"), content);
    const post = (value, headers = {}) => fetch("http://127.0.0.1:18473/operations", { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(value), signal: AbortSignal.timeout(5000) });
    const read = await post(await sign("native-read", "files.read", { rootId: "documents", path: "native-proof.txt" }));
    assert.equal(read.status, 200);
    const readResult = await read.json(); assert.equal(readResult.status, "completed");
    assert.equal(Buffer.from(readResult.result.contentBase64, "base64").toString("utf8"), content);
    const duplicate = await post(envelope); assert.equal(duplicate.status, 200); assert.equal((await duplicate.json()).status, "completed");
    const reconcile = await post(envelope, { "X-Praxa-Reconcile": "true" }); assert.equal(reconcile.status, 200); assert.equal((await reconcile.json()).status, "completed");
    t.diagnostic("The launchd helper served queued write, direct read, duplicate delivery and durable reconciliation after the foreground process exited.");

    await runElectron(main, "browser", fixturePath);
    const browser = JSON.parse(await readFile(path.join(dataDir, "native-browser.json"), "utf8"));
    assert.equal(browser.navigation.status, "completed");
    assert.equal(browser.snapshot.status, "completed");
    assert.equal(browser.snapshot.url, "https://example.com/");
    assert.match(browser.snapshot.textContent, /documentation examples/);
    assert.ok(browser.snapshot.elements.length > 0);
    assert.equal(browser.denied.status, "denied");
    assert.equal(browser.denied.reason, "origin_not_allowed");
    t.diagnostic("The real isolated Electron browser navigated and read example.com and refused an unapproved origin, with normal certificate checks.");

    await rm(modules.localBridgeOwnerPath(dataDir));
    await eventually(async () => {
      if (!await portFree(18473) || !await portFree(18474)) return false;
      const final = JSON.parse(await readFile(modules.localBridgeStatusPath(dataDir), "utf8"));
      return final.state === "offline";
    }, "Removing the account owner marker must stop both native listeners.");
    t.diagnostic("Account departure closed both native bridge listeners.");
  } finally {
    // Boot out before removing files because the production plist uses KeepAlive.
    if (loaded) await command("/bin/launchctl", ["bootout", target]).catch(() => undefined);
    if (gateway?.listening) { gateway.closeAllConnections(); await new Promise(resolve => gateway.close(resolve)); }
    if (loaded) await eventually(() => portFree(18473), "The test helper must release its port during cleanup.", 8000).catch(() => undefined);
    await rm(directory, { recursive: true, force: true });
  }
});
