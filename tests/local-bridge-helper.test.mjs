import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

let directory, startLocalBridgeHelper, LocalBridgeJournal, signLocalBridgeEnvelope;
const helpers = [], temporary = [];
const sdkContracts = path.resolve("../../development/praxa-agent-platform/packages/sdk/src/contracts/index.ts");
before(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "praxa-local-helper-test-"));
  const entry = path.join(directory, "entry.ts");
  const { writeFile } = await import("node:fs/promises");
  await writeFile(entry, `export { startLocalBridgeHelper } from ${JSON.stringify(path.resolve("source/electron-main/local-bridge/helper.ts"))};\n` +
    `export { LocalBridgeJournal } from ${JSON.stringify(path.resolve("source/electron-main/local-bridge/journal.ts"))};\n` +
    `export { signLocalBridgeEnvelope } from ${JSON.stringify(sdkContracts)};\n`);
  const output = path.join(directory, "helper.mjs");
  await build({ entryPoints: [entry], outfile: output, bundle: true, format: "esm", platform: "node",
    alias: { "@praxa/sdk/contracts": sdkContracts } });
  ({ startLocalBridgeHelper, LocalBridgeJournal, signLocalBridgeEnvelope } = await import(pathToFileURL(output).href));
});
after(async () => {
  for (const helper of helpers) await helper.stop();
  for (const folder of temporary) await rm(folder, { recursive: true, force: true });
  await rm(directory, { recursive: true, force: true });
});

const device = { id: "device-a", userId: "user-a", label: "This Mac", platform: "darwin", state: "online", generation: 1,
  roots: [{ id: "documents", label: "Documents" }], capabilities: ["files.read", "files.write"], browserOrigins: [],
  backgroundEnabled: true, transport: "outbound", createdAt: "2026-10-09T00:00:00Z", updatedAt: "2026-10-09T00:00:00Z" };
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
async function fixture(overrides = {}) {
  const stateDir = await mkdtemp(path.join(os.tmpdir(), "praxa-local-helper-state-")); temporary.push(stateDir);
  const secret = randomBytes(32).toString("base64url");
  const config = { device: structuredClone(device), deviceToken: randomBytes(32).toString("base64url"), signingSecret: secret,
    apiUrl: "", roots: [{ id: "documents", label: "Documents", path: stateDir }], stateDir, port: 0,
    execute: async () => ({ value: "read" }), ...overrides };
  const helper = await startLocalBridgeHelper(config); helpers.push(helper);
  return { helper, config, secret: config.signingSecret, stateDir };
}
async function envelope(f, operationId = "op-a", overrides = {}) {
  const issued = Date.now(); const expiresAt = new Date(issued + 60_000).toISOString();
  return signLocalBridgeEnvelope({ version: 1, operationId, userId: "user-a", deviceId: "device-a", generation: 1,
    conversationId: "chat-a", action: "files.read", arguments: { rootId: "documents", path: "draft.txt" },
    grant: { expiresAt, rootIds: ["documents"] }, issuedAt: new Date(issued).toISOString(), expiresAt, ...overrides }, f.secret);
}
async function post(f, value, headers = {}) {
  const response = await fetch(`${f.helper.url}/operations`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(value) });
  return { status: response.status, body: await response.json() };
}
async function until(check, message) {
  for (let attempt = 0; attempt < 100; attempt++) { const result = await check(); if (result) return result; await new Promise(resolve => setTimeout(resolve, 5)); }
  assert.fail(message);
}

test("loopback requests require untampered HMAC, current device identity and local grants", async () => {
  let effects = 0;
  const f = await fixture({ execute: async () => { effects++; return null; } });
  const valid = await envelope(f);
  assert.equal((await post(f, { ...valid, arguments: { rootId: "documents", path: "private.txt" } })).status, 403);
  assert.equal((await post(f, await envelope(f, "wrong-user", { userId: "other-user" }))).status, 403);
  assert.equal((await post(f, await envelope(f, "wrong-generation", { generation: 2 }))).status, 403);
  assert.equal((await post(f, await envelope(f, "wrong-root", { arguments: { rootId: "other-root", path: "file.txt" } }))).status, 403);
  assert.equal((await post(f, await envelope(f, "wrong-capability", { action: "commands.run", arguments: { rootId: "documents", command: "pwd" } }))).status, 403);
  const past = new Date(Date.now() - 1_000).toISOString();
  assert.equal((await post(f, await envelope(f, "expired", { issuedAt: new Date(Date.now() - 10_000).toISOString(), expiresAt: past, grant: { expiresAt: past, rootIds: ["documents"] } }))).status, 403);
  assert.equal((await post(f, valid, { origin: "https://untrusted.test" })).status, 403);
  assert.equal(effects, 0);
  assert.equal((await post(f, valid)).body.status, "completed");
  assert.equal(effects, 1);
});

