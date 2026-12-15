import type { MessageMarkdownInline, MessageMarkdownListItem, MessageMarkdownPart, MessageMarkdownTextBlock } from "./message-markdown-model";

export type RevealTextNode = Extract<MessageMarkdownInline, { kind: "text" }>;
export interface RevealSegment { readonly content: string; readonly key: string; }
export interface RevealIdentity { readonly nextId: number; readonly segments: readonly RevealSegment[]; }
export const EMPTY_REVEAL_IDENTITY: RevealIdentity = { nextId: 0, segments: [] };

const words = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "word" }) : null;
const cache = new Map<string, readonly string[]>();
const ATOM_PARTS = /(\uE000cw\d+:\d+\uE001)/gu;
const ATOM = /^\uE000cw\d+:\d+\uE001$/u;

/** Native ASCII runs and locale word segmentation retain every received byte. */
export function segmentRevealText(text: string): readonly string[] {
  const cached = cache.get(text);
  if (cached) return cached;
  const segments: string[] = [];
  if (/^[\x00-\x7f]*$/u.test(text)) {
    let start = 0;
    while (start < text.length) {
      if (/[a-z0-9]/iu.test(text[start]!)) {
        let end = start + 1;
        while (end < text.length && /[a-z0-9]/iu.test(text[end]!)) end += 1;
        segments.push(text.slice(start, end));
        start = end;
      } else {
        const index = Math.max(segments.length - 1, 0);
        segments[index] = (segments[index] ?? "") + text[start];
        start += 1;
      }
    }
  } else if (words) {
    for (const part of words.segment(text)) {
      if (!part.isWordLike || /^\s*$/u.test(part.segment)) {
        const index = Math.max(segments.length - 1, 0);
        segments[index] = (segments[index] ?? "") + part.segment;
      } else segments.push(part.segment);
    }
  } else segments.push(...text.match(/\s*\S+(?:\s+|$)/gu) ?? (text.length > 0 ? [text] : []));
  if (text.length <= 4096) {
    cache.set(text, segments);
    if (cache.size > 500) cache.delete(cache.keys().next().value!);
  }
  return segments;
}

/** Build an immutable candidate; only a committed React render becomes history. */
export function reconcileRevealIdentity(contents: readonly string[], previous: RevealIdentity): RevealIdentity {
  const unused = new Set(previous.segments.map((_segment, index) => index));
  const byContent = new Map<string, number[]>();
  for (let index = previous.segments.length - 1; index >= 0; index -= 1) {
    const content = previous.segments[index]!.content;
    const candidates = byContent.get(content) ?? [];
    candidates.push(index);
    byContent.set(content, candidates);
  }
  let nextId = previous.nextId;
  const segments = contents.map((content, index): RevealSegment => {
    const samePosition = previous.segments[index];
    if (samePosition && unused.has(index) && (samePosition.content === content || samePosition.content.length > 0 && content.startsWith(samePosition.content))) {
      unused.delete(index);
      return { content, key: samePosition.key };
    }
    const candidates = byContent.get(content);
    let candidate = candidates?.pop();
    while (candidate != null && !unused.has(candidate)) candidate = candidates?.pop();
    if (candidate != null) {
      unused.delete(candidate);
      return { content, key: previous.segments[candidate]!.key };
    }
    return { content, key: `reveal-${nextId++}` };
  });
  return { nextId, segments };
}

export function createMessageRevealPlan(parts: readonly MessageMarkdownPart[], previous: RevealIdentity) {
  const chunks: { node: RevealTextNode; partIndex: number; startIndex: number; contents: readonly string[] }[] = [];
  const contents: string[] = [];
  const listItems: { item: MessageMarkdownListItem; startIndex: number }[] = [];
  const collectInline = (nodes: readonly MessageMarkdownInline[]) => {
    for (const node of nodes) {
      if (node.kind === "text") node.text.split(ATOM_PARTS).forEach((text, partIndex) => {
        if (text.length === 0 || ATOM.test(text)) return;
        const segments = segmentRevealText(text);
        chunks.push({ node, partIndex, startIndex: contents.length, contents: segments });
        contents.push(...segments);
      });
      else if (node.kind === "strong" || node.kind === "emphasis" || node.kind === "strikethrough" || node.kind === "link") collectInline(node.children);
    }
  };
  const collectBlock = (block: MessageMarkdownTextBlock) => {
    if (block.kind === "paragraph" || block.kind === "heading") collectInline(block.inline);
    else if (block.kind === "blockquote") block.blocks.forEach(collectBlock);
    else if (block.kind === "list") block.items.forEach(item => {
      // The marker shares its first word's arrival and animation identity.
      listItems.push({ item, startIndex: contents.length });
      item.blocks.forEach(collectBlock);
    });
    else if (block.kind === "table") {
      block.headerInline.forEach(collectInline);
      block.rowInline.forEach(row => row.forEach(collectInline));
    }
  };
  for (const part of parts) {
    if (part.kind === "prose") part.blocks.forEach(collectBlock);
    else if (part.kind === "table") collectBlock(part.block);
  }
  const identity = reconcileRevealIdentity(contents, previous);
  const byNode = new WeakMap<RevealTextNode, Map<number, readonly RevealSegment[]>>();
  const indexByKey = new Map(identity.segments.map((segment, index) => [segment.key, index]));
  for (const chunk of chunks) {
    const byPart = byNode.get(chunk.node) ?? new Map<number, readonly RevealSegment[]>();
    byPart.set(chunk.partIndex, identity.segments.slice(chunk.startIndex, chunk.startIndex + chunk.contents.length));
    byNode.set(chunk.node, byPart);
  }
  const byListItem = new WeakMap<MessageMarkdownListItem, { startIndex: number; segmentKey?: string }>();
  for (const { item, startIndex } of listItems) byListItem.set(item, { startIndex, segmentKey: identity.segments[startIndex]?.key });
  return { identity, byNode, byListItem, indexByKey };
}

export function createRevealTimeline() {
  return { starts: new Map<string, number>(), settled: new Set<string>(), keyByElement: new WeakMap<HTMLElement, string>() };
}
export type RevealTimeline = ReturnType<typeof createRevealTimeline>;

export function bookRevealSegment(timeline: RevealTimeline, key: string, now: number): number {
  const start = timeline.starts.get(key) ?? now;
  timeline.starts.set(key, start);
  // Reveal every received word immediately. A remounted Markdown node resumes
  // its original fade instead of starting again or queuing behind other words.
  return Math.min(0, Math.round(start - now));
}
