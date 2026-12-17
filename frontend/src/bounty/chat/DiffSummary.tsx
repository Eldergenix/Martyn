import { useMemo, useState } from "react";
import { Check, ChevronRight, Copy } from "lucide-react";
import { renderer } from "./markdown";
import "./diffSummary.css";

type Counts = { added: number; removed: number };
type DiffFile = Counts & { path: string; kind: "created" | "edited" | "deleted" };

type Hunk = { header: string; lines: string[]; before: number; after: number };
type FilePatch = DiffFile & { hunks: Hunk[] };

function patchLines(text: string, skipFenced: boolean) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  if (!text.includes("```") && !text.includes("~~~")) return lines;

  // Keep raw patches and let Markdown handle the indentation of fenced ones.
  for (const token of renderer.parse(text, {})) {
    if (token.type !== "fence" || !token.map) continue;
    const [start, end] = token.map;
    lines.fill("", start, end);
    if (!skipFenced && /^(?:diff|patch)(?:\s|$)/i.test(token.info.trim())) lines[start] = token.content;
  }
  return lines.join("\n").split("\n");
}

function headerPath(line: string) {
  return line.slice(4).split("\t", 1)[0].trim().replace(/^"(.*)"$/, "$1");
}

// Honor the declared ranges so that adjacent Markdown lists never inflate totals.
function readHunk(lines: string[], start: number) {
  const range = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(lines[start]);
  if (!range) return;
  let before = Number(range[1] ?? 1), after = Number(range[2] ?? 1);
  let added = 0, removed = 0, end = start + 1;
  while (before > 0 || after > 0) {
    const line = lines[end++];
    if (line?.startsWith("+")) { added++; after--; }
    else if (line?.startsWith("-")) { removed++; before--; }
    else if (line?.startsWith(" ")) { before--; after--; }
    else if (line !== "\\ No newline at end of file") return;
    if (before < 0 || after < 0) return;
  }
  if (lines[end] === "\\ No newline at end of file") end++;
  const [, oldLine, newLine] = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(lines[start])!;
  const hunk: Hunk = { header: lines[start], before: Number(oldLine), after: Number(newLine), lines: lines.slice(start + 1, end) };
  return { added, removed, end, hunk };
}

function patches(lines: string[], strict = false) {
  const files = new Map<string, FilePatch>();
  let awaitingHeader = false;
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith("--- ") || !lines[i + 1]?.startsWith("+++ ")) {
      if (strict && lines[i].startsWith("diff --git ")) {
        if (awaitingHeader) return [];
        awaitingHeader = true;
      }
      if (strict && lines[i].trim() && !/^(diff --git |index [a-f\d]+\.\.[a-f\d]+|(?:new|deleted) file mode )/.test(lines[i])) return [];
      continue;
    }
    awaitingHeader = false;
    const oldPath = headerPath(lines[i]), newPath = headerPath(lines[i + 1]);
    if (!oldPath || !newPath || (oldPath === "/dev/null" && newPath === "/dev/null")) {
      if (strict) return [];
      continue;
    }
    const kind = oldPath === "/dev/null" ? "created" : newPath === "/dev/null" ? "deleted" : "edited";
    const path = kind === "deleted" ? oldPath.replace(/^a\//, "") : newPath.replace(/^b\//, "");
    if (!path) { if (strict) return []; continue; }
    let hunk = readHunk(lines, i + 2);
    if (strict && (!hunk || !(hunk.added || hunk.removed))) return [];
    while (hunk) {
      if (hunk.added || hunk.removed) {
        const file: FilePatch = files.get(path) ?? { path, kind, added: 0, removed: 0, hunks: [] };
        file.hunks.push(hunk.hunk);
        file.added += hunk.added;
        file.removed += hunk.removed;
        files.set(path, file);
      }
      i = hunk.end - 1;
      hunk = readHunk(lines, hunk.end);
    }
  }
  return awaitingHeader ? [] : [...files.values()];
}

export function diffFiles(text: string): DiffFile[] {
  return patches(patchLines(text, false)).map(({ path, kind, added, removed }) => ({ path, kind, added, removed }));
}

export function fencedPatch(content: string) {
  return patches(content.split("\n"), true);
}

export function LineCounts({ added, removed }: Counts) {
  return <span className="diffCounts" dir="ltr">
    <span className="diffAdded">+{added}</span>
    <span className="diffRemoved">−{removed}</span>
  </span>;
}

const action = { created: "Create", edited: "Edit", deleted: "Delete" };

function HunkLines({ hunks }: { hunks: Hunk[] }) {
  return <div className="patchView" tabIndex={0} dir="ltr">
    {hunks.map((hunk, i) => {
      let left = hunk.before, right = hunk.after;
      return <div key={i}>
        <div className="patchHeader">{hunk.header}</div>
        {hunk.lines.map((line, n) => {
          const note = line.startsWith("\\");
          const oldLine = note || line[0] === "+" ? "" : left++;
          const newLine = note || line[0] === "-" ? "" : right++;
          return <div className="patchLine" data-line={line[0]} key={n}>
            <span aria-hidden>{oldLine}</span><span aria-hidden>{newLine}</span>{line}
          </div>;
        })}
      </div>;
    })}
  </div>;
}

function FileRow({ file }: { file: FilePatch }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>
      <ChevronRight aria-hidden/><span>{action[file.kind]}</span>
      <bdi className="diffLabel" title={file.path}>{file.path}</bdi>
      <LineCounts {...file}/>
    </summary>
    {open && <HunkLines hunks={file.hunks}/>}
  </details>;
}

export function PatchSummary({ files, patch }: { files: FilePatch[]; patch?: string }) {
  const [copied, setCopied] = useState("");
  if (!files.length) return null;
  const label = "Proposed changes to " + files.length + (files.length === 1 ? " file" : " files");
  const added = files.reduce((sum, file) => sum + file.added, 0);
  const removed = files.reduce((sum, file) => sum + file.removed, 0);
  async function copy() {
    try { await navigator.clipboard.writeText(patch!); setCopied("Copied"); }
    catch { setCopied("Copy failed"); }
    setTimeout(() => setCopied(""), 1600);
  }
  return <details className="diffSummary">
    <summary title="View changes">
      <span className="diffLabel">{label}</span>
      <LineCounts added={added} removed={removed}/><ChevronRight aria-hidden/>
    </summary>
    <div className="patchFiles">
      {files.map(file => <FileRow key={file.path} file={file}/>)}
      {patch && <button className="subtle" onClick={copy}>
        {copied === "Copied" ? <Check/> : <Copy/>}{copied || "Copy patch"}
      </button>}
    </div>
  </details>;
}

export function DiffSummary({ text, skipFenced = false }: { text: string; skipFenced?: boolean }) {
  const files = useMemo(() => text.includes("@@ -") ? patches(patchLines(text, skipFenced)) : [], [text, skipFenced]);
  return <PatchSummary files={files}/>;
}
