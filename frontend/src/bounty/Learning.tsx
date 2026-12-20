import { useEffect, useState } from "react";
import { FolderOpen, PencilLine, RefreshCw, ThumbsDown, ThumbsUp } from "lucide-react";
import type { NullwrightBridge } from "../../../source/shared/nullwright";
import type { LearningAction, LearningStatus } from "../../../source/shared/learning";
import type { Turn } from "./chat/history";
import { message } from "./reports";
import "./learning.css";

export function LearningSettings({ bridge }: { bridge: NullwrightBridge }) {
  const [status, setStatus] = useState<LearningStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [notice, setNotice] = useState("");
  const tuning = status?.tuning;

  // Automatic training may start while Settings is open. Refresh more often during a job.
  useEffect(() => {
    const working = status?.scanning || status?.tuning?.running;
    if (busy || error || (status && !working && !(status.enabled && status.tuning?.enabled))) return;
    let active = true;
    const timer = window.setTimeout(() => {
      bridge.learning().then(next => { if (active) setStatus(next); }, err => { if (active) setError(message(err)); });
    }, !status ? 0 : working ? 1500 : 30000);
    return () => { active = false; clearTimeout(timer); };
  }, [bridge, status, busy, error]);

  async function change(action?: LearningAction) {
    setBusy(true);
    setError("");
    setNotice("");
    setConfirm(false);
    try {
      const next = await bridge.learning(action);
      setStatus(next);
      if (action?.type === "export" && next.exportPath) setNotice("Saved to " + next.exportPath);
      if (action?.type === "forget" && !next.error) setNotice(next.tuning ? "Lessons cleared and original weights restored." : "Task lessons cleared.");
    } catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }

  return <section className="group learningSettings" aria-busy={busy}>
    <header><h2>Glimmer 1.5 learning</h2>
      <p>Martyn keeps lessons on this computer. Only local Glimmer uses them. Clean Slate chats skip both learning and recall.</p>
    </header>
    {status ? <>
      <label className="row"><div className="grow"><strong>Learn from every model</strong>
        <p>Keep short examples from completed replies across models. Project lessons stay in their project. Turn this off to pause learning and recall.</p></div>
        <input type="checkbox" disabled={busy} checked={status.enabled} onChange={e => change({ type: "enabled", enabled: e.target.checked })}/>
      </label>
      <div className="learningStats">
        <span><b>{status.lessons}</b>Task lessons</span>
        <span><b>{status.approved}</b>Approved</span>
        <span><b>{status.uses}</b>Uses</span>
        <span><b>{status.helpful}</b>Helpful</span>
      </div>
      {!!status.history?.checked && <p>Imported {status.history.imported} of {status.history.checked} older replies.
        Private content, incomplete work and unsafe examples are excluded.</p>}
      {!!status.models.length && <details><summary>Models in local lessons ({status.models.length})</summary><p>{status.models.join(" · ")}</p></details>}
      <label className="row"><div className="grow"><strong>Use Obsidian findings</strong>
        <p>Martyn reads local Markdown findings every 30 minutes while open. Your original notes stay untouched.</p>
        {status.vaultPath && <p>{status.vaultPath}</p>}</div>
        <input type="checkbox" disabled={busy || !status.enabled} checked={status.vault}
          onChange={e => change({ type: "vault", enabled: e.target.checked })}/>
      </label>
      <div className="learningButtons">
        <button className="secondary small" disabled={busy || !status.enabled} onClick={() => change({type:"chooseVault"})}><FolderOpen/>Choose folder</button>
        <button className="secondary small" disabled={busy || !status.enabled || !status.vault || !status.vaultPath || status.scanning}
          onClick={() => change({type:"rescan"})}><RefreshCw/>Rescan</button>
        {status.vault && <small role="status">{status.scanning ? "Indexing…" : status.notes + " notes indexed"}</small>}
      </div>
      {tuning && <div className="learningSection">
        <label className="row"><div className="grow"><strong>Automatic fine-tuning</strong>
          <p>After five idle minutes, Martyn can train attention, feed-forward and normalization scales in all 52 layers.
            It checks daily for eligible replies from every model outside projects and findings from your selected vault.
            Updates that pass quality and speed checks persist on this Mac. They apply to every native Glimmer 1.5 chat, including Clean Slate.
            Reset learning to restore the original weights.</p></div>
          <input type="checkbox" checked={tuning.enabled} disabled={busy || !status.enabled}
            onChange={e => change({ type: "tuning", enabled: e.target.checked })}/>
        </label>
        <p role="status">{!status.enabled || !tuning.enabled ? "Fine-tuning paused." : tuning.message}</p>
        <div className="learningMetrics">
          <strong>{tuning.active ? "Tuned weights" : "Original weights"}</strong>
          {tuning.active && <span>{tuning.layers ? tuning.layers + " of 52 layers" : "Final normalization only"}</span>}
          {!!tuning.changed && <span>{tuning.changed.toLocaleString()} scale values changed in the last update</span>}
          <span>{tuning.updates} {tuning.updates === 1 ? "update" : "updates"}</span>
          <span>{tuning.tasks} {tuning.tasks === 1 ? "task" : "tasks"}</span>
          <span>{tuning.notes} {tuning.notes === 1 ? "note" : "notes"}</span>
          {!!tuning.teachers?.length && <span>Trained on replies from {tuning.teachers.join(", ")}</span>}
          {tuning.performance && <>
            <span>Tasks passed {tuning.performance.before}/{tuning.performance.total} → {tuning.performance.after}/{tuning.performance.total}</span>
            <span>Median task time {(tuning.performance.beforeMs / 1000).toFixed(2)}s → {(tuning.performance.afterMs / 1000).toFixed(2)}s</span>
          </>}
          {tuning.before !== undefined && tuning.after !== undefined &&
            <span>Test loss (lower is better) {tuning.before.toFixed(4)} → {tuning.after.toFixed(4)}</span>}
          {tuning.latency !== undefined && <span>Short reply time {tuning.latency > 0 ? "+" : ""}{tuning.latency.toFixed(1)}%</span>}
        </div>
        <div className="learningButtons">
          <button className="secondary small" disabled={busy || !status.enabled || !tuning.enabled || status.scanning || tuning.running}
            onClick={() => change({ type: "tuneNow" })}>{tuning.running ? "Fine-tuning…" : "Fine-tune now"}</button>
          <button className="secondary small" disabled={busy || !status.enabled || tuning.running || !tuning.canRollback}
            onClick={() => change({ type: "rollbackWeights" })}>Restore previous weights</button>
        </div>
      </div>}
      <div className="learningSection">
        <strong>Recall strategy · {status.policy}</strong>
        <p role="status">{status.lastEvaluation || "No evaluation yet."}</p>
        <p>Each day, Martyn checks rated replies to decide how closely a lesson must match. Approve or correct a reply to include its excerpt in a local export.</p>
        <div className="learningButtons">
          <button className="secondary small" disabled={busy || !status.enabled} onClick={() => change({type:"evaluate"})}>Evaluate now</button>
          <button className="secondary small" disabled={busy || !status.canRollback} onClick={() => change({type:"rollback"})}>Restore previous strategy</button>
        </div>
      </div>
      <div className="learningSection">
        {confirm ? <>
          <strong>{tuning ? "Forget lessons and reset trained weights?" : "Forget learned tasks and feedback?"}</strong>
          <p>This permanently clears local task lessons and feedback{tuning && " and restores Glimmer’s original weights"}.
            Chat history, your vault and exported files stay intact.</p>
          <div className="learningButtons">
            <button className="secondary small" onClick={() => setConfirm(false)}>Cancel</button>
            <button className="secondary small danger" onClick={() => change({type:"forget"})}>{tuning ? "Reset learning" : "Forget lessons"}</button>
          </div>
        </> : <div className="learningButtons">
          <button className="secondary small" disabled={busy || !status.approved} onClick={() => change({type:"export"})}>Export approved examples</button>
          <button className="subtle small danger" disabled={busy} onClick={() => setConfirm(true)}>{tuning ? "Reset learning…" : "Forget task lessons…"}</button>
        </div>}
        {notice && <p role="status">{notice}</p>}
      </div>
    </> : !error && <p role="status">Loading local lessons…</p>}
    {(error || status?.error) && <div className="learningButtons">
      <p role="alert">{error || status?.error}</p>
      <button className="secondary small" disabled={busy} onClick={() => change()}>Refresh</button>
    </div>}
  </section>;
}

