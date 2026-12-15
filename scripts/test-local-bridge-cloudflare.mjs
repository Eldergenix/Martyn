import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Resolver } from 'node:dns/promises';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from 'esbuild';

// Explicit manual Internet test. This does not run in the default test suite.
// Cloudflare's documented Quick Tunnel command needs no account or domain:
// https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/
// Only a temporary approved directory is exposed through the signed helper.
// The default mode verifies a real public tunnel. Optional verifier credentials
// run the signed requests inside a disposable E2B sandbox; neither mode verifies
// Cloudflare Access or the product harness admission path.
const desktopRoot = fileURLToPath(new URL('../', import.meta.url));
const platformRoot = process.env.PRAXA_PLATFORM_SOURCE ?? resolve(desktopRoot, '../../development/praxa-agent-platform');
const verifierOrigin = process.env.PRAXA_LOCAL_BRIDGE_E2B_VERIFIER_URL;
const verifierToken = process.env.PRAXA_LOCAL_BRIDGE_E2B_VERIFIER_TOKEN;
const useE2B = verifierOrigin !== undefined || verifierToken !== undefined;
let verifierUrl;
if (useE2B) {
  if (!verifierOrigin || !verifierToken || !/^[A-Za-z0-9_-]{32,128}$/u.test(verifierToken)) {
    throw new Error('E2B mode requires both a verifier URL and its valid test bearer token.');
  }
  let url;
  try { url = new URL(verifierOrigin); }
  catch { throw new Error('The E2B verifier must use an HTTPS workers.dev URL.'); }
  if (url.protocol !== 'https:' || !/^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/u.test(url.hostname) ||
    url.username || url.password || url.port || url.search || url.hash || !['/', '/verify'].includes(url.pathname)) {
    throw new Error('The E2B verifier must use an HTTPS workers.dev URL with no credentials, query, or fragment.');
  }
  verifierUrl = new URL('/verify', url).href;
}
const temporary = await mkdtemp(join(tmpdir(), 'praxa-local-cloudflare-'));
const controller = new AbortController();
const abort = () => controller.abort();
process.once('SIGINT', abort);
process.once('SIGTERM', abort);
const overallTimeout = setTimeout(abort, useE2B ? 240_000 : 180_000);
const progress = value => console.log(JSON.stringify(value));
let helper;
let connector;
let connectorExit;
let connectorError;
let publicOrigin;
let tunnelOutput = '';
const diagnostics = { connectorRegistered: false, initialProtocol: null, connectedProtocol: null, transportErrors: [], dnsPublication: null, publicProbe: null };
let effects = 0;
let failure;
const code = value => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,100}$/u.test(value) ? value : undefined;

async function stopConnector() {
  if (!connector || connector.exitCode !== null || connector.signalCode !== null) return;
  connector.kill('SIGTERM');
  const stopped = await Promise.race([connectorExit.then(() => true), delay(5_000).then(() => false)]);
  if (!stopped) { connector.kill('SIGKILL'); await connectorExit; }
}
async function waitFor(check, milliseconds, message) {
  const deadline = Date.now() + milliseconds;
  let lastProgress = Date.now();
  while (Date.now() < deadline) {
    controller.signal.throwIfAborted();
    if (connectorError) throw new Error('The cloudflared executable could not start.');
    if (connector && (connector.exitCode !== null || connector.signalCode !== null)) {
      throw new Error(`Cloudflared stopped before verification (exit ${connector.exitCode ?? connector.signalCode}).`);
    }
    const value = await check();
    if (value) return value;
    if (Date.now() - lastProgress > 20_000) {
      progress({ stage: 'waiting_for_public_tunnel', diagnostics });
      lastProgress = Date.now();
    }
    await delay(500, undefined, { signal: controller.signal });
  }
  throw new Error(message);
}
async function request(envelope, headers = {}) {
  const response = await fetch(`${publicOrigin}/operations`, {
    method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(envelope),
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
  });
  let body;
  try { body = await response.json(); }
  catch { throw new Error(`The public tunnel returned a non-JSON response (${response.status}).`); }
  return { status: response.status, body };
}

