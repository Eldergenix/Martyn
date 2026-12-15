import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { QuestionAnswer } from "@praxa/sdk";
import type { TranscriptCardEntry, TranscriptCardScope, WidgetCardMessage } from "../protocol";
import { widgetRequestIdentity, type WidgetActionSnapshot } from "../widget-interactions";
import { useAdapterVersion, useTranscriptCardLeafProviders } from "./shared";
import { CodexIcon } from "../../../../../../production/codex-workspace/CodexIcon";

// @evidence app-primary-c0280d43ce72.js#charOffset=477186 (Az question pager)
// @evidence app-primary-c0280d43ce72.js#charOffset=468310 (Cz inline editor enterBehavior)
// @evidence app-primary-c0280d43ce72.js#charOffset=482990 (Az scoped numbered choices)
// @evidence app-initial-f9b16fbf8fc7.js#charOffset=10129575 (GTc/JTc native choices)

function hasQuestionOverlay(): boolean {
  return document.querySelector('dialog[open], [role="dialog"]:not([hidden]):not([data-state="closed"]), [aria-modal="true"]:not([hidden]), [role="menu"][data-state="open"], [role="listbox"][data-state="open"]') != null;
}

function ownsQuestion(snapshot: WidgetActionSnapshot | null | undefined,
  entry: TranscriptCardEntry, scope: TranscriptCardScope | undefined): snapshot is WidgetActionSnapshot {
  return snapshot != null && scope != null && snapshot.entryId === entry.id
    && snapshot.scope.accountSlot === scope.accountSlot && snapshot.scope.agentId === scope.agentId
    && snapshot.requestIdentity === widgetRequestIdentity(entry);
}

