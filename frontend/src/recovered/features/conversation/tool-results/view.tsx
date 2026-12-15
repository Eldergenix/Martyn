import { useId, useState } from "react";
import { CodexIcon } from "../../../../production/codex-workspace/CodexIcon";
import { useMessageCopyAction } from "../cards/transcript-card/message-copy-action";
import { TerminalAnsiText } from "../../terminal/output/ansi-text-view";
import type { ToolResultCardSnapshot } from "./model";
import { toolCommandDisplay, toolShellLabel } from "./presentation";
import { parseTranscriptToolDisplay } from "../../../../../../source/shared/transcript-tool-activity";
import "./view.css";

export interface ToolResultCardProps {
  expanded?: boolean;
  snapshot: ToolResultCardSnapshot;
}

function ToolResultCopy({ snapshot, part, source, label }: { snapshot: ToolResultCardSnapshot; part: "command" | "output" | "diff"; source: string; label: string }) {
  const available = typeof navigator !== "undefined" && typeof navigator.clipboard?.writeText === "function";
  const action = useMessageCopyAction({
    ownerKey: `${snapshot.kind}:${snapshot.toolCallId ?? ""}:${part}`,
    sourceIdentity: JSON.stringify([snapshot.path, snapshot.command, snapshot.workingDirectory, source]),
    enabled: available,
    onCopy: available ? () => navigator.clipboard.writeText(source) : undefined
  });
  const copied = action.status === "copied";
  const description = copied ? "Copied" : action.status === "failed" ? `Could not copy. ${label} again.` : label;
  return <>
    <button type="button" className="sand-tool-result__copy" aria-label={description} title={description}
      aria-busy={action.pending || undefined} aria-disabled={!available || action.pending || undefined}
      data-copy-status={action.status} data-tool-copy={part} onClick={action.canCopy ? action.copy : undefined}>
      <CodexIcon name={copied ? "message-copied" : "message-copy"} size={14} />
    </button>
    <span className="sand-tool-result__announcement" role="status">{copied ? `${label.slice(5)} copied` : action.status === "failed" ? "Could not copy. Try again." : ""}</span>
  </>;
}

function ToolResultFooter({ snapshot }: { snapshot: ToolResultCardSnapshot }) {
  const running = snapshot.isStreaming || snapshot.status === "running";
  const knownExit = Number.isSafeInteger(snapshot.exitCode) ? snapshot.exitCode : null;
  const successful = !running && snapshot.status === "success" && knownExit === 0;
  const label = running ? "" : snapshot.status === "cancelled" ? "Stopped"
    : snapshot.status === "background" ? "Running in background"
      : snapshot.status === "denied" ? "Permission denied"
        : snapshot.status === "rejected" ? "Declined"
          : successful ? "Success" : `Exit code ${knownExit ?? "unknown"}`;
  return <div className="sand-tool-result__footer" data-tool-result-state={snapshot.status}>
    {successful ? <CodexIcon name="terminal-success" size={12} /> : null}{label}
  </div>;
}

/** A read-only result body; its containing activity owns disclosure and actions. */
export function ToolResultCard({ expanded = false, snapshot }: ToolResultCardProps) {
  const commandId = useId();
  const publicCommand = snapshot.command ? parseTranscriptToolDisplay({ kind: "command", command: snapshot.command })?.command : undefined;
  const command = toolCommandDisplay(publicCommand ?? "");
  const [expandedCommand, setExpandedCommand] = useState<string | null>(null);
  const commandExpanded = expandedCommand === command;
  const shell = snapshot.kind === "shell";
  const hasOutput = /\S/.test(snapshot.output);
  const running = snapshot.isStreaming || snapshot.status === "running";
  const summary = snapshot.summary !== snapshot.output && snapshot.summary !== snapshot.diff ? snapshot.summary : "";
  const body = <section className="sand-tool-result" aria-label={shell ? "Shell result" : "File result"}
    data-tool-call-id={snapshot.toolCallId ?? undefined} data-tool-result-kind={snapshot.kind} data-tool-result-status={snapshot.status}>
    <div className="sand-tool-result__heading" title={snapshot.workingDirectory ?? undefined}>{shell ? toolShellLabel(snapshot.command ?? "") : snapshot.path ?? snapshot.kind}</div>
    {summary.length === 0 ? null : <pre className="sand-tool-result__summary" data-tool-result-description>{summary}</pre>}
    {shell && command.length > 0 ? <div className="sand-tool-result__command">
      <div className="sand-tool-result__command-inner">
        <div className="sand-tool-result__command-line" role="button" tabIndex={0} aria-label={`$ ${command}`}
          aria-expanded={commandExpanded} aria-controls={commandId} data-expanded={commandExpanded || undefined}
          onClick={() => setExpandedCommand(command)} onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setExpandedCommand(command); }
          }}>
          <span className="sand-tool-result__prompt" aria-hidden="true">$</span><TerminalAnsiText id={commandId}>{command}</TerminalAnsiText>
        </div>
        <ToolResultCopy snapshot={snapshot} part="command" source={command} label="Copy command" />
      </div>
    </div> : null}
    {shell || snapshot.output.length > 0 ? <div className="sand-tool-result__output">
      <div className="sand-tool-result__viewport" aria-label="Tool output" role="log" aria-live={snapshot.isStreaming ? "polite" : "off"} aria-relevant="additions text" tabIndex={0}>
        <pre className="sand-tool-result__output-text" data-tool-result-output><TerminalAnsiText>{hasOutput ? snapshot.output : running ? "" : "No output"}</TerminalAnsiText></pre>
      </div>
      <ToolResultCopy snapshot={snapshot} part="output" source={snapshot.output} label="Copy output" />
    </div> : null}
    {snapshot.diff.length === 0 ? null : <div className="sand-tool-result__diff">
      <pre className="sand-tool-result__diff-text" data-tool-result-diff aria-label={snapshot.path ?? "File changes"} tabIndex={0}><code>{snapshot.diff}</code></pre>
      <ToolResultCopy snapshot={snapshot} part="diff" source={snapshot.diff} label="Copy changes" />
    </div>}
    {shell ? <ToolResultFooter snapshot={snapshot} /> : null}
  </section>;
  // Mounted transcript/side readers already disclose the result. Preserve the
  // standalone API without inserting another disclosure into those readers.
  return expanded ? body : <details className="sand-tool-result-disclosure">
    <summary>{snapshot.path ?? (command || snapshot.kind)}</summary>{body}
  </details>;
}
