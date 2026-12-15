import { Sandbox } from 'e2b';
import { parseLocalBridgeEnvelope, type LocalBridgeEnvelope } from '@praxa/sdk/contracts';

/** Explicit, disposable transport verifier. This is not a product API or harness admission test. */
interface VerifierEnvironment {
  TEST_BEARER: string;
  E2B_API_KEY: { get(): Promise<string> };
}
interface VerificationRequest {
  origin: string;
  write: LocalBridgeEnvelope;
  read: LocalBridgeEnvelope;
  expectedSha256: string;
}
const MAX_BODY_BYTES = 16 * 1024;
const CONTENT = 'Praxa live Cloudflare tunnel verification\n';
const CHECKS = ['tampered_request_denied', 'signed_write_sha256', 'duplicate_original_receipt',
  'reconcile_original_receipt', 'signed_read_sha256', 'signed_read_content'] as const;
const STATUSES = ['tampered', 'write', 'duplicate', 'reconcile', 'read'] as const;
const SYNTHETIC_ID = /^test-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
let active = false;

class Refusal extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: {
    'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
  } });
}
function object(value: unknown, fields: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
    Object.keys(value).some(key => !fields.includes(key))) throw new Refusal(400, 'invalid_test_request');
  return value as Record<string, unknown>;
}
async function authorized(request: Request, expected: string): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{32,128}$/u.test(expected ?? '')) return false;
  const supplied = request.headers.get('authorization') ?? '';
  if (supplied.length > 160) return false;
  const encode = new TextEncoder();
  const digests = await Promise.all([supplied, `Bearer ${expected}`].map(value =>
    crypto.subtle.digest('SHA-256', encode.encode(value))));
  const left = new Uint8Array(digests[0]);
  const right = new Uint8Array(digests[1]);
  let difference = 0;
  for (let index = 0; index < left.length; index++) difference |= left[index] ^ right[index];
  return difference === 0;
}
async function boundedBody(request: Request): Promise<unknown> {
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json' || !request.body) {
    throw new Refusal(400, 'invalid_test_request');
  }
  const length = request.headers.get('content-length');
  if (length && (!/^\d+$/u.test(length) || Number(length) > MAX_BODY_BYTES)) throw new Refusal(413, 'body_too_large');
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Refusal(408, 'body_timeout')), 10_000);
  });
  try {
    while (true) {
      const chunk = await Promise.race([reader.read(), timeout]);
      if (chunk.done) break;
      total += chunk.value.byteLength;
      if (total > MAX_BODY_BYTES) throw new Refusal(413, 'body_too_large');
      chunks.push(chunk.value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
    catch { throw new Refusal(400, 'invalid_test_request'); }
  } finally {
    clearTimeout(timer!);
    await reader.cancel().catch(() => {});
  }
}
async function validated(value: unknown): Promise<VerificationRequest> {
  const item = object(value, ['origin', 'write', 'read', 'expectedSha256']);
  if (typeof item.origin !== 'string' ||
    !/^https:\/\/[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])?\.trycloudflare\.com$/u.test(item.origin)) {
    throw new Refusal(400, 'invalid_tunnel_origin');
  }
  const url = new URL(item.origin);
  if (['api', 'www'].includes(url.hostname.split('.')[0]) || url.origin !== item.origin) {
    throw new Refusal(400, 'invalid_tunnel_origin');
  }
  let write: LocalBridgeEnvelope;
  let read: LocalBridgeEnvelope;
  try { write = parseLocalBridgeEnvelope(item.write); read = parseLocalBridgeEnvelope(item.read); }
  catch { throw new Refusal(400, 'invalid_test_envelope'); }
  for (const [envelope, action] of [[write, 'files.write'], [read, 'files.read']] as const) {
    object(envelope.arguments, action === 'files.write' ? ['rootId', 'path', 'contentBase64'] : ['rootId', 'path']);
    object(envelope.grant, ['rootIds', 'expiresAt']);
    const lifetime = Date.parse(envelope.expiresAt) - Date.now();
    if (!SYNTHETIC_ID.test(envelope.userId) || !SYNTHETIC_ID.test(envelope.deviceId) || envelope.generation !== 1 ||
      envelope.action !== action || !['temporary-transport-test', 'temporary-e2b-transport-test'].includes(envelope.conversationId) ||
      envelope.arguments.rootId !== 'approved' || envelope.arguments.path !== 'document.txt' ||
      JSON.stringify(envelope.grant.rootIds) !== '["approved"]' || envelope.grant.expiresAt !== envelope.expiresAt ||
      lifetime < 30_000 || lifetime > 5 * 60_000 || Date.parse(envelope.issuedAt) > Date.now() + 30_000) {
      throw new Refusal(400, 'non_synthetic_test_envelope');
    }
  }
  if (write.userId !== read.userId || write.deviceId !== read.deviceId || write.conversationId !== read.conversationId ||
    write.operationId === read.operationId || write.arguments.contentBase64 !== btoa(CONTENT)) {
    throw new Refusal(400, 'non_synthetic_test_envelope');
  }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(CONTENT)));
  const hash = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  if (item.expectedSha256 !== hash) throw new Refusal(400, 'invalid_test_sha256');
  return { origin: item.origin, write, read, expectedSha256: hash };
}

