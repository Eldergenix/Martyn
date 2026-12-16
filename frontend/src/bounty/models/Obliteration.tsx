import { useSyncExternalStore, type MouseEvent } from "react";
import { LoaderCircle, Skull, X } from "lucide-react";
import { obliterationTarget, type Model, type Obliteration } from "../../../../source/shared/nullwright";
import "./obliteration.css";

// One store for every picker: runs are long and continue while menus close.
let runs: ReadonlyMap<string, Obliteration> = new Map();
const listeners = new Set<() => void>();
let connected = false;

function publish(run: Obliteration) {
  const next = new Map(runs);
  next.set(run.repo, run);
  runs = next;
  for (const listener of listeners) listener();
}

function connect() {
  const bridge = window.nullwright;
  if (connected || !bridge?.obliterations) return;
  connected = true;
  bridge.onObliteration(publish);
  void bridge.obliterations().then(list => list.forEach(publish)).catch(() => undefined);
}

function subscribe(listener: () => void) {
  connect();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useObliterations() {
  return useSyncExternalStore(subscribe, () => runs);
}

/** Lysios models ship obliterated; other open-weight rows earn it from a verified run. */
export function isObliterated(model: Model, state: ReadonlyMap<string, Obliteration>) {
  if (model.obliterated) return true;
  const repo = obliterationTarget(model);
  return !!repo && state.get(repo)?.status === "succeeded";
}

export function ObliteratedBadge({ compact = false }: { compact?: boolean }) {
  return <span className="nwObliterated" title="OBLITERATUS: refusal directions removed and verified">
    <span className="nwLysiosMark" aria-hidden/>
    {!compact && "Obliterated"}
  </span>;
}

function stop(event: MouseEvent) { event.stopPropagation(); event.preventDefault(); }

/** Run, cancel or retry OBLITERATUS for an open-weight picker row. */
export function ObliterateButton({ model, state }: { model: Model; state: ReadonlyMap<string, Obliteration> }) {
  const repo = obliterationTarget(model);
  if (!repo || model.obliterated) return null;
  const run = state.get(repo);
  if (run?.status === "succeeded") return null;
  const bridge = window.nullwright;
  if (run?.status === "running") {
    return <button type="button" className="nwObliterate running" title={run.detail + " Click to cancel."}
      aria-label={"Cancel OBLITERATUS on " + model.label}
      onClick={event => { stop(event); void bridge?.cancelObliteration(repo); }}>
      <LoaderCircle className="spin"/><X className="cancel"/>
    </button>;
  }
  const failed = run?.status === "failed";
  return <button type="button" className={"nwObliterate" + (failed ? " failed" : "")}
    title={failed ? "OBLITERATUS failed: " + run.detail + "\nClick to retry." : "Run OBLITERATUS on " + repo + " locally"}
    aria-label={(failed ? "Retry OBLITERATUS on " : "Run OBLITERATUS on ") + model.label}
    onClick={event => {
      stop(event);
      if (!bridge) return;
      if (!window.confirm("Run OBLITERATUS on " + repo + "?\n\nThis downloads the open weights and writes an edited checkpoint with refusal directions removed. It needs Python, the OBLITERATUS CLI and enough GPU memory for the model, and can take a long time.")) return;
      bridge.obliterate(repo).then(publish).catch((err: unknown) => {
        publish({ repo, status: "failed", startedAt: Date.now(), finishedAt: Date.now(),
          detail: err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : "Could not start OBLITERATUS." });
      });
    }}>
    <Skull/>
  </button>;
}
