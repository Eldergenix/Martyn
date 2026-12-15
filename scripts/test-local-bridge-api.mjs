import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Resolver } from 'node:dns/promises';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { parse as parseEnv } from 'dotenv';
import { build } from 'esbuild';

// Explicit manual live API test. It creates a disposable synthetic account and
// dedicated platform authority, and uses only a temporary approved directory.
// It verifies deployed admission, device polling, signed execution and results.
// Explicit named mode also verifies Cloudflare Access and JWT-validating tunnel
// ingress. Neither mode claims the product harness or E2B runtime executed it.
const desktopRoot = fileURLToPath(new URL('../', import.meta.url));
const platformRoot = process.env.PRAXA_PLATFORM_SOURCE ?? resolve(desktopRoot, '../../development/praxa-agent-platform');
const apiOrigin = new URL(process.env.PRAXA_LOCAL_BRIDGE_TEST_API ?? 'https://agent.praxa.io').origin;
const envFile = process.env.PRAXA_LOCAL_BRIDGE_TEST_ENV ?? resolve(desktopRoot, '../../development/chat-template-main/.env');
const configuration = { ...parseEnv(await readFile(envFile, 'utf8')), ...process.env };
const namedTunnel = process.env.PRAXA_LOCAL_BRIDGE_TEST_NAMED === '1';
const supabaseOrigin = new URL(configuration.SUPABASE_URL ?? configuration.NEXT_PUBLIC_SUPABASE_URL ?? configuration.EXPO_PUBLIC_SUPABASE_URL).origin;
const serviceKey = configuration.SUPABASE_SERVICE_ROLE_KEY;
if (!serviceKey) throw new Error('The test requires SUPABASE_SERVICE_ROLE_KEY in the selected environment file.');
const managementToken = configuration.SUPABASE_ACCESS_TOKEN;
const externalCleanup = process.env.PRAXA_LOCAL_BRIDGE_TEST_EXTERNAL_CLEANUP === '1';
if (!managementToken && !externalCleanup) throw new Error('The test requires SUPABASE_ACCESS_TOKEN to clean up records automatically created by the account trigger.');
const projectRef = new URL(supabaseOrigin).hostname.split('.')[0];
const temporary = await mkdtemp(join(tmpdir(), 'praxa-local-api-'));
const controller = new AbortController();
const abort = () => controller.abort();
process.once('SIGINT', abort);
process.once('SIGTERM', abort);
const timeout = setTimeout(abort, namedTunnel ? 360_000 : 240_000);
const productId = `bridge-live-${randomUUID()}`;
const conversationId = randomUUID();
const submissionId = randomUUID();
const capabilities = ['computer.use', 'computer.read', 'computer.files'];
const progress = value => console.log(JSON.stringify(value));
const safeCode = value => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,100}$/u.test(value) ? value : undefined;
let stage = 'starting';
let userId;
let accessToken;
let productCreated = false;
let helper;
let pairing;
let effects = 0;
let failure;
let deviceRevoked = false;
let connector;
let connectorExit;
let connectorError;
const tunnel = { registered: false, protocol: null, dnsPublished: false, accessDenied: false, pollRequests: 0 };
const channel = { poll: 0, heartbeat: 0, results: 0, failures: {} };

