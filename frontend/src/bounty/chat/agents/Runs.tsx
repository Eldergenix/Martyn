import { useState } from "react";
import { automaticExecuTorch, automaticGlimmer } from "../../../../../source/shared/agentNight";
import { Activity, Check, GitFork, RefreshCw } from "lucide-react";
import type { AgentAction, AgentMode, AgentState } from "../../../../../source/shared/agentRun";
import { Button } from "../../ui/Button";
import { DiffSummary } from "../DiffSummary";

type Props = {
  modelLabel(id: string): string; state: AgentState; labels: Record<AgentMode, string>; busy: boolean;
  act(action: AgentAction): Promise<boolean>; fork(id: string): void; setup(): void;
};

export function Runs({ state, busy, act, fork, labels, setup, modelLabel }: Props) {
  const [id, open] = useState<string>();
  const [correction, edit] = useState("");
  const { runs } = state;
  const run = runs.find(record => record.id === id) ?? runs[0];
  if (!run) return <div className="avEmpty">
    <Activity/><h2>No agent runs in this chat</h2><p>Choose a workflow and send your next message to start a run.</p>
    <Button onClick={setup}>Choose a workflow</Button>
  </div>;
  const complete = run.status === "completed";
  // Past overnight jobs can predate activation. Today's picker cannot attest to their adapter.
  const runModel = (id: string) => {
    if (id !== automaticGlimmer && id !== automaticExecuTorch) return modelLabel(id);
    return "Muse Glimmer 1.5 · " + (id === automaticGlimmer ? "GGUF" : "ExecuTorch") + (run.background ? "" : " + LoRA");
  };
  const feedback = async (accepted: boolean) => {
    if (await act({ type: "feedback", run: run.id, accepted, correction: correction.trim() || undefined })) edit("");
  };
  return <div className="avSplit">
    <div className="avList" role="group" aria-label="Runs">
      {runs.map(row => <button type="button" key={row.id} aria-pressed={run.id === row.id} disabled={busy}
        onClick={() => { open(row.id); edit(""); }}>
        {row.parent && <GitFork aria-label="Fork"/>}
        <span><bdi>{row.task}</bdi><small>{row.background ? "Overnight" : labels[row.mode]} · {row.status}</small></span>
      </button>)}
    </div>
    <div className="avPane" key={run.id}>
      <div className="avRow">
        <h2 className="grow">{labels[run.mode]}</h2>
        {complete && !run.background && <Button size="small" icon={GitFork} disabled={busy || runs.some(row => row.status === "running")}
          onClick={() => fork(run.id)}>Fork here</Button>}
      </div>
      <p role="status">{run.status} · {new Date(run.at).toLocaleString()} · {run.toolCalls} tool calls</p>
      <p title={run.model}>{runModel(run.model)}</p>
      {run.parent && <p>Forked from run {run.parent.run}</p>}
      <div className="avTask" dir="auto">{run.task}</div>
      {run.detail && <p className="avSelectable">{run.detail}</p>}
      {!!run.tasks.length && <section>
        <strong>Tasks</strong>
        {run.tasks.map(task => <details key={task.id}>
          <summary>{task.subject} · {task.status.replace("_", " ")}</summary>
          <p>{task.id} · {task.owner || "Unassigned"}{task.blockedBy.length > 0 && " · Waiting for " + task.blockedBy.join(", ")}</p>
          <p>{task.description}</p>
        </details>)}
      </section>}
      {!!run.steps.length && <section>
        <strong>Agent activity</strong>
        {run.steps.map(step => <details key={step.id}>
          <summary>{step.role} · {step.state}</summary>
          <p title={step.model}>{runModel(step.model)}</p>
          {step.output && <pre className="avText" tabIndex={0}>{step.output}</pre>}
        </details>)}
      </section>}
      {!!run.recentTools.length && <details>
        <summary>Tool activity{run.toolCalls > run.recentTools.length && " · latest " + run.recentTools.length}</summary>
        {run.recentTools.map(call => <details key={call.id}>
          <summary>{call.node} · {call.name} · {call.elapsed === undefined ?
            run.status === "running" ? "in progress" : "no recorded result" : call.elapsed + " ms"}{call.truncated && " · excerpt"}</summary>
          <pre className="avText" tabIndex={0}>{call.args}{call.output !== undefined && "\n" + call.output}</pre>
        </details>)}
      </details>}
      {run.answer && <details><summary>Answer</summary><pre className="avText" tabIndex={0}>{run.answer}</pre></details>}
      {run.memory && <details><summary>Memory</summary><pre className="avText" tabIndex={0}>{run.memory}</pre></details>}
      {!!run.checks.length && <section>
        <strong>Verification</strong>
        {run.checks.map((check, i) => <details key={i}>
          <summary className={check.exitCode ? "danger" : undefined}>{check.pinned ? "Pinned" : "Agent"} · Exit {check.exitCode} · <bdi>{check.command}</bdi>{check.truncated && " · excerpt"}</summary>
          <pre className="avText" tabIndex={0}>{check.output || "No output"}</pre>
        </details>)}
      </section>}
      {run.diff && <section>
        <strong>Sandbox changes</strong>
        <DiffSummary text={run.diff}/>
        <details><summary>Full patch</summary><pre className="avText" tabIndex={0} dir="ltr">{run.diff}</pre></details>
        {run.applied ? <p className="avRow"><Check/>Applied to the folder</p> : complete && <>
          <p>Review the patch before applying changes to {state.folder ?? "the project folder"}.</p>
          <Button size="small" disabled={busy || !state.folder} onClick={() => void act({ type: "apply", run: run.id, diff: run.diff! })}>Apply patch…</Button>
        </>}
      </section>}
      {complete && <section>
        <strong>Feedback{run.feedback && " · " + run.feedback}</strong>
        <p>Rate the result. A correction becomes a lesson for this chat. Your files stay unchanged.</p>
        <textarea rows={2} maxLength={1000} disabled={busy} value={correction} onChange={e => edit(e.target.value)}
          aria-label="Correction" placeholder="Optional correction for the next run"/>
        <div className="avRow">
          <Button size="small" disabled={busy} onClick={() => void feedback(true)}>Accept result</Button>
          <Button size="small" disabled={busy} onClick={() => void feedback(false)}>Reject result</Button>
        </div>
      </section>}
    </div>
  </div>;
}
