import { useEffect, useRef, useState, type ReactNode } from "react";
import { Folder, Github, Gitlab, Globe, Play, Sigma, X } from "lucide-react";
import type { Model, NullwrightBridge } from "../../../../source/shared/nullwright";
import {
  fixStatusName, formalVerdictName, kindName, parseSecurityTarget, scanStatusName, severityName, statusName,
  type Finding, type Fix, type FormalCheck, type Scan, type SecurityTarget, type Severity, type TargetKind,
} from "../../../../source/shared/security";
import { message } from "../reports";
import { scanCapable } from "./useSecurity";
import { Button } from "../ui/Button";

export const kinds: TargetKind[] = ["github", "gitlab", "url", "folder"];
const kindShort: Record<TargetKind, string> = { github: "GitHub", gitlab: "GitLab", url: "Web app", folder: "Folder" };
const placeholder: Record<TargetKind, string> = {
  github: "owner/repository or https://github.com/owner/repository",
  gitlab: "group/project or https://gitlab.com/group/project",
  url: "https://app.example.com",
  folder: "/Users/you/projects/app",
};

export function KindIcon({ kind }: { kind: TargetKind }) {
  return kind === "github" ? <Github aria-hidden/> : kind === "gitlab" ? <Gitlab aria-hidden/> : kind === "url" ? <Globe aria-hidden/> : <Folder aria-hidden/>;
}

/** A dot and label, or with `chip` the compact tinted chip used in finding rows. */
export function SeverityBadge({ severity, chip }: { severity: Severity; chip?: boolean }) {
  return chip ? <span className="fd-sevChip" data-severity={severity}>{severityName[severity]}</span>
    : <span className="fd-sev" data-severity={severity}><i aria-hidden/>{severityName[severity]}</span>;
}

/** The latest Lean check of a finding. A counterexample backs the finding, so it takes the alarm tone. */
export function LeanVerdict({ check }: { check: FormalCheck }) {
  const tone = check.verdict === "counterexample" ? "bad" : check.verdict === "proven" ? "good" : "quiet";
  return <span className="fd-pill fd-lean" data-tone={tone} title={"Lean " + (check.kind === "proof" ? "proof" : "test") + ": " + check.statement}>
    <Sigma aria-hidden/><span className="fd-visually">Lean check: </span>{formalVerdictName[check.verdict]}</span>;
}

export function FindingStatus({ status }: { status: Finding["status"] }) {
  return <span className="fd-pill" data-tone={status === "fixed" ? "good" : status === "new" ? "new" : status === "in_progress" ? "busy" : "quiet"}>{statusName[status]}</span>;
}

export function ScanStatus({ status }: { status: Scan["status"] }) {
  return <span className="fd-pill" data-tone={status === "completed" ? "good" : status === "running" ? "busy" : status === "failed" ? "bad" : "quiet"}>
    {status === "running" && <i className="fd-pulse" aria-hidden/>}{scanStatusName[status]}</span>;
}

export function FixStatus({ status }: { status: Fix["status"] }) {
  return <span className="fd-pill" data-tone={status === "applied" ? "good" : status === "proposed" ? "new" : status === "drafting" ? "busy" : status === "failed" ? "bad" : "quiet"}>
    {status === "drafting" && <i className="fd-pulse" aria-hidden/>}{fixStatusName[status]}</span>;
}

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
export function ago(at: number | undefined, now = Date.now()) {
  if (!at) return "Never";
  const seconds = Math.round((at - now) / 1000);
  const steps: [number, Intl.RelativeTimeFormatUnit][] = [[60, "second"], [60, "minute"], [24, "hour"], [7, "day"], [4.35, "week"], [12, "month"], [Infinity, "year"]];
  let value = seconds;
  for (const [size, unit] of steps) {
    if (Math.abs(value) < size) return unit === "second" && Math.abs(value) < 45 ? "Just now" : relative.format(Math.round(value), unit);
    value /= size;
  }
  return "";
}
export const when = (at: number) => new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export function duration(scan: Scan, now = Date.now()) {
  const ms = (scan.finishedAt ?? now) - scan.startedAt;
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? s + "s" : s < 3600 ? Math.floor(s / 60) + "m " + (s % 60) + "s" : Math.floor(s / 3600) + "h " + Math.floor(s % 3600 / 60) + "m";
}
export const targetName = (targets: SecurityTarget[], id: string) => targets.find(t => t.id === id)?.label ?? "Removed target";

