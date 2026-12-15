import { transcriptToolPresentation, type TranscriptToolPresentation } from "../../../../../../source/shared/transcript-tool-activity";
import type { ConversationTranscriptEntry, TranscriptToolCall } from "./model";
import { toolActivityPresentation, transcriptTerminalOutcome, type TranscriptTerminalOutcomes } from "./transcript-activity";

export interface TranscriptToolGroupItem {
  readonly entry: TranscriptToolCall;
  readonly index: number;
  readonly presentation: TranscriptToolPresentation;
  readonly pending: boolean;
}
export interface TranscriptToolGroup {
  readonly id: string;
  readonly representativeId: string;
  readonly items: readonly TranscriptToolGroupItem[];
  readonly summary: string;
  readonly activeItem?: TranscriptToolGroupItem;
}

function groupItem(entry: ConversationTranscriptEntry, index: number, outcomes: TranscriptTerminalOutcomes): TranscriptToolGroupItem | undefined {
  if (entry.kind !== "tool-call" || entry.subagent != null) return;
  const activity = toolActivityPresentation(entry, transcriptTerminalOutcome(entry, outcomes));
  const pending = activity.state === "pending" || activity.state === "running";
  // A completed invocation can still own an unresolved external operation.
  // Its approval/wait/error remains a standalone, directly actionable row.
  if (activity.state !== "completed" && !(pending && (entry.status === "pending" || entry.status === "running"))) return;
  const presentation = transcriptToolPresentation({ name: entry.name, status: activity.state, display: entry.activity, toolResult: entry.toolResult });
  if (["agent", "task", "desktop"].includes(presentation.kind)) return;
  return { entry, index, presentation, pending };
}

function scope(item: TranscriptToolGroupItem): string {
  const { entry } = item;
  return JSON.stringify([entry.nativeAgentId ?? null, entry.nativeSubmissionId ?? null,
    entry.activity?.agentId ?? null, entry.activity?.parentToolCallId ?? null]);
}

/** Native completed summaries describe categories, with counts only selecting grammar. */
export function transcriptToolGroupSummary(items: readonly TranscriptToolGroupItem[]): string {
  const changedPaths = new Set<string>();
  const namedSources = new Set<string>();
  let unspecifiedChanges = false, exploration = false, commands = 0, calls = 0, browser = false;
  for (const { presentation } of items) {
    switch (presentation.kind) {
      case "edit": case "write": {
        const paths = presentation.targets?.length ? presentation.targets : presentation.target ? [presentation.target] : [];
        if (paths.length === 0) unspecifiedChanges = true;
        for (const path of paths) changedPaths.add(path);
        break;
      }
      case "read": case "search": case "list": exploration = true; break;
      case "command": commands++; break;
      case "browser": browser = true; namedSources.add("the browser"); break;
      case "integration":
        if (presentation.target) namedSources.add(presentation.target); else calls++;
        break;
      default: calls++; break;
    }
  }
  const parts: string[] = [];
  // Integration targets are public catalog provider labels supplied by the
  // runtime activity contract; unnamed calls never acquire an invented source.
  if (namedSources.size) {
    const sources = new Intl.ListFormat("en", { style: "long", type: "conjunction" }).format([...namedSources]);
    parts.push(`Used ${sources}${browser ? "" : namedSources.size === 1 ? " integration" : " integrations"}`);
  }
  if (calls) parts.push(calls === 1 ? "Called a tool" : "Called tools");
  if (changedPaths.size || unspecifiedChanges) parts.push(changedPaths.size === 1 && !unspecifiedChanges ? "Edited a file" : "Edited files");
  if (exploration) parts.push("Read files");
  if (commands) parts.push(commands === 1 ? "Ran a command" : "Ran commands");
  const phrases = parts.map((part, index) => index === 0 ? part : part[0]!.toLowerCase() + part.slice(1));
  return new Intl.ListFormat("en", { style: "long", type: "unit" }).format(phrases);
}

/** Only contiguous compatible tools group; semantic transcript entries stay intact. */
export function transcriptToolGroups(entries: readonly ConversationTranscriptEntry[], outcomes: TranscriptTerminalOutcomes): readonly TranscriptToolGroup[] {
  const groups: TranscriptToolGroup[] = [];
  let pending: TranscriptToolGroupItem[] = [];
  const flush = () => {
    const single = pending[0];
    const patch = single && ["edit", "write"].includes(single.presentation.kind);
    const paths = single?.presentation.targets?.length ? single.presentation.targets
      : single?.presentation.target ? [single.presentation.target] : [];
    // Installed work-chat pD defaults preserveSingleItemGroups to false. Je
    // keeps unfinished singleton work and patches other than one changed file;
    // ordinary completed single calls return to their standalone leaf.
    if (pending.length > 1 || single?.pending || patch && new Set(paths).size !== 1) {
      const first = pending[0]!;
      groups.push({ id: `tool-group:${first.entry.id}`, representativeId: first.entry.id, items: pending,
        summary: transcriptToolGroupSummary(pending), activeItem: pending.findLast(item => item.pending) });
    }
    pending = [];
  };
  entries.forEach((entry, index) => {
    const item = groupItem(entry, index, outcomes);
    if (!item) { flush(); return; }
    if (pending.length && scope(pending[0]!) !== scope(item)) flush();
    pending.push(item);
  });
  flush();
  return groups;
}

/** Native exploration holds ordinary unfinished reads/searches/listings out of the body. */
export function isVisibleTranscriptToolGroupItem(item: TranscriptToolGroupItem): boolean {
  return !item.pending || !["read", "search", "list"].includes(item.presentation.kind)
    || !/^(?:Reading|Searching|Listing files)$/.test(item.presentation.label);
}
