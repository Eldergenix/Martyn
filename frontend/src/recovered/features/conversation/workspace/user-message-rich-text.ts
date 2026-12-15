import { composerCodeMarkdown } from "./composer-code-block-model";

export interface UserMessageRichTextMark {
  readonly type: string;
  readonly attrs: Readonly<Record<string, unknown>>;
}

export interface UserMessageRichTextNode {
  readonly type: string;
  readonly text?: string;
  readonly attrs: Readonly<Record<string, unknown>>;
  readonly marks: readonly UserMessageRichTextMark[];
  readonly content: readonly UserMessageRichTextNode[];
}

function record(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

/** The composer has a deliberately small editing schema. Read-only messages
 * must also retain tables, formatting and references from imported transcripts. */
export function readUserMessageRichText(value?: string): UserMessageRichTextNode | null {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!record(parsed) || parsed.type !== "doc" || !Array.isArray(parsed.content)) return null;
    let remaining = 10_000;
    const read = (raw: unknown, depth: number): UserMessageRichTextNode => {
      if (!record(raw) || typeof raw.type !== "string" || depth > 64 || --remaining < 0) throw new Error("Invalid rich-text node");
      if (raw.content != null && !Array.isArray(raw.content)) throw new Error("Invalid rich-text content");
      if (raw.type === "text" && typeof raw.text !== "string") throw new Error("Invalid rich-text text");
      return {
        type: raw.type,
        ...(typeof raw.text === "string" ? { text: raw.text } : {}),
        attrs: record(raw.attrs) ? raw.attrs : {},
        marks: Array.isArray(raw.marks) ? raw.marks.filter(mark => record(mark) && typeof mark.type === "string").map(mark => ({ type: mark.type as string, attrs: record(mark.attrs) ? mark.attrs : {} })) : [],
        content: Array.isArray(raw.content) ? raw.content.map(child => read(child, depth + 1)) : [],
      };
    };
    return read(parsed, 0);
  } catch {
    return null;
  }
}

export interface UserMessageMarkdownProjection {
  readonly text: string;
  readonly atoms: ReadonlyMap<string, UserMessageRichTextNode>;
}

/** Native sent input parses one full Markdown flow, including code siblings.
 * Reference identities stay in retained nodes rather than friendly labels. */
export function userMessageMarkdownProjection(document: UserMessageRichTextNode): UserMessageMarkdownProjection | null {
  if (document.content.some(node => !["paragraph", "codeBlock", "code_block"].includes(node.type))) return null;
  const serialized = JSON.stringify(document);
  let prefixIndex = 0;
  while (serialized.includes(`\uE000cw${prefixIndex}:`)) prefixIndex += 1;
  const prefix = `\uE000cw${prefixIndex}:`;
  const atoms = new Map<string, UserMessageRichTextNode>();
  const blocks: string[] = [];
  for (const block of document.content) {
    if (block.type === "codeBlock" || block.type === "code_block") {
      if (block.content.some(node => node.type !== "text")) return null;
      blocks.push(composerCodeMarkdown(block.content.map(node => node.text ?? "").join(""), block.attrs.language, block.attrs.autoDetectLanguage !== false));
      continue;
    }
    let text = "";
    for (const node of block.content) {
      if (node.type === "hardBreak") text += "\n";
      else if (node.type === "text" && node.marks.length === 0) text += node.text ?? "";
      else if (node.type === "text" || ["mention", "workflowReference", "contextReference", "prReference"].includes(node.type)) {
        const token = `${prefix}${atoms.size}\uE001`;
        atoms.set(token, node);
        text += token;
      } else return null;
    }
    blocks.push(text);
  }
  return { text: blocks.join("\n"), atoms };
}
