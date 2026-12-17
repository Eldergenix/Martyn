import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft, Check, ChevronRight, Copy, Download, FileCode2, MessageSquare, Play, Plus, RotateCcw, Search, ShieldCheck, Square, Trash2, Wrench, X,
} from "lucide-react";
import type { Model, NullwrightBridge } from "../../../../source/shared/nullwright";
import {
  findingStatuses, kindName, locationText, openFinding, severities, severityName, severityRank, shortId, statusName,
  type Finding, type FindingStatus as Status, type Fix, type Scan, type SecurityState, type Severity,
} from "../../../../source/shared/security";
import { message } from "../reports";
import {
  AddTarget, Diff, FindingStatus, FixStatus, GenerateFix, KindIcon, LeanVerdict, NewScan, ScanStatus, SeverityBadge, ago, duration, targetName, when,
} from "./parts";
import { useSecurity } from "./useSecurity";
import { FindingList, FindingRows } from "./FindingList";
import "../vault/vault.css";
import "./findings.css";
import { Button } from "../ui/Button";

type Tab = "overview" | "targets" | "scans" | "findings" | "fixes";
type Detail = { kind: "scan" | "finding" | "fix"; id: string };
const tabs: { id: Tab; label: string }[] = [
  { id: "overview", label: "Overview" }, { id: "targets", label: "Repositories" }, { id: "scans", label: "Scans" },
  { id: "findings", label: "Findings" }, { id: "fixes", label: "Fixes" },
];
type Props = {
  bridge: NullwrightBridge; models: Model[]; selection: string;
  /** Opens the chat where a scan or fix reply runs. */
  openChat: (chatId: string) => void;
  attach?: (text: string) => void;
  /** Rendered in the side panel. */
  compact?: boolean;
};
type Dialog = { kind: "scan"; targetId?: string } | { kind: "target" } | { kind: "fix"; finding: Finding };

const bySeverity = (a: Finding, b: Finding) => severityRank[a.severity] - severityRank[b.severity] || b.detectedAt - a.detectedAt;

export function Findings({ bridge, models, selection, openChat, attach, compact }: Props) {
  const { state, ready, issue } = useSecurity(bridge);
  const [tab, setTab] = useState<Tab>("overview");
  const [detail, setDetail] = useState<Detail>();
  const [dialog, setDialog] = useState<Dialog>();
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const running = state.scans.some(s => s.status === "running") || state.fixes.some(f => f.status === "drafting");
  // Keeps "2 minutes ago" and running durations current.
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), running ? 1000 : 30_000); return () => clearInterval(timer); }, [running]);
  const act = (work: () => Promise<unknown>) => { setError(""); work().catch(err => setError(message(err))); };
  const go = (next: Tab) => { setTab(next); setDetail(undefined); };
  const open = (kind: Detail["kind"], id: string) => setDetail({ kind, id });
  const ctx: Ctx = { state, now, open, act, setDialog, openChat, bridge, compact: !!compact, ...attach && { attach } };

  let body: ReactNode;
  if (!ready) body = <div className="v-empty"><p>Loading findings…</p></div>;
  else if (detail?.kind === "scan") body = <ScanView ctx={ctx} id={detail.id} back={() => setDetail(undefined)}/>;
  else if (detail?.kind === "finding") body = <FindingView ctx={ctx} id={detail.id} back={() => setDetail(undefined)}/>;
  else if (detail?.kind === "fix") body = <FixView ctx={ctx} id={detail.id} back={() => setDetail(undefined)}/>;
  else if (tab === "overview") body = <Overview ctx={ctx} go={go}/>;
  else if (tab === "targets") body = <Targets ctx={ctx}/>;
  else if (tab === "scans") body = <Scans ctx={ctx}/>;
  else if (tab === "findings") body = <FindingList ctx={ctx}/>;
  else body = <Fixes ctx={ctx}/>;

  return <section className={"vault findings" + (compact ? " compact" : "")} aria-label="Scans">
    <header className="v-bar fd-bar">
      {!compact && <h1><ShieldCheck aria-hidden/>Scans</h1>}
      <div className="segments fd-tabs" role="tablist" aria-label="Scan views">
        {tabs.map(t => <button key={t.id} role="tab" aria-selected={tab === t.id && !detail} aria-pressed={tab === t.id && !detail} onClick={() => go(t.id)}>
          {t.label}{t.id === "findings" && <Count n={state.findings.filter(openFinding).length}/>}{t.id === "fixes" && <Count n={state.fixes.filter(f => f.status === "proposed").length}/>}
        </button>)}
      </div>
      <button className="primary fd-new" onClick={() => setDialog({ kind: "scan" })}><Plus aria-hidden/>New scan</button>
    </header>
    {(issue || error) && <div className="v-status" role="alert">{issue || error}<button className="icon" title="Dismiss" onClick={() => setError("")}><X/></button></div>}
    <div className={"fd-body" + (detail ? " fd-hasDetail" : "")}>{body}</div>
    {dialog?.kind === "scan" && <NewScan bridge={bridge} targets={state.targets} models={models} selection={selection} {...dialog.targetId && { targetId: dialog.targetId }}
      close={() => setDialog(undefined)} done={scan => { setDialog(undefined); setTab("scans"); open("scan", scan.id); }}/>}
    {dialog?.kind === "target" && <AddTarget bridge={bridge} close={() => setDialog(undefined)} done={() => { setDialog(undefined); go("targets"); }}/>}
    {dialog?.kind === "fix" && <GenerateFix bridge={bridge} finding={dialog.finding} target={state.targets.find(t => t.id === dialog.finding.targetId)}
      models={models} selection={selection} close={() => setDialog(undefined)} done={fix => { setDialog(undefined); setTab("fixes"); open("fix", fix.id); }}/>}
  </section>;
}

