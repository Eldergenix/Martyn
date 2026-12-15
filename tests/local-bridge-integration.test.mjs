import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

// This chain uses the changed source, real HTTP on loopback, and actual files.
// The admitted runtime and cloud database are fixtures; no E2B VM or deployed
// Cloudflare service is involved in this test.
const desktopRoot = fileURLToPath(new URL('../', import.meta.url));
const platformRoot = process.env.PRAXA_PLATFORM_SOURCE ?? resolve(desktopRoot, '../../development/praxa-agent-platform');
const bundleDirectory = await mkdtemp(join(desktopRoot, 'tests/.local-bridge-integration-'));
let api;
try {
  const bundlePath = join(bundleDirectory, 'bridge.mjs');
  await build({
    stdin: { contents: [
      `export * from ${JSON.stringify(join(platformRoot, 'packages/runtime/src/capabilities/local-devices.ts'))};`,
      `export * from ${JSON.stringify(join(platformRoot, 'services/api/src/local-devices/service.ts'))};`,
      `export * from ${JSON.stringify(join(platformRoot, 'services/api/src/local-devices/credentials.ts'))};`,
      `export * from ${JSON.stringify(join(platformRoot, 'packages/sdk/src/contracts/local-devices.ts'))};`,
      `export * from ${JSON.stringify(join(desktopRoot, 'source/electron-main/local-bridge/helper.ts'))};`,
    ].join('\n'), resolveDir: desktopRoot, loader: 'ts' },
    outfile: bundlePath, bundle: true, platform: 'node', format: 'esm', target: 'node22',
    packages: 'external', alias: { '@praxa/sdk/contracts': join(platformRoot, 'packages/sdk/src/contracts/index.ts') },
    logLevel: 'silent',
  });
  api = await import(pathToFileURL(bundlePath).href);
} finally { await rm(bundleDirectory, { recursive: true, force: true }); }

const actor = { userId: 'bridge-user', productId: 'bridge-product' };
const clone = value => value === undefined ? undefined : structuredClone(value);
const sha256 = value => createHash('sha256').update(value).digest('hex');
const capabilities = ['files.read', 'files.write', 'projects.transfer'];
const runtimeCapabilities = ['computer.use', 'computer.read', 'computer.files'];

