import { visibleModels } from "./models/selection";
import type { SettingsSection } from "./Settings";
import { ModelPicker, type ConnectModel } from "./ModelPicker";
import { ArtifactFieldsEditor } from "./artifacts/ArtifactFieldsEditor";
import { useState } from "react";
import { ChevronDown, FileDown, Layers, Sparkles, X, CheckCircle2, CircleDashed, Send, LoaderCircle, Building2 } from "lucide-react";
import { names, summaryLimit, type Model, type NullwrightBridge } from "../../../source/shared/nullwright";
import { type Report, type Format, type Stage, templates, stages, markdown, message } from "./reports";

export const stageIcon = { Draft: CircleDashed, Submitted: Send, Resolved: CheckCircle2 };
type Props = {
  projects: { id: string; name: string }[]; report: Report; bridge: NullwrightBridge; models: Model[]; selection: string;
  connectModel: ConnectModel; select: (id: string) => void; update: (changes: Partial<Report>) => void; settings: (section: SettingsSection) => void;
};
export function Editor({ projects, report, bridge, models, selection, select, update, settings, connectModel }: Props) {
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [suggestion, setSuggestion] = useState<{ text: string; original: string; by: string }>();
  const [preview, setPreview] = useState(false);
  const model = models.find(m => m.id === selection);
  const StageIcon = stageIcon[report.stage];
  const bodyChanged = report.body !== templates[report.format].body;
  async function save() {
    try {
      const saved = await bridge.exportMarkdown("REPORT-" + report.format + ".md", markdown(report));
      setNotice(saved ? "Markdown exported" : "");
    } catch (err) { setNotice(message(err)); }
  }
  async function proofread() {
    if (!model || pending) return;
    setPending(true); setNotice(""); setSuggestion(undefined);
    try {
      const text = await bridge.proofread(model.id, report.summary);
      setSuggestion({ text, original: report.summary, by: names[model.provider] });
    } catch (err) { setNotice(message(err)); }
    finally { setPending(false); }
  }
  return <>
    <div className="editHead">
      <div className="control"><StageIcon className={report.stage}/>{report.stage}<ChevronDown/>
        <select aria-label="Status" value={report.stage} onChange={e => update({ stage: e.target.value as Stage })}>
          {stages.map(s => <option key={s}>{s}</option>)}
        </select>
      </div>
      <span className="spacer"/>
      <button onClick={() => setPreview(!preview)} className="subtle">{preview ? "Edit report" : "Preview"}</button>
      <button className="secondary" disabled={!report.title.trim()} onClick={() => void save()} title={report.title.trim() ? "Save as Markdown" : "Add a title to export"}><FileDown/>Export</button>
    </div>
    <div className="scroll"><div className="paper">
      {notice && <div role="status" className="notice">{notice}<button className="icon" aria-label="Dismiss" onClick={() => setNotice("")}><X/></button></div>}
      {preview ? <pre className="preview">{markdown(report)}</pre> : <>
        <input className="reportTitle" placeholder="Untitled report" aria-label="Report title" value={report.title} maxLength={300} onChange={e => update({ title: e.target.value })}/>
        <div className="properties">
          <label><Building2/><input aria-label="Program" placeholder="Add program" value={report.program} onChange={e => update({ program: e.target.value })}/></label>
          <div className="control" title={bodyChanged ? "Keeps your existing Markdown below the summary" : "Report template"}>
            <Layers/>{templates[report.format].name}<ChevronDown/>
            <select aria-label="Template" value={report.format} onChange={e => {
              const format = e.target.value as Format;
              update({ format, ...(!bodyChanged && { body: templates[format].body }) });
            }}>
              {Object.entries(templates).map(([id, t]) => <option value={id} key={id}>{t.name}</option>)}
            </select>
          </div>
          {projects.length > 0 && <div className="control reportProject"><span>{projects.find(p => p.id === report.projectId)?.name || "No project"}</span><ChevronDown/>
            <select aria-label="Report project" value={report.projectId ?? ""} onChange={e => update({ projectId: e.target.value })}>
              <option value="">No project</option>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select></div>}
        </div>
        <ArtifactFieldsEditor value={report.artifact} onChange={artifact => update({ artifact })}/>
        <h2>Disclosure summary</h2>
        <div className="composer">
          <textarea aria-label="Disclosure summary" rows={3} value={report.summary} onChange={e => update({ summary: e.target.value })}
            placeholder="Describe the issue and who it affects in a few sentences…"/>
          <div className="actions">
            <ModelPicker connectModel={connectModel} models={visibleModels(models, selection)} model={model} select={select} settings={settings}/>
            <span className="spacer"/>
            <button className="primary" onClick={() => void proofread()} disabled={pending || !model || !report.summary.trim() || report.summary.length > summaryLimit}>
              {pending ? <LoaderCircle className="spin"/> : <Sparkles/>}{pending ? "Editing…" : "Proofread"}
            </button>
          </div>
        </div>
        <p className="hint">{report.summary.length > summaryLimit ? "Shorten the summary to 3,000 characters to proofread." :
          model ? "Proofread sends only this summary to " + names[model.provider] + ". Review it for private details first." : "Choose a model to proofread your summary. You can write and export offline."}</p>
        {suggestion && <section className="suggestion">
          <h2>Suggested edit · {suggestion.by}</h2>
          <p>{suggestion.text}</p>
          <div className="actions">
            {report.summary !== suggestion.original && <small>Summary changed since this edit.</small>}
            <span className="spacer"/>
            <button className="subtle" onClick={() => setSuggestion(undefined)}>Discard</button>
            <button className="secondary" disabled={report.summary !== suggestion.original} onClick={() => { update({ summary: suggestion.text }); setSuggestion(undefined); }}>Apply edit</button>
          </div>
        </section>}
        <div className="bodyLabel"><h2>Report details</h2><small>Markdown</small></div>
        <textarea className="details" rows={14} aria-label="Report details" value={report.body} onChange={e => update({ body: e.target.value })}/>
      </>}
    </div></div>
  </>;
}
