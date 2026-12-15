import type { ConversationTranscriptEntry } from "./model";
import { isHiddenTranscriptUserMessage } from "./model";
import { messageMarkdownPlainText } from "./message-markdown-model";

/** Codex thread-user-message-navigation-rail: hidden under four prompts (`items.length < 4`). */
export const MINIMAP_MIN_TURNS = 4;
/** Codex groups rail buttons in runs of 64 (`J = 64`) so long threads stay cheap to paint. */
export const MINIMAP_GROUP_SIZE = 64;
/** Codex shows the rail only when the gutter beside the thread column is at least 48px. */
export const MINIMAP_MIN_GUTTER = 48;
/** The thread column the rail sits beside (conversation-surface `--conversation-content-width`). */
export const MINIMAP_CONTENT_WIDTH = 736;
const PREVIEW_LIMIT = 200;
/** Only the head of a message feeds its one-line preview, so a streaming answer never re-parses in full. */
const PREVIEW_PARSE_LIMIT = 1000;

export interface MinimapTurn {
  readonly id: string;
  readonly entryId: string;
  readonly index: number;
  readonly title: string;
  readonly description?: string;
  readonly attachmentCount: number;
}

/** Per-entry preview memo plus the last projection, so unchanged turns keep their identity across updates. */
export interface MinimapProjectionCache {
  readonly heads: Map<string, { readonly source: string; readonly line: string }>;
  previous: readonly MinimapTurn[];
}

export function createMinimapProjectionCache(): MinimapProjectionCache {
  return { heads: new Map(), previous: [] };
}

/** The first non-empty line of the markdown-stripped text, capped at 200 characters (spec §3.2). */
function firstLine(source: string): string {
  const line = messageMarkdownPlainText(source).split(/\r?\n/u).map(part => part.replace(/\s+/gu, " ").trim()).find(part => part.length > 0) ?? "";
  return line.length > PREVIEW_LIMIT ? line.slice(0, PREVIEW_LIMIT) : line;
}

function previewOf(cache: MinimapProjectionCache, entry: { readonly id: string; readonly text: string }): string {
  const source = entry.text.length > PREVIEW_PARSE_LIMIT ? entry.text.slice(0, PREVIEW_PARSE_LIMIT) : entry.text;
  const hit = cache.heads.get(entry.id);
  if (hit != null && hit.source === source) return hit.line;
  const line = firstLine(source);
  cache.heads.set(entry.id, { source, line });
  return line;
}

function sameTurn(a: MinimapTurn, b: MinimapTurn): boolean {
  return a.id === b.id && a.entryId === b.entryId && a.index === b.index && a.title === b.title && a.description === b.description && a.attachmentCount === b.attachmentCount;
}

/** One rail item per visible prompt; the turn's first reply is its preview and its attachments are counted. */
export function projectMinimapTurns(entries: readonly ConversationTranscriptEntry[], cache: MinimapProjectionCache = createMinimapProjectionCache()): readonly MinimapTurn[] {
  const turns: MinimapTurn[] = [];
  const seen = new Set<string>();
  let open = false;
  for (const entry of entries) {
    if (entry.kind === "message" && entry.role === "user") {
      if (isHiddenTranscriptUserMessage(entry)) { open = false; continue; }
      seen.add(entry.id);
      const title = previewOf(cache, entry) || (entry.attachments?.length ? "Attachment" : "(No content)");
      turns.push({ id: entry.id, entryId: entry.id, index: turns.length, title, attachmentCount: 0 });
      open = true;
      continue;
    }
    if (!open || entry.kind !== "message") continue;
    const last = turns[turns.length - 1]!;
    let description = last.description;
    if (description == null) { seen.add(entry.id); description = previewOf(cache, entry) || undefined; }
    const attachmentCount = last.attachmentCount + (entry.attachments?.length ?? 0);
    turns[turns.length - 1] = { ...last, ...(description == null ? {} : { description }), attachmentCount };
  }
  for (const id of cache.heads.keys()) if (!seen.has(id)) cache.heads.delete(id);
  const previous = new Map(cache.previous.map(turn => [turn.id, turn]));
  let reused = 0;
  const result = turns.map(turn => {
    const old = previous.get(turn.id);
    if (old != null && sameTurn(old, turn)) { reused += 1; return old; }
    return turn;
  });
  if (reused === result.length && result.length === cache.previous.length) return cache.previous;
  cache.previous = result;
  return result;
}

/** Codex: the current band runs from the first to the last visible prompt; nothing visible keeps the previous band. */
export function minimapCurrentRange(visible: ReadonlySet<string>, order: readonly string[], previous: readonly string[]): readonly string[] {
  const first = order.findIndex(id => visible.has(id));
  if (first < 0) return previous;
  const last = order.findLastIndex(id => visible.has(id));
  return order.slice(first, last + 1);
}

/** Split rail items into Codex's fixed-size groups. */
export function minimapGroups<T>(items: readonly T[], size = MINIMAP_GROUP_SIZE): readonly (readonly T[])[] {
  const groups: T[][] = [];
  for (let start = 0; start < items.length; start += size) groups.push(items.slice(start, start + size));
  return groups;
}