function memoryRepository() {
  const devices = new Map();
  const operations = new Map();
  const credentials = new Map();
  const tokenHashes = new Map();
  const owner = (trusted, device) => !!device && trusted.userId === device.userId && trusted.productId === actor.productId;
  const key = (deviceId, operationId) => `${deviceId}:${operationId}`;
  const auth = (deviceId, hash) => {
    const device = devices.get(deviceId);
    return device && device.state !== 'revoked' && tokenHashes.get(deviceId) === hash
      ? { actor: clone(actor), device: clone(device) } : null;
  };
  const repo = {
    async list(trusted) { return [...devices.values()].filter(device => owner(trusted, device)).map(clone); },
    async get(trusted, id) { const device = devices.get(id); return owner(trusted, device) ? clone(device) : null; },
    async create(trusted, input) {
      assert.equal(trusted.userId, actor.userId);
      devices.set(input.device.id, clone(input.device));
      credentials.set(input.device.id, input.credentialCiphertext);
      tokenHashes.set(input.device.id, input.tokenHash);
      return clone(input.device);
    },
    async update(trusted, id, generation, patch) {
      const current = await repo.get(trusted, id);
      assert.ok(current); assert.equal(current.generation, generation);
      const { credentialCiphertext, ...change } = patch;
      const next = { ...current, ...change, generation: generation + 1, updatedAt: new Date().toISOString() };
      if (credentialCiphertext !== undefined) credentials.set(id, credentialCiphertext);
      devices.set(id, clone(next)); return clone(next);
    },
    async revoke(trusted, id) {
      const current = await repo.get(trusted, id); assert.ok(current);
      const next = { ...current, state: 'revoked', generation: current.generation + 1, updatedAt: new Date().toISOString() };
      devices.set(id, next); return clone(next);
    },
    async getCredentials(trusted, id) {
      const device = await repo.get(trusted, id);
      return device ? { device, credentialCiphertext: credentials.get(id) } : null;
    },
    async authenticateDevice(id, hash) { return auth(id, hash); },
    async heartbeatDevice(id, hash, state) {
      const current = auth(id, hash); assert.ok(current);
      const next = { ...current.device, state, lastSeenAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      devices.set(id, next); return clone(next);
    },
    async admitOperation(trusted, deviceId, input, submissionId) {
      const device = await repo.get(trusted, deviceId); assert.ok(device);
      const operationKey = key(deviceId, input.operationId);
      const existing = operations.get(operationKey);
      if (existing) {
        assert.equal(existing.requestDigest, sha256(JSON.stringify(input)), 'operation replay must retain its exact intent');
        return { operation: clone(existing), created: false };
      }
      const timestamp = new Date().toISOString();
      const operation = { ...actor, deviceId, conversationId: input.conversationId, operationId: input.operationId, idempotencyKey: input.idempotencyKey,
        request: clone(input), requestDigest: sha256(JSON.stringify(input)), deviceGeneration: device.generation,
        submissionId, revision: 1, status: 'queued', createdAt: timestamp, updatedAt: timestamp };
      operations.set(operationKey, operation);
      return { operation: clone(operation), created: true };
    },
    async getOperation(trusted, deviceId, operationId) {
      return await repo.get(trusted, deviceId) ? clone(operations.get(key(deviceId, operationId))) ?? null : null;
    },
    async listPending(deviceId, hash) {
      assert.ok(auth(deviceId, hash));
      return [...operations.values()].filter(operation => operation.deviceId === deviceId && operation.status === 'queued').map(clone);
    },
    async updateOperation(trusted, deviceId, operationId, revision, state, nextState, result, error, envelope) {
      const current = await repo.getOperation(trusted, deviceId, operationId); assert.ok(current);
      assert.equal(current.revision, revision); assert.equal(current.status, state);
      const next = { ...current, revision: revision + 1, status: nextState, updatedAt: new Date().toISOString(),
        ...(result === undefined ? {} : { result: clone(result) }), ...(error === undefined ? {} : { error: clone(error) }),
        ...(envelope === undefined ? {} : { envelope: clone(envelope) }) };
      operations.set(key(deviceId, operationId), next); return clone(next);
    },
    async listEffects(trusted, submissionId) {
      return [...operations.values()].filter(operation => operation.userId === trusted.userId &&
        operation.productId === trusted.productId && operation.submissionId === submissionId).map(clone);
    },
  };
  return { repo, devices, operations, credentials, tokenHashes };
}

function runtimeFixture(client) {
  const record = { id: 'bridge-admission', ...actor, conversationId: 'bridge-chat', submissionId: 'bridge-submission',
    generation: 'bridge-runtime-generation', model: 'bridge-test-model', selectedAccountId: 'bridge-account',
    idempotencyKey: 'bridge-turn', message: 'Work with my approved local project.', status: 'running',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), grant: { capabilities: runtimeCapabilities } };
  const records = new Map();
  const store = { scope: { ...actor, generation: record.generation },
    async readRecord(conversationId, key) { assert.equal(conversationId, record.conversationId); return clone(records.get(key)); },
    async updateRecord(conversationId, key, update) {
      assert.equal(conversationId, record.conversationId);
      const next = await update(clone(records.get(key))); records.set(key, clone(next)); return next;
    } };
  const tools = api.createPraxaLocalDeviceTools({ record, client, store, signal: new AbortController().signal,
    authority: { async assertCurrent(current) { assert.equal(current, record); } },
    runEffect: (_signal, execute) => execute() });
  return { record, tools, tool(name) { const found = tools.find(tool => tool.name === name); assert.ok(found, name); return found; } };
}

