import {
  projectMessageReceipts,
  withMessageReadReceipt,
} from "../../../shared/message-receipts.js";
import type { LiveTranscriptSession } from "./session-runtime.js";
import type { TranscriptEntry, TranscriptManagerLike } from "./transcript-hub.js";
import { updateEntry } from "./transcript-store.js";

function isUserInput(entry: TranscriptEntry): boolean {
  return entry.fromAgent == null &&
    ((entry.kind === "message" && entry.role === "user") ||
      entry.kind === "user-attachment");
}

function persistReceipt(
  tm: TranscriptManagerLike,
  session: LiveTranscriptSession,
  entryId: string,
  update: (entry: TranscriptEntry) => TranscriptEntry,
  emit: boolean,
): TranscriptEntry | null {
  const current = session.db.getTranscriptEntries().find(
    (entry: TranscriptEntry) => entry.id === entryId,
  ) as TranscriptEntry | undefined;
  if (current == null || !isUserInput(current)) return null;
  const next = update(current);
  if (next === current) return current;
  const persisted = session.db.updateTranscriptEntry(entryId, update);
  if (persisted == null) return null;
  if (tm.sessions.inMemoryTranscriptAgentId === session.id)
    updateEntry(entryId, (entry) => ({ ...entry, ...projectMessageReceipts(persisted) }));
  if (emit) tm.roster.emit({ type: "updated", entry: persisted }, session.id);
  return persisted;
}

/** Call only after the corresponding echo was durably appended. */
export function recordMessageDelivery(
  tm: TranscriptManagerLike,
  session: LiveTranscriptSession,
  entryId: string,
  atMs = Date.now(),
): TranscriptEntry | null {
  return persistReceipt(tm, session, entryId, (entry) =>
    projectMessageReceipts(entry).deliveredAtMs == null
      ? { ...entry, deliveredAtMs: atMs }
      : entry, false);
}

/** The caller supplies only input rows actually included in this runner's prompt. */
export function recordInputRead(
  tm: TranscriptManagerLike,
  session: LiveTranscriptSession,
  entryIds: readonly string[],
  agentId: string,
  atMs = Date.now(),
): void {
  for (const entryId of new Set(entryIds)) {
    persistReceipt(tm, session, entryId, (entry) => {
      const receipts = projectMessageReceipts(entry);
      const read = withMessageReadReceipt(receipts, agentId, atMs);
      return read === receipts ? entry : { ...entry, ...read };
    }, true);
  }
}
