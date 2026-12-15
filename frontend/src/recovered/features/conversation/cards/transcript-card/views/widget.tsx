import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { TranscriptCardEntry, TranscriptCardScope, WidgetCardMessage, WidgetOption } from "../protocol";
import { widgetRequestIdentity, type WidgetActionResult, type WidgetActionSnapshot } from "../widget-interactions";
import { projectLeafEntry, useAdapterVersion, useTranscriptCardLeafProviders, type TranscriptCardLeafProps } from "./shared";
import { CodexIcon } from "../../../../../../production/codex-workspace/CodexIcon";
import "./widget.css";
import { PlatformQuestionnaire } from "./platform-questionnaire";

// @evidence installed Codex app-primary-c0280d43ce72.js#charOffset=477186 (Az single-question request card)
// @evidence installed Codex app-primary-c0280d43ce72.js#charOffset=459322 (vJe numbered radio choices)
// @evidence installed Codex app-primary-c0280d43ce72.js#charOffset=482322 (180ms immediate-choice feedback)
// Praxa keeps explicit option values and its acknowledged respondToWidget/dismissWidget contracts.

type WidgetEntry = TranscriptCardEntry & { message: WidgetCardMessage };
type Flight = { kind: "answer" | "dismiss"; value: string; index: number | null; phase: "selecting" | "sending" };
type Problem = { kind: "unconfirmed" | "rejected" | "stale" | "unavailable"; message: string };

function optionValue(option: WidgetOption): string {
  return option.value ?? option.label;
}

function ownsSnapshot(snapshot: WidgetActionSnapshot | null | undefined, entry: WidgetEntry, scope: TranscriptCardScope | undefined): snapshot is WidgetActionSnapshot {
  return snapshot != null && scope != null && snapshot.entryId === entry.id
    && snapshot.requestIdentity === widgetRequestIdentity(entry)
    && snapshot.scope.accountSlot === scope.accountSlot && snapshot.scope.agentId === scope.agentId;
}

function isEditableTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable
    || target.closest("input, textarea, select, [contenteditable]:not([contenteditable='false']), [role='textbox'], [data-terminal-root]") != null);
}

function hasOpenOverlay(): boolean {
  return document.querySelector('dialog[open], [role="dialog"]:not([hidden]):not([data-state="closed"]), [aria-modal="true"]:not([hidden]), [role="menu"][data-state="open"], [role="listbox"][data-state="open"]') != null;
}

function ChoiceLabel({ option }: { option: WidgetOption }) {
  const recommended = option.label.endsWith(" (Recommended)");
  return <span className="sand-widget-option__label-line"><span className="sand-widget-option__label">{recommended ? option.label.slice(0, -14) : option.label}</span>{recommended ? <span className="sand-widget-option__recommended">Recommended</span> : null}</span>;
}

function WidgetKey({ index }: { index: number }) {
  return <span aria-hidden="true" className="sand-widget-option__key">{index + 1}</span>;
}