test("HTTPS gateway Date corrects 40-second local clock skew without relaxing grant bounds", async () => {
  let effects = 0;
  const gatewayTime = Date.now() + 40_000;
  const f = await fixture({ apiUrl: "https://gateway.test", pollIntervalMs: 60_000, heartbeatIntervalMs: 60_000,
    execute: async () => { effects++; return null; }, fetch: async (_url, options) => {
      assert.equal(options.redirect, "error");
      return Response.json({ device, envelopes: [] }, { headers: { date: new Date(gatewayTime).toUTCString() } });
    } });
  await new Promise(resolve => setImmediate(resolve));
  const request = async (id, issued, expires) => envelope(f, id, { issuedAt: new Date(issued).toISOString(),
    expiresAt: new Date(expires).toISOString(), grant: { expiresAt: new Date(expires).toISOString(), rootIds: ["documents"] } });
  assert.equal((await post(f, await request("gateway-issued", gatewayTime, gatewayTime + 60_000))).body.status, "completed");
  assert.equal((await post(f, await request("gateway-expired", gatewayTime - 10_000, gatewayTime - 1_000))).status, 403);
  assert.equal((await post(f, await request("gateway-future", gatewayTime + 40_000, gatewayTime + 100_000))).status, 403);
  assert.equal(effects, 1);
  await f.helper.stop();
});

test("gateway clock advances through backward wall-clock changes and refuses stale samples", async t => {
  let wall = Date.now(), monotonic = performance.now(), effects = 0, responses = 0;
  t.mock.method(Date, "now", () => wall);
  t.mock.method(performance, "now", () => monotonic);
  const gatewayTime = wall + 40_000;
  const f = await fixture({ apiUrl: "https://gateway.test", pollIntervalMs: 60_000, heartbeatIntervalMs: 60_000,
    execute: async () => { effects++; return null; }, fetch: async () => Response.json({ device, envelopes: [] },
      { headers: ++responses <= 2 ? { date: new Date(gatewayTime).toUTCString() } : {} }) });
  await new Promise(resolve => setImmediate(resolve));
  const request = async (id, issued, expires) => envelope(f, id, { issuedAt: new Date(issued).toISOString(),
    expiresAt: new Date(expires).toISOString(), grant: { expiresAt: new Date(expires).toISOString(), rootIds: ["documents"] } });
  const beforeRollback = await request("before-clock-rollback", gatewayTime, gatewayTime + 5_000);
  assert.equal((await post(f, beforeRollback)).body.status, "completed");
  wall -= 60_000;
  monotonic += 7_000;
  assert.equal((await post(f, await request("expired-after-clock-rollback", gatewayTime, gatewayTime + 5_000))).status, 403);
  monotonic += 84_000;
  assert.equal((await post(f, await request("stale-gateway-clock", gatewayTime + 91_000, gatewayTime + 151_000))).status, 403);
  assert.equal(effects, 1);
  await f.helper.stop();
});

test("concurrent duplicate delivery executes once and changed intent conflicts", async () => {
  const started = deferred(), finish = deferred(); let effects = 0;
  const f = await fixture({ execute: async () => { effects++; started.resolve(); await finish.promise; return { written: true }; } });
  const request = await envelope(f, "duplicate");
  const first = post(f, request); await started.promise;
  const second = post(f, request);
  const changed = await envelope(f, "duplicate", { arguments: { rootId: "documents", path: "different.txt" } });
  assert.equal((await post(f, changed)).status, 409);
  const read = await post(f, request, { "x-praxa-local-reconcile": "1" });
  assert.equal(read.body.status, "running");
  finish.resolve();
  assert.deepEqual((await first).body, (await second).body);
  assert.equal((await post(f, request)).body.status, "completed");
  assert.equal(effects, 1);
});

test("restart preserves completed results and converts interrupted admissions to unknown without replay", async () => {
  let effects = 0;
  const f = await fixture({ execute: async () => { effects++; return { written: true }; } });
  const completed = await envelope(f, "completed-before-restart");
  const interrupted = await envelope(f, "crashed-before-result");
  await post(f, completed); await f.helper.stop();
  const journal = await LocalBridgeJournal.open(f.stateDir); await journal.begin(interrupted);
  f.helper = await startLocalBridgeHelper(f.config); helpers.push(f.helper);
  assert.equal((await post(f, completed)).body.status, "completed");
  assert.equal((await post(f, interrupted)).body.status, "outcome_unknown");
  assert.equal((await post(f, interrupted, { "x-praxa-reconcile": "true" })).body.status, "outcome_unknown");
  assert.equal(effects, 1);
});

