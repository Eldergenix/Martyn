import { ArrowUpRight, Bug, ChevronDown } from "lucide-react";
import { useReadingPosition } from "../TabState";
import { useFindingRows, type Finding } from "../chat/findings";
import type { Thread } from "../chat/history";
import { RichText } from "../chat/RichText";
import type { Report } from "../reports";
import { referenceKeys, references, severities, validations, type FindingState } from "./fields";

type Props = {
  id: string; thread?: Thread; reports: Report[];
  edit(id: string): void; jump(id: string): void;
  change(row: Finding, next: FindingState): void;
};

const levels = ["Unrated", ...severities] as const;

export function FindingDetail({ id, thread, reports, edit, jump, change }: Props) {
  const row = useFindingRows(thread, reports).find(r => r.id === id);
  const position = useReadingPosition<HTMLDivElement>(id);
  if (!row) return <div className="af-empty"><Bug/><h2>Finding unavailable</h2>
    <p>This entry is no longer in the conversation or saved reports.</p></div>;
  const report = row.report;
  const refs = referenceKeys.filter(k => report?.artifact?.[k]?.trim());
  return <div ref={position} className="scroll af-detail" tabIndex={0} role="region" aria-label="Finding details">
    <h2 dir="auto">{row.title}</h2>
    <p>{[row.source, report ? report.program : thread?.title, report?.artifact?.findingType].filter(Boolean).join(" · ")}</p>
    <div className="af-controls">
      <label>Severity
        <span data-tone={row.level}>
          <select value={row.level} onChange={event => {
            const level = levels.find(value => value === event.target.value);
            if (level) change(row, { level, validation: row.validation });
          }}>{levels.map(level => <option key={level}>{level}</option>)}</select>
          <ChevronDown aria-hidden/>
        </span>
      </label>
      <label>Status
        <span data-tone={row.validation}>
          <select value={row.validation} onChange={event => {
            const validation = validations.find(value => value === event.target.value);
            if (validation) change(row, { level: row.level, validation });
          }}>{validations.map(value => <option key={value}>{value}</option>)}</select>
          <ChevronDown aria-hidden/>
        </span>
      </label>
    </div>
    {row.streaming && <small role="status">Live</small>}
    {row.validation === "Rejected" && <p>Excluded from totals. Choose Pending to restore it.</p>}
    {row.quote && row.quote !== row.title && <blockquote dir="auto">{row.quote}</blockquote>}
    {row.detail && <RichText text={row.detail} streaming={row.streaming}/>}
    {!!refs.length && <dl>{refs.map(k => <div key={k}>
      <dt>{references[k]}</dt><dd>{report?.artifact?.[k]}</dd>
    </div>)}</dl>}
    {report ? <button className="secondary" onClick={() => edit(report.id)}>Open report<ArrowUpRight/></button>
      : row.turnId && <button className="secondary" onClick={() => jump(row.turnId!)}>Show in chat<ArrowUpRight/></button>}
  </div>;
}
