import { memo, useState } from "react";
import type { StudioModel } from "../../../../source/shared/content-studio";
import { CursorIcon, type CursorIconName } from "./CursorIcon";
import { HIGGSFIELD_EXAMPLES, type StudioExample } from "./studio-examples";
import { studioPublicUrl } from "./StudioMedia";

const WORKFLOWS: { family: StudioExample["family"]; icon: CursorIconName; title: string; label: string; detail: string }[] = [
  { family: "image", icon: "image", title: "Campaign images", label: "Marketing Studio", detail: "Create or edit images with your product and brand in focus." },
  { family: "video", icon: "play", title: "Bring ideas to motion", label: "Kling 3.0", detail: "Turn a prompt or your first and last frames into a video." },
  { family: "influencer", icon: "agent", title: "Create your character", label: "AI Influencer", detail: "Build a human or animal reference sheet for your campaign." },
  { family: "video-edit", icon: "edit", title: "Restyle a video", label: "Genjutsu", detail: "Transform an existing clip with a visual style and references." },
];

export function studioExamplesForModel(model: StudioModel | null): readonly StudioExample[] {
  if (!model) return [];
  const exact = HIGGSFIELD_EXAMPLES.filter(example => example.modelId === model.id);
  return exact.length ? exact : HIGGSFIELD_EXAMPLES.filter(example => example.family === model.family);
}

export const StudioExamplePoster = memo(function StudioExamplePoster({ example, controls = false }: { example: StudioExample; controls?: boolean }) {
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const [failedVideo, setFailedVideo] = useState<string | null>(null);
  const videoUrl = example.videoUrl ? studioPublicUrl(example.videoUrl) : undefined;
  if (controls && videoUrl && failedVideo !== videoUrl) return <video src={videoUrl} poster={example.imageUrl} controls preload="none" playsInline aria-label={`${example.title} — Higgsfield example`} onError={() => setFailedVideo(videoUrl)} />;
  if (failedImage === example.imageUrl) return <span className="cw-studio-media-fallback"><CursorIcon name="image" size={24} />Preview unavailable</span>;
  return <img src={example.imageUrl} alt={example.title} loading={controls ? "eager" : "lazy"} decoding="async" onError={() => setFailedImage(example.imageUrl)} />;
});

export function StudioWorkflowCards({ disabled = false, actionLabel, onCreate, onPreview }: { disabled?: boolean; actionLabel: string; onCreate(family: StudioExample["family"]): void; onPreview(example: StudioExample): void }) {
  return <div className="cw-studio-workflows cw-studio-example-workflows">{WORKFLOWS.map(workflow => {
    const example = HIGGSFIELD_EXAMPLES.find(item => item.family === workflow.family);
    return <article className="cw-studio-workflow-card" key={workflow.family}>
      {example ? <button type="button" className="cw-studio-workflow-preview" aria-label={`Preview ${example.title}, a Higgsfield example`} onClick={() => onPreview(example)}><StudioExamplePoster example={example} /><span className="cw-studio-example-attribution">Higgsfield example</span><span className="cw-studio-example-preview-cue"><CursorIcon name={example.videoUrl ? "play" : "image"} size={14} />Preview</span></button> : <div className="cw-studio-workflow-placeholder"><CursorIcon name={workflow.icon} size={28} /></div>}
      <div className="cw-studio-workflow-copy"><span className="cw-studio-workflow-model"><CursorIcon name={workflow.icon} size={13} />{example?.modelLabel ?? workflow.label}</span><h3>{workflow.title}</h3><p>{workflow.detail}</p><button type="button" className="cw-studio-workflow-link" disabled={disabled} onClick={() => onCreate(workflow.family)}>{actionLabel}<CursorIcon name="arrow-right" size={14} /></button></div>
    </article>;
  })}</div>;
}

export function StudioExamples({ model, models, disabled, onPreview, onChoose, onBrowse }: { model: StudioModel | null; models: readonly StudioModel[]; disabled: boolean; onPreview(example: StudioExample): void; onChoose(example: StudioExample): void; onBrowse(): void }) {
  const examples = studioExamplesForModel(model);
  if (!examples.length) return null;
  const exactModel = examples.some(example => example.modelId === model?.id);
  return <section className="cw-studio-examples" aria-label="Higgsfield examples">
    <div className="cw-studio-section-heading"><div><span className="cw-studio-eyebrow">{exactModel ? "From Higgsfield" : "Related Higgsfield models"}</span><h2>A little inspiration to start</h2><p className="cw-studio-help">{exactModel ? "Explore a look, then make something for your campaign." : "These examples use the models shown below. Choose one to explore its settings."}</p></div><button type="button" className="cw-studio-text-button" onClick={onBrowse}>Browse<CursorIcon name="arrow-right" size={13} /></button></div>
    <div className="cw-studio-example-gallery">{examples.slice(0, 2).map(example => <article className="cw-studio-example-card" key={example.id}>
      <button type="button" className="cw-studio-example-image" aria-label={`Preview ${example.title}, a Higgsfield example`} onClick={() => onPreview(example)}><StudioExamplePoster example={example} /><span className="cw-studio-example-attribution">Higgsfield example</span><span className="cw-studio-example-preview-cue"><CursorIcon name={example.videoUrl ? "play" : "image"} size={14} />Preview</span></button>
      <div className="cw-studio-example-copy"><small>{example.modelLabel}</small><h3>{example.title}</h3><p>{example.description}</p><div className="cw-studio-example-actions"><button type="button" className="cw-data-button" disabled={disabled || !models.some(item => item.id === example.modelId)} onClick={() => onChoose(example)}>Remix<CursorIcon name="arrow-right" size={13} /></button><button type="button" className="cw-studio-text-button" onClick={() => onPreview(example)}>Preview</button></div></div>
    </article>)}</div>
    <p className="cw-studio-help cw-studio-example-note">Showcase examples from Higgsfield. Your generated media will appear here after you create it.</p>
  </section>;
}
