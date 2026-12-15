import { useCallback, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { CursorIcon } from "../../../production/codex-workspace/CursorIcon";
import { CodexIcon } from "../../../production/codex-workspace/CodexIcon";
import { useMessageCopyAction } from "../conversation/cards/transcript-card/message-copy-action";
import { PermissionModeIcon } from "./local-tool/permission-mode-icon";

export function ApprovalIdentityIcon({ kind, size = 18 }: { kind: "terminal" | "permissions"; size?: number }) {
  return kind === "terminal" ? <CodexIcon name="terminal" size={size} /> : <PermissionModeIcon name="ask" size={size} />;
}

/** Native card insets belong to one shared owner across live and saved requests. */
export function ApprovalCardBody({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={["sand-approval-card__body", className].filter(Boolean).join(" ")}>{children}</div>;
}

export function ApprovalCommandBody({ command, label }: { command: string; label?: string }) {
  return <div className="sand-approval-command-body"><ApprovalCommandPreview command={command} label={label} /></div>;
}

export function ApprovalHeading({ title, titleId, state, status, identity, subtitle }: { title: string; titleId: string; state: string; status: string; identity?: { label: string; icon: ReactNode }; subtitle?: ReactNode }) {
  const isPendingRequest = state === "pending";
  // e5c announces the actual new request through its BTc heading. Subsequent
  // states keep polite feedback without re-announcing an actionable question.
  if (identity) return <div className="sand-approval-heading sand-approval-heading--identity" role={isPendingRequest ? "alert" : undefined} aria-atomic="true">
    <div className="sand-approval-identity">{identity.icon}<span>{identity.label}</span></div>
    <div className="sand-approval-heading__text"><h3 id={titleId}>{title}</h3>{subtitle != null && <div className="sand-approval-heading__subtitle">{subtitle}</div>}</div>
    <span className="sand-approval-visually-hidden" aria-hidden={isPendingRequest || undefined} role={isPendingRequest ? undefined : "status"} aria-live={isPendingRequest ? undefined : "polite"} aria-atomic={isPendingRequest ? undefined : "true"}>{status}</span>
  </div>;
  const allowed = ["always", "approved", "allow-once", "completed"].includes(state);
  const denied = ["denied", "never", "cancelled", "failed"].includes(state);
  return <div className="sand-approval-heading">
    <span aria-hidden="true" className="sand-approval-icon" data-state={state}><CursorIcon name={allowed ? "check" : denied ? "x" : state === "expired" ? "clock" : "shield"} size={15} /></span>
    <h3 id={titleId}>{title}</h3>
    <span className="sand-approval-status" data-state={state} role="status" aria-live="polite" aria-atomic="true"><span aria-hidden="true" className="sand-approval-status-dot" />{status}</span>
  </div>;
}

export function ApprovalActionLabel({ busy = false, children }: { busy?: boolean; children: ReactNode }) {
  return <>{busy && <span className="sand-approval-action-spinner" aria-hidden="true" />}<span className="sand-approval-action-label">{children}</span></>;
}

/** Native compact command body. Measurement follows wrapped lines, never source-line counts. */
export function ApprovalCommandPreview({ command, label = "Command preview" }: { command: string; label?: string }) {
  const contentId = useId();
  const text = useRef<HTMLSpanElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const expansionControl = useRef<HTMLButtonElement | null>(null);
  const retainPreviewFocus = useCallback((element: HTMLButtonElement | null) => {
    const previous = expansionControl.current;
    const preview = scroll.current;
    // Wrapped-line changes can remove the expander. Preserve only its own focus;
    // a changed preview never takes focus from another card, input or overlay.
    if (element == null && previous?.isConnected && preview?.isConnected
      && previous.ownerDocument.hasFocus() && previous.ownerDocument.activeElement === previous) preview.focus({ preventScroll: true });
    expansionControl.current = element;
  }, []);
  const [measurement, setMeasurement] = useState<{ command: string; collapsible: boolean } | null>(null);
  const [expandedCommand, setExpandedCommand] = useState<string | null>(null);
  const collapsible = measurement?.command === command && measurement.collapsible;
  const expanded = collapsible && expandedCommand === command;
  useLayoutEffect(() => {
    const element = text.current;
    if (!element) return;
    let active = true;
    const measure = () => {
      if (!active || element.clientWidth <= 0) return;
      const style = window.getComputedStyle(element);
      const parsedLineHeight = Number.parseFloat(style.lineHeight);
      const lineHeight = Number.isFinite(parsedLineHeight) ? parsedLineHeight : (Number.parseFloat(style.fontSize) || 12) * 1.5;
      const collapsible = Math.ceil(element.scrollHeight) > Math.ceil(lineHeight * 3) + 1;
      setMeasurement(previous => previous?.command === command && previous.collapsible === collapsible ? previous : { command, collapsible });
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    window.addEventListener("resize", measure);
    return () => { active = false; observer?.disconnect(); window.removeEventListener("resize", measure); };
  }, [command]);
  return <div className="sand-approval-command-preview">
    <div ref={scroll} className="sand-approval-command-preview__scroll" role="region" aria-label={label} tabIndex={expanded ? 0 : -1}>
      <span ref={text} id={contentId} className="sand-approval-command-preview__text" data-collapsed={collapsible && !expanded || undefined}>{command}</span>
    </div>
    {collapsible && <div className="sand-approval-command-preview__footer"><button ref={retainPreviewFocus} type="button" aria-expanded={expanded} aria-controls={contentId} onClick={() => setExpandedCommand(expanded ? null : command)}>{expanded ? "Collapse" : "Expand"}</button></div>}
  </div>;
}

export function ApprovalDetail({ label, children }: { label: string; children: ReactNode }) {
  const copyId = useId();
  const canCopy = typeof children === "string" && children.length > 0 && typeof navigator !== "undefined" && typeof navigator.clipboard?.writeText === "function";
  const copyAction = useMessageCopyAction({
    ownerKey: JSON.stringify(["approval-detail", copyId, label]), sourceIdentity: children,
    enabled: canCopy, onCopy: canCopy ? () => navigator.clipboard.writeText(children as string) : undefined,
  });
  const copyState = copyAction.status;
  return <div className="sand-approval-detail">
    <div className="sand-approval-detail-header"><span className="sand-approval-detail-label">{label}</span>{canCopy && <button type="button" className="sand-approval-copy" onClick={copyAction.canCopy ? copyAction.copy : undefined} aria-label={`Copy ${label.toLowerCase()}`} aria-busy={copyAction.pending || undefined} disabled={copyAction.pending} title={copyState === "failed" ? "Could not copy. Try again." : `Copy ${label.toLowerCase()}`}>
      {!copyAction.pending && <CursorIcon name={copyState === "copied" ? "check" : "copy"} size={12} />}
      <ApprovalActionLabel busy={copyAction.pending}>{copyAction.pending ? "Copying…" : copyState === "copied" ? "Copied" : copyState === "failed" ? "Try again" : "Copy"}</ApprovalActionLabel>
    </button>}</div>
    <pre tabIndex={0} aria-label={label}><code>{children}</code></pre>
    <span className="sand-approval-visually-hidden" role="status">{copyState === "copied" ? `${label} copied to clipboard.` : copyState === "failed" ? `${label} could not be copied.` : ""}</span>
  </div>;
}

export function describePermissionValue(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "string") return value.trim() === "" ? null : value;
  try {
    return JSON.stringify(value, null, 2) ?? null;
  } catch {
    return null;
  }
}
