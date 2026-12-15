import { createHash } from "node:crypto";
import type { PlatformEvent } from "@praxa/sdk";
import type { CoordinatorTranscriptEntry } from "../shared/rpc/coordinator.js";
import { parseTranscriptToolDisplay } from "../shared/transcript-tool-activity.js";
export { isPraxaChildObservationId } from "../shared/transcript-subagent-activity.js";

type Status = "running" | "done" | "error" | "aborted";
type Child = { id: string; parentToolCallId: string; taskId?: string; agentId?: string;
  title: string; subagentType: string; status: Status; startedAtMs: number; completedAtMs?: number;
  entries: Map<string, CoordinatorTranscriptEntry>; text: Map<string, string> };
const statuses = new Set<unknown>(["running", "done", "error", "aborted"]);
function identity(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 500
    && !/[\x00-\x1f\x7f]/u.test(value) ? value : undefined;
}
function label(value: unknown): string | undefined {
  return parseTranscriptToolDisplay({ kind: "agent", detail: value })?.detail;
}

/** A scoped observation address is never used as an execution actor or conversation ID. */
export function createPraxaPlatformSubagents(conversationId: string, submissionId: string) {
  const children = new Map<string, Child>();
  function child(parentToolCallId: string): Child {
    const value = children.get(parentToolCallId);
    if (!value) throw new Error("The child activity has no recorded parent invocation.");
    return value;
  }
  function bind(event: PlatformEvent, parentToolCallId: string, raw: Record<string, unknown>): Child {
    let value = children.get(parentToolCallId);
    const declaredIdentity: { taskId?: string; agentId?: string } = {};
    for (const field of ["taskId", "agentId"] as const) {
      const declared = identity(raw[field]);
      if (raw[field] !== undefined && declared === undefined) throw new Error("The child identity is invalid.");
      if (declared && value?.[field] && declared !== value[field]) throw new Error("The child identity changed.");
      if (declared) declaredIdentity[field] = declared;
    }
    if (!value) {
      if (children.size >= 100) throw new Error("The saved child activity limit was exceeded.");
      value = { id: `praxa-child:${createHash("sha256").update(JSON.stringify([conversationId, submissionId, parentToolCallId])).digest("hex")}`,
        parentToolCallId, title: "Subagent", subagentType: "agent", status: "running",
        startedAtMs: Date.parse(event.createdAt), entries: new Map(), text: new Map() };
      children.set(parentToolCallId, value);
    }
    Object.assign(value, declaredIdentity);
    const title = label(raw.title), type = label(raw.subagentType);
    if (title) value.title = title;
    if (type) value.subagentType = type;
    return value;
  }
  function tool(value: Child, event: PlatformEvent): void {
    const toolCallId = identity(event.data.toolCallId);
    if (!toolCallId) throw new Error("The child tool identity is invalid.");
    const key = `${submissionId}:child:${value.parentToolCallId}:tool:${toolCallId}`;
    const previous = value.entries.get(key);
    const activity = parseTranscriptToolDisplay(event.data.activity) ?? parseTranscriptToolDisplay(previous?.activity);
    const name = identity(event.data.toolName) ?? previous?.name ?? "Tool invocation";
    const lifecycle = event.data.subagent as { parentToolCallId?: unknown; status?: unknown } | undefined;
    const childStatus = lifecycle?.parentToolCallId === toolCallId ? lifecycle.status : undefined;
    const delegated = children.get(toolCallId);
    const status = childStatus === "running" ? "pending" : childStatus === "error" ? "failed"
      : event.type === "tool.started" ? "pending" : event.data.nativeFailed === true ? "failed" : "done";
    value.entries.set(key, { id: key, kind: "tool-call", name, timestampMs: Date.parse(event.createdAt),
      ...(value.agentId ? { nativeSubmissionId: submissionId, nativeAgentId: value.agentId } : {}),
      ...(delegated ? { subagent: { observationId: delegated.id, title: delegated.title, status: delegated.status } } : {}),
      status, ...(activity ? { activity } : {}), summary: childStatus === "running" ? "Subagent is working."
        : childStatus === "aborted" ? "Subagent stopped." : status === "pending" ? "Waiting for tool result."
        : status === "failed" ? "Tool failed." : "Tool completed." });
  }
  return {
    /** Returns true only when this event belongs in a child transcript. */
    apply(event: PlatformEvent, hasParent: (toolCallId: string) => boolean): boolean {
      if (event.type !== "message.delta" && event.type !== "tool.started" && event.type !== "tool.completed") return false;
      const supplied = event.data.subagent;
      const activity = parseTranscriptToolDisplay(event.data.activity);
      const raw = supplied && typeof supplied === "object" && !Array.isArray(supplied)
        ? supplied as Record<string, unknown> : undefined;
      if (supplied !== undefined && !raw) throw new Error("The child observation is invalid.");
      if (raw?.status !== undefined && !statuses.has(raw.status)) throw new Error("The child lifecycle is invalid.");
      const parentToolCallId = identity(raw?.parentToolCallId ?? activity?.parentToolCallId);
      if (!parentToolCallId) {
        if (supplied !== undefined) throw new Error("The child parent identity is invalid.");
        return false;
      }
      const isTool = event.type === "tool.started" || event.type === "tool.completed";
      const ownLifecycle = isTool && event.data.toolCallId === parentToolCallId
        && (event.data.toolName === "praxa_agent" || event.data.toolName === "praxa_delegate" || activity?.kind === "agent");
      if (!ownLifecycle && activity?.parentToolCallId && activity.parentToolCallId !== parentToolCallId) {
        throw new Error("The child tool parent identity changed.");
      }
      if (!ownLifecycle && !children.has(parentToolCallId) && !hasParent(parentToolCallId)) {
        throw new Error("The child activity belongs to an unknown parent invocation.");
      }
      const value = bind(event, parentToolCallId, raw ?? {});
      if (ownLifecycle) {
        if (statuses.has(raw?.status)) {
          value.status = raw!.status as Status;
          if (value.status === "running") delete value.completedAtMs;
          else value.completedAtMs = Date.parse(event.createdAt);
          for (const entry of value.entries.values()) if (entry.kind === "send-message") entry.streaming = value.status === "running";
        }
        // Nested delegation is shown in its enclosing child, never flattened into the main chat.
        if (activity?.parentToolCallId && activity.parentToolCallId !== parentToolCallId) {
          tool(child(activity.parentToolCallId), event); return true;
        }
        return false;
      }
      if (isTool) tool(value, event);
      else if (event.type === "message.delta") {
        const messageId = identity(event.data.messageId);
        if (!messageId) throw new Error("The child message identity is invalid.");
        const prior = value.text.get(messageId) ?? "";
        const text = event.data.reset === true && typeof event.data.content === "string" ? event.data.content
          : prior + (typeof event.data.delta === "string" ? event.data.delta : "");
        value.text.set(messageId, text);
        const key = `${submissionId}:child:${parentToolCallId}:message:${messageId}`;
        value.entries.set(key, { id: key, kind: "send-message", message: { type: "text", content: text },
          timestampMs: Date.parse(event.createdAt), streaming: value.status === "running",
          ...(value.agentId ? { nativeSubmissionId: submissionId, nativeAgentId: value.agentId } : {}) });
      }
      return true;
    },
    roster() { return [...children.values()].map(value => ({ subagentId: value.id, title: value.title,
      subagentType: value.subagentType, status: value.status, startedAtMs: value.startedAtMs,
      ...(value.completedAtMs === undefined ? {} : { completedAtMs: value.completedAtMs }) })); },
    presentation(parentToolCallId: string) {
      const value = children.get(parentToolCallId);
      return value ? { observationId: value.id, title: value.title, status: value.status } : undefined;
    },
    read(id: string): CoordinatorTranscriptEntry[] | undefined {
      const value = [...children.values()].find(candidate => candidate.id === id);
      return value ? [...value.entries.values()] : undefined;
    },
  };
}
