import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

import { LOCAL_BRIDGE_MAX_ARGUMENT_BYTES, parseLocalBridgeEnvelope, parseLocalBridgeOperationResult,
  parseLocalDevice, verifyLocalBridgeEnvelope, type LocalBridgeEnvelope, type LocalBridgeOperationResult,
  type LocalDevice, type LocalDeviceState } from "@praxa/sdk/contracts";

import { executeLocalBridgeAction } from "./executor.js";
import { LocalBridgeJournal, localBridgeIntentHash } from "./journal.js";

type ExecutorOptions = Parameters<typeof executeLocalBridgeAction>[1];
export interface LocalBridgeHelperConfiguration {
  device: LocalDevice;
  roots: ExecutorOptions["roots"];
}
export interface LocalBridgeHelperOptions extends LocalBridgeHelperConfiguration {
  deviceToken: string;
  signingSecret: string;
  apiUrl: string;
  productId?: string;
  stateDir: string;
  browser?: ExecutorOptions["browser"];
  wake?: ExecutorOptions["wake"];
  ios?: ExecutorOptions["ios"];
  port?: number;
  fetch?: typeof fetch;
  execute?: typeof executeLocalBridgeAction;
  pollIntervalMs?: number;
  heartbeatIntervalMs?: number;
  requestTimeoutMs?: number;
  signal?: AbortSignal;
  /** Null or changed account/device/generation immediately retires this helper. */
  getConfiguration?: () => Promise<LocalBridgeHelperConfiguration | null>;
  getDeviceState?: () => LocalDeviceState | Promise<LocalDeviceState>;
  onRetired?: () => void;
}
export interface LocalBridgeHelper {
  url: string;
  port: number;
  stop(): Promise<void>;
  getStatus(): { status: "online" | "offline" | "revoked"; inflight: number };
}

class RequestFailure extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}
function reply(response: ServerResponse, status: number, value: unknown): void {
  if (response.destroyed || response.headersSent) return;
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store",
    "x-content-type-options": "nosniff" });
  response.end(JSON.stringify(value));
}
async function body(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.byteLength;
    if (size > LOCAL_BRIDGE_MAX_ARGUMENT_BYTES + 64 * 1024) throw new RequestFailure(413, "BODY_TOO_LARGE", "Local operation exceeds the request limit");
    chunks.push(bytes);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new RequestFailure(400, "INVALID_OPERATION", "Invalid local operation request"); }
}
function headerFlag(request: IncomingMessage, primary: string, alias: string): boolean {
  return ["1", "true"].includes(String(request.headers[primary] ?? request.headers[alias] ?? "").toLowerCase());
}
function safeError(error: unknown): { code: string; message: string } {
  // OS messages include full private paths; transport errors must never disclose those.
  const code = typeof (error as { code?: unknown })?.code === "string" ? String((error as { code: string }).code) : "LOCAL_OPERATION_FAILED";
  return { code: /^[A-Za-z0-9_.:-]{1,100}$/u.test(code) ? code : "LOCAL_OPERATION_FAILED",
    message: "The local operation failed. Check the selected resource and current computer permissions." };
}
function abortableDelay(milliseconds: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise(resolve => {
    const finish = () => { clearTimeout(timer); signal.removeEventListener("abort", finish); resolve(); };
    const timer = setTimeout(finish, milliseconds);
    timer.unref?.();
    signal.addEventListener("abort", finish, { once: true });
  });
}

