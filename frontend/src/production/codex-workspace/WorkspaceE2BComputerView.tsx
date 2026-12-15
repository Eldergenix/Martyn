import { useCallback, useEffect, useRef, useState, type MouseEvent, type WheelEvent } from "react";
import type { DesktopBridge } from "../../recovered/contracts/desktop-bridge";
import type { ProductionCoordinatorClient } from "../coordinator-client";
import { CursorIcon } from "./CursorIcon";
import { SavedComputerOperationReview, useSavedComputerOperations } from "./SavedComputerOperationReview";
import "./workspace-e2b-computer.css";

// The authenticated main-process adapter validates the canonical SDK contracts.
// These projections contain no sandbox host, provider key, or private stream token.
interface Computer {
  id: string;
  state: "starting" | "running" | "paused" | "stopped" | "unavailable" | "unknown";
  generation?: string;
  revision: number;
  browserAvailable: boolean;
  desktopAvailable: boolean;
  updatedAt: string;
}
interface Operation { id: string; state: string; action: string; result?: unknown }
interface Frame {
  url: string;
  width: number;
  height: number;
  computerId: string;
  generation: string;
  operationId: string;
  observedAt: string;
  leaseId?: string;
  expiresAt?: string;
  private: boolean;
}
type Input = { type: "click"; x: number; y: number; button: "left" | "right" | "middle" }
  | { type: "scroll"; x: number; y: number } | { type: "key"; key: string } | { type: "text"; text: string };
const KEY_NAMES = new Set(["Enter", "Tab", "Escape", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"]);
const CONTINUING_STATES = new Set(["accepted", "running", "waiting_for_provider"]);
function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function computerReply(value: unknown): Computer {
  const candidate = record(value);
  if (!candidate || typeof candidate.id !== "string" || typeof candidate.state !== "string"
    || !Number.isSafeInteger(candidate.revision)) throw new Error("The Computer returned an invalid status.");
  return candidate as unknown as Computer;
}
function operationReply(value: unknown): Operation {
  const candidate = record(value);
  if (!candidate || typeof candidate.id !== "string" || typeof candidate.state !== "string" || typeof candidate.action !== "string") {
    throw new Error("The Computer did not return a recorded operation.");
  }
  return candidate as unknown as Operation;
}
function frameReply(value: unknown, computer: Computer): Frame {
  const frame = record(value);
  if (!frame || typeof frame.url !== "string" || !/^data:image\/(png|jpeg|webp);base64,/.test(frame.url)
    || frame.url.length > 17 * 1024 * 1024 || !Number.isInteger(frame.width) || !Number.isInteger(frame.height)
    || Number(frame.width) < 1 || Number(frame.width) > 8192 || Number(frame.height) < 1 || Number(frame.height) > 8192
    || frame.computerId !== computer.id || frame.generation !== computer.generation
    || typeof frame.operationId !== "string" || typeof frame.observedAt !== "string") {
    throw new Error("The Computer screen does not match this workspace.");
  }
  if (frame.private && (typeof frame.leaseId !== "string" || typeof frame.expiresAt !== "string"
    || !Number.isFinite(Date.parse(frame.expiresAt)) || Date.parse(frame.expiresAt) <= Date.now())) {
    throw new Error("Your Computer control session expired. Take control again to continue.");
  }
  return frame as unknown as Frame;
}
function displayError(cause: unknown): string {
  return (cause instanceof Error ? cause.message : "The Computer request could not be completed.")
    .replace(/data:image\/[^\s]+/g, "[screen image]").slice(0, 800);
}
function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error("Computer view closed."));
    const stop = () => { window.clearTimeout(timer); reject(new Error("Computer view closed.")); };
    const timer = window.setTimeout(() => { signal.removeEventListener("abort", stop); resolve(); }, ms);
    signal.addEventListener("abort", stop, { once: true });
  });
}