export function Modal({ title, close, busy, children }: { title: string; close: () => void; busy?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} className="chatDialog v-dialog fd-dialog" onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
    <header><h1>{title}</h1><button className="icon" title="Close" type="button" disabled={busy} onClick={close}><X/></button></header>
    {children}
  </dialog>;
}

/** The model that runs scans and fixes: the picker's model when it can use tools, else the first that can. */
export function defaultModel(models: Model[], selection: string) {
  const capable = models.filter(scanCapable);
  return (capable.find(m => m.id === selection) ?? capable[0])?.id ?? "";
}

function ModelSelect({ models, value, change }: { models: Model[]; value: string; change: (id: string) => void }) {
  const capable = models.filter(scanCapable);
  return <label>Model
    <select value={value} onChange={e => change(e.target.value)} required disabled={!capable.length}>
      {!capable.length && <option value="">No model can run scans</option>}
      {capable.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
    </select>
    <small>{capable.length ? "It reads the target with Nullwright's security tools and reports what it finds. Its reply opens in a chat of its own."
      : "Scans need an API model, such as OpenRouter, NotHoly, Hinoki or Lysios. Add one in Settings → Providers. Claude Code and Codex subscriptions can't use these tools."}</small>
  </label>;
}

function TargetFields({ bridge, kind, setKind, value, setValue, branch, setBranch }: {
  bridge: NullwrightBridge; kind: TargetKind; setKind: (k: TargetKind) => void; value: string; setValue: (v: string) => void; branch: string; setBranch: (v: string) => void;
}) {
  return <>
    <div className="segments fd-kinds" role="radiogroup" aria-label="Target type">
      {kinds.map(k => <button type="button" key={k} role="radio" aria-checked={kind === k} aria-pressed={kind === k} onClick={() => setKind(k)}>
        <KindIcon kind={k}/>{kindShort[k]}</button>)}
    </div>
    <label>{kindName[kind]}
      <span className="fd-inputRow">
        <input required autoFocus value={value} spellCheck={false} maxLength={2048} placeholder={placeholder[kind]} onChange={e => setValue(e.target.value)}/>
        {kind === "folder" && <button type="button" className="secondary" onClick={async () => { const picked = await bridge.chooseSecurityFolder(); if (picked) setValue(picked); }}>Choose…</button>}
      </span>
      <small>{kind === "folder" ? "Nothing in the folder changes unless you apply a fix yourself."
        : kind === "url" ? "Scans send ordinary GET requests to this site's own pages. Only scan apps you're allowed to test."
        : "Public repositories only. Files are downloaded for the model to read."}</small>
    </label>
    {(kind === "github" || kind === "gitlab") && <label>Branch or tag<input value={branch} spellCheck={false} maxLength={200} placeholder="Default branch" onChange={e => setBranch(e.target.value)}/></label>}
  </>;
}

export function AddTarget({ bridge, close, done }: { bridge: NullwrightBridge; close: () => void; done: (target: SecurityTarget) => void }) {
  const [kind, setKind] = useState<TargetKind>("github");
  const [value, setValue] = useState("");
  const [branch, setBranch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <Modal title="Add a target" close={close} busy={busy}>
    <form onSubmit={async e => {
      e.preventDefault(); setBusy(true); setError("");
      try { parseSecurityTarget(kind, value); done(await bridge.addSecurityTarget({ kind, target: value, ...branch.trim() && { ref: branch.trim() } })); }
      catch (err) { setError(message(err)); setBusy(false); }
    }}>
      <TargetFields bridge={bridge} kind={kind} setKind={k => { setKind(k); setError(""); }} value={value} setValue={setValue} branch={branch} setBranch={setBranch}/>
      {error && <p role="alert">{error}</p>}
      <footer className="fd-actions"><button type="button" className="secondary" onClick={close} disabled={busy}>Cancel</button>
        <button className="primary" disabled={busy}>{busy ? "Adding…" : "Add target"}</button></footer>
    </form>
  </Modal>;
}

export function NewScan({ bridge, targets, models, selection, targetId: initial, close, done }: {
  bridge: NullwrightBridge; targets: SecurityTarget[]; models: Model[]; selection: string; targetId?: string; close: () => void; done: (scan: Scan) => void;
}) {
  const [targetId, setTargetId] = useState(initial ?? targets[0]?.id ?? "new");
  const [kind, setKind] = useState<TargetKind>("github");
  const [value, setValue] = useState("");
  const [branch, setBranch] = useState("");
  const [paths, setPaths] = useState("");
  const [modelId, setModelId] = useState(() => defaultModel(models, selection));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const adding = targetId === "new";
  return <Modal title="New scan" close={close} busy={busy}>
    <form onSubmit={async e => {
      e.preventDefault(); setBusy(true); setError("");
      try {
        const model = models.find(m => m.id === modelId);
        if (!model) throw new Error("Choose a model to run the scan.");
        let id = targetId;
        if (adding) { parseSecurityTarget(kind, value); id = (await bridge.addSecurityTarget({ kind, target: value, ...branch.trim() && { ref: branch.trim() } })).id; }
        const scope = paths.split(/[\n,]/).map(p => p.trim()).filter(Boolean);
        done(await bridge.startSecurityScan({ targetId: id, modelId: model.id, model: model.label, ...scope.length && { paths: scope } }));
      } catch (err) { setError(message(err)); setBusy(false); }
    }}>
      {targets.length > 0 && <label>Target
        <select value={targetId} onChange={e => setTargetId(e.target.value)}>
          {targets.map(t => <option key={t.id} value={t.id}>{t.label} · {kindShort[t.kind]}</option>)}
          <option value="new">Add a new target…</option>
        </select></label>}
      {adding && <TargetFields bridge={bridge} kind={kind} setKind={setKind} value={value} setValue={setValue} branch={branch} setBranch={setBranch}/>}
      <ModelSelect models={models} value={modelId} change={setModelId}/>
      <label><span>Limit to paths <span className="fd-optional">optional</span></span>
        <input value={paths} spellCheck={false} placeholder={adding ? (kind === "url" ? "/login, /api" : "src/api, server/auth.ts") : "Whole target"} onChange={e => setPaths(e.target.value)}/></label>
      {error && <p role="alert">{error}</p>}
      <footer className="fd-actions"><Button onClick={close} disabled={busy}>Cancel</Button>
        <Button variant="primary" type="submit" icon={Play} disabled={busy || !modelId}>{busy ? "Starting…" : "Start scan"}</Button></footer>
    </form>
  </Modal>;
}

export function GenerateFix({ bridge, finding, target, models, selection, close, done }: {
  bridge: NullwrightBridge; finding: Finding; target: SecurityTarget | undefined; models: Model[]; selection: string; close: () => void; done: (fix: Fix) => void;
}) {
  const [modelId, setModelId] = useState(() => defaultModel(models, selection));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <Modal title="Generate a fix" close={close} busy={busy}>
    <form onSubmit={async e => {
      e.preventDefault(); setBusy(true); setError("");
      try {
        const model = models.find(m => m.id === modelId);
        if (!model) throw new Error("Choose a model to write the fix.");
        done(await bridge.generateFix({ findingId: finding.id, modelId: model.id, model: model.label }));
      } catch (err) { setError(message(err)); setBusy(false); }
    }}>
      <p><b>{finding.title}</b><br/>{target?.kind === "url"
        ? "This target is a web app, so the model will describe the server or configuration change to make."
        : "The model reads the affected files and proposes a patch. You review it before anything changes" + (target?.kind === "folder" ? ", and only you can apply it." : "; save it and apply it in your repository.")}</p>
      <ModelSelect models={models} value={modelId} change={setModelId}/>
      {error && <p role="alert">{error}</p>}
      <footer className="fd-actions"><button type="button" className="secondary" onClick={close} disabled={busy}>Cancel</button>
        <button className="primary" disabled={busy || !modelId}>{busy ? "Starting…" : "Generate fix"}</button></footer>
    </form>
  </Modal>;
}

/** A unified diff, colored by line. */
export function Diff({ patch }: { patch: string }) {
  return <pre className="fd-diff">{patch.split("\n").map((line, i) => {
    const tone = line.startsWith("+++") || line.startsWith("---") ? "file" : line.startsWith("@@") ? "hunk" : line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : undefined;
    return <span key={i} data-line={tone}>{line || " "}{"\n"}</span>;
  })}</pre>;
}
