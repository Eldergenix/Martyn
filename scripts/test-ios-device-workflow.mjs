import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

// Explicit real-API workflow. No fake actor, grants, database, envelopes or input.
// The caller supplies a genuine account token on stdin and runs the existing XCTest fixture.
const root = fileURLToPath(new URL('../', import.meta.url));
const terminal = new Set(['completed', 'failed', 'cancelled', 'outcome_unknown']);
const safeCode = value => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,100}$/.test(value) ? value : 'workflow_failed';

function configuration(argv) {
  const flags = new Map();
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index], value = argv[index + 1];
    if (!['--api-url', '--product-id', '--session', '--output', '--conversation-id'].includes(key) || !value || flags.has(key)) {
      throw new Error('Supply --api-url, --product-id, --session, --output and optional --conversation-id.');
    }
    flags.set(key, value);
  }
  const api = new URL(flags.get('--api-url'));
  if (api.username || api.password || api.search || api.hash || api.pathname !== '/' ||
      api.protocol !== 'https:' && !(api.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(api.hostname))) {
    throw new Error('The workflow needs an HTTPS gateway origin or loopback development handler.');
  }
  const productId = flags.get('--product-id'), sessionPath = flags.get('--session'), output = flags.get('--output');
  if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(productId ?? '') || !sessionPath || !output || !isAbsolute(sessionPath) || !isAbsolute(output)) {
    throw new Error('Supply a product ID and absolute simulator-session/output paths.');
  }
  return { apiUrl: api.origin, productId, sessionPath, output, conversationId: flags.get('--conversation-id') };
}

async function credentials() {
  const chunks = []; let size = 0;
  try {
    for await (const chunk of process.stdin) {
      size += chunk.length;
      if (size > 65_536) throw new Error('Credential input exceeds the limit.');
      chunks.push(chunk);
    }
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || Object.keys(value).some(key => key !== 'accessToken') || typeof value.accessToken !== 'string' ||
        !value.accessToken || value.accessToken.length > 32_768 || /[\x00-\x20\x7f]/.test(value.accessToken)) {
      throw new Error('Supply only a genuine account accessToken on stdin.');
    }
    return value.accessToken;
  } catch { throw new Error('Credential input is invalid.'); }
  finally { for (const chunk of chunks) chunk.fill(0); }
}