export type Ctx = {
  state: SecurityState; now: number; bridge: NullwrightBridge; compact: boolean;
  open: (kind: Detail["kind"], id: string) => void;
  act: (work: () => Promise<unknown>) => void;
  setDialog: (dialog: Dialog) => void;
  openChat: (chatId: string) => void;
  attach?: (text: string) => void;
};

const Count = ({ n }: { n: number }) => n ? <span className="fd-count">{n}</span> : null;

function Empty({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return <div className="v-empty fd-empty">{icon}<h2>{title}</h2>{children}</div>;
}

function SearchBox({ value, change, label }: { value: string; change: (v: string) => void; label: string }) {
  return <label className="search"><Search aria-hidden/><input type="search" placeholder={label} aria-label={label} value={value} onChange={e => change(e.target.value)}/></label>;
}

// Overview

function Overview({ ctx, go }: { ctx: Ctx; go: (tab: Tab) => void }) {
  const { state, now, open, setDialog } = ctx;
  const open_ = state.findings.filter(openFinding);
  const count = (s: Severity) => open_.filter(f => f.severity === s).length;
  const priority = open_.filter(f => f.severity === "critical" || f.severity === "high").sort(bySeverity);
  const proposed = state.fixes.filter(f => f.status === "proposed");
  if (!state.targets.length) return <Empty icon={<ShieldCheck/>} title="Scan your first target">
    <p>Point a model at a GitHub or GitLab repository, a web app or a folder on this Mac. It maps how the code can be attacked, validates what it finds and records each vulnerability here, ready for a fix.</p>
    <Button variant="primary" icon={Play} onClick={() => setDialog({ kind: "scan" })}>Start a scan</Button>
  </Empty>;
  return <div className="fd-overview">
    <div className="ax-tiles fd-tiles">
      <Stat label="Open findings" value={open_.length} note={(count("critical") + count("high") + count("medium")) + " medium or higher"}/>
      {(["critical", "high", "medium"] as const).map(s => <Stat key={s} label={severityName[s]} value={count(s)} tone={s}/>)}
      <Stat label="Ready to review" value={proposed.length} note="Proposed fixes"/>
    </div>
    <div className="fd-grid">
      <article className="ax-card">
        <h3>Proposed fixes</h3>
        {proposed.length ? <ul className="fd-mini">{proposed.slice(0, 5).map(fix => {
          const finding = state.findings.find(f => f.id === fix.findingId);
          return <li key={fix.id}><button onClick={() => open("fix", fix.id)}>
            {finding && <SeverityBadge severity={finding.severity}/>}<span>{finding?.title ?? "Fix " + shortId(fix.id)}</span><small>{ago(fix.updatedAt, now)}</small></button></li>;
        })}</ul> : <div className="fd-none"><b>No fixes to review</b><span>Open a finding and choose Generate fix.</span>
          <button className="secondary" onClick={() => go("findings")}>View findings</button></div>}
      </article>
      <article className="ax-card">
        <h3>Priority findings</h3>
        {priority.length ? <ul className="fd-mini">{priority.slice(0, 6).map(f => <li key={f.id}><button onClick={() => open("finding", f.id)}>
          <SeverityBadge severity={f.severity}/><span>{f.title}</span><small>{targetName(state.targets, f.targetId)}</small></button></li>)}</ul>
          : <div className="fd-none"><b>No priority findings</b><span>No open critical or high findings.</span></div>}
      </article>
      <article className="ax-card fd-wide">
        <h3>Critical and high findings, last 7 days</h3>
        <Trend findings={state.findings} now={now}/>
      </article>
      <article className="ax-card">
        <h3>Finding status</h3>
        <div className="fd-status">{(["new", "triaged", "in_progress", "fixed"] as const).map(s =>
          <div key={s}><small>{statusName[s]}</small><strong>{state.findings.filter(f => f.status === s).length}</strong></div>)}</div>
      </article>
      <article className="ax-card">
        <h3>Recent scans</h3>
        {state.scans.length ? <ul className="fd-mini">{state.scans.slice(0, 5).map(scan => <li key={scan.id}><button onClick={() => open("scan", scan.id)}>
          <ScanStatus status={scan.status}/><span>{targetName(state.targets, scan.targetId)}</span><small>{ago(scan.startedAt, now)}</small></button></li>)}</ul>
          : <div className="fd-none"><b>No scans yet</b><span>Start one from Repositories.</span></div>}
      </article>
    </div>
  </div>;
}

function Stat({ label, value, note, tone }: { label: string; value: number; note?: string; tone?: Severity }) {
  return <div className="ax-tile" {...tone && { "data-severity": tone }}><small>{tone && <i data-severity={tone} aria-hidden/>}{label}</small><strong>{value}</strong><span>{note}</span></div>;
}

/** New critical and high findings per day against those marked fixed, over the last week. */
function Trend({ findings, now }: { findings: Finding[]; now: number }) {
  const day = 86_400_000;
  const start = Math.floor(now / day) * day - 6 * day;
  const serious = findings.filter(f => f.severity === "critical" || f.severity === "high");
  const days = Array.from({ length: 7 }, (_, i) => {
    const from = start + i * day, to = from + day;
    return {
      label: new Date(from).toLocaleDateString(undefined, { weekday: "short", timeZone: "UTC" }),
      found: serious.filter(f => f.detectedAt >= from && f.detectedAt < to).length,
      fixed: serious.filter(f => f.activity.some(a => a.at >= from && a.at < to && /to Fixed\.|applied fix/i.test(a.text))).length,
    };
  });
  const top = Math.max(1, ...days.flatMap(d => [d.found, d.fixed]));
  // Drawn at the measured width, so lines and labels keep their size at any window width.
  const box = useRef<HTMLElement>(null);
  const [w, setW] = useState(560);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => { if (entry) setW(Math.max(240, Math.round(entry.contentRect.width))); });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const h = 130, x = (i: number) => 12 + i * (w - 24) / 6, y = (v: number) => h - 18 - v / top * (h - 34);
  const line = (key: "found" | "fixed") => days.map((d, i) => (i ? "L" : "M") + x(i).toFixed(1) + " " + y(d[key]).toFixed(1)).join(" ");
  return <figure className="fd-trend" ref={box}>
    <svg viewBox={"0 0 " + w + " " + h} width={w} height={h} role="img" aria-label={"New: " + days.map(d => d.found).join(", ") + ". Marked fixed: " + days.map(d => d.fixed).join(", ") + "."}>
      {[0, .5, 1].map(t => <line key={t} x1="12" x2={w - 12} y1={y(top * t)} y2={y(top * t)} className="fd-grid-line"/>)}
      <path d={line("fixed")} className="fd-line-fixed"/>
      <path d={line("found")} className="fd-line-new"/>
      {days.map((d, i) => <g key={i}><circle cx={x(i)} cy={y(d.found)} r="3" className="fd-dot-new"/><text x={x(i)} y={h - 2} textAnchor="middle">{d.label}</text></g>)}
    </svg>
    <figcaption><span><i className="fd-key-new"/>New</span><span><i className="fd-key-fixed"/>Marked fixed</span><small>Days in UTC</small></figcaption>
  </figure>;
}

