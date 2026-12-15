import type { Node } from "@tiptap/pm/model";
import { TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

type Dispatch = ((transaction: Transaction) => void) | undefined;

/** Native LL/sur: fences must survive arbitrary backticks and exact code bytes. */
export function composerCodeLanguage(language: unknown, autoDetect = false): string | null {
  if (typeof language !== "string") return null;
  const value = language.trim();
  return !value || /[\s`~\u0000-\u001f<>]/u.test(value) || autoDetect && value === "plaintext" ? null : value;
}

export function composerCodeMarkdown(code: string, language: unknown, autoDetect = false): string {
  let longest = 2;
  for (const run of code.matchAll(/`+/gu)) longest = Math.max(longest, run[0].length);
  const fence = "`".repeat(longest + 1);
  return `${fence}${composerCodeLanguage(language, autoDetect) ?? ""}\n${code}\n${fence}`;
}

function inSameCodeBlock(state: EditorState): boolean {
  const { $from, $to } = state.selection;
  return $from.parent.type.spec.code === true && $from.sameParent($to);
}

/** Native ANc excludes a selected next-line start from indentation. */
export function composerCodeLineStarts(state: EditorState): readonly number[] | null {
  if (!inSameCodeBlock(state)) return null;
  const { $from, $to, empty } = state.selection;
  const text = $from.parent.textContent;
  const from = $from.parentOffset;
  const to = !empty && text[$to.parentOffset - 1] === "\n" ? $to.parentOffset - 1 : $to.parentOffset;
  const first = from === 0 ? 0 : text.lastIndexOf("\n", from - 1) + 1;
  const starts = [first];
  for (let lineEnd = text.indexOf("\n", first); lineEnd !== -1 && lineEnd + 1 <= to; lineEnd = text.indexOf("\n", lineEnd + 1)) starts.push(lineEnd + 1);
  return starts.map(offset => $from.start() + offset);
}

export function indentComposerCode(state: EditorState, dispatch: Dispatch, backward = false): boolean {
  const starts = composerCodeLineStarts(state);
  if (starts == null) return false;
  const transaction = state.tr;
  for (let index = starts.length - 1; index >= 0; index -= 1) {
    const start = starts[index]!;
    if (!backward) transaction.insertText("\t", start);
    else {
      const prefix = state.doc.textBetween(start, Math.min(start + 4, state.selection.$from.end()));
      const count = prefix.startsWith("\t") ? 1 : /^ {1,4}/u.exec(prefix)?.[0].length ?? 0;
      if (count > 0) transaction.delete(start, start + count);
    }
  }
  if (transaction.docChanged) dispatch?.(transaction.scrollIntoView());
  return true;
}

/** Native FNc moves into an existing following paragraph or creates one. */
export function exitComposerCode(state: EditorState, dispatch: Dispatch): boolean {
  if (!inSameCodeBlock(state)) return false;
  const after = state.selection.$from.after();
  const paragraph = state.schema.nodes.paragraph;
  if (!paragraph) return false;
  const transaction = state.doc.nodeAt(after)?.type === paragraph ? state.tr : state.tr.insert(after, paragraph.create());
  dispatch?.(transaction.setSelection(TextSelection.create(transaction.doc, after + 1)).scrollIntoView());
  return true;
}

/** Native INc gives code its own first Select All before the whole document. */
export function selectComposerCode(state: EditorState, dispatch: Dispatch): boolean {
  if (!inSameCodeBlock(state)) return false;
  const { $from, from, to } = state.selection;
  if (from === $from.start() && to === $from.end()) return false;
  dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, $from.start(), $from.end())));
  return true;
}

function moveCodeLine(state: EditorState, dispatch: Dispatch, direction: -1 | 1): boolean {
  const { $from, empty } = state.selection;
  if (!empty || !inSameCodeBlock(state)) return false;
  const text = $from.parent.textContent;
  const start = $from.parentOffset === 0 ? 0 : text.lastIndexOf("\n", $from.parentOffset - 1) + 1;
  const end = text.indexOf("\n", start);
  if ($from.parentOffset !== (end === -1 ? text.length : end)) return false;
  let offset: number;
  if (direction === -1) { if (start === 0) return false; offset = start - 1; }
  else { if (end === -1) return false; const next = text.indexOf("\n", end + 1); offset = next === -1 ? text.length : next; }
  dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, $from.start() + offset)).scrollIntoView());
  return true;
}

export function moveComposerCode(state: EditorState, dispatch: Dispatch, direction: -1 | 1, view?: EditorView): boolean {
  if (moveCodeLine(state, dispatch, direction)) return true;
  const { $from, empty } = state.selection;
  if (!empty) return false;
  if (direction === 1 && inSameCodeBlock(state) && $from.parentOffset === $from.parent.content.size) return exitComposerCode(state, dispatch);
  if (direction === -1 && $from.depth === 1 && $from.parent.type === state.schema.nodes.paragraph && $from.index(0) > 0
    && state.doc.child($from.index(0) - 1).type.spec.code === true && view?.endOfTextblock("up", state)) {
    dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, $from.before() - 1)).scrollIntoView());
    return true;
  }
  return false;
}

export function isComposerCode(node: Node): boolean { return node.type.spec.code === true; }

