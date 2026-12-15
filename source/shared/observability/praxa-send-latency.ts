export const PRAXA_SEND_LATENCY_FAMILY = "praxa-send-latency";
export const PRAXA_SEND_LATENCY_MARKER = "[praxa-send-latency]";
export const PRAXA_CLIENT_LIFECYCLE_MARKER = "[praxa-client-lifecycle]";
export const PRAXA_TRANSCRIPT_PROBE_VERSION = "transcript-lifecycle-v1";
const STAGES = ["renderer-submit", "renderer-chat-created", "renderer-roster-returned", "renderer-chat-open-returned",
  "renderer-prepare", "renderer-rpc", "renderer-admission", "renderer-first-text",
  "renderer-viewport-current", "renderer-viewport-unmounted", "renderer-viewport-detached",
  "renderer-entry-unmounted", "renderer-entry-empty", "renderer-frame-invalidated",
  "renderer-commit", "renderer-visible-frame", "renderer-hidden-frame",
  "renderer-final-text", "renderer-final-commit", "renderer-final-visible-frame", "renderer-final-hidden-frame", "renderer-rejected", "renderer-unconfirmed",
  "coordinator-request", "coordinator-resolved", "coordinator-prepared", "coordinator-lookup", "coordinator-lookup-complete",
  "coordinator-models-complete", "coordinator-accounts-complete",
  "coordinator-post", "coordinator-admission", "coordinator-recovered", "coordinator-observe-start",
  "coordinator-stream-first-text", "coordinator-terminal-event", "coordinator-first-text", "coordinator-settled",
  "coordinator-rejected", "coordinator-unconfirmed"] as const;
export type PraxaLatencyStage = typeof STAGES[number];
export interface PraxaLatencyIdentity {
  readonly conversationId?: string;
  readonly nativeSubmissionId?: string;
  readonly nativeAgentId?: string;
  readonly entryId?: string;
  readonly observerPhase?: string;
  readonly outcome?: string;
  readonly viewportId?: string;
  readonly probeVersion?: typeof PRAXA_TRANSCRIPT_PROBE_VERSION;
}
export interface PraxaLatencyRecord extends PraxaLatencyIdentity {
  readonly surface: "renderer" | "coordinator";
  readonly stage: PraxaLatencyStage;
  readonly epochMs: number;
  readonly elapsedMs: number;
  readonly elapsedClock?: "monotonic" | "wall";
  /** Monotonic time since this process began observing the send. Never a cross-process clock subtraction. */
  readonly processElapsedMs?: number;
  readonly nonceHash: string;
  readonly desktopId: string;
}
const id = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_.:%/-]{1,512}$/.test(value);
const phase = new Set(["unmounted", "idle", "connecting", "loading", "live", "absent", "error", "closed"]);
const outcome = new Set(["completed", "failed", "aborted", "cancelled", "rejected", "unconfirmed"]);

/** Deliberately rebuild the record: callers cannot accidentally log prompts, headers, or errors. */
export function parsePraxaLatencyRecord(value: unknown): PraxaLatencyRecord | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  if (row.surface !== "renderer" && row.surface !== "coordinator" || !STAGES.includes(row.stage as PraxaLatencyStage)
    || typeof row.epochMs !== "number" || !Number.isFinite(row.epochMs) || row.epochMs < 0
    || typeof row.elapsedMs !== "number" || !Number.isFinite(row.elapsedMs) || row.elapsedMs < 0
    || typeof row.nonceHash !== "string" || !/^[a-f0-9]{64}$/.test(row.nonceHash) || !id(row.desktopId)) return undefined;
  const result: PraxaLatencyRecord = { surface: row.surface, stage: row.stage as PraxaLatencyStage,
    epochMs: row.epochMs, elapsedMs: row.elapsedMs,
    elapsedClock: row.elapsedClock === "monotonic" ? "monotonic" : "wall", nonceHash: row.nonceHash, desktopId: row.desktopId,
    ...(typeof row.processElapsedMs === "number" && Number.isFinite(row.processElapsedMs) && row.processElapsedMs >= 0
      ? { processElapsedMs: row.processElapsedMs } : {}),
    ...(id(row.conversationId) ? { conversationId: row.conversationId } : {}),
    ...(id(row.nativeSubmissionId) ? { nativeSubmissionId: row.nativeSubmissionId } : {}),
    ...(id(row.nativeAgentId) ? { nativeAgentId: row.nativeAgentId } : {}),
    ...(id(row.entryId) ? { entryId: row.entryId } : {}),
    ...(id(row.viewportId) ? { viewportId: row.viewportId } : {}),
    ...(row.probeVersion === PRAXA_TRANSCRIPT_PROBE_VERSION ? { probeVersion: PRAXA_TRANSCRIPT_PROBE_VERSION } : {}),
    ...(typeof row.observerPhase === "string" && phase.has(row.observerPhase) ? { observerPhase: row.observerPhase } : {}),
    ...(typeof row.outcome === "string" && outcome.has(row.outcome) ? { outcome: row.outcome } : {}) };
  return result;
}
export function logPraxaLatencyRecord(value: unknown): void {
  const record = parsePraxaLatencyRecord(value);
  if (record) console.info(`${PRAXA_SEND_LATENCY_MARKER} ${JSON.stringify(record)}`);
}
export interface PraxaLatencyToken {
  readonly desktopId: string;
  readonly startedAtMs: number;
  identity: PraxaLatencyIdentity;
  current(): boolean;
  matchesHash(hash: string): Promise<boolean>;
  mark(stage: PraxaLatencyStage, fields?: PraxaLatencyIdentity, epochMs?: number, monotonicMs?: number): void;
}