// Fixed code only: caller-provided commands, URLs outside the exact tunnel origin,
// redirects, account credentials, and private file contents are never accepted.
const PYTHON = String.raw`import base64, copy, hashlib, json, urllib.error, urllib.request

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

class CheckFailure(Exception):
    pass

test = json.load(open('/tmp/praxa-local-bridge-test.json', encoding='utf-8'))
opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
report = {'status': 'failed', 'checks': [], 'httpStatuses': {}, 'executedStatuses': {}}

def check(condition, code):
    if not condition:
        raise CheckFailure(code)
    report['checks'].append(code)

def request(envelope, reconcile=False):
    headers = {'Content-Type': 'application/json'}
    if reconcile:
        headers['x-praxa-reconcile'] = 'true'
    req = urllib.request.Request(test['origin'] + '/operations',
        data=json.dumps(envelope).encode('utf-8'), headers=headers, method='POST')
    try:
        response = opener.open(req, timeout=20)
    except urllib.error.HTTPError as error:
        response = error
    with response:
        payload = response.read(16385)
        if len(payload) > 16384:
            raise CheckFailure('response_too_large')
        try:
            return response.code, json.loads(payload)
        except (ValueError, UnicodeError):
            raise CheckFailure('response_not_json')

try:
    tampered = copy.deepcopy(test['write'])
    tampered['arguments']['path'] = 'tampered.txt'
    status, _ = request(tampered)
    report['httpStatuses']['tampered'] = status
    check(status == 403, 'tampered_request_denied')
    status, written = request(test['write'])
    report['httpStatuses']['write'] = status
    report['executedStatuses']['write'] = written.get('status')
    check(status == 200 and written.get('status') == 'completed'
        and written.get('result', {}).get('sha256') == test['expectedSha256'], 'signed_write_sha256')
    status, duplicate = request(test['write'])
    report['httpStatuses']['duplicate'] = status
    check(status == 200 and duplicate == written, 'duplicate_original_receipt')
    status, reconciled = request(test['write'], True)
    report['httpStatuses']['reconcile'] = status
    check(status == 200 and reconciled == written, 'reconcile_original_receipt')
    status, read = request(test['read'])
    report['httpStatuses']['read'] = status
    report['executedStatuses']['read'] = read.get('status')
    check(status == 200 and read.get('status') == 'completed'
        and read.get('result', {}).get('sha256') == test['expectedSha256'], 'signed_read_sha256')
    content = base64.b64decode(read['result']['contentBase64'], validate=True)
    check(hashlib.sha256(content).hexdigest() == test['expectedSha256']
        and content == b'Praxa live Cloudflare tunnel verification\n', 'signed_read_content')
    report['sha256'] = test['expectedSha256']
    report['status'] = 'passed'
except CheckFailure as error:
    report['errorCode'] = str(error)
except urllib.error.URLError:
    report['errorCode'] = 'https_request_failed'
except Exception:
    report['errorCode'] = 'python_test_failed'
print(json.dumps(report, separators=(',', ':')))
`;

