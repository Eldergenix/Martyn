/**
 * A small, fail-closed reading of a shell command, for deciding which commands may run without asking, the way a coding
 * agent's permission rules do. Anything it can't follow for certain (substitutions, variables, subshells, here-documents,
 * comments, unbalanced quotes) comes back as `complex`, and such a command always asks.
 */
export type Word = { text: string; glob: boolean; quoted?: boolean };
export type Redirect = { op: "<" | ">" | ">>"; target: Word };
export type Segment = {
  /** The words after leading assignments and wrappers such as `time` or `nohup`. */
  words: Word[];
  redirects: Redirect[];
  /** Leading `NAME=value` words, which can change what a program does. */
  assigns: boolean;
  /** What joins this segment to the one before it: "" for the first. */
  joined: "" | ";" | "&&" | "||" | "|" | "&";
};
export type Parsed = { segments: Segment[] } | { complex: string };

export const commandLimit = 10000;
const wrappers = new Set(["time", "nohup", "command", "builtin", "noglob", "stdbuf"]);

export function parseCommand(command: string): Parsed {
  if (command.length > commandLimit) return { complex: "it is very long" };
  const segments: Segment[] = [];
  let words: Word[] = [], redirects: Redirect[] = [];
  let word: Word | undefined, pending: Redirect["op"] | "dup" | undefined;
  const finishWord = () => {
    if (!word) return;
    if (pending === "dup") { if (!/^\d+$/.test(word.text) && word.text !== "-") throw new Error("redirects to a file descriptor it can't follow"); pending = undefined; }
    else if (pending) { redirects.push({ op: pending, target: word }); pending = undefined; }
    else words.push(word);
    word = undefined;
  };
  let joined: Segment["joined"] = "";
  const finishSegment = (next: Segment["joined"]) => {
    finishWord();
    if (pending) throw new Error("has a redirect without a target");
    if (!words.length && !redirects.length) throw new Error("has an empty command");
    segments.push({ ...segment(words, redirects), joined });
    words = []; redirects = []; joined = next;
  };
  const add = (c: string, glob = false, quoted = false) => {
    word ??= { text: "", glob: false };
    word.text += c;
    if (glob) word.glob = true;
    if (quoted) word.quoted = true;
  };
  try {
    let i = 0;
    while (i < command.length) {
      const c = command[i]!, next = command[i + 1];
      if (c === "'") {
        const end = command.indexOf("'", i + 1);
        if (end < 0) throw new Error("has an unclosed quote");
        add("", false, true); word!.text += command.slice(i + 1, end); i = end + 1; continue;
      }
      if (c === '"') {
        add("", false, true);
        i++;
        for (;;) {
          if (i >= command.length) throw new Error("has an unclosed quote");
          const d = command[i]!;
          if (d === '"') { i++; break; }
          if (d === "$" || d === "`") throw new Error("expands a variable or runs a command inside it");
          if (d === "\\" && i + 1 < command.length && '"\\$`\n'.includes(command[i + 1]!)) { word!.text += command[i + 1]; i += 2; continue; }
          word!.text += d; i++;
        }
        continue;
      }
      if (c === "\\") {
        if (next === undefined) throw new Error("ends with a backslash");
        if (next !== "\n") add(next, false, true);
        i += 2; continue;
      }
      if (c === "$" || c === "`") throw new Error("expands a variable or runs a command inside it");
      // zsh reads ! after a redirect as "overwrite" (>!), and elsewhere it can negate or expand.
      if (c === "!") throw new Error("uses !, which zsh and bash read differently");
      if (c === " " || c === "\t") { finishWord(); i++; continue; }
      if (c === "\n" || c === ";") { finishSegment(";"); i++; continue; }
      if (c === "&" && next === "&") { finishSegment("&&"); i += 2; continue; }
      if (c === "|" && (next === "|" || next === "&")) { finishSegment(next === "|" ? "||" : "|"); i += 2; continue; }
      if (c === "|") { finishSegment("|"); i++; continue; }
      if (c === "&" && next === ">") {
        finishWord();
        if (pending) throw new Error("has two redirects in a row");
        pending = command[i + 2] === ">" ? ">>" : ">"; i += pending === ">>" ? 3 : 2; continue;
      }
      if (c === "&") { finishSegment("&"); i++; continue; }
      if (c === ">" || c === "<") {
        // A file descriptor number written right before the operator, as in 2>&1, belongs to it.
        if (word && /^\d+$/.test(word.text) && !word.glob && !word.quoted) word = undefined; else finishWord();
        if (pending) throw new Error("has two redirects in a row");
        if (next === "(") throw new Error("uses process substitution");
        if (c === "<" && next === "<") throw new Error("uses a here-document");
        if (next === "&") { pending = "dup"; i += 2; continue; }
        if (c === ">" && next === ">") { pending = ">>"; i += 2; continue; }
        if (c === ">" && next === "|") { pending = ">"; i += 2; continue; }
        pending = c; i++; continue;
      }
      if (!word && (c === "#" || c === "=")) throw new Error("uses a comment or command expansion");
      // Braces expand into other paths, as in x{,/../../y}.
      if (c === "(" || c === ")" || c === "{" || c === "}") throw new Error("uses a subshell, group or brace expansion");
      add(c, c === "*" || c === "?" || c === "[");
      i++;
    }
    // A trailing & or ; ends the last command rather than starting another.
    if (words.length || redirects.length || word || pending || joined === "" || joined === "&&" || joined === "||" || joined === "|") finishSegment("");
  } catch (error) {
    return { complex: (error as Error).message };
  }
  return { segments };
}