/** Ephemeral local timings only. Hashing and logging never delay a send or change its outcome. */
export function createPraxaLocalLatency(options: {
  readonly surface: PraxaLatencyRecord["surface"];
  readonly isCurrent: () => boolean;
  readonly getGeneration?: () => number;
  readonly write?: (record: PraxaLatencyRecord) => void;
  readonly epochNow?: () => number;
  readonly monotonicNow?: () => number;
}) {
  const tokens = new Map<string, PraxaLatencyToken>();
  let disposed = false;
  const epochNow = options.epochNow ?? Date.now, monotonicNow = options.monotonicNow ?? (() => performance.now());
  function begin(nonce: string, desktopId: string, enteredAtMs?: number, enteredMonotonicMs?: number): PraxaLatencyToken | undefined {
    try {
      if (disposed || !options.isCurrent() || !id(desktopId) || !nonce || nonce.length > 256) return undefined;
      const existing = tokens.get(nonce);
      if (existing?.current()) return existing.desktopId === desktopId ? existing : undefined;
      const generation = options.getGeneration?.() ?? 0, now = epochNow(), monotonic = monotonicNow();
      const startedAtMs = typeof enteredAtMs === "number" && Number.isFinite(enteredAtMs) && enteredAtMs > 0 && enteredAtMs <= now
        ? enteredAtMs : now;
      const startedMonotonicMs = enteredMonotonicMs !== undefined && Number.isFinite(enteredMonotonicMs)
        && enteredMonotonicMs >= 0 && enteredMonotonicMs <= monotonic ? enteredMonotonicMs
        : enteredAtMs === undefined ? monotonic : undefined;
      const hashed = globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(nonce))
        .then(bytes => [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, "0")).join(""));
      void hashed.catch(() => {});
      const marked = new Set<PraxaLatencyStage>();
      const token: PraxaLatencyToken = { desktopId, startedAtMs, identity: {},
        current: () => { try { return !disposed && (options.getGeneration?.() ?? 0) === generation && options.isCurrent(); } catch { return false; } },
        matchesHash: async hash => { try { return token.current() && await hashed === hash && token.current(); } catch { return false; } },
        mark(stage, fields = {}, capturedEpochMs, capturedMonotonicMs) {
          const epochMs = capturedEpochMs ?? epochNow();
          const monotonicMs = capturedMonotonicMs ?? (capturedEpochMs === undefined ? monotonicNow() : undefined);
          const monotonicElapsed = startedMonotonicMs !== undefined && monotonicMs !== undefined
            ? monotonicMs - startedMonotonicMs : undefined;
          if (!token.current() || marked.has(stage)) return;
          marked.add(stage);
          const captured = { ...token.identity, ...fields };
          void hashed.then(nonceHash => {
            if (!token.current()) return;
            const record = parsePraxaLatencyRecord({ surface: options.surface, stage, epochMs,
              elapsedMs: Math.max(0, monotonicElapsed ?? epochMs - startedAtMs),
              ...(monotonicMs === undefined ? {} : { processElapsedMs: Math.max(0, monotonicMs - monotonic) }),
              elapsedClock: monotonicElapsed === undefined ? "wall" : "monotonic", nonceHash, desktopId, ...captured });
            if (record) (options.write ?? logPraxaLatencyRecord)(record);
          }).catch(() => {});
        } };
      tokens.set(nonce, token);
      while (tokens.size > 64) { const oldest = tokens.keys().next().value; if (oldest === undefined) break; tokens.delete(oldest); }
      return token;
    } catch { return undefined; }
  }
  return { begin, get: (nonce: string) => tokens.get(nonce), values: () => tokens.values(),
    dispose() { disposed = true; tokens.clear(); } };
}
