import { MESSAGE_CODE_HIGHLIGHT_MAX_LENGTH, MESSAGE_CODE_HIGHLIGHT_MAX_LINE_LENGTH, messageCodeLanguage, type MessageCodeLanguage } from "../../recovered/features/conversation/workspace/message-code-model";
import type { WorkspaceFileEntry } from "./workspace-files";

export type WorkspaceSourceMetadata = Pick<WorkspaceFileEntry, "name" | "mimeType">;

export interface WorkspaceSourceLine {
  readonly number: number;
  readonly start: number;
  readonly end: number;
  readonly next: number;
}

/** Offsets address original text, including CRLF and the empty line after a final break. */
export function workspaceSourceLines(text: string): readonly WorkspaceSourceLine[] | null {
  if (text.length > MESSAGE_CODE_HIGHLIGHT_MAX_LENGTH) return null;
  const lines: WorkspaceSourceLine[] = [];
  let start = 0;
  for (let offset = 0; offset < text.length; offset += 1) {
    const char = text.charCodeAt(offset);
    if (char !== 10 && char !== 13) continue;
    if (offset - start >= MESSAGE_CODE_HIGHLIGHT_MAX_LINE_LENGTH || lines.length >= 1_023) return null;
    const next = offset + (char === 13 && text.charCodeAt(offset + 1) === 10 ? 2 : 1);
    lines.push({ number: lines.length + 1, start, end: offset, next });
    start = next; offset = next - 1;
  }
  if (text.length - start >= MESSAGE_CODE_HIGHLIGHT_MAX_LINE_LENGTH) return null;
  lines.push({ number: lines.length + 1, start, end: text.length, next: text.length });
  return lines;
}

/** Native Go to line clamps bounds and accepts negative positions counted from EOF. */
export function workspaceSourceLineNumber(value: string, lineCount: number): number | null {
  if (!/^-?\d+$/u.test(value.trim())) return null;
  const number = Number(value.trim());
  if (!Number.isSafeInteger(number) || number === 0) return null;
  const count = Math.max(1, lineCount);
  return Math.min(count, Math.max(1, number < 0 ? count + 1 + number : number));
}

const MIME_LANGUAGES: Readonly<Record<string, string>> = {
  "application/json": "json", "text/json": "json", "application/ld+json": "json",
  "application/javascript": "javascript", "text/javascript": "javascript", "application/x-javascript": "javascript",
  "application/typescript": "typescript", "text/typescript": "typescript",
  "application/xml": "xml", "text/xml": "xml", "text/html": "html", "application/xhtml+xml": "html",
  "text/css": "css", "text/markdown": "markdown", "text/x-markdown": "markdown",
  "application/yaml": "yaml", "application/x-yaml": "yaml", "text/yaml": "yaml", "text/x-yaml": "yaml",
  "text/x-python": "python", "application/x-python": "python",
  "application/x-sh": "shellscript", "text/x-shellscript": "shellscript", "text/x-diff": "diff",
  "text/x-c": "c", "text/x-c++": "cpp", "text/x-csrc": "c", "text/x-c++src": "cpp",
};
const EXTENSION_LANGUAGES: Readonly<Record<string, string>> = {
  mjs: "javascript", cjs: "javascript", mts: "typescript", cts: "typescript",
  h: "c", cc: "cpp", cxx: "cpp", hpp: "cpp", hxx: "cpp",
  pyw: "python", pyi: "python", bash: "shellscript", zsh: "shellscript", sh: "shellscript",
  rs: "rust", kt: "kotlin", kts: "kotlin", rb: "ruby", pl: "perl", pm: "perl",
  fs: "fsharp", fsi: "fsharp", fsx: "fsharp", cs: "csharp", ps1: "powershell",
  yml: "yaml", htm: "html", gql: "graphql", tex: "latex", tf: "hcl", tfvars: "hcl",
  patch: "diff", properties: "properties", gitignore: "gitignore",
};
const NAMED_LANGUAGES: Readonly<Record<string, string>> = {
  dockerfile: "dockerfile", containerfile: "dockerfile", makefile: "makefile", gnumakefile: "makefile",
  "cmakelists.txt": "cmake", gemfile: "ruby", rakefile: "ruby",
  ".bashrc": "shellscript", ".zshrc": "shellscript", ".profile": "shellscript", ".env": "dotenv",
};

function mappedLanguage(table: Readonly<Record<string, string>>, key: string): string | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

/** Presentation metadata chooses a real installed grammar; it never selects a read target. */
export function workspaceSourceLanguage(file: WorkspaceSourceMetadata): MessageCodeLanguage {
  const mime = file.mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  const mimeLanguage = mappedLanguage(MIME_LANGUAGES, mime) ?? (mime.endsWith("+json") ? "json" : mime.endsWith("+xml") ? "xml" : undefined);
  const name = file.name.toLowerCase();
  const extension = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";
  const named = mappedLanguage(NAMED_LANGUAGES, name) ?? (name.startsWith(".env.") ? "dotenv" : undefined);
  const language = messageCodeLanguage(named ?? mappedLanguage(EXTENSION_LANGUAGES, extension) ?? extension);
  // Generic JavaScript/TypeScript MIME types also cover their JSX source variants.
  if (mimeLanguage && !(mimeLanguage === "javascript" && language.id === "jsx") && !(mimeLanguage === "typescript" && language.id === "tsx")) return messageCodeLanguage(mimeLanguage);
  return language.id == null ? messageCodeLanguage("plaintext") : language;
}
