import MarkdownIt from "markdown-it";
import type Token from "markdown-it/lib/token.mjs";
import type { RuleInline } from "markdown-it/lib/parser_inline.mjs";
import { prepareMessageStreamingInline } from "./message-markdown-streaming";

export type MessageMarkdownInline =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "break"; hard: boolean }
  | { kind: "math"; expression: string }
  | { kind: "strong" | "emphasis" | "strikethrough"; children: MessageMarkdownInline[] }
  | { kind: "link"; destination: string; children: MessageMarkdownInline[]; image?: boolean; raw?: string; title?: string };

export type MessageMarkdownCodeBlock = { kind: "code"; language: string; code: string; complete: boolean };
export type MessageMarkdownContentBlock = { kind: "text"; text: string } | MessageMarkdownCodeBlock;
export type MessageMarkdownListItem = { text: string; blocks: MessageMarkdownTextBlock[]; task?: boolean; checked?: boolean };
export type MessageTableAlignment = "left" | "center" | "right" | null;
export type MessageMarkdownTextBlock =
  | { kind: "paragraph"; text: string; inline: MessageMarkdownInline[]; tight?: boolean }
  | { kind: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; text: string; inline: MessageMarkdownInline[] }
  | { kind: "list"; ordered: boolean; start?: number; tight: boolean; items: MessageMarkdownListItem[] }
  | { kind: "blockquote"; text: string; blocks: MessageMarkdownTextBlock[] }
  | { kind: "horizontal-rule" }
  | { kind: "table"; headers: string[]; rows: string[][]; alignments: MessageTableAlignment[]; headerInline: MessageMarkdownInline[][]; rowInline: MessageMarkdownInline[][][]; markdownSource?: string }
  | { kind: "math"; expression: string }
  | MessageMarkdownCodeBlock;

export type MessageMarkdownPart =
  | { kind: "prose"; blocks: MessageMarkdownTextBlock[] }
  | MessageMarkdownCodeBlock
  | { kind: "table"; block: Extract<MessageMarkdownTextBlock, { kind: "table" }> };

interface MessageMarkdownEnvironment {
  lineEndings?: string[];
  source?: string;
  lineStarts?: number[];
  isStreaming?: boolean;
  streamingInline?: { readonly openCodeSpan: boolean };
}
export interface MessageMarkdownOptions { readonly isStreaming?: boolean }

// This instance belongs only to sent messages. The editor's ProseMirror parser
// and its globally shared tokenizer are never configured or mutated here.
const markdownOptions = { html: false, linkify: true, typographer: false, maxNesting: 32 };
const markdown = new MarkdownIt(markdownOptions);
const standardRules = new MarkdownIt("zero");
const normalizeLink = markdown.normalizeLink.bind(markdown);
markdown.normalizeLink = destination => /^(?:app|plugin|skill):\/\//iu.test(destination) ? destination : normalizeLink(destination);

function captureLink(rule: RuleInline): RuleInline {
  return (state, silent) => {
    const start = state.pos, count = state.tokens.length;
    if (!rule(state, silent)) return false;
    if (!silent) {
      const token = state.tokens.slice(count).find(candidate => candidate.type === "link_open" || candidate.type === "image");
      if (token != null) token.meta = { ...token.meta, raw: state.src.slice(start, state.pos) };
    }
    return true;
  };
}
for (const name of ["link", "image", "autolink"]) {
  standardRules.inline.ruler.enableOnly([name]);
  markdown.inline.ruler.at(name, captureLink(standardRules.inline.ruler.getRules("")[0]!));
}

standardRules.inline.ruler.enableOnly(["emphasis"]);
const nativeEmphasis = standardRules.inline.ruler.getRules("")[0]!;
markdown.inline.ruler.at("emphasis", (state, silent) => {
  const start = state.pos, count = state.tokens.length;
  if (!nativeEmphasis(state, silent)) return false;
  if (!silent && (state.env as MessageMarkdownEnvironment).streamingInline != null) {
    const markerStart = Math.max(count, state.tokens.length - (state.pos - start));
    for (let index = markerStart; index < state.tokens.length; index += 1) {
      state.tokens[index]!.meta = { ...state.tokens[index]!.meta, messageMarkerOffset: start + index - markerStart };
    }
  }
  return true;
});

