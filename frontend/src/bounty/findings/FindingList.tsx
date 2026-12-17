import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Download, Ellipsis, FileUp, ListFilter, Search, ShieldCheck, UserRound, X } from "lucide-react";
import {
  findingStatuses, kindName, locationText, openFinding, severities, severityName, severityRank, statusName,
  type Finding, type FindingStatus as Status, type Severity,
} from "../../../../source/shared/security";
import { FindingStatus, SeverityBadge, targetName, when, LeanVerdict } from "./parts";
import type { Ctx } from "./Findings";

type Sort = { key: "severity" | "detected"; dir: 1 | -1 };
type StatusFilter = "open" | "all" | Status;
const pageSizes = [25, 50, 100] as const;
const day = (at: number) => new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/** The last tool or model that saw the finding. */
const sourceOf = (f: Finding) => f.observations.at(-1)?.observedBy ?? "Nullwright";

function compare(sort: Sort) {
  return (a: Finding, b: Finding) => sort.key === "severity"
    ? sort.dir * (severityRank[a.severity] - severityRank[b.severity]) || b.detectedAt - a.detectedAt
    : sort.dir * (b.detectedAt - a.detectedAt) || severityRank[a.severity] - severityRank[b.severity];
}

/** Closes on Escape or a press outside the wrapper. */
function usePopover() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const doc = box.current?.ownerDocument ?? document;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    doc.addEventListener("pointerdown", away);
    doc.addEventListener("keydown", key);
    return () => { doc.removeEventListener("pointerdown", away); doc.removeEventListener("keydown", key); };
  }, [open]);
  return { open, setOpen, box };
}

function Popover({ label, button, align = "start", children }: { label: string; button: (toggle: () => void, open: boolean) => ReactNode; align?: "start" | "end";
  children: (close: () => void) => ReactNode }) {
  const { open, setOpen, box } = usePopover();
  return <div className="fd-pop" ref={box}>
    {button(() => setOpen(!open), open)}
    {open && <div className="fd-popPanel" data-align={align} role="dialog" aria-label={label}>{children(() => setOpen(false))}</div>}
  </div>;
}

