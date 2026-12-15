import { createHighlighterCore } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import { bundledLanguagesInfo } from "shiki/langs";
import type { HighlighterCore, ThemeRegistration } from "shiki/types";
import { loadCodeTheme, normalizeCodeThemeId } from "../../settings/overlay/code-themes";
import { currentCodeThemeId } from "../../settings/overlay/code-theme-state";
import { canHighlightMessageCode, messageCodeLanguage, MESSAGE_CODE_HIGHLIGHT_MAX_LINE_LENGTH, type MessageCodeHighlight, type MessageCodeToken } from "./message-code-model";

// Cached Codex syntax roles; CSS resolves them against the current app theme.
const messageCodeTheme: ThemeRegistration = {
  name: "praxa-message-code",
  type: "dark",
  fg: "var(--sand-code-foreground)",
  bg: "var(--sand-code-background)",
  settings: [
    { scope: ["comment", "punctuation.definition.comment"], settings: { foreground: "var(--sand-code-comment)", fontStyle: "italic" } },
    { scope: ["keyword", "storage", "keyword.operator"], settings: { foreground: "var(--sand-code-keyword)" } },
    { scope: ["constant", "support.constant", "support.function", "support.class", "constant.language"], settings: { foreground: "var(--sand-code-literal)" } },
    { scope: ["string", "regexp", "constant.other.character-class.regexp", "markup.inserted"], settings: { foreground: "var(--sand-code-string)" } },
    { scope: ["variable", "entity.name.type", "entity.name.class", "entity.name.function", "support.type", "support.variable"], settings: { foreground: "var(--sand-code-variable)" } },
    { scope: ["entity.other.attribute-name", "meta.object-literal.key", "support.type.property-name"], settings: { foreground: "var(--sand-code-attribute)" } },
    { scope: ["entity.name.tag", "entity.other.inherited-class", "constant.other.symbol", "markup.heading", "meta.tag"], settings: { foreground: "var(--sand-code-name)" } },
    { scope: ["invalid", "markup.deleted"], settings: { foreground: "var(--sand-code-error)" } },
  ],
};
const grammarLoads = new Map<string, Promise<void>>();
const themeLoads = new Map<string, Promise<string>>();
const highlightCache = new Map<string, MessageCodeHighlight | null>();
const HIGHLIGHT_CACHE_LIMIT = 16;
const HIGHLIGHT_TOKEN_LIMIT = 16_384;
let highlighter: Promise<HighlighterCore> | undefined;

function getHighlighter(): Promise<HighlighterCore> {
  return highlighter ??= createHighlighterCore({
    themes: [messageCodeTheme], langs: [],
    // Native RegExp keeps highlighting compatible with the renderer's existing CSP.
    engine: createJavaScriptRegexEngine(),
  });
}

async function loadGrammar(runtime: HighlighterCore, language: string): Promise<void> {
  if (runtime.getLoadedLanguages().includes(language)) return;
  let loading = grammarLoads.get(language);
  if (loading == null) {
    const grammar = bundledLanguagesInfo.find(candidate => candidate.id === language);
    if (grammar == null) return;
    loading = runtime.loadLanguage(grammar.import).catch(error => { grammarLoads.delete(language); throw error; });
    grammarLoads.set(language, loading);
  }
  await loading;
}

/** No HTML is generated or consumed; offsets preserve original line endings. */
export async function highlightMessageCode(code: string, language: string, themeId = currentCodeThemeId()): Promise<MessageCodeHighlight | null> {
  const resolved = messageCodeLanguage(language);
  if (!canHighlightMessageCode(code, resolved) || resolved.id == null) return null;
  const theme = normalizeCodeThemeId(themeId);
  const key = `${theme}\0${resolved.id}\0${code}`;
  if (highlightCache.has(key)) {
    const cached = highlightCache.get(key) ?? null;
    highlightCache.delete(key); highlightCache.set(key, cached);
    return cached;
  }
  let highlight: MessageCodeHighlight | null = null;
  try {
    const runtime = await getHighlighter();
    await loadGrammar(runtime, resolved.id);
    let name = messageCodeTheme.name!;
    if (theme !== "default") {
      let loading = themeLoads.get(theme);
      if (loading == null) {
        loading = loadCodeTheme(theme).then(async registration => {
          if (registration == null) return messageCodeTheme.name!;
          await runtime.loadTheme(registration);
          return registration.name!;
        }).catch(error => { themeLoads.delete(theme); throw error; });
        themeLoads.set(theme, loading);
      }
      name = await loading;
    }
    const result = runtime.codeToTokens(code, { lang: resolved.id, theme: name,
      tokenizeMaxLineLength: MESSAGE_CODE_HIGHLIGHT_MAX_LINE_LENGTH });
    const tokens: MessageCodeToken[] = [];
    let cursor = 0;
    for (const line of result.tokens) for (const token of line) {
      if (token.content.length === 0) continue;
      const end = token.offset + token.content.length;
      if (token.offset < cursor || end > code.length || code.slice(token.offset, end) !== token.content) return null;
      if (token.offset > cursor) tokens.push({ text: code.slice(cursor, token.offset), offset: cursor });
      tokens.push({ text: token.content, offset: token.offset, color: token.color, fontStyle: token.fontStyle });
      cursor = end;
      if (tokens.length > HIGHLIGHT_TOKEN_LIMIT) return null;
    }
    if (cursor < code.length) tokens.push({ text: code.slice(cursor), offset: cursor });
    highlight = { code, language: resolved.id, theme, tokens };
  } catch {
    // Unsupported grammars or local asset failures retain honest plain text.
  }
  highlightCache.set(key, highlight);
  if (highlightCache.size > HIGHLIGHT_CACHE_LIMIT) highlightCache.delete(highlightCache.keys().next().value!);
  return highlight;
}