function WidgetBody({ entry, isKeyboardTarget = false, isStale = false }: TranscriptCardLeafProps & { entry: WidgetEntry }) {
  const providers = useTranscriptCardLeafProviders();
  const adapter = providers?.widgetInteractions ?? null;
  // The owner remains subscribed when choices become a confirmed answer or dismissal.
  useAdapterVersion(adapter);
  const widget = entry.message.widget;
  const titleId = useId();
  const statusId = titleId + "-status";
  const card = useRef<HTMLElement>(null);
  const controls = useRef<HTMLDivElement | null>(null);
  const customInput = useRef<HTMLTextAreaElement>(null);
  const optionButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const alive = useRef(true);
  const didAutoFocus = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flightRef = useRef<Flight | null>(null);
  const [flight, setFlight] = useState<Flight | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [customValue, setCustomValue] = useState("");
  const [selectedIndex, setSelectedIndex] = useState<number | null>(widget.options.length > 0 ? 0 : null);
  const snapshot = adapter?.getSnapshot(entry.id);
  const owned = ownsSnapshot(snapshot, entry, providers?.scope);
  const answer = entry.respondedValue ?? (owned && snapshot.state === "answered" ? snapshot.value : null);
  const dismissed = entry.widgetDismissed === true || owned && snapshot.state === "dismissed";
  const skipped = entry.widgetSkipped === true || owned && snapshot.state === "skipped";
  const movedOn = isStale && widget.dismissOnMoveOn === true;
  const resolved = answer != null || dismissed || skipped || movedOn;
  const pending = !resolved && (flight != null || owned && snapshot.state === "pending");
  const unconfirmed = !resolved && owned && snapshot.state === "unconfirmed";
  const savedResponse = owned && (snapshot.state === "pending" || snapshot.state === "unconfirmed") && snapshot.action === "respond";
  const savedChoice = savedResponse ? widget.options.findIndex(option => optionValue(option).trim() === snapshot.value) : -1;
  const shownIndex = savedResponse ? savedChoice < 0 ? null : savedChoice : selectedIndex;
  const shownCustomValue = savedResponse && savedChoice < 0 ? snapshot.value ?? customValue : customValue;
  const hasCustomAnswer = widget.allowCustom === true && shownCustomValue.trim().length > 0;
  const sendingAnswer = pending && (flight?.kind === "answer" || owned && snapshot.action === "respond");
  const sendingDismissal = pending && (flight?.kind === "dismiss" || owned && snapshot.action === "dismiss");
  const unavailable = adapter == null || providers?.scope.agentId == null || !owned;
  const blocked = problem != null && problem.kind !== "rejected";
  const canAct = !resolved && !isStale && !unavailable && !pending && !unconfirmed && !blocked && snapshot?.state === "idle";
  const current = useRef({ adapter, entry, scope: providers?.scope, canAct, resolved, isStale, blocked });
  current.current = { adapter, entry, scope: providers?.scope, canAct, resolved, isStale, blocked };

  const retainControlFocus = useCallback((element: HTMLDivElement | null) => {
    const previous = controls.current;
    if (element == null && previous?.isConnected && card.current?.isConnected && document.hasFocus()
      && document.activeElement != null && previous.contains(document.activeElement)) card.current.focus({ preventScroll: true });
    controls.current = element;
  }, []);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (timer.current != null) clearTimeout(timer.current);
      timer.current = null;
      flightRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (didAutoFocus.current || !isKeyboardTarget || !canAct || hasOpenOverlay() || !document.hasFocus() || !card.current?.isConnected) return;
    const owner = current.current;
    if (!ownsSnapshot(owner.adapter?.getSnapshot(owner.entry.id), owner.entry, owner.scope)) return;
    const active = document.activeElement;
    if (active != null && active !== document.body && active !== document.documentElement && !card.current.contains(active)) return;
    didAutoFocus.current = true;
    if (widget.options.length === 0 && widget.allowCustom === true) customInput.current?.focus({ preventScroll: true });
    else card.current.focus({ preventScroll: true });
  }, [canAct, isKeyboardTarget, widget.allowCustom, widget.options.length]);

  useEffect(() => {
    if (flightRef.current?.phase !== "selecting" || !resolved && !isStale && !unavailable && !blocked) return;
    if (timer.current != null) clearTimeout(timer.current);
    timer.current = null;
    flightRef.current = null;
    setFlight(null);
  }, [resolved, isStale, unavailable, blocked]);

  useEffect(() => {
    const input = customInput.current;
    if (input == null) return;
    input.style.height = "20px";
    input.style.height = Math.min(120, input.scrollHeight) + "px";
  }, [shownCustomValue, resolved]);

  const startAction = useCallback((kind: Flight["kind"], value = "", index: number | null = null) => {
    const owner = current.current;
    const before = owner.adapter?.getSnapshot(owner.entry.id);
    if (!owner.canAct || flightRef.current != null || !ownsSnapshot(before, owner.entry, owner.scope) || before.state !== "idle"
      || kind === "answer" && value.trim().length === 0) return;
    const action: Flight = { kind, value, index, phase: index == null ? "sending" : "selecting" };
    // Keep focus on this card only when its own controls are about to become disabled.
    if (controls.current?.contains(document.activeElement) && document.hasFocus()) card.current?.focus({ preventScroll: true });
    flightRef.current = action;
    setFlight(action);
    setProblem(null);
    if (kind === "answer") {
      setSelectedIndex(index);
      if (index != null) setCustomValue("");
    }

    const dispatch = async () => {
      timer.current = null;
      const latest = current.current;
      const fresh = owner.adapter?.getSnapshot(owner.entry.id);
      if (!alive.current || flightRef.current !== action || latest.adapter !== owner.adapter
        || latest.resolved || latest.isStale || latest.blocked
        || !ownsSnapshot(fresh, latest.entry, latest.scope) || fresh.state !== "idle") {
        if (alive.current && flightRef.current === action) { flightRef.current = null; setFlight(null); }
        return;
      }
      action.phase = "sending";
      setFlight({ ...action });
      let result: WidgetActionResult | null = null;
      try {
        result = await (kind === "answer" ? owner.adapter!.respond(owner.entry.id, value) : owner.adapter!.dismiss(owner.entry.id));
      } catch {
        // A compatibility provider can throw; transport failure is not proof of rejection.
      }
      if (!alive.current || flightRef.current !== action || current.current.adapter !== owner.adapter) return;
      flightRef.current = null;
      setFlight(null);
      const now = current.current;
      if (result?.kind === "answered" || result?.kind === "dismissed") {
        if (!ownsSnapshot(result.snapshot, now.entry, now.scope)) setProblem({ kind: "stale", message: "This question is no longer available in the current chat." });
      } else if (result?.kind === "stale") {
        setProblem({ kind: "stale", message: "This question is no longer current and cannot be answered here." });
      } else if (result?.kind === "ignored") {
        const fresh = now.adapter?.getSnapshot(now.entry.id);
        if (!ownsSnapshot(fresh, now.entry, now.scope) || fresh.state === "idle") setProblem({ kind: "unavailable", message: "This question cannot be answered from the current chat." });
      } else if (result?.kind === "rejected") {
        setProblem({ kind: "rejected", message: kind === "answer"
          ? "Your answer was not accepted. Choose an answer to try again."
          : "The question was not dismissed. You can answer it or dismiss it again." });
      } else {
        setProblem({ kind: "unconfirmed", message: kind === "answer"
          ? "Could not confirm your answer. It may have been sent. Wait for the chat to update before answering again."
          : "Could not confirm this dismissal. Wait for the chat to update before answering this question." });
      }
    };
    if (index == null) void dispatch();
    else timer.current = setTimeout(() => void dispatch(), 180);
  }, []);

  const focusCustom = useCallback(() => {
    if (!current.current.canAct) return;
    setSelectedIndex(null);
    customInput.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (!isKeyboardTarget || !canAct) return;
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey
        || !/^[1-9]$/.test(event.key) || hasOpenOverlay() || isEditableTarget(event.target) || isEditableTarget(document.activeElement)) return;
      const target = event.target instanceof HTMLElement ? event.target : document.activeElement;
      if (target instanceof HTMLElement && !card.current?.contains(target)
        && target.closest("button, a, summary, [role='button'], [role='tab'], [role='menuitem'], [role='option']") != null) return;
      const index = Number(event.key) - 1;
      const option = widget.options[index];
      if (option == null && !(index === widget.options.length && widget.allowCustom === true)) return;
      event.preventDefault();
      if (option == null) focusCustom();
      else startAction("answer", optionValue(option), index);
    };
    document.addEventListener("keydown", handleKeyDown, true);
    return () => document.removeEventListener("keydown", handleKeyDown, true);
  }, [canAct, focusCustom, isKeyboardTarget, startAction, widget.options, widget.allowCustom]);

  const handleNavigation = (event: KeyboardEvent<HTMLElement>) => {
    if (!canAct || event.defaultPrevented || event.nativeEvent.isComposing || event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || hasOpenOverlay()) return;
    const target = event.target;
    const inCustom = target === customInput.current;
    const inChoices = target === card.current || optionButtons.current.includes(target as HTMLButtonElement);
    if (!inChoices && !inCustom) return;
    if (event.key === "Enter" && inChoices) {
      event.preventDefault();
      if (selectedIndex == null) { if (customValue.trim().length > 0) startAction("answer", customValue); else focusCustom(); }
      else { const option = widget.options[selectedIndex]; if (option != null) startAction("answer", optionValue(option), selectedIndex); }
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && (!inCustom || !customValue.includes("\n"))) {
      const next = inCustom ? widget.options.length - 1 : (selectedIndex ?? -1) + (event.key === "ArrowDown" ? 1 : -1);
      if (inCustom && event.key !== "ArrowUp" || next < 0) return;
      if (next >= widget.options.length && widget.allowCustom !== true) return;
      event.preventDefault();
      if (next >= widget.options.length) focusCustom();
      else { setSelectedIndex(next); optionButtons.current[next]?.focus({ preventScroll: true }); }
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); startAction("answer", customValue); };
  const handleCustomKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing || event.repeat || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    startAction("answer", customValue);
  };
  const selected = answer == null ? -1 : widget.options.findIndex(option => optionValue(option).trim() === answer);
  const isError = !resolved && (unconfirmed || problem?.kind === "unconfirmed" || problem?.kind === "rejected");
  const message = answer != null ? "Answered" : dismissed ? "Dismissed" : skipped ? "Skipped" : movedOn || isStale || problem?.kind === "stale" ? "This question is no longer current and cannot be answered from this chat."
    : problem?.message ?? (unconfirmed ? snapshot?.action === "dismiss"
      ? "Could not confirm this dismissal. Wait for the chat to update before answering this question."
      : "Could not confirm your answer. It may have been sent. Wait for the chat to update before answering again."
      : unavailable ? "This question cannot be answered from the current chat." : pending ? flight?.phase === "selecting" ? "Choosing answer…" : sendingDismissal ? "Dismissing question…" : "Sending answer…" : "");
  const state = answer != null ? "answered" : dismissed ? "dismissed" : skipped ? "skipped" : movedOn || isStale || problem?.kind === "stale" ? "stale"
    : unconfirmed ? "unconfirmed" : problem?.kind ?? (unavailable ? "unavailable" : pending ? "pending" : "idle");

  return <section aria-labelledby={titleId} aria-describedby={[widget.helpText == null ? null : titleId + "-help", message.length === 0 ? null : statusId].filter(Boolean).join(" ") || undefined}
    aria-busy={pending || undefined} className="sand-widget" data-state={state} onKeyDown={handleNavigation} ref={card} tabIndex={canAct && isKeyboardTarget ? 0 : -1}>
    <header className="sand-widget__heading">
      <h3 className="sand-widget__title" id={titleId}>{widget.prompt}</h3>
      {widget.helpText == null ? null : <p className="sand-widget__subtitle" id={titleId + "-help"}>{widget.helpText}</p>}
    </header>
    {resolved ? answer == null ? null : <div className="sand-widget__answer" aria-label="Your answer">
      {selected >= 0 ? <WidgetKey index={selected} /> : <CodexIcon name="plus" size={20} />}
      <span className="sand-widget-option__body">{selected >= 0 ? <ChoiceLabel option={widget.options[selected]!} /> : <span className="sand-widget-option__label">{answer}</span>}</span>
      <CodexIcon name="check-compact" size={16} />
    </div> : <div className="sand-widget__controls" ref={retainControlFocus}>
      {widget.options.length === 0 ? null : <div aria-labelledby={titleId} aria-describedby={message.length === 0 ? undefined : statusId} className="sand-widget__options" role="radiogroup">
        {widget.options.map((option, index) => {
          const sending = sendingAnswer && shownIndex === index;
          return <button aria-checked={shownIndex === index} aria-describedby={option.description == null ? undefined : titleId + "-option-" + index} aria-keyshortcuts={isKeyboardTarget && index < 9 ? String(index + 1) : undefined}
            aria-busy={sending || undefined} className="sand-widget-option" data-style={option.style} data-sending={sending || undefined} disabled={!canAct} key={optionValue(option) + "-" + index}
            onClick={() => startAction("answer", optionValue(option), index)} onFocus={() => { if (canAct) setSelectedIndex(index); }} ref={element => { optionButtons.current[index] = element; }} role="radio" tabIndex={shownIndex === index || shownIndex == null && index === 0 ? 0 : -1} type="button">
            <WidgetKey index={index} /><span className="sand-widget-option__body"><ChoiceLabel option={option} />{option.description == null ? null : <span className="sand-widget-option__description" id={titleId + "-option-" + index}>{option.description}</span>}</span>
            {sending ? <span aria-hidden="true" className="sand-widget__spinner" /> : <CodexIcon className="sand-widget-option__arrow" name="forward" size={16} />}
          </button>;
        })}
      </div>}
      <form className="sand-widget__response-row" onSubmit={handleSubmit}>
        {widget.allowCustom !== true ? null : <div className="sand-widget__custom-row" onClick={() => customInput.current?.focus()}>
          <CodexIcon name="plus" size={20} />
          <textarea aria-label="Write your own answer" aria-describedby={message.length === 0 ? undefined : statusId} aria-keyshortcuts={isKeyboardTarget && widget.options.length < 9 ? String(widget.options.length + 1) : undefined} autoComplete="off" className="sand-widget__custom-input" disabled={!canAct}
            onChange={event => { setCustomValue(event.currentTarget.value); setSelectedIndex(null); }} onFocus={() => setSelectedIndex(null)} onKeyDown={handleCustomKeyDown} placeholder="Or write your own answer" ref={customInput} rows={1} value={shownCustomValue} />
        </div>}
        <footer className="sand-widget__footer">
          {hasCustomAnswer ? <button className="sand-widget__submit" disabled={!canAct} aria-busy={sendingAnswer && shownIndex == null || undefined} type="submit"><span className="sand-widget__submit-label">{sendingAnswer && shownIndex == null ? <><span aria-hidden="true" className="sand-widget__spinner" />Sending…</> : <>Submit <kbd aria-hidden="true" className="sand-widget__submit-key">⏎</kbd></>}</span></button>
            : <button aria-label="Dismiss question without answering" className="sand-widget__dismiss" disabled={!canAct} aria-busy={sendingDismissal || undefined} onClick={() => startAction("dismiss")} type="button">{sendingDismissal ? "Dismissing…" : "Skip"}</button>}
        </footer>
      </form>
    </div>}
    <p className={"sand-widget__status" + (isError ? " sand-widget__status--error" : "")} id={statusId} role={isError ? "alert" : "status"} aria-live={isError ? "assertive" : "polite"}>{message}</p>
  </section>;
}

export function WidgetTranscriptCard(props: TranscriptCardLeafProps) {
  const entry = projectLeafEntry(props.entry);
  const providers = useTranscriptCardLeafProviders();
  if (entry == null || entry.message.type !== "widget") return null;
  if (entry.message.widget.platformQuestionnaire) return <PlatformQuestionnaire entry={entry as WidgetEntry} {...(props.isStale === undefined ? {} : { isStale: props.isStale })} {...(props.isKeyboardTarget === undefined ? {} : { isKeyboardTarget: props.isKeyboardTarget })}
    key={JSON.stringify([providers?.scope.accountSlot, providers?.scope.agentId, entry.id, widgetRequestIdentity(entry)])} />;
  return <WidgetBody {...props} entry={entry as WidgetEntry} key={JSON.stringify([providers?.scope.accountSlot, providers?.scope.agentId, entry.id, widgetRequestIdentity(entry)])} />;
}

export default WidgetTranscriptCard;
