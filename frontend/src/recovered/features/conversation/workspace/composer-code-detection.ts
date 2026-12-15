import { parse, type ParseError } from "jsonc-parser";
import type { ComposerCodeToken } from "./composer-code-engine";
import { normalizeComposerCodeLanguage } from "./composer-code-languages";
import { currentCodeThemeId } from "../../settings/overlay/code-theme-state";

type CodeEngine = typeof import("./composer-code-engine");
let engine: Promise<CodeEngine> | undefined;
function getEngine(): Promise<CodeEngine> { return engine ??= import("./composer-code-engine").catch(error => { engine = undefined; throw error; }); }
const CODE_LIMIT = 131_072;

// Native qNc/pur/mur: prose, URLs, terminal output and headers never win a
// programming grammar just because they share a keyword with one.
const terminalPrompt = /^(?:[$%](?:[ \t]+\S.*)?|[^\s@]+@[^\s@]+(?:[ \t]+\S+)*[ \t]+[$%#](?:[ \t]+.*)?|PS [^>]*>.*|[A-Z]:\\[^>]*>.*)$/u;
const terminalHeaders = [
  /^(?:(?:[\w.]*Error|[\w.]+Exception):|Exception in thread\b|Traceback \(most recent call last\):|node:internal\/|error\[[A-Z]\d+\]:)/u,
  /^(?:\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}|\[\d{2}:\d{2}:\d{2}\])/u,
  /^(?:\[(?:INFO|DEBUG|WARN|ERROR|TRACE|FATAL)\]|(?:INFO|DEBUG|WARN(?:ING)?|ERROR|TRACE|FATAL):?)\s+[^\s=({]/u,
  /^(?:HTTP\/\d(?:\.\d)? \d{3}\b|On branch |commit [a-f\d]{7,40}$|={3,})/u,
  /^\S+\.(?:c|cc|cpp|h): In (?:member )?function\b/u,
  /^(?:[^:\n]+:\d+(?::\d+)?|\S+\(\d+,\d+\)): (?:error|warning|fatal)\b/iu,
];
const terminalLines = [
  /^> \S+@\d\S* /u,
  /^\s+at (?:\S+ \([^\n]+:\d+(?::\d+)?\)|(?:file:\/\/|\S+\.)\S+)/u,
  /^\s*File "[^"]+", line \d+(?:, in .+)?$/u,
  /^\s*(?:error\[[A-Z]\d+\]:|stack backtrace:|Traceback \(most recent call last\):)/u,
  /^[-dlcbps][rwxstST-]{9}\s+\d+\s/u,
];
const codePatterns: readonly (readonly [string, RegExp])[] = [
  ["diff", /^(?:diff\s|---\s.+\n\+\+\+\s)|^@@\s/mu],
  ["sql", /^(?:SELECT\b.+\bFROM\b|INSERT\s+INTO\b|UPDATE\s+\S+\s+SET\b|CREATE\s+(?:TABLE|INDEX)\b)/imu],
  ["graphql", /^(?:query|mutation|subscription|fragment|type|schema)\b[^\n{]*\{/mu],
  ["python", /^(?:def\s+\w+\s*\(|from\s+[\w.]+\s+import\b|import\s+[\w.]+\s*$|class\s+\w+(?:\([^)]*\))?\s*:)|\b(?:print|range)\s*\(/mu],
  ["csharp", /^(?:using\s+System(?:\.\w+)*;|namespace\s+[\w.]+)|\b(?:Console\.WriteLine|public\s+static\s+void\s+Main)\b/mu],
  ["java", /^(?:package\s+[\w.]+;|import\s+java\.)|\b(?:[Ss]ystem\.out\.|public\s+static\s+void\s+main)\b/mu],
  ["cpp", /^#include\s*<(?:algorithm|array|deque|filesystem|iostream|map|memory|mutex|optional|queue|set|stack|string|thread|unordered_map|unordered_set|utility|variant|vector)>|\b(?:std::|cout\s*<<|using\s+namespace\s+std)\b/mu],
  ["c", /^#include\s*[<"](?:stdbool|stddef|stdint|stdio|stdlib|string)\.h[>"]|\b(?:printf|malloc|sizeof)\s*\(/mu],
  ["tsrx", /^(?:(?:export(?:[ \t]+default)?|async)[ \t]+)*function\b[^\n]*\)[ \t]*(?::[^\n{]+)?[ \t]*@\{(?=\s|<)/u],
  ["tsrx", /^(?:export[ \t]+)?(?:const|let)[ \t]+[$\w]+[ \t]*(?::[^=\n]+)?=[ \t]*(?:async[ \t]+)?(?:\([^\n)]*\)|[$\w]+)[ \t]*=>[ \t]*@\{(?=\s|<)/u],
  ["typescript", /\b(?:interface|type)\s+[$A-Z_a-z][$\w]*|\b(?:const|let|var)\s+[$A-Z_a-z][$\w]*\s*:\s*[$A-Z_a-z<{[(]|\b(?:as\s+const|satisfies)\b/mu],
  ["javascript", /^(?:import|export|const|let|var|function|class)\b|=>|\bconsole\.\w+\s*\(/mu],
  ["swift", /^(?:import\s+Foundation|func\s+\w+\s*\(|struct\s+\w+\s*\{|let\s+\w+\s*:)|\bguard\s+let/mu],
  ["r", /^(?:library\s*\(|\w+\s*<-\s*)/mu],
  ["yaml", /^(?![\s\S]*[{};])[^\S\r\n]*[-\w.]+[^\S\r\n]*:[^\S\r\n]*\S.*$/mu],
];
const htmlStart = /^\s*(?:<!doctype\s+html\b|<\/?(?:html|head|body|base|title|meta|link|style|script|noscript|template|main|header|footer|nav|section|article|aside|address|div|span|p|a|button|form|input|textarea|select|option|label|ul|ol|li|table|thead|tbody|tfoot|tr|th|td|caption|colgroup|col|h[1-6]|img|picture|source|video|audio|canvas|details|summary|dialog|figure|figcaption|pre|code|blockquote|hr|br|strong|em|small|mark|time)\b)/iu;

export async function detectComposerCodeLanguage(code: string): Promise<string | null> {
  const text = code.trim();
  if (!text) return null;
  if (text.length > CODE_LIMIT) return "plaintext";
  if (/^(?:https?:\/\/)?(?:localhost|(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z]{2,})(?::\d+)?(?:[/?#]\S*)?$/iu.test(text)) return "plaintext";
  const lines = text.split(/\r?\n/u), first = lines[0]!;
  const headers = lines.filter(line => /^[A-Z][A-Za-z0-9]*(?: [A-Za-z0-9]+)*:\s+\S/u.test(line));
  if (headers.length >= 3 && headers.some(line => /^[^:\n]+ [^:\n]+:/u.test(line))) return "plaintext";
  if (terminalPrompt.test(first) || terminalPrompt.test(lines[lines.length - 1]!) || [...terminalHeaders, ...terminalLines].some(pattern => pattern.test(first))
    || /^(?:Building|Built|Compil(?:ing|ed)|Download(?:ing|ed)|Install(?:ing|ed)|Check(?:ing|ed)|Verif(?:ying|ied)|Unpack(?:ing|ed)|Found|Added|Removed)\s/iu.test(first) && !/[=({]/u.test(first)
    || !/^(?:\/\/|\/\*|#|@|\[)/u.test(first) && !/[=({<>]/u.test(first) && (first.endsWith("...") || first.endsWith(":") && /\s/u.test(first))
      && lines.some(line => terminalPrompt.test(line.trim()) || terminalLines.some(pattern => pattern.test(line)))) return "plaintext";
  if (/^(?:\{|\[|\/\/|\/\*)/u.test(text)) {
    const errors: ParseError[] = [];
    try { const value = parse(text, errors); if (!errors.length && value !== null && typeof value === "object") return "json"; } catch { /* Retain the grammar path for invalid/incomplete JSON. */ }
  }
  if (text.startsWith("<?xml") || htmlStart.test(text)) return "xml";
  for (const [language, pattern] of codePatterns) if (pattern.test(text)) return language;
  if (text.length < 12) return "plaintext";
  try { return (await getEngine()).detectComposerCodeGrammar(code); } catch { return "plaintext"; }
}

export async function highlightEditableComposerCode(code: string, language: unknown, themeId = currentCodeThemeId()): Promise<readonly ComposerCodeToken[] | null> {
  const normalized = normalizeComposerCodeLanguage(language);
  if (!code || code.length > CODE_LIMIT || normalized == null || ["plaintext", "mermaid", "tsrx"].includes(normalized)) return null;
  try {
    if (themeId !== "default") {
      const { highlightMessageCode } = await import("./message-code-highlighter");
      const highlighted = await highlightMessageCode(code, normalized, themeId);
      if (highlighted != null) return highlighted.tokens.map(token => ({
        from: token.offset, to: token.offset + token.text.length, className: "praxa-code-token",
        style: [token.color != null ? `color:${token.color}` : "",
          token.fontStyle != null && (token.fontStyle & 1) !== 0 ? "font-style:italic" : "",
          token.fontStyle != null && (token.fontStyle & 2) !== 0 ? "font-weight:700" : "",
          token.fontStyle != null && (token.fontStyle & 4) !== 0 ? "text-decoration:underline" : ""].filter(Boolean).join(";"),
      }));
    }
    return (await getEngine()).highlightComposerCode(code, language);
  } catch { return null; }
}