async function stopConnector() {
  if (!connector || connector.exitCode !== null || connector.signalCode !== null) return;
  connector.kill('SIGTERM');
  const stopped = await Promise.race([connectorExit.then(() => true), delay(5_000).then(() => false)]);
  if (!stopped) { connector.kill('SIGKILL'); await connectorExit; }
}
async function startNamedConnector() {
  assert.equal(typeof pairing.tunnel?.token, 'string', 'Named pairing must provide its connector credential.');
  assert.equal(typeof pairing.tunnel?.accessAudience, 'string', 'Named pairing must provision an Access audience.');
  assert.match(pairing.tunnel.accessTeamDomain, /^[a-z0-9-]+\.cloudflareaccess\.com$/u);
  assert.equal(Object.hasOwn(pairing.tunnel, 'serviceTokenClientSecret'), false, 'Gateway Access credentials must never enter the pairing response.');
  const tokenPath = join(temporary, 'connector-token');
  await writeFile(tokenPath, pairing.tunnel.token, { mode: 0o600, flag: 'wx' });
  const connectorEnvironment = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'SSL_CERT_DIR', 'SSL_CERT_FILE']
    .flatMap(name => process.env[name] === undefined ? [] : [[name, process.env[name]]]));
  connector = spawn(process.env.PRAXA_CLOUDFLARED_PATH ?? 'cloudflared',
    ['tunnel', '--no-autoupdate', '--metrics', '127.0.0.1:0', 'run', '--token-file', tokenPath],
    { stdio: ['ignore', 'pipe', 'pipe'], env: connectorEnvironment });
  connectorExit = new Promise(resolve => { connector.once('exit', resolve); connector.once('error', resolve); });
  connector.once('error', error => { connectorError = error; });
  let output = '';
  const capture = chunk => {
    output = (output + String(chunk)).slice(-16_384);
    const registered = /Registered tunnel connection[^\n]*protocol=(quic|http2)\b/u.exec(output);
    if (registered) { tunnel.registered = true; tunnel.protocol = registered[1]; }
  };
  connector.stdout.on('data', capture);
  connector.stderr.on('data', capture);
  await waitFor(() => {
    if (connectorError) throw new Error('The named cloudflared executable could not start.');
    if (connector.exitCode !== null || connector.signalCode !== null) throw new Error('The named connector exited before registering.');
    return tunnel.registered;
  }, 60_000, 'The named connector did not register within 60 seconds.');
  // Avoid a negative system lookup cache while Cloudflare publishes the new CNAME.
  const resolver = new Resolver({ timeout: 2_000, tries: 1 });
  await waitFor(async () => {
    const answers = await Promise.allSettled([resolver.resolve4(pairing.tunnel.hostname), resolver.resolve6(pairing.tunnel.hostname)]);
    tunnel.dnsPublished = answers.some(answer => answer.status === 'fulfilled' && answer.value.length > 0);
    return tunnel.dnsPublished;
  }, 60_000, 'The named device hostname was not published within 60 seconds.');
  await waitFor(async () => {
    try {
      const response = await fetch(`https://${pairing.tunnel.hostname}/operations`, {
        method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/json' }, body: '{}',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5_000)]),
      });
      await response.body?.cancel();
      tunnel.accessDenied = [401, 403].includes(response.status);
      return tunnel.accessDenied;
    } catch { return false; }
  }, 60_000, 'Cloudflare Access did not deny the unauthenticated public request.');
  assert.equal(effects, 0, 'Access-denied requests must not enter the local executor.');
  progress({ stage: 'named_tunnel_access_connected', tunnel });
}

