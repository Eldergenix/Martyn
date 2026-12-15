import type { ConversationOutlineSubagent } from "./conversation-outline-view";
import { messageMarkdownPlainText } from "./message-markdown-model";

function validTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 8.64e15;
}

/** Read only declared roster fields; retain opaque child IDs and real lifecycle states. */
export function projectConversationOutlineSubagents(value: unknown): ConversationOutlineSubagent[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((candidate) => {
    if (typeof candidate !== "object" || candidate == null || Array.isArray(candidate)) return [];
    const row = candidate as Record<string, unknown>;
    if (typeof row.subagentId !== "string" || row.subagentId.length === 0 || typeof row.subagentType !== "string" || row.subagentType.length === 0 || typeof row.title !== "string") return [];
    if (row.status !== "running" && row.status !== "done" && row.status !== "error" && row.status !== "aborted") return [];
    const startedAtMs = validTimestamp(row.startedAtMs) ? row.startedAtMs : undefined;
    const completedAtMs = row.status !== "running" && validTimestamp(row.completedAtMs)
      && (startedAtMs == null || row.completedAtMs >= startedAtMs) ? row.completedAtMs : undefined;
    const statusSummary = typeof row.statusSummary === "string" ? row.statusSummary.slice(0, 512).trim() : "";
    return [{ subagentId: row.subagentId, subagentType: row.subagentType, title: row.title, status: row.status,
      ...(startedAtMs == null ? {} : { startedAtMs }), ...(completedAtMs == null ? {} : { completedAtMs }),
      ...(statusSummary.length === 0 ? {} : { statusSummary }) }];
  });
}

// Installed 26.930.61225 PLt/WV: normalized single line, 60 characters including ellipsis.
export function subagentStatusPreview(subagent: ConversationOutlineSubagent): string | null {
  const text = subagent.statusSummary == null ? "" : messageMarkdownPlainText(subagent.statusSummary).replace(/\s+/g, " ").trim();
  if (text.length > 0) return text.length <= 60 ? text : `${text.slice(0, 59).trimEnd()}…`;
  return subagent.status === "running" ? "Working" : subagent.status === "error" ? "Failed" : subagent.status === "aborted" ? "Stopped" : null;
}

/** Installed KQ/woo compact calendar-relative completion time. */
export function subagentCompletionTime(completedAtMs: number | undefined, nowMs: number): string | null {
  if (!validTimestamp(completedAtMs) || !validTimestamp(nowMs)) return null;
  const minutes = Math.max(1, Math.floor((nowMs - completedAtMs) / 60000));
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const now = new Date(nowMs), completed = new Date(completedAtMs);
  const days = Math.max(1, Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    - new Date(completed.getFullYear(), completed.getMonth(), completed.getDate()).getTime()) / 86400000));
  if (days < 7) return `${days}d ago`;
  if (days < 30) return `${Math.floor(days / 7)}w ago`;
  if (days < 365) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}
