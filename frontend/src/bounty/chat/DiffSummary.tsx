import { useMemo } from "react";
import { ChevronRight } from "lucide-react";
import { renderer } from "./markdown";
import "./diffSummary.css";

type Counts = { added: number; removed: number };
type DiffFile = Counts & { path: string; kind: "created" | "edited" | "deleted" };

function patchLines(text: string) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  if (!text.includes("```") && !text.includes("~~~")) return lines;

  // Keep raw patches and let Markdown handle the indentation of fenced ones.
  for (const token of renderer.parse(text, {})) {
    if (token.type !== "fence" || !token.map) continue;
    const [start, end] = token.map;
    lines.fill("", start, end);
    if (/^(?:diff|patch)(?:\s|$)/i.test(token.info.trim())) lines[start] = token.content;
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
  return { added, removed, end };
}

export function diffFiles(text: string): DiffFile[] {
  if (!text.includes("@@ -") || !text.includes("--- ") || !text.includes("+++ ")) return [];
  const files = new Map<string, DiffFile>();
  const lines = patchLines(text);
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith("--- ") || !lines[i + 1]?.startsWith("+++ ")) continue;
    const oldPath = headerPath(lines[i]), newPath = headerPath(lines[i + 1]);
    if (!oldPath || !newPath || (oldPath === "/dev/null" && newPath === "/dev/null")) continue;
    const kind = oldPath === "/dev/null" ? "created" : newPath === "/dev/null" ? "deleted" : "edited";
    const path = kind === "deleted" ? oldPath.replace(/^a\//, "") : newPath.replace(/^b\//, "");
    if (!path) continue;
    let hunk = readHunk(lines, i + 2);
    while (hunk) {
      if (hunk.added || hunk.removed) {
        const file = files.get(path) ?? { path, kind, added: 0, removed: 0 };
        file.added += hunk.added;
        file.removed += hunk.removed;
        files.set(path, file);
      }
      i = hunk.end - 1;
      hunk = readHunk(lines, hunk.end);
    }
  }
  return [...files.values()];
}

function LineCounts({ added, removed }: Counts) {
  return <span className="diffCounts" dir="ltr">
    <span className="diffAdded">+{added}</span>
    <span className="diffRemoved">−{removed}</span>
  </span>;
}

const action = { created: "Create", edited: "Edit", deleted: "Delete" };

export function DiffSummary({ text }: { text: string }) {
  const files = useMemo(() => diffFiles(text), [text]);
  if (!files.length) return null;
  const label = `Proposed changes to ${files.length} ${files.length === 1 ? "file" : "files"}`;
  const added = files.reduce((sum, file) => sum + file.added, 0);
  const removed = files.reduce((sum, file) => sum + file.removed, 0);
  return <details className="diffSummary">
    <summary title={label}>
      <span className="diffLabel">{label}</span>
      <LineCounts added={added} removed={removed} />
      <ChevronRight aria-hidden="true" />
    </summary>
    <ul>
      {files.map(file => <li key={file.path}>
        <span>{action[file.kind]}</span>
        <bdi className="diffLabel" title={file.path}>{file.path}</bdi>
        <LineCounts {...file} />
      </li>)}
    </ul>
  </details>;
}
