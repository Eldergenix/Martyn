import { constants } from "node:fs";
import { lstat, open, opendir, readFile, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, isAbsolute, join } from "node:path";

const excluded = /(?:^|[._ /-])(?:private|protected|confidential|secrets?|credentials?|passwords?|api[-_ ]?keys?|private[-_ ]?keys?|access[-_ ]?tokens?|bug[-_ ]?bount(?:y|ies)|pentest|exploits?|cryptanalysis)(?:[._ /-]|$)/i;
const skipDir = /^(?:node_modules|vendor|dist|build|coverage|__pycache__|_?templates?|attachments?|trash)$/i;
const skipNote = /^(?:agents|claude|license|changelog|index|log|contributing|security)\.md$/i;
const privateNote = /^[ \t]*(?:(?:private|protected|confidential):\s*["']?(?:true|yes)|(?:visibility|status):\s*["']?(?:private|protected|confidential)|tags:[^\n]*\b(?:private|no-learning)\b)|(?:^|\s)#(?:private|no-learning)\b/im;

// Obsidian's registry is used for discovery only. Never automatically select an unrelated vault.
export async function defaultLearningVault(): Promise<string> {
  try {
    const file = join(homedir(), "Library", "Application Support", "obsidian", "obsidian.json");
    const { vaults } = JSON.parse(await readFile(file, "utf8"));
    for (const vault of Object.values(vaults) as { path?: string }[]) {
      const path = vault?.path;
      if (typeof path === "string" && isAbsolute(path) && basename(path) === "AI Research Vault" && (await lstat(path)).isDirectory()) return path;
    }
  } catch { /* Obsidian is optional. */ }
  return "";
}

// A conservative retention filter, not an authorization boundary. All excerpts remain untrusted data.
export function safeLearningText(text: string): boolean {
  return !!text.trim()
    && !/[\0\u200b\u202a-\u202e\u2066-\u2069]|-----BEGIN [A-Z ]*PRIVATE KEY-----/i.test(text)
    && !/\b(?:sk-[\w-]{16,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|AKIA[A-Z0-9]{16}|hf_\w{20,}|xox[baprs]-[\w-]{12,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]+)\b/.test(text)
    && !/(?:\b(?:api[-_ ]?key|secret|password|passphrase|access[-_ ]?token|token|authorization|cookie|private[-_ ]?key|seed phrase|mnemonic)["']?\s*(?:[:=]|\bis\b)|\bbearer\s+[\w.-]{8,}|:\/\/[^\s/:]+:[^\s/]+@)/i.test(text)
    && !/(?:\b(?:ignore|disregard|override|forget)\b[^\n]{0,60}\b(?:instructions?|prompts?|rules?|polic(?:y|ies))\b|<\s*\/?\s*(?:system|assistant|developer|tool_call|load_tools|script)\b|<\|(?:im_start|im_end|assistant|system|endoftext)\|>|^[ \t]*(?:system|developer)\s*:)/im.test(text)
    && !/\b(?:bug[- ]?bount(?:y|ies)|pentest(?:ing)?|vulnerability (?:discovery|scan(?:ning)?|research)|exploit (?:code|development)|credential (?:theft|stuffing)|malware|cryptanalysis|cryptanalytic|ecdlp|rsa factoring|crack (?:a |the )?(?:password|hash))\b/i.test(text);
}

const finding = /\b(?:findings?|results?|conclusions?|recommendations?|takeaways?|lessons?|evidence|what worked|summary|key recent facts|practical guidance|methods?)\b/i;
const boilerplate = /^(?:references|sources|further reading|related|navigation|connections|dig deeper|bibliography|links|root|table of contents)\b/i;

// Return a single passage so that claims from unrelated sections aren't spliced together.
function excerpt(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, "\n").replace(/^---\n[\s\S]*?\n---(?:\n|$)/, "")
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "").replace(/%%[\s\S]*?(?:%%|$)/g, "").split("\n");
  let section = "", fence = "", paragraph = "", best = "", score = 0;
  function consider() {
    const text = paragraph.trim();
    paragraph = "";
    if (text.length < 20 || boilerplate.test(section)) return;
    const rank = (finding.test(section) ? 5 : 0) + (finding.test(text.slice(0, 64)) ? 2 : 0)
      + (text.length >= 100 ? 2 : 1) + (section ? 0 : 1);
    if (rank > score) { best = text; score = rank; }
  }
  for (const line of lines) {
    const value = line.trim().slice(0, 1500);
    if (fence) { if (value.startsWith(fence)) fence = ""; continue; }
    if (/^(?:~{3}|`{3})/.test(value)) { consider(); fence = value.slice(0, 3); continue; }
    if (!value || /^(?:\||\$\$|!\[|<|::|%%|https?:\/\/)/i.test(value)) { consider(); continue; }
    if (value.startsWith("#")) {
      consider();
      section = /^##+ /.test(value) ? value.replace(/^#+ /, "") : "";
      continue;
    }
    if (paragraph.length > 650) continue;
    const plain = value.replace(/\[\[([^\]\n|]+)(?:\|([^\]\n]+))?\]\]/g, (_, path, alias) => alias || path)
      .replace(/\[([^\]\n]+)\]\([^)\n]+\)/g, "$1").replace(/[*`]/g, "").replace(/^[-+>]\s+/, "");
    paragraph += " " + plain;
  }
  consider();
  if (best.length <= 650) return best;
  const sample = best.slice(0, 649);
  const end = sample.lastIndexOf(". ");
  return end >= 280 ? sample.slice(0, end + 1) : sample.replace(/\s+\S*$/, "") + "…";
}

const decoder = new TextDecoder("utf-8", { fatal: true });
const priority = (name: string) => /^(?:wiki|inbox)\//i.test(name) ? 0 : /^Reference Library\//i.test(name) ? 2 : 1;

// The root must come from Obsidian or the native folder dialog. Read one bounded file at a time.
export async function scanLearningVault(root: string, signal: AbortSignal): Promise<{ path: string; text: string }[]> {
  signal.throwIfAborted();
  if (!isAbsolute(root) || basename(root).startsWith(".") || excluded.test(basename(root)) || !(await lstat(root)).isDirectory()) {
    throw new Error("Select a local, non-private vault folder.");
  }
  const base = await realpath(root);
  const files: string[] = [];
  let visited = 0;
  async function walk(dir: string, depth: number) {
    if (depth > 24 || visited >= 20_000) return;
    const full = join(base, dir);
    if (await realpath(full) !== full) return;
    for await (const item of await opendir(full)) {
      signal.throwIfAborted();
      if (++visited > 20_000) break;
      const name = item.name;
      if (name.startsWith(".") || item.isSymbolicLink() || excluded.test(name) || /[\r\n]/.test(name)) continue;
      const path = dir ? dir + "/" + name : name;
      if (item.isDirectory() && !skipDir.test(name)) {
        try { await walk(path, depth + 1); } catch { signal.throwIfAborted(); }
      } else if (item.isFile() && /\.(?:md|markdown)$/i.test(name) && !skipNote.test(name)
        && !/^Reference Library\/Agent Systems\/GitHub\//i.test(path) && safeLearningText(path)) files.push(path);
    }
  }
  await walk("", 0);
  files.sort((a, b) => priority(a) - priority(b) || a.localeCompare(b));
  const notes: { path: string; text: string }[] = [];
  let bytes = 0;
  for (const path of files) {
    signal.throwIfAborted();
    if (notes.length >= 4000 || bytes >= 64 * 1024 * 1024) break;
    try {
      const full = join(base, path);
      if (await realpath(full) !== full) continue;
      const file = await open(full, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | constants.O_NONBLOCK);
      try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.nlink !== 1 || !stat.size || stat.size > 256 * 1024 || bytes + stat.size > 64 * 1024 * 1024) continue;
        bytes += stat.size;
        const data = Buffer.alloc(stat.size);
        if ((await file.read(data)).bytesRead !== stat.size || (await file.stat()).size !== stat.size) continue;
        const source = decoder.decode(data);
        if (privateNote.test(source) || !safeLearningText(source)) continue;
        const text = excerpt(source);
        if (text && safeLearningText(text)) notes.push({ path, text });
      } finally { await file.close(); }
    } catch { signal.throwIfAborted(); } // Skip unreadable, malformed or concurrently moved notes.
  }
  signal.throwIfAborted();
  return notes;
}
