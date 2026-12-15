import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse as parseEnv } from 'dotenv';
import { build } from 'esbuild';
import { createInterface } from 'node:readline/promises';

// A manual, live harness step for the disposable named-tunnel fixture. Its
// caller owns the synthetic account, product/grant, pairing, helper and cleanup.
// No conversation, admission, envelope or tool receipt is inserted by this step.
// It uses the ordinary SDK submission and observation paths exclusively.
export async function verifyDeployedLocalBridgeHarness({
  client, userId, productId, deviceId, rootId = 'approved', approvedRoot,
  model = 'gpt-6-luna', signal, readAdmission, readOperations, getExecutorCalls,
  progress = () => {}, onAdmission = () => {}, readNativeProof, transport = 'cloudflare-tunnel',
}) {
  assert.match(userId, /^[0-9a-f-]{36}$/u);
  assert.match(productId, /^bridge-(?:live|harness)-[0-9a-f-]{36}$/u,
    'The harness verifier requires a dedicated synthetic fixture product.');
  assert.equal(typeof readAdmission, 'function');
  assert.equal(typeof readOperations, 'function');
  assert.equal(typeof getExecutorCalls, 'function');
  const before = getExecutorCalls();
  const marker = randomUUID();
  const path = `harness-${marker}.txt`;
  const content = `Praxa normal E2B harness local document verification ${marker}\n`;
  const contentBase64 = Buffer.from(content).toString('base64');
  const sha256 = createHash('sha256').update(content).digest('hex');
  const idempotencyKey = `bridge-harness-${marker}`;
  let conversation;
  let submission;
  let stage = 'catalog';
  try {
    const models = await client.models.list({ signal });
    assert.ok(models.some(item => item.id === model), 'The deployed API must authorize the exact requested model.');
    stage = 'conversation';
    conversation = await client.conversations.create({ title: 'Disposable Local Bridge harness verification',
      idempotencyKey: `conversation-${marker}` }, { signal });
    assert.equal(conversation.userId, userId);
    assert.equal(conversation.productId, productId);
    const message = [
      'This is an authorized bounded local-document verification on a disposable paired computer.',
      'Use these three document tools sequentially, exactly once each:',
      '1. Call praxa_local_devices with {} and confirm the paired device and approved root below are present.',
      `2. Call praxa_local_files_write with ${JSON.stringify({ deviceId, rootId, path, contentBase64 })}.`,
      ...(transport === 'outbound' ? [
        `The outbound connection may return queued. If needed, use praxa_local_operation with {"deviceId":${JSON.stringify(deviceId)},"operationId":"the exact original receipt ID","action":"get"} to observe that original operation until completed.`,
        'At most five such read-only observations total are allowed. Never repeat an execution tool to observe its result.',
      ] : []),
      `3. After the write completed, call praxa_local_files_read with ${JSON.stringify({ deviceId, rootId, path })}. If queued, observe that original read operation until completed.`,
      `Expected read SHA-256: ${sha256}.`,
      'Do not use shell, browser, connectors, delegation, or another file path. Do not retry a write whose outcome is uncertain.',
      'If any step is blocked, explain the failure and stop. Do not invent receipts or hashes.',
      `After confirmed success return one JSON object with marker ${JSON.stringify(marker)}, sha256, writeOperationId and readOperationId from the actual tool receipts.`,
    ].join('\n');
    stage = 'normal_admission';
    // This is the sole admission POST. Observation and receipt reads never retry it.
    submission = await client.conversations.submit(conversation.id, { model, message, idempotencyKey }, { signal });
    assert.equal(submission.conversationId, conversation.id);
    assert.equal(submission.model, model);
    assert.equal(submission.idempotencyKey, idempotencyKey);
    onAdmission({ conversationId: conversation.id, submissionId: submission.id, idempotencyKey });
    progress({ stage: 'normal_harness_admitted', status: submission.status });
    stage = 'normal_observation';
    const started = new Map();
    const completed = new Map();
    let terminal;
    let deltas = '';
    for await (const event of client.submissions.observe(submission.id, {
      signal, reconnect: { maxAttempts: 2, delayMs: 750 },
    })) {
      assert.equal(event.submissionId, submission.id);
      if (event.type === 'tool.started' || event.type === 'tool.completed') {
        const name = String(event.data.toolName ?? '').replace(/^mcp__praxa__/, '');
        const id = event.data.toolCallId;
        assert.equal(typeof id, 'string', 'Every observed native tool needs its actual call identity.');
        assert.equal(event.data.toolIdentityKnown, true, 'A proposed name alone cannot prove native tool execution.');
        assert.notEqual(event.data.nativeFailed, true, 'The actual native tool must complete without a failure classification.');
        assert.ok(['praxa_local_devices', 'praxa_local_files_write', 'praxa_local_files_read',
          ...(transport === 'outbound' ? ['praxa_local_operation'] : [])].includes(name),
          'The bounded harness submission may use only document tools and original receipt observation.');
        const target = event.type === 'tool.started' ? started : completed;
        if (target.has(id)) assert.equal(target.get(id), name);
        else target.set(id, name);
        progress({ stage: event.type, toolName: name });
      }
      if (event.type === 'message.delta' && typeof event.data.delta === 'string') deltas += event.data.delta;
      if (event.type === 'approval.required' || event.type === 'interaction.required') {
        throw new Error('The disposable document grant unexpectedly requires additional human authority.');
      }
      if (event.type.startsWith('submission.')) terminal = event;
    }
    assert.equal(terminal?.type, 'submission.completed', 'Normal harness execution must settle successfully.');
    const documentCalls = [...started].filter(([, name]) => name !== 'praxa_local_operation');
    assert.equal(documentCalls.length, 3, 'The three document tools must each execute once.');
    assert.ok(started.size <= (transport === 'outbound' ? 8 : 3), 'Receipt observation must stay bounded.');
    assert.equal(completed.size, started.size, 'Every native tool must have a durable completion event.');
    assert.deepEqual([...completed], [...started], 'Native tool completions must preserve call identity and ordering.');
    assert.deepEqual(documentCalls.map(([, name]) => name), ['praxa_local_devices', 'praxa_local_files_write', 'praxa_local_files_read']);

    stage = 'native_and_gateway_binding';
    const admission = await readAdmission(submission.id);
    assert.equal(admission.user_id, userId);
    assert.equal(admission.product_id, productId);
    assert.equal(admission.conversation_id, conversation.id);
    assert.equal(admission.idempotency_key, idempotencyKey);
    assert.equal(admission.model, model);
    assert.equal(admission.status, 'completed');
    assert.equal(typeof admission.generation, 'string');
    for (const capability of ['computer.use', 'computer.read', 'computer.files']) {
      assert.ok(admission.grant.capabilities.includes(capability), 'The normal admission must retain its real document authority.');
    }
    const binding = { userId, productId, conversationId: conversation.id, submissionId: submission.id,
      generation: admission.generation, model, idempotencyKey };
    const operationId = callId => `pl_${createHash('sha256')
      .update(JSON.stringify(['praxa-local-device-v1', binding, callId])).digest('hex')}`;
    const operations = await readOperations(submission.id);
    assert.equal(operations.length, 2, 'Only the admitted write and read may reach the device gateway.');
    const byAction = new Map(operations.map(item => [item.action, item]));
    for (const [toolName, action] of [['praxa_local_files_write', 'files.write'], ['praxa_local_files_read', 'files.read']]) {
      const callId = [...started].find(([, name]) => name === toolName)?.[0];
      const row = byAction.get(action);
      assert.ok(row, `The gateway must persist the actual ${action} receipt.`);
      assert.equal(row.user_id, userId);
      assert.equal(row.product_id, productId);
      assert.equal(row.device_id, deviceId);
      assert.equal(row.conversation_id, conversation.id);
      assert.equal(row.submission_id, submission.id);
      assert.equal(row.operation_id, operationId(callId), 'The gateway identity must derive from this actual native tool call.');
      assert.equal(row.idempotency_key, row.operation_id);
      assert.equal(row.status, 'completed');
      assert.equal(row.request.arguments.rootId, rootId);
      assert.equal(row.request.arguments.path, path);
      // The signed helper contract carries the operation ID. Its exact native
      // call/admission derivation above binds it to the stored submission.
      assert.equal(row.envelope.operationId, row.operation_id);
      assert.equal(row.envelope.conversationId, conversation.id);
      assert.equal(row.envelope.userId, userId);
      assert.equal(row.envelope.deviceId, deviceId);
      assert.equal(row.envelope.action, action);
      assert.equal(row.result.sha256, sha256);
    }
    assert.equal(Buffer.from(byAction.get('files.read').result.contentBase64, 'base64').toString('utf8'), content);
    const actual = await readFile(join(approvedRoot, path));
    assert.equal(actual.toString('utf8'), content);
    assert.equal(createHash('sha256').update(actual).digest('hex'), sha256);
    assert.equal(getExecutorCalls() - before, 2, 'The actual helper must execute exactly one write and one read.');
    if (readNativeProof) {
      const proof = await readNativeProof({ conversationId: conversation.id, submissionId: submission.id });
      assert.equal(proof.userId, userId);
      assert.equal(proof.productId, productId);
      assert.equal(proof.generation, admission.generation);
      assert.equal(proof.admission.status, 'completed');
      assert.deepEqual(proof.receipts.map(item => item.toolName), [...started.values()]);
      assert.ok(proof.receipts.every(item => item.classification === 'success'));
    }
    assert.ok(deltas.includes(marker) && deltas.includes(sha256), 'The observed assistant reply must use the actual verification identity and read hash.');
    const result = { status: 'passed', proof: 'deployed_harness_local_tool_admission',
      conversationId: conversation.id, submissionId: submission.id, idempotencyKey,
      generation: admission.generation, model, sha256, executorCalls: getExecutorCalls() - before,
      tools: [...started.values()], operationIds: operations.map(row => row.operation_id),
      liveE2B: true, normalAdmission: true, signedGateway: true, actualLocalFile: true };
    progress(result);
    return result;
  } catch (error) {
    // The owner fixture must reconcile/clean this exact submission before VM
    // disposal. An unknown outcome never authorizes submitting another turn.
    if (error && typeof error === 'object') error.bridgeHarness = { stage,
      ...(conversation ? { conversationId: conversation.id } : {}),
      ...(submission ? { submissionId: submission.id, idempotencyKey } : {}) };
    throw error;
  }
}

