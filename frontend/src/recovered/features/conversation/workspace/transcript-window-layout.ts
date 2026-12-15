import type { ConversationTranscriptEntry } from "./model";

export interface TranscriptWindowEntry {
  readonly entry: ConversationTranscriptEntry;
  readonly index: number;
}

export interface TranscriptWindowLayout {
  readonly rows: readonly { readonly id: string; readonly index: number; readonly start: number; readonly size: number }[];
  readonly positions: ReadonlyMap<string, number>;
  readonly totalSize: number;
}

function estimateTextHeight(text: string, width: number): number {
  const charactersPerLine = Math.max(20, Math.floor(Math.min(456, width - 20) / 7));
  const lines = text.split("\n").reduce((count, line) => count + Math.max(1, Math.ceil(line.length / charactersPerLine)), 0);
  return Math.min(2400, Math.max(38, lines * 22 + 20));
}

function estimatedEntryHeight(entry: ConversationTranscriptEntry, width: number): number {
  switch (entry.kind) {
    case "message": return estimateTextHeight(entry.text, width) + (entry.attachments?.length ? 180 : 0) + 14;
    case "send-message": return entry.message.type === "text" ? estimateTextHeight(entry.message.content, width) + 14 : 220;
    case "time-separator": return 38;
    case "unread-divider": return 58;
    case "thinking":
    case "tool-call": return 58;
    case "notice": return estimateTextHeight(entry.text, width) + 22;
    default: return 100;
  }
}

/** Heights include each row's own spacing. Stable IDs retain measurements on prepend. */
export function createTranscriptWindowLayout(entries: readonly TranscriptWindowEntry[], sizes: ReadonlyMap<string, number>, width: number): TranscriptWindowLayout {
  const rows: { id: string; index: number; start: number; size: number }[] = [];
  const positions = new Map<string, number>();
  let totalSize = 0;
  for (const { entry, index } of entries) {
    const size = sizes.get(entry.id) ?? estimatedEntryHeight(entry, width);
    positions.set(entry.id, rows.length);
    rows.push({ id: entry.id, index, start: totalSize, size });
    totalSize += size;
  }
  return { rows, positions, totalSize };
}

export function transcriptRowAtOffset(layout: TranscriptWindowLayout, offset: number): number {
  if (layout.rows.length === 0) return 0;
  let low = 0;
  let high = layout.rows.length - 1;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const row = layout.rows[middle]!;
    if (row.start + row.size <= offset) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function transcriptWindowRange(layout: TranscriptWindowLayout, top: number, height: number, overscan: number): { start: number; end: number } {
  if (layout.rows.length === 0) return { start: 0, end: 0 };
  return {
    start: transcriptRowAtOffset(layout, Math.max(0, top - overscan)),
    end: Math.min(layout.rows.length, transcriptRowAtOffset(layout, Math.max(0, top + height + overscan)) + 1),
  };
}

export function selectTranscriptWindowRows(layout: TranscriptWindowLayout, range: { start: number; end: number }, pinned: ReadonlySet<number>) {
  const positions = new Set(pinned);
  for (let position = range.start; position < range.end; position += 1) positions.add(position);
  return [...positions].sort((a, b) => a - b).flatMap((position) => layout.rows[position] == null ? [] : [layout.rows[position]!]);
}

export function transcriptScrollOffsetForAnchor(layout: TranscriptWindowLayout, id: string, offset: number, contentTop: number): number | null {
  const position = layout.positions.get(id);
  const row = position == null ? undefined : layout.rows[position];
  return row == null ? null : contentTop + row.start + offset;
}