async function bridgeFixture(t, transport = 'cloudflare-tunnel') {
  const directory = await mkdtemp(join(tmpdir(), 'praxa-local-bridge-integration-'));
  const rootPath = join(directory, 'approved');
  const stateDir = join(directory, 'state');
  await mkdir(rootPath); await mkdir(stateDir);
  const memory = memoryRepository();
  const env = { PRAXA_LOCAL_DEVICE_CREDENTIAL_KEY: Buffer.alloc(32, 7).toString('base64url'),
    PRAXA_LOCAL_BRIDGE_DOMAIN: 'devices.praxa.example' };
  const state = { helper: undefined, calls: [], helperCalls: [], transportCalls: [], loseResponse: false,
    resultAcknowledgementsLost: 0, gatewayDisconnected: false };
  let service;
  const client = {
    async call(family, operation, input) {
      assert.equal(family, 'local'); state.calls.push({ operation, input: clone(input) });
      if (operation === 'list') return service.list(actor);
      if (operation === 'effects') return service.listEffects(actor, input.submissionId);
      if (operation === 'execute') return service.execute(actor, input.deviceId, input);
      if (operation === 'get') return service.getOperation(actor, input.deviceId, input.operationId);
      if (operation === 'reconcile') return service.reconcile(actor, input.deviceId, input.operationId);
      if (operation === 'cancel') return service.cancel(actor, input.deviceId, input.operationId);
      assert.fail(`Unexpected local gateway operation ${operation}`);
    },
  };
  const runtime = runtimeFixture(client);
  const gatewayFetch = async (input, init = {}) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    assert.equal(url.origin, 'https://paired-computer.devices.praxa.example');
    assert.equal(url.pathname, '/operations');
    assert.equal(request.headers.get('cf-access-client-id'), 'test-access-client');
    assert.equal(request.headers.get('cf-access-client-secret'), 'test-access-secret');
    const envelope = await request.json();
    assert.equal(await api.verifyLocalBridgeEnvelope(envelope, paired.signingSecret), true);
    assert.equal(envelope.userId, actor.userId);
    state.transportCalls.push({ envelope: clone(envelope), headers: request.headers });
    const response = await fetch(`${state.helper.url}/operations`, {
      method: request.method, headers: request.headers, body: JSON.stringify(envelope), signal: request.signal,
    });
    if (state.loseResponse && !request.headers.has('x-praxa-reconcile') && !request.headers.has('x-praxa-local-reconcile')) {
      state.loseResponse = false;
      await response.text();
      throw new Error('The helper finished; its response was lost in transit.');
    }
    return response;
  };
  service = api.createLocalDeviceService(env, { repository: memory.repo, fetcher: gatewayFetch,
    reauthorize: async trusted => ({ ...trusted, capabilities: runtimeCapabilities,
      models: [runtime.record.model], allowedAccountIds: ['bridge-account'] }),
    authority: {
      async getConversation(trusted, id) {
        return trusted.userId === actor.userId && trusted.productId === actor.productId && id === runtime.record.conversationId
          ? { id, ...actor, state: 'active', createdAt: runtime.record.createdAt, updatedAt: runtime.record.updatedAt } : null;
      },
      async getSubmission(trusted, id) {
        return trusted.userId === actor.userId && trusted.productId === actor.productId && id === runtime.record.submissionId
          ? { ...runtime.record, id } : null;
      },
    } });
  // Pair through the actual service. The fixture then supplies the tunnel routing
  // metadata that provisioning would save; Cloudflare management is tested elsewhere.
  const paired = await service.pair(actor, { label: 'Integration computer', platform: process.platform,
    roots: [{ id: 'documents', label: 'Approved Documents' }], capabilities, browserOrigins: [],
    backgroundEnabled: true, transport: 'outbound' });
  let device = paired.device;
  if (transport === 'cloudflare-tunnel') {
    device = { ...device, state: 'online', transport, lastSeenAt: new Date().toISOString() };
    memory.devices.set(device.id, clone(device));
    memory.credentials.set(device.id, await api.sealLocalDeviceCredentials(env, actor, device.id,
      { signingSecret: paired.signingSecret, cloudflare: { tunnelId: 'integration-tunnel',
        hostname: 'paired-computer.devices.praxa.example', serviceTokenClientId: 'test-access-client',
        serviceTokenClientSecret: 'test-access-secret' } }));
  }
  const helperFetch = async (input, init = {}) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    assert.equal(url.origin, 'https://gateway.praxa.example');
    assert.equal(request.headers.get('authorization'), `Bearer ${paired.deviceToken}`);
    const match = /^\/api\/local-device\/([^/]+)\/(poll|heartbeat|results)$/.exec(url.pathname);
    assert.ok(match); assert.equal(decodeURIComponent(match[1]), device.id);
    state.helperCalls.push(match[2]);
    if (state.gatewayDisconnected) return Response.json({ error: 'temporarily disconnected' }, { status: 503 });
    const body = await request.json();
    let value;
    if (match[2] === 'poll') value = await service.poll(device.id, paired.deviceToken);
    if (match[2] === 'heartbeat') value = { device: await service.heartbeat(device.id, paired.deviceToken, body) };
    if (match[2] === 'results') {
      value = await service.results(device.id, paired.deviceToken, body);
      if (state.resultAcknowledgementsLost > 0) {
        state.resultAcknowledgementsLost--;
        return Response.json({ error: 'Acknowledgement lost after save' }, { status: 503 });
      }
    }
    return Response.json(value);
  };
  const start = async (outbound = false) => {
    const roots = [{ id: 'documents', label: 'Approved Documents', path: rootPath }];
    state.helper = await api.startLocalBridgeHelper({ device, deviceToken: paired.deviceToken,
      signingSecret: paired.signingSecret, roots,
      stateDir, port: 0, apiUrl: outbound ? 'https://gateway.praxa.example' : '', productId: actor.productId,
      fetch: helperFetch, pollIntervalMs: 25, heartbeatIntervalMs: 40,
      getConfiguration: async () => ({ device: clone(memory.devices.get(device.id)), roots }) });
    return state.helper;
  };
  t.after(async () => { await state.helper?.stop(); await rm(directory, { recursive: true, force: true }); });
  const invoke = async (name, input, id) => {
    const result = await runtime.tool(name).execute({ deviceId: device.id, rootId: 'documents', ...input },
      id, new AbortController().signal);
    return result;
  };
  return { ...memory, env, state, service, runtime, paired, device, directory, rootPath, stateDir, start, invoke };
}

