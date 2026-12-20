import { useState } from "react";
import { ArrowLeft, Pin, Plus, RotateCcw, X } from "lucide-react";
import type { AgentAction, AgentState } from "../../../../../source/shared/agentRun";
import type { Lesson, LessonAction } from "../../../../../source/shared/agentLearning";
import type { Model } from "../../../../../source/shared/nullwright";
import { Button } from "../../ui/Button";

type Props = { state: AgentState; act(action: AgentAction): Promise<boolean>; busy: boolean; model?: Model };
const sections = ["Lessons", "Pinned checks", "Local training"] as const;

export function Learning(props: Props) {
  const [page, show] = useState<typeof sections[number]>("Lessons");
  const [id, inspect] = useState("");
  const { lessons } = props.state;
  const selected = lessons.find(item => item.id === id);
  return <div className="avPane">
    <div className="segments" role="group" aria-label="Learning views">
      {sections.map(label => <button type="button" key={label} aria-pressed={page === label} onClick={() => show(label)}>{label}</button>)}
    </div>
    {page === "Local training" ? <Training {...props}/> : page === "Pinned checks" ? <Pins {...props}/> :
      selected ? <LessonReview {...props} key={selected.id + selected.history.length} item={selected} back={() => inspect("")} pins={() => show("Pinned checks")}/> : <>
        <p>Agent proposals wait for review. Corrections and verification results stay in this chat until you test and share them.</p>
        {!lessons.length && <div className="avEmpty">
          <h2>No lessons yet</h2><p>Leave a correction under Runs or add a verification command to a coding task.</p>
        </div>}
        {lessons.map(item => <section key={item.id}>
          <div className="avRow"><strong className="grow">{item.kind} · {item.topic}</strong><small>{item.state}</small>
            <Button size="small" onClick={() => inspect(item.id)}>Review</Button></div>
          <div className="avSelectable" dir="auto">{item.text}</div>
          <p>{item.source} · {item.outcome}</p>
        </section>)}
      </>}
  </div>;
}

function LessonReview({ item, state, act, busy, back, pins, model }: Props & { item: Lesson; back(): void; pins(): void }) {
  const [text, edit] = useState(item.text);
  const draft = item.state === "pending" || item.state === "session";
  const changed = text.trim() !== item.text;
  const count = state.pins.length;
  const review = (action: LessonAction) => act({ type: "lesson", id: item.id, action,
    ...(action === "accept" && changed && { correction: text.trim() }),
    ...((action === "promote" || action === "recheck") && { model: model?.id }),
  });
  return <section>
    <div className="avRow"><Button variant="subtle" size="small" onClick={back} icon={ArrowLeft}>Lessons</Button>
      <strong className="grow">{item.kind} · {item.topic}</strong><small>{item.state}</small></div>
    <p>{item.source} · {item.model} · run {item.run}</p>
    {draft ? <textarea rows={4} aria-label="Lesson text" value={text} maxLength={1000} disabled={busy} onChange={e => edit(e.target.value)}/> :
      <pre className="avText">{item.text}</pre>}
    <p className="avSelectable">{item.reason}</p>
    <div role="status">{item.outcome}</div>
    <div className="avRow">
      {draft && <>
        <Button size="small" disabled={busy || !text.trim() || (!changed && item.state === "session")} onClick={() => void review("accept")}>
          {item.state === "pending" ? "Accept for chat" : "Save correction"}</Button>
        <Button size="small" disabled={busy} onClick={() => void review("reject")}>Reject</Button>
      </>}
      {(item.state === "shared" || item.state === "session") &&
        <Button size="small" disabled={busy} icon={RotateCcw} onClick={() => void review("rollback")}>Roll back</Button>}
    </div>
    {(draft || item.state === "shared") && <>
      <p>Project lessons must pass every pinned check. A failed recheck rolls back a shared lesson.</p>
      {changed ? <p>Save the correction before sharing.</p> : !count ? <Button size="small" icon={Pin} onClick={pins}>Add a pinned check</Button> :
        !model ? <p>Choose a model in chat for evaluation.</p> : <>
          <p>Evaluation sends the pinned prompts to {model.label} with and without the lesson. This uses {2 * count} calls.</p>
          <Button size="small" disabled={busy} onClick={() => void review(item.state === "shared" ? "recheck" : "promote")}>
            {item.state === "shared" ? "Recheck lesson" : "Test and share with project"}</Button>
        </>}
    </>}
    <details><summary>Version history · {item.history.length}</summary>
      {item.history.slice().reverse().map((revision, i) => <section key={i}>
        <strong>{revision.outcome}</strong>
        <p>{new Date(revision.at).toLocaleString()} · {revision.state} · {revision.evaluation?.model ?? revision.model}</p>
        <p>{revision.reason}</p><pre className="avText">{revision.diff || revision.text}</pre>
      </section>)}
    </details>
  </section>;
}

