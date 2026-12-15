import hljs from "highlight.js/lib/core";
import type { Emitter, HighlightResult } from "highlight.js";
import { COMPOSER_CODE_AUTO_LANGUAGES, normalizeComposerCodeLanguage } from "./composer-code-languages";
import grammar0 from "highlight.js/lib/languages/arduino";
import grammar1 from "highlight.js/lib/languages/bash";
import grammar2 from "highlight.js/lib/languages/c";
import grammar3 from "highlight.js/lib/languages/cpp";
import grammar4 from "highlight.js/lib/languages/csharp";
import grammar5 from "highlight.js/lib/languages/css";
import grammar6 from "highlight.js/lib/languages/diff";
import grammar7 from "highlight.js/lib/languages/dockerfile";
import grammar8 from "highlight.js/lib/languages/dos";
import grammar9 from "highlight.js/lib/languages/go";
import grammar10 from "highlight.js/lib/languages/graphql";
import grammar11 from "highlight.js/lib/languages/ini";
import grammar12 from "highlight.js/lib/languages/java";
import grammar13 from "highlight.js/lib/languages/javascript";
import grammar14 from "highlight.js/lib/languages/json";
import grammar15 from "highlight.js/lib/languages/kotlin";
import grammar16 from "highlight.js/lib/languages/less";
import grammar17 from "highlight.js/lib/languages/lua";
import grammar18 from "highlight.js/lib/languages/makefile";
import grammar19 from "highlight.js/lib/languages/markdown";
import grammar20 from "highlight.js/lib/languages/objectivec";
import grammar21 from "highlight.js/lib/languages/perl";
import grammar22 from "highlight.js/lib/languages/php";
import grammar23 from "highlight.js/lib/languages/php-template";
import grammar24 from "highlight.js/lib/languages/plaintext";
import grammar25 from "highlight.js/lib/languages/powershell";
import grammar26 from "highlight.js/lib/languages/python";
import grammar27 from "highlight.js/lib/languages/python-repl";
import grammar28 from "highlight.js/lib/languages/r";
import grammar29 from "highlight.js/lib/languages/ruby";
import grammar30 from "highlight.js/lib/languages/rust";
import grammar31 from "highlight.js/lib/languages/scss";
import grammar32 from "highlight.js/lib/languages/shell";
import grammar33 from "highlight.js/lib/languages/sql";
import grammar34 from "highlight.js/lib/languages/swift";
import grammar35 from "highlight.js/lib/languages/typescript";
import grammar36 from "highlight.js/lib/languages/vbnet";
import grammar37 from "highlight.js/lib/languages/wasm";
import grammar38 from "highlight.js/lib/languages/xml";
import grammar39 from "highlight.js/lib/languages/yaml";
import grammar40 from "highlight.js/lib/languages/clojure";
import grammar41 from "highlight.js/lib/languages/dart";
import grammar42 from "highlight.js/lib/languages/haskell";
import grammar43 from "highlight.js/lib/languages/latex";
import grammar44 from "highlight.js/lib/languages/lisp";
import grammar45 from "highlight.js/lib/languages/mathematica";
import grammar46 from "highlight.js/lib/languages/matlab";
import grammar47 from "highlight.js/lib/languages/nginx";
import grammar48 from "highlight.js/lib/languages/ocaml";
import grammar49 from "highlight.js/lib/languages/pgsql";
import grammar50 from "highlight.js/lib/languages/scala";
import grammar51 from "highlight.js/lib/languages/verilog";

const grammars = {
  "arduino": grammar0,
  "bash": grammar1,
  "c": grammar2,
  "cpp": grammar3,
  "csharp": grammar4,
  "css": grammar5,
  "diff": grammar6,
  "dockerfile": grammar7,
  "dos": grammar8,
  "go": grammar9,
  "graphql": grammar10,
  "ini": grammar11,
  "java": grammar12,
  "javascript": grammar13,
  "json": grammar14,
  "kotlin": grammar15,
  "less": grammar16,
  "lua": grammar17,
  "makefile": grammar18,
  "markdown": grammar19,
  "objectivec": grammar20,
  "perl": grammar21,
  "php": grammar22,
  "php-template": grammar23,
  "plaintext": grammar24,
  "powershell": grammar25,
  "python": grammar26,
  "python-repl": grammar27,
  "r": grammar28,
  "ruby": grammar29,
  "rust": grammar30,
  "scss": grammar31,
  "shell": grammar32,
  "sql": grammar33,
  "swift": grammar34,
  "typescript": grammar35,
  "vbnet": grammar36,
  "wasm": grammar37,
  "xml": grammar38,
  "yaml": grammar39,
  "clojure": grammar40,
  "dart": grammar41,
  "haskell": grammar42,
  "latex": grammar43,
  "lisp": grammar44,
  "mathematica": grammar45,
  "matlab": grammar46,
  "nginx": grammar47,
  "ocaml": grammar48,
  "pgsql": grammar49,
  "scala": grammar50,
  "verilog": grammar51,
};

