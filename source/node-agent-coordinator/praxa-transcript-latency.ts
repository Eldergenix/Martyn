import type { AdmissionReceipt, AgentConversationObservation } from "@praxa/agent-sdk";
import { createPraxaLocalLatency, logPraxaLatencyRecord, PRAXA_CLIENT_LIFECYCLE_MARKER, PRAXA_SEND_LATENCY_FAMILY, PRAXA_TRANSCRIPT_PROBE_VERSION } from "../shared/observability/praxa-send-latency.js";
import type { PraxaCatalogAddress } from "./praxa-catalog.js";

type PlatformStage = "coordinator-observe-start" | "coordinator-stream-first-text" | "coordinator-terminal-event";
type Stamp = { epochMs: number; monotonicMs: number };
type NativeTiming = { firstTextAtMs?: number; firstTextMonotonicMs?: number;
  settledAtMs?: number; settledMonotonicMs?: number; outcome?: string; stages?: Partial<Record<PlatformStage, Stamp>> };
type Snapshot = ReturnType<AgentConversationObservation["getSnapshot"]>;
const key = (conversationId: string, agentId: string, submissionId: string) => JSON.stringify([conversationId, agentId, submissionId]);

/** SDK materialization time, not provider token time. No text is retained or emitted. */
export function createPraxaTranscriptLatency(options: {
  readonly assertCurrent: () => void;
  readonly postEvent: (family: string, payload: unknown) => void;
}) {
  console.info(`${PRAXA_CLIENT_LIFECYCLE_MARKER} ${JSON.stringify({ module: "coordinator-transcript-latency",
    event: "instantiated", probeVersion: PRAXA_TRANSCRIPT_PROBE_VERSION })}`);
  const local = createPraxaLocalLatency({ surface: "coordinator",
    isCurrent: () => { try { options.assertCurrent(); return true; } catch { return false; } },
    write: record => { logPraxaLatencyRecord(record); options.postEvent(PRAXA_SEND_LATENCY_FAMILY, record); } });
  const native = new Map<string, NativeTiming>();
  function flush(): void {
    for (const token of local.values()) {
      const { conversationId, nativeAgentId, nativeSubmissionId } = token.identity;
      if (!token.current() || !conversationId || !nativeAgentId || !nativeSubmissionId) continue;
      const timing = native.get(key(conversationId, nativeAgentId, nativeSubmissionId));
      for (const [stage, stamp] of Object.entries(timing?.stages ?? {})) {
        token.mark(stage as PlatformStage, { probeVersion: PRAXA_TRANSCRIPT_PROBE_VERSION }, stamp.epochMs, stamp.monotonicMs);
      }
      if (timing?.firstTextAtMs !== undefined) token.mark("coordinator-first-text", {}, timing.firstTextAtMs, timing.firstTextMonotonicMs);
      if (timing?.settledAtMs !== undefined) token.mark("coordinator-settled",
        timing.outcome === undefined ? {} : { outcome: timing.outcome }, timing.settledAtMs, timing.settledMonotonicMs);
    }
  }
  return {
    begin(nonce: string, desktopId: string, enteredAtMs?: number) { local.begin(nonce, desktopId, enteredAtMs)?.mark("coordinator-request"); },
    resolved(nonce: string, address: PraxaCatalogAddress, observerPhase = "unmounted") {
      const token = local.get(nonce); if (!token) return;
      token.identity = { ...token.identity, conversationId: address.conversationId, nativeAgentId: address.agentId };
      token.mark("coordinator-resolved", { observerPhase });
    },
    mark: (nonce: string, stage: Parameters<NonNullable<ReturnType<typeof local.get>>["mark"]>[0]) => local.get(nonce)?.mark(stage),
    receipt(nonce: string, address: PraxaCatalogAddress, receipt: AdmissionReceipt, recovered = false) {
      const token = local.get(nonce); if (!token) return;
      token.identity = { conversationId: address.conversationId, nativeAgentId: address.agentId, nativeSubmissionId: receipt.submissionId };
      token.mark(recovered ? "coordinator-recovered" : "coordinator-admission"); flush();
    },
    observePlatformStage(address: PraxaCatalogAddress, submissionId: string, stage: PlatformStage, captured?: Stamp) {
      if (![...local.values()].some(token => token.current() && token.identity.conversationId === address.conversationId
        && token.identity.nativeAgentId === address.agentId
        && (!token.identity.nativeSubmissionId || token.identity.nativeSubmissionId === submissionId))) return;
      const id = key(address.conversationId, address.agentId, submissionId), previous = native.get(id) ?? {};
      if (previous.stages?.[stage]) return;
      // These are local SDK delivery boundaries, not provider token or durable
      // completion timestamps. Delayed receipt binding retains the capture.
      native.set(id, { ...previous, stages: { ...previous.stages,
        [stage]: captured ?? { epochMs: Date.now(), monotonicMs: performance.now() } } });
      while (native.size > 256) { const oldest = native.keys().next().value; if (oldest === undefined) break; native.delete(oldest); }
      flush();
    },
    observePlatform(address: PraxaCatalogAddress, submissionId: string, hasText: boolean, outcome?: string) {
      if (![...local.values()].some(token => token.current() && token.identity.conversationId === address.conversationId
        && token.identity.nativeAgentId === address.agentId
        && (!token.identity.nativeSubmissionId || token.identity.nativeSubmissionId === submissionId))) return;
      const id = key(address.conversationId, address.agentId, submissionId), previous = native.get(id) ?? {};
      const epochMs = Date.now(), monotonicMs = performance.now();
      native.set(id, { ...previous,
        ...(hasText && previous.firstTextAtMs === undefined ? { firstTextAtMs: epochMs, firstTextMonotonicMs: monotonicMs } : {}),
        ...(outcome && previous.settledAtMs === undefined ? { settledAtMs: epochMs, settledMonotonicMs: monotonicMs, outcome } : {}) });
      while (native.size > 256) { const oldest = native.keys().next().value; if (oldest === undefined) break; native.delete(oldest); }
      flush();
    },
    observe(address: PraxaCatalogAddress, agentId: string, snapshot: Snapshot) {
      const tokens = [...local.values()].filter(token => token.current() && token.identity.conversationId === address.conversationId
        && token.identity.nativeAgentId === agentId);
      if (!tokens.length) return;
      const candidates = new Set(tokens.flatMap(token => token.identity.nativeSubmissionId ? [token.identity.nativeSubmissionId] : []));
      if (tokens.some(token => !token.identity.nativeSubmissionId)) {
        for (const message of snapshot.conversation?.messages.slice(-16) ?? []) if (message.submissionId) candidates.add(message.submissionId);
        for (const settlement of snapshot.conversation?.settlements.slice(-16) ?? []) candidates.add(settlement.submissionId);
      }
      const epochMs = Date.now(), monotonicMs = performance.now();
      for (const message of snapshot.conversation?.messages ?? []) {
        if (!message.submissionId || !candidates.has(message.submissionId) || message.display !== "visible" || message.role !== "assistant"
          || !message.parts.some(part => part.type === "text" && part.text.trim().length > 0)) continue;
        const id = key(address.conversationId, agentId, message.submissionId), previous = native.get(id) ?? {};
        if (previous.firstTextAtMs === undefined) native.set(id, { ...previous, firstTextAtMs: epochMs, firstTextMonotonicMs: monotonicMs });
      }
      for (const settlement of snapshot.conversation?.settlements ?? []) {
        if (!candidates.has(settlement.submissionId)) continue;
        const id = key(address.conversationId, agentId, settlement.submissionId), previous = native.get(id) ?? {};
        if (previous.settledAtMs === undefined) native.set(id, { ...previous, settledAtMs: epochMs,
          settledMonotonicMs: monotonicMs, outcome: settlement.outcome });
      }
      while (native.size > 256) { const oldest = native.keys().next().value; if (oldest === undefined) break; native.delete(oldest); }
      flush();
    },
    dispose() { local.dispose(); native.clear(); },
  };
}
export type PraxaTranscriptLatency = ReturnType<typeof createPraxaTranscriptLatency>;
