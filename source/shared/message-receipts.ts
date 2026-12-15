/** Receipts are evidence from message acceptance and agent processing, never timers. */
export interface MessageReadReceipt {
  readonly agentId: string;
  readonly readAtMs: number;
}

export interface MessageReceipts {
  readonly deliveredAtMs?: number;
  /** First confirmed reader; readBy retains individual group member receipts. */
  readonly readAtMs?: number;
  readonly readBy?: readonly MessageReadReceipt[];
}

function timestamp(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** Preserve old transcript rows without inventing receipt times from message times. */
export function projectMessageReceipts(value: unknown): MessageReceipts {
  if (value == null || typeof value !== "object" || Array.isArray(value)) return {};
  const row = value as Record<string, unknown>;
  const deliveredAtMs = timestamp(row.deliveredAtMs);
  const explicitReadAtMs = timestamp(row.readAtMs);
  const readers = new Map<string, number>();
  if (Array.isArray(row.readBy)) for (const candidate of row.readBy) {
    if (candidate == null || typeof candidate !== "object") continue;
    const agentId = (candidate as Record<string, unknown>).agentId;
    const readAtMs = timestamp((candidate as Record<string, unknown>).readAtMs);
    if (typeof agentId !== "string" || agentId.length === 0 || readAtMs == null || (deliveredAtMs != null && readAtMs < deliveredAtMs)) continue;
    readers.set(agentId, Math.min(readers.get(agentId) ?? readAtMs, readAtMs));
  }
  const readBy = [...readers].map(([agentId, readAtMs]) => ({ agentId, readAtMs }));
  const readTimes = readBy.map(reader => reader.readAtMs);
  if (explicitReadAtMs != null && (deliveredAtMs == null || explicitReadAtMs >= deliveredAtMs)) readTimes.push(explicitReadAtMs);
  return {
    ...(deliveredAtMs == null ? {} : { deliveredAtMs }),
    ...(readTimes.length === 0 ? {} : { readAtMs: Math.min(...readTimes) }),
    ...(readBy.length === 0 ? {} : { readBy }),
  };
}

export function withMessageReadReceipt<T extends MessageReceipts>(entry: T, agentId: string, atMs: number): T {
  if (!agentId || timestamp(atMs) == null || entry.readBy?.some(reader => reader.agentId === agentId)) return entry;
  const readAtMs = Math.max(atMs, entry.deliveredAtMs ?? atMs);
  return {
    ...entry,
    readAtMs: Math.min(entry.readAtMs ?? readAtMs, readAtMs),
    readBy: [...(entry.readBy ?? []), { agentId, readAtMs }],
  };
}
