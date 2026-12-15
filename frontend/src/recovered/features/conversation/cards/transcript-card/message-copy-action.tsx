import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CodexIcon } from "../../../../../production/codex-workspace/CodexIcon";

// Installed app-shared zNi: native icon-only copy, in-flight guard and 2s check.
// Installed sites-end-resource Mt: user-message copy retains its 1.5s check.
type CopyIdentity = { ownerKey: string; sourceIdentity: unknown };
type CopyOutcome = CopyIdentity & { status: "pending" | "copied" | "failed" };
type CopyModel = CopyIdentity & { enabled: boolean; onCopy?: () => unknown | Promise<unknown> };

function sameCopy(left: CopyIdentity, right: CopyIdentity) {
  return left.ownerKey === right.ownerKey && Object.is(left.sourceIdentity, right.sourceIdentity);
}

export interface MessageCopyAction {
  status: "idle" | "pending" | "copied" | "failed";
  pending: boolean;
  canCopy: boolean;
  copy(): void;
}

/** Both transcript owners retain the original click's content and async result. */
export function useMessageCopyAction({ ownerKey, sourceIdentity, enabled, onCopy, copiedDuration = 2_000 }: CopyModel & { copiedDuration?: number }): MessageCopyAction {
  const model = { ownerKey, sourceIdentity, enabled, onCopy };
  const rendered = useRef(model);
  rendered.current = model;
  const current = useRef(model);
  const mounted = useRef(false);
  const flight = useRef<CopyIdentity | null>(null);
  const outcomeRef = useRef<CopyOutcome | null>(null);
  const [outcome, setOutcome] = useState<CopyOutcome | null>(null);
  useLayoutEffect(() => { current.current = model; });
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; flight.current = null; outcomeRef.current = null; };
  }, []);
  useEffect(() => {
    if (outcome == null || outcome.status === "pending") return;
    const timeout = window.setTimeout(() => {
      if (outcomeRef.current === outcome) outcomeRef.current = null;
      setOutcome(previous => previous === outcome ? null : previous);
    }, outcome.status === "copied" ? copiedDuration : 2_000);
    return () => window.clearTimeout(timeout);
  }, [copiedDuration, outcome]);

  const pending = outcome?.status === "pending";
  const status = outcome != null && sameCopy(outcome, model) ? outcome.status : "idle";
  const copy = () => {
    const live = current.current;
    if (!mounted.current || !sameCopy(rendered.current, model) || !sameCopy(live, model) || !live.enabled || live.onCopy == null || flight.current != null
      || outcomeRef.current?.status === "copied" && sameCopy(outcomeRef.current, live)) return;
    const operation = { ownerKey: live.ownerKey, sourceIdentity: live.sourceIdentity };
    flight.current = operation;
    outcomeRef.current = { ...operation, status: "pending" };
    setOutcome(outcomeRef.current);
    const settle = (success: boolean) => {
      if (flight.current !== operation) return;
      flight.current = null;
      if (!mounted.current) return;
      const ownsResult = sameCopy(operation, current.current) && sameCopy(operation, rendered.current) && current.current.enabled && rendered.current.enabled;
      outcomeRef.current = ownsResult ? { ...operation, status: success ? "copied" : "failed" } : null;
      setOutcome(outcomeRef.current);
    };
    try {
      // Start within the click's user activation, before another scope can render.
      const result = live.onCopy();
      void Promise.resolve(result).then(value => settle(value !== false), () => settle(false));
    } catch { settle(false); }
  };
  return { status, pending, canCopy: enabled && onCopy != null && !pending && status !== "copied", copy };
}

export function MessageCopyButton({ action, label }: { action: MessageCopyAction; label: "Copy" | "Copy response" }) {
  const copied = action.status === "copied";
  const description = copied ? "Copied" : label;
  return <button type="button" aria-label={description} title={description}
    aria-busy={action.pending || undefined} aria-disabled={action.pending || undefined}
    className="sand-message-hover-actions__button" data-copy-status={action.status}
    onClick={action.canCopy ? action.copy : undefined}>
    <CodexIcon name={copied ? "message-copied" : "message-copy"} size={16} />
  </button>;
}

export function MessageCopyFeedback({ action }: { action: MessageCopyAction }) {
  return <span className="sand-response-announcement" role="status">{action.status === "copied" ? "Message copied" : action.status === "failed" ? "Could not copy the message. Try again." : ""}</span>;
}