try {
  const bundlePath = join(temporary, 'helper.mjs');
  const contracts = join(platformRoot, 'packages/sdk/src/contracts/index.ts');
  await build({
    stdin: { contents: [
      `export { startLocalBridgeHelper } from ${JSON.stringify(join(desktopRoot, 'source/electron-main/local-bridge/helper.ts'))};`,
      `export { executeLocalBridgeAction } from ${JSON.stringify(join(desktopRoot, 'source/electron-main/local-bridge/executor.ts'))};`,
      `export { signLocalBridgeEnvelope } from ${JSON.stringify(contracts)};`,
    ].join('\n'), resolveDir: desktopRoot, loader: 'ts' },
    outfile: bundlePath, bundle: true, platform: 'node', format: 'esm', target: 'node22',
    alias: { '@praxa/sdk/contracts': contracts }, logLevel: 'silent',
  });
  const { startLocalBridgeHelper, executeLocalBridgeAction, signLocalBridgeEnvelope } = await import(pathToFileURL(bundlePath).href);
  const approvedRoot = join(temporary, 'approved');
  const stateDir = join(temporary, 'helper-state');
  await mkdir(approvedRoot, { mode: 0o700 });
  const now = new Date().toISOString();
  const device = { id: `test-${randomUUID()}`, userId: `test-${randomUUID()}`, label: 'Temporary tunnel test',
    platform: process.platform, state: 'online', generation: 1, roots: [{ id: 'approved', label: 'Temporary test documents' }],
    capabilities: ['files.read', 'files.write'], browserOrigins: [], backgroundEnabled: false,
    transport: 'cloudflare-tunnel', createdAt: now, updatedAt: now };
  const signingSecret = randomBytes(32).toString('base64url');
  helper = await startLocalBridgeHelper({ device, deviceToken: randomBytes(32).toString('base64url'), signingSecret,
    apiUrl: '', roots: [{ id: 'approved', label: 'Temporary test documents', path: approvedRoot }], stateDir, port: 0,
    signal: controller.signal, execute: async (envelope, options) => { effects++; return executeLocalBridgeAction(envelope, options); } });
  progress({ stage: 'local_helper_started', approvedResources: 'temporary_directory_only' });
  const connectorEnvironment = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'SSL_CERT_DIR', 'SSL_CERT_FILE']
    .flatMap(name => process.env[name] === undefined ? [] : [[name, process.env[name]]]));
  connector = spawn(process.env.PRAXA_CLOUDFLARED_PATH ?? 'cloudflared',
    ['tunnel', '--no-autoupdate', '--metrics', '127.0.0.1:0', '--url', helper.url],
    { stdio: ['ignore', 'pipe', 'pipe'], env: connectorEnvironment });
  connectorExit = new Promise(resolve => { connector.once('exit', resolve); connector.once('error', resolve); });
  connector.once('error', error => { connectorError = error; });
  const capture = chunk => {
    tunnelOutput = (tunnelOutput + String(chunk)).slice(-16_384);
    const origins = [...tunnelOutput.matchAll(/https:\/\/([a-z0-9-]+)\.trycloudflare\.com\b/gu)]
      .filter(match => !['api', 'www'].includes(match[1]));
    if (origins.length) publicOrigin = origins.at(-1)[0];
    const protocol = /Initial protocol (quic|http2)\b/u.exec(tunnelOutput)?.[1];
    if (protocol) diagnostics.initialProtocol = protocol;
    const registered = /Registered tunnel connection[^\n]*protocol=(quic|http2)\b/u.exec(tunnelOutput);
    if (registered) { diagnostics.connectorRegistered = true; diagnostics.connectedProtocol = registered[1]; }
    for (const [tag, pattern] of [
      ['quic_handshake_timeout', /(?:failed to dial|handshake|QUIC)[^\n]*(?:timeout|timed out|no recent network activity)/iu],
      ['tcp_connection_timeout', /(?:dial tcp|DialContext)[^\n]*(?:timeout|timed out)/iu],
      ['dns_resolution_failure', /(?:lookup|DNS)[^\n]*(?:no such host|failed|timeout|error)/iu],
      ['origin_connection_failure', /(?:Unable to reach the origin|connect[^\n]*127\.0\.0\.1)[^\n]*(?:refused|failed|timeout|unreachable)/iu],
    ]) if (pattern.test(tunnelOutput) && !diagnostics.transportErrors.includes(tag)) diagnostics.transportErrors.push(tag);
  };
  connector.stdout.on('data', capture);
  connector.stderr.on('data', capture);
  await waitFor(() => publicOrigin, 60_000, 'Cloudflared did not provide a Quick Tunnel URL within 60 seconds.');
  // A freshly issued Quick Tunnel can precede its DNS record. Query the configured
  // DNS servers before using the system resolver: an early HTTPS request can seed
  // a macOS negative lookup cache that outlives publication of the hostname.
  const resolver = new Resolver({ timeout: 2_000, tries: 1 });
  const hostname = new URL(publicOrigin).hostname;
  await waitFor(async () => {
    const answers = await Promise.allSettled([resolver.resolve4(hostname), resolver.resolve6(hostname)]);
    const resolvedFamilies = answers.flatMap((answer, index) =>
      answer.status === 'fulfilled' && answer.value.length ? [index === 0 ? 'ipv4' : 'ipv6'] : []);
    diagnostics.dnsPublication = { resolvedFamilies, errors: answers.flatMap(answer =>
      answer.status === 'rejected' && code(answer.reason?.code) ? [answer.reason.code] : []) };
    return resolvedFamilies.length > 0;
  }, 60_000, 'The Quick Tunnel hostname was not published through the configured DNS servers within 60 seconds.');
  await waitFor(async () => {
    try {
      const response = await fetch(publicOrigin, { redirect: 'error', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5_000)]) });
      const contentType = response.headers.get('content-type')?.split(';')[0];
      let body;
      try { body = await response.json(); } catch { /* Status and media type diagnose edge responses without disclosing content. */ }
      diagnostics.publicProbe = { status: response.status, contentType, ...(code(body?.error?.code) ? { errorCode: body.error.code } : {}) };
      return response.status === 404 && body?.error?.code === 'NOT_FOUND';
    } catch (error) {
      diagnostics.publicProbe = { errorType: code(error.name), ...(code(error.cause?.code) ? { networkCode: error.cause.code } : {}) };
      return false;
    }
  }, 60_000, 'The public Cloudflare tunnel did not reach the Local Bridge helper within 60 seconds.');
  progress({ stage: 'public_cloudflare_tunnel_connected', hostnameFamily: 'trycloudflare.com' });
  const content = 'Praxa live Cloudflare tunnel verification\n';
  const hash = createHash('sha256').update(content).digest('hex');
  const signed = async (operationId, action, args) => {
    const issuedAt = new Date().toISOString();
    const expiresAt = new Date(Date.now() + (useE2B ? 180_000 : 60_000)).toISOString();
    return signLocalBridgeEnvelope({ version: 1, operationId, userId: device.userId, deviceId: device.id, generation: 1,
      conversationId: useE2B ? 'temporary-e2b-transport-test' : 'temporary-transport-test', action, arguments: args,
      grant: { expiresAt, rootIds: ['approved'] }, issuedAt, expiresAt }, signingSecret);
  };
  const write = await signed('public-write', 'files.write', { rootId: 'approved', path: 'document.txt', contentBase64: Buffer.from(content).toString('base64') });
  let e2bEvidence;
  if (useE2B) {
    assert.equal(effects, 0, 'No local file request may run before the live E2B verifier.');
    const read = await signed('public-read', 'files.read', { rootId: 'approved', path: 'document.txt' });
    progress({ stage: 'verifying_from_live_e2b', approvedResources: 'temporary_directory_only' });
    let response;
    try {
      response = await fetch(verifierUrl, { method: 'POST', redirect: 'error',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${verifierToken}` },
        body: JSON.stringify({ origin: publicOrigin, write, read, expectedSha256: hash }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(150_000)]) });
    } catch { throw new Error('The live E2B verifier request failed.'); }
    let body;
    try { body = await response.json(); }
    catch { throw new Error(`The live E2B verifier returned a non-JSON response (${response.status}).`); }
    if (response.status !== 200 || body?.status !== 'passed') {
      throw new Error(`The live E2B verifier did not pass (${response.status}${code(body?.error?.code) ? `, ${body.error.code}` : ''}).`);
    }
    const expectedChecks = ['tampered_request_denied', 'signed_write_sha256', 'duplicate_original_receipt',
      'reconcile_original_receipt', 'signed_read_sha256', 'signed_read_content'];
    assert.ok(body.liveE2B === true, 'The verifier must attest that requests ran inside E2B.');
    assert.ok(body.proof === 'e2b_cloudflare_local_transport', 'The verifier must return transport evidence.');
    assert.ok(body.sandboxStopped === true, 'The disposable E2B sandbox must be stopped.');
    assert.ok(body.sha256 === hash, 'The E2B result must match the expected content hash.');
    assert.ok(JSON.stringify(body.checks) === JSON.stringify(expectedChecks), 'Every remote signature, file, and duplicate check must pass.');
    assert.ok(JSON.stringify(body.httpStatuses) === JSON.stringify({ tampered: 403, write: 200, duplicate: 200, reconcile: 200, read: 200 }),
      'The remote requests must return their expected HTTP statuses.');
    assert.ok(JSON.stringify(body.executedStatuses) === JSON.stringify({ write: 'completed', read: 'completed' }), 'Both remote file operations must complete.');
    const actual = await readFile(join(approvedRoot, 'document.txt'));
    assert.equal(actual.toString('utf8'), content, 'The E2B write must create the actual approved local document.');
    assert.equal(createHash('sha256').update(actual).digest('hex'), hash, 'The actual local document must match the E2B content hash.');
    e2bEvidence = { proof: body.proof, checks: expectedChecks, httpStatuses: body.httpStatuses,
      executedStatuses: body.executedStatuses, sha256: hash, sandboxStopped: true,
      ...(typeof body.sandboxId === 'string' && /^[A-Za-z0-9_-]{1,100}$/u.test(body.sandboxId) ? { sandboxId: body.sandboxId } : {}) };
  } else {
    const tampered = await request({ ...write, arguments: { ...write.arguments, path: 'tampered.txt' } });
    assert.equal(tampered.status, 403, 'A tampered signed request must be rejected through the public tunnel.');
    assert.equal(effects, 0, 'A rejected request must never reach the file executor.');
    const written = await request(write);
    assert.equal(written.status, 200, 'A signed public write must reach the helper.');
    assert.equal(written.body.status, 'completed', 'The signed write must complete.');
    assert.equal(written.body.result.sha256, hash, 'The write receipt must match the expected content hash.');
    assert.equal(await readFile(join(approvedRoot, 'document.txt'), 'utf8'), content, 'The real local file must contain the requested content.');
    const repeated = await request(write);
    assert.deepEqual(repeated.body, written.body, 'Repeated delivery must return the durable original result.');
    assert.equal(effects, 1, 'Repeated delivery must not execute the file write again.');
    const reconciliation = await request(write, { 'x-praxa-reconcile': 'true' });
    assert.deepEqual(reconciliation.body, written.body, 'Reconciliation must read the original public write receipt.');
    assert.equal(effects, 1, 'Reconciliation must not create a new file effect.');
    const read = await request(await signed('public-read', 'files.read', { rootId: 'approved', path: 'document.txt' }));
    assert.equal(read.status, 200, 'A signed public read must reach the helper.');
    assert.equal(read.body.status, 'completed', 'The signed read must complete.');
    assert.equal(Buffer.from(read.body.result.contentBase64, 'base64').toString('utf8'), content, 'The public read must return the actual local document.');
    assert.equal(read.body.result.sha256, hash, 'The read hash must match the local file.');
  }
  assert.equal(effects, 2, 'Exactly one write and one read must execute.');
  progress({ status: 'passed', transport: 'real_cloudflare_quick_tunnel',
    checks: ['tampered_request_denied', 'signed_write_local_file', 'duplicate_does_not_reexecute', 'reconcile_no_new_effect', 'signed_read_local_file'],
    executorCalls: effects, diagnostics, liveE2B: useE2B, namedTunnelAccess: false,
    ...(e2bEvidence ? { e2b: e2bEvidence } : {}) });
} catch (error) {
  failure = error;
} finally {
  clearTimeout(overallTimeout);
  controller.abort();
  await stopConnector();
  await helper?.stop();
  await rm(temporary, { recursive: true, force: true });
  process.off('SIGINT', abort);
  process.off('SIGTERM', abort);
  progress({ stage: 'cleanup_complete', connectorStopped: !connector || !!connectorError || connector.exitCode !== null || connector.signalCode !== null, temporaryFilesRemoved: true });
}
if (failure) {
  const message = String(failure.message ?? failure).replace(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/gu, '[temporary tunnel]');
  console.error(JSON.stringify({ status: 'failed', message, diagnostics }));
  process.exitCode = 1;
}
