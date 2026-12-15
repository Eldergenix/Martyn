// Installed Codex vur/Eur: menu order and aliases, independent of provider identity.
export const COMPOSER_CODE_LANGUAGES = [
  {
    "label": "Arduino",
    "value": "arduino"
  },
  {
    "label": "Bash",
    "value": "bash"
  },
  {
    "label": "C",
    "value": "c"
  },
  {
    "label": "C++",
    "value": "cpp"
  },
  {
    "label": "C#",
    "value": "csharp"
  },
  {
    "label": "CSS",
    "value": "css"
  },
  {
    "label": "Diff",
    "value": "diff"
  },
  {
    "label": "Go",
    "value": "go"
  },
  {
    "label": "GraphQL",
    "value": "graphql"
  },
  {
    "label": "INI",
    "value": "ini"
  },
  {
    "label": "Java",
    "value": "java"
  },
  {
    "label": "JavaScript",
    "value": "javascript"
  },
  {
    "label": "JSON",
    "value": "json"
  },
  {
    "label": "Kotlin",
    "value": "kotlin"
  },
  {
    "label": "LaTeX",
    "value": "latex"
  },
  {
    "label": "Less",
    "value": "less"
  },
  {
    "label": "Lua",
    "value": "lua"
  },
  {
    "label": "Makefile",
    "value": "makefile"
  },
  {
    "label": "Markdown",
    "value": "markdown"
  },
  {
    "label": "Mermaid",
    "value": "mermaid"
  },
  {
    "label": "Objective-C",
    "value": "objectivec"
  },
  {
    "label": "Perl",
    "value": "perl"
  },
  {
    "label": "PHP",
    "value": "php"
  },
  {
    "label": "PHP template",
    "value": "php-template"
  },
  {
    "label": "Python",
    "value": "python"
  },
  {
    "label": "Python REPL",
    "value": "python-repl"
  },
  {
    "label": "R",
    "value": "r"
  },
  {
    "label": "Ruby",
    "value": "ruby"
  },
  {
    "label": "Rust",
    "value": "rust"
  },
  {
    "label": "SCSS",
    "value": "scss"
  },
  {
    "label": "Shell",
    "value": "shell"
  },
  {
    "label": "SQL",
    "value": "sql"
  },
  {
    "label": "Swift",
    "value": "swift"
  },
  {
    "label": "TSRX",
    "value": "tsrx"
  },
  {
    "label": "TypeScript",
    "value": "typescript"
  },
  {
    "label": "Visual Basic .NET",
    "value": "vbnet"
  },
  {
    "label": "WebAssembly",
    "value": "wasm"
  },
  {
    "label": "XML",
    "value": "xml"
  },
  {
    "label": "YAML",
    "value": "yaml"
  }
] as const;
const aliases: Readonly<Record<string, string>> = {
  "c#": "csharp",
  "c++": "cpp",
  "cs": "csharp",
  "gql": "graphql",
  "html": "xml",
  "js": "javascript",
  "jsx": "javascript",
  "md": "markdown",
  "objc": "objectivec",
  "patch": "diff",
  "py": "python",
  "rb": "ruby",
  "rs": "rust",
  "sh": "bash",
  "tex": "latex",
  "text": "plaintext",
  "ts": "typescript",
  "tsx": "typescript",
  "vb": "vbnet",
  "yml": "yaml",
  "zsh": "bash"
};
export const COMPOSER_CODE_AUTO_LANGUAGES: readonly string[] = ["arduino","bash","c","cpp","csharp","css","diff","go","graphql","ini","java","javascript","json","kotlin","latex","less","lua","makefile","markdown","objectivec","perl","php","php-template","plaintext","python","python-repl","r","ruby","rust","scss","shell","sql","swift","typescript","vbnet","wasm","xml","yaml"];

export function normalizeComposerCodeLanguage(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return normalized ? Object.hasOwn(aliases, normalized) ? aliases[normalized]! : normalized : null;
}
export function composerCodeLanguageLabel(value: unknown): string {
  const normalized = normalizeComposerCodeLanguage(value);
  return COMPOSER_CODE_LANGUAGES.find(language => language.value === normalized)?.label ?? (normalized === "plaintext" || normalized == null ? "Plain text" : String(value));
}
