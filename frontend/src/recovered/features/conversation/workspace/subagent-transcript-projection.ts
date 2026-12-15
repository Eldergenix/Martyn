import { chatConnectionFailureCopy } from "../../../../../../source/shared/chat-connection";
import type { ConversationOutlineItem } from "./conversation-outline-provider";
import { attachmentBasename, type ConversationTranscriptEntry } from "./model";

/** Retain the reader's reported identities without inventing dates or receipts. */
export function subagentTranscriptEntries(items: readonly ConversationOutlineItem[], agentName: string): ConversationTranscriptEntry[] {
  return items.flatMap((item): ConversationTranscriptEntry[] => {
    const base = { id: item.id, timestampMs: 0,
      ...(item.nativeAgentId == null ? {} : { nativeAgentId: item.nativeAgentId }),
      ...(item.nativeSubmissionId == null ? {} : { nativeSubmissionId: item.nativeSubmissionId }) };
    switch (item.kind) {
      // A hidden dispatch prompt still owns its exact native turn boundary.
      case "user": return [{ ...base, kind: "message", role: "user", author: "You", text: item.text,
        ...(item.hidden === true ? { hidden: true } : {}) }];
      case "assistant-text": return item.connectionFailure != null
        ? [{ ...base, kind: "notice", text: chatConnectionFailureCopy(item.connectionFailure).detail, connectionFailure: item.connectionFailure }]
        : item.outcome == null
          ? [{ ...base, kind: "message", role: "assistant", author: agentName, text: item.text, isStreaming: item.isStreaming }]
          : [{ ...base, kind: "notice", text: item.text, outcome: item.outcome }];
      case "thinking": return [{ ...base, kind: "thinking", text: item.text, durationMs: item.durationMs, isStreaming: item.isStreaming }];
      case "tool-call": return [{ ...base, kind: "tool-call", name: item.name, status: item.status, summary: item.summary, activity: item.activity, subagent: item.subagent }];
      case "send-message": return item.message.type === "text"
        ? [{ ...base, kind: "message", role: "assistant", author: agentName, text: item.message.content }]
        : [{ ...base, kind: "message", role: "assistant", author: agentName, text: "",
          attachments: [{ path: item.message.url, name: item.message.alt?.trim() || attachmentBasename(item.message.url) }] }];
    }
  });
}
