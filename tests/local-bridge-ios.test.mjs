import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "node:tls";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

let directory, IOSDeviceClient, createIOSLocalBridgeExecutor, startLocalBridgeHelper, startPairedIOSLocalBridge, signLocalBridgeEnvelope;
before(async () => {
  directory = await mkdtemp(join(tmpdir(), "praxa-ios-relay-"));
  const sdk = fileURLToPath(import.meta.resolve("@praxa/sdk"));
  const contracts = fileURLToPath(import.meta.resolve("@praxa/sdk/contracts"));
  const entry = join(directory, "entry.ts"), output = join(directory, "entry.mjs");
  const owner = resolve("source/electron-main/local-bridge");
  await writeFile(entry, [
    `export { IOSDeviceClient } from ${JSON.stringify(join(owner, "ios-transport.ts"))};`,
    `export { createIOSLocalBridgeExecutor } from ${JSON.stringify(join(owner, "ios-executor.ts"))};`,
    `export { startLocalBridgeHelper } from ${JSON.stringify(join(owner, "helper.ts"))};`,
    `export { startPairedIOSLocalBridge } from ${JSON.stringify(join(owner, "ios-pairing.ts"))};`,
    `export { signLocalBridgeEnvelope } from ${JSON.stringify(contracts)};`,
  ].join("\n"));
  await build({ entryPoints: [entry], outfile: output, bundle: true, format: "esm", platform: "node",
    alias: { "@praxa/sdk": sdk, "@praxa/sdk/contracts": contracts } });
  ({ IOSDeviceClient, createIOSLocalBridgeExecutor, startLocalBridgeHelper, startPairedIOSLocalBridge, signLocalBridgeEnvelope } = await import(pathToFileURL(output).href));
});
after(async () => { await rm(directory, { recursive: true, force: true }); });

function frame(value) {
  const body = Buffer.from(JSON.stringify(value));
  const output = Buffer.alloc(body.length + 4); output.writeUInt32BE(body.length); body.copy(output, 4); return output;
}
async function iphone(handler) {
  const secret = randomBytes(32), sockets = new Set(), requests = [];
  const server = createServer({ minVersion: "TLSv1.2", maxVersion: "TLSv1.2", ciphers: "PSK-AES128-GCM-SHA256",
    pskCallback: (_socket, identity) => identity === "praxa-device-v1" ? secret : null }, socket => {
    sockets.add(socket); socket.on("error", () => {}); socket.once("close", () => sockets.delete(socket));
    let incoming = Buffer.alloc(0);
    socket.on("data", bytes => {
      incoming = Buffer.concat([incoming, bytes]);
      while (incoming.length >= 4 && incoming.length >= incoming.readUInt32BE(0) + 4) {
        const size = incoming.readUInt32BE(0), request = JSON.parse(incoming.subarray(4, size + 4));
        incoming = incoming.subarray(size + 4); requests.push(request);
        const reply = (result, extra = {}) => socket.write(frame({ version: 1, id: request.id, sessionId: request.sessionId, state: "completed", result, ...extra }));
        handler(request, socket, reply);
      }
    });
  });
  server.on("tlsClientError", () => {});
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return { requests, connection: { host: "127.0.0.1", port: server.address().port, sessionId: "local-session-a", secretBase64: secret.toString("base64") },
    stop: async () => { for (const socket of sockets) socket.destroy(); await new Promise(resolve => server.close(resolve)); secret.fill(0); } };
}

test("PSK client rejects the wrong key, preserves framing and delivers stream frames separately", async () => {
  const endpoint = await iphone((request, socket, reply) => {
    if (request.action === "device.start_stream") {
      reply({ streamId: request.id });
      reply({ frameId: "frame-event" }, { event: "screen.frame" });
    } else {
      const bytes = frame({ version: 1, id: request.id, sessionId: request.sessionId, state: "completed", result: { active: true } });
      socket.write(bytes.subarray(0, 2)); setImmediate(() => socket.write(bytes.subarray(2, 7)));
      setImmediate(() => socket.write(bytes.subarray(7)));
    }
  });
  const wrong = new IOSDeviceClient({ ...endpoint.connection, secretBase64: randomBytes(32).toString("base64"), timeoutMs: 1000 });
  let emit;
  const event = new Promise(resolve => { emit = resolve; });
  const client = new IOSDeviceClient({ ...endpoint.connection, onEvent: emit });
  try {
    await assert.rejects(wrong.request({ id: "wrong-key", action: "device.status", params: {} }), error => error.outcomeUnknown === false);
    assert.equal(endpoint.requests.length, 0);
    const response = await client.request({ id: "status-id", action: "device.status", params: {} });
    assert.deepEqual(response.result, { active: true });
    assert.deepEqual(endpoint.requests[0], { version: 1, id: "status-id", sessionId: "local-session-a", action: "device.status", params: {} });
    assert.equal((await client.request({ id: "stream-id", action: "device.start_stream", params: { fps: 2 } })).result.streamId, "stream-id");
    assert.equal((await event).result.frameId, "frame-event");
  } finally { wrong.close(); client.close(); await endpoint.stop(); }
});