// Repositories

function Targets({ ctx }: { ctx: Ctx }) {
  const { state, now, bridge, act, setDialog } = ctx;
  const [query, setQuery] = useState("");
  const list = state.targets.filter(t => (t.label + " " + t.target).toLowerCase().includes(query.toLowerCase()));
  if (!state.targets.length) return <Empty icon={<FileCode2/>} title="No repositories yet">
    <p>Add a public GitHub or GitLab repository, a web app URL or a local folder to scan it.</p>
    <button className="primary" onClick={() => setDialog({ kind: "target" })}><Plus aria-hidden/>Add a target</button>
  </Empty>;
  return <>
    <div className="v-controls"><SearchBox value={query} change={setQuery} label="Search repositories"/>
      <button className="secondary" onClick={() => setDialog({ kind: "target" })}><Plus aria-hidden/>Add target</button></div>
    <ul className="fd-rows" aria-label="Targets">
      {list.map(t => {
        const last = state.scans.find(s => s.targetId === t.id);
        const openCount = state.findings.filter(f => f.targetId === t.id && openFinding(f)).length;
        return <li key={t.id} className="fd-target">
          <span className="fd-kind" title={kindName[t.kind]}><KindIcon kind={t.kind}/></span>
          <span className="fd-main"><b>{t.label}</b><small>{t.target}{t.ref && " · " + t.ref}</small></span>
          <span className="fd-tag">{kindName[t.kind]}</span>
          <span className="fd-meta">{openCount ? openCount + " open" : "No open findings"}</span>
          <span className="fd-meta" title={last ? when(last.startedAt) : undefined}>{last ? "Scanned " + ago(last.startedAt, now).toLowerCase() : "Not scanned"}</span>
          <span className="fd-rowActions">
            <button className="icon" title={"Remove " + t.label} onClick={() => {
              if (confirm("Remove " + t.label + "? Its scans, findings and fixes are deleted from Nullwright. Nothing in the target changes."))
                act(() => bridge.removeSecurityTarget(t.id));
            }}><Trash2/></button>
            <button className="secondary" onClick={() => setDialog({ kind: "scan", targetId: t.id })}><Play aria-hidden/>Scan</button>
          </span>
        </li>;
      })}
    </ul>
    <p className="fd-foot">{list.length} of {state.targets.length} {state.targets.length === 1 ? "target" : "targets"}</p>
  </>;
}

