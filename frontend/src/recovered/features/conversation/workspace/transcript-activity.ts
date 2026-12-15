import type { ConversationTranscriptEntry, TranscriptThinking, TranscriptToolCall } from "./model";

export type TranscriptTerminalOutcome = "failed" | "aborted";
export type TranscriptTerminalOutcomes = ReadonlyMap<string, ReadonlyMap<string, TranscriptTerminalOutcome>>;

function nativeIdentity(entry: ConversationTranscriptEntry): { nativeSubmissionId: string; nativeAgentId: string } | null {
  if (!("nativeSubmissionId" in entry) || !("nativeAgentId" in entry)) return null;
  const { nativeSubmissionId, nativeAgentId } = entry;
  return typeof nativeSubmissionId === "string" && nativeSubmissionId.length > 0
    && typeof nativeAgentId === "string" && nativeAgentId.length > 0
    ? { nativeSubmissionId, nativeAgentId } : null;
}

/** Only structured terminal receipts can settle the exact runtime turn. */
export function transcriptTerminalOutcomes(entries: readonly ConversationTranscriptEntry[]): TranscriptTerminalOutcomes {
  const byAgent = new Map<string, Map<string, TranscriptTerminalOutcome>>();
  for (const entry of entries) {
    if (entry.kind !== "notice" || entry.outcome !== "failed" && entry.outcome !== "aborted") continue;
    const identity = nativeIdentity(entry);
    if (identity == null) continue;
    let bySubmission = byAgent.get(identity.nativeAgentId);
    if (bySubmission == null) { bySubmission = new Map(); byAgent.set(identity.nativeAgentId, bySubmission); }
    bySubmission.set(identity.nativeSubmissionId, entry.outcome);
  }
  return byAgent;
}

export function transcriptTerminalOutcome(entry: ConversationTranscriptEntry, outcomes: TranscriptTerminalOutcomes): TranscriptTerminalOutcome | null {
  const identity = nativeIdentity(entry);
  return identity == null ? null : outcomes.get(identity.nativeAgentId)?.get(identity.nativeSubmissionId) ?? null;
}

export type ToolActivityState = "pending" | "running" | "completed" | "failed" | "stopped" | "approval" | "device" | "provider" | "reconciling" | "unavailable";

export interface ToolActivityPresentation {
  state: ToolActivityState;
  label: string;
  active: boolean;
  attention: boolean;
}

/** A finished tool invocation can return an operation that still needs attention. */
export function toolActivityPresentation(entry: Pick<TranscriptToolCall, "status" | "summary" | "toolResult">, terminalOutcome?: TranscriptTerminalOutcome | null): ToolActivityPresentation {
  const summary = entry.summary?.trim() ?? "";
  if (entry.toolResult?.status === "denied") return { state: "failed", label: "Permission denied", active: false, attention: true };
  if (entry.toolResult?.status === "rejected") return { state: "failed", label: "Rejected", active: false, attention: true };
  if (entry.toolResult?.status === "cancelled") return { state: "stopped", label: "Stopped", active: false, attention: false };
  if (entry.status === "failed" || entry.status === "error" || /^Operation failed\.$/i.test(summary)
    || entry.toolResult?.status === "error") return { state: "failed", label: "Failed", active: false, attention: true };
  if (entry.status === "aborted" || /^Operation cancelled\.$/i.test(summary)) return { state: "stopped", label: "Stopped", active: false, attention: false };
  // These are the fixed, public summaries emitted by the native operation projection.
  // Arbitrary command/output text mentioning approval is not an approval signal.
  if (/^(?:Waiting for approval|Approval required)[.!]?$/i.test(summary)) return { state: "approval", label: "Needs approval", active: false, attention: true };
  if (/^Waiting for device[.!]?$/i.test(summary)) return { state: "device", label: "Waiting for device", active: false, attention: true };
  if (/^Waiting for provider[.!]?$/i.test(summary)) return { state: "provider", label: "Waiting for provider", active: true, attention: false };
  if (/^(?:Operation )?(?:needs reconciliation|outcome unknown|outcome_unknown)[.!]?$/i.test(summary)) return { state: "reconciling", label: "Outcome unconfirmed", active: false, attention: true };
  if (/^Operation status unconfirmed[.!]?$/i.test(summary)) return { state: "unavailable", label: "Status unavailable", active: false, attention: true };
  if (/^Operation pending[.!]?$/i.test(summary)) return { state: "pending", label: "Pending", active: true, attention: false };
  // A turn receipt stops its unfinished invocation. It does not settle an
  // external operation's distinct approval, wait, or uncertain outcome above.
  if ((entry.status === "pending" || entry.status === "running") && terminalOutcome != null) return terminalOutcome === "aborted"
    ? { state: "stopped", label: "Stopped", active: false, attention: false }
    : { state: "failed", label: "Failed", active: false, attention: true };
  if (entry.status === "pending") return { state: "pending", label: "Pending", active: true, attention: false };
  if (entry.status === "running") return { state: "running", label: "Running", active: true, attention: false };
  return { state: "completed", label: "Completed", active: false, attention: false };
}

