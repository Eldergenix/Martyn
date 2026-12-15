import { useId, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { PraxaApprovalPanel, type PraxaApprovalPanelProps } from "./PraxaApprovalPanel";
import { CursorIcon } from "./CursorIcon";
import "./agent-setup.css";

export interface PraxaApprovalsDialogProps extends Omit<PraxaApprovalPanelProps, "showHistory"> {
  readonly agentName: string;
  readonly onClose: () => void;
  readonly restoreFocus?: () => void;
}

function ApprovalDialog({ agentName, onClose, restoreFocus, ...props }: PraxaApprovalsDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const restoreFocusRef = useRef(restoreFocus);
  restoreFocusRef.current = restoreFocus;
  const id = useId();
  useLayoutEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const element = dialog.current;
    element?.showModal();
    title.current?.focus();
    return () => { element?.close(); if (previous?.isConnected) previous.focus({ preventScroll: true }); else restoreFocusRef.current?.(); };
  }, []);
  return <dialog ref={dialog} role="dialog" className="cw-agent-setup cw-praxa-approvals-dialog" aria-labelledby={`${id}-title`} aria-describedby={`${id}-help`} onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => { if (event.target !== event.currentTarget) return; const rect = event.currentTarget.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose(); }}>
    <div className="cw-agent-setup__topbar"><span>{agentName}</span><button type="button" className="cw-agent-setup__icon-button" onClick={onClose} aria-label="Close action approvals"><CursorIcon name="close" size={18} /></button></div>
    <div className="cw-agent-setup__scroll"><div className="cw-agent-setup__content"><div className="cw-praxa-approvals-dialog__intro"><CursorIcon name="shield" size={22} /><div><h2 id={`${id}-title`} ref={title} tabIndex={-1}>Review actions</h2><p id={`${id}-help`} className="cw-praxa-approvals-dialog__help">Your decision applies to the saved operation shown here. Its status confirms whether it ran.</p></div></div><PraxaApprovalPanel {...props} showHistory /></div></div>
    <footer className="cw-agent-setup__footer"><span className="cw-praxa-approvals-dialog__footer-note">Approvals apply to the action shown.</span><button className="cw-agent-setup__primary" type="button" onClick={onClose}>Done</button></footer>
  </dialog>;
}

export function PraxaApprovalsDialog(props: PraxaApprovalsDialogProps) {
  return createPortal(<ApprovalDialog key={`${props.accountKey}:${props.agentId}`} {...props} />, document.body);
}
