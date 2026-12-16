import { ChevronRight, Tags } from "lucide-react";
import { type ArtifactFields, referenceKeys, references, severities, validations } from "./fields";
import "./artifacts.css";

type Props = { value: ArtifactFields | undefined; onChange: (value: ArtifactFields) => void };

export function ArtifactFieldsEditor({ value = {}, onChange }: Props) {
  const update = (patch: ArtifactFields) => onChange({ ...value, ...patch });
  return <details className="artifactFields">
    <summary>
      <Tags/>Finding details
      <small>{[value.severity, value.validation].filter(Boolean).join(" · ") || "Optional"}</small>
      <ChevronRight/>
    </summary>
    <div className="af-grid">
      <label>Severity
        <select value={value.severity ?? ""} onChange={e => update({ severity: (e.target.value || undefined) as ArtifactFields["severity"] })}>
          <option value="">Unrated</option>
          {severities.map(s => <option key={s}>{s}</option>)}
        </select>
      </label>
      <label>Validation
        <select value={value.validation ?? "Pending"} onChange={e => update({ validation: e.target.value as ArtifactFields["validation"] })}>
          {validations.map(s => <option key={s}>{s}</option>)}
        </select>
      </label>
      <label className="af-wide">Finding type
        <input placeholder="Classification" value={value.findingType ?? ""} onChange={e => update({ findingType: e.target.value })}/>
      </label>
      {referenceKeys.map(key => {
        const short = key === "cve" || key === "cwe";
        return <label key={key} className={short ? "" : "af-wide"}>{references[key]}
          <input placeholder={short ? "Identifier" : "Document, section or URL"} value={value[key] ?? ""}
            onChange={e => update({ [key]: e.target.value })}/>
        </label>;
      })}
    </div>
    <p>These details stay in this workspace and are excluded from Markdown exports.</p>
  </details>;
}
