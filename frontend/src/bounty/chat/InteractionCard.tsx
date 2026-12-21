import { Fragment, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronLeft, ChevronRight, X } from "lucide-react";
import type { Interaction, InteractionAnswer, Question } from "../../../../source/shared/interaction";
import "./interaction-card.css";

type Props = { request: Interaction; reply: (answer: InteractionAnswer) => Promise<void> };
type Draft = { selected: number[]; other: string };
const other = -1;

function values(question: Question, draft: Draft) {
  const choices = question.options.filter((_, i) => draft.selected.includes(i)).map(o => o.label);
  if (draft.selected.includes(other) && !choices.includes(draft.other.trim())) choices.push(draft.other.trim());
  return choices;
}

/** Questions and permissions share the same pending request lifecycle. Only a deliberate action can approve. */
export function InteractionCard({ request, reply }: Props) {
  const title = useId();
  const card = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const sending = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [collapsed, setCollapsed] = useState(false);
  const [page, setPage] = useState(0);
  const questions = request.kind === "question" ? request.questions : [];
  const [drafts, setDrafts] = useState<Draft[]>(() => questions.map(() => ({ selected: [], other: "" })));
  const question = questions[page], draft = drafts[page];
  const freeText = question?.options.length === 0;
  const last = page === questions.length - 1;
  const ready = draft?.selected.length > 0 && (!draft.selected.includes(other) || !!draft.other.trim());

  useEffect(() => {
    const active = document.activeElement;
    if (active === document.body || (active instanceof HTMLTextAreaElement && !active.value && active.closest(".chatBox")))
      card.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (freeText && document.activeElement === card.current) field.current?.focus({ preventScroll: true });
  }, [page, freeText]);

  async function send(answer: InteractionAnswer) {
    if (sending.current) return;
    sending.current = true;
    setPending(true);
    setError("");
    try { await reply(answer); }
    catch (cause) {
      sending.current = false;
      setPending(false);
      setError(cause instanceof Error ? cause.message : "Unable to send your response. Try again.");
    }
  }

  function go(index: number) {
    setPage(index);
    card.current?.focus({ preventScroll: true });
  }

  function advance(answer: Draft) {
    const next = drafts.with(page, answer);
    setDrafts(next);
    if (last) void send({ action: "answer", answers: questions.map((q, i) => values(q, next[i])) });
    else go(page + 1);
  }

  function choose(index: number) {
    const checked = draft.selected.includes(index);
    const selected = !question.multiSelect ? [index] :
      checked ? draft.selected.filter(i => i !== index) : [...draft.selected, index];
    const current = { ...draft, selected };
    if (index !== other && !question.multiSelect && !question.options.some(o => o.preview !== undefined)) {
      advance(current);
    } else {
      setDrafts(drafts.with(page, current));
      if (index === other && selected.includes(other)) field.current?.focus();
    }
  }

  function keyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.nativeEvent.isComposing || e.defaultPrevented || e.altKey) return;
    const target = e.target as HTMLElement;
    if (e.key === "Enter" && e.repeat) { e.preventDefault(); return; }
    if (pending) return;
    if (e.key === "Escape") {
      e.preventDefault();
      void send({ action: request.kind === "approval" ? "deny" : "dismiss" });
    } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      if (request.kind === "approval") {
        if (!e.shiftKey) void send({ action: "once" });
        else if (request.session) void send({ action: "session" });
      } else if (!collapsed && ready) advance(draft);
    } else if (question && !collapsed && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
      if (target === field.current) {
        if (e.key === "Enter" && ready && !question.multiSelect) { e.preventDefault(); advance(draft); }
        return;
      }
      if (freeText) return;
      const rows = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("[data-answer]"));
      const digit = /^[1-9]$/.test(e.key) ? Number(e.key) : 0;
      if (digit && digit <= rows.length) {
        e.preventDefault();
        if (!e.repeat) choose(digit === rows.length ? other : digit - 1);
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const pos = rows.indexOf(target as HTMLButtonElement);
        rows[e.key === "ArrowDown" ? (pos + 1) % rows.length : pos <= 0 ? rows.length - 1 : pos - 1].focus();
      }
    }
  }

  const hint = <kbd aria-hidden="true">{typeof navigator !== "undefined" && navigator.platform?.startsWith("Mac") ? "⌘↵" : "Ctrl ↵"}</kbd>;
  const context = [request.actor, question?.header].filter(Boolean).join(" · ");
  function option(index: number) {
    const item = question.options[index];
    const selected = draft.selected.includes(index);
    return <button type="button" data-answer="" aria-pressed={selected} disabled={pending} onClick={e => {
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed && e.currentTarget.contains(selection.anchorNode)) return;
      choose(index);
    }}>
      <span className="interactionOptionText">
        <span dir="auto">{item?.label ?? "Other"}</span>
        {item?.description && <small dir="auto">{item.description}</small>}
      </span>
      {question.multiSelect
        ? <span className="interactionCheck" aria-hidden="true">{selected && <Check/>}</span>
        : <kbd aria-hidden="true">{index === other ? question.options.length + 1 : index + 1}</kbd>}
    </button>;
  }

  return <div className="interactionCard" ref={card} tabIndex={0} role="group" aria-labelledby={title}
    aria-busy={pending} onKeyDown={keyDown}>
    {request.kind === "approval" ? <>
      <div className="interactionBody">
        {context && <small>{context}</small>}
        <div className="interactionHeading" id={title} dir="auto">{request.message}</div>
        {request.detail && <pre className="interactionDetail" tabIndex={0}>{request.detail}</pre>}
      </div>
      {request.always && <small className="interactionScope" id={title + "-scope"}>{request.always}</small>}
      <div className="interactionActions interactionApproval">
        <button type="button" disabled={pending} onClick={() => void send({ action: "deny" })}>Deny</button>
        {request.session && <button type="button" disabled={pending}
          onClick={() => void send({ action: "session" })}>{request.session}</button>}
        {request.always && <button type="button" disabled={pending} aria-describedby={title + "-scope"}
          onClick={() => void send({ action: "always" })}>Always allow</button>}
        <button type="button" className="interactionPrimary" disabled={pending}
          onClick={() => void send({ action: "once" })}>{request.label}{hint}</button>
      </div>
    </> : <>
      <div className="interactionBody" key={page}>
        {context && <small>{context}</small>}
        <div className="interactionHeader">
          {questions.length > 1 && <span className="interactionPage">{page + 1}/{questions.length}</span>}
          <span className="interactionHeading" id={title} dir="auto" aria-live="polite">{question.question}</span>
          <button type="button" disabled={pending} aria-expanded={!collapsed}
            aria-label="View question options" onClick={() => setCollapsed(!collapsed)}><ChevronRight/></button>
          <button type="button" disabled={pending} aria-label="Dismiss question"
            onClick={() => void send({ action: "dismiss" })}><X/></button>
        </div>
        {!collapsed && <div className="interactionOptions">
          {question.options.map((item, index) => <Fragment key={index}>
            {option(index)}
            {item.preview && draft.selected.includes(index) &&
              <pre className="interactionPreview" tabIndex={0}>{item.preview}</pre>}
          </Fragment>)}
          <div className={freeText ? "interactionFreeText" : "interactionOther"}>
            {!freeText && option(other)}
            <textarea ref={field} rows={1} maxLength={4000} placeholder="Type your own answer here"
              aria-label={freeText ? "Your answer" : "Other option"}
              disabled={pending} value={draft.other} onChange={e => {
                const selected = draft.selected.includes(other) ? draft.selected :
                  question.multiSelect ? [...draft.selected, other] : [other];
                setDrafts(drafts.with(page, { selected, other: e.target.value }));
              }}/>
          </div>
        </div>}
      </div>
      {!collapsed && <div className="interactionActions">
        {page > 0 && <button className="interactionBack" type="button" disabled={pending}
          onClick={() => go(page - 1)}><ChevronLeft/>Back</button>}
        <button type="button" disabled={pending}
          onClick={() => advance({ selected: [], other: "" })}>Skip</button>
        <button type="button" className="interactionPrimary" disabled={!ready || pending}
          onClick={() => advance(draft)}>{pending ? "Sending…" : last ? "Submit" : "Next"}{hint}</button>
      </div>}
    </>}
    {error && <div role="alert">{error}</div>}
  </div>;
}