/** Daybreak-style findings list: summary bar, filters, selectable rows, sort and paging. */
export function FindingList({ ctx }: { ctx: Ctx }) {
  const { state, bridge, act } = ctx;
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("open");
  const [targetId, setTargetId] = useState("all");
  const [chosenSeverities, setSeverities] = useState<Severity[]>([]);
  const [owner, setOwner] = useState<"all" | "you" | "unassigned">("all");
  const [source, setSource] = useState("all");
  const [sort, setSort] = useState<Sort>({ key: "severity", dir: 1 });
  const [pageSize, setPageSize] = useState<number>(50);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState("");

  const sources = useMemo(() => [...new Set(state.findings.flatMap(f => f.observations.map(o => o.observedBy)))].sort(), [state.findings]);
  const list = useMemo(() => state.findings.filter(f =>
    (status === "all" || (status === "open" ? openFinding(f) : f.status === status)) &&
    (targetId === "all" || f.targetId === targetId) &&
    (!chosenSeverities.length || chosenSeverities.includes(f.severity)) &&
    (owner === "all" || f.owner === owner) &&
    (source === "all" || f.observations.some(o => o.observedBy === source)) &&
    (f.title + " " + f.id + " " + (f.category ?? "") + " " + f.locations.map(l => l.path).join(" ")).toLowerCase().includes(query.trim().toLowerCase()),
  ).sort(compare(sort)), [state.findings, status, targetId, chosenSeverities, owner, source, query, sort]);

  // Filters that drop rows also drop them from the selection and keep the page in range.
  const pages = Math.max(1, Math.ceil(list.length / pageSize));
  useEffect(() => { if (page >= pages) setPage(pages - 1); }, [page, pages]);
  useEffect(() => {
    setSelected(current => {
      const visible = new Set(list.map(f => f.id));
      const kept = [...current].filter(id => visible.has(id));
      return kept.length === current.size ? current : new Set(kept);
    });
  }, [list]);

  const shown = list.slice(page * pageSize, page * pageSize + pageSize);
  const filterCount = chosenSeverities.length + (owner !== "all" ? 1 : 0) + (source !== "all" ? 1 : 0);
  const allShown = shown.length > 0 && shown.every(f => selected.has(f.id));
  const toggle = (id: string) => setSelected(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const toggleAll = () => setSelected(current => {
    const next = new Set(current);
    for (const f of shown) if (allShown) next.delete(f.id); else next.add(f.id);
    return next;
  });
  const bulk = (change: { status?: Status; owner?: Finding["owner"] }) => {
    const ids = [...selected];
    act(async () => { for (const id of ids) await bridge.updateFinding(id, change); setSelected(new Set()); });
  };
  const exportAs = (format: "csv" | "json") => {
    const ids = selected.size ? [...selected] : list.map(f => f.id);
    act(async () => { if (await bridge.exportFindings(ids, format)) setNotice("Exported " + ids.length + (ids.length === 1 ? " finding." : " findings.")); });
  };
  const importInto = (id: string) => act(async () => {
    const result = await bridge.importFindings(id);
    if (result) setNotice("Imported " + (result.added + result.merged) + " findings: " + result.added + " new, " + result.merged + " already recorded.");
  });
  const sortBy = (key: Sort["key"]) => setSort(current => current.key === key ? { key, dir: current.dir === 1 ? -1 : 1 } : { key, dir: 1 });
  const reset = () => { setQuery(""); setStatus("open"); setTargetId("all"); setSeverities([]); setOwner("all"); setSource("all"); };
  const importTargets = targetId === "all" ? state.targets : state.targets.filter(t => t.id === targetId);

  return <div className="fd-list">
    <Summary findings={list}/>
    <div className="fd-toolbar">
      <select aria-label="Repository" value={targetId} onChange={e => { setTargetId(e.target.value); setPage(0); }}>
        <option value="all">All repositories</option>{state.targets.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}</select>
      <label className="search fd-search"><Search aria-hidden/>
        <input type="search" placeholder="Search findings" aria-label="Search findings" value={query} onChange={e => { setQuery(e.target.value); setPage(0); }}/></label>
    </div>
    <div className="fd-toolbar">
      <Popover label="Import findings" button={(toggleOpen, isOpen) =>
        <button className="secondary" aria-expanded={isOpen} disabled={!state.targets.length} title={state.targets.length ? undefined : "Add a target first"}
          onClick={() => importTargets.length === 1 ? importInto(importTargets[0]!.id) : toggleOpen()}><FileUp aria-hidden/>Import findings</button>}>
        {close => <>
          <p className="fd-popNote">Import a SARIF file from another scanner, or a JSON export, into:</p>
          {importTargets.map(t => <button key={t.id} className="fd-popItem" onClick={() => { close(); importInto(t.id); }}>{t.label}</button>)}
        </>}
      </Popover>
      <select aria-label="Status" value={status} onChange={e => { setStatus(e.target.value as StatusFilter); setPage(0); }}>
        <option value="open">Open findings</option><option value="all">All findings</option>
        {findingStatuses.map(s => <option key={s} value={s}>{statusName[s]}</option>)}</select>
      <Popover label="Filters" button={(toggleOpen, isOpen) =>
        <button className="secondary fd-iconButton" aria-expanded={isOpen} title="Filters" aria-label={"Filters" + (filterCount ? ", " + filterCount + " on" : "")} onClick={toggleOpen}>
          <ListFilter aria-hidden/>{filterCount > 0 && <span className="fd-count">{filterCount}</span>}</button>}>
        {() => <div className="fd-filterPanel">
          <fieldset><legend>Severity</legend>{severities.map(s => <label key={s} className="fd-check">
            <input type="checkbox" checked={chosenSeverities.includes(s)}
              onChange={e => { setSeverities(e.target.checked ? [...chosenSeverities, s] : chosenSeverities.filter(x => x !== s)); setPage(0); }}/>
            <SeverityBadge severity={s}/></label>)}</fieldset>
          <label className="fd-field">Owner<select value={owner} onChange={e => { setOwner(e.target.value as typeof owner); setPage(0); }}>
            <option value="all">Anyone</option><option value="you">You</option><option value="unassigned">Unassigned</option></select></label>
          <label className="fd-field">Found by<select value={source} onChange={e => { setSource(e.target.value); setPage(0); }}>
            <option value="all">Any source</option>{sources.map(s => <option key={s} value={s}>{s}</option>)}</select></label>
          {filterCount > 0 && <button className="subtle small" onClick={() => { setSeverities([]); setOwner("all"); setSource("all"); }}>Clear filters</button>}
        </div>}
      </Popover>
      <Popover label="More actions" button={(toggleOpen, isOpen) =>
        <button className="secondary fd-iconButton" aria-expanded={isOpen} title="More actions" aria-label="More actions" onClick={toggleOpen}><Ellipsis aria-hidden/></button>}>
        {close => <>
          <button className="fd-popItem" disabled={!list.length} onClick={() => { close(); exportAs("csv"); }}><Download aria-hidden/>Export {selected.size ? "selected" : "shown"} as CSV</button>
          <button className="fd-popItem" disabled={!list.length} onClick={() => { close(); exportAs("json"); }}><Download aria-hidden/>Export {selected.size ? "selected" : "shown"} as JSON</button>
          <button className="fd-popItem" onClick={() => { close(); reset(); }}><X aria-hidden/>Reset filters</button>
        </>}
      </Popover>
    </div>
    {notice && <div className="v-status fd-notice" role="status"><span>{notice}</span><button className="icon" title="Dismiss" onClick={() => setNotice("")}><X/></button></div>}
    {selected.size > 0 && <div className="fd-bulk" role="toolbar" aria-label="Selected findings">
      <span>{selected.size} selected</span>
      <select aria-label="Mark selected as" value="" onChange={e => { if (e.target.value) bulk({ status: e.target.value as Status }); }}>
        <option value="">Mark as…</option>{findingStatuses.map(s => <option key={s} value={s}>{statusName[s]}</option>)}</select>
      <button className="secondary small" onClick={() => bulk({ owner: "you" })}><UserRound aria-hidden/>Assign to me</button>
      <button className="secondary small" onClick={() => bulk({ owner: "unassigned" })}>Unassign</button>
      <span className="spacer"/>
      <button className="subtle small" onClick={() => setSelected(new Set())}>Clear selection</button>
    </div>}
    {state.findings.length === 0 ? <div className="v-empty fd-empty"><ShieldCheck/><h2>No findings yet</h2>
      <p>Findings appear here when a scan validates a vulnerability, or when you import a SARIF file from another scanner.</p></div>
      : <FindingRows ctx={ctx} list={shown} selection={{ selected, toggle, toggleAll, allShown }} sort={sort} sortBy={sortBy}/>}
    {state.findings.length > 0 && !list.length && <div className="fd-none"><b>No findings match</b><span>Change the filters or search to see more.</span>
      <button className="secondary small" onClick={reset}>Reset filters</button></div>}
    {list.length > 0 && <footer className="fd-pager">
      <span>{page * pageSize + 1}–{Math.min(list.length, (page + 1) * pageSize)} of {list.length} {list.length === 1 ? "finding" : "findings"}</span>
      <span className="spacer"/>
      <label className="fd-pageSize">Rows per page<select value={pageSize} onChange={e => { setPageSize(Number(e.target.value)); setPage(0); }}>
        {pageSizes.map(n => <option key={n} value={n}>{n}</option>)}</select></label>
      <span className="fd-pageButtons">
        <button className="icon" title="Previous page" aria-label="Previous page" disabled={page === 0} onClick={() => setPage(page - 1)}><ChevronLeft/></button>
        <button className="icon" title="Next page" aria-label="Next page" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}><ChevronRight/></button>
      </span>
    </footer>}
  </div>;
}

