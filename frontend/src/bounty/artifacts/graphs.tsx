import { useTabField } from "../TabState";
import { Building2, CheckCircle2, CircleDashed, FileText, Send } from "lucide-react";
import { type Report, stages } from "../reports";
import { severities } from "./fields";

export const reportTitle = (r: Report) => r.title.trim() || "Untitled report";
export const severity = (r: Report) => r.artifact?.severity ?? "Unrated";
export const result = (r: Report) => r.artifact?.validation ?? "Pending";

export function groupByProgram(reports: Report[]) {
  const groups = new Map<string, Report[]>();
  for (const r of reports) {
    const program = r.program.trim();
    const members = groups.get(program);
    if (members) members.push(r);
    else groups.set(program, [r]);
  }
  return [...groups];
}

// The four samples sit under the center of each total. Trace the lower edge in reverse.
function edge(points: number[], reverse = false) {
  const step = reverse ? -100 : 100;
  const start = reverse ? 400 : 0;
  const values = reverse ? points.toReversed() : points;
  let line = `${start} ${values[0]} h${step / 2}`;
  for (let i = 1; i < values.length; i++) {
    const x = start + step * i;
    line += ` C${x} ${values[i - 1]} ${x} ${values[i]} ${x + step / 2} ${values[i]}`;
  }
  return line + ` h${step / 2}`;
}

export function SeverityRibbon({ reports }: { reports: Report[] }) {
  const reviewed = reports.filter(r => result(r) !== "Pending");
  const validated = reviewed.filter(r => result(r) === "Validated");
  const documented = validated.filter(r => r.artifact?.proofReference?.trim());
  const samples = [
    ["Reports", "All reports", reports],
    ["Reviewed", "Validated or rejected", reviewed],
    ["Validated", "Marked as validated", validated],
    ["With PoC", "Validated with a PoC reference", documented],
  ] as const;

  // Square-root scaling keeps small cohorts visible. Within each sample, shares are linear.
  const heights = samples.map(([, , rows]) => 76 * Math.sqrt(rows.length / reports.length));
  let top = heights.map(h => 42 - h / 2);
  const layers = [...severities, "Unrated"].map(level => {
    const counts = samples.map(([, , rows]) => rows.filter(r => severity(r) === level).length);
    const bottom = top.map((y, i) => y + heights[i] * counts[i] / (samples[i][2].length || 1));
    const path = "M" + edge(top) + " L" + edge(bottom, true) + " Z";
    top = bottom;
    return { level, path, count: counts[0] };
  }).filter(layer => layer.count);

  return <>
    <div className="af-box">
      <dl className="af-totals">
        {samples.map(([label, description, rows]) => <div key={label} title={description}>
          <dt>{label}<small>{description}</small></dt><dd>{rows.length}</dd>
        </div>)}
      </dl>
      <svg className="af-ribbon" viewBox="0 0 400 84" preserveAspectRatio="none" aria-hidden="true">
        {layers.map(({ level, path }) => <path data-tone={level} key={level} d={path} fill="var(--tone)"/>)}
        <path d="M100 0v84 M200 0v84 M300 0v84" fill="none" stroke="var(--stroke)"
          strokeDasharray="4 4" vectorEffect="non-scaling-stroke"/>
      </svg>
    </div>
    <div className="af-legend">
      {layers.map(({ level, count }) => <span key={level} data-tone={level}>{level} <b>{count}</b></span>)}
    </div>
  </>;
}

const stageIcons = { Draft: CircleDashed, Submitted: Send, Resolved: CheckCircle2 };

export function Topology({ reports, onOpen }: { reports: Report[]; onOpen: (id: string) => void }) {
  const [selected, setSelected] = useTabField("selected", "");
  const current = reports.find(r => r.id === selected) ?? reports[0];
  const groups = groupByProgram(reports);
  const statuses = stages.filter(stage => reports.some(r => r.stage === stage));
  const pitch = 96;
  const height = 60 + reports.length * pitch;
  const statusY = (index: number) => (index + .5) * (height - 60) / statuses.length;
  let offset = 0;
  const programs = groups.map(([name, rows]) => {
    const y = (offset + rows.length / 2) * pitch;
    const nodes = rows.map((report, i) => {
      const cy = (offset + i + .5) * pitch + 36;
      const sy = statusY(statuses.indexOf(report.stage));
      const d = `M16 ${y} C33 ${y} 33 ${cy} 50 ${cy} S67 ${sy} 84 ${sy}`;
      return { report, cy, d };
    });
    offset += rows.length;
    return { name, y, nodes };
  });
  const nodes = programs.flatMap(p => p.nodes);
  const active = nodes.find(n => n.report === current)!;
  return <div className="af-box">
    <div className="af-legend af-columns">
      <span data-tone="Program">Program</span><span data-tone="Report">Report</span><span data-tone="Status">Status</span>
    </div>
    <div className="af-graph" style={{ height }}>
      <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" aria-hidden="true">
        {nodes.map(({ d, report }) => <path key={report.id} d={d} stroke="var(--stroke)" strokeDasharray="4 5"/>)}
        <path d={active.d} className="af-glow"/><path d={active.d} className="af-connection"/>
      </svg>
      {programs.map(({ name, y }) =>
        <div className="af-node" key={name} data-tone="Program" data-active={name === current.program.trim()} style={{ top: y }} title={name || "No program"}>
          <i><Building2/></i><span>{name || "No program"}</span>
        </div>
      )}
      {nodes.map(({ report, cy }) =>
        <button className="af-node" key={report.id} data-tone="Report" aria-pressed={report === current} style={{ top: cy }}
          title={reportTitle(report)} onClick={() => setSelected(report.id)}>
          <i><FileText/></i><span>{reportTitle(report)}</span>
        </button>
      )}
      {statuses.map((stage, index) => {
        const Icon = stageIcons[stage];
        return <div className="af-node" key={stage} data-tone="Status" data-active={current.stage === stage} style={{ top: statusY(index) }}>
          <i><Icon/></i><span>{stage}</span>
        </div>;
      })}
    </div>
    <div className="af-selection">
      <div className="grow">
        <strong>{reportTitle(current)}</strong>
        <p>{current.program.trim() || "No program"} · {current.stage} · {result(current)}</p>
      </div>
      <button className="secondary" onClick={() => onOpen(current.id)}>Open report</button>
    </div>
  </div>;
}