// Let the real delimiter engine decide whether a trailing marker can open
// emphasis. A single unfinished run gets temporary closing tokens, preventing
// a plain-text -> formatted-text replacement when its actual closer arrives.
markdown.inline.ruler2.after("balance_pairs", "message_streaming_emphasis", state => {
  const context = (state.env as MessageMarkdownEnvironment).streamingInline;
  if (context == null || context.openCodeSpan) return;
  const lastLine = state.src.lastIndexOf("\n") + 1;
  const open = state.delimiters.filter(delimiter => delimiter.marker === 42 && delimiter.open && delimiter.end < 0);
  if (open.length === 0 || open.length > 3) return;
  const first = state.tokens[open[0]!.token]?.meta?.messageMarkerOffset;
  if (typeof first !== "number" || first < lastLine || state.src.slice(first + open.length).trim().length === 0) return;
  if (state.src[first - 1] === "*" || state.src[first + open.length] === "*") return;
  if (!open.every((delimiter, index) => state.tokens[delimiter.token]?.meta?.messageMarkerOffset === first + index)) return;
  for (const delimiter of [...open].reverse()) {
    const token = state.push("text", "", 0);
    token.content = "*";
    delimiter.end = state.delimiters.length;
    state.delimiters.push({ marker: 42, length: open.length, token: state.tokens.length - 1, end: -1, open: false, close: true });
  }
});

standardRules.core.ruler.enableOnly(["inline"]);
const nativeInline = standardRules.core.ruler.getRules("")[0]!;
markdown.core.ruler.at("inline", state => {
  const env = state.env as MessageMarkdownEnvironment;
  if (!env.isStreaming) { nativeInline(state); return; }
  const lastLine = (env.lineStarts?.length ?? 1) - 1;
  let finalRow = false, terminalCell: Token | undefined;
  for (const token of state.tokens) {
    if (token.type === "tr_open") finalRow = token.map?.[0] === lastLine;
    else if (token.type === "tr_close") finalRow = false;
    else if (finalRow && token.type === "inline" && token.content.trim().length > 0) terminalCell = token;
  }
  const endsWithLabel = state.src.trimEnd().endsWith("]");
  let rowOnLastLine = false, rowPending = false, taskMarker = false;
  for (const token of state.tokens) {
    if (token.type === "list_item_open") taskMarker = true;
    else if (token.type === "list_item_close") taskMarker = false;
    if (token.type === "tr_open") { rowOnLastLine = token.map?.[0] === lastLine; rowPending = false; }
    else if (token.type === "tr_close") rowOnLastLine = false;
    if (token.type !== "inline") continue;
    const tail = rowOnLastLine || (token.map != null && token.map[0] <= lastLine && token.map[1] > lastLine);
    const prepared = tail ? prepareMessageStreamingInline(rowPending ? "" : token.content, {
      terminal: !rowOnLastLine || (token === terminalCell && endsWithLabel), taskMarker: taskMarker && !rowOnLastLine
    }) : null;
    const content = prepared?.text ?? token.content;
    if (prepared?.pendingLink) rowPending = rowOnLastLine;
    if (prepared != null) env.streamingInline = { openCodeSpan: prepared.openCodeSpan };
    try {
      const prefix = taskMarker && !rowOnLastLine ? /^\[[ xX]\][ \t]+/u.exec(content)?.[0] : undefined;
      const children = token.children ?? (token.children = []);
      state.md.inline.parse(prefix == null ? content : content.slice(prefix.length), state.md, env, children);
      if (prefix != null) {
        const marker = new state.Token("text", "", 0);
        marker.content = prefix;
        children.unshift(marker);
      }
      if (prepared?.pendingLink) token.meta = { ...token.meta, messageStreamingContent: content };
    } finally { delete env.streamingInline; taskMarker = false; }
  }
});

