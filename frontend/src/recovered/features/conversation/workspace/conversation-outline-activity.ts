import { chatConnectionFailureCopy } from "../../../../../../source/shared/chat-connection";
import type { ConversationOutlineItem } from "./conversation-outline-provider";
import type { ConversationTranscriptEntry } from "./model";
import { conversationActivity, transcriptTerminalOutcome, transcriptTerminalOutcomes, type ConversationActivity, type TranscriptTerminalOutcome } from "./transcript-activity";

/** Reuse transcript precedence while retaining the outline's exact native fields. */
function activityEntry(item: ConversationOutlineItem): ConversationTranscriptEntry {
  const identity = { nativeAgentId: item.nativeAgentId, nativeSubmissionId: item.nativeSubmissionId };
  const base = { id: item.id, timestampMs: 0, ...identity };
  switch (item.kind) {
    case "user": return { ...base, kind: "message", role: "user", author: "You", text: item.text };
    case "assistant-text": return item.connectionFailure != null
      ? { ...base, kind: "notice", text: chatConnectionFailureCopy(item.connectionFailure).detail, connectionFailure: item.connectionFailure }
      : item.outcome === "failed" || item.outcome === "aborted"
        ? { ...base, kind: "notice", text: item.text, outcome: item.outcome }
        : { ...base, kind: "message", role: "assistant", author: "Agent", text: item.text, isStreaming: item.isStreaming };
    case "thinking": return { ...base, kind: "thinking", text: item.text, durationMs: item.durationMs, isStreaming: item.isStreaming };
    case "tool-call": return { ...base, kind: "tool-call", name: item.name, status: item.status, summary: item.summary, activity: item.activity };
    case "send-message": return { ...base, kind: "message", role: "assistant", author: "Agent", text: item.message.type === "text" ? item.message.content : item.message.url };
  }
}

export interface ConversationOutlineActivity {
  readonly activity: ConversationActivity;
  readonly terminalOutcomeByItem: ReadonlyMap<ConversationOutlineItem, TranscriptTerminalOutcome>;
  readonly currentTerminalOutcome: TranscriptTerminalOutcome | null;
}

export function conversationOutlineActivity(items: readonly ConversationOutlineItem[], running: boolean, transportDown: boolean): ConversationOutlineActivity {
  const entries = items.map(activityEntry);
  const outcomes = transcriptTerminalOutcomes(entries);
  const terminalOutcomeByItem = new Map<ConversationOutlineItem, TranscriptTerminalOutcome>();
  for (const [index, entry] of entries.entries()) {
    const outcome = transcriptTerminalOutcome(entry, outcomes);
    if (outcome != null) terminalOutcomeByItem.set(items[index]!, outcome);
  }
  const promptIndex = entries.findLastIndex(entry => entry.kind === "message" && entry.role === "user");
  const prompt = entries[promptIndex];
  // Match the same authoritative prompt boundary used by the transcript. Do
  // not let a delayed receipt from another native submission stop this reader.
  const anchor = prompt != null && "nativeAgentId" in prompt && typeof prompt.nativeAgentId === "string" && prompt.nativeAgentId.length > 0
    && "nativeSubmissionId" in prompt && typeof prompt.nativeSubmissionId === "string" && prompt.nativeSubmissionId.length > 0
    ? prompt : entries.slice(promptIndex + 1).findLast(entry => entry.kind === "thinking" || entry.kind === "tool-call" || entry.kind === "message" && entry.role === "assistant" && entry.text.trim().length > 0);
  return {
    activity: conversationActivity(entries, running, transportDown, outcomes),
    terminalOutcomeByItem,
    currentTerminalOutcome: anchor == null ? null : transcriptTerminalOutcome(anchor, outcomes),
  };
}