async function jsonRequest(origin, path, { method = 'GET', headers = {}, body, cleanup = false } = {}) {
  const response = await fetch(`${origin}${path}`, {
    method, redirect: 'error', headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: cleanup ? AbortSignal.timeout(15_000) : AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]),
  });
  const raw = await response.text();
  let value;
  if (raw) { try { value = JSON.parse(raw); } catch { throw new Error(`${stage}: response was not JSON (${response.status}).`); } }
  return { status: response.status, body: value };
}
function requireSuccess(response, message) {
  if (response.status < 200 || response.status >= 300) {
    const errorCode = safeCode(response.body?.error?.code ?? response.body?.code ?? response.body?.error_code);
    throw new Error(`${message} (${response.status}${errorCode ? `, ${errorCode}` : ''}).`);
  }
  return response.body;
}
function admin(path, options = {}) {
  return jsonRequest(supabaseOrigin, path, { ...options, headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, ...options.headers } });
}
function api(path, options = {}) {
  return jsonRequest(apiOrigin, path, { ...options, headers: {
    authorization: `Bearer ${accessToken}`, 'x-praxa-product-id': productId, ...options.headers,
  } });
}
async function seed(table, body) {
  requireSuccess(await admin(`/rest/v1/${table}`, { method: 'POST', headers: { prefer: 'return=minimal' }, body }), `Creating dedicated test ${table}`);
}
async function waitFor(check, milliseconds, message) {
  const deadline = Date.now() + milliseconds;
  let lastProgress = Date.now();
  while (Date.now() < deadline) {
    controller.signal.throwIfAborted();
    const value = await check();
    if (value) return value;
    if (Date.now() - lastProgress > 15_000) { progress({ stage, waiting: true, channel }); lastProgress = Date.now(); }
    await delay(500, undefined, { signal: controller.signal });
  }
  throw new Error(message);
}
async function operationResult(operationId) {
  return requireSuccess(await api(`/api/v1/local-devices/${pairing.device.id}/operations/${operationId}`), 'Reading test operation receipt');
}
async function completed(operationId) {
  return waitFor(async () => {
    const result = await operationResult(operationId);
    if (['failed', 'cancelled', 'outcome_unknown'].includes(result.status)) {
      throw new Error(`Test operation did not complete (${result.status}, ${safeCode(result.error?.code) ?? 'no_error_code'}).`);
    }
    return result.status === 'completed' ? result : false;
  }, 60_000, 'The deployed device channel did not persist the completed result within 60 seconds.');
}

