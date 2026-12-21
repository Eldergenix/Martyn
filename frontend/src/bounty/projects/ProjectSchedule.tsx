import { useEffect, useState } from "react";
import { Clock, ChevronRight } from "lucide-react";
import type { NullwrightBridge } from "../../../../source/shared/nullwright";
import type { NightState } from "../../../../source/shared/agentNight";
import type { Thread } from "../chat/history";
import { message } from "../reports";

// Keep the existing scheduler and its permissions authoritative. Opening a
// project tab reads a single thread, never starts a job or enables the service.
export function ProjectSchedule({ bridge, threads, source, choose, manage, disabled }: {
  bridge: NullwrightBridge; threads: Thread[]; source: Thread;
  choose(id: string): void; manage(): void; disabled: boolean;
}) {
  const [state, setState] = useState<NightState>();
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    let timer: number;
    async function read() {
      try {
        const next = await bridge.agentNight("project-" + source.projectId, source.id);
        if (!live) return;
        setState(next);
        setError("");
        if (next.enabled) timer = window.setTimeout(read, 10000);
      } catch (err) { if (live) setError(message(err)); }
    }
    void read();
    return () => { live = false; window.clearTimeout(timer); };
  }, [bridge, source.id, source.projectId]);
  const schedule = state?.schedule;
  return <section className="pj-schedule">
    <label>Conversation
      <select value={source.id} onChange={e => choose(e.target.value)}>
        {threads.filter(t => !t.archived || t.id === source.id).map(t =>
          <option key={t.id} value={t.id}>{t.coordinator ? "Coordinator" : t.title}</option>)}
      </select>
    </label>
    {error ? <p role="alert">{error}</p> : !state ? <p role="status">Loading schedule…</p> : <>
      <div><Clock/>{schedule ? <><strong>{schedule.task}</strong>
        <p>Daily at {schedule.time} · {state.enabled ? "Next run " + new Date(schedule.next).toLocaleString() : "Paused"}</p></>
        : <p>No scheduled tasks for this conversation.</p>}
        <button className="secondary" disabled={disabled || !!source.archived} onClick={manage}>
          {schedule ? "Manage schedule" : "Schedule a task"}<ChevronRight/></button>
      </div>
      {state.jobs.filter(job => job.scheduled).map(job => <article key={job.id}>
        <strong>{job.task}</strong><p>{new Date(job.queued).toLocaleString()} · {job.status}</p>
      </article>)}
    </>}
  </section>;
}
