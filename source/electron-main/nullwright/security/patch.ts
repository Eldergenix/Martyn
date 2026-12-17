/**
 * Unified diffs for proposed fixes. Parsed and applied here rather than by git, so applying a
 * fix never runs a program the target's own configuration names.
 */

export type HunkLine = { op: " " | "-" | "+"; text: string };
export type Hunk = { oldStart: number; oldLines: number; newStart: number; newLines: number; lines: HunkLine[] };
/** `oldPath` is undefined for a new file, `newPath` for a deleted one. */
export type FilePatch = { oldPath?: string | undefined; newPath?: string | undefined; hunks: Hunk[] };

/** A relative path inside the target, with `/` separators, or throws. */
export function safeRelative(path: string): string {
  const value = path.replace(/\\/g, "/").replace(/^\.\//, "");
  // A repository's .git folder runs hooks on the next git command, so no segment may name it in any spelling the
  // file system treats as the same: any case (macOS and Windows), trailing dots or spaces, or a Windows short name.
  const git = (part: string) => { const name = part.toLowerCase().replace(/[. ]+$/, ""); return name === ".git" || /^git~\d+$/.test(name); };
  if (!value || value.length > 1024 || /[\0\r\n:]/.test(value) || value.startsWith("/") ||
      value.split("/").some(part => part === "." || part === ".." || part === "" || git(part)))
    throw new Error("The patch names an unsafe path: " + JSON.stringify(path.slice(0, 200)));
  return value;
}

function headerPath(line: string, prefix: string): string | undefined {
  let path = line.slice(prefix.length).replace(/\t.*$/, "").trim();
  if (path.startsWith("\"") && path.endsWith("\"")) path = path.slice(1, -1);
  if (path === "/dev/null") return undefined;
  return safeRelative(path.replace(/^[ab]\//, ""));
}

export function parsePatch(text: string): FilePatch[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const files: FilePatch[] = [];
  let file: FilePatch | undefined;
  let hunk: Hunk | undefined;
  let remainingOld = 0, remainingNew = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (hunk && (remainingOld > 0 || remainingNew > 0)) {
      const op = line[0];
      if (op === "\\") continue;
      if (line === "" && i === lines.length - 1) break;
      if (op !== " " && op !== "-" && op !== "+" && line !== "")
        throw new Error("Hunk " + (file!.hunks.length) + " of " + (file!.newPath ?? file!.oldPath) + " has fewer lines than its header says.");
      const kind = (line === "" ? " " : op) as HunkLine["op"];
      hunk.lines.push({ op: kind, text: line.slice(1) });
      if (kind !== "+") remainingOld--;
      if (kind !== "-") remainingNew--;
      if (remainingOld < 0 || remainingNew < 0) throw new Error("A hunk has more lines than its header says.");
      continue;
    }
    if (line.startsWith("\\")) continue;
    if (line.startsWith("--- ")) {
      const next = lines[i + 1] ?? "";
      if (!next.startsWith("+++ ")) throw new Error("Each file needs a --- line followed by a +++ line.");
      file = { oldPath: headerPath(line, "--- "), newPath: headerPath(next, "+++ "), hunks: [] };
      if (!file.oldPath && !file.newPath) throw new Error("A file in the patch has no path.");
      files.push(file);
      hunk = undefined;
      i++;
      continue;
    }
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (header) {
      if (!file) throw new Error("A hunk appears before its file's --- and +++ lines.");
      hunk = {
        oldStart: Number(header[1]), oldLines: header[2] === undefined ? 1 : Number(header[2]),
        newStart: Number(header[3]), newLines: header[4] === undefined ? 1 : Number(header[4]), lines: [],
      };
      remainingOld = hunk.oldLines; remainingNew = hunk.newLines;
      file.hunks.push(hunk);
    }
  }
  if (hunk && (remainingOld > 0 || remainingNew > 0)) throw new Error("The patch ends in the middle of a hunk.");
  if (!files.length) throw new Error("No file changes found. Give a unified diff with ---, +++ and @@ lines.");
  for (const entry of files) if (!entry.hunks.length) throw new Error((entry.newPath ?? entry.oldPath) + " has no @@ hunks.");
  return files;
}

/** Where `needle` appears in `lines`, preferring the spot nearest `near`. */
function locate(lines: string[], needle: string[], near: number): number {
  if (!needle.length) return Math.min(Math.max(near, 0), lines.length);
  let best = -1;
  for (let start = 0; start + needle.length <= lines.length; start++) {
    let match = true;
    for (let j = 0; j < needle.length; j++) if (lines[start + j] !== needle[j]) { match = false; break; }
    if (match && (best < 0 || Math.abs(start - near) < Math.abs(best - near))) best = start;
  }
  return best;
}

/** The file after the patch, `undefined` when the patch deletes it. Throws when a hunk doesn't match. */
export function applyFilePatch(original: string | undefined, patch: FilePatch): string | undefined {
  const name = patch.newPath ?? patch.oldPath!;
  if (patch.oldPath && original === undefined) throw new Error(name + " doesn't exist in the target.");
  if (!patch.oldPath && original !== undefined) throw new Error(name + " already exists, so it can't be added as a new file.");
  const crlf = !!original && original.includes("\r\n");
  const text = (original ?? "").replace(/\r\n/g, "\n");
  const trailing = text.endsWith("\n");
  const lines = text === "" ? [] : (trailing ? text.slice(0, -1) : text).split("\n");
  let offset = 0;
  patch.hunks.forEach((hunk, index) => {
    const before = hunk.lines.filter(l => l.op !== "+").map(l => l.text);
    const after = hunk.lines.filter(l => l.op !== "-").map(l => l.text);
    const at = locate(lines, before, hunk.oldStart - 1 + offset);
    if (at < 0) throw new Error("Hunk " + (index + 1) + " of " + name + " doesn't match the current file. Read the file again and rebuild the patch from its exact lines.");
    lines.splice(at, before.length, ...after);
    offset = at - (hunk.oldStart - 1) + after.length - before.length;
  });
  if (!patch.newPath) return undefined;
  const body = lines.join("\n") + (lines.length && (trailing || !original) ? "\n" : "");
  return crlf ? body.replace(/\n/g, "\r\n") : body;
}

/** Every path the patch reads or writes. */
export function patchPaths(files: FilePatch[]): string[] {
  return [...new Set(files.flatMap(file => [file.oldPath, file.newPath].filter((p): p is string => !!p)))];
}
