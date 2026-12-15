import { readMessageMarkdownLink } from "./message-inline-link-model";

interface StreamingInlineOptions {
  /** A following table separator/cell means a closed label is not at EOF. */
  readonly terminal?: boolean;
  readonly taskMarker?: boolean;
}

export interface StreamingInlineContent {
  readonly text: string;
  readonly pendingLink: boolean;
  readonly openCodeSpan: boolean;
}

function escaped(text: string, index: number): boolean {
  let count = 0;
  for (let cursor = index - 1; cursor >= 0 && text[cursor] === "\\"; cursor -= 1) count += 1;
  return count % 2 === 1;
}

function backtickEnd(text: string, start: number): number {
  let end = start + 1;
  while (text[end] === "`") end += 1;
  return end;
}

/** Only delimiters are inspected; the actual link grammar remains MarkdownIt's. */
function closingDelimiter(text: string, start: number, opening: "[" | "("): number | null {
  const closing = opening === "[" ? "]" : ")";
  let depth = 0, code: number | null = null, quoted: string | null = null;
  for (let index = start; index < text.length; index += 1) {
    const character = text[index];
    if (opening === "[" && character === "`") {
      const end = backtickEnd(text, index), length = end - index;
      if (code === length) code = null;
      else if (code == null && !escaped(text, index)) code = length;
      index = end - 1;
      continue;
    }
    if (code != null) continue;
    if (character === "\\") { index += 1; continue; }
    if (quoted != null) { if (character === quoted) quoted = null; continue; }
    if (opening === "(" && (index === start + 1 || /\s/u.test(text[index - 1] ?? ""))
      && (character === "<" || character === '"' || character === "'")) {
      quoted = character === "<" ? ">" : character;
      continue;
    }
    if (character === opening) { depth += 1; if (depth > 32) return null; }
    else if (character === closing && --depth === 0) return index;
  }
  return null;
}

function directiveLabel(text: string, start: number, lineStart: number): boolean {
  let index = start;
  while (index > lineStart && /[\w-]/u.test(text[index - 1] ?? "")) index -= 1;
  return index < start && text[index - 1] === ":";
}

/**
 * Codex waits for the final authored link/reference target before revealing it.
 * Only the current inline tail is affected; earlier lines and opaque atoms keep
 * their original bytes. Fenced/indented code never enters this helper.
 */
export function prepareMessageStreamingInline(text: string, { terminal = true, taskMarker = false }: StreamingInlineOptions = {}): StreamingInlineContent {
  const lineStart = text.lastIndexOf("\n") + 1;
  let code: number | null = null;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === "`") {
      const end = backtickEnd(text, index), length = end - index;
      if (code === length) code = null;
      else if (code == null && !escaped(text, index)) code = length;
      index = end - 1;
      continue;
    }
    if (code != null || index < lineStart || text[index] !== "[" || escaped(text, index)
      || directiveLabel(text, index, lineStart)) continue;
    const image = text[index - 1] === "!" && !escaped(text, index - 1);
    // The native renderer defers a standalone unfinished image; inline image
    // syntax keeps its existing authored ! plus link/text presentation.
    if (image && text.slice(lineStart, index - 1).trim().length > 0) continue;
    const labelEnd = closingDelimiter(text, index, "[");
    if (taskMarker && labelEnd != null && text.slice(lineStart, index).trim().length === 0
      && /^\[[ xX]\]$/u.test(text.slice(index, labelEnd + 1))) { index = labelEnd; continue; }
    const pending = () => ({ text: text.slice(0, image ? index - 1 : index), pendingLink: true, openCodeSpan: false });
    if (labelEnd == null || (terminal && labelEnd === text.length - 1)) return pending();
    const next = text[labelEnd + 1];
    if (next === "(" || next === "[") {
      const destinationEnd = closingDelimiter(text, labelEnd + 1, next);
      if (destinationEnd == null) return pending();
      const link = readMessageMarkdownLink(text, image ? index - 1 : index);
      index = link == null ? destinationEnd : link.end - 1;
    } else index = labelEnd;
  }
  return { text, pendingLink: false, openCodeSpan: code != null };
}
