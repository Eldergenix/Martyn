import { createPraxaClient, type PraxaClient } from "@praxa/agent-sdk";
import { createHash } from "node:crypto";
import { createPraxaClient as createPlatformClient, type PraxaClient as PlatformClient } from "@praxa/sdk";
import { readPraxaEnvironment } from "./praxa-environment.js";
import { createSharedPraxaProductResources } from "./praxa-platform-products.js";
import { DEFAULT_PRAXA_AGENT_CONFIGURATION, normalizePraxaAgentConfiguration, type PraxaAgentConfiguration } from "../praxa-agent-configuration.js";
export type { PraxaAgentConfiguration } from "../praxa-agent-configuration.js";

/** Both clients select the existing product; an arbitrary product is not an access grant. */
export function readPraxaAgentConfiguration(env: NodeJS.ProcessEnv = process.env, stored?: PraxaAgentConfiguration): PraxaAgentConfiguration | undefined {
  const values = readPraxaEnvironment(env);
  const configured = values.PRAXA_AGENT_API_URL?.trim() || values.EXPO_PUBLIC_AGENT_API_URL?.trim() || stored?.apiUrl || DEFAULT_PRAXA_AGENT_CONFIGURATION.apiUrl;
  const productId = values.PRAXA_PRODUCT_ID?.trim() || values.EXPO_PUBLIC_PRAXA_PRODUCT_ID?.trim() || stored?.productId || DEFAULT_PRAXA_AGENT_CONFIGURATION.productId;
  return normalizePraxaAgentConfiguration({ apiUrl: configured, productId });
}

export interface PraxaDesktopSession extends PraxaAgentConfiguration {
  readonly userId: string;
  readonly accountScope: string;
  readonly epoch: number;
  readonly accessToken: string;
}

export type PraxaDesktopClient = PraxaClient & { readonly platform: PlatformClient };

type AdmissionTimingEvent = { requestId: string; conversationId: string; idempotencyKey: string;
  stage: string; monotonicMs: number; elapsedMs: number; success?: boolean };
type AdmissionTiming = { requestId: string; conversationId: string; nonceHash: string; started: number };
type AdmissionTimingBucket = { requests: Map<string, AdmissionTiming>; ambiguous: boolean };
type FetchTiming = { timing: AdmissionTiming; bucket: AdmissionTimingBucket };
const ADMISSION_TIMING_STAGES = new Set(["token-before-start", "token-before-complete", "fetch-headers",
  "token-after-start", "token-after-complete", "response-body-start", "response-body-complete", "request-complete", "request-failed",
  "wrapper-correlation-ambiguous", "wrapper-correlation-unavailable"]);

