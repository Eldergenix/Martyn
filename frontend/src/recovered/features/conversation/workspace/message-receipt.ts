import type { ConversationTranscriptEntry, TranscriptMessage } from "./model";

export interface MessageReceipt {
  readonly state: "sending" | "delivered" | "read";
  readonly timestampMs?: number;
}

/** A transcript echo proves delivery; only explicit runtime evidence proves a read. */
export function messageReceipt(entry: TranscriptMessage): MessageReceipt | null {
  if (entry.role !== "user" || entry.delivery === "failed" || entry.delivery === "queued" || entry.delivery === "unconfirmed") return null;
  if (entry.delivery === "pending") return { state: "sending" };
  if (typeof entry.readAtMs === "number" && Number.isFinite(entry.readAtMs) && entry.readAtMs > 0) {
    return { state: "read", timestampMs: entry.readAtMs };
  }
  if (typeof entry.deliveredAtMs === "number" && Number.isFinite(entry.deliveredAtMs) && entry.deliveredAtMs > 0) {
    return { state: "delivered", timestampMs: entry.deliveredAtMs };
  }
  return entry.delivery === "sent" ? { state: "delivered" } : null;
}

export function isSameMessageRun(left: ConversationTranscriptEntry | undefined, right: ConversationTranscriptEntry | undefined): boolean {
  if (left?.kind !== "message" || right?.kind !== "message") return false;
  return left.role === right.role
    && (left.authorId ?? left.author) === (right.authorId ?? right.author)
    && Math.abs(right.timestampMs - left.timestampMs) < 5 * 60_000;
}
