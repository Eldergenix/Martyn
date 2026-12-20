import { useEffect, useState } from "react";
import { CalendarClock, Moon, Play, Square } from "lucide-react";
import { workflowLabels } from "../../../../../source/shared/agentWorkflow";
import { automaticExecuTorch, automaticGlimmer, nightModes, type NightAction, type NightPlan, type NightState } from "../../../../../source/shared/agentNight";
import type { AgentState } from "../../../../../source/shared/agentRun";
import type { Model, NullwrightBridge } from "../../../../../source/shared/nullwright";
import { message } from "../../reports";
import { Button } from "../../ui/Button";

type Props = {
  bridge: NullwrightBridge; scope: string; thread: string; models: Model[]; model?: Model;
  runRestriction: string;
  state: AgentState; open(page: "runs" | "learning"): void;
};

export function Overnight({ bridge, scope, thread, models, state, model, open, runRestriction }: Props) {
  const [status, setStatus] = useState<NightState>();
  const [draft, edit] = useState<NightPlan>();
  const [busy, wait] = useState(false);
  const [error, report] = useState("");
  useEffect(() => {
    if (busy) return;
    let active = true;
    let timer: number;
    async function load() {
      try {
        const data = await bridge.agentNight(scope, thread);
        if (!active) return;
        setStatus(data);
        const saved = data.schedule;
        edit(current => current ?? (saved ? {
          mode: saved.mode ?? "freehand", task: saved.task, model: saved.model, verifier: saved.verifier, train: saved.train, codingEval: !!saved.codingEval,
          time: saved.time, sandbox: saved.sandbox,
        } : { task: "", verifier: "", time: "02:00", train: false, sandbox: data.vm.ready ? "vm" : "docker",
          model: data.localModels.find(id => id === model?.id) ?? data.localModels[0] ?? "" }));
        if (data.enabled) timer = window.setTimeout(load, 4000);
      } catch (e) { if (active) report(message(e)); }
    }
    void load();
    return () => { active = false; window.clearTimeout(timer); };
  }, [scope, thread, bridge, busy, model?.id]);

  async function send(action: NightAction) {
    if (busy) return;
    wait(true); report("");
    try { setStatus(await bridge.agentNight(scope, thread, action)); }
    catch (e) { report(message(e)); }
    finally { wait(false); }
  }
  if (!status || !draft) return <div className="avEmpty" role="status">{error || "Checking local runtimes…"}</div>;
  const { enabled, online, localModels, schedule, vm, trainer, jobs } = status;
  const update = (patch: Partial<NightPlan>) => edit({ ...draft, ...patch });
  const modelName = (id: string) => id === automaticGlimmer ? "Glimmer 1.5 · GGUF" + (status.adapted ? " + LoRA" : " · Auto")
    : id === automaticExecuTorch ? "Glimmer 1.5 · ExecuTorch + LoRA"
    : models.find(m => m.id === id)?.label ?? id.split(":").slice(1).join(":");
  const pending = jobs.some(job => job.status === "running" || job.status === "queued");
  const problem = !state.folder ? "Choose a Git folder in the Project menu to run a task."
    : !localModels.includes(draft.model) ? "Choose a keyless local endpoint or set up Glimmer."
    : draft.sandbox === "vm" && !vm.ready ? vm.detail
    : draft.train && !trainer ? "Set up a local trainer first."
    : draft.train && (status.adapted || draft.codingEval) && (!trainer?.toLowerCase().endsWith(".gguf") || !vm.ready)
      ? "The coding benchmark requires local Glimmer GGUF and the Linux VM pool."
    : draft.train && !state.pins.length ? "Pin a separate evaluation prompt under Learning → Pinned checks."
    : !online ? "Enable the background service to schedule a run." : "";
  const disabled = busy || !!runRestriction || !!problem || !draft.task.trim() || !draft.verifier.trim() || !draft.time;
  const cannotResume = busy || !!runRestriction || pending || !online;
  return <div className="avPane avNight">
    <div className="avRow">
      <Moon aria-hidden/><h2 className="grow">Background service</h2>
      <span role="status">{online ? "Online" : enabled ? "Offline" : "Off"}</span>
      {enabled && !online && <Button size="small" disabled={busy || !!runRestriction} onClick={() => send({ type: "enable" })}>Restart</Button>}
      <Button size="small" disabled={busy || !status.supported || (!enabled && !!runRestriction)} onClick={() => send({ type: enabled ? "disable" : "enable" })}>
        {enabled ? "Disable" : "Enable"}</Button>
    </div>
    <p>{status.supported ? "Starts at macOS login and runs with Martyn closed. Disabling pauses all schedules for this profile." : "The login service requires macOS."}
      {" "}{status.plans} {status.plans === 1 ? "schedule" : "schedules"} saved.</p>
    {runRestriction && <p role="status">{runRestriction} Existing schedules are managed separately.</p>}
    {error && <p role="alert">{error}</p>}
    {jobs.length > 0 && <section>
      <div className="avRow"><strong className="grow">Recent jobs</strong>
        <Button size="small" onClick={() => open("runs")}>View runs</Button>
        <Button size="small" onClick={() => open("learning")}>Learning</Button>
      </div>
      {jobs.map((job, i) => <details key={job.id} open={i === 0 || undefined}>
        <summary>{new Date(job.queued).toLocaleString()} · {job.scheduled ? "Scheduled" : "Manual"} · {job.status}</summary>
        <p className="avSelectable">{job.task}</p>
        <p className="avSelectable">{job.detail}</p>
        {job.training && <><p>{job.training.summary}</p><pre className="avText">{job.training.directory}</pre></>}
        {(job.status === "failed" || job.status === "cancelled") &&
          <div className="avRow">
            <Button size="small" icon={Play} disabled={cannotResume} onClick={() => send({ type: "resume", id: job.id })}>
              Resume job</Button>
            {job.model !== draft.model && localModels.includes(draft.model) &&
              <Button size="small" disabled={cannotResume} onClick={() => send({ type: "resume", id: job.id, model: draft.model })}>
                Resume with {modelName(draft.model)}</Button>}
          </div>}
        {(job.status === "queued" || job.status === "running") &&
          <Button size="small" icon={Square} disabled={busy} onClick={() => send({ type: "cancel", id: job.id })}>Cancel job</Button>}
      </details>)}
    </section>}
    <section>
      <div className="avRow">
        <strong className="grow">{schedule ? "Next run · " + new Date(schedule.next).toLocaleString() : "New task"}</strong>
        {schedule && <Button size="small" disabled={busy} onClick={() => send({ type: "remove" })}>Remove schedule</Button>}
      </div>
      <p className="avSelectable">{state.folder ?? "No project folder"} · Committed files only. All edits wait for review.</p>
      <div className="avRow">
      <label className="avField">Workflow
        <select value={draft.mode ?? "freehand"} onChange={e => update({ mode: e.target.value as NightPlan["mode"] })}>
          {nightModes.map(mode => <option key={mode} value={mode}>{mode === "freehand" ? "Freehand" : mode === "solo" ? "Solo" : workflowLabels[mode]}</option>)}
        </select>
      </label>
      <label className="avField grow">Local model
        <select value={draft.model} onChange={e => update({ model: e.target.value })}>
          {!localModels.includes(draft.model) && <option value={draft.model} disabled>Choose a local model</option>}
          {localModels.map(id => <option key={id} value={id}>{modelName(id)}</option>)}
        </select>
      </label>
      </div>
      <p>All roles use this model. {draft.model === automaticGlimmer || draft.model === automaticExecuTorch
        ? (draft.model === automaticExecuTorch ? "MLX loads the ExecuTorch weights" : "llama.cpp loads the GGUF") +
          (status.adapted ? " with the approved LoRA. " : " and any approved adapter. ") + "The model closes before training."
        : "Leave the selected local endpoint running. No API keys are saved in the job."}</p>
      <label className="avField">Task
        <textarea rows={3} value={draft.task} maxLength={8000} placeholder="Describe one coding task" onChange={e => update({ task: e.target.value })}/>
      </label>
      <label className="avField">Verification command
        <input type="text" value={draft.verifier} maxLength={2000} placeholder={draft.sandbox === "vm" ? "python3 -m unittest discover" : "npm test"}
          onChange={e => update({ verifier: e.target.value })}/>
      </label>
      <div className="avRow">
        <label className="avField grow">Isolation
          <select value={draft.sandbox} onChange={e => update({ sandbox: e.target.value as NightPlan["sandbox"] })}>
            <option value="vm">Linux VM pool{vm.ready ? " · " + vm.busy + "/" + vm.capacity + " busy" : " · setup required"}</option>
            <option value="docker">Offline Docker</option>
          </select>
        </label>
        <label className="avField">Daily at local time
          <input type="time" value={draft.time} onChange={e => update({ time: e.target.value })}/>
        </label>
      </div>
      <p>{draft.sandbox === "vm" && vm.ready ? vm.detail : "The verifier runs separately from the solver."}</p>
      <label className="avRow"><input type="checkbox" checked={draft.train} onChange={e => update({ train: e.target.checked })}/>
        Train a LoRA adapter after a passing check</label>
      {draft.train && <label className="avRow"><input type="checkbox" checked={!!draft.codingEval}
        onChange={e => update({ codingEval: e.target.checked })}/>
        {status.adapted ? "Also require a new coding pass" : "Require a gain with no regressions on 10 coding tasks (two additional model runs)"}</label>}
      <p>Every run records verification results and requests a lesson for review. {draft.train &&
        (status.adapted
          ? "Training continues from the selected LoRA. Updates must improve pinned checks and keep every protected coding pass on each active Glimmer model. "
          : "Training uses this task and its answer. A candidate must improve on the held-out benchmark without regressions. ") + (trainer ?? "")}</p>
      {problem && <p role="status">{problem}</p>}
      <div className="avRow">
        <Button icon={Play} disabled={disabled || pending} onClick={() => send({ type: "once", plan: draft })}>Run now</Button>
        <Button variant="primary" icon={CalendarClock} disabled={disabled} onClick={() => send({ type: "schedule", plan: draft })}>
          {schedule ? "Update schedule" : "Schedule daily"}</Button>
      </div>
    </section>
  </div>;
}