/** A captured client cannot adopt another user's token, product or API after sign-out. */
export function createAccountBoundPraxaClient(options: {
  readonly session: PraxaDesktopSession;
  readonly getSession: () => Promise<PraxaDesktopSession>;
  readonly assertCurrent: () => void;
  readonly fetch?: typeof fetch;
}): PraxaDesktopClient {
  const captured = options.session;
  if (process.env.PRAXA_CLIENT_IDENTITY_TRACE === "1") {
    // Explicit diagnostic routing metadata only; never serialize the session.
    console.info(`PRAXA_CLIENT_IDENTITY ${JSON.stringify({ userId: captured.userId, productId: captured.productId, apiUrl: captured.apiUrl, epoch: captured.epoch })}`);
  }
  const transportTrace = process.env.PRAXA_CLIENT_TRANSPORT_TRACE === "1";
  let observationRequestSequence = 0;
  const timings = new Map<string, AdmissionTimingBucket>();
  let pendingTimings = 0, wrapperTracingDisabled = false;
  const timingKey = (conversationId: string, nonce: string) => JSON.stringify([conversationId, nonce]);
  function markTiming(timing: AdmissionTiming | undefined, stage: string, success?: boolean, at?: number): void {
    if (!timing || !ADMISSION_TIMING_STAGES.has(stage)) return;
    try {
      const monotonicMs = at ?? performance.now();
      console.info(`[praxa-client-transport] ${JSON.stringify({ requestId: timing.requestId,
        conversationId: timing.conversationId, nonceHash: timing.nonceHash, stage,
        epochMs: Date.now(), monotonicMs, elapsedMs: Math.max(0, monotonicMs - timing.started),
        ...(success === undefined ? {} : { success }) })}`);
    } catch { /* Optional diagnostics never change account or transport outcomes. */ }
  }
  function onRequestTiming(event: AdmissionTimingEvent): void {
    try {
      if (!transportTrace || !ADMISSION_TIMING_STAGES.has(event.stage)
        || !/^[0-9a-f-]{36}$/i.test(event.conversationId) || !/^[A-Za-z0-9_.:%/-]{1,256}$/.test(event.idempotencyKey)
        || !/^(platform|product):[1-9][0-9]*$/.test(event.requestId)
        || !Number.isFinite(event.monotonicMs) || !Number.isFinite(event.elapsedMs) || event.elapsedMs < 0
        || event.success !== undefined && typeof event.success !== "boolean") return;
      const key = timingKey(event.conversationId, event.idempotencyKey);
      const timing = { requestId: event.requestId, conversationId: event.conversationId,
        nonceHash: createHash("sha256").update(event.idempotencyKey).digest("hex"),
        started: event.monotonicMs - event.elapsedMs };
      if (event.stage === "token-before-start" && !wrapperTracingDisabled) {
        if (pendingTimings >= 64) {
          // Evicting active attempts could make an overlapping key look unique.
          wrapperTracingDisabled = true; timings.clear();
          markTiming(timing, "wrapper-correlation-unavailable", undefined, event.monotonicMs);
        } else {
          const bucket = timings.get(key) ?? { requests: new Map<string, AdmissionTiming>(), ambiguous: false };
          if (bucket.requests.size > 0) {
            bucket.ambiguous = true;
            markTiming(timing, "wrapper-correlation-ambiguous", undefined, event.monotonicMs);
          }
          bucket.requests.set(event.requestId, timing); pendingTimings += 1; timings.set(key, bucket);
        }
      }
      // SDK events carry their own exact attempt identity even when wrapper correlation is unavailable.
      markTiming(timing, event.stage, event.success, event.monotonicMs);
      if (event.stage === "request-complete" || event.stage === "request-failed") {
        const bucket = timings.get(key);
        if (bucket?.requests.delete(event.requestId)) pendingTimings -= 1;
        if (bucket?.requests.size === 0) timings.delete(key);
      }
    } catch { /* Never retain or emit request bodies, credentials, or errors. */ }
  }
  function fetchTiming(input: RequestInfo | URL, init?: RequestInit): FetchTiming | undefined {
    try {
      if (!transportTrace || wrapperTracingDisabled || init?.method !== "POST" || typeof init.body !== "string") return undefined;
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      const match = /\/conversations\/([0-9a-f-]{36})\/submissions$/i.exec(url.pathname);
      if (!match || url.origin !== new URL(captured.apiUrl).origin || url.search !== "?delivery=queued") return undefined;
      // Extract only the correlation key; the parsed payload is never retained or logged.
      const key: unknown = JSON.parse(init.body)?.idempotencyKey;
      const bucket = typeof key === "string" ? timings.get(timingKey(match[1]!, key)) : undefined;
      if (!bucket || bucket.ambiguous || bucket.requests.size !== 1) return undefined;
      return { timing: bucket.requests.values().next().value!, bucket };
    } catch { return undefined; }
  }
  function markFetchTiming(context: FetchTiming | undefined, stage: string, success?: boolean): void {
    if (!context || wrapperTracingDisabled || context.bucket.ambiguous || context.bucket.requests.size !== 1
      || context.bucket.requests.get(context.timing.requestId) !== context.timing) return;
    markTiming(context.timing, stage, success);
  }
  function observationTiming(input: RequestInfo | URL, init?: RequestInit) {
    try {
      if (!transportTrace || (init?.method ?? "GET") !== "GET") return undefined;
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      const match = /\/submissions\/([0-9a-f-]{36})\/events$/i.exec(url.pathname);
      if (!match || url.origin !== new URL(captured.apiUrl).origin) return undefined;
      const started = performance.now(), requestId = `observe-fetch:${++observationRequestSequence}`;
      const mark = (stage: "fetch-start" | "fetch-headers" | "token-after-start" | "token-after-complete", success?: boolean) => {
        try {
          const monotonicMs = performance.now();
          console.info(`[praxa-client-observation] ${JSON.stringify({ requestId, submissionId: match[1],
            stage, processId: process.pid, epochMs: Date.now(), monotonicMs,
            elapsedMs: Math.max(0, monotonicMs - started), elapsedClock: "monotonic",
            ...(success === undefined ? {} : { success }) })}`);
        } catch { /* Diagnostics never read the body or change observation outcomes. */ }
      };
      mark("fetch-start");
      return mark;
    } catch { return undefined; }
  }
  const currentToken = async () => {
    options.assertCurrent();
    const current = await options.getSession();
    options.assertCurrent();
    if (current.userId !== captured.userId || current.accountScope !== captured.accountScope
      || current.epoch !== captured.epoch || current.apiUrl !== captured.apiUrl || current.productId !== captured.productId) {
      throw new Error("The signed-in Praxa account changed.");
    }
    return current.accessToken;
  };
  const fetcher = options.fetch ?? globalThis.fetch.bind(globalThis);
  const authenticatedFetch: typeof fetch = async (input, init) => {
    const timing = fetchTiming(input, init);
    options.assertCurrent();
    const observeTiming = observationTiming(input, init);
    let response: Response;
    try { response = await fetcher(input, init); markFetchTiming(timing, "fetch-headers", true); observeTiming?.("fetch-headers", true); }
    catch (cause) { markFetchTiming(timing, "fetch-headers", false); observeTiming?.("fetch-headers", false); throw cause; }
    markFetchTiming(timing, "token-after-start");
    observeTiming?.("token-after-start");
    try { await currentToken(); markFetchTiming(timing, "token-after-complete", true); observeTiming?.("token-after-complete", true); }
    catch (cause) { markFetchTiming(timing, "token-after-complete", false); observeTiming?.("token-after-complete", false); throw cause; }
    options.assertCurrent();
    return response;
  };
  const configuration = { baseUrl: captured.apiUrl, productId: captured.productId, getAccessToken: currentToken, fetch: authenticatedFetch,
    ...(transportTrace ? { onRequestTiming } : {}) };
  const platform = createPlatformClient(configuration);
  return { ...createPraxaClient(configuration), ...createSharedPraxaProductResources(platform), platform };
}