/** Native MMr: delete a selected code block, or leave an empty/final-LF block. */
export function removeComposerCode(state: EditorState, dispatch: Dispatch, backward: boolean): boolean {
  if (!inSameCodeBlock(state)) return false;
  const { $from, $to, empty } = state.selection;
  const paragraph = state.schema.nodes.paragraph;
  if (!paragraph) return false;
  if (!empty && $from.parentOffset === 0 && $to.parentOffset === $from.parent.content.size) {
    dispatch?.(state.tr.delete($from.before(), $from.after()).scrollIntoView());
    return true;
  }
  if (!backward || !empty) return false;
  if ($from.parent.content.size === 0) {
    dispatch?.(state.tr.setNodeMarkup($from.before(), paragraph).scrollIntoView());
    return true;
  }
  if ($from.parentOffset !== $from.parent.content.size || !$from.parent.textContent.endsWith("\n")) return false;
  const transaction = state.tr.delete($from.pos - 1, $from.pos);
  const after = transaction.mapping.map($from.after());
  transaction.insert(after, paragraph.create());
  dispatch?.(transaction.setSelection(TextSelection.create(transaction.doc, after + 1)).scrollIntoView());
  return true;
}

/** Native PMr exits immediately when the third backtick ends the last code line. */
export function closeComposerCodeFence(state: EditorState, dispatch: Dispatch, from: number, to: number, text: string): boolean {
  if (text !== "`" || from !== to || !inSameCodeBlock(state)) return false;
  const position = state.doc.resolve(from);
  const code = position.parent.textContent, offset = position.parentOffset;
  if (offset !== code.length || !code.endsWith("``") || offset > 2 && code[offset - 3] !== "\n") return false;
  const transaction = state.tr.delete(from - 2 - Number(offset > 2), from);
  const after = transaction.mapping.map(position.after());
  transaction.insert(after, state.schema.nodes.paragraph!.create());
  dispatch?.(transaction.setSelection(TextSelection.create(transaction.doc, after + 1)).scrollIntoView());
  return true;
}

/** Plain text is the sole clipboard representation inside an editable code node. */
export function composerCodePaste(text: string): string { return text.replace(/\r\n?|\n/gu, "\n").replace(/\n+$/u, ""); }

type PromptDocumentNode = Record<string, unknown> & { type?: unknown; content?: PromptDocumentNode[] };
function paragraph(text: string): PromptDocumentNode { return { type: "paragraph", ...(text ? { content: [{ type: "text", text }] } : {}) }; }

/** Native literal restoration requires a complete fence pair; unfinished fences stay text. */
export function projectComposerCodeDocument(document: Record<string, unknown>, plainText: boolean): Record<string, unknown> {
  if (!Array.isArray(document.content)) return document;
  const content = document.content as PromptDocumentNode[];
  if (plainText) return { ...document, content: content.flatMap(node => node.type === "codeBlock"
    ? composerCodeMarkdown((node.content ?? []).map(child => typeof child.text === "string" ? child.text : "").join(""),
      (node.attrs as Record<string, unknown> | undefined)?.language, (node.attrs as Record<string, unknown> | undefined)?.autoDetectLanguage !== false).split("\n").map(paragraph)
    : [node]) };
  const projected: PromptDocumentNode[] = [];
  const text = (node: PromptDocumentNode | undefined): string | null => node?.type === "paragraph"
    && (node.content ?? []).every(child => child.type === "text" && typeof child.text === "string" && !child.text.includes("\n"))
    ? (node.content ?? []).map(child => child.text).join("") : null;
  for (let index = 0; index < content.length; index += 1) {
    const line = text(content[index]), fence = line == null ? null : /^(`{3,})([^`\s]*)\s*$/u.exec(line);
    let end = index + 1;
    if (fence) for (; end < content.length; end += 1) {
      const current = text(content[end]);
      if (current == null) break;
      const closing = /^(`{3,})\s*$/u.exec(current);
      if (closing && closing[1]!.length >= fence[1]!.length) break;
    }
    const closing = text(content[end]);
    if (fence && closing != null && /^`{3,}\s*$/u.test(closing) && closing.trim().length >= fence[1]!.length) {
      const code = content.slice(index + 1, end).map(text).join("\n");
      projected.push({ type: "codeBlock", attrs: { autoDetectLanguage: fence[2] === "", language: fence[2] || null },
        ...(code ? { content: [{ type: "text", text: code }] } : {}) });
      index = end;
    } else projected.push(content[index]!);
  }
  return { ...document, content: projected };
}

/** Fences and an empty language toolbar alone are not a sendable prompt. */
export function composerHasSendableText(prompt: string, richText?: string): boolean {
  if (!prompt.trim()) return false;
  if (!richText) return true;
  try {
    const doc = JSON.parse(richText) as PromptDocumentNode;
    if (doc?.type !== "doc" || !Array.isArray(doc.content) || !doc.content.some(node => node.type === "codeBlock")) return true;
    const hasContent = (node: PromptDocumentNode): boolean => node.type === "text" ? typeof node.text === "string" && node.text.trim().length > 0
      : Array.isArray(node.content) ? node.content.some(hasContent) : !["paragraph", "codeBlock", "hardBreak", "doc"].includes(String(node.type));
    if (doc.content.some(hasContent)) return true;
    // A programmatic context insertion can change the plain prompt before its
    // rich draft is reconciled. Only suppress the matching fence-only projection.
    const literal = projectComposerCodeDocument(doc, true) as PromptDocumentNode;
    const text = (node: PromptDocumentNode): string => node.type === "text" ? String(node.text ?? "") : node.type === "hardBreak" ? "\n" : (node.content ?? []).map(text).join("");
    return literal.content!.map(text).join("\n").trim() !== prompt.trim();
  } catch { return true; }
}