function Pins({ state: { pins, lessons }, act, busy }: Props) {
  const [prompt, setPrompt] = useState(""), [expected, setExpected] = useState("");
  async function add() {
    if (await act({ type: "pin", prompt, expected })) { setPrompt(""); setExpected(""); }
  }
  return <>
    <p>Pin up to five short tasks that have one exact answer. Choose a prompt related to the lesson. Expected answers stay on this device.</p>
    {pins.map(pin => {
      const active = lessons.some(row => row.state === "shared" && row.evaluation?.pins.includes(pin.id));
      return <section key={pin.id}>
        <div className="avRow"><strong dir="auto" className="grow avSelectable">{pin.prompt}</strong>
          {active ? <small>In use</small> : <button type="button" className="icon" disabled={busy} aria-label="Remove check"
            onClick={() => void act({ type: "unpin", id: pin.id })}><X/></button>}
        </div>
        <pre className="avText">{pin.expected}</pre>
      </section>;
    })}
    {pins.length < 5 && <section>
      <label className="avField">Prompt<textarea rows={2} maxLength={2000} disabled={busy} value={prompt} onChange={e => setPrompt(e.target.value)}/></label>
      <label className="avField">Expected answer<textarea rows={2} maxLength={1000} disabled={busy} value={expected} onChange={e => setExpected(e.target.value)}/></label>
      <Button size="small" icon={Plus} disabled={busy || !prompt.trim() || !expected.trim()} onClick={() => void add()}>Pin check</Button>
    </section>}
  </>;
}

function Training({ state, act, busy }: Props) {
  const [selected, select] = useState<string[]>([]);
  const [benchmark, requireGain] = useState(false);
  const verified = state.runs.filter(run => run.status === "completed" && run.verifier && run.checks.some(c => c.pinned));
  const report = state.training;
  return <>
    <h2>Local LoRA training</h2>
    <p>Choose completed runs with a verification command from Setup. Preparation saves prompts, responses and outcomes on this device. Include a passing task.</p>
    {verified.map(run => <section key={run.id}>
      <label className="avRow"><input type="checkbox" checked={selected.includes(run.id)} disabled={busy}
        onChange={e => select(e.target.checked ? [...selected, run.id] : selected.filter(id => id !== run.id))}/>
        <span className="grow" dir="auto">{run.task}</span>
        <small>Exit {run.checks.findLast(c => c.pinned)?.exitCode}</small></label>
    </section>)}
    {!verified.length && <p>No eligible runs in this chat.</p>}
    <section>
      <p>Glimmer trains rank-8 adapters across 52 layers on Apple silicon with MLX. Transformers models use PEFT. Training requires separate evaluation examples. Managed Glimmer loads accepted updates on its next run.</p>
      <label className="avRow"><input type="checkbox" checked={benchmark} disabled={busy}
        onChange={e => requireGain(e.target.checked)}/>
        Require a coding gain with no regressions</label>
      {benchmark && <p>An installed LoRA protects its passing tasks on each active Glimmer model. This option also requires a new pass. Without an installed LoRA, it compares 10 GGUF tasks before and after training in offline VMs.</p>}
      <div className="avRow">
        <Button size="small" disabled={busy || !selected.length} onClick={() => void act({ type: "train", runs: selected, action: "prepare" })}>Prepare data</Button>
        <Button size="small" disabled={busy || !selected.length} onClick={() => void act({ type: "train", runs: selected, action: benchmark ? "benchmark" : "train" })}>Train locally</Button>
      </div>
      {report && <div role="status"><strong>{report.status}</strong><p>{report.summary}</p>
        {report.status === "promoted" && <Button size="small" icon={RotateCcw} disabled={busy}
          onClick={() => void act({ type: "rollbackTraining", id: report.id })}>Roll back adapter</Button>}
        <pre className="avText">{report.directory}{report.checkpoint && "\n" + report.checkpoint}</pre>
      </div>}
    </section>
  </>;
}