async function completed(fixture, name, input, id) {
  const result = await fixture.invoke(name, input, id);
  assert.notEqual(result.isError, true, JSON.stringify(result));
  assert.equal(result.structuredContent.status, 'completed');
  return result.structuredContent;
}

async function eventually(observe, expected, description) {
  const deadline = Date.now() + 5_000;
  let latest;
  while (Date.now() < deadline) {
    latest = await observe();
    if (expected(latest)) return latest;
    await new Promise(resolveDelay => setTimeout(resolveDelay, 20));
  }
  assert.fail(`${description}: ${JSON.stringify(latest)}`);
}

test('admitted runtime tools cross the signed gateway and loopback helper to edit a file and publish a verified project', async t => {
  const f = await bridgeFixture(t);
  await f.start();
  const original = 'Original document.\n';
  await writeFile(join(f.rootPath, 'report.txt'), original);
  const read = await completed(f, 'praxa_local_files_read', { path: 'report.txt' }, 'read-report');
  assert.equal(Buffer.from(read.result.contentBase64, 'base64').toString(), original);
  assert.equal(read.result.sha256, sha256(original));

  const updated = 'Updated document.\n';
  await completed(f, 'praxa_local_files_write', { path: 'report.txt', expectedSha256: read.result.sha256,
    contentBase64: Buffer.from(updated).toString('base64') }, 'write-report');
  assert.equal(await readFile(join(f.rootPath, 'report.txt'), 'utf8'), updated);

  const patch = '--- a/report.txt\n+++ b/report.txt\n@@ -1 +1 @@\n-Updated document.\n+Patched document.\n';
  await completed(f, 'praxa_local_files_apply_patch', { path: 'report.txt', expectedSha256: sha256(updated), patch }, 'patch-report');
  assert.equal(await readFile(join(f.rootPath, 'report.txt'), 'utf8'), 'Patched document.\n');

  const projectFiles = { 'README.md': Buffer.from('# Local project\n'), 'src/index.js': Buffer.from('export const answer = 42;\n') };
  const files = Object.entries(projectFiles).map(([path, bytes]) => ({ path, size: bytes.length, sha256: sha256(bytes) }));
  await completed(f, 'praxa_local_project_stage', { path: 'my-project', transferId: 'transfer-one', files }, 'stage-project');
  await assert.rejects(readFile(join(f.rootPath, 'my-project', 'README.md')), error => error.code === 'ENOENT');
  for (const [index, [path, bytes]] of Object.entries(projectFiles).entries()) {
    await completed(f, 'praxa_local_project_chunk', { transferId: 'transfer-one', path, offset: 0,
      contentBase64: bytes.toString('base64') }, `project-chunk-${index}`);
  }
  const committed = await completed(f, 'praxa_local_project_commit', { transferId: 'transfer-one' }, 'commit-project');
  for (const [path, bytes] of Object.entries(projectFiles)) {
    assert.deepEqual(await readFile(join(f.rootPath, 'my-project', path)), bytes);
  }
  const manifest = await completed(f, 'praxa_local_project_manifest', { path: 'my-project' }, 'project-manifest');
  assert.deepEqual(manifest.result.files.map(({ path, size, sha256 }) => ({ path, size, sha256 })), files);
  assert.equal(committed.status, 'completed');
  assert.ok(f.state.transportCalls.length >= 8);
  assert.ok(f.state.transportCalls.every(call => call.envelope.userId === actor.userId &&
    call.envelope.deviceId === f.device.id && call.envelope.conversationId === f.runtime.record.conversationId));
});