function evidence(stdout: string, expectedSha256: string): Record<string, unknown> {
  if (stdout.length > 4096) throw new Refusal(502, 'invalid_sandbox_evidence');
  let item: Record<string, unknown>;
  try { item = JSON.parse(stdout); }
  catch { throw new Refusal(502, 'invalid_sandbox_evidence'); }
  const checks = Array.isArray(item.checks) ? item.checks.filter(value => CHECKS.includes(value)) : [];
  const statuses: Record<string, number> = {};
  if (item.httpStatuses && typeof item.httpStatuses === 'object') {
    for (const name of STATUSES) {
      const status = (item.httpStatuses as Record<string, unknown>)[name];
      if (typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599) statuses[name] = status;
    }
  }
  if (item.status !== 'passed' || JSON.stringify(checks) !== JSON.stringify(CHECKS) || item.sha256 !== expectedSha256 ||
    statuses.tampered !== 403 || STATUSES.filter(name => name !== 'tampered').some(name => statuses[name] !== 200) ||
    (item.executedStatuses as Record<string, unknown>)?.write !== 'completed' ||
    (item.executedStatuses as Record<string, unknown>)?.read !== 'completed') {
    const allowedErrors = [...CHECKS, 'response_too_large', 'response_not_json', 'https_request_failed', 'python_test_failed'];
    throw new Refusal(502, allowedErrors.includes(item.errorCode as typeof CHECKS[number])
      ? String(item.errorCode) : 'transport_verification_failed');
  }
  return { checks, httpStatuses: statuses, executedStatuses: { write: 'completed', read: 'completed' }, sha256: expectedSha256 };
}

export default {
  async fetch(request: Request, env: VerifierEnvironment): Promise<Response> {
    const url = new URL(request.url);
    if (request.method !== 'POST' || url.pathname !== '/verify' || url.search || request.headers.has('origin')) {
      return json({ error: { code: 'not_found' } }, 404);
    }
    if (!await authorized(request, env.TEST_BEARER)) return json({ error: { code: 'authentication_required' } }, 401);
    if (active) return json({ error: { code: 'verification_in_progress' } }, 409);
    let sandbox: Sandbox | undefined;
    let sandboxStopped = false;
    let stage = 'request_validation';
    let result: Record<string, unknown> | undefined;
    let failure: Refusal | undefined;
    active = true;
    try {
      const test = await validated(await boundedBody(request));
      stage = 'sandbox_create';
      const apiKey = await env.E2B_API_KEY.get();
      if (!apiKey) throw new Refusal(503, 'protected_e2b_key_unavailable');
      const signal = AbortSignal.timeout(150_000);
      sandbox = await Sandbox.create({ apiKey, timeoutMs: 180_000, requestTimeoutMs: 30_000, signal,
        allowInternetAccess: true, network: { allowPublicTraffic: false },
        lifecycle: { onTimeout: 'kill', autoResume: false }, envs: {},
        metadata: { praxa_kind: 'local-bridge-live-test', praxa_test: crypto.randomUUID() } });
      stage = 'sandbox_runner';
      await sandbox.files.write('/tmp/praxa-local-bridge-test.json', JSON.stringify(test), { requestTimeoutMs: 15_000, signal });
      await sandbox.files.write('/tmp/praxa-local-bridge-test.py', PYTHON, { requestTimeoutMs: 15_000, signal });
      const command = await sandbox.commands.run('python3 /tmp/praxa-local-bridge-test.py', {
        timeoutMs: 110_000, requestTimeoutMs: 120_000, signal, envs: {},
      });
      if (command.exitCode !== 0) throw new Refusal(502, 'sandbox_runner_failed');
      result = evidence(command.stdout, test.expectedSha256);
    } catch (error) {
      failure = error instanceof Refusal ? error : new Refusal(502, `${stage}_failed`);
    } finally {
      if (sandbox) {
        try { await sandbox.kill({ requestTimeoutMs: 15_000, signal: AbortSignal.timeout(15_000) }); sandboxStopped = true; }
        catch { failure = new Refusal(502, 'sandbox_cleanup_unconfirmed'); }
      }
      active = false;
    }
    const sandboxId = sandbox && /^[A-Za-z0-9_-]{1,100}$/u.test(sandbox.sandboxId) ? sandbox.sandboxId : undefined;
    if (failure) return json({ status: 'failed', error: { code: failure.code }, sandboxId, sandboxStopped }, failure.status);
    return json({ status: 'passed', proof: 'e2b_cloudflare_local_transport', liveE2B: true, sandboxId, sandboxStopped,
      harnessRuntimeAdmission: false, namedTunnelAccess: false, ...result });
  },
};