interface TokenBranch { readonly scope?: string; readonly children: (string | TokenBranch)[] }
export interface ComposerCodeToken { readonly from: number; readonly to: number; readonly className: string; readonly style?: string }

/** The pinned engine's typed emitter emits safe ranges, never HTML or editable DOM. */
class ComposerTokenEmitter implements Emitter {
  readonly root: TokenBranch = { children: [] };
  private stack: TokenBranch[] = [this.root];
  addText(text: string): void { if (text) this.stack[this.stack.length - 1]!.children.push(text); }
  // 11.11.1 uses these mode aliases as well as the typed scope API.
  openNode(scope: string): void { const branch = { scope, children: [] }; this.stack[this.stack.length - 1]!.children.push(branch); this.stack.push(branch); }
  closeNode(): TokenBranch | undefined { return this.stack.length > 1 ? this.stack.pop() : undefined; }
  startScope(scope: string): void { this.openNode(scope); }
  endScope(): void { this.closeNode(); }
  finalize(): void { this.stack = [this.root]; }
  toHTML(): string { return ""; }
  __addSublanguage(emitter: Emitter, language: string): void {
    if (emitter instanceof ComposerTokenEmitter) this.stack[this.stack.length - 1]!.children.push({ scope: `language:${language}`, children: emitter.root.children });
  }
}

const runtime = hljs.newInstance();
runtime.configure({ __emitter: ComposerTokenEmitter });
for (const [name, grammar] of Object.entries(grammars)) runtime.registerLanguage(name, grammar);

export function detectComposerCodeGrammar(code: string): string {
  const result = runtime.highlightAuto(code, [...COMPOSER_CODE_AUTO_LANGUAGES]);
  const language = normalizeComposerCodeLanguage(result.language);
  return language && COMPOSER_CODE_AUTO_LANGUAGES.includes(language) && result.relevance >= 2 ? language : "plaintext";
}

function tokenRanges(result: HighlightResult, code: string): readonly ComposerCodeToken[] | null {
  if (!(result._emitter instanceof ComposerTokenEmitter) || result.errorRaised) return null;
  const tokens: ComposerCodeToken[] = [];
  let offset = 0, invalid = false;
  const walk = (node: string | TokenBranch, scopes: readonly string[]): void => {
    if (invalid) return;
    if (typeof node === "string") {
      const end = offset + node.length;
      if (code.slice(offset, end) !== node) { invalid = true; return; }
      if (scopes.length && end > offset) tokens.push({ from: offset, to: end, className: [...new Set(scopes)].join(" ") });
      offset = end;
    } else {
      const scope = node.scope;
      const classes = scope && /^[a-zA-Z][\w.-]*$/u.test(scope) ? scope.split(".").map((part, index) => index === 0 ? `hljs-${part}` : `${part}${"_".repeat(index)}`) : [];
      for (const child of node.children) walk(child, [...scopes, ...classes]);
    }
    if (tokens.length > 16_384) invalid = true;
  };
  walk(result._emitter.root, []);
  return !invalid && offset === code.length ? tokens : null;
}

export function highlightComposerCode(code: string, language: unknown): readonly ComposerCodeToken[] | null {
  const resolved = normalizeComposerCodeLanguage(language);
  // Mermaid has no syntax decoration in the native editor. Unknown grammars
  // (including its private TSRX extension) retain their source and language.
  if (!resolved || resolved === "plaintext" || resolved === "mermaid" || !runtime.getLanguage(resolved)) return null;
  try { return tokenRanges(runtime.highlight(code, { language: resolved, ignoreIllegals: true }), code); }
  catch { return null; }
}
