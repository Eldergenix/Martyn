import type { RoutedHistoryEntry, RoutedMessageAuthor } from "./inference-personas.js";
import type { RoutedRecallEntry } from "./routed-recall.js";

type Entry = Record<string, unknown> & { id: string };

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value != null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** Native and routed messages share one visible conversation, ordered by time. */
export function mergeRoutedTranscriptEntries(native: readonly unknown[], routed: readonly unknown[]): Entry[] {
  const entries = new Map<string, Entry>();
  for (const raw of [...native, ...routed]) {
    const entry = record(raw);
    if (entry != null && typeof entry.id === "string") entries.set(entry.id, entry as Entry);
  }
  return [...entries.values()].sort((left, right) => {
    const leftTime = typeof left.timestampMs === "number" ? left.timestampMs : 0;
    const rightTime = typeof right.timestampMs === "number" ? right.timestampMs : 0;
    return leftTime - rightTime;
  });
}

export function routedArchiveEntries(native: readonly unknown[], routed: readonly (RoutedHistoryEntry & { id: string; timestampMs: number })[]): RoutedRecallEntry[] {
  const nativeMessages = native.flatMap(raw => {
    const entry = record(raw);
    if (entry == null || typeof entry.id !== "string") return [];
    const message = record(entry.message);
    const role = entry.kind === "send-message" && message?.type === "text" ? "assistant" : entry.role;
    const content = entry.kind === "send-message" ? message?.content : entry.content;
    if ((role !== "user" && role !== "assistant") || typeof content !== "string") return [];
    const author = record(entry.author) ?? record(entry.fromAgent);
    return [{
      id: entry.id, role, content,
      timestampMs: typeof entry.timestampMs === "number" ? entry.timestampMs : 0,
      ...(author != null && typeof author.id === "string" && typeof author.name === "string" ? { author: author as unknown as RoutedMessageAuthor } : {}),
    }];
  });
  return mergeRoutedTranscriptEntries(nativeMessages, routed) as unknown as RoutedRecallEntry[];
}
export function routedConversationHistory(native: readonly unknown[], routed: readonly (RoutedHistoryEntry & { id: string; timestampMs: number })[]): RoutedHistoryEntry[] {
  // UI callers retain the legacy bound; model turns use token-aware compaction.
  return routedArchiveEntries(native, routed).slice(-200);
}

/** Negative cursors identify the remaining merged page, never native DB seqs. */
export function createRoutedTranscriptPages() {
  let nextCursor = -1;
  const pending = new Map<number, { agentId: string; entries: Entry[]; nativeBefore?: number }>();
  return {
    take(agentId: string, before: number) {
      const page = pending.get(before);
      if (page == null || page.agentId !== agentId) throw new Error("This history page expired. Reopen the conversation to load its history.");
      return page;
    },
    page(agentId: string, entries: Entry[], limit: number, nativeBefore?: number) {
      const start = Math.max(0, entries.length - limit);
      let nextBeforeSeq = nativeBefore;
      if (start > 0) {
        nextBeforeSeq = nextCursor--;
        pending.set(nextBeforeSeq, { agentId, entries: entries.slice(0, start), ...(nativeBefore === undefined ? {} : { nativeBefore }) });
        if (pending.size > 200) pending.delete(pending.keys().next().value!);
      }
      return { entries: entries.slice(start), ...(nextBeforeSeq == null ? {} : { nextBeforeSeq }) };
    },
    clear() { pending.clear(); },
  };
}
