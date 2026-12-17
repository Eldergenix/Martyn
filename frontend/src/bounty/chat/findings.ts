import { useMemo } from "react";
import { severities, type FindingState } from "../artifacts/fields";
import type { Report } from "../reports";
import type { Thread, Turn } from "./history";
import { renderer } from "./markdown";
import { replySnapshot, useReplyPreview } from "./replyPreview";

type Entry = { line: number; title: string; level: FindingState["level"]; detail: string };
export type Finding = FindingState & {
  id: string; title: string; detail: string;
  turnId?: string; report?: Report; source: string; streaming?: boolean;
  quote?: string;
};

const key = (s: string) => s.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
function levelOf(s: string) {
  const value = key(s).replace(/^informational$/, "info");
  return severities.find(level => level.toLowerCase() === value);
}
const label = /^(?:finding|bug|issue)(?:\s+#?\d+)?\s*[:–—-]\s*/i;
const prefix = /^(?:\[(critical|high|medium|low|info(?:rmational)?)\]\s*[:–—-]?|(critical|high|medium|low|info(?:rmational)?)\s*[:–—-])\s*(.+)$/i;
const field = /^severity\s*:\s*\[?(critical|high|medium|low|info(?:rmational)?)\]?$/i;

// A view of explicit Markdown labels only. Never infer severity or validation
// from prose, examples in code blocks, or quoted messages.
export function labeledEntries(text: string): Entry[] {
  if (!/\b(finding|bug|issue|severity|critical|high|medium|low|info(?:rmational)?)\b/i.test(text)) return [];
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const tokens = renderer.parse(text, {});
  const rows: Entry[] = [];
  let quote = 0, rowLine = 0, tableLine = 0, depth = 0;
  let columns: string[] = [], cells: string[] = [];
  let current: Entry | undefined;
  function end(at: number) {
    if (current) current.detail = lines.slice(current.line + 1, at).join("\n").trim();
    current = undefined;
  }
  for (const [i, token] of tokens.entries()) {
    if (token.type === "blockquote_open") quote++;
    if (token.type === "blockquote_close") quote--;
    if (quote) continue;
    if (token.type === "table_open" && token.map) { columns = []; tableLine = token.map[0]; }
    if (token.type === "tr_open" && token.map) { cells = []; rowLine = token.map[0]; }
    if (token.type !== "inline") continue;
    const parent = tokens[i - 1]?.type;
    const plain = (token.children ?? []).map(c => c.type.endsWith("break") ? "\n" : c.content).join("").trim();
    if (parent === "th_open") { columns.push(plain); continue; }
    if (parent === "td_open") {
      cells.push(plain);
      if (cells.length !== columns.length) continue;
      const name = columns.findIndex(c => /^(finding|bug|issue|title)$/i.test(c));
      const severity = columns.findIndex(c => /^severity$/i.test(c));
      const level = levelOf(cells[severity] ?? "");
      const title = cells[name];
      if (!level || !title || columns.some((c,n) => /^(status|validation)$/i.test(c) && /^rejected$/i.test(cells[n]))) continue;
      end(tableLine);
      const detail = columns.flatMap((c,n) => n === name || n === severity || !cells[n] ? [] : [c + " · " + cells[n]]).join("\n");
      rows.push({ title, line: rowLine, level, detail });
      continue;
    }
    if (!token.map || (parent !== "paragraph_open" && parent !== "heading_open")) continue;
    const heading = parent === "heading_open" ? Number(tokens[i - 1].tag.slice(1)) : 0;
    const list = tokens[i - 2]?.type === "list_item_open";
    const raw = token.content.split("\n");
    const block = plain.split("\n");
    for (const [offset, part] of block.entries()) {
      const line = token.map[0] + offset;
      if (heading && heading <= depth) end(line);
      if (raw[offset]?.trimStart().startsWith("\x60")) continue;
      const value = part.trim();
      const severity = value.match(field);
      if (severity && current && current.level === "Unrated") {
        current.level = levelOf(severity[1]) ?? "Unrated";
        continue;
      }
      const named = label.test(value);
      const subject = value.replace(label, "");
      const match = subject.match(prefix);
      const next = tokens[i + 3];
      const hasField = heading && next?.type === "inline" && field.test(next.content.split("\n")[0].replace(/\*/g,"").trim());
      const startsEntry = named || hasField || (match && (heading || list || subject.startsWith("[")));
      if (startsEntry) end(line);
      if (!startsEntry) continue;
      const title = (match?.[3] ?? subject).replace(label, "").trim();
      if (!title) continue;
      depth = heading || 6;
      current = { line, title, level: levelOf(match?.[1] ?? match?.[2] ?? "") ?? "Unrated", detail: "" };
      rows.push(current);
    }
  }
  end(lines.length);
  return rows;
}

// The meter and open tabs share immutable turns. Reparse only the changed preview.
const entriesByTurn = new WeakMap<Turn, { preview: string; entries: Finding[] }>();
function fromTurn(turn: Turn, preview: string) {
  const cached = entriesByTurn.get(turn);
  if (cached?.preview === preview) return cached.entries;
  const streaming = turn.status === "pending";
  const response = streaming ? preview : turn.status === "failed" || turn.status === "stopped" ? "" : turn.response ?? "";
  const entries = [turn.prompt, response].flatMap((text, index) => labeledEntries(text).map((row): Finding => ({
    ...row, id: "chat:" + turn.id + ":" + index + ":" + row.line, turnId: turn.id,
    source: index ? turn.model : "Your message", validation: "Pending", streaming: !!index && streaming,
  })));
  entriesByTurn.set(turn, { preview, entries });
  return entries;
}

export function findingRows(thread: Thread | undefined, preview: string, reports: Report[], includeRejected = false) {
  const chat = new Map<string, Finding>();
  for (const note of thread?.findingNotes ?? []) {
    const title = note.text.replace(/\s+/g, " ").trim();
    chat.set(key(title), {
      id: note.id, turnId: note.turnId, level: "Unrated", validation: "Pending",
      source: "Selected text", title: title.length > 100 ? title.slice(0, 99) + "…" : title,
      quote: note.text, detail: "",
    });
  }
  for (const turn of thread?.turns ?? []) {
    for (const row of fromTurn(turn, turn.status === "pending" ? preview : "")) {
      const name = key(row.title);
      const prior = chat.get(name);
      chat.set(name, prior ? { ...row, id: prior.id } : row);
    }
  }
  for (const [name, row] of chat) {
    const edit = thread?.findingEdits?.[row.id];
    if (edit) chat.set(name, { ...row, ...edit });
  }
  const saved: Finding[] = [];
  // Pick the linked report by immutable ID, independently of the display order.
  const linkedIds = new Map<string, string>();
  const eligible = reports.filter(({ artifact }) =>
    artifact && (artifact.severity || artifact.findingType?.trim() || artifact.validation));
  for (const report of eligible) {
    if (!thread || report.threadId !== thread.id) continue;
    const name = key(report.title);
    const prior = linkedIds.get(name);
    if (!prior || report.id < prior) linkedIds.set(name, report.id);
  }
  for (const report of eligible) {
    const fields = report.artifact!;
    const name = key(report.title);
    const linked = linkedIds.get(name) === report.id ? chat.get(name) : undefined;
    if (linked) chat.delete(name);
    saved.push({ id: linked?.id ?? "report:" + report.id, report, source: "Saved report",
      title: report.title.trim() || report.program || "Untitled report", validation: fields.validation ?? "Pending",
      level: fields.severity ?? (fields.validation ? "Unrated" : linked?.level ?? "Unrated"), detail: report.summary || linked?.detail || "" });
  }
  const rows = [...chat.values()].reverse().concat(saved);
  return includeRejected ? rows : rows.filter(row => row.validation !== "Rejected");
}

function completeLines(preview: string) { return preview.slice(0, preview.lastIndexOf("\n") + 1); }

export function markText(thread: Thread, turnId: string, text: string, reports: Report[]) {
  const last = thread.turns.at(-1);
  const preview = last?.status === "pending" ? completeLines(replySnapshot(last.id)) : "";
  const existing = findingRows(thread, preview, reports, true).find(row =>
    (!row.report || row.report.threadId === thread.id) && key(row.quote ?? row.title) === key(text));
  if (existing) return { id: existing.id, title: existing.title };
  const note = { id: "chat:" + turnId + ":note:" + crypto.randomUUID(), turnId, text: text.trim() };
  const title = note.text.replace(/\s+/g, " ");
  return { id: note.id, title: title.length > 100 ? title.slice(0, 99) + "…" : title, note };
}

export function useFindingRows(thread: Thread | undefined, reports: Report[]) {
  const last = thread?.turns.at(-1);
  const preview = useReplyPreview(last?.status === "pending" ? last.id : "");
  // Commit complete lines to the menu so a split token cannot create a partial title.
  const complete = completeLines(preview);
  return useMemo(() => findingRows(thread, complete, reports, true), [thread, complete, reports]);
}