/** The existing widget transport carries one explicit revision-bound set of answers. */
export function PlatformQuestionnaire({ entry, isStale = false, isKeyboardTarget = false }: {
  entry: TranscriptCardEntry & { message: WidgetCardMessage }; isStale?: boolean; isKeyboardTarget?: boolean;
}) {
  const providers = useTranscriptCardLeafProviders(), adapter = providers?.widgetInteractions ?? null;
  useAdapterVersion(adapter);
  const titleId = useId(), mounted = useRef(true), card = useRef<HTMLElement>(null), customInput = useRef<HTMLTextAreaElement>(null);
  const controls = useRef<HTMLFieldSetElement | null>(null), flight = useRef(false), didAutoFocus = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [answers, setAnswers] = useState<Record<string, QuestionAnswer>>({});
  const [questionIndex, setQuestionIndex] = useState(0);
  const [sending, setSending] = useState(false), [error, setError] = useState("");
  const [blocked, setBlocked] = useState(false);
  const questionnaire = entry.message.widget.platformQuestionnaire!;
  const snapshot = adapter?.getSnapshot(entry.id);
  const owned = ownsQuestion(snapshot, entry, providers?.scope);
  const answered = entry.respondedValue != null || owned && snapshot?.state === "answered";
  const dismissed = entry.widgetDismissed === true || owned && snapshot.state === "dismissed";
  const skipped = entry.widgetSkipped === true || owned && snapshot.state === "skipped";
  const movedOn = isStale && entry.message.widget.dismissOnMoveOn === true;
  const resolved = answered || dismissed || skipped || movedOn;
  const uncertain = !resolved && (blocked || owned && snapshot?.state === "unconfirmed");
  const disabled = !adapter || !owned || isStale || resolved || sending || uncertain || snapshot?.state !== "idle";
  const owner = useRef({ adapter, entry, scope: providers?.scope });
  owner.current = { adapter, entry, scope: providers?.scope };
  const retainControlFocus = useCallback((element: HTMLFieldSetElement | null) => {
    const previous = controls.current;
    if (element == null && previous?.isConnected && card.current?.isConnected && document.hasFocus()
      && document.activeElement != null && previous.contains(document.activeElement)) card.current.focus({ preventScroll: true });
    controls.current = element;
  }, []);
  useEffect(() => {
    if (didAutoFocus.current || !isKeyboardTarget || disabled || hasQuestionOverlay() || !document.hasFocus() || !card.current?.isConnected) return;
    const active = document.activeElement;
    if (active != null && active !== document.body && active !== document.documentElement && !card.current.contains(active)) return;
    didAutoFocus.current = true;
    card.current.focus({ preventScroll: true });
  }, [disabled, isKeyboardTarget]);
  const complete = questionnaire.questions.every(question => (answers[question.id]?.selectedOptionIds.length ?? 0) > 0
    || Boolean(answers[question.id]?.freeformText?.trim()));
  const question = questionnaire.questions[questionIndex]!;
  const questionTitleId = `${titleId}-question-${questionIndex}`;
  const currentComplete = (answers[question.id]?.selectedOptionIds.length ?? 0) > 0
    || Boolean(answers[question.id]?.freeformText?.trim());
  const freeformText = answers[question.id]?.freeformText ?? "";
  const lastQuestion = questionIndex === questionnaire.questions.length - 1;
  useEffect(() => {
    const input = customInput.current;
    if (input == null) return;
    input.style.height = "20px";
    input.style.height = Math.min(120, input.scrollHeight) + "px";
  }, [freeformText, questionIndex, resolved]);
  const update = (questionId: string, change: Partial<QuestionAnswer>) => setAnswers(previous => ({ ...previous,
    [questionId]: { ...(previous[questionId] ?? { questionId, selectedOptionIds: [] }), ...change },
  }));
  const showQuestion = (index: number) => {
    if (disabled || index < 0 || index >= questionnaire.questions.length) return;
    setQuestionIndex(index);
    card.current?.focus({ preventScroll: true });
  };
  async function submit() {
    const before = adapter?.getSnapshot(entry.id);
    if (disabled || flight.current || !complete || !adapter || !ownsQuestion(before, entry, providers?.scope) || before.state !== "idle") return;
    const request = JSON.stringify({ expectedRevision: questionnaire.revision,
      answers: questionnaire.questions.map(question => answers[question.id]) });
    const currentRequest = () => mounted.current && owner.current.adapter === adapter
      && owner.current.scope?.accountSlot === before.scope.accountSlot && owner.current.scope?.agentId === before.scope.agentId
      && owner.current.entry.id === entry.id && widgetRequestIdentity(owner.current.entry) === before.requestIdentity;
    flight.current = true;
    if (document.hasFocus() && controls.current?.contains(document.activeElement)) card.current?.focus({ preventScroll: true });
    setSending(true); setError("");
    try {
      const result = await adapter.respond(entry.id, request);
      if (!currentRequest()) return;
      if (result.kind === "answered" && ownsQuestion(result.snapshot, owner.current.entry, owner.current.scope)) return;
      if (result.kind === "rejected" || result.kind === "rolled-back") {
        setError("Your answer was not accepted. Review it before trying again.");
      } else {
        setBlocked(true);
        setError(result.kind === "unconfirmed" ? "Your answer is unconfirmed. Refresh this question before trying again."
          : "This question changed. Refresh its saved state.");
      }
    } catch { if (currentRequest()) { setBlocked(true); setError("Your answer could not be confirmed. Refresh this question."); } }
    finally { flight.current = false; if (mounted.current) setSending(false); }
  }
  const advanceOrSubmit = () => {
    if (disabled) return;
    if (lastQuestion) void submit();
    else if (currentComplete) showQuestion(questionIndex + 1);
  };
  const handleAnswerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (disabled || event.defaultPrevented || event.key !== "Enter" || event.nativeEvent.isComposing || event.repeat
      || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey || hasQuestionOverlay()) return;
    event.preventDefault();
    advanceOrSubmit();
  };
  const handleChoiceKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (disabled || event.defaultPrevented || event.nativeEvent.isComposing || event.repeat
      || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey || !/^[1-9]$/.test(event.key) || hasQuestionOverlay()
      || document.activeElement == null || !card.current?.contains(document.activeElement)) return;
    const target = event.target;
    if (!(target instanceof HTMLElement) || target.isContentEditable
      || target.closest("textarea, input:not([type='radio']):not([type='checkbox']), select, [contenteditable]:not([contenteditable='false'])")) return;
    const index = Number(event.key) - 1;
    const option = question.options[index];
    if (option == null) {
      if (index === question.options.length) { event.preventDefault(); customInput.current?.focus({ preventScroll: true }); }
      return;
    }
    event.preventDefault();
    const selected = answers[question.id]?.selectedOptionIds ?? [];
    update(question.id, { selectedOptionIds: question.allowMultiple
      ? selected.includes(option.id) ? selected.filter(id => id !== option.id) : [...selected, option.id]
      : [option.id] });
    card.current?.querySelectorAll<HTMLInputElement>(".sand-widget-option__input")[index]?.focus({ preventScroll: true });
  };
  return <section className="sand-widget sand-widget--questionnaire" aria-labelledby={titleId} aria-busy={sending || undefined}
    data-state={answered ? "answered" : dismissed ? "dismissed" : skipped ? "skipped" : movedOn || isStale ? "stale" : uncertain ? "unconfirmed" : sending ? "pending" : "idle"} onKeyDown={handleChoiceKeyDown} ref={card} tabIndex={!disabled && isKeyboardTarget ? 0 : -1}>
    <header className="sand-widget__heading">
      <h3 className="sand-widget__title" id={titleId}>{entry.message.widget.prompt}</h3>
      {!resolved && questionnaire.questions.length > 1 && <nav className="sand-widget__pager" aria-label="Questions">
        <button type="button" aria-label="Previous question" title="Previous question" disabled={disabled || questionIndex === 0} onClick={() => showQuestion(questionIndex - 1)}>
          <CodexIcon name="chevron-down" className="sand-widget__pager-previous" size={12} />
        </button>
        <span>{questionIndex + 1} of {questionnaire.questions.length}</span>
        <button type="button" aria-label="Next question" title="Next question" disabled={disabled || lastQuestion} onClick={() => showQuestion(questionIndex + 1)}>
          <CodexIcon name="chevron-down" className="sand-widget__pager-next" size={12} />
        </button>
      </nav>}
    </header>
    {resolved ? <p className="sand-widget__status" role="status">{answered ? "Answers saved" : dismissed ? "Dismissed" : skipped ? "Skipped" : "This question is no longer current."}</p> : <form className="sand-widget__question-form" onSubmit={event => {
      event.preventDefault();
      advanceOrSubmit();
    }}>
      <fieldset className="sand-widget__controls sand-widget__question" key={question.id} disabled={disabled} ref={retainControlFocus}>
        <legend className="sand-widget__question-title" id={questionTitleId}>{question.question}</legend>
        <div className="sand-widget__options" aria-labelledby={questionTitleId}>{question.options.map((option, index) => {
          const selected = answers[question.id]?.selectedOptionIds.includes(option.id) ?? false;
          const recommended = option.label.endsWith(" (Recommended)");
          return <label className="sand-widget-option" data-selected={selected || undefined} key={option.id}>
            <input className="sand-widget-option__input" type={question.allowMultiple ? "checkbox" : "radio"} name={`${entry.id}:${question.id}`} checked={selected}
              aria-keyshortcuts={!disabled && index < 9 ? String(index + 1) : undefined}
              onChange={event => update(question.id, { selectedOptionIds: question.allowMultiple
                ? event.target.checked ? [...(answers[question.id]?.selectedOptionIds ?? []), option.id]
                  : (answers[question.id]?.selectedOptionIds ?? []).filter(id => id !== option.id)
                : [option.id] })} />
            <span className="sand-widget-option__key" aria-hidden="true">{question.allowMultiple
              ? selected ? <CodexIcon name="check-compact" size={16} /> : null : index + 1}</span>
            <span className="sand-widget-option__body"><span className="sand-widget-option__label-line">
              <span className="sand-widget-option__label">{recommended ? option.label.slice(0, -14) : option.label}</span>
              {recommended && <span className="sand-widget-option__recommended">Recommended</span>}
            </span></span>
          </label>;
        })}</div>
        <div className="sand-widget__response-row">
          <label className="sand-widget__custom-row">
            <CodexIcon name="plus" size={20} />
            <textarea aria-label="Additional answer" className="sand-widget__custom-input" rows={1} ref={customInput} onKeyDown={handleAnswerKeyDown}
              aria-keyshortcuts={!disabled && question.options.length < 9 ? String(question.options.length + 1) : undefined} placeholder={question.options.length > 0 ? "Or write your own answer" : "Type here"}
              value={freeformText} maxLength={16000} onChange={event => update(question.id, { freeformText: event.target.value })} />
          </label>
          <footer className="sand-widget__footer"><button className="sand-widget__submit" type="submit" disabled={disabled || (lastQuestion ? !complete : !currentComplete)} aria-busy={sending || undefined}>
            <span className="sand-widget__submit-label">{sending ? "Saving…" : lastQuestion ? "Submit" : "Continue"}<kbd aria-hidden="true" className="sand-widget__submit-key">⏎</kbd></span>
          </button></footer>
        </div>
      </fieldset>
    </form>}
    {!resolved && (error || uncertain || isStale) && <p className="sand-widget__status sand-widget__status--error" role="alert">{error || (isStale
      ? "This question is no longer current." : "Your answer is unconfirmed. Refresh its saved state before trying again.")}</p>}
  </section>;
}