test('a lost response reconciles the exact saved operation and survives helper restart without repeating the write', async t => {
  const f = await bridgeFixture(t);
  await f.start();
  f.state.loseResponse = true;
  const bytes = Buffer.from('First effect.\n');
  const input = { path: 'only-once.txt', contentBase64: bytes.toString('base64') };
  await assert.rejects(f.invoke('praxa_local_files_write', input, 'lost-write'),
    error => error.code === 'praxa_local_outcome_unknown');
  assert.equal(await readFile(join(f.rootPath, input.path), 'utf8'), bytes.toString());
  assert.equal(f.state.calls.filter(call => call.operation === 'execute').length, 1);
  await writeFile(join(f.rootPath, input.path), 'A later user edit.\n');
  const replay = await completed(f, 'praxa_local_files_write', input, 'lost-write');
  assert.equal(replay.operationId, api.localDeviceOperationId(f.runtime.record, 'lost-write'));
  assert.equal(await readFile(join(f.rootPath, input.path), 'utf8'), 'A later user edit.\n');
  assert.equal(f.state.calls.filter(call => call.operation === 'execute').length, 1);

  const originalEnvelope = f.state.transportCalls[0].envelope;
  await f.state.helper.stop();
  await f.start();
  const duplicate = await fetch(`${f.state.helper.url}/operations`, { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(originalEnvelope) });
  assert.equal(duplicate.status, 200);
  assert.equal((await duplicate.json()).status, 'completed');
  assert.equal(await readFile(join(f.rootPath, input.path), 'utf8'), 'A later user edit.\n');
});