export function WorkspaceE2BComputerView({ bridge, client, agentId, subjectLabel, visible }: {
  bridge: DesktopBridge;
  client: ProductionCoordinatorClient;
  agentId: string | null;
  subjectLabel: string;
  visible: boolean;
}) {
  const [computer, setComputer] = useState<Computer | null>(null);
  const [frame, setFrame] = useState<Frame | null>(null);
  const [operation, setOperation] = useState<Operation | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [live, setLive] = useState(true);
  const [url, setUrl] = useState("https://google.com");
  const [text, setText] = useState("");
  const [now, setNow] = useState(Date.now());
  const savedReview = useSavedComputerOperations();
  const resetSavedReview = savedReview.reset;
  const session = useRef({ epoch: 0, abort: new AbortController() });
  const lock = useRef(false);
  const currentComputer = useRef(computer); currentComputer.current = computer;
  const currentFrame = useRef(frame); currentFrame.current = frame;
  const accountControlLease = useRef<{ id: string; computerId: string; generation: string } | null>(null);
  const accountTakeoverOperationId = useRef<string | null>(null);
  const frameBusy = useRef(false);
  const intent = useRef<{ method: string; args: Record<string, unknown> } | null>(null);
  const reset = useCallback(() => {
    resetSavedReview();
    session.current.abort.abort();
    session.current = { epoch: session.current.epoch + 1, abort: new AbortController() };
    lock.current = false; frameBusy.current = false;
    currentComputer.current = null; currentFrame.current = null;
    accountControlLease.current = null;
    accountTakeoverOperationId.current = null;
    intent.current = null; setUnconfirmed(false);
    setComputer(null); setFrame(null); setOperation(null); setError(null); setBusy(false); setExpanded(false); setText("");
  }, [resetSavedReview]);
  const scope = useCallback(() => {
    const captured = session.current;
    const assertCurrent = () => {
      if (captured !== session.current || captured.abort.signal.aborted) throw new Error("Computer view closed.");
    };
    const call = async (method: string, args: unknown = {}) => {
      assertCurrent();
      const result = await client.call(method, args);
      assertCurrent(); return result;
    };
    return { captured, assertCurrent, call };
  }, [client]);
  const context = useCallback(() => ({ idempotencyKey: crypto.randomUUID(), ...(agentId ? { conversationId: agentId } : {}) }), [agentId]);
  const refreshedComputer = async (request: ReturnType<typeof scope>) => {
    const next = computerReply(await request.call("getPraxaComputerStatus"));
    const previous = currentComputer.current;
    if (previous && (next.id !== previous.id || next.generation !== previous.generation)) {
      resetSavedReview();
      accountControlLease.current = null;
      accountTakeoverOperationId.current = null;
      currentFrame.current = null; setFrame(null); setOperation(null);
    }
    currentComputer.current = next; setComputer(next);
    return next;
  };
  const showFrame = async (request: ReturnType<typeof scope>, target: Computer, operationId: string, expectedSource?: string) => {
    const next = frameReply(await request.call("getPraxaComputerFrame", { computer: target, operationId }), target);
    if (expectedSource && currentFrame.current?.operationId !== expectedSource) return;
    if (next.private && next.leaseId && next.operationId === operationId && operationId === accountTakeoverOperationId.current) {
      accountControlLease.current = { id: next.leaseId, computerId: next.computerId, generation: next.generation };
    }
    currentFrame.current = next; setFrame(next);
  };
  const settle = async (request: ReturnType<typeof scope>, value: unknown) => {
    let next = operationReply(value);
    setOperation(next);
    const until = Date.now() + 30_000;
    while (CONTINUING_STATES.has(next.state) && Date.now() < until) {
      await wait(350, request.captured.abort.signal);
      next = operationReply(await request.call("getPraxaComputerOperation", { operationId: next.id }));
      setOperation(next);
    }
    return next;
  };
  const submit = async (request: ReturnType<typeof scope>, method: string, args: Record<string, unknown>) => {
    // Retain the exact request when transport fails: explicit recovery uses the
    // original idempotency key, never a new input/navigation operation.
    intent.current = { method, args };
    let result: unknown;
    try { result = await request.call(method, args); }
    catch (cause) { request.assertCurrent(); setUnconfirmed(true); throw cause; }
    const next = operationReply(result);
    intent.current = null; setUnconfirmed(false);
    return settle(request, next);
  };
  const run = async (action: (request: ReturnType<typeof scope>) => Promise<void>) => {
    if (!visible || lock.current) return;
    const request = scope(); lock.current = true; setBusy(true); setError(null);
    try { await action(request); }
    catch (cause) {
      if (request.captured === session.current && !request.captured.abort.signal.aborted) setError(displayError(cause));
    } finally {
      if (request.captured === session.current) { lock.current = false; setBusy(false); }
    }
  };
  const capture = () => run(async (request) => {
    if (savedReview.hasPending()) return;
    const target = await refreshedComputer(request);
    if (target.state !== "running" || !target.generation) return;
    const active = currentFrame.current;
    if (active?.private && active.leaseId && Date.parse(active.expiresAt ?? "") > Date.now()) {
      await showFrame(request, target, active.operationId); return;
    }
    const captureContext = context();
    const captureAction = target.desktopAvailable ? "desktop" : "browser";
    const next = await submit(request, "executePraxaComputerAction", {
      computer: target, context: captureContext, action: captureAction, input: { action: "screenshot" },
    });
    if (next.state === "needs_reconciliation" || next.state === "outcome_unknown") {
      const receipt = record(next), resource = record(receipt?.resource);
      if (receipt?.idempotencyKey !== captureContext.idempotencyKey || receipt.capability !== "computer" || receipt.action !== captureAction
        || resource?.kind !== "computer" || resource.id !== target.id || resource.generation !== target.generation || resource.revision !== target.revision) {
        throw new Error("The screenshot receipt does not match the original Computer observation. Inspect its recorded result before continuing.");
      }
      // Only this exact confirmed-returned screenshot can leave the active action
      // slot. Its unresolved receipt remains visible and fences all screen actions.
      savedReview.retain(next, target);
      setOperation(null);
      return;
    }
    if (next.state === "completed") await showFrame(request, target, next.id);
  });
  const act = (method: string, extra: Record<string, unknown> = {}) => run(async (request) => {
    const savedPending = savedReview.hasPending();
    const controlTransfer = method === "takePraxaComputerControl" || method === "resumePraxaComputer";
    if (actionPending || savedPending && !controlTransfer) return;
    const target = await refreshedComputer(request);
    if (target.state !== "running" || !target.generation) throw new Error("Wake your shared Computer before using it.");
    if (extra.leaseId && extra.leaseId !== currentFrame.current?.leaseId) throw new Error("Your Computer control session changed. Take control again to continue.");
    // A fresh account-level handoff is independent of the saved observation;
    // navigation and input remain bound to their original chat and receipt.
    const recoveryLease = accountControlLease.current;
    const accountResume = method === "resumePraxaComputer" && recoveryLease != null && extra.leaseId === recoveryLease.id
      && target.id === recoveryLease.computerId && target.generation === recoveryLease.generation;
    const accountHandoff = savedPending && controlTransfer || accountResume;
    const operationContext = accountHandoff ? { idempotencyKey: crypto.randomUUID() } : context();
    const next = await submit(request, method, { computer: target, context: operationContext, ...extra });
    if (method === "takePraxaComputerControl") accountTakeoverOperationId.current = accountHandoff ? next.id : null;
    if (next.state !== "completed") return;
    if (method === "resumePraxaComputer") {
      accountControlLease.current = null;
      accountTakeoverOperationId.current = null;
      currentFrame.current = null; setFrame(null); setText(""); return;
    }
    await showFrame(request, target, next.id);
    if (method === "inputPraxaComputer" && record(extra.event)?.type === "text") setText("");
  });
  const leaseActive = Boolean(frame?.private && frame.leaseId && Date.parse(frame.expiresAt ?? "") > now);
  const actionPending = unconfirmed || operation != null && !["completed", "failed", "cancelled"].includes(operation.state);
  const pending = savedReview.pending || actionPending;
  const canControl = visible && !busy && !pending && leaseActive;
  const sendInput = (event: Input) => {
    const active = currentFrame.current;
    if (!active?.private || !active.leaseId || Date.parse(active.expiresAt ?? "") <= Date.now() || pending) return;
    void act("inputPraxaComputer", { leaseId: active.leaseId, event });
  };
  const clickScreen = (event: MouseEvent<HTMLImageElement>, button: "left" | "right" | "middle") => {
    if (!canControl || !frame) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = Math.min(frame.width - 1, Math.max(0, Math.floor((event.clientX - bounds.left) * frame.width / bounds.width)));
    const y = Math.min(frame.height - 1, Math.max(0, Math.floor((event.clientY - bounds.top) * frame.height / bounds.height)));
    event.currentTarget.focus(); sendInput({ type: "click", x, y, button });
  };
  const scrollScreen = (event: WheelEvent<HTMLImageElement>) => {
    if (!canControl) return;
    event.preventDefault();
    const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? frame?.height ?? 720 : 1;
    const x = Math.max(-2000, Math.min(2000, Math.round(event.deltaX * scale)));
    const y = Math.max(-2000, Math.min(2000, Math.round(event.deltaY * scale)));
    if (x || y) sendInput({ type: "scroll", x, y });
  };

  useEffect(() => {
    reset();
    if (!visible) return;
    void capture();
    const stopAccount = bridge.cursorAccount.onStatusChanged(reset);
    const stopTransport = client.subscribeTransport((state) => { if (state === "down") reset(); else void capture(); });
    const onVisibility = () => { if (document.hidden) reset(); else void capture(); };
    document.addEventListener("visibilitychange", onVisibility);
    return () => { session.current.abort.abort(); stopAccount(); stopTransport(); document.removeEventListener("visibilitychange", onVisibility); };
    // Scope replacement deliberately cancels every old response and private frame.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge, client, visible, agentId, reset]);
  useEffect(() => {
    if (!visible || !frame?.private || !frame.leaseId) return;
    const timer = window.setInterval(() => {
      setNow(Date.now());
      if (Date.parse(frame.expiresAt ?? "") <= Date.now()) {
        accountControlLease.current = null;
        accountTakeoverOperationId.current = null;
        currentFrame.current = null; setFrame(null); setText("");
        setError("Your Computer control session expired. Take control again to continue.");
        return;
      }
      if (lock.current || frameBusy.current || document.hidden) return;
      const request = scope(); const target = currentComputer.current;
      if (!target || target.id !== frame.computerId || target.generation !== frame.generation) return;
      frameBusy.current = true;
      void showFrame(request, target, frame.operationId, frame.operationId).catch((cause) => {
        const active = currentFrame.current;
        if (request.captured === session.current && !request.captured.abort.signal.aborted
          && active?.operationId === frame.operationId && active.leaseId === frame.leaseId) {
          accountControlLease.current = null;
          accountTakeoverOperationId.current = null;
          currentFrame.current = null; setFrame(null); setText(""); setError(displayError(cause));
        }
      }).finally(() => { if (request.captured === session.current) frameBusy.current = false; });
    }, 750);
    return () => window.clearInterval(timer);
    // Poll the current authenticated lease; never repeat an input operation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, frame?.operationId, frame?.leaseId, scope]);
  useEffect(() => {
    if (!visible || computer?.state !== "starting") return;
    const timer = window.setTimeout(() => void capture(), 1500);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, computer]);
  useEffect(() => {
    if (!visible || !live || computer?.state !== "running" || frame?.private || pending || error) return;
    const timer = window.setInterval(() => {
      if (!lock.current && !document.hidden) void capture();
    }, 3000);
    return () => window.clearInterval(timer);
    // Visible read observations are serialized; a pending result stops the loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, live, computer?.state, frame?.private, pending, error]);

  const status = computer?.state === "running" ? leaseActive ? "You have control" : "Agent can use this Computer"
    : computer?.state === "paused" ? "Computer asleep" : computer?.state === "starting" ? "Starting your shared Computer…"
      : computer?.state === "stopped" ? "Computer stopped" : "Shared Computer";
  const wake = () => run(async (request) => {
    const next = computerReply(await request.call("wakePraxaComputer"));
    accountControlLease.current = null; accountTakeoverOperationId.current = null;
    currentComputer.current = next; setComputer(next); currentFrame.current = null; setFrame(null); setOperation(null);
    resetSavedReview();
  });
  const readSaved = (id: string, reconcile = false) => void run(async request => {
    const previous = currentComputer.current;
    const target = await refreshedComputer(request);
    if (previous && (previous.id !== target.id || previous.generation !== target.generation)) throw new Error("The Computer generation changed. Look up the original operation again.");
    await savedReview.read(request, target, id, reconcile, () => refreshedComputer(request));
  });
  const inspect = () => run(async (request) => {
    if (unconfirmed && intent.current) {
      const retained = intent.current;
      const next = await submit(request, retained.method, retained.args);
      if (retained.method === "takePraxaComputerControl") {
        const retainedContext = record(retained.args.context);
        accountTakeoverOperationId.current = retainedContext?.conversationId === undefined && retainedContext?.submissionId === undefined
          ? next.id : null;
      }
      if (next.state === "completed") {
        if (next.action === "browserResume") {
          accountControlLease.current = null; accountTakeoverOperationId.current = null;
          currentFrame.current = null; setFrame(null); setText("");
        }
        else await showFrame(request, computerReply(retained.args.computer), next.id);
      }
      return;
    }
    if (!operation) return;
    const target = await refreshedComputer(request);
    const next = await settle(request, await request.call("reconcilePraxaComputerOperation", { computer: target, operation }));
    if (next.state === "completed") {
      if (next.action === "browserResume") {
        accountControlLease.current = null; accountTakeoverOperationId.current = null;
        currentFrame.current = null; setFrame(null); setText("");
      }
      else await showFrame(request, target, next.id);
    }
  });

  return <section aria-label={`${subjectLabel}'s shared Praxa Computer`} className={`cw-workspace-desktop cw-e2b-computer${expanded ? " cw-e2b-computer--expanded" : ""}`} hidden={!visible} inert={!visible}>
    <div className="cw-workspace-desktop__toolbar">
      <span className="cw-workspace-desktop__monitor"><CursorIcon name="computer" size={14} /><span>E2B · Shared workspace</span></span>
      <span className="cw-e2b-computer__status" aria-live="polite">{status}</span>
      {!leaseActive ? <button aria-pressed={live} className="cw-workspace-desktop__button" onClick={() => setLive((value) => !value)} title="Automatically refresh the visible Computer screen" type="button">{live ? "Live" : "Snapshot"}</button> : null}
      <button aria-label="Refresh shared Computer screen" className="cw-workspace-desktop__icon-button" disabled={!visible || busy || pending} onClick={capture} title="Refresh screen" type="button"><CursorIcon name="refresh" size={14} /></button>
      <button aria-label={expanded ? "Close full view" : "Open full view"} className="cw-workspace-desktop__button" disabled={!visible} onClick={() => setExpanded((value) => !value)} type="button"><CursorIcon name={expanded ? "close" : "arrow-right-up"} size={14} />{expanded ? "Close" : "Open"}</button>
    </div>
    {computer?.state === "running" ? <div className="cw-e2b-computer__controls">
      <form className="cw-e2b-computer__address" onSubmit={(event) => {
        event.preventDefault();
        try { const next = new URL(url.includes("://") ? url : `https://${url}`); if (!["https:", "http:"].includes(next.protocol)) throw new Error(); void act("navigatePraxaComputer", { url: next.href }); }
        catch { setError("Enter an HTTP or HTTPS web address."); }
      }}><CursorIcon name="globe" size={14} /><input aria-label="Shared Computer browser address" autoComplete="off" value={url} onChange={(event) => setUrl(event.currentTarget.value)} disabled={busy || pending || leaseActive} /><button className="cw-workspace-desktop__button" disabled={busy || pending || leaseActive || !url.trim()} type="submit">Go</button></form>
      {leaseActive ? <button aria-label="Resume agent" className="cw-workspace-desktop__button cw-workspace-desktop__button--primary" disabled={busy || actionPending} onClick={() => void act("resumePraxaComputer", { leaseId: frame?.leaseId })} type="button"><CursorIcon name="play" size={14} />Resume</button>
        : <button aria-label="Take control" className="cw-workspace-desktop__button" disabled={busy || actionPending} onClick={() => void act("takePraxaComputerControl")} type="button"><CursorIcon name="keyboard" size={14} />Control</button>}
    </div> : null}
    {error || pending || operation?.state === "failed" ? <div className="cw-e2b-computer__notice" role={error ? "alert" : "status"}>
      <span>{unconfirmed ? "The action result could not be confirmed. Recover its recorded result before another action." : error ?? (operation?.state === "failed" ? "The Computer operation failed. Inspect its saved result before continuing." : savedReview.pending ? "A saved operation is unresolved. Review its recorded status below." : `Computer operation: ${operation?.state.replace(/_/g, " ")}.`)}
        {unconfirmed && error ? <><br />{error}</> : null}
      </span>
      {unconfirmed || operation && operation.state !== "completed" ? <button aria-label={unconfirmed ? "Recover recorded result" : "Inspect operation"} className="cw-workspace-desktop__button" disabled={busy} onClick={inspect} type="button">{unconfirmed ? "Recover" : "Inspect"}</button> : null}
    </div> : null}
    <SavedComputerOperationReview review={savedReview} disabled={!visible || busy} onRead={readSaved} />
    <div className="cw-workspace-desktop__stage" aria-busy={busy || undefined}>
      {frame ? <div className="cw-workspace-desktop__frame" style={{ width: `min(100cqw, calc(100cqh * ${frame.width} / ${frame.height}))`, aspectRatio: `${frame.width} / ${frame.height}` }}>
        <img alt={`${subjectLabel}'s shared Computer screen`} className={`cw-e2b-computer__screen${canControl ? " cw-e2b-computer__screen--interactive" : ""}`} draggable={false} src={frame.url} tabIndex={canControl ? 0 : -1}
          onClick={(event) => clickScreen(event, "left")} onContextMenu={(event) => { event.preventDefault(); clickScreen(event, "right"); }} onAuxClick={(event) => { if (event.button === 1) { event.preventDefault(); clickScreen(event, "middle"); } }}
          onWheel={scrollScreen} onKeyDown={(event) => { if (!canControl || event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing) return; if (KEY_NAMES.has(event.key)) { event.preventDefault(); sendInput({ type: "key", key: event.key }); } }} />
      </div> : <div className="cw-workspace-desktop__empty" aria-live="polite">
        {busy ? <span className="cw-workspace-desktop__spinner" aria-hidden="true" /> : <CursorIcon name="computer" size={28} />}
        <p>{busy ? "Connecting to your shared Computer…" : computer?.state === "running" ? "Refresh to view the desktop, or take control to interact." : "Use the same account-owned Computer and workspace as Praxa mobile."}</p>
        {!busy && !pending ? <button aria-label={computer?.state === "running" ? "View desktop" : "Wake Computer"} className="cw-workspace-desktop__button" onClick={computer?.state === "running" ? capture : wake} type="button">{computer?.state === "running" ? "View" : "Wake"}</button> : null}
      </div>}
    </div>
    {leaseActive ? <form className="cw-e2b-computer__typing" onSubmit={(event) => { event.preventDefault(); if (canControl && text) sendInput({ type: "text", text }); }}>
      <CursorIcon name="keyboard" size={14} /><input aria-label="Text to type into the Computer" autoComplete="off" maxLength={4096} placeholder="Click a field on the screen, then type here…" value={text} onChange={(event) => setText(event.currentTarget.value)} disabled={!canControl} /><button className="cw-workspace-desktop__button" disabled={!canControl || !text} type="submit">Type</button><button className="cw-workspace-desktop__button" disabled={!canControl} onClick={() => sendInput({ type: "key", key: "Enter" })} type="button">Enter</button><button className="cw-workspace-desktop__button" disabled={!canControl} onClick={() => sendInput({ type: "key", key: "Tab" })} type="button">Tab</button>
    </form> : <div className="cw-e2b-computer__caption">{frame ? `Screen captured ${new Date(frame.observedAt).toLocaleTimeString()}. ${live ? "Live view updates while this window is visible." : "Refresh for a new snapshot."}` : "Files and browser state are shared with Praxa mobile."}</div>}
  </section>;
}