async function modules() {
  const sdk = fileURLToPath(import.meta.resolve('@praxa/sdk'));
  const contracts = fileURLToPath(import.meta.resolve('@praxa/sdk/contracts'));
  const owner = join(root, 'source/electron-main/local-bridge');
  const contents = [
    `export { createPraxaClient, parseLocalDeviceScreenshot } from ${JSON.stringify(sdk)};`,
    `export { IOSDeviceClient, parseIOSDeviceConnection } from ${JSON.stringify(join(owner, 'ios-transport.ts'))};`,
    `export { createIOSLocalBridgeExecutor } from ${JSON.stringify(join(owner, 'ios-executor.ts'))};`,
    `export { startLocalBridgeHelper } from ${JSON.stringify(join(owner, 'helper.ts'))};`,
    `export { executeLocalBridgeAction } from ${JSON.stringify(join(owner, 'executor.ts'))};`,
  ].join('\n');
  const compiled = await build({ stdin: { contents, resolveDir: root, loader: 'ts' }, bundle: true,
    write: false, format: 'esm', platform: 'node', target: 'node22', logLevel: 'silent',
    alias: { '@praxa/sdk': sdk, '@praxa/sdk/contracts': contracts } });
  return import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`);
}

function workflow(options, sdk, bridge, pairing, conversation, signal, summary) {
  const requests = new Map();
  const requestOptions = () => ({ signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]) });
  const record = value => {
    const previous = summary.operations.find(entry => entry.operationId === value.operationId);
    const row = { operationId: value.operationId, action: requests.get(value.operationId)?.action, status: value.status,
      ...(value.error ? { errorCode: safeCode(value.error.code) } : {}) };
    if (previous) Object.assign(previous, row); else summary.operations.push(row);
  };
  async function completed(initial) {
    let receipt = initial;
    record(receipt);
    const deadline = Date.now() + 55_000;
    while (!terminal.has(receipt.status) && Date.now() < deadline) {
      await delay(300, undefined, { signal });
      receipt = await sdk.localDevices.operation(pairing.device.id, receipt.operationId, requestOptions());
    }
    record(receipt);
    if (receipt.status !== 'completed') {
      throw Object.assign(new Error('The workflow stopped at an incomplete operation.'), {
        code: safeCode(receipt.error?.code ?? receipt.status), operationId: receipt.operationId });
    }
    return receipt;
  }
  async function execute(action, args = {}, name = action.replace('device.', '')) {
    signal.throwIfAborted();
    const operationId = `ioswf-${summary.runId}-${name}`;
    const request = { version: 1, operationId, idempotencyKey: operationId, deviceId: pairing.device.id,
      conversationId: conversation.id, action, arguments: args,
      grant: { expiresAt: new Date(Date.now() + 55_000).toISOString() } };
    requests.set(operationId, request);
    summary.lastRequestedOperationId = operationId;
    let receipt;
    try { receipt = await sdk.localDevices.execute(pairing.device.id, request, requestOptions()); }
    catch (error) {
      // A lost admission reply is observed by its original ID, never resubmitted.
      if (Number.isInteger(error?.status) && error.status < 500) throw error;
      receipt = await sdk.localDevices.reconcile(pairing.device.id, operationId, requestOptions());
    }
    return completed(receipt);
  }
  async function capture(name) {
    const receipt = await execute('device.screenshot', {}, name);
    const frame = bridge.parseLocalDeviceScreenshot(receipt.result);
    const bytes = Buffer.from(frame.contentBase64, 'base64');
    const filename = `${name}.${frame.mimeType === 'image/jpeg' ? 'jpg' : 'png'}`;
    await writeFile(join(options.output, filename), bytes, { mode: 0o600 });
    summary.frames.push({ filename, frameId: frame.frameId, width: frame.width, height: frame.height,
      capturedAt: frame.capturedAt, sha256: createHash('sha256').update(bytes).digest('hex') });
    return frame;
  }
  async function repeatAndReconcile(original) {
    const before = summary.helperCalls.length;
    const duplicate = await sdk.localDevices.execute(pairing.device.id, requests.get(original.operationId), requestOptions());
    const reconciled = await sdk.localDevices.reconcile(pairing.device.id, original.operationId, requestOptions());
    assert.deepEqual(duplicate, original, 'Duplicate must return the original persisted result.');
    assert.deepEqual(reconciled, original, 'Reconciliation must return the original persisted result.');
    assert.equal(summary.helperCalls.length, before, 'Receipt observation must not run input again.');
    assert.equal(summary.helperCalls.filter(entry => entry.operationId === original.operationId).length, 1);
    summary.duplicateAndReconcile = { operationId: original.operationId, duplicatePreserved: true, reconcilePreserved: true, executions: 1 };
  }
  return { execute, capture, repeatAndReconcile };
}

async function runSteps(flow) {
  const status = await flow.execute('device.status');
  assert.equal(status.result.executor, 'simulator-xctest', 'This runner only controls the explicit simulator fixture.');
  assert.equal(status.result.applicationBundleId, 'ai.praxa.device-automation.fixture');
  const initial = await flow.capture('before');
  const counter = await flow.execute('device.tap', { frameId: initial.frameId, x: 0.5, y: 0.3 }, 'counter-tap');
  const tapped = await flow.capture('tapped');
  await flow.execute('device.swipe', { frameId: tapped.frameId, startX: 0.5, startY: 0.81,
    endX: 0.5, endY: 0.67, durationMs: 400 });
  const swiped = await flow.capture('swiped');
  await flow.execute('device.tap', { frameId: swiped.frameId, x: 0.5, y: 0.45 }, 'focus-input');
  await flow.execute('device.type_text', { text: 'Praxa simulator 42' });
  await flow.capture('typed');
  await flow.repeatAndReconcile(counter);
  await flow.execute('device.stop');
}

async function main() {
  const options = configuration(process.argv.slice(2));
  let accessToken = await credentials();
  const bridge = await modules();
  const session = JSON.parse(await readFile(options.sessionPath, 'utf8'));
  // The fixture only listens on the current simulator host. Never use a physical phone here.
  const ios = bridge.parseIOSDeviceConnection({ host: '127.0.0.1', port: session.port,
    sessionId: session.sessionId, secretBase64: session.secretBase64 });
  await mkdir(options.output, { recursive: true, mode: 0o700 });
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 210_000);
  const abort = () => controller.abort();
  process.once('SIGINT', abort); process.once('SIGTERM', abort);
  const requestOptions = () => ({ signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]) });
  const sdk = bridge.createPraxaClient({ baseUrl: options.apiUrl, productId: options.productId, getAccessToken: async () => accessToken });
  const summary = { runId: randomUUID(), status: 'running', apiOrigin: options.apiUrl, productId: options.productId,
    proofScope: 'authenticated SDK/API -> signed outbound helper -> actual simulator TLS/XCTest',
    modelExecuted: false, fixtureAssertions: 'Read the matching XCTest result; this script does not replace UI assertions.',
    frames: [], operations: [], helperCalls: [], cleanup: {} };
  let pairing, helper, client, stage = 'conversation', failure;
  try {
    const conversation = options.conversationId ? await sdk.conversations.get(options.conversationId, requestOptions()) :
      await sdk.conversations.create({ title: 'iOS simulator automation workflow', idempotencyKey: `ioswf-${summary.runId}` }, requestOptions());
    summary.conversationId = conversation.id;
    summary.createdConversation = !options.conversationId;
    stage = 'pair';
    pairing = await sdk.localDevices.pair({ label: `Simulator workflow ${summary.runId.slice(0, 8)}`, platform: 'ios',
      roots: [], capabilities: ['screen.read', 'input.act'], browserOrigins: [], backgroundEnabled: false, transport: 'outbound' },
      { signal: AbortSignal.timeout(30_000) });
    summary.deviceId = pairing.device.id;
    assert.equal(pairing.device.userId, conversation.userId);
    assert.equal(conversation.productId, options.productId);
    assert.equal(pairing.device.platform, 'ios');
    assert.deepEqual([...pairing.device.capabilities].sort(), ['input.act', 'screen.read']);
    controller.signal.throwIfAborted();
    stage = 'signed-relay';
    client = new bridge.IOSDeviceClient(ios);
    const adapter = bridge.createIOSLocalBridgeExecutor(client);
    helper = await bridge.startLocalBridgeHelper({ device: pairing.device, deviceToken: pairing.deviceToken,
      signingSecret: pairing.signingSecret, apiUrl: options.apiUrl, productId: options.productId, roots: [],
      stateDir: join(options.output, 'journal', pairing.device.id), port: 0, ios: adapter, signal: controller.signal,
      pollIntervalMs: 300, heartbeatIntervalMs: 1000, onRetired: () => client.close(),
      execute: async (envelope, executionOptions) => {
        summary.helperCalls.push({ operationId: envelope.operationId, action: envelope.action });
        return bridge.executeLocalBridgeAction(envelope, executionOptions);
      } });
    stage = 'simulator-workflow';
    await runSteps(workflow(options, sdk, bridge, pairing, conversation, controller.signal, summary));
    summary.status = 'completed';
  } catch (error) {
    failure = error; summary.status = 'failed';
    summary.error = { stage, code: safeCode(error?.code), ...(Number.isInteger(error?.status) ? { httpStatus: error.status } : {}) };
  } finally {
    clearTimeout(timer); process.off('SIGINT', abort); process.off('SIGTERM', abort);
    client?.close();
    if (helper) {
      try { await helper.stop(); summary.cleanup.helperStopped = true; }
      catch { summary.cleanup.helperStopped = false; }
    }
    if (pairing) {
      try { await sdk.localDevices.revoke(pairing.device.id, { signal: AbortSignal.timeout(15_000) }); summary.cleanup.deviceRevoked = true; }
      catch { summary.cleanup.deviceRevoked = false; }
    }
    accessToken = '';
    if (summary.cleanup.helperStopped === false || summary.cleanup.deviceRevoked === false) summary.status = 'failed';
    await writeFile(join(options.output, 'workflow-result.json'), JSON.stringify(summary, null, 2), { mode: 0o600 });
    process.stdout.write(`${JSON.stringify(summary)}\n`);
  }
  if (failure || summary.status !== 'completed') process.exitCode = 1;
}

void main().catch(error => {
  // Never render credential JSON, response bodies, keys or raw error messages.
  process.stderr.write(`${JSON.stringify({ status: 'failed', stage: 'setup', code: safeCode(error?.code) })}\n`);
  process.exitCode = 1;
});
