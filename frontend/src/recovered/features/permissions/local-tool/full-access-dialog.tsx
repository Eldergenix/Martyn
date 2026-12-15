import { forwardRef, useId, useRef, type ButtonHTMLAttributes } from "react";
import { OverlayDialog } from "../../../ui/overlay-primitives";
import { fullAccessConfirmationMessage, type FullAccessConfirmationStatus } from "./full-access-confirmation";
import { PermissionModeIcon } from "./permission-mode-icon";
import "./full-access-dialog.css";

// The immutable legacy SandButton carries ID-specific atomic colors. Keep this
// dialog's native action geometry and tones in a reusable, unlayered button.
const FullAccessAction = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { danger?: boolean }>(function FullAccessAction({ danger = false, children, type = "button", ...props }, ref) {
  return <button {...props} className="sand-permission-full-access__action" data-sentiment={danger ? "danger" : "neutral"} data-variant={danger ? "primary" : "secondary"} ref={ref} type={type}><span>{children}</span></button>;
});

/** Jt's confirmation layout, describing the access this app can actually grant. */
export function LocalFullAccessDialog({ open, status, failure, onClose, onConfirm, onLearnMore }: {
  readonly open: boolean;
  readonly status: FullAccessConfirmationStatus;
  readonly failure?: string;
  readonly onClose: () => void;
  readonly onConfirm: () => void;
  readonly onLearnMore?: () => void;
}) {
  const titleId = useId(), descriptionId = useId(), scopeId = useId(), riskId = useId(), feedbackId = useId();
  const cancel = useRef<HTMLButtonElement | null>(null);
  const help = useRef<HTMLButtonElement | null>(null);
  const feedback = failure ?? fullAccessConfirmationMessage(status);
  // Jt's first tabbable is Learn more; absent that real route, start on Cancel.
  return <OverlayDialog className="sand-dialog sand-alert-dialog sand-permission-full-access" labelledBy={titleId} describedBy={`${descriptionId} ${scopeId} ${riskId}${feedback ? ` ${feedbackId}` : ""}`} initialFocusRef={onLearnMore ? help : cancel} onClose={onClose} open={open} panelStyle={{ width: 520, maxWidth: "92vw", maxHeight: "calc(100dvh - 32px)" }}>
    <form className="sand-permission-full-access__body" onSubmit={event => { event.preventDefault(); if (status === "ready") onConfirm(); }}>
      <header className="sand-permission-full-access__section"><h2 id={titleId}><PermissionModeIcon name="warning" size={18} />Turn on Full Access?</h2></header>
      <div className="sand-permission-full-access__section sand-permission-full-access__description" id={descriptionId}><p>Praxa’s local desktop and custom MCP tools will run without asking for each action. Enabled tools can access:</p></div>
      <div className="sand-permission-full-access__section"><div className="sand-permission-full-access__capabilities">
        <div className="sand-permission-full-access__capability"><PermissionModeIcon name="files" size={24} /><div><h3>Files and folders</h3><p>Read, create, edit, upload, or delete files through enabled local tools.</p></div></div>
        <div className="sand-permission-full-access__capability"><PermissionModeIcon name="terminal" size={24} /><div><h3>Commands and computer actions</h3><p>Run enabled local commands, desktop actions, and custom MCP tools.</p></div></div>
        <div className="sand-permission-full-access__capability"><PermissionModeIcon name="internet" size={24} /><div><h3>Network access</h3><p>Connect to services through enabled local tools.</p></div></div>
      </div></div>
      <div className="sand-permission-full-access__section sand-permission-full-access__description"><p id={scopeId}>This applies to local tools across your chats. Computer safety checks and cloud action approvals still apply.</p><p id={riskId}>Full access can cause loss or exposure of private data and makes prompt injection more dangerous. You can switch back to Ask for approval at any time.{onLearnMore ? <> <button className="sand-permission-full-access__help" onClick={() => { onClose(); onLearnMore(); }} ref={help} type="button">Learn more</button></> : null}</p></div>
      {feedback ? <p className="sand-permission-full-access__feedback" id={feedbackId} role={status === "checking" ? "status" : "alert"}>{feedback}</p> : null}
      <div className="sand-permission-full-access__section"><footer className="sand-permission-full-access__actions">
        <FullAccessAction onClick={onClose} ref={cancel}>Cancel</FullAccessAction>
        <FullAccessAction danger disabled={status !== "ready"} type="submit"><PermissionModeIcon name="warning" size={16} />Confirm</FullAccessAction>
      </footer></div>
    </form>
  </OverlayDialog>;
}