// Scans

function Scans({ ctx }: { ctx: Ctx }) {
  const { state, now, open, setDialog } = ctx;
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | Scan["status"]>("all");
  const list = state.scans.filter(s => (filter === "all" || s.status === filter) &&
    (targetName(state.targets, s.targetId) + " " + s.id + " " + s.model).toLowerCase().includes(query.toLowerCase()));
  if (!state.scans.length) return <Empty icon={<Play/>} title="No scans yet">
    <p>A scan reads the target, validates candidate vulnerabilities and records them as findings.</p>
    <Button variant="primary" icon={Play} onClick={() => setDialog({ kind: "scan" })}>Start a scan</Button>
  </Empty>;
  return <>
    <div className="v-controls"><SearchBox value={query} change={setQuery} label="Search scans"/>
      <select aria-label="Scan status" value={filter} onChange={e => setFilter(e.target.value as typeof filter)}>
        <option value="all">All scans</option><option value="running">Running</option><option value="completed">Completed</option>
        <option value="failed">Failed</option><option value="cancelled">Cancelled</option>
      </select></div>
    <div className="fd-tableWrap"><table className="fd-table">
      <thead><tr><th>Started</th><th>Scan</th><th>Scope</th><th>Source</th><th>Status</th><th className="num">Findings</th><th className="num">Duration</th></tr></thead>
      <tbody>{list.map(s => {
        const target = state.targets.find(t => t.id === s.targetId);
        return <tr key={s.id} tabIndex={0} onClick={() => open("scan", s.id)} onKeyDown={e => { if (e.key === "Enter") open("scan", s.id); }}>
          <td title={when(s.startedAt)}>{ago(s.startedAt, now)}</td>
          <td><span className="fd-cell">{target && <KindIcon kind={target.kind}/>}<span><b>{target?.label ?? "Removed target"}</b>
            <small>Scan {shortId(s.id)}{s.revision && " · " + s.revision.slice(0, 7)}</small></span></span></td>
          <td>{s.paths.length ? s.paths.join(", ") : target?.kind === "url" ? "Whole app" : target?.kind === "folder" ? "Whole folder" : "Full repository"}</td>
          <td>{s.trigger === "agent" ? "Agent" : "On demand"}<small className="fd-sub">{s.initiatedBy}</small></td>
          <td><ScanStatus status={s.status}/></td>
          <td className="num">{s.findings.length}</td>
          <td className="num">{duration(s, now)}</td>
        </tr>;
      })}</tbody>
    </table></div>
    <p className="fd-foot">{list.length} of {state.scans.length} scans</p>
  </>;
}

