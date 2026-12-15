import { useCallback, useRef, useState } from "react";

interface ComputerScope { id: string; generation?: string; state: string }
export interface SavedComputerOperation {
  id: string;
  action: string;
  state: string;
  capability: "computer";
  conversationId?: string;
  submissionId?: string;
  resource?: { kind: "computer"; id: string; generation: string; revision: number };
}
interface RequestScope {
  call: (method: string, args?: unknown) => Promise<unknown>;
  assertCurrent: () => void;
}
const terminal = new Set(["completed", "failed", "cancelled"]);
const uncertain = new Set(["needs_reconciliation", "outcome_unknown"]);
const states = new Set([...terminal, ...uncertain, "accepted", "running", "waiting_for_approval", "waiting_for_device", "waiting_for_provider"]);
const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;

function savedReply(value: unknown, id: string, computer: ComputerScope): SavedComputerOperation {
  const operation = record(value), resource = record(operation?.resource);
  const computerBound = resource?.kind === "computer" && resource.id === computer.id
    && resource.generation === computer.generation && Number.isSafeInteger(resource.revision);
  // No resource is synthesized. Reconciliation validates the original native binding on the server.
  const nativeBound = operation?.resource === undefined && typeof operation?.conversationId === "string"
    && operation.conversationId.trim().length > 0 && typeof operation.submissionId === "string" && operation.submissionId.trim().length > 0;
  if (!operation || operation.id !== id || operation.capability !== "computer" || typeof operation.action !== "string"
    || typeof operation.state !== "string" || !states.has(operation.state) || !computer.generation || (!computerBound && !nativeBound)) {
    throw new Error("This saved operation needs an exact Computer resource or original chat and submission.");
  }
  return operation as unknown as SavedComputerOperation;
}

/** Saved review is separate from the view's original pending request and never projects a historical frame. */
export function useSavedComputerOperations() {
  const [id, setId] = useState("");
  const [items, setItems] = useState<readonly SavedComputerOperation[]>([]);
  const epoch = useRef(0);
  const pending = useRef(false);
  const reset = useCallback(() => { epoch.current += 1; pending.current = false; setId(""); setItems([]); }, []);
  const keep = (next: SavedComputerOperation) => {
    if (!items.some(item => item.id === next.id) && items.length >= 10) throw new Error("Review the saved operations already loaded in this view.");
    const updated = [...items.filter(item => item.id !== next.id), next];
    pending.current = updated.some(item => !terminal.has(item.state));
    setItems(updated);
  };
  const retain = (value: unknown, computer: ComputerScope) => {
    const operationId = record(value)?.id;
    if (typeof operationId !== "string") throw new Error("The Computer did not return a recorded operation.");
    keep(savedReply(value, operationId, computer));
  };
  const read = async (request: RequestScope, computer: ComputerScope, operationId: string,
    reconcile: boolean, getCurrentComputer: () => Promise<ComputerScope>) => {
    const version = epoch.current;
    const assertCurrent = () => {
      request.assertCurrent();
      if (version !== epoch.current) throw new Error("The saved operation review changed.");
    };
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/.test(operationId)) throw new Error("Enter the original operation ID.");
    const saved = items.find(item => item.id === operationId);
    if (!saved && items.length >= 10) throw new Error("Review the saved operations already loaded in this view.");
    if (reconcile && (!saved || !uncertain.has(saved.state))) throw new Error("Read this saved operation before reconciling it.");
    const value = await request.call(reconcile ? "reconcilePraxaComputerOperation" : "getPraxaComputerOperation",
      reconcile ? { computer, operation: saved } : { operationId });
    assertCurrent();
    const current = await getCurrentComputer();
    assertCurrent();
    if (!current || current.id !== computer.id || current.generation !== computer.generation) {
      reset(); throw new Error("The Computer generation changed. Look up the original operation again.");
    }
    const next = savedReply(value, operationId, computer);
    keep(next);
  };
  return { id, setId, items, reset, read, retain, pending: items.some(item => !terminal.has(item.state)), hasPending: () => pending.current };
}

export function SavedComputerOperationReview({ review, disabled, onRead }: {
  review: ReturnType<typeof useSavedComputerOperations>;
  disabled: boolean;
  onRead: (id: string, reconcile?: boolean) => void;
}) {
  return <details className="cw-e2b-computer__saved" open={review.pending}>
    <summary>Saved operations</summary>
    <form className="cw-e2b-computer__address" onSubmit={event => { event.preventDefault(); onRead(review.id.trim()); }}>
      <input aria-label="Original operation ID" placeholder="Original operation ID" autoComplete="off" spellCheck={false}
        maxLength={200} value={review.id} disabled={disabled} onChange={event => review.setId(event.currentTarget.value)} />
      <button className="cw-workspace-desktop__button" disabled={disabled || !review.id.trim()} type="submit">Find</button>
    </form>
    {review.items.map(item => <div className="cw-e2b-computer__saved-record" key={item.id}>
      <span>{item.id}<br />{item.action} · {item.state.replaceAll("_", " ")}
        {!item.resource && <><br />Chat: {item.conversationId}<br />Submission: {item.submissionId}</>}</span>
      <button className="cw-workspace-desktop__button" disabled={disabled} onClick={() => onRead(item.id)} type="button">Refresh</button>
      {uncertain.has(item.state) && <button className="cw-workspace-desktop__button" disabled={disabled} onClick={() => onRead(item.id, true)} type="button">Reconcile</button>}
    </div>)}
    {review.pending && <p>Unresolved saved operations keep screen actions paused. You can still take or return control.</p>}
  </details>;
}
