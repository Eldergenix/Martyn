import { responseTextForDisplay } from "../../../source/shared/inference-response-metadata";
import { groupMessageDisplayText } from "../../../source/shared/group-message-display";
import { createPraxaLocalLatency, logPraxaLatencyRecord, parsePraxaLatencyRecord, PRAXA_CLIENT_LIFECYCLE_MARKER,
  PRAXA_TRANSCRIPT_PROBE_VERSION, type PraxaLatencyStage } from "../../../source/shared/observability/praxa-send-latency";

type Stamp = { epochMs: number; monotonicMs: number; viewportId?: string };
type FrameBinding = { container: HTMLElement; row: HTMLElement };
type RenderTiming = { received: Stamp; committed?: Stamp; frame?: Stamp; visibleFrame?: Stamp; framePending?: FrameBinding };
type TextTiming = { entryId: string; first: RenderTiming; final?: RenderTiming & { content: string };
  probes?: Map<PraxaLatencyStage, Stamp> };
const now = (): Stamp => ({ epochMs: Date.now(), monotonicMs: performance.now() });
const key = (generation: number, desktopId: string, agentId: string, nativeId: string) => JSON.stringify([generation, desktopId, agentId, nativeId]);
const record = (value: unknown): Record<string, unknown> | undefined => value && typeof value === "object" && !Array.isArray(value)
  ? value as Record<string, unknown> : undefined;

type RenderedEntry = { id: string; isStreaming?: boolean; streaming?: boolean; text?: string; message?: unknown };

type RendererOptions = { readonly isCurrent: () => boolean; readonly getGeneration: () => number;
  readonly write?: Parameters<typeof createPraxaLocalLatency>[0]["write"] };

function recordRenderedFrames(options: RendererOptions, received: Map<string, TextTiming>, flush: () => void,
  desktopId: string, entries: readonly RenderedEntry[], container: HTMLElement | null,
  isCurrentViewport: () => boolean, viewportId?: string) {
  if (!options.isCurrent()) return;
  const generation = options.getGeneration(), rows = new Map(entries.map(entry => [entry.id, entry]));
  const committedAt = { ...now(), ...(viewportId ? { viewportId } : {}) };
  const prefix = JSON.stringify([generation, desktopId]).slice(0, -1) + ",";
  for (const [id, timing] of received) {
    if (!id.startsWith(prefix)) continue;
    const probe = (stage: PraxaLatencyStage) => {
      timing.probes ??= new Map();
      if (!timing.probes.has(stage)) timing.probes.set(stage, { ...now(), ...(viewportId ? { viewportId } : {}) });
    };
    if (!container) { probe("renderer-viewport-unmounted"); continue; }
    if (!container.isConnected || !isCurrentViewport()) { probe("renderer-viewport-detached"); continue; }
    probe("renderer-viewport-current");
    if (!rows.has(timing.entryId)) { probe("renderer-entry-unmounted"); continue; }
    const entry = rows.get(timing.entryId)!;
    const sourceText = entry.text ?? record(entry.message)?.content;
    // Compare committed source props using the same display projection, never Markdown against DOM text.
    const finalMatches = timing.final && entry.isStreaming !== true && entry.streaming !== true && sourceText === timing.final.content;
    for (const value of [timing.first, finalMatches ? timing.final : undefined]) {
      if (!value || value.visibleFrame) continue;
      const row = [...container.querySelectorAll<HTMLElement>("[data-entry-id]")].find(candidate => candidate.dataset.entryId === timing.entryId);
      if (!row?.isConnected) { probe("renderer-entry-unmounted"); continue; }
      if (!row.textContent?.trim()) { probe("renderer-entry-empty"); continue; }
      if (value.framePending?.container === container && value.framePending.row === row) continue;
      value.committed ??= committedAt;
      const pending = value.framePending = { container, row };
      // Pre-paint viewport geometry is a render proxy, not pixel-proof timing.
      requestAnimationFrame(() => {
        if (value.framePending !== pending) return;
        value.framePending = undefined;
        if (!options.isCurrent() || options.getGeneration() !== generation) return;
        if (!isCurrentViewport() || !container.isConnected || !row.isConnected
          || container.contains?.(row) === false || !row.textContent?.trim()) {
          probe("renderer-frame-invalidated"); flush(); return;
        }
        const viewport = container.getBoundingClientRect(), bounds = row.getBoundingClientRect();
        const visible = container.ownerDocument.visibilityState === "visible" && bounds.width > 0 && bounds.height > 0
          && bounds.bottom > viewport.top && bounds.top < viewport.bottom && bounds.right > viewport.left && bounds.left < viewport.right;
        const frame = { ...now(), ...(viewportId ? { viewportId } : {}) };
        value.frame ??= frame;
        if (visible) value.visibleFrame ??= frame;
        flush();
      });
    }
  }
  flush();
}

