import { bundledLanguagesInfo } from "shiki/langs";

export interface MessageCodeLanguage {
  readonly id: string | null;
  readonly label: string;
  readonly className: string;
}
export interface MessageCodeToken {
  readonly text: string;
  readonly offset: number;
  readonly color?: string;
  readonly fontStyle?: number;
}
export interface MessageCodeHighlight {
  readonly code: string;
  readonly language: string;
  readonly theme?: string;
  readonly tokens: readonly MessageCodeToken[];
}

export const MESSAGE_CODE_HIGHLIGHT_INTERVAL_MS = 120;
export const MESSAGE_CODE_HIGHLIGHT_MAX_LENGTH = 65_536;
export const MESSAGE_CODE_HIGHLIGHT_MAX_LINE_LENGTH = 4_096;
const MESSAGE_CODE_HIGHLIGHT_MAX_LINES = 1_024;
const languages = new Map(bundledLanguagesInfo.flatMap(language =>
  [language.id, ...(language.aliases ?? [])].map(alias => [alias.toLowerCase(), language] as const)));
const plainLanguages = new Set(["text", "txt", "plain", "plaintext", "none"]);

/** Real grammar metadata supplies both aliases and display names. */
export function messageCodeLanguage(language: string): MessageCodeLanguage {
  const name = language.trim().replace(/^language-/iu, "").split(/\s/u)[0] ?? "";
  const grammar = languages.get(name.toLowerCase());
  if (grammar) return { id: grammar.id, label: grammar.name, className: `language-${grammar.id}` };
  return { id: null, label: name.length === 0 ? "Code" : plainLanguages.has(name.toLowerCase()) ? "Plain text" : name,
    className: /^[A-Za-z0-9_+-]+$/u.test(name) ? `language-${name.toLowerCase()}` : "sand-code-fallback" };
}

/** Large snippets remain fully readable/copyable without grammar work. */
export function canHighlightMessageCode(code: string, language: MessageCodeLanguage): boolean {
  if (language.id == null || code.length === 0 || code.length > MESSAGE_CODE_HIGHLIGHT_MAX_LENGTH) return false;
  const lines = code.split(/\r\n|\r|\n/u);
  return lines.length <= MESSAGE_CODE_HIGHLIGHT_MAX_LINES
    && lines.every(line => line.length < MESSAGE_CODE_HIGHLIGHT_MAX_LINE_LENGTH);
}

/** A highlight may lag streaming only when it is still an exact prefix. */
export function messageCodeHighlightForContent(code: string, language: MessageCodeLanguage, highlight: MessageCodeHighlight | null, theme = "default"): MessageCodeHighlight | null {
  return highlight != null && (highlight.theme ?? "default") === theme && highlight.language === language.id && code.startsWith(highlight.code) ? highlight : null;
}
