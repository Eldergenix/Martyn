import { CodexIcon } from "../../../../production/codex-workspace/CodexIcon";
import { CursorIcon } from "../../../../production/codex-workspace/CursorIcon";
import { AgentActivityLabel } from "./agent-activity-label";
import type { TranscriptToolDisplay } from "../../../../../../source/shared/transcript-tool-activity";
import type { TranscriptToolCall } from "./model";
import { SubagentIdentityGlyph } from "./subagent-identity-glyph";
import "./transcript-tool-content.css";

type ToolPresentation = {
  kind: TranscriptToolDisplay["kind"];
  label: string;
  target?: string;
  command?: string;
  detail?: string;
  addedLines?: number;
  removedLines?: number;
};

/** Installed LD: a reported child identity and lifecycle, linked only by the host. */
export function TranscriptSubagentActivity({ entry, onOpen }: {
  entry: TranscriptToolCall & { subagent: NonNullable<TranscriptToolCall["subagent"]> };
  onOpen?: (observationId: string) => void;
}) {
  const child = entry.subagent;
  const status = child.status === "done" ? "finished" : child.status === "error" ? "finished with errors"
    : child.status === "aborted" ? "was interrupted" : "started working";
  return <section className="sand-outline-item sand-subagent-activity" data-kind="tool-call" data-tool-kind="agent"
    data-status={entry.status} data-subagent-status={child.status} aria-label="Subagent activity" role="listitem">
    <span aria-hidden="true" className="sand-subagent-activity__icon"><SubagentIdentityGlyph agentId={child.observationId} /></span>
    <span className="sand-subagent-activity__sentence">{onOpen
      ? <button className="sand-subagent-activity__name" type="button" onClick={() => onOpen(child.observationId)}>{child.title}</button>
      : <span>{child.title}</span>} {status}</span>
  </section>;
}

/** Action glyphs remain stable when work finishes; errors retain their own state. */
export function TranscriptToolActivityIcon({ kind, failed = false }: { kind: ToolPresentation["kind"]; failed?: boolean }) {
  if (failed) return <CursorIcon name="x" size={16} />;
  if (kind === "command") return <CodexIcon name="terminal" size={16} />;
  if (kind === "search") return <CodexIcon name="search" size={16} />;
  if (kind === "agent") return <CodexIcon name="agents" size={16} />;
  if (kind === "task") return <CodexIcon name="list-circle" size={16} />;
  if (kind === "browser" || kind === "integration") return <CodexIcon name="globe" size={16} />;
  if (kind === "desktop") return <CursorIcon name="computer" size={16} />;
  return <CursorIcon name={kind === "list" ? "folder" : kind === "generic" ? "wrench" : "file"} size={16} />;
}

function targetLabel(target: string, kind: ToolPresentation["kind"]): string {
  if (kind === "read" || kind === "edit" || kind === "write") return target.split(/[/\\]/).filter(Boolean).at(-1) ?? target;
  return target;
}

/** The target is a reported label, not an implicit file/browser navigation action. */
export function TranscriptToolActivitySummary({ presentation, active }: { presentation: ToolPresentation; active: boolean }) {
  const target = presentation.kind === "command" ? presentation.command : presentation.target;
  const label = presentation.kind === "command" && target && presentation.label === "Running command" ? "Running" : presentation.label;
  return <>
    <AgentActivityLabel active={active} className="sand-outline-item__label">
      {label}{target ? <> <span className="sand-tool-activity__target" data-kind={presentation.kind} title={target}>{targetLabel(target, presentation.kind)}</span></> : null}
    </AgentActivityLabel>
    {presentation.addedLines != null || presentation.removedLines != null ? <span className="sand-tool-activity__changes" aria-label={[presentation.addedLines == null ? undefined : `${presentation.addedLines} lines added`, presentation.removedLines == null ? undefined : `${presentation.removedLines} lines removed`].filter(Boolean).join(", ")}>
      {presentation.addedLines == null ? null : <span data-change="added">+{presentation.addedLines}</span>}
      {presentation.removedLines == null ? null : <span data-change="removed">−{presentation.removedLines}</span>}
    </span> : null}
  </>;
}