try {
  if (!externalCleanup) {
    stage = 'checking_cleanup_credentials';
    requireSuccess(await jsonRequest('https://api.supabase.com', `/v1/projects/${projectRef}/database/query`, {
      method: 'POST', headers: { authorization: `Bearer ${managementToken}` }, body: { query: 'select 1', read_only: true },
    }), 'Checking management credentials before creating any test account');
  }
  stage = 'building_actual_source_helper';
  const contracts = join(platformRoot, 'packages/sdk/src/contracts/index.ts');
  const bundlePath = join(temporary, 'helper.mjs');
  await build({ stdin: { contents: [
    `export { startLocalBridgeHelper } from ${JSON.stringify(join(desktopRoot, 'source/electron-main/local-bridge/helper.ts'))};`,
    `export { executeLocalBridgeAction } from ${JSON.stringify(join(desktopRoot, 'source/electron-main/local-bridge/executor.ts'))};`,
  ].join('\n'), resolveDir: desktopRoot, loader: 'ts' }, outfile: bundlePath, bundle: true,
  platform: 'node', format: 'esm', target: 'node22', alias: { '@praxa/sdk/contracts': contracts }, logLevel: 'silent' });
  const { startLocalBridgeHelper, executeLocalBridgeAction } = await import(pathToFileURL(bundlePath).href);
  stage = 'creating_synthetic_test_authority';
  const email = `${productId}@example.invalid`;
  const password = randomBytes(32).toString('base64url');
  const createdUser = requireSuccess(await admin('/auth/v1/admin/users', { method: 'POST', body: {
    email, password, email_confirm: true, user_metadata: { praxa_local_bridge_test: true },
  } }), 'Creating disposable test account');
  userId = createdUser.id;
  assert.match(userId, /^[0-9a-f-]{36}$/u, 'Admin creation must return the synthetic user ID.');
  await seed('praxa_platform_products', { id: productId, enabled: true, allowed_models: ['gpt-6-luna'], capabilities });
  productCreated = true;
  await seed('praxa_platform_product_grants', { user_id: userId, product_id: productId,
    allowed_models: ['gpt-6-luna'], capabilities, allowed_account_ids: [], expires_at: new Date(Date.now() + 3_600_000).toISOString() });
  await seed('praxa_platform_conversations', { id: conversationId, user_id: userId, product_id: productId, title: 'Disposable Local Bridge API verification' });
  await seed('praxa_platform_submissions', { id: submissionId, user_id: userId, product_id: productId,
    conversation_id: conversationId, model: 'gpt-6-luna', status: 'accepted', message: 'Disposable signed local file verification',
    idempotency_key: `submission-${randomUUID()}`, generation: `test-${randomUUID()}`, grant: { capabilities } });
  const login = requireSuccess(await jsonRequest(supabaseOrigin, '/auth/v1/token?grant_type=password', {
    method: 'POST', headers: { apikey: serviceKey }, body: { email, password },
  }), 'Signing in the synthetic account through password authentication');
  accessToken = login.access_token;
  assert.equal(login.user.id, userId, 'Password authentication must belong to the disposable user.');
  assert.equal(typeof accessToken, 'string');
  progress({ stage: 'synthetic_authority_ready', personalAccountsUsed: false });

  stage = 'pairing_through_deployed_api';
  pairing = requireSuccess(await api('/api/v1/local-devices/pair', { method: 'POST', body: {
    label: namedTunnel ? 'Disposable named tunnel verification' : 'Disposable API verification', platform: process.platform,
    roots: [{ id: 'approved', label: 'Temporary documents' }], capabilities: ['files.read', 'files.write'],
    browserOrigins: [], backgroundEnabled: false, transport: namedTunnel ? 'cloudflare-tunnel' : 'outbound',
  } }), 'Pairing the temporary local helper through the deployed API');
  assert.equal(pairing.device.userId, userId);
  assert.equal(pairing.device.transport, namedTunnel ? 'cloudflare-tunnel' : 'outbound');
  assert.equal(pairing.device.state, 'offline');
  assert.equal(typeof pairing.deviceToken, 'string');
  assert.equal(typeof pairing.signingSecret, 'string');
  const approvedRoot = join(temporary, 'approved');
  await mkdir(approvedRoot, { mode: 0o700 });
  const content = 'Praxa deployed API to local computer verification\n';
  const sha256 = createHash('sha256').update(content).digest('hex');
  const writeId = `write-${randomUUID()}`;
  const write = { version: 1, operationId: writeId, idempotencyKey: writeId, conversationId, submissionId,
    action: 'files.write', arguments: { rootId: 'approved', path: 'document.txt', contentBase64: Buffer.from(content).toString('base64') },
    grant: { expiresAt: new Date(Date.now() + 300_000).toISOString(), rootIds: ['approved'] } };
  if (!namedTunnel) {
    stage = 'admitting_queued_write';
    const queued = requireSuccess(await api(`/api/v1/local-devices/${pairing.device.id}/operations`, { method: 'POST', body: write }), 'Admitting the signed local file write');
    assert.equal(queued.status, 'queued', 'An offline helper must queue the new admitted write.');
    assert.equal(effects, 0);
    progress({ stage: 'offline_write_queued' });
  }

  stage = namedTunnel ? 'named_helper_and_authenticated_heartbeat' : 'outbound_poll_and_signed_execution';
  helper = await startLocalBridgeHelper({ device: pairing.device, deviceToken: pairing.deviceToken,
    signingSecret: pairing.signingSecret, apiUrl: apiOrigin, productId, roots: [{ id: 'approved', label: 'Temporary documents', path: approvedRoot }],
    stateDir: join(temporary, 'state'), port: namedTunnel ? 18473 : 0, pollIntervalMs: 500, heartbeatIntervalMs: 1_000, signal: controller.signal,
    execute: async (envelope, options) => { effects++; return executeLocalBridgeAction(envelope, options); },
    fetch: async (url, options) => {
      const action = new URL(url).pathname.split('/').at(-1);
      if (namedTunnel && action === 'poll') {
        // Keep the production helper's authenticated heartbeat and trusted clock,
        // but prevent outbound delivery from masking a broken tunnel dispatch.
        return Response.json({ device: pairing.device, envelopes: [] });
      }
      if (action === 'poll') tunnel.pollRequests++;
      const response = await fetch(url, options);
      if (Object.hasOwn(channel, action) && typeof channel[action] === 'number') channel[action]++;
      if (!response.ok) { const key = `${action}:${response.status}`; channel.failures[key] = (channel.failures[key] ?? 0) + 1; }
      return response;
    },
  });
  if (namedTunnel) {
    await waitFor(async () => {
      const device = requireSuccess(await api(`/api/v1/local-devices/${pairing.device.id}`), 'Reading the named helper heartbeat');
      return device.state === 'online' && typeof device.lastSeenAt === 'string';
    }, 15_000, 'The named helper did not become online through its authenticated heartbeat.');
    stage = 'connecting_named_tunnel_and_access';
    await startNamedConnector();
    if (process.env.PRAXA_LOCAL_BRIDGE_CONTROL_PLANE_REVIEW === '1') {
      stage = 'named_control_plane_review';
      // The pairing response intentionally excludes server Access credentials.
      // An operator can inspect only this disposable device's named resources,
      // then explicitly attest the provider configuration before dispatch.
      progress({ stage, userId, productId, deviceId: pairing.device.id,
        tunnelId: pairing.tunnel.id, hostname: pairing.tunnel.hostname,
        accessAudience: pairing.tunnel.accessAudience, accessTeamDomain: pairing.tunnel.accessTeamDomain,
        expectedLoopbackPort: 18473, applicationName: `Praxa local device ${pairing.device.id}`,
        policyName: `Praxa device gateway ${pairing.device.id}`, serviceTokenName: `Praxa local gateway ${pairing.device.id}`,
        acknowledge: `control_plane_verified ${productId}` });
      const input = createInterface({ input: process.stdin });
      try {
        const acknowledgement = await input.question('', {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]),
        });
        assert.equal(acknowledgement.trim(), `control_plane_verified ${productId}`,
          'The caller must explicitly acknowledge the owned named tunnel and Access configuration.');
      } finally { input.close(); }
    }
    stage = 'admitting_named_tunnel_write';
    const admitted = requireSuccess(await api(`/api/v1/local-devices/${pairing.device.id}/operations`, { method: 'POST', body: write }), 'Dispatching the signed file write through the named tunnel');
    assert.equal(admitted.status, 'completed', 'The deployed gateway must complete the named tunnel dispatch directly.');
  }
  const written = await completed(writeId);
  assert.equal(written.result.sha256, sha256);
  assert.equal(await readFile(join(approvedRoot, 'document.txt'), 'utf8'), content);
  assert.equal(effects, 1, 'The real local write must execute once.');
  const online = requireSuccess(await api(`/api/v1/local-devices/${pairing.device.id}`), 'Checking the helper heartbeat');
  assert.equal(online.state, 'online');
  assert.equal(typeof online.lastSeenAt, 'string');
  if (namedTunnel) {
    assert.equal(channel.poll, 0, 'The named proof must never request outbound work from the gateway.');
    assert.equal(tunnel.pollRequests, 0);
    assert.ok(channel.heartbeat > 0, 'The named helper must authenticate against the deployed device channel.');
  } else assert.ok(channel.poll > 0 && channel.heartbeat > 0 && channel.results > 0, 'The actual helper must use every deployed device channel endpoint.');
  progress({ stage: 'local_write_and_deployed_receipt_confirmed' });

  stage = 'duplicate_and_reconcile';
  const replay = requireSuccess(await api(`/api/v1/local-devices/${pairing.device.id}/operations`, { method: 'POST', body: write }), 'Replaying the original admitted identity');
  assert.deepEqual(replay, written);
  const reconciled = requireSuccess(await api(`/api/v1/local-devices/${pairing.device.id}/operations/${writeId}/reconcile`, { method: 'POST', body: {} }), 'Reconciling the original operation');
  assert.deepEqual(reconciled, written);
  await delay(1_100, undefined, { signal: controller.signal });
  assert.equal(effects, 1, 'Duplicate delivery and reconciliation must never execute another file write.');
  stage = 'signed_read';
  const readId = `read-${randomUUID()}`;
  const read = { ...write, operationId: readId, idempotencyKey: readId, action: 'files.read', arguments: { rootId: 'approved', path: 'document.txt' } };
  requireSuccess(await api(`/api/v1/local-devices/${pairing.device.id}/operations`, { method: 'POST', body: read }), 'Admitting a local document read');
  const readResult = await completed(readId);
  assert.equal(Buffer.from(readResult.result.contentBase64, 'base64').toString('utf8'), content);
  assert.equal(readResult.result.sha256, sha256);
  assert.equal(effects, 2);
  progress({ stage: 'local_read_duplicate_and_reconcile_confirmed' });

  stage = 'revocation';
  const revoked = requireSuccess(await api(`/api/v1/local-devices/${pairing.device.id}/revoke`, { method: 'POST', body: {} }), 'Revoking the disposable local device');
  deviceRevoked = true;
  assert.equal(revoked.state, 'revoked');
  assert.equal(revoked.generation, pairing.device.generation + 1);
  const deniedPoll = await jsonRequest(apiOrigin, `/api/local-device/${pairing.device.id}/poll`, {
    method: 'POST', headers: { authorization: `Bearer ${pairing.deviceToken}` }, body: {},
  });
  assert.ok([401, 403, 410].includes(deniedPoll.status), 'A revoked credential must not poll queued effects.');
  const deniedId = `revoked-${randomUUID()}`;
  const deniedWrite = await api(`/api/v1/local-devices/${pairing.device.id}/operations`, { method: 'POST', body: { ...write, operationId: deniedId, idempotencyKey: deniedId } });
  assert.equal(deniedWrite.status, 409);
  assert.equal(deniedWrite.body.error.code, 'local_device_revoked');
  await waitFor(() => helper.getStatus().status === 'revoked', 10_000, 'The source helper did not retire after device revocation.');
  assert.equal(effects, 2, 'Revocation must not create another local effect.');
  progress({ status: 'passed', transport: namedTunnel ? 'deployed_api_named_tunnel_access' : 'deployed_api_outbound_helper', executorCalls: effects, channel,
    checks: ['normal_user_pairing', ...(namedTunnel ? ['named_tunnel_provisioned', 'access_audience', 'unauthenticated_public_denied', 'gateway_only_tunnel_delivery'] : ['offline_queue', 'authenticated_poll']), 'signed_write_real_file', 'heartbeat',
      'durable_result_submission', 'duplicate_no_reexecution', 'receipt_reconciliation', 'signed_read_sha256', 'revocation_denial_and_helper_retirement'],
    liveE2B: false, cloudflareTunnel: namedTunnel, ...(namedTunnel ? { tunnel } : {}) });
} catch (error) {
  failure = error;
} finally {
  clearTimeout(timeout);
  const cleanupFailures = [];
  const cleanupFailureCodes = {};
  if (namedTunnel && pairing && !deviceRevoked) {
    try {
      requireSuccess(await api(`/api/v1/local-devices/${pairing.device.id}/revoke`, { method: 'POST', body: {}, cleanup: true }), 'Removing the temporary named tunnel and Access resources');
      deviceRevoked = true;
    } catch (error) {
      cleanupFailures.push('named_tunnel_resources'); failure ??= error;
      // Preserve the synthetic authority until an operator reconciles the owned
      // Cloudflare resources; never hide an unresolved external cleanup failure.
      progress({ stage: 'named_cleanup_unresolved', userId, productId, deviceId: pairing.device.id,
        tunnelId: pairing.tunnel?.id, hostname: pairing.tunnel?.hostname });
    }
  }
  controller.abort();
  await stopConnector();
  let helperStopped = !helper;
  try { await helper?.stop(); helperStopped = true; }
  catch (error) {
    cleanupFailures.push('helper');
    cleanupFailureCodes.helper = safeCode(error?.code) ?? 'helper_stop_failed';
    failure ??= new Error(`Stopping the temporary helper failed (${cleanupFailureCodes.helper}).`);
  }
  if (userId && !cleanupFailures.includes('named_tunnel_resources')) {
    try {
      // This project's new-account trigger creates private wallet records with a
      // non-cascading FK. Delete only this verified synthetic user's records;
      // wallet addresses, credentials and any other user's rows are never read.
      // https://supabase.com/docs/reference/api/v1-run-a-query
      if (externalCleanup) {
        // When the management credential lives in a connector, the caller runs
        // the same synthetic-only deletion and acknowledges it through stdin.
        // These identities are disposable test resources, never login tokens.
        progress({ stage: 'external_cleanup_required', projectRef, userId, productId,
          acknowledge: `synthetic_records_removed ${productId}` });
        const input = createInterface({ input: process.stdin });
        try {
          const acknowledgement = await input.question('', { signal: AbortSignal.timeout(60_000) });
          assert.equal(acknowledgement.trim(), `synthetic_records_removed ${productId}`, 'The caller must acknowledge synthetic record cleanup.');
        } finally { input.close(); }
      } else {
        // Both literals come from generated test identities. Validate their
        // entire shape before inserting them into the management SQL query.
        assert.match(userId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u);
        assert.match(productId, /^bridge-live-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u);
        requireSuccess(await jsonRequest('https://api.supabase.com', `/v1/projects/${projectRef}/database/query`, {
          method: 'POST', cleanup: true, headers: { authorization: `Bearer ${managementToken}` }, body: {
            query: `delete from private.cdp_wallets w using auth.users u
              where w.user_id=u.id and u.id='${userId}'::uuid and u.email='${productId}@example.invalid'
              and u.raw_user_meta_data->>'praxa_local_bridge_test'='true' returning true as synthetic_record_removed`,
          },
        }), 'Removing automatic records belonging only to the disposable account');
      }
      requireSuccess(await admin(`/auth/v1/admin/users/${encodeURIComponent(userId)}`, { method: 'DELETE', cleanup: true }), 'Deleting the disposable test account');
    }
    catch (error) { cleanupFailures.push('synthetic_auth_user'); failure ??= error; }
  }
  if (productCreated && !cleanupFailures.includes('named_tunnel_resources')) {
    try { requireSuccess(await admin(`/rest/v1/praxa_platform_products?id=eq.${encodeURIComponent(productId)}`, { method: 'DELETE', cleanup: true }), 'Deleting the dedicated test product'); }
    catch (error) { cleanupFailures.push('dedicated_product'); failure ??= error; }
  }
  await rm(temporary, { recursive: true, force: true });
  process.off('SIGINT', abort);
  process.off('SIGTERM', abort);
  progress({ stage: 'cleanup_complete', helperStopped,
    syntheticUserDeleted: !!userId && !cleanupFailures.includes('synthetic_auth_user') && !cleanupFailures.includes('named_tunnel_resources'),
    dedicatedProductDeleted: productCreated && !cleanupFailures.includes('dedicated_product') && !cleanupFailures.includes('named_tunnel_resources'), temporaryFilesRemoved: true,
    ...(namedTunnel ? { deviceRevoked, connectorStopped: !connector || !!connectorError || connector.exitCode !== null || connector.signalCode !== null } : {}), cleanupFailures, cleanupFailureCodes });
}
if (failure) {
  console.error(JSON.stringify({ status: 'failed', stage, message: String(failure.message ?? failure), channel }));
  process.exitCode = 1;
}