test('an offline write queues and the authenticated outbound helper reconnects and retries result acknowledgement only', async t => {
  const f = await bridgeFixture(t, 'outbound');
  const input = { path: 'queued.txt', contentBase64: Buffer.from('Queued then delivered.\n').toString('base64') };
  const queued = await f.invoke('praxa_local_files_write', input, 'queued-write');
  assert.equal(queued.structuredContent.status, 'queued');
  await assert.rejects(readFile(join(f.rootPath, input.path)), error => error.code === 'ENOENT');

  f.state.gatewayDisconnected = true;
  f.state.resultAcknowledgementsLost = 1;
  await f.start(true);
  f.state.gatewayDisconnected = false;
  const receipt = await eventually(() => f.service.getOperation(actor, f.device.id, queued.structuredContent.operationId),
    value => value?.status === 'completed', 'Queued operation should complete after the helper reconnects');
  assert.equal(receipt.operationId, queued.structuredContent.operationId);
  assert.equal(await readFile(join(f.rootPath, input.path), 'utf8'), 'Queued then delivered.\n');
  assert.equal(f.state.calls.filter(call => call.operation === 'execute').length, 1);
  await writeFile(join(f.rootPath, input.path), 'User edit after delivery.\n');
  await eventually(() => f.state.helperCalls.filter(action => action === 'results').length, value => value >= 2,
    'A saved result should be acknowledged again after the first acknowledgement is lost');
  const observed = await completed(f, 'praxa_local_files_write', input, 'queued-write');
  assert.equal(observed.operationId, queued.structuredContent.operationId);
  assert.equal(await readFile(join(f.rootPath, input.path), 'utf8'), 'User edit after delivery.\n');
});

test('the gateway and helper deny foreign accounts, expired grants and revoked computer identities before file access', async t => {
  const f = await bridgeFixture(t);
  await f.start();
  const timestamp = new Date().toISOString();
  const request = { deviceId: f.device.id, operationId: 'denied-file', idempotencyKey: 'denied-file',
    conversationId: f.runtime.record.conversationId, submissionId: f.runtime.record.submissionId,
    action: 'files.write', arguments: { rootId: 'documents', path: 'must-not-exist.txt', contentBase64: 'SGVsbG8=' } };
  await assert.rejects(f.service.execute({ ...actor, userId: 'another-user' }, f.device.id, request));
  await assert.rejects(f.service.execute(actor, f.device.id, { ...request,
    grant: { expiresAt: new Date(Date.now() - 1_000).toISOString(), rootIds: ['documents'] } }));
  const unsigned = { version: 1, operationId: request.operationId, userId: actor.userId, deviceId: f.device.id,
    generation: f.device.generation, conversationId: f.runtime.record.conversationId, action: request.action,
    arguments: request.arguments, issuedAt: timestamp, expiresAt: new Date(Date.now() + 60_000).toISOString() };
  unsigned.grant = { expiresAt: unsigned.expiresAt, rootIds: ['documents'] };
  const expiredAt = new Date(Date.now() - 1_000).toISOString();
  for (const envelope of [
    await api.signLocalBridgeEnvelope({ ...unsigned, userId: 'another-user' }, f.paired.signingSecret),
    await api.signLocalBridgeEnvelope({ ...unsigned, issuedAt: new Date(Date.now() - 2_000).toISOString(),
      expiresAt: expiredAt, grant: { ...unsigned.grant, expiresAt: expiredAt } }, f.paired.signingSecret),
    await api.signLocalBridgeEnvelope({ ...unsigned, generation: f.device.generation + 1 }, f.paired.signingSecret),
  ]) {
    const response = await fetch(`${f.state.helper.url}/operations`, { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(envelope) });
    assert.equal(response.status, 403);
  }
  // This test supplies a routed origin rather than creating Cloudflare resources.
  // Revocation itself is real; provider cleanup belongs to the provider tests.
  f.credentials.set(f.device.id, await api.sealLocalDeviceCredentials(f.env, actor, f.device.id,
    { signingSecret: f.paired.signingSecret }));
  await f.service.revoke(actor, f.device.id);
  await assert.rejects(f.service.execute(actor, f.device.id, request));
  await assert.rejects(readFile(join(f.rootPath, request.arguments.path)), error => error.code === 'ENOENT');
});