test("reconciliation authenticates an expired original and cannot create or repeat an effect", async () => {
  let effects = 0;
  const f = await fixture({ execute: async () => { effects++; return null; } });
  const expiresAt = new Date(Date.now() - 1_000).toISOString();
  const expired = await envelope(f, "expired-original", { issuedAt: new Date(Date.now() - 10_000).toISOString(), expiresAt,
    grant: { expiresAt, rootIds: ["documents"] } });
  assert.equal((await post(f, expired, { "x-praxa-reconcile": "true" })).status, 404);
  await f.helper.stop(); const journal = await LocalBridgeJournal.open(f.stateDir);
  await journal.begin(expired); await journal.settle(expired.operationId, { operationId: expired.operationId, status: "completed", result: { found: true } });
  f.helper = await startLocalBridgeHelper(f.config); helpers.push(f.helper);
  assert.equal((await post(f, expired, { "x-praxa-reconcile": "true" })).body.status, "completed");
  assert.equal((await post(f, expired)).status, 403);
  assert.equal(effects, 0);
});

test("queued operations serialize effects and recheck reduced local grants before execution", async () => {
  const started = deferred(), finish = deferred(); let effects = 0;
  let current = { device: structuredClone(device), roots: [] };
  const f = await fixture({ getConfiguration: async () => current, execute: async () => { effects++; started.resolve(); await finish.promise; return null; } });
  current.roots = f.config.roots;
  const first = post(f, await envelope(f, "first")); await started.promise;
  const second = post(f, await envelope(f, "second"));
  await until(async () => f.helper.getStatus().inflight === 2, "second operation was not admitted");
  current.device.capabilities = [];
  finish.resolve();
  assert.equal((await first).body.status, "completed");
  assert.equal((await second).body.status, "failed");
  assert.equal(effects, 1);
});

test("signed cancellation of an executing action remains unknown when effects may have occurred", async () => {
  const started = deferred(); let effects = 0;
  const f = await fixture({ execute: async (_envelope, { signal }) => { effects++; started.resolve();
    await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true })); return { changed: true }; } });
  const request = await envelope(f, "cancel-running");
  const running = post(f, request); await started.promise;
  assert.equal((await post(f, { ...request, signature: randomBytes(32).toString("base64url") }, { "x-praxa-cancel": "true" })).status, 403);
  await post(f, request, { "x-praxa-cancel": "true" });
  assert.equal((await running).body.status, "outcome_unknown");
  assert.equal((await post(f, request)).body.status, "outcome_unknown");
  assert.equal(effects, 1);
});

test("a locked local browser reports required user action instead of a completed operation", async () => {
  const f = await fixture({ device: { ...device, capabilities: ["browser.act"], browserOrigins: ["https://account.test"] },
    execute: async () => ({ status: "needs_unlock", reason: "locked", message: "Unlock this computer." }) });
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  const request = await envelope(f, "locked-browser", { action: "browser.snapshot", arguments: { origin: "https://account.test" },
    expiresAt, grant: { expiresAt, browserOrigins: ["https://account.test"] } });
  const response = await post(f, request);
  assert.equal(response.body.status, "failed");
  assert.equal(response.body.error.code, "NEEDS_UNLOCK");
  assert.equal(response.body.result.status, "needs_unlock");
});

test("result delivery retries the durable outcome without repeating execution", async () => {
  let effects = 0, submissions = 0; const sent = [], failed = deferred(), delivered = deferred();
  const token = randomBytes(32).toString("base64url");
  const f = await fixture({ deviceToken: token, apiUrl: "https://gateway.test", pollIntervalMs: 10, heartbeatIntervalMs: 10,
    execute: async () => { effects++; return { saved: true }; }, fetch: async (url, options) => {
      assert.equal(options.headers.authorization, `Bearer ${token}`);
      if (url.endsWith("/results")) {
        submissions++; sent.push(JSON.parse(options.body));
        if (submissions === 1) { failed.resolve(); throw new Error("disconnected after send"); }
        delivered.resolve(); return Response.json({ ok: true });
      }
      return Response.json({ device, envelopes: [] });
    } });
  const request = await envelope(f, "retry-result");
  assert.equal((await post(f, request)).body.status, "completed");
  await failed.promise; await delivered.promise;
  assert.deepEqual(sent[0], sent[1]);
  assert.equal(sent[1].envelope.operationId, "retry-result");
  assert.equal(effects, 1);
  await f.helper.stop();
});

test("account mismatch and gateway generation changes retire the helper", async () => {
  let current = { device: structuredClone(device), roots: [] };
  const f = await fixture({ getConfiguration: async () => current }); current.roots = f.config.roots;
  current = null;
  const response = await post(f, await envelope(f));
  assert.equal(response.status, 410);
  assert.equal(f.helper.getStatus().status, "revoked");
  const remote = await fixture({ apiUrl: "https://gateway.test", pollIntervalMs: 10,
    fetch: async () => Response.json({ device: { ...device, generation: 2 }, envelopes: [] }) });
  await until(() => remote.helper.getStatus().status === "revoked", "generation change did not retire helper");
});