function ScanView({ ctx, id, back }: { ctx: Ctx; id: string; back: () => void }) {
  const { state, now, bridge, act, openChat, setDialog } = ctx;
  const [view, setView] = useState<"findings" | "outputs">("findings");
  const scan = state.scans.find(s => s.id === id);
  if (!scan) return <Gone what="scan" back={back}/>;
  const target = state.targets.find(t => t.id === scan.targetId);
  const found = scan.findings.map(fid => state.findings.find(f => f.id === fid)).filter((f): f is Finding => !!f).sort(bySeverity);
  return <div className="fd-detail">
    <nav className="fd-crumbs"><button onClick={back}><ArrowLeft aria-hidden/>Scans</button><ChevronRight aria-hidden/><span>Scan {shortId(scan.id)}</span></nav>
    <div className="fd-head">
      <div><h2>{target?.kind === "url" ? "Web app scan" : target?.kind === "folder" ? "Folder scan" : "Repository scan"} · Scan {shortId(scan.id)}</h2>
        <p className="fd-line"><ScanStatus status={scan.status}/><span>{when(scan.startedAt)}{scan.finishedAt && " – " + when(scan.finishedAt)}</span><span>{duration(scan, now)}</span></p></div>
      <div className="fd-headActions">
        {scan.chatId && <button className="secondary" onClick={() => openChat(scan.chatId!)}><MessageSquare aria-hidden/>Open chat</button>}
        {scan.status === "running"
          ? <button className="secondary" onClick={() => act(() => bridge.cancelSecurityScan(scan.id))}><Square aria-hidden/>Stop scan</button>
          : target && <button className="secondary" onClick={() => setDialog({ kind: "scan", targetId: target.id })}><RotateCcw aria-hidden/>Rerun scan</button>}
      </div>
    </div>
    {scan.error && <div className="v-status" role="alert">{scan.error}</div>}
    <div className="fd-split">
      <div className="fd-content">
        <div className="segments fd-sub" role="tablist" aria-label="Scan views">
          <button role="tab" aria-selected={view === "findings"} aria-pressed={view === "findings"} onClick={() => setView("findings")}>Findings <Count n={found.length}/></button>
          <button role="tab" aria-selected={view === "outputs"} aria-pressed={view === "outputs"} onClick={() => setView("outputs")}>Outputs</button>
        </div>
        {view === "findings" ? found.length ? <FindingRows ctx={ctx} list={found} hideTarget/> :
          <div className="fd-none"><b>{scan.status === "running" ? "Nothing reported yet" : "No findings"}</b>
            <span>{scan.status === "running" ? "Findings appear here as the model validates them." : "This scan didn't report any vulnerabilities."}</span></div>
        : <ol className="fd-log">{scan.outputs.map((o, i) => <li key={i}><time>{new Date(o.at).toLocaleTimeString()}</time><span>{o.text}</span></li>)}</ol>}
        {scan.summary && <section className="fd-section"><h3>Summary</h3><p className="fd-prose">{scan.summary}</p></section>}
      </div>
      <dl className="fd-facts">
        <Fact label="Target">{target?.label ?? "Removed"}<small>{target?.target}</small></Fact>
        <Fact label="Trigger">{scan.trigger === "agent" ? "Started by an agent" : "On demand"}</Fact>
        <Fact label="Initiated by">{scan.initiatedBy}</Fact>
        {scan.revision && <Fact label="Commit"><code>{scan.revision.slice(0, 12)}</code></Fact>}
        <Fact label="Scope">{scan.paths.length ? scan.paths.join(", ") : "Whole target"}</Fact>
        <Fact label="Model">{scan.model}</Fact>
        <Fact label="Reads">{scan.filesRead} {target?.kind === "url" ? "requests" : "files"}</Fact>
        <Fact label="Source">Nullwright · {target ? kindName[target.kind] : "—"}</Fact>
      </dl>
    </div>
  </div>;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div><dt>{label}</dt><dd>{children}</dd></div>;
}

function Gone({ what, back }: { what: string; back: () => void }) {
  return <div className="v-empty"><h2>This {what} no longer exists</h2><p>It may have been removed with its target.</p><button className="secondary" onClick={back}>Go back</button></div>;
}

// Findings