markdown.inline.ruler.before("escape", "message_math", (state, silent) => {
  if (!state.src.startsWith("\\(", state.pos)) return false;
  const closing = state.src.indexOf("\\)", state.pos + 2);
  if (closing === -1 || closing >= state.posMax || /[\r\n]/u.test(state.src.slice(state.pos + 2, closing))) return false;
  if (!silent) state.push("message_math", "", 0).content = state.src.slice(state.pos + 2, closing);
  state.pos = closing + 2;
  return true;
});

const blockAlternates = { alt: ["paragraph", "reference", "blockquote", "list"] };
markdown.block.ruler.before("fence", "message_math", (state, startLine, endLine, silent) => {
  const line = (index: number) => state.src.slice(state.bMarks[index]! + state.tShift[index]!, state.eMarks[index]).trim();
  if (state.sCount[startLine]! - state.blkIndent >= 4 || line(startLine) !== "$$") return false;
  let closing = startLine + 1;
  for (; closing < endLine; closing += 1) {
    if (state.sCount[closing]! < state.blkIndent && !state.isEmpty(closing)) return false;
    if (line(closing) === "$$") break;
  }
  if (closing >= endLine) return false;
  if (silent) return true;
  const token = state.push("message_math", "", 0);
  token.content = state.getLines(startLine + 1, closing, state.sCount[startLine]!, false);
  token.map = [startLine, closing + 1];
  state.line = closing + 1;
  return true;
}, blockAlternates);

standardRules.block.ruler.enableOnly(["fence"]);
const nativeFence = standardRules.block.ruler.getRules("")[0]!;
markdown.block.ruler.at("fence", (state, startLine, endLine, silent) => {
  const count = state.tokens.length;
  if (!nativeFence(state, startLine, endLine, silent)) return false;
  if (!silent) {
    const token = state.tokens.slice(count).find(candidate => candidate.type === "fence");
    if (token?.map != null) {
      const last = token.map[1] - 1;
      const lastLine = state.src.slice(state.bMarks[last]! + state.tShift[last]!, state.eMarks[last]);
      const complete = last > startLine && state.sCount[last]! - state.blkIndent < 4
        && new RegExp(`^${token.markup[0]}{${token.markup.length},}[ \\t]*$`, "u").test(lastLine);
      let sourceLine = startLine + 1;
      const endings = (state.env as MessageMarkdownEnvironment).lineEndings;
      const code = token.content.replace(/\n/gu, () => endings == null ? "\n" : endings[sourceLine++] ?? "");
      token.meta = { complete, code: complete ? code.replace(/(?:\r\n|\r|\n)$/u, "") : code };
    }
  }
  return true;
}, blockAlternates);

function inlineNodes(tokens: readonly Token[]): MessageMarkdownInline[] {
  let index = 0;
  const read = (closing?: string): MessageMarkdownInline[] => {
    const nodes: MessageMarkdownInline[] = [];
    while (index < tokens.length) {
      const token = tokens[index++]!;
      if (token.type === closing) break;
      if (token.type === "text" || token.type === "html_inline") nodes.push({ kind: "text", text: token.content });
      else if (token.type === "code_inline") nodes.push({ kind: "code", text: token.content });
      else if (token.type === "softbreak" || token.type === "hardbreak") nodes.push({ kind: "break", hard: token.type === "hardbreak" });
      else if (token.type === "message_math") nodes.push({ kind: "math", expression: token.content });
      else if (token.type === "strong_open" || token.type === "em_open" || token.type === "s_open") {
        const kind = token.type === "strong_open" ? "strong" : token.type === "em_open" ? "emphasis" : "strikethrough";
        nodes.push({ kind, children: read(token.type.replace("_open", "_close")) });
      } else if (token.type === "link_open" || token.type === "image") {
        const children = token.type === "image" ? inlineNodes(token.children ?? []) : read("link_close");
        const title = token.attrGet("title");
        nodes.push({ kind: "link", destination: token.attrGet(token.type === "image" ? "src" : "href") ?? "", children,
          ...(token.type === "image" ? { image: true } : {}),
          ...(typeof token.meta?.raw === "string" ? { raw: token.meta.raw } : {}),
          ...(title == null ? {} : { title }) });
      } else if (token.content) nodes.push({ kind: "text", text: token.content });
    }
    return nodes;
  };
  return read();
}