function segment(all: Word[], redirects: Redirect[]): Omit<Segment, "joined"> {
  let start = 0;
  while (start < all.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(all[start]!.text)) start++;
  const assigns = start > 0;
  for (;;) {
    const first = all[start]?.text;
    if (first !== undefined && wrappers.has(first)) { start++; continue; }
    if (first === "timeout" && /^\d+(\.\d+)?[smhd]?$/.test(all[start + 1]?.text ?? "")) { start += 2; continue; }
    if (first === "nice" && all[start + 1]?.text === "-n" && /^-?\d+$/.test(all[start + 2]?.text ?? "")) { start += 3; continue; }
    if (first === "nice") { start++; continue; }
    break;
  }
  return { words: all.slice(start), redirects, assigns };
}

/** A word that can be part of an "always allow" rule: a plain name, never a path, option or pattern. */
const plain = /^[A-Za-z0-9_][A-Za-z0-9_:@+-]*$/;
/** Programs that run whatever they are given, or do lasting damage, so a standing rule for them alone is never offered. */
const neverAlone = new Set(["sh", "bash", "zsh", "fish", "dash", "ksh", "pwsh", "python", "python3", "node", "ruby", "perl", "php",
  "deno", "bun", "lua", "osascript", "eval", "exec", "source", "xargs", "env", "sudo", "su", "doas",
  // Tools whose subcommands differ wildly: a rule needs the subcommand, as in "git commit" or "npm test".
  "git", "npm", "pnpm", "yarn", "npx", "cargo", "go", "uv", "pip", "pip3", "docker", "podman", "kubectl", "brew", "xcrun", "swift",
  "make", "gradle", "mvn", "dotnet", "rustup", "gh", "bundle", "poetry", "pipx", "pdm", "hatch", "rake", "composer"]);
/** Two-word rules that would still run anything or change settings. */
const neverPair = new Set(["git config", "git submodule", "git filter-branch", "npm exec", "npm config", "pnpm exec", "pnpm dlx", "yarn dlx",
  "docker run", "docker exec", "podman run", "go run", "uv run", "uv tool", "xcrun swift", "cargo install", "pip install", "pip3 install",
  "brew install", "gh api", "gh extension", "kubectl exec", "npm install", "npm i",
  "yarn exec", "bundle exec", "poetry run", "pipx run", "pdm run", "hatch run", "composer exec", "cargo run"]);
const neverRule = new Set(["sudo", "su", "doas", "rm", "rmdir", "dd", "mkfs", "chmod", "chown", "curl", "wget", "ssh", "scp", "sftp",
  "rsync", "nc", "ncat", "eval", "exec", "source", "xargs", "env", "osascript", "open", "kill", "killall", "pkill", "shutdown", "reboot",
  "launchctl", "crontab", "security", "defaults", "find", "awk", "gawk", "sed", "ln", "tar", "unzip", "caffeinate", "nohup", "timeout",
  "nice", "watch", "script", "expect", "screen", "tmux", "at", "batch", "install", "tee", "truncate", "shred", "git-shell", "npx", "bunx", "pnpx",
  // They copy or move anything, edit interactively, run commands from inside, or load keys.
  "cp", "mv", "rsync", "scp", "vi", "vim", "nvim", "nano", "emacs", "ed", "ex", "sqlite3", "mawk", "nawk", "ssh-add", "gpg", "less", "more", "man"]);

/**
 * The words of an "always allow" rule for this command, such as ["npm", "run", "test"] for `npm run test -- --watch`,
 * or undefined when no standing rule should be offered.
 */
export function rulePrefix(segment: Segment): string[] | undefined {
  if (segment.assigns || segment.redirects.length) return;
  const words: string[] = [];
  for (const word of segment.words) {
    if (words.length === 3 || word.glob || !plain.test(word.text) || word.text.startsWith("-")) break;
    words.push(word.text);
  }
  const program = words[0];
  if (!program || neverRule.has(program) || (words.length === 1 && neverAlone.has(program))) return;
  if (words.length >= 2 && neverPair.has(words[0] + " " + words[1])) return;
  return words;
}

/** Whether a segment's words start with a rule's words. */
export function matchesRule(segment: Segment, rule: string[]) {
  return !segment.assigns && rule.length > 0 && rule.length <= segment.words.length &&
    rule.every((text, i) => segment.words[i]!.text === text && !segment.words[i]!.glob);
}
