import type { ReactNode } from "react";
import type { ArtexCoverage, ArtexSeverity, ArtexSeverityCounts } from "../../../../source/shared/artex";
import { kindLabel } from "./graph";

export const severities: readonly ArtexSeverity[] = ["critical", "high", "medium", "low"];
const severityLabel: Record<ArtexSeverity, string> = { critical: "Critical", high: "High", medium: "Medium", low: "Low" };
const percent = (ratio: number) => (ratio * 100 >= 10 || ratio === 0 ? Math.round(ratio * 100) : (ratio * 100).toFixed(1)) + "%";

export function Tiles({ children }: { children: ReactNode }) {
  return <div className="ax-tiles">{children}</div>;
}

export function Tile({ label, value, detail, tone }: { label: string; value: ReactNode; detail?: ReactNode; tone?: ArtexSeverity | "running" }) {
  return <div className="ax-tile" data-tone={tone}>
    <small>{label}</small><strong>{value}</strong>{detail && <span>{detail}</span>}
  </div>;
}

/** Findings per severity. Severity uses the reserved status colors and always
 * carries its name and count as text. */
export function SeverityBars({ counts, empty = "No findings yet." }: { counts: ArtexSeverityCounts; empty?: string }) {
  const total = severities.reduce((s, k) => s + counts[k], 0);
  if (!total) return <p className="ax-none">{empty}</p>;
  const max = Math.max(...severities.map(k => counts[k]));
  return <div className="ax-bars" role="table" aria-label="Findings by severity">
    {severities.map(k => <div className="ax-bar" role="row" key={k} title={counts[k] + " " + severityLabel[k].toLowerCase() + " of " + total}>
      <span role="rowheader"><i data-severity={k}/>{severityLabel[k]}</span>
      <span className="ax-track" aria-hidden><span data-severity={k} style={{ width: counts[k] ? Math.max(2, counts[k] / max * 100) + "%" : 0 }}/></span>
      <b role="cell">{counts[k]}</b>
    </div>)}
  </div>;
}

/** Thin stacked strip of a task's findings for list rows. */
export function SeverityStrip({ counts }: { counts: ArtexSeverityCounts }) {
  const total = severities.reduce((s, k) => s + counts[k], 0);
  const text = severities.filter(k => counts[k]).map(k => counts[k] + " " + k).join(", ");
  if (!total) return <small className="ax-stripEmpty">No findings</small>;
  return <span className="ax-strip" role="img" aria-label={text} title={text}>
    {severities.filter(k => counts[k]).map(k => <span key={k} data-severity={k} style={{ flexGrow: counts[k] }}/>)}
    <b>{total}</b>
  </span>;
}

/** Tested share of in-scope assets, overall and per asset type. */
export function CoverageBars({ coverage }: { coverage: ArtexCoverage }) {
  if (!coverage.enabled) return <p className="ax-none">Coverage tracking is off for this test. Start a coverage-mode test to measure it.</p>;
  if (!coverage.total) return <p className="ax-none">No assets in scope yet.</p>;
  const rows = [...coverage.byType].filter(r => r.total).sort((a, b) => b.total - a.total);
  const max = Math.max(...rows.map(r => r.total), 1);
  return <div className="ax-bars ax-coverage" role="table" aria-label="Coverage by asset type">
    {rows.map(r => <div className="ax-bar" role="row" key={r.type} title={r.tested + " of " + r.total + " " + kindLabel(r.type).toLowerCase() + " tested"}>
      <span role="rowheader">{kindLabel(r.type)}</span>
      <span className="ax-track" aria-hidden><span className="ax-total" style={{ width: r.total / max * 100 + "%" }}>
        <span className="ax-tested" style={{ width: r.total ? r.tested / r.total * 100 + "%" : 0 }}/></span></span>
      <b role="cell">{r.tested}/{r.total}<small>{percent(r.total ? r.tested / r.total : 0)}</small></b>
    </div>)}
  </div>;
}

export { percent };
