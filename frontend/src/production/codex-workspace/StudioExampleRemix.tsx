import { useId, useState } from "react";
import type { StudioModel, StudioProject } from "../../../../source/shared/content-studio";
import { SandSelect } from "../../recovered/ui/sand-floating-primitives";
import { CursorIcon } from "./CursorIcon";
import { StudioExamplePoster } from "./StudioExamples";
import type { StudioExample } from "./studio-examples";
import "./studio-example-remix.css";

export interface StudioExampleRemixValue {
  projectId: string | null;
  prompt: string;
  aspectRatio?: string;
}

interface StudioExampleRemixProps {
  example: StudioExample;
  models: readonly StudioModel[];
  projects: readonly StudioProject[];
  initialProjectId: string | null;
  disabled: boolean;
  sourceError: string | null;
  onSource(): void;
  onApply(value: StudioExampleRemixValue): void;
}

const FORMAT_LABELS: Record<string, string> = {
  auto: "Automatic · Model chooses",
  "1:1": "1:1 · Square feed",
  "9:16": "9:16 · Stories & vertical video",
  "16:9": "16:9 · Landscape video & web",
  "4:5": "4:5 · Portrait feed",
  "5:4": "5:4 · Landscape feed",
  "3:4": "3:4 · Portrait editorial",
  "4:3": "4:3 · Landscape editorial",
  "2:3": "2:3 · Portrait poster",
  "3:2": "3:2 · Landscape photography",
  "21:9": "21:9 · Cinematic widescreen",
  "7:9": "7:9 · Portrait",
  "9:7": "9:7 · Landscape",
};

function formatPreview(ratio: string) {
  const [width, height] = ratio.split(":").map(Number);
  if (!width || !height || !Number.isFinite(width / height)) return null;
  const scale = Math.min(34 / width, 27 / height);
  return { width: width * scale, height: height * scale };
}

function editorGuidance(model: StudioModel) {
  if (model.family === "influencer") return "Choose a human or animal character, then add your identity and item references in the editor. The output is a 16:9 character sheet.";
  if (model.family === "video-edit") return "Add your source video and choose a live style preset in the editor. Use this direction for the details you want carried through.";
  if (model.family === "video") return model.reference === "required"
    ? "Add your starting image in the editor, then choose the timing. Describe one clear action and how the camera moves."
    : "Describe one clear action and how the camera moves. Choose the timing in the editor; use an image-to-video model there to start from a photo.";
  return model.supportsPresets
    ? "Add your product or image references in the editor. For a live Higgsfield preset, choose Campaign preset there. This direction opens as a direct image draft."
    : "Add your own product or image references in the editor. Keep the subject, lighting and composition specific to your campaign.";
}

/** Local draft preparation only. The enclosing StudioDialog owns focus and dismissal. */
export function StudioExampleRemix(props: StudioExampleRemixProps) {
  return <StudioExampleRemixForm key={props.example.id} {...props} />;
}