function FindingView({ ctx, id, back }: { ctx: Ctx; id: string; back: () => void }) {
  const { state, now, bridge, act, open, setDialog, attach } = ctx;
  const [note, setNote] = useState("");
  const [copied, setCopied] = useState(false);
  const finding = state.findings.find(f => f.id === id);
  if (!finding) return <Gone what="finding" back={back}/>;
  const target = state.targets.find(t => t.id === finding.targetId);
  const fixes = state.fixes.filter(f => f.findingId === finding.id);
  const live = fixes.find(f => f.status === "drafting" || f.status === "proposed");
  const set = (change: { status?: Status; owner?: Finding["owner"]; note?: string }) => act(() => bridge.updateFinding(finding.id, change));
  const text = () => ["Security finding " + shortId(finding.id) + " (" + severityName[finding.severity] + "): " + finding.title,
    target && "Target: " + kindName[target.kind] + " " + target.target, finding.description,
    finding.locations.length ? "Affected: " + finding.locations.map(locationText).join(", ") : "",
    finding.recommendation ? "Recommendation: " + finding.recommendation : ""].filter(Boolean).join("\n\n");
  return <div className="fd-detail">
    <nav className="fd-crumbs"><button onClick={back}><ArrowLeft aria-hidden/>Findings</button><ChevronRight aria-hidden/><span>{shortId(finding.id)}</span></nav>
    <div className="fd-head">
      <div><h2>{finding.title}</h2>
        <p className="fd-line"><SeverityBadge severity={finding.severity}/><FindingStatus status={finding.status}/>
          <span>ID {shortId(finding.id)}</span>
          <button className="fd-link" onClick={() => { void navigator.clipboard.writeText(finding.id); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
            {copied ? <><Check aria-hidden/>Copied</> : <><Copy aria-hidden/>Copy ID</>}</button></p></div>
      <div className="fd-headActions">
        <select aria-label="Mark as" value="" onChange={e => { if (e.target.value) set({ status: e.target.value as Status }); }}>
          <option value="">Mark as…</option>{findingStatuses.filter(s => s !== finding.status).map(s => <option key={s} value={s}>{statusName[s]}</option>)}</select>
        {attach && <button className="secondary" onClick={() => attach(text())}><MessageSquare aria-hidden/>Ask in chat</button>}
        {live ? <button className="primary" onClick={() => open("fix", live.id)}><Wrench aria-hidden/>{live.status === "drafting" ? "Fix in progress" : "Review fix"}</button>
          : <button className="primary" onClick={() => setDialog({ kind: "fix", finding })}><Wrench aria-hidden/>Generate fix</button>}
      </div>
    </div>
    <div className="fd-split">
      <div className="fd-content">
        <p className="fd-prose">{finding.description}</p>
        {finding.locations.length > 0 && <section className="fd-section"><h3>Affected areas</h3>
          <div className="fd-chips">{finding.locations.map((l, i) => <code key={i}>{locationText(l)}</code>)}</div></section>}
        <section className="fd-section"><h3>Observations</h3>
          <div className="fd-tableWrap"><table className="fd-table fd-compactTable">
            <thead><tr><th>Observed by</th><th>When</th><th>Severity</th><th>Location</th><th>Commit</th></tr></thead>
            <tbody>{finding.observations.map((o, i) => <tr key={i} tabIndex={0} onClick={() => open("scan", o.scanId)} onKeyDown={e => { if (e.key === "Enter") open("scan", o.scanId); }}>
              <td>{o.observedBy}<small className="fd-sub">Scan {shortId(o.scanId)}</small></td><td title={when(o.at)}>{ago(o.at, now)}</td>
              <td><SeverityBadge severity={o.severity}/></td>
              <td>{o.locations[0] ? locationText(o.locations[0]) : "—"}{o.locations.length > 1 && <small className="fd-sub">+{o.locations.length - 1}</small>}</td>
              <td>{o.revision ? <code>{o.revision.slice(0, 7)}</code> : "—"}</td></tr>)}</tbody>
          </table></div></section>
        {finding.analysis && <details className="fd-section fd-fold" open><summary>Technical analysis</summary><p className="fd-prose">{finding.analysis}</p></details>}
        {finding.evidence && <details className="fd-section fd-fold"><summary>Source evidence</summary><pre className="fd-code">{finding.evidence}</pre></details>}
        {finding.recommendation && <details className="fd-section fd-fold" open><summary>Recommendation</summary><p className="fd-prose">{finding.recommendation}</p></details>}
        {finding.formalChecks?.length ? <section className="fd-section"><h3>Lean checks</h3>
          <ul className="fd-leanChecks">{[...finding.formalChecks].reverse().map(c => <li key={c.id}>
            <div className="fd-leanHead"><LeanVerdict check={c}/><b>{c.statement}</b></div>
            {c.counterexample?.length ? <div className="fd-chips" aria-label="Counterexample">{c.counterexample.map((v, i) => <code key={i}>{v}</code>)}</div> : null}
            {c.property && <p className="fd-sub">Property: <code>{c.property}</code></p>}
            {c.theorem && <p className="fd-sub">Theorem <code>{c.theorem}</code>{c.axioms && (c.axioms.length ? ", axioms: " + c.axioms.join(", ") : ", no axioms")}</p>}
            <p className="fd-sub">{c.kind === "proof" ? "Proof check" : "Tested up to " + (c.examples ?? 0) + " random inputs"} by {c.by}, {ago(c.at, now).toLowerCase()} · {c.checker}.
              {c.kind === "test" && c.verdict === "no_counterexample" && " Evidence, not proof."} Results cover the Lean model, not the code itself.</p>
            <details className="fd-fold"><summary>Lean file</summary><pre className="fd-code">{c.source}</pre></details>
            {c.output && <details className="fd-fold"><summary>Lean output</summary><pre className="fd-code">{c.output}</pre></details>}
          </li>)}</ul></section> : null}
        {fixes.length > 0 && <section className="fd-section"><h3>Fixes</h3><ul className="fd-mini">{fixes.map(x => <li key={x.id}><button onClick={() => open("fix", x.id)}>
          <FixStatus status={x.status}/><span>Fix {shortId(x.id)} · {x.model}</span><small>{ago(x.updatedAt, now)}</small></button></li>)}</ul></section>}
        <section className="fd-section"><h3>Activity</h3>
          <ol className="fd-activity">{[...finding.activity].reverse().map((a, i) => <li key={i}><time title={when(a.at)}>{ago(a.at, now)}</time><span>{a.text}</span></li>)}</ol>
          <form className="fd-note" onSubmit={e => { e.preventDefault(); if (note.trim()) { set({ note }); setNote(""); } }}>
            <input value={note} maxLength={2000} placeholder="Add a note" aria-label="Add a note" onChange={e => setNote(e.target.value)}/>
            <button className="secondary" disabled={!note.trim()}>Add note</button></form>
        </section>
      </div>
      <dl className="fd-facts">
        <Fact label="Severity"><SeverityBadge severity={finding.severity}/></Fact>
        <Fact label="Confidence">{finding.confidence[0]!.toUpperCase() + finding.confidence.slice(1)}</Fact>
        <Fact label="Status"><select aria-label="Status" value={finding.status} onChange={e => set({ status: e.target.value as Status })}>
          {findingStatuses.map(s => <option key={s} value={s}>{statusName[s]}</option>)}</select></Fact>
        <Fact label="Owner"><select aria-label="Owner" value={finding.owner} onChange={e => set({ owner: e.target.value as Finding["owner"] })}>
          <option value="unassigned">Unassigned</option><option value="you">You</option></select></Fact>
        <Fact label="Target">{target?.label ?? "Removed"}<small>{target && kindName[target.kind]}</small></Fact>
        <Fact label="Observed by">{[...new Set(finding.observations.map(o => o.observedBy))].join(", ")}</Fact>
        {finding.category && <Fact label="Category">{finding.category}</Fact>}
        {finding.formalChecks?.length ? <Fact label="Lean check"><LeanVerdict check={finding.formalChecks[finding.formalChecks.length - 1]!}/></Fact> : null}
        <Fact label="Detected">{when(finding.detectedAt)}</Fact>
      </dl>
    </div>
  </div>;
}

// Fixes

function Fixes({ ctx }: { ctx: Ctx }) {
  const { state, now, open } = ctx;
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | Fix["status"]>("all");
  const list = state.fixes.filter(x => {
    const finding = state.findings.find(f => f.id === x.findingId);
    return (filter === "all" || x.status === filter) && ((finding?.title ?? "") + " " + x.id + " " + x.model).toLowerCase().includes(query.toLowerCase());
  });
  if (!state.fixes.length) return <Empty icon={<Wrench/>} title="No fixes yet">
    <p>Prepare a fix from a finding to see it here. You review every patch before anything changes.</p></Empty>;
  return <>
    <div className="v-controls"><SearchBox value={query} change={setQuery} label="Search fixes"/>
      <select aria-label="Fix status" value={filter} onChange={e => setFilter(e.target.value as typeof filter)}>
        <option value="all">All fixes</option><option value="proposed">Ready to review</option><option value="drafting">Drafting</option>
        <option value="applied">Applied</option><option value="failed">Failed</option><option value="discarded">Discarded</option></select></div>
    <div className="fd-tableWrap"><table className="fd-table">
      <thead><tr><th>Fix</th><th>Finding</th><th>Target</th><th>Status</th><th>Model</th><th>Updated</th></tr></thead>
      <tbody>{list.map(x => {
        const finding = state.findings.find(f => f.id === x.findingId);
        return <tr key={x.id} tabIndex={0} onClick={() => open("fix", x.id)} onKeyDown={e => { if (e.key === "Enter") open("fix", x.id); }}>
          <td><code>{shortId(x.id)}</code></td>
          <td className="fd-title"><b>{finding?.title ?? "Removed finding"}</b>{x.files?.length ? <small>{x.files.length} {x.files.length === 1 ? "file" : "files"}</small> : null}</td>
          <td>{targetName(state.targets, x.targetId)}</td><td><FixStatus status={x.status}/></td><td>{x.model}</td>
          <td title={when(x.updatedAt)}>{ago(x.updatedAt, now)}</td></tr>;
      })}</tbody>
    </table></div>
    <p className="fd-foot">{list.length} of {state.fixes.length} fixes</p>
  </>;
}

function FixView({ ctx, id, back }: { ctx: Ctx; id: string; back: () => void }) {
  const { state, now, bridge, act, open, openChat } = ctx;
  const [copied, setCopied] = useState(false);
  const fix = state.fixes.find(x => x.id === id);
  if (!fix) return <Gone what="fix" back={back}/>;
  const finding = state.findings.find(f => f.id === fix.findingId);
  const target = state.targets.find(t => t.id === fix.targetId);
  return <div className="fd-detail">
    <nav className="fd-crumbs"><button onClick={back}><ArrowLeft aria-hidden/>Fixes</button><ChevronRight aria-hidden/><span>Fix {shortId(fix.id)}</span></nav>
    <div className="fd-head">
      <div><h2>{finding ? "Fix: " + finding.title : "Fix " + shortId(fix.id)}</h2>
        <p className="fd-line"><FixStatus status={fix.status}/><span>{fix.model}</span><span>Updated {ago(fix.updatedAt, now).toLowerCase()}</span></p></div>
      <div className="fd-headActions">
        {fix.chatId && <button className="secondary" onClick={() => openChat(fix.chatId!)}><MessageSquare aria-hidden/>Open chat</button>}
        {fix.patch && <button className="secondary" onClick={() => { void navigator.clipboard.writeText(fix.patch!); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
          {copied ? <Check aria-hidden/> : <Copy aria-hidden/>}{copied ? "Copied" : "Copy patch"}</button>}
        {fix.patch && <button className="secondary" onClick={() => act(() => bridge.saveFixPatch(fix.id))}><Download aria-hidden/>Save patch</button>}
        {(fix.status === "proposed" || fix.status === "drafting" || fix.status === "failed") &&
          <button className="secondary" onClick={() => act(() => bridge.discardFix(fix.id))}><X aria-hidden/>Discard</button>}
        {fix.status === "proposed" && fix.patch && target?.kind === "folder" &&
          <button className="primary" onClick={() => act(() => bridge.applyFix(fix.id))}><Check aria-hidden/>Apply to folder</button>}
      </div>
    </div>
    {fix.error && <div className="v-status" role="alert">{fix.error}</div>}
    <div className="fd-split">
      <div className="fd-content">
        {fix.status === "drafting" && <div className="fd-none"><b>The model is preparing this fix</b><span>It reads the affected files and checks its patch against them. Open the chat to follow along.</span></div>}
        {fix.summary && <section className="fd-section"><h3>What changes</h3><p className="fd-prose">{fix.summary}</p></section>}
        {fix.patch && <section className="fd-section"><h3>Patch</h3><Diff patch={fix.patch}/></section>}
        {fix.status === "proposed" && target && target.kind !== "folder" && <p className="fd-muted">
          {target.kind === "url" ? "Make this change on the server or in its configuration, then rerun a scan to confirm."
            : "Save the patch and apply it in your clone with git apply, then rerun a scan to confirm."}</p>}
        {fix.status === "applied" && <p className="fd-muted">Applied {fix.appliedAt && when(fix.appliedAt)}. Rerun a scan of {target?.label ?? "the target"} to verify the fix.</p>}
      </div>
      <dl className="fd-facts">
        <Fact label="Finding">{finding ? <button className="fd-link" onClick={() => open("finding", finding.id)}>{finding.title}</button> : "Removed"}</Fact>
        {finding && <Fact label="Severity"><SeverityBadge severity={finding.severity}/></Fact>}
        <Fact label="Target">{target?.label ?? "Removed"}<small>{target && kindName[target.kind]}</small></Fact>
        {fix.files?.length ? <Fact label="Files">{fix.files.map(f => <code key={f} className="fd-file">{f}</code>)}</Fact> : null}
        <Fact label="Model">{fix.model}</Fact>
        <Fact label="Created">{when(fix.createdAt)}</Fact>
      </dl>
    </div>
  </div>;
}