/** Start a loopback origin for cloudflared and the authenticated outbound fallback. */
export async function startLocalBridgeHelper(options: LocalBridgeHelperOptions): Promise<LocalBridgeHelper> {
  const initialDevice = parseLocalDevice(options.device);
  if (!options.deviceToken || !options.signingSecret) throw new Error("Local Bridge credentials are missing");
  if (initialDevice.state === "revoked") throw new Error("Local Bridge device is revoked");
  const apiUrl = options.apiUrl.replace(/\/$/u, "");
  let trustedGatewayTime = false;
  if (apiUrl) {
    const parsed = new URL(apiUrl);
    if (parsed.username || parsed.password || (parsed.protocol !== "https:" &&
      !(parsed.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname)))) {
      throw new Error("Local Bridge gateway must use HTTPS");
    }
    trustedGatewayTime = parsed.protocol === "https:";
  }
  const journal = await LocalBridgeJournal.open(options.stateDir);
  const controller = new AbortController();
  const fetcher = options.fetch ?? fetch;
  const execute = options.execute ?? executeLocalBridgeAction;
  let remoteDevice = initialDevice;
  let closed = false;
  let retired = false;
  let inferredState: LocalDeviceState = "online";
  let stopPromise: Promise<void> | undefined;
  let serial = Promise.resolve();
  let flushing = false;
  let gatewayClock: { time: number; wall: number; monotonic: number; age: number } | undefined;
  const elapsed = (wall: number, monotonic: number): number =>
    Math.max(0, Date.now() - wall, performance.now() - monotonic);
  const verificationTime = (): number => {
    if (!gatewayClock) return Date.now();
    const age = gatewayClock.age = Math.max(gatewayClock.age, elapsed(gatewayClock.wall, gatewayClock.monotonic));
    // A cached clock cannot authorize effects indefinitely after disconnecting.
    return age <= 90_000 ? gatewayClock.time + age : Number.NaN;
  };
  const inflight = new Map<string, { intentHash: string; controller: AbortController; started: boolean; promise: Promise<LocalBridgeOperationResult> }>();
  const identityMatches = (device: LocalDevice) => device.id === initialDevice.id && device.userId === initialDevice.userId && device.generation === initialDevice.generation;
  const retire = () => {
    if (retired) return;
    retired = true;
    controller.abort();
    for (const entry of inflight.values()) entry.controller.abort();
    options.onRetired?.();
    // Let a current refusal response finish before closing loopback connections.
    setImmediate(() => { void stop(); });
  };
  const configuration = async (): Promise<LocalBridgeHelperConfiguration> => {
    if (closed || retired || options.signal?.aborted) throw new RequestFailure(410, "DEVICE_RETIRED", "This computer connection is no longer available");
    const current = options.getConfiguration ? await options.getConfiguration() : { device: initialDevice, roots: options.roots };
    if (closed || retired || !current || !identityMatches(current.device) || !identityMatches(remoteDevice) ||
      current.device.state === "revoked" || remoteDevice.state === "revoked") {
      retire();
      throw new RequestFailure(410, "DEVICE_RETIRED", "This computer connection is no longer available");
    }
    const local = parseLocalDevice(current.device);
    const remoteRoots = new Set(remoteDevice.roots.map(root => root.id));
    const localRoots = new Set(local.roots.map(root => root.id));
    const roots = current.roots.filter(root => localRoots.has(root.id) && remoteRoots.has(root.id));
    return { roots, device: { ...local, roots: roots.map(root => ({ id: root.id, label: root.label })),
      capabilities: local.capabilities.filter(capability => remoteDevice.capabilities.includes(capability)),
      browserOrigins: local.browserOrigins.filter(origin => remoteDevice.browserOrigins.includes(origin)),
      backgroundEnabled: local.backgroundEnabled && remoteDevice.backgroundEnabled } };
  };
  const authenticate = async (value: unknown, reconcile: boolean): Promise<{ envelope: LocalBridgeEnvelope; current: LocalBridgeHelperConfiguration }> => {
    const current = await configuration();
    let envelope: LocalBridgeEnvelope;
    try { envelope = parseLocalBridgeEnvelope(value); }
    catch { throw new RequestFailure(400, "INVALID_OPERATION", "Invalid local operation envelope"); }
    // Reconciliation authenticates the original request even after its grant expires.
    // It can only return that admitted request's state, and can never run an effect.
    const expected = { userId: current.device.userId, deviceId: current.device.id, generation: current.device.generation,
      capabilities: current.device.capabilities, roots: current.device.roots, browserOrigins: current.device.browserOrigins,
      now: verificationTime() };
    if (!await verifyLocalBridgeEnvelope(envelope, options.signingSecret, reconcile ? undefined : expected) ||
      envelope.userId !== expected.userId || envelope.deviceId !== expected.deviceId || envelope.generation !== expected.generation) {
      throw new RequestFailure(403, "OPERATION_NOT_AUTHORIZED", "The local operation is not authorized for this computer");
    }
    if (closed || retired) throw new RequestFailure(410, "DEVICE_RETIRED", "This computer connection is no longer available");
    return { envelope, current };
  };
  const accept = async (envelope: LocalBridgeEnvelope): Promise<LocalBridgeOperationResult> => {
    if (closed || retired) throw new RequestFailure(410, "DEVICE_RETIRED", "This computer connection is no longer available");
    const intentHash = localBridgeIntentHash(envelope);
    const known = journal.get(envelope.operationId);
    const pending = inflight.get(envelope.operationId);
    if ((known && known.intentHash !== intentHash) || (pending && pending.intentHash !== intentHash)) {
      throw new RequestFailure(409, "OPERATION_ID_CONFLICT", "This operation ID already belongs to a different request");
    }
    if (pending) return pending.promise;
    if (known) return known.outcome;
    const abort = new AbortController();
    let complete!: (result: LocalBridgeOperationResult) => void;
    let fail!: (error: unknown) => void;
    const promise = new Promise<LocalBridgeOperationResult>((resolve, reject) => { complete = resolve; fail = reject; });
    // Reserve the ID synchronously so concurrent HTTP/poll delivery cannot admit it twice.
    const entry = { intentHash, controller: abort, started: false, promise };
    inflight.set(envelope.operationId, entry);
    try { await journal.begin(envelope); }
    catch (error) { inflight.delete(envelope.operationId); fail(error); return promise; }
    const run = async () => {
      let outcome: LocalBridgeOperationResult;
      let executionFinished = false;
      try {
        if (abort.signal.aborted || closed || retired) {
          outcome = { operationId: envelope.operationId, status: "cancelled" };
        } else {
          // Queued requests recheck the account and reduced grants immediately before effects.
          const { current } = await authenticate(envelope, false);
          if (abort.signal.aborted) outcome = { operationId: envelope.operationId, status: "cancelled" };
          else {
            entry.started = true;
            const result = await execute(envelope, { roots: current.roots, stateDir: options.stateDir,
              ...(options.browser ? { browser: options.browser } : {}), ...(options.wake ? { wake: options.wake } : {}),
              ...(options.ios ? { ios: options.ios } : {}), signal: abort.signal });
            executionFinished = true;
            if (abort.signal.aborted) outcome = { operationId: envelope.operationId, status: "outcome_unknown",
              error: { code: "CANCELLED_WITH_POSSIBLE_EFFECTS", message: "Execution stopped, but the operation may have made changes. Reconcile before retrying." } };
            else {
              const browserStatus = envelope.action.startsWith("browser.") && result && typeof result === "object" ? (result as { status?: string }).status : undefined;
              if (["denied", "needs_user", "needs_unlock"].includes(browserStatus ?? "")) {
                if (browserStatus === "needs_unlock") inferredState = "needs_unlock";
                outcome = parseLocalBridgeOperationResult({ operationId: envelope.operationId, status: "failed", result,
                  error: { code: browserStatus === "denied" ? "BROWSER_DENIED" : browserStatus === "needs_unlock" ? "NEEDS_UNLOCK" : "NEEDS_USER",
                    message: browserStatus === "needs_unlock" ? "Unlock this computer to continue the browser action." :
                      browserStatus === "needs_user" ? "This browser action requires the user's attention." : "The browser action was not permitted." } });
              } else {
                if (envelope.action.startsWith("browser.")) inferredState = "online";
                outcome = parseLocalBridgeOperationResult({ operationId: envelope.operationId, status: "completed", result });
              }
            }
          }
        }
      } catch (error) {
        const unknown = entry.started && (executionFinished || abort.signal.aborted || (error as { outcomeUnknown?: boolean })?.outcomeUnknown === true || (error as { code?: string })?.code === "OUTCOME_UNKNOWN");
        outcome = { operationId: envelope.operationId, status: unknown ? "outcome_unknown" : "failed", error: safeError(error) };
      }
      try { await journal.settle(envelope.operationId, outcome); complete(outcome); }
      catch {
        // The synced RUNNING admission stays conservative if outcome persistence fails.
        complete({ operationId: envelope.operationId, status: "outcome_unknown",
          error: { code: "OUTCOME_NOT_PERSISTED", message: "The operation outcome could not be saved. Reconcile before retrying." } });
      } finally { inflight.delete(envelope.operationId); void flushResults(); }
    };
    serial = serial.then(run, run);
    return promise;
  };
  const server = createServer((request, response) => {
    void (async () => {
      if (request.method !== "POST" || request.url !== "/operations") throw new RequestFailure(404, "NOT_FOUND", "Local Bridge endpoint not found");
      if (request.headers.origin) throw new RequestFailure(403, "BROWSER_REQUEST_DENIED", "Browser-origin requests are not accepted by the local helper");
      const cancel = headerFlag(request, "x-praxa-cancel", "x-praxa-local-cancel");
      const reconcile = cancel || headerFlag(request, "x-praxa-reconcile", "x-praxa-local-reconcile");
      const { envelope } = await authenticate(await body(request), reconcile);
      if (reconcile) {
        const known = journal.get(envelope.operationId);
        if (!known) throw new RequestFailure(404, "OPERATION_NOT_FOUND", "The operation has not been admitted on this computer");
        if (known.intentHash !== localBridgeIntentHash(envelope)) throw new RequestFailure(409, "OPERATION_ID_CONFLICT", "This operation ID belongs to a different request");
        if (cancel) inflight.get(envelope.operationId)?.controller.abort();
        reply(response, 200, known.outcome);
      } else reply(response, 200, await accept(envelope));
    })().catch(error => {
      if (error instanceof RequestFailure) reply(response, error.status, { error: { code: error.code, message: error.message } });
      else reply(response, 500, { error: { code: "HELPER_FAILED", message: "The local helper could not process the operation" } });
    });
  });
  server.requestTimeout = options.requestTimeoutMs ?? 130_000;
  server.headersTimeout = 10_000;
  server.maxConnections = 32;
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(options.port ?? 18473, "127.0.0.1", () => { server.off("error", reject); resolve(); }); });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Local Bridge listener did not start");
  const endpoint = (action: string) => `${apiUrl}/api/local-device/${encodeURIComponent(initialDevice.id)}/${action}`;
  const post = async (action: string, value: unknown): Promise<Response> => {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(options.requestTimeoutMs ?? 30_000)]);
    const startedWall = Date.now(), startedMonotonic = performance.now();
    const response = await fetcher(endpoint(action), { method: "POST", headers: { "content-type": "application/json",
      authorization: `Bearer ${options.deviceToken}`, ...(options.productId ? { "x-praxa-product-id": options.productId } : {}) },
      body: JSON.stringify(value), signal, redirect: "error" });
    if ([401, 403, 410].includes(response.status)) retire();
    if (!response.ok) throw new Error("Local Bridge gateway request failed");
    if (trustedGatewayTime && !response.redirected) {
      const date = response.headers.get("date");
      const parsedDate = date ? Date.parse(date) : Number.NaN;
      // Accept only the gateway's canonical HTTP Date. Round up its one-second
      // precision and request duration so latency cannot extend a grant's life.
      if (Number.isFinite(parsedDate) && new Date(parsedDate).toUTCString() === date) {
        const duration = elapsed(startedWall, startedMonotonic);
        if (duration <= 90_000) gatewayClock = { time: parsedDate + 1_000 + duration,
          wall: Date.now(), monotonic: performance.now(), age: 0 };
      }
    }
    return response;
  };
  const updateRemote = (value: unknown) => {
    const next = parseLocalDevice(value);
    if (!identityMatches(next) || next.state === "revoked") { retire(); return; }
    remoteDevice = next;
    // The gateway can reduce grants, never add locally unapproved resources.
  };
  async function flushResults(): Promise<void> {
    if (!apiUrl || closed || retired || flushing) return;
    flushing = true;
    try {
      for (const entry of journal.pendingResults()) {
        if (closed || retired) break;
        await post("results", { envelope: entry.envelope, ...entry.outcome });
        await journal.markDelivered(entry.envelope.operationId);
      }
    } catch { /* Durable results retry on the next poll/heartbeat, never their effects. */ }
    finally { flushing = false; }
  }
  const poll = async () => {
    while (!controller.signal.aborted) {
      try {
        await configuration();
        await flushResults();
        const response = await post("poll", { generation: initialDevice.generation });
        const value = await response.json() as { device?: unknown; envelopes?: unknown };
        if (value.device !== undefined) updateRemote(value.device);
        if (!retired && Array.isArray(value.envelopes)) for (const valueEnvelope of value.envelopes) {
          // A signed but expired/reduced grant is durably refused by accept's
          // execution-time check, so dispatch can settle without an unknown effect.
          try { const { envelope } = await authenticate(valueEnvelope, true); void accept(envelope).catch(() => {}); }
          catch { /* Invalid/stale requests are refused; the gateway reconciles dispatch. */ }
        }
      } catch { /* A network disconnect preserves the journal and outbound retry loop. */ }
      await abortableDelay(options.pollIntervalMs ?? 1_000, controller.signal);
    }
  };
  const heartbeat = async () => {
    while (!controller.signal.aborted) {
      try {
        await configuration();
        const state = await options.getDeviceState?.() ?? inferredState;
        if (state === "revoked") { retire(); break; }
        const response = await post("heartbeat", { status: state, generation: initialDevice.generation });
        const value = await response.json() as { device?: unknown };
        if (value.device !== undefined) updateRemote(value.device);
        await flushResults();
      } catch { /* Availability failures do not discard pending outcomes. */ }
      await abortableDelay(options.heartbeatIntervalMs ?? 15_000, controller.signal);
    }
  };
  function stop(): Promise<void> {
    if (stopPromise) return stopPromise;
    closed = true;
    controller.abort();
    for (const entry of inflight.values()) entry.controller.abort();
    options.signal?.removeEventListener("abort", retire);
    const active = [...inflight.values()].map(entry => entry.promise);
    const listenerClosed = new Promise<void>(resolve => {
      const fallback = setTimeout(() => server.closeAllConnections(), 1_000);
      fallback.unref();
      server.close(() => { clearTimeout(fallback); resolve(); });
      server.closeIdleConnections();
    });
    // Finish journaling cooperative cancellations before a replacement helper can
    // recover the same directory. Pending effects retain their uncertain outcome.
    stopPromise = Promise.all([listenerClosed, Promise.allSettled(active)]).then(() => {});
    return stopPromise;
  }
  options.signal?.addEventListener("abort", retire, { once: true });
  if (options.signal?.aborted) retire();
  if (apiUrl && !closed) { void poll(); void heartbeat(); }
  return { url: `http://127.0.0.1:${address.port}`, port: address.port, stop,
    getStatus: () => ({ status: retired ? "revoked" : closed ? "offline" : "online", inflight: inflight.size }) };
}