function parseInline(text: string, env: MessageMarkdownEnvironment): MessageMarkdownInline[] {
  return inlineNodes(markdown.parseInline(text, env)[0]?.children ?? []);
}
export function messageMarkdownInline(text: string): MessageMarkdownInline[] { return parseInline(text, {}); }
export function messageMarkdownInlineText(nodes: readonly MessageMarkdownInline[]): string {
  return nodes.map(node => "children" in node ? messageMarkdownInlineText(node.children)
    : node.kind === "break" ? "\n" : node.kind === "math" ? node.expression : node.text).join("");
}

function blockText(block: MessageMarkdownTextBlock): string {
  if ("text" in block) return block.text;
  if (block.kind === "code") return block.code;
  if (block.kind === "math") return block.expression;
  if (block.kind === "list") return block.items.map(item => item.text).join("\n");
  return "";
}

function withoutTaskPrefix(nodes: MessageMarkdownInline[], prefix: string): MessageMarkdownInline[] | null {
  const first = nodes[0];
  if (first?.kind !== "text" || !first.text.startsWith(prefix)) return null;
  const remaining = first.text.slice(prefix.length);
  return remaining.length === 0 ? nodes.slice(1) : [{ ...first, text: remaining }, ...nodes.slice(1)];
}

function blocksFromTokens(tokens: readonly Token[], env: MessageMarkdownEnvironment): MessageMarkdownTextBlock[] {
  let index = 0;
  const read = (closing?: string): MessageMarkdownTextBlock[] => {
    const blocks: MessageMarkdownTextBlock[] = [];
    while (index < tokens.length) {
      const token = tokens[index++]!;
      if (token.type === closing) break;
      if (token.type === "paragraph_open" || token.type === "heading_open") {
        const inline = tokens[index++];
        index += 1;
        if (inline?.meta?.messageStreamingContent === "") continue;
        if (token.type === "heading_open") blocks.push({ kind: "heading", level: Number(token.tag.slice(1)) as 1 | 2 | 3 | 4 | 5 | 6,
          text: inline?.content ?? "", inline: inlineNodes(inline?.children ?? []) });
        else blocks.push({ kind: "paragraph", text: inline?.content ?? "", inline: inlineNodes(inline?.children ?? []), ...(token.hidden ? { tight: true } : {}) });
      } else if (token.type === "blockquote_open") {
        const children = read("blockquote_close");
        blocks.push({ kind: "blockquote", text: children.map(blockText).join("\n"), blocks: children });
      } else if (token.type === "bullet_list_open" || token.type === "ordered_list_open") {
        const ordered = token.type === "ordered_list_open";
        const items: MessageMarkdownListItem[] = [];
        while (index < tokens.length && tokens[index]?.type !== token.type.replace("_open", "_close")) {
          if (tokens[index++]?.type !== "list_item_open") continue;
          const children = read("list_item_close");
          const first = children[0];
          const task = first?.kind === "paragraph" ? /^\[([ xX])\][ \t]+(.*)$/su.exec(first.text) : null;
          if (task != null && first?.kind === "paragraph") {
            const prefix = first.text.slice(0, first.text.length - (task[2]?.length ?? 0));
            first.text = task[2] ?? "";
            first.inline = withoutTaskPrefix(first.inline, prefix) ?? parseInline(first.text, env);
          }
          items.push({ text: children.map(blockText).join("\n"), blocks: children,
            ...(task == null ? {} : { task: true, checked: task[1]?.toLowerCase() === "x" }) });
        }
        index += 1;
        const start = token.attrGet("start");
        blocks.push({ kind: "list", ordered, ...(ordered ? { start: start == null ? 1 : Number(start) } : {}),
          tight: items.every(item => item.blocks.filter(block => block.kind === "paragraph").every(block => block.tight === true)), items });
      } else if (token.type === "table_open") {
        const headers: string[] = [], rows: string[][] = [], alignments: MessageTableAlignment[] = [];
        const headerInline: MessageMarkdownInline[][] = [], rowInline: MessageMarkdownInline[][][] = [];
        let row: string[] = [], cells: MessageMarkdownInline[][] = [], isHeader = false;
        while (index < tokens.length && tokens[index]?.type !== "table_close") {
          const cell = tokens[index++]!;
          if (cell.type === "thead_open") isHeader = true;
          else if (cell.type === "thead_close") isHeader = false;
          else if (cell.type === "tr_open") { row = []; cells = []; }
          else if (cell.type === "th_open" || cell.type === "td_open") {
            const inline = tokens[index++];
            row.push(inline?.content ?? ""); cells.push(inlineNodes(inline?.children ?? []));
            if (isHeader) { const value = cell.attrGet("style")?.replace("text-align:", ""); alignments.push(value === "left" || value === "center" || value === "right" ? value : null); }
          } else if (cell.type === "tr_close") {
            if (isHeader) { headers.push(...row); headerInline.push(...cells); }
            else { rows.push(row); rowInline.push(cells); }
          }
        }
        index += 1;
        const markdownSource = token.map != null && env.source != null && env.lineStarts != null
          ? env.source.slice(env.lineStarts[token.map[0]], env.lineStarts[token.map[1]] ?? env.source.length) : undefined;
        blocks.push({ kind: "table", headers, rows, alignments, headerInline, rowInline, ...(markdownSource == null ? {} : { markdownSource }) });
      } else if (token.type === "fence" || token.type === "code_block") {
        const info = token.info.trim().split(/\s/u)[0] ?? "";
        blocks.push({ kind: "code", language: /^[A-Za-z0-9_+-]+$/u.test(info) ? info : "",
          code: typeof token.meta?.code === "string" ? token.meta.code : token.content.replace(/\n$/u, ""),
          complete: token.type === "code_block" || token.meta?.complete === true });
      } else if (token.type === "hr") blocks.push({ kind: "horizontal-rule" });
      else if (token.type === "message_math") blocks.push({ kind: "math", expression: token.content });
      else if (token.content) blocks.push({ kind: "paragraph", text: token.content, inline: [{ kind: "text", text: token.content }] });
    }
    return blocks;
  };
  return read();
}