// Direct execution uses outbound transport to investigate only the deployed
// harness admission seam. The exported step also serves the named-tunnel test.
// All cloud and local resources belong to a newly created synthetic identity.
async function main() {
  const desktopRoot = fileURLToPath(new URL('../', import.meta.url));
  const platformRoot = process.env.PRAXA_PLATFORM_SOURCE ?? resolve(desktopRoot, '../../development/praxa-agent-platform');
  const configuration = { ...parseEnv(await readFile(process.env.PRAXA_LOCAL_BRIDGE_TEST_ENV
    ?? resolve(desktopRoot, '../../development/chat-template-main/.env'), 'utf8')), ...process.env };
  const apiOrigin = new URL(configuration.PRAXA_LOCAL_BRIDGE_TEST_API ?? 'https://agent.praxa.io').origin;
  const supabaseOrigin = new URL(configuration.SUPABASE_URL ?? configuration.NEXT_PUBLIC_SUPABASE_URL
    ?? configuration.EXPO_PUBLIC_SUPABASE_URL).origin;
  const serviceKey = configuration.SUPABASE_SERVICE_ROLE_KEY;
  const authKey = configuration.SUPABASE_ANON_KEY ?? configuration.NEXT_PUBLIC_SUPABASE_ANON_KEY
    ?? configuration.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? serviceKey;
  const managementToken = configuration.SUPABASE_ACCESS_TOKEN;
  const externalCleanup = configuration.PRAXA_LOCAL_BRIDGE_TEST_EXTERNAL_CLEANUP === '1';
  if (!serviceKey || !authKey) throw new Error('A private test configuration with Supabase administration credentials is required.');
  if (!managementToken && !externalCleanup) throw new Error('Automatic private-record cleanup requires SUPABASE_ACCESS_TOKEN, or explicit external connector cleanup mode.');
  const controller = new AbortController();
  const abort = () => controller.abort();
  process.once('SIGINT', abort);
  process.once('SIGTERM', abort);
  const timeout = setTimeout(abort, 420_000);
  const temporary = await mkdtemp(join(tmpdir(), 'praxa-harness-local-'));
  const productId = `bridge-harness-${randomUUID()}`;
  const email = `${productId}@example.invalid`;
  const password = randomBytes(32).toString('base64url');
  const progress = value => console.log(JSON.stringify(value));
  const safeCode = value => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,120}$/u.test(value) ? value : undefined;
  let userId;
  let accessToken;
  let factor;
  let pairing;
  let helper;
  let calls = 0;
  let productCreated = false;
  let admissionAttempted = false;
  let admitted;
  let failure;
  let stage = 'prerequisites';
  const projectRef = new URL(supabaseOrigin).hostname.split('.')[0];
  async function request(origin, path, { method = 'GET', headers = {}, body, cleanup = false } = {}) {
    const response = await fetch(`${origin}${path}`, { method, redirect: 'error', headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers,
    }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: cleanup ? AbortSignal.timeout(60_000) : AbortSignal.any([controller.signal, AbortSignal.timeout(120_000)]) });
    let value;
    const raw = await response.text();
    try { value = raw ? JSON.parse(raw) : undefined; }
    catch { throw new Error(`${stage}: non-JSON response (${response.status}).`); }
    if (!response.ok) throw new Error(`${stage}: request failed (${response.status}, ${safeCode(value?.error?.code ?? value?.code ?? value?.error_code) ?? 'request_failed'}).`);
    return { body: value, date: response.headers.get('date') };
  }
  const admin = (path, options = {}) => request(supabaseOrigin, path, { ...options,
    headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, ...options.headers } }).then(result => result.body);
  const auth = (path, body, cleanup = false) => request(supabaseOrigin, `/auth/v1${path}`, { method: 'POST', body, cleanup,
    headers: { apikey: authKey, ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}) } });
  const api = (path, options = {}) => request(apiOrigin, path, { ...options,
    headers: { authorization: `Bearer ${accessToken}`, 'x-praxa-product-id': productId, ...options.headers } }).then(result => result.body);
  const seed = (table, body) => admin(`/rest/v1/${table}`, { method: 'POST', headers: { prefer: 'return=minimal' }, body });
  async function verifyMfa(cleanup = false) {
    const challenge = await auth(`/factors/${encodeURIComponent(factor.id)}/challenge`, {}, cleanup);
    const parameters = new URL(factor.totp.uri);
    const period = Number(parameters.searchParams.get('period') ?? '30');
    const digits = Number(parameters.searchParams.get('digits') ?? '6');
    const algorithm = (parameters.searchParams.get('algorithm') ?? 'SHA1').toLowerCase();
    assert.equal(period, 30); assert.equal(digits, 6); assert.equal(algorithm, 'sha1');
    const secret = factor.totp.secret.replace(/=+$/u, '').toUpperCase();
    assert.match(secret, /^[A-Z2-7]+$/u);
    const bits = [...secret].map(character => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(character).toString(2).padStart(5, '0')).join('');
    const bytes = Buffer.from(bits.match(/.{8}/gu).map(byte => Number.parseInt(byte, 2)));
    const timestamp = Date.parse(challenge.date ?? '');
    assert.ok(Number.isFinite(timestamp), 'MFA code generation must use the authenticated server clock.');
    const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(timestamp / 1000 / period)));
    const mac = createHmac(algorithm, bytes).update(counter).digest();
    const offset = mac.at(-1) & 0xf;
    const code = String((mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits).padStart(digits, '0');
    const verified = (await auth(`/factors/${encodeURIComponent(factor.id)}/verify`, {
      challenge_id: challenge.body.id, code,
    }, cleanup)).body;
    assert.equal(typeof verified.access_token, 'string');
    assert.equal(verified.user.id, userId);
    accessToken = verified.access_token;
  }
  async function removeSyntheticPrivateRecords() {
    if (!userId) return;
    assert.match(userId, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u);
    assert.match(productId, /^bridge-harness-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u);
    if (externalCleanup) {
      progress({ stage: 'external_cleanup_required', projectRef, userId, productId,
        acknowledge: `synthetic_records_removed ${productId}` });
      const input = createInterface({ input: process.stdin });
      try { assert.equal((await input.question('', { signal: AbortSignal.timeout(60_000) })).trim(),
        `synthetic_records_removed ${productId}`, 'Only explicit acknowledgement permits synthetic private-record cleanup.'); }
      finally { input.close(); }
    } else {
      await request('https://api.supabase.com', `/v1/projects/${projectRef}/database/query`, { method: 'POST', cleanup: true,
        headers: { authorization: `Bearer ${managementToken}` }, body: {
          query: `delete from private.cdp_wallets w using auth.users u where w.user_id=u.id
            and u.id='${userId}'::uuid and u.email='${email}'
            and u.raw_user_meta_data->>'praxa_local_bridge_test'='true' returning true as synthetic_record_removed`,
        } });
    }
  }
  try {
    if (!externalCleanup) await request('https://api.supabase.com', `/v1/projects/${projectRef}/database/query`, {
      method: 'POST', headers: { authorization: `Bearer ${managementToken}` }, body: { query: 'select 1', read_only: true },
    });
    stage = 'source_helper';
    const bundle = join(temporary, 'helper.mjs');
    await build({ stdin: { contents: [
      `export { startLocalBridgeHelper } from ${JSON.stringify(join(desktopRoot, 'source/electron-main/local-bridge/helper.ts'))};`,
      `export { executeLocalBridgeAction } from ${JSON.stringify(join(desktopRoot, 'source/electron-main/local-bridge/executor.ts'))};`,
    ].join('\n'), resolveDir: desktopRoot, loader: 'ts' }, outfile: bundle, bundle: true, platform: 'node',
    format: 'esm', target: 'node22', alias: { '@praxa/sdk/contracts': join(platformRoot, 'packages/sdk/src/contracts/index.ts') }, logLevel: 'silent' });
    const { startLocalBridgeHelper, executeLocalBridgeAction } = await import(pathToFileURL(bundle).href);
    const { createPraxaClient } = await import(pathToFileURL(join(platformRoot, 'packages/sdk/dist/index.js')).href);
    stage = 'synthetic_authority';
    const createdUser = await admin('/auth/v1/admin/users', { method: 'POST', body: { email, password, email_confirm: true,
      user_metadata: { praxa_local_bridge_test: true, praxa_local_bridge_harness_test: true } } });
    userId = createdUser.id;
    assert.match(userId, /^[0-9a-f-]{36}$/u);
    const createdAt = Date.parse(createdUser.created_at);
    assert.ok(Number.isFinite(createdAt), 'Test grants must use the authenticated account creation clock.');
    const expiresAt = new Date(createdAt + 3_600_000).toISOString();
    const model = configuration.PRAXA_LOCAL_BRIDGE_TEST_MODEL ?? 'gpt-6-luna';
    const capabilities = ['computer.use', 'computer.read', 'computer.files'];
    await seed('praxa_platform_products', { id: productId, enabled: true, allowed_models: [model], capabilities });
    productCreated = true;
    await seed('praxa_platform_product_grants', { user_id: userId, product_id: productId, allowed_models: [model],
      capabilities, allowed_account_ids: [], expires_at: expiresAt });
    // Account deletion is an existing product API route. Grant only this new
    // synthetic user its two cleanup scopes on the existing product catalogue.
    await admin('/rest/v1/agent_product_grants?on_conflict=user_id,product_id', { method: 'POST',
      headers: { prefer: 'resolution=merge-duplicates,return=minimal' },
      body: { user_id: userId, product_id: 'praxa-ios', scopes: ['product:read', 'product:write'],
        revoked_at: null, expires_at: expiresAt } });
    accessToken = (await auth('/token?grant_type=password', { email, password })).body.access_token;
    stage = 'genuine_synthetic_mfa';
    factor = (await auth('/factors', { factor_type: 'totp', friendly_name: 'Praxa disposable bridge verification' })).body;
    await verifyMfa();
    progress({ stage: 'synthetic_authority_and_genuine_mfa_ready', personalAccountsUsed: false });
    stage = 'normal_pairing';
    pairing = await api('/api/v1/local-devices/pair', { method: 'POST', body: { label: 'Disposable harness verification',
      platform: process.platform, roots: [{ id: 'approved', label: 'Temporary documents' }], capabilities: ['files.read', 'files.write'],
      browserOrigins: [], backgroundEnabled: false, transport: 'outbound' } });
    assert.equal(pairing.device.userId, userId);
    const approvedRoot = join(temporary, 'approved'); await mkdir(approvedRoot, { mode: 0o700 });
    helper = await startLocalBridgeHelper({ device: pairing.device, deviceToken: pairing.deviceToken,
      signingSecret: pairing.signingSecret, apiUrl: apiOrigin, productId,
      roots: [{ id: 'approved', label: 'Temporary documents', path: approvedRoot }], stateDir: join(temporary, 'state'),
      port: 0, pollIntervalMs: 500, heartbeatIntervalMs: 1_000, signal: controller.signal,
      execute: async (envelope, options) => { calls++; return executeLocalBridgeAction(envelope, options); } });
    const client = createPraxaClient({ baseUrl: apiOrigin, productId, getAccessToken: async () => accessToken });
    stage = 'deployed_normal_harness';
    admissionAttempted = true;
    await verifyDeployedLocalBridgeHarness({ client, userId, productId, deviceId: pairing.device.id, approvedRoot, model,
      transport: 'outbound', signal: controller.signal, progress, getExecutorCalls: () => calls,
      onAdmission: value => { admitted = value; },
      readAdmission: async id => {
        const rows = await admin(`/rest/v1/praxa_platform_submissions?${new URLSearchParams({ id: `eq.${id}`,
          user_id: `eq.${userId}`, product_id: `eq.${productId}`, select: 'user_id,product_id,conversation_id,idempotency_key,model,generation,status,grant' })}`);
        assert.equal(rows.length, 1); return rows[0];
      },
      readOperations: id => admin(`/rest/v1/praxa_platform_local_device_operations?${new URLSearchParams({
        user_id: `eq.${userId}`, product_id: `eq.${productId}`, device_id: `eq.${pairing.device.id}`, submission_id: `eq.${id}`,
        select: 'user_id,product_id,device_id,operation_id,idempotency_key,conversation_id,submission_id,action,status,request,envelope,result',
        order: 'created_at.asc' })}`),
    });
  } catch (error) { failure = error; }
  finally {
    clearTimeout(timeout);
    const failures = [];
    try { await helper?.stop(); } catch { failures.push('helper_stop'); }
    if (pairing && accessToken) {
      try { await api(`/api/v1/local-devices/${pairing.device.id}/revoke`, { method: 'POST', body: {}, cleanup: true }); }
      catch { failures.push('device_revocation'); }
    }
    if (userId) {
      try {
        await removeSyntheticPrivateRecords();
        if (admissionAttempted) {
          stage = 'normal_mfa_account_cleanup';
          await verifyMfa(true);
          const deletion = await api('/v1/account/delete', { method: 'POST', cleanup: true,
            headers: { 'x-praxa-product-id': 'praxa-ios' }, body: { idempotencyKey: `cleanup-${productId}`,
              confirmation: 'DELETE MY ACCOUNT', presenceProof: accessToken } });
          assert.equal(deletion.status, 'deleted', `Canonical cleanup remains pending (${safeCode(deletion.blockers?.[0]) ?? 'unknown_blocker'}).`);
        } else await admin(`/auth/v1/admin/users/${userId}`, { method: 'DELETE', cleanup: true });
        if (productCreated) await admin(`/rest/v1/praxa_platform_products?id=eq.${encodeURIComponent(productId)}`, { method: 'DELETE', cleanup: true });
      } catch (error) {
        failures.push('synthetic_account_cleanup'); failure ??= error;
        const recovery = join(desktopRoot, '.cache', `${productId}-cleanup.json`);
        await mkdir(join(desktopRoot, '.cache'), { recursive: true });
        // Only credentials generated for this exact disposable identity are
        // retained privately when cleanup needs operator recovery. Existing
        // administration/provider credentials never enter this file.
        await writeFile(recovery, JSON.stringify({ userId, productId, email, password, accessToken, factor, admitted,
          admissionAttempted, apiOrigin, supabaseOrigin }), { mode: 0o600 });
        progress({ stage: 'synthetic_cleanup_needs_recovery', recovery, userId, productId });
      }
    }
    controller.abort();
    await rm(temporary, { recursive: true, force: true });
    process.off('SIGINT', abort); process.off('SIGTERM', abort);
    progress({ stage: 'cleanup_complete', temporaryFilesRemoved: true, cleanupFailures: failures,
      canonicalComputerAndSyntheticAccountDeleted: admissionAttempted && !failures.includes('synthetic_account_cleanup') });
  }
  if (failure) {
    console.error(JSON.stringify({ status: 'failed', stage: failure.bridgeHarness?.stage ?? stage,
      message: failure instanceof assert.AssertionError ? failure.message : `${safeCode(failure.code) ?? 'harness_verification_failed'}: ${String(failure.message ?? failure)}` }));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
