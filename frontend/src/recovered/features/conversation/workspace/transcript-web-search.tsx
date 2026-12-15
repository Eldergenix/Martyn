import type { ReactNode } from "react";
import { normalizeInferenceResponseMetadata, type InferenceResponseMetadata } from "../../../../../../source/shared/inference-response-metadata";
import { CodexIcon } from "../../../../production/codex-workspace/CodexIcon";
import { AgentActivityLabel } from "./agent-activity-label";

export type ResponseActivityKind = "web" | "documents" | "tools" | "connector";
export type ResponseActivityState = "active" | "completed" | "failed";
export interface ResponseActivityRow { readonly id: string; readonly kind: ResponseActivityKind; readonly state: ResponseActivityState; readonly detail?: string }

const KINDS: Record<string, ResponseActivityKind> = { web_search_call: "web", file_search_call: "documents", tool_search_call: "tools", mcp_call: "connector" };
const FAILED = new Set(["failed", "error", "cancelled", "canceled", "incomplete"]);
// Codex `codex.webSearch.summary.*` phrases; documents, tools and connectors follow the same shape.
const LABELS: Record<ResponseActivityKind, { readonly active: string; readonly completed: string; readonly failed: string }> = {
  web: { active: "Searching the web", completed: "Searched the web", failed: "Web search failed" },
  documents: { active: "Searching documents", completed: "Searched documents", failed: "Document search failed" },
  tools: { active: "Finding tools", completed: "Found tools", failed: "Tool search failed" },
  connector: { active: "Using a connected tool", completed: "Used a connected tool", failed: "Connected tool failed" },
};

/** Public response activities projected to Codex activity rows, in output order. */
export function responseActivityRows(metadata?: InferenceResponseMetadata): readonly ResponseActivityRow[] {
  return (normalizeInferenceResponseMetadata(metadata)?.activities ?? []).flatMap(activity => {
    const kind = KINDS[activity.type];
    if (kind == null) return [];
    const state: ResponseActivityState = FAILED.has(activity.status) ? "failed" : activity.status === "completed" ? "completed" : "active";
    const detail = activity.label?.trim();
    return [{ id: activity.id, kind, state, ...(detail ? { detail } : {}) }];
  });
}

function activityIcon(kind: ResponseActivityKind) {
  return kind === "web" ? "globe" : kind === "documents" ? "search" : kind === "tools" ? "list-circle" : "plugins";
}

/** Codex `UD`: a 16px glyph, "Searched the web" and " for {query}", shimmering while active. */
export function TranscriptWebSearchRow({ row }: { readonly row: ResponseActivityRow }): ReactNode {
  const label = LABELS[row.kind][row.state];
  return <div className="sand-activity-row" data-kind={row.kind} data-state={row.state} role="listitem">
    <span aria-hidden="true" className="sand-activity-row__icon"><CodexIcon name={activityIcon(row.kind)} size={16} /></span>
    <AgentActivityLabel active={row.state === "active"} className="sand-activity-row__summary">
      <span className="sand-activity-row__label">{label}</span>
      {row.detail && row.state !== "failed" ? <> <span className="sand-activity-row__detail">for {row.detail}</span></> : null}
    </AgentActivityLabel>
  </div>;
}