/** Hide only whole fixed summaries already represented by the visible status. */
export function toolActivityPreview(entry: Pick<TranscriptToolCall, "summary">, activity: Pick<ToolActivityPresentation, "state">): string {
  const summary = entry.summary?.trim() ?? "";
  if (activity.state === "completed" && (summary === "Operation completed." || summary === "Tool completed." || summary === "Tool invocation finished.")) return "";
  if ((activity.state === "pending" || activity.state === "running") && (summary === "Working" || summary === "Waiting for tool result.")) return "";
  if (activity.state === "failed" && (summary === "Operation failed." || summary === "Tool failed.")) return "";
  if (activity.state === "stopped" && summary === "Operation cancelled.") return "";
  // Keep the complete text: a status-like first line can precede meaningful
  // output or a failure code, and distinct operation waits are not redundant.
  return summary;
}

export function thinkingPreview(text: string, active: boolean): string {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const headings = lines.filter(line => /^#{1,6}\s+/.test(line) || /^(?:\*\*[^*]+\*\*|__[^_]+__)$/.test(line));
  const line = (active ? headings.at(-1) : headings[0]) ?? lines[0] ?? "";
  return line.replace(/^#{1,6}\s+/, "").replace(/\*\*([^*]+)\*\*|__([^_]+)__|`([^`]+)`/g, "$1$2$3");
}

export function activityDuration(durationMs: number | undefined): string | null {
  if (durationMs == null || !Number.isFinite(durationMs) || durationMs < 0) return null;
  // Installed Codex dCc/jR formats elapsed whole seconds, retaining 0s and
  // trimming zero units. Never advance the clock before that time has elapsed.
  const seconds = Math.floor(durationMs / 1000);
  if (seconds < 60) return `${seconds}s`;
  const units: readonly [number, string][] = [
    [Math.floor(seconds / 86_400), "d"],
    [Math.floor(seconds / 3600) % 24, "h"],
    [Math.floor(seconds / 60) % 60, "m"],
    [seconds % 60, "s"],
  ];
  return units.filter(([amount]) => amount > 0).map(([amount, unit]) => `${amount}${unit}`).join(" ");
}

/** Codex withholds the live elapsed label until one full second has passed. */
export function activityElapsed(startedAtMs: number | undefined, nowMs: number): string | null {
  if (startedAtMs == null || !Number.isFinite(startedAtMs) || startedAtMs <= 0 || !Number.isFinite(nowMs)) return null;
  const elapsed = nowMs - startedAtMs;
  return elapsed >= 1000 ? activityDuration(elapsed) : null;
}

/** Retained observation needs explicit stream authority; reported duration settles it. */
export function hasUnfinishedThinkingStream(entry: Pick<TranscriptThinking, "isStreaming" | "durationMs">): boolean {
  return entry.isStreaming === true && entry.durationMs == null;
}

export function isEmptyStreamingResponse(entry: ConversationTranscriptEntry, terminalOutcomes?: TranscriptTerminalOutcomes): boolean {
  const terminal = terminalOutcomes != null && transcriptTerminalOutcome(entry, terminalOutcomes) != null;
  if (entry.kind === "message") return entry.role === "assistant" && (entry.isStreaming === true || terminal) && entry.text.trim().length === 0 && !entry.images?.length && !entry.attachments?.length;
  return entry.kind === "send-message" && entry.message.type === "text" && (entry.streaming === true || terminal) && entry.message.content.trim().length === 0 && !entry.message.images?.length;
}

function streamingResponse(entry: ConversationTranscriptEntry): boolean {
  return entry.kind === "message" && entry.role === "assistant" && entry.isStreaming === true
    || entry.kind === "send-message" && entry.message.type === "text" && entry.streaming === true;
}

function meaningfulOutput(entry: ConversationTranscriptEntry): boolean {
  if (entry.kind === "thinking" || entry.kind === "tool-call") return true;
  if (entry.kind === "message") return entry.role === "assistant" && (entry.text.trim().length > 0 || !!entry.images?.length || !!entry.attachments?.length);
  if (entry.kind !== "send-message") return false;
  return entry.message.type !== "text" || entry.message.content.trim().length > 0 || !!entry.message.images?.length;
}

type ConversationActivityPhase = "idle" | "working" | "thinking" | "responding" | "tool" | "approval" | "input" | "handoff" | "reconnecting" | "device" | "provider" | "reconciling" | "unavailable";
export interface ConversationActivity {
  phase: ConversationActivityPhase;
  label: string;
  thinkingId: string | null;
  targetEntryId: string | null;
  hideEmptyResponses: boolean;
}

function pendingRequest(entry: ConversationTranscriptEntry): Pick<ConversationActivity, "phase" | "label" | "targetEntryId"> | null {
  if (entry.kind === "local-tool-permission" && entry.ask.status === "pending") return { phase: "approval", label: "Waiting for your approval", targetEntryId: null };
  if (entry.kind === "computer-handoff" && entry.resolution == null) return { phase: "handoff", label: "Waiting for you to continue", targetEntryId: entry.id };
  if (entry.kind !== "send-message") return null;
  const message = entry.message;
  if (message.type === "auto-review-approval" && message.approval.status === "pending") return { phase: "approval", label: "Waiting for your approval", targetEntryId: entry.id };
  if (message.type === "local-tool-permission" && message.ask.status === "pending") return { phase: "approval", label: "Waiting for your approval", targetEntryId: entry.id };
  if (message.type === "widget" && entry.respondedValue == null && !entry.widgetDismissed && !entry.widgetSkipped && message.widget.options.length > 0) return { phase: "input", label: "Waiting for your response", targetEntryId: entry.id };
  return null;
}

/** Scope activity to the latest prompt; history must never animate a new turn. */
export function conversationActivity(entries: readonly ConversationTranscriptEntry[], running: boolean, transportDown: boolean, terminalOutcomes: TranscriptTerminalOutcomes = transcriptTerminalOutcomes(entries)): ConversationActivity {
  const promptIndex = entries.findLastIndex(entry => entry.kind === "message" && entry.role === "user");
  const turn = entries.slice(promptIndex + 1);
  const base = { thinkingId: null, targetEntryId: null, hideEmptyResponses: false };
  const request = turn.map(pendingRequest).findLast(value => value != null);
  if (request != null) return { ...base, ...request, hideEmptyResponses: true };
  const tools = turn.filter((entry): entry is TranscriptToolCall => entry.kind === "tool-call");
  const toolActivity = (entry: TranscriptToolCall) => toolActivityPresentation(entry, transcriptTerminalOutcome(entry, terminalOutcomes));
  const blockedTool = tools.findLast(entry => {
    const state = toolActivity(entry).state;
    return state === "approval" || state === "device" || state === "provider" || state === "reconciling" || state === "unavailable";
  });
  if (blockedTool != null) {
    const state = toolActivity(blockedTool);
    if (state.state === "provider" && transportDown) return { ...base, phase: "reconnecting", label: "Reconnecting…", targetEntryId: blockedTool.id, hideEmptyResponses: true };
    return { ...base, phase: state.state as "approval" | "device" | "provider" | "reconciling" | "unavailable", label: state.state === "approval" ? "Waiting for your approval" : state.label, targetEntryId: blockedTool.id, hideEmptyResponses: true };
  }
  const pendingOperation = tools.findLast(entry => entry.status === "done" && toolActivity(entry).state === "pending");
  const unsettled = (entry: ConversationTranscriptEntry) => transcriptTerminalOutcome(entry, terminalOutcomes) == null;
  const hasStream = turn.some(entry => unsettled(entry) && streamingResponse(entry));
  const lastOutput = turn.findLast(meaningfulOutput);
  const prompt = entries[promptIndex];
  // A delayed receipt from an older submission cannot settle a newer prompt.
  // Only legacy prompts without a native pair use the current output boundary.
  const terminalTurn = prompt != null && nativeIdentity(prompt) != null
    ? !unsettled(prompt) : lastOutput != null && !unsettled(lastOutput);
  const remainingActivity = hasStream || tools.some(entry => toolActivity(entry).active) || turn.some(entry => unsettled(entry) && entry.kind === "thinking" && entry.isStreaming !== false && entry.durationMs == null);
  const isRunning = running && (!terminalTurn || remainingActivity);
  if (transportDown && (isRunning || hasStream || pendingOperation != null)) return { ...base, phase: "reconnecting", label: "Reconnecting…", targetEntryId: pendingOperation?.id ?? null, hideEmptyResponses: true };
  // A validated operation can remain pending after its invoking agent stops
  // composing. Preserve that business state without reviving arbitrary tools.
  if (pendingOperation != null) return { ...base, phase: "tool", label: "Pending", targetEntryId: pendingOperation.id, hideEmptyResponses: true };
  if (!isRunning && !hasStream) return { ...base, phase: "idle", label: "", hideEmptyResponses: terminalTurn };
  // Earlier response blocks can still carry streaming flags while a later
  // reasoning/tool block arrives. Keep their own flags intact; the latest real
  // output owns the turn's activity phase. Empty token placeholders own none.
  const liveOutput = turn.findLast(entry => unsettled(entry) && meaningfulOutput(entry));
  if (liveOutput != null && streamingResponse(liveOutput)) return { ...base, phase: "responding", label: "Responding…" };
  const thinking = liveOutput?.kind === "thinking" ? liveOutput as TranscriptThinking : null;
  if (isRunning && thinking != null && thinking.isStreaming !== false && thinking.durationMs == null) return { ...base, phase: "thinking", label: "Thinking…", thinkingId: thinking.id, targetEntryId: thinking.id, hideEmptyResponses: true };
  const pendingTool = tools.findLast(entry => toolActivity(entry).active);
  if (pendingTool != null) return { ...base, phase: "tool", label: toolActivity(pendingTool).label, targetEntryId: pendingTool.id, hideEmptyResponses: true };
  if (!isRunning && lastOutput != null) return { ...base, phase: "idle", label: "", hideEmptyResponses: terminalTurn };
  return { ...base, phase: "working", label: "Working…", hideEmptyResponses: true };
}