/** Shared safe block structure; top-level code and tables retain independent actions. */
export function messageMarkdownParts(text: string, { isStreaming = false }: MessageMarkdownOptions = {}): MessageMarkdownPart[] {
  const lineStarts = [0];
  for (const ending of text.matchAll(/\r\n|\r|\n/gu)) lineStarts.push(ending.index + ending[0].length);
  const env: MessageMarkdownEnvironment = { lineEndings: text.match(/\r\n|\r|\n/gu) ?? [], source: text, lineStarts, isStreaming };
  const parts: MessageMarkdownPart[] = [];
  for (const block of blocksFromTokens(markdown.parse(text, env), env)) {
    if (block.kind === "code") parts.push(block);
    else if (block.kind === "table") parts.push({ kind: "table", block });
    else {
      const previous = parts.at(-1);
      if (previous?.kind === "prose") previous.blocks.push(block);
      else parts.push({ kind: "prose", blocks: [block] });
    }
  }
  return parts;
}

function markdownBlockPlainText(block: MessageMarkdownTextBlock): string {
  switch (block.kind) {
    case "paragraph": case "heading": return messageMarkdownInlineText(block.inline);
    case "code": return block.code;
    case "math": return block.expression;
    case "list": return block.items.map(item => item.blocks.map(markdownBlockPlainText).join("\n")).join("\n");
    case "blockquote": return block.blocks.map(markdownBlockPlainText).join("\n");
    case "table": return [block.headerInline, ...block.rowInline].map(row => row.map(messageMarkdownInlineText).join(" ")).join("\n");
    case "horizontal-rule": return "";
  }
}

/** Preview text follows the same parsed labels and block structure as its message. */
export function messageMarkdownPlainText(text: string): string {
  return messageMarkdownParts(text).map(part => part.kind === "prose" ? part.blocks.map(markdownBlockPlainText).join("\n")
    : part.kind === "code" ? part.code : markdownBlockPlainText(part.block)).join("\n");
}