test("signed iOS operations use the helper journal and never replay a disconnected input", async () => {
  const endpoint = await iphone((request, socket, reply) => {
    if (request.params.text === "disconnect") socket.destroy();
    else reply({ applied: true });
  });
  const client = new IOSDeviceClient(endpoint.connection), signingSecret = randomBytes(32).toString("base64url");
  const now = new Date().toISOString();
  const device = { id: "iphone-a", userId: "user-a", label: "Test iPhone", platform: "ios", state: "online", generation: 1,
    roots: [], capabilities: ["screen.read", "input.act"], browserOrigins: [], backgroundEnabled: false,
    transport: "outbound", createdAt: now, updatedAt: now };
  const helper = await startLocalBridgeHelper({ device, deviceToken: randomBytes(32).toString("base64url"), signingSecret,
    apiUrl: "", roots: [], stateDir: join(directory, "journal"), port: 0, ios: createIOSLocalBridgeExecutor(client) });
  async function envelope(id, args) {
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    return signLocalBridgeEnvelope({ version: 1, operationId: id, userId: device.userId, deviceId: device.id, generation: 1,
      conversationId: "chat-a", action: "device.type_text", arguments: args, grant: { expiresAt }, issuedAt: new Date().toISOString(), expiresAt }, signingSecret);
  }
  const post = value => fetch(`${helper.url}/operations`, { method: "POST", body: JSON.stringify(value) });
  try {
    const approved = await envelope("approved", { text: "once" });
    assert.equal((await post({ ...approved, arguments: { text: "forged" } })).status, 403);
    assert.equal(endpoint.requests.length, 0);
    assert.equal((await (await post(approved)).json()).status, "completed");
    assert.equal((await (await post(approved)).json()).status, "completed");
    assert.equal(endpoint.requests.length, 1);
    assert.equal(endpoint.requests[0].id, approved.operationId);
    const uncertain = await envelope("uncertain", { text: "disconnect" });
    assert.equal((await (await post(uncertain)).json()).status, "outcome_unknown");
    assert.equal((await (await post(uncertain)).json()).status, "outcome_unknown");
    assert.equal(endpoint.requests.length, 2);
  } finally { client.close(); await helper.stop(); await endpoint.stop(); }
});

test("explicit iOS pairing authenticates through the SDK and revokes on stop or startup failure", async () => {
  const requests = [], starts = []; let stops = 0;
  const now = new Date().toISOString();
  const device = { id: "paired-iphone", userId: "user-a", label: "Developer iPhone", platform: "ios", state: "online", generation: 1,
    roots: [], capabilities: ["screen.read", "input.act"], browserOrigins: [], backgroundEnabled: false,
    transport: "outbound", createdAt: now, updatedAt: now };
  const paired = { device, deviceToken: randomBytes(32).toString("base64url"), signingSecret: randomBytes(32).toString("base64url") };
  const input = { accessToken: "account-session-token", label: device.label, capabilities: device.capabilities,
    ios: { host: "127.0.0.1", port: 9411, sessionId: "phone-session", secretBase64: randomBytes(32).toString("base64") } };
  const options = { apiUrl: "https://gateway.test", productId: "praxa", stateDir: join(directory, "pairing") };
  const fetcher = async (url, request) => {
    const headers = new Headers(request.headers);
    assert.equal(headers.get("authorization"), `Bearer ${input.accessToken}`);
    assert.equal(headers.get("x-praxa-product-id"), options.productId);
    assert.equal(request.redirect, "manual");
    requests.push({ path: new URL(url).pathname, method: request.method, body: request.body ? JSON.parse(request.body) : undefined });
    return Response.json(request.method === "POST" ? paired : { ...device, state: "revoked" });
  };
  const relay = await startPairedIOSLocalBridge(input, options, { fetch: fetcher, startRelay: async config => {
    starts.push(config);
    return { url: "http://127.0.0.1:18473", port: 18473, getStatus: () => ({ status: "online", inflight: 0 }),
      stop: async () => { stops++; } };
  } });
  assert.deepEqual(requests[0], { path: "/api/v1/local-devices", method: "POST", body: {
    label: device.label, platform: "ios", roots: [], capabilities: input.capabilities,
    browserOrigins: [], backgroundEnabled: false, transport: "outbound" } });
  assert.equal(starts[0].deviceToken, paired.deviceToken);
  assert.equal(starts[0].signingSecret, paired.signingSecret);
  assert.deepEqual(starts[0].ios, input.ios);
  assert.equal(starts[0].stateDir, join(options.stateDir, device.id));
  assert.equal("accessToken" in starts[0], false);
  await Promise.all([relay.stop(), relay.stop()]);
  assert.equal(stops, 1);
  assert.deepEqual(requests[1], { path: "/api/v1/local-devices/paired-iphone", method: "DELETE", body: undefined });
  await assert.rejects(startPairedIOSLocalBridge(input, options, { fetch: fetcher,
    startRelay: async () => { throw new Error("startup fixture failed"); } }), /startup fixture failed/);
  assert.deepEqual(requests.map(request => request.method), ["POST", "DELETE", "POST", "DELETE"]);
  await assert.rejects(startPairedIOSLocalBridge({ ...input, capabilities: ["files.read"] }, options, { fetch: fetcher }));
  assert.equal(requests.length, 4, "unsupported grants must fail before pairing");
});
