import { useId, type KeyboardEvent } from "react";
import { useReadingPosition, useTabField } from "../TabState";
import { ArrowUpRight, Files, Plus } from "lucide-react";
import type { Report } from "../reports";
import { referenceKeys, references, validations } from "./fields";
import { groupByProgram, reportTitle, result, severity, SeverityRibbon, Topology } from "./graphs";
import "./artifacts.css";

type Props = {
  reports: Report[];
  onOpen: (id: string) => void;
};
const tabs = ["Findings", "Validation", "Topology", "References"] as const;
type Tab = typeof tabs[number];

export function ArtifactPanel({ reports, onOpen }: Props) {
  const [tab, setTab] = useTabField<Tab>("view", "Findings");
  const position = useReadingPosition<HTMLDivElement>("reports:" + tab);
  const id = useId();
  function moveTab(e: KeyboardEvent<HTMLDivElement>) {
    const index = tabs.indexOf(tab);
    let next: number;
    switch (e.key) {
      case "ArrowRight": next = (index + 1) % tabs.length; break;
      case "ArrowLeft": next = (index + tabs.length - 1) % tabs.length; break;
      case "Home": next = 0; break;
      case "End": next = tabs.length - 1; break;
      default: return;
    }
    e.preventDefault();
    setTab(tabs[next]);
    e.currentTarget.querySelectorAll("button")[next].focus();
  }

  return <>
    <div role="tablist" aria-label="Artifact views" onKeyDown={moveTab}>
      {tabs.map(name =>
        <button key={name} role="tab" id={id + name} aria-controls={id} aria-selected={tab === name}
          tabIndex={tab === name ? 0 : -1} onClick={() => setTab(name)}>
          {name}{name === "Findings" && <span>{reports.length}</span>}
        </button>
      )}
    </div>
    <div ref={position} className="scroll" role="tabpanel" id={id} aria-labelledby={id + tab} key={tab} tabIndex={0}>
      {!reports.length ? <div className="af-empty">
        <Files/>
        <h2>No reports to display</h2>
        <p>Open a report and add finding details to see severity, validation and references here.</p>
        <button className="secondary" onClick={() => onOpen("")}><Plus/>New report</button>
      </div> : <>
        {tab === "Findings" && <Findings reports={reports} onOpen={onOpen}/>}
        {tab === "Validation" && <Validation reports={reports} onOpen={onOpen}/>}
        {tab === "Topology" && <Topology reports={reports} onOpen={onOpen}/>}
        {tab === "References" && <References reports={reports} onOpen={onOpen}/>}
      </>}
    </div>
  </>;
}

function Findings({ reports, onOpen }: Props) {
  const valid = reports.filter(r => result(r) === "Validated").length;
  return <>
    <div className="af-heading">
      <h2>Report summary</h2>
      <p><b>{reports.length}</b> {reports.length === 1 ? "report" : "reports"}, <b>{valid}</b> validated</p>
    </div>
    <SeverityRibbon reports={reports}/>
    <div className="af-box">
      <div className="af-row af-head"><span>Finding</span><span className="af-ref">Reference</span><span>Severity</span><span>Result</span></div>
      {reports.map(r => {
        const refs = [r.artifact?.cve?.trim(), r.artifact?.cwe?.trim()].filter(Boolean).join(" · ");
        const note = [r.artifact?.findingType?.trim(), r.program.trim()].filter(Boolean).join(" · ");
        return <button className="af-row" key={r.id} onClick={() => onOpen(r.id)} title={"Edit finding details for " + reportTitle(r)}>
          <span className="af-name">
            <strong>{reportTitle(r)}</strong>
            <small>{note || "Add finding details"}</small>
            {refs && <code>{refs}</code>}
          </span>
          <code className="af-ref">{refs || "—"}</code>
          <span className="af-badge af-level" data-tone={severity(r)}>{severity(r)}</span>
          <span className="af-badge" data-tone={result(r)}>{result(r)}</span>
        </button>;
      })}
    </div>
    {reports.some(r => !r.artifact?.severity) && <p className="af-hint">Choose a report to add severity and references in Finding details.</p>}
  </>;
}

function Validation({ reports, onOpen }: Props) {
  return <>
    <div className="af-legend af-results">
      {validations.map(status => <span key={status} data-tone={status}>{status}<b>{reports.filter(r => result(r) === status).length}</b></span>)}
    </div>
    {groupByProgram(reports).map(([name, rows]) => <section className="af-box af-group" key={name}>
      <div className="af-heading">
        <strong>{name || "No program"}</strong>
        <small>{rows.filter(r => result(r) === "Validated").length} of {rows.length} validated</small>
      </div>
      {rows.map(r => <button className="af-review" key={r.id} data-tone={result(r)} onClick={() => onOpen(r.id)}>
        <span className="af-name">
          <strong>{reportTitle(r)}</strong>
          <small>{r.artifact?.findingType?.trim() || r.stage}</small>
          {r.artifact?.proofReference?.trim() && <code>PoC · {r.artifact.proofReference}</code>}
        </span>
        <span className="af-badge" data-tone={result(r)}>{result(r)}</span>
      </button>)}
    </section>)}
  </>;
}

function References({ reports, onOpen }: Props) {
  return <>
    <div className="af-heading"><h2>Report references</h2></div>
    {reports.map(r => {
      const keys = referenceKeys.filter(key => r.artifact?.[key]?.trim());
      return <section className="af-box af-sources" key={r.id}>
        <button onClick={() => onOpen(r.id)} title="Edit references">
          <strong>{reportTitle(r)}</strong><ArrowUpRight/>
        </button>
        {!keys.length ? <p>Open this report to add CVE, CWE, PoC, audit or research references.</p> :
          <dl>{keys.map(key => <div key={key}>
            <dt>{references[key]}</dt>
            <dd>{r.artifact?.[key]}</dd>
          </div>)}</dl>}
      </section>;
    })}
  </>;
}