/** Totals, one segment per severity sized by its share, and how many are new. */
function Summary({ findings }: { findings: Finding[] }) {
  const present = severities.map(s => [s, findings.filter(f => f.severity === s).length] as const).filter(([, n]) => n);
  const fresh = findings.filter(f => f.status === "new").length;
  return <div className="fd-summary" aria-label="Findings by severity">
    <div className="fd-seg fd-segTotal"><small>Findings</small><b>{findings.length}</b></div>
    {present.map(([s, n]) => <div key={s} className="fd-seg" data-severity={s} style={{ flexGrow: n }}><small>{severityName[s]}</small><b>{n}</b></div>)}
    <div className="fd-seg fd-segNew"><small>New</small><b>{fresh}</b></div>
  </div>;
}

type Selection = { selected: Set<string>; toggle: (id: string) => void; toggleAll: () => void; allShown: boolean };

/** Finding rows: title, where it is, then severity, owner, source, status, date and the fix action. */
export function FindingRows({ ctx, list, hideTarget, selection, sort, sortBy }: {
  ctx: Ctx; list: Finding[]; hideTarget?: boolean; selection?: Selection; sort?: Sort; sortBy?: (key: Sort["key"]) => void;
}) {
  const { state, open, setDialog } = ctx;
  const SortIcon = sort?.dir === -1 ? ArrowUp : ArrowDown;
  const header = (key: Sort["key"], label: string) => sortBy
    ? <button className={"fd-sort" + (sort?.key === key ? " active" : "")} onClick={() => sortBy(key)} aria-label={"Sort by " + label.toLowerCase()}>
      {label}{sort?.key === key && <SortIcon aria-hidden/>}</button>
    : <span>{label}</span>;
  return <div className="fd-findings" role="table" aria-label="Findings">
    <div className="fd-fhead" role="row">
      <span role="columnheader">{selection && <input type="checkbox" aria-label="Select all shown" checked={selection.allShown} onChange={selection.toggleAll}/>}</span>
      <span role="columnheader">Finding</span>
      <span className="fd-sorts">
        <span role="columnheader">{header("severity", "Severity")}</span>
        <span role="columnheader">{header("detected", "Detected")}</span>
      </span>
    </div>
    {list.map(f => {
      const fix = state.fixes.find(x => x.findingId === f.id && (x.status === "drafting" || x.status === "proposed"));
      const target = state.targets.find(t => t.id === f.targetId);
      return <div key={f.id} role="row" className={"fd-frow" + (selection?.selected.has(f.id) ? " selected" : "")} tabIndex={0}
        onClick={() => open("finding", f.id)} onKeyDown={e => { if (e.key === "Enter" && e.target === e.currentTarget) open("finding", f.id); }}>
        <span role="cell" className="fd-fcheck" onClick={e => e.stopPropagation()}>
          {selection && <input type="checkbox" aria-label={"Select " + f.title} checked={selection.selected.has(f.id)} onChange={() => selection.toggle(f.id)}/>}</span>
        <span role="cell" className="fd-fmain">
          <b>{f.title}</b>
          <small>{hideTarget ? (f.locations[0] ? locationText(f.locations[0]) : "No location")
            : (target?.label ?? targetName(state.targets, f.targetId)) + " · " + (target ? kindName[target.kind] : "Removed target")}</small>
          <span className="fd-fmeta">
            <SeverityBadge severity={f.severity} chip/>
            <span className="fd-muted">{f.owner === "you" ? "You" : "Unassigned"}</span>
            <span className="fd-source"><ShieldCheck aria-hidden/>{sourceOf(f)}</span>
            <FindingStatus status={f.status}/>
            {f.formalChecks?.length ? <LeanVerdict check={f.formalChecks[f.formalChecks.length - 1]!}/> : null}
            <span className="fd-muted" title={when(f.detectedAt)}>{day(f.detectedAt)}</span>
            {fix ? <button className="fd-chipButton" onClick={e => { e.stopPropagation(); open("fix", fix.id); }}>{fix.status === "drafting" ? "Fixing…" : "View fix"}</button>
              : openFinding(f) && <button className="fd-chipButton" onClick={e => { e.stopPropagation(); setDialog({ kind: "fix", finding: f }); }}>Fix</button>}
          </span>
        </span>
      </div>;
    })}
  </div>;
}