/** Receipt identity links the current send to text; historical rows cannot become its first response. */
export function createPraxaRendererLatency(options: RendererOptions) {
  console.info(`${PRAXA_CLIENT_LIFECYCLE_MARKER} ${JSON.stringify({ module: "renderer-transcript-latency",
    event: "instantiated", probeVersion: PRAXA_TRANSCRIPT_PROBE_VERSION })}`);
  const local = createPraxaLocalLatency({ ...options, surface: "renderer" });
  const received = new Map<string, TextTiming>();
  let rendered: { desktopId: string; entries: readonly RenderedEntry[]; container: HTMLElement | null; generation: number } | undefined;
  let boundViewport: HTMLElement | null | undefined;
  const viewportIds = new WeakMap<HTMLElement, string>();
  let viewportSerial = 0;
  const viewportId = (viewport: HTMLElement | null) => {
    if (!viewport) return undefined;
    let id = viewportIds.get(viewport);
    if (!id) { id = `viewport-${++viewportSerial}`; viewportIds.set(viewport, id); }
    return id;
  };
  let document: Document | undefined;
  const sampleRendered = () => {
    const current = rendered;
    if (!current || current.generation !== options.getGeneration()) return;
    recordRenderedFrames(options, received, flush, current.desktopId, current.entries, current.container,
      () => rendered?.container === current.container && rendered?.desktopId === current.desktopId
        && rendered?.generation === current.generation && (boundViewport === undefined || boundViewport === current.container),
      viewportId(current.container));
  };
  const onVisibilityChange = () => {
    // A hidden commit cannot consume the later first frame the user can see.
    if (document?.visibilityState !== "visible" || !rendered || rendered.generation !== options.getGeneration()) return;
    sampleRendered();
  };
  function flush(): void {
    for (const token of local.values()) {
      const { nativeAgentId, nativeSubmissionId } = token.identity;
      if (!token.current() || !nativeAgentId || !nativeSubmissionId) continue;
      const timing = received.get(key(options.getGeneration(), token.desktopId, nativeAgentId, nativeSubmissionId));
      if (!timing) continue;
      const identity = { entryId: timing.entryId };
      for (const [stage, stamp] of timing.probes ?? []) token.mark(stage,
        { ...identity, viewportId: stamp.viewportId, probeVersion: PRAXA_TRANSCRIPT_PROBE_VERSION }, stamp.epochMs, stamp.monotonicMs);
      for (const [kind, value] of [["first", timing.first], ["final", timing.final]] as const) {
        if (!value) continue;
        token.mark(kind === "first" ? "renderer-first-text" : "renderer-final-text", identity, value.received.epochMs, value.received.monotonicMs);
        if (value.committed) token.mark(kind === "first" ? "renderer-commit" : "renderer-final-commit",
          { ...identity, viewportId: value.committed.viewportId, probeVersion: PRAXA_TRANSCRIPT_PROBE_VERSION },
          value.committed.epochMs, value.committed.monotonicMs);
        if (value.frame && value.frame !== value.visibleFrame) token.mark(kind === "first" ? "renderer-hidden-frame" : "renderer-final-hidden-frame",
          { ...identity, viewportId: value.frame.viewportId, probeVersion: PRAXA_TRANSCRIPT_PROBE_VERSION },
          value.frame.epochMs, value.frame.monotonicMs);
        if (value.visibleFrame) token.mark(kind === "first" ? "renderer-visible-frame" : "renderer-final-visible-frame",
          { ...identity, viewportId: value.visibleFrame.viewportId, probeVersion: PRAXA_TRANSCRIPT_PROBE_VERSION },
          value.visibleFrame.epochMs, value.visibleFrame.monotonicMs);
      }
    }
  }
  return {
    begin(...args: Parameters<typeof local.begin>) {
      const token = local.begin(...args);
      token?.mark(!boundViewport ? "renderer-viewport-unmounted" : boundViewport.isConnected
        ? "renderer-viewport-current" : "renderer-viewport-detached",
      { viewportId: viewportId(boundViewport ?? null), probeVersion: PRAXA_TRANSCRIPT_PROBE_VERSION });
      return token;
    },
    get: local.get,
    mark: (nonce: string, stage: Parameters<NonNullable<ReturnType<typeof local.get>>["mark"]>[0]) => local.get(nonce)?.mark(stage),
    admitted(nonce: string, value: unknown) {
      const token = local.get(nonce), result = record(value);
      if (!token?.current()) return;
      if (typeof result?.nativeSubmissionId === "string") token.identity = { ...token.identity, nativeSubmissionId: result.nativeSubmissionId };
      token.mark("renderer-admission"); flush();
    },
    coordinator(value: unknown) {
      const timing = parsePraxaLatencyRecord(value);
      if (!timing || timing.surface !== "coordinator" || !options.isCurrent()) return;
      logPraxaLatencyRecord(timing);
      for (const token of local.values()) void token.matchesHash(timing.nonceHash).then(matches => {
        if (!matches || token.desktopId !== timing.desktopId) return;
        token.identity = { ...token.identity,
          ...(timing.conversationId ? { conversationId: timing.conversationId } : {}),
          ...(timing.nativeAgentId ? { nativeAgentId: timing.nativeAgentId } : {}),
          ...(timing.nativeSubmissionId ? { nativeSubmissionId: timing.nativeSubmissionId } : {}) };
        flush();
      });
    },
    entries(desktopId: string, entries: readonly unknown[]) {
      if (!options.isCurrent()) return;
      const tokens = [...local.values()].filter(token => token.current() && token.desktopId === desktopId);
      if (!tokens.length) return;
      const generation = options.getGeneration(), receivedAt = now();
      for (const [index, raw] of entries.entries()) {
        const entry = record(raw), message = record(entry?.message);
        if (entry?.kind !== "send-message" || entry.historical === true || typeof entry.id !== "string"
          || typeof entry.nativeSubmissionId !== "string" || typeof entry.nativeAgentId !== "string"
          || typeof message?.content !== "string" || !message.content.trim()) continue;
        if (!tokens.some(token => token.identity.nativeSubmissionId === entry.nativeSubmissionId && token.identity.nativeAgentId === entry.nativeAgentId
          || (!token.identity.nativeSubmissionId || !token.identity.nativeAgentId) && index >= entries.length - 16)) continue;
        const id = key(generation, desktopId, entry.nativeAgentId, entry.nativeSubmissionId);
        const timing = received.get(id) ?? { entryId: entry.id, first: { received: receivedAt } };
        if (entry.streaming === false && !timing.final) timing.final = { received: receivedAt,
          content: responseTextForDisplay(groupMessageDisplayText(message.content, false), false) };
        received.set(id, timing);
      }
      while (received.size > 256) { const oldest = received.keys().next().value; if (oldest === undefined) break; received.delete(oldest); }
      flush();
    },
    rendered(desktopId: string, entries: readonly RenderedEntry[], container: HTMLElement | null) {
      if (boundViewport !== undefined && container !== boundViewport) return;
      rendered = { desktopId, entries, container, generation: options.getGeneration() };
      const nextDocument = container?.ownerDocument;
      if (document !== nextDocument) {
        document?.removeEventListener?.("visibilitychange", onVisibilityChange);
        document = nextDocument;
        document?.addEventListener?.("visibilitychange", onVisibilityChange);
      }
      sampleRendered();
    },
    bindViewport(container: HTMLElement | null, previous: HTMLElement | null) {
      if (container == null && boundViewport !== previous || boundViewport === container) return;
      boundViewport = container;
      const id = viewportId(container);
      if (container?.dataset && id) container.dataset.praxaViewportId = id;
      if (rendered?.container !== container) rendered = undefined;
      if (!container) { document?.removeEventListener?.("visibilitychange", onVisibilityChange); document = undefined; }
      console.info(`${PRAXA_CLIENT_LIFECYCLE_MARKER} ${JSON.stringify({ module: "renderer-transcript-latency",
        event: container ? "viewport-bound" : "viewport-unbound", viewportId: id ?? viewportId(previous),
        connected: container?.isConnected === true, probeVersion: PRAXA_TRANSCRIPT_PROBE_VERSION })}`);
    },
    dispose() { document?.removeEventListener?.("visibilitychange", onVisibilityChange); document = undefined; rendered = undefined;
      local.dispose(); received.clear(); },
  };
}
