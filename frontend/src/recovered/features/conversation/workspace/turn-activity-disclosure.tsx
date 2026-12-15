import type { ReactNode } from "react";
import { CodexIcon } from "../../../../production/codex-workspace/CodexIcon";
import type { ConversationTranscriptEntry, TranscriptToolCall } from "./model";
import { activityDuration, toolActivityPresentation, transcriptTerminalOutcome, type TranscriptTerminalOutcomes } from "./transcript-activity";

export interface TurnActivity {
  readonly turnId: string;
  readonly activityIds: readonly string[];
  readonly collapsible: boolean;
  readonly workedForMs: number | null;
  readonly dividerAfterId: string;
}

const ACTIVITY_KINDS = new Set<ConversationTranscriptEntry["kind"]>(["thinking", "tool-call"]);
/** Presentation states that still wait on the user, a device, a provider or an unconfirmed outcome. */
const OPEN_TOOL_STATES = new Set<string>(["approval", "device", "provider", "reconciling", "unavailable", "pending", "running"]);

/** A tool keeps its turn open while it is active or needs attention; failed or stopped tools settle like completed ones (Codex). */
function toolStillOpen(entry: TranscriptToolCall, outcomes: TranscriptTerminalOutcomes): boolean {
  const presentation = toolActivityPresentation(entry, transcriptTerminalOutcome(entry, outcomes));
  return presentation.active || OPEN_TOOL_STATES.has(presentation.state);
}

/** Codex collapses a finished turn's activity behind "Worked for"; running, unanswered or failed turns stay open. */
export function projectTurnActivity(entries: readonly ConversationTranscriptEntry[], { isAgentRunning, terminalOutcomes }: { readonly isAgentRunning: boolean; readonly terminalOutcomes: TranscriptTerminalOutcomes }): ReadonlyMap<string, TurnActivity> {
  const turns = new Map<string, TurnActivity>();
  let turnStart = -1;
  const close = (end: number, isLast: boolean) => {
    if (turnStart < 0) return;
    const prompt = entries[turnStart]!;
    const slice = entries.slice(turnStart + 1, end);
    const activity = slice.filter(entry => ACTIVITY_KINDS.has(entry.kind));
    if (activity.length === 0) return;
    const answer = slice.findLast(entry => entry.kind === "message" && entry.role === "assistant");
    const failed = slice.some(entry => (entry.kind === "notice" && entry.outcome != null) || transcriptTerminalOutcome(entry, terminalOutcomes) != null);
    const streaming = slice.some(entry => (entry.kind === "message" && entry.isStreaming === true)
      || (entry.kind === "thinking" && entry.isStreaming === true)
      || (entry.kind === "tool-call" && toolStillOpen(entry, terminalOutcomes)));
    const collapsible = answer != null && !failed && !streaming && !(isLast && isAgentRunning);
    const started = prompt.kind === "message" ? prompt.timestampMs : 0;
    const finished = answer?.kind === "message" ? answer.timestampMs : null;
    const workedForMs = finished != null && started > 0 && finished >= started ? finished - started : null;
    turns.set(prompt.id, { turnId: prompt.id, activityIds: activity.map(entry => entry.id), collapsible, workedForMs, dividerAfterId: activity.at(-1)!.id });
  };
  // Every user prompt starts a turn, hidden ones included: the model keeps their turn boundary and only omits their row.
  entries.forEach((entry, index) => {
    if (entry.kind === "message" && entry.role === "user") { close(index, false); turnStart = index; }
  });
  close(entries.length, true);
  return turns;
}

/** Codex collapsed-turn-disclosure: "Worked for {time}" ghost button with a chevron, then a hairline divider. */
export function TurnActivityDisclosure({ workedForMs, expanded, controlsId, onToggle }: { readonly workedForMs: number | null; readonly expanded: boolean; readonly controlsId: string; readonly onToggle: () => void }): ReactNode {
  const duration = activityDuration(workedForMs ?? undefined);
  return <>
    <div className="sand-turn-disclosure">
      <button aria-controls={expanded ? controlsId : undefined} aria-expanded={expanded} className="sand-turn-disclosure__button" onClick={onToggle} type="button">
        <span>{duration == null ? "Activity" : `Worked for ${duration}`}</span>
        <CodexIcon className="sand-turn-disclosure__chevron" name="chevron-right" size={14} />
      </button>
    </div>
    <div aria-hidden="true" className="sand-turn-divider" />
  </>;
}