function StudioExampleRemixForm({ example, models, projects, initialProjectId, disabled, sourceError, onSource, onApply }: StudioExampleRemixProps) {
  const model = models.find(item => item.id === example.modelId) ?? null;
  const [prompt, setPrompt] = useState(example.prompt ?? "");
  const [projectId, setProjectId] = useState<string | null>(() => projects.some(item => item.id === initialProjectId) ? initialProjectId : null);
  const [aspectRatio, setAspectRatio] = useState(model?.aspectRatios[0] ?? "");
  const promptHelpId = useId();
  const campaignHelpId = useId();
  const selectedProject = projects.find(item => item.id === projectId) ?? null;
  const missingProject = projectId !== null && !selectedProject;
  const selectedRatio = model?.aspectRatios.includes(aspectRatio) ? aspectRatio : model?.aspectRatios[0] ?? "";
  const ratioPreview = formatPreview(selectedRatio);
  const optionalPrompt = model?.promptOptional === true;
  const promptLimit = model?.family === "influencer" ? 4000 : 8000;
  const unavailable = disabled || !model;
  const canApply = !unavailable && !missingProject && (optionalPrompt || Boolean(prompt.trim())) && prompt.length <= promptLimit;
  const hasSourcePrompt = Boolean(example.prompt);
  const suggested = hasSourcePrompt && example.promptKind === "suggested";
  const directionSource = suggested ? "Praxa suggested direction" : hasSourcePrompt ? "Higgsfield example prompt" : "Your creative direction";

  return <form className="cw-studio-remix" onSubmit={event => {
    event.preventDefault();
    if (!canApply) return;
    onApply({ projectId, prompt: prompt.trim(), ...(selectedRatio ? { aspectRatio: selectedRatio } : {}) });
  }}>
    <div className="cw-studio-remix-body">
      <figure className="cw-studio-remix-reference">
        <div className="cw-studio-remix-preview"><StudioExamplePoster example={example} controls /></div>
        <figcaption><span>Higgsfield showcase · {example.category}</span><p>{example.description}</p></figcaption>
        <div className="cw-studio-remix-reference-note"><CursorIcon name="image" size={14} /><p>The example is a visual reference. Add your own media in the editor.</p></div>
      </figure>

      <div className="cw-studio-remix-fields">
        <div className="cw-studio-remix-heading"><span>{model?.label ?? example.modelLabel}</span><h3>Make it yours</h3><p>Shape the direction, choose a format and continue with your campaign.</p></div>
        {!model && <p className="cw-studio-remix-unavailable" role="status">This example’s model is not available in Studio. You can still view the reference on Higgsfield.</p>}
        <label className="cw-studio-field cw-studio-remix-direction"><span>Creative direction{optionalPrompt && <small>Optional</small>}</span><textarea rows={7} value={prompt} onChange={event => setPrompt(event.target.value)} disabled={unavailable} required={!optionalPrompt} maxLength={promptLimit} aria-describedby={promptHelpId} placeholder={example.family === "influencer" ? "Describe your character’s appearance, styling and personality…" : example.family === "video-edit" ? "Describe details to guide the transformation, or choose a preset in the editor…" : "Describe the subject, setting, lighting and composition you want…"} /></label>
        <div className="cw-studio-remix-direction-meta"><span>{directionSource}</span><button type="button" className="cw-studio-text-button" disabled={unavailable || prompt === (example.prompt ?? "")} onClick={() => setPrompt(example.prompt ?? "")}><CursorIcon name="refresh" size={12} />Reset</button></div>
        <p id={promptHelpId} className="cw-studio-remix-source-note">{suggested ? "Written by Praxa from the reference image. This is a starting direction, not Higgsfield’s original preset or prompt." : hasSourcePrompt ? "Start with Higgsfield’s published prompt, then adapt the subject and details for your campaign." : optionalPrompt ? "A direction is optional for this model. You can choose its reference and appearance settings in the editor." : "Describe what you want to create before continuing."}</p>

        {model && model.aspectRatios.length > 0 && <label className="cw-studio-field"><span>Format{model.aspectRatios.length === 1 && <small>Fixed for this model</small>}</span><div className="cw-studio-remix-format"><span className="cw-studio-remix-ratio-preview" aria-hidden="true">{ratioPreview ? <i style={ratioPreview} /> : <CursorIcon name="image" size={20} />}</span><SandSelect value={selectedRatio} disabled={unavailable || model.aspectRatios.length === 1} onValueChange={setAspectRatio} ariaLabel="Draft aspect ratio" options={model.aspectRatios.map(ratio => ({ value: ratio, label: model.family === "influencer" && ratio === "16:9" ? "16:9 · Character sheet" : FORMAT_LABELS[ratio.toLowerCase()] ?? ratio }))} /></div></label>}

        <label className="cw-studio-field"><span>Campaign destination</span><SandSelect ariaLabel="Campaign destination" value={projectId ?? ""} disabled={unavailable} ariaDescribedBy={campaignHelpId} onValueChange={value => setProjectId(value || null)} options={[{ value: "", label: "New campaign…" }, ...(missingProject ? [{ value: projectId ?? "", label: "Campaign unavailable" }] : []), ...projects.map(project => ({ value: project.id, label: project.name }))]} /><small id={campaignHelpId} className={missingProject ? "cw-studio-error-text" : undefined}>{missingProject ? "Choose an available campaign or create a new one." : selectedProject ? "Prepare this draft alongside your campaign’s media and posts." : "You’ll name the campaign and add its brief next."}</small></label>
        {selectedProject?.objective && <p className="cw-studio-remix-objective"><span>Campaign objective</span>{selectedProject.objective}</p>}
        {model && <div className="cw-studio-remix-next"><span>Next in the editor</span><p>{editorGuidance(model)}</p></div>}
      </div>
    </div>

    <footer className="cw-studio-remix-footer">
      {sourceError && <p className="cw-studio-error-text" role="alert">{sourceError}</p>}
      <div className="cw-studio-remix-footer-context"><strong>{missingProject ? "Choose a campaign" : selectedProject?.name ?? "New campaign"}</strong><small>No generation starts until you choose Generate in the editor.</small></div>
      <div className="cw-studio-remix-footer-actions"><button type="button" className="cw-studio-text-button" onClick={onSource}>Source<CursorIcon name="link-external" size={13} /></button><button type="submit" className="cw-data-button cw-data-button--primary" disabled={!canApply}>{projectId ? "Prepare" : "Continue"}<CursorIcon name="arrow-right" size={13} /></button></div>
    </footer>
  </form>;
}