export function LearningFeedback({ bridge, turn }: { bridge: NullwrightBridge; turn: Turn }) {
  const [edit, setEdit] = useState(false);
  const [correction, setCorrection] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  async function rate(rating: "approved" | "rejected" | "corrected") {
    setBusy(true);
    setSaved("");
    setError("");
    try {
      await bridge.learning({ type:"feedback", id:turn.id, rating, ...(rating === "corrected" && {correction:correction.trim()}) });
      setSaved(rating === "approved" ? "Reply approved." : rating === "rejected" ? "Reply rejected." : "Correction saved.");
      setEdit(false);
    } catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }
  return <section className="learningFeedback" aria-label="Teach Glimmer">
    <strong>Teach Glimmer</strong>
    {!!turn.learning?.length && <p>Local sources used · {turn.learning.join(" · ")}</p>}
    {edit ? <form onSubmit={event => { event.preventDefault(); void rate("corrected"); }}>
      <textarea rows={3} autoFocus required minLength={2} maxLength={500} disabled={busy} value={correction}
        onChange={e => setCorrection(e.target.value)} aria-label="Correction" placeholder="What should Glimmer remember instead?"/>
      <div className="learningButtons">
        <button className="primary small" disabled={busy || correction.trim().length < 2}>Save correction</button>
        <button className="subtle small" type="button" disabled={busy} onClick={() => setEdit(false)}>Cancel</button>
        <small>{correction.length} / 500</small>
      </div>
    </form> : <>
      <p>Rate this reply as an example for future tasks. Your feedback stays on this computer.</p>
      <div className="learningButtons">
        <button className="secondary small" disabled={busy} onClick={() => rate("approved")}><ThumbsUp/>Approve</button>
        <button className="secondary small" disabled={busy} onClick={() => rate("rejected")}><ThumbsDown/>Reject</button>
        <button className="secondary small" disabled={busy} onClick={() => { setEdit(true); setSaved(""); setError(""); }}><PencilLine/>Correct</button>
      </div>
    </>}
    {error ? <p role="alert">{error}</p> : saved && <p role="status">{saved}</p>}
  </section>;
}
