import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { StudioJob } from "../../../../source/shared/content-studio";
import { downloadSpacesImage, isLocalSpacesImage, type SpacesImageAsset, type SpacesImageService } from "./spaces-image-service";
import { SpacesIcon } from "./SpacesIcon";
import { SpacesImagePreview } from "./SpacesImagePreview";
import "./spaces-image-creator.css";

const statusLabel: Record<StudioJob["status"], string> = {
  submitting: "Submitting image", queued: "Image queued", processing: "Creating your image",
  completed: "Your image is ready", failed: "Image generation failed", outcome_unknown: "Image submission unconfirmed",
};

export interface SpacesImageCreatorProps {
  service: SpacesImageService;
  initialAsset?: SpacesImageAsset;
  onClose(): void;
  onOpenSettings?(): void;
  onOpenProviderSettings?(): void;
  onPreview?(asset: SpacesImageAsset): void;
  onDownload?(asset: SpacesImageAsset): void;
}

export function SpacesImageCreator({ service, initialAsset, onClose, onOpenSettings, onOpenProviderSettings, onPreview, onDownload }: SpacesImageCreatorProps) {
  const state = useSyncExternalStore(service.subscribe, service.getSnapshot, service.getSnapshot);
  const dialog = useRef<HTMLDialogElement>(null);
  const promptInput = useRef<HTMLTextAreaElement>(null);
  const headingId = useId();
  const [prompt, setPrompt] = useState("");
  const [modelId, setModelId] = useState("");
  const [aspectRatio, setAspectRatio] = useState("");
  const [resolution, setResolution] = useState("");
  const [referenceAssetId, setReferenceAssetId] = useState(initialAsset?.id ?? "");
  const [jobId, setJobId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reference = state.assets.find(asset => asset.id === referenceAssetId);
  const models = state.models.filter(model => referenceAssetId ? model.reference !== "none" && (!reference || (model.source === "local") === isLocalSpacesImage(reference)) : model.reference !== "required");
  const model = models.find(item => item.id === modelId) ?? models.find(item => state.providers.some(provider => provider.id === item.provider && provider.configured)) ?? models[0];
  const ratio = model?.aspectRatios.includes(aspectRatio) ? aspectRatio : model?.aspectRatios[0] ?? "";
  const size = model?.resolutions.includes(resolution) ? resolution : model?.resolutions[0] ?? "";
  const configured = state.providers.some(provider => provider.id === model?.provider && provider.configured);
  const job = state.jobs.find(item => item.id === jobId);
  const attempt = state.pending.find(item => item.kind === "generate" && item.input?.prompt === prompt.trim() && item.input.modelId === model?.id);
  const output = job ? state.assets.filter(asset => asset.jobId === job.id) : [];
  const inProgress = job && ["submitting", "queued", "processing"].includes(job.status);

  useEffect(() => {
    dialog.current?.showModal();
    promptInput.current?.focus();
    void service.load().catch(() => {});
    return () => { dialog.current?.close(); };
  }, [service]);
  const check = async (identity: string) => {
    setError(null);
    try { const result = await service.check(identity); if (result) setJobId(result.id); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Image status could not be checked."); }
  };

  const content = <dialog ref={dialog} className="sp-dialog sp-image-creator" aria-labelledby={headingId} onCancel={event => { event.preventDefault(); onClose(); }}>
    <header><div><span className="sp-create-eyebrow"><SpacesIcon name="image" size={16} />Spaces</span><h2 id={headingId}>{initialAsset ? "Edit image" : "Create image"}</h2></div><button type="button" className="sp-icon-button" aria-label="Close image creator" onClick={onClose}><SpacesIcon name="close" /></button></header>
    <form onSubmit={event => {
      event.preventDefault();
      if (!model) return;
      setError(null);
      void service.generate({ prompt, modelId: model.id, aspectRatio: ratio, ...(size ? { resolution: size } : {}), ...(referenceAssetId ? { referenceAssetId } : {}) })
        .then(result => { if (result) setJobId(result.id); })
        .catch(cause => setError(cause instanceof Error ? cause.message : "The image could not be created."));
    }}>
      <label>Describe your image<textarea ref={promptInput} value={prompt} onChange={event => setPrompt(event.target.value)} placeholder={referenceAssetId ? "What would you like to change?" : "A quiet coastal town, soft morning light…"} maxLength={8_000} rows={4} required disabled={state.busy} /></label>
      <div className="sp-image-options"><label>Model<select value={model?.id ?? ""} onChange={event => setModelId(event.target.value)} disabled={state.busy || !models.length}>{!models.length && <option value="">{state.loading ? "Loading models…" : "No image models available"}</option>}{models.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>{Boolean(model?.aspectRatios.length) && <label>Aspect ratio<select value={ratio} onChange={event => setAspectRatio(event.target.value)} disabled={state.busy}>{model?.aspectRatios.map(value => <option key={value} value={value}>{value}</option>)}</select></label>}{Boolean(model?.resolutions.length) && <label>Resolution<select value={size} onChange={event => setResolution(event.target.value)} disabled={state.busy}>{model?.resolutions.map(value => <option key={value} value={value}>{value}</option>)}</select></label>}</div>
      <label>Reference image<select value={referenceAssetId} onChange={event => setReferenceAssetId(event.target.value)} disabled={state.busy}><option value="">No reference</option>{state.assets.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}</select></label>
      {reference && <div className="sp-image-reference"><SpacesImagePreview service={service} asset={reference} controls/><span>{reference.name}</span><button type="button" className="sp-quiet-button" disabled={state.busy} onClick={() => setReferenceAssetId("")}>Remove</button></div>}
      {!configured && !state.loading && <div className="sp-create-status"><p>{model?.source === "local" ? "Add your OpenAI API key in Settings → Router to start creating." : "Connect an image provider in Studio to start creating."}</p>{model?.source === "local" ? onOpenProviderSettings && <button type="button" className="sp-secondary" onClick={onOpenProviderSettings}>Open provider settings</button> : onOpenSettings && <button type="button" className="sp-secondary" onClick={onOpenSettings}>Open Studio</button>}</div>}
      {(error || state.error) && <p role="alert" className="sp-dialog-error">{error || state.error}</p>}
      {(job || attempt) && <section className="sp-create-status" aria-live="polite"><div className="sp-create-status-line"><SpacesIcon name={job?.status === "completed" ? "check" : "clock"} /><strong>{job ? statusLabel[job.status] : attempt?.state === "submitting" ? "Submitting image" : "Image submission unconfirmed"}</strong></div>{job?.error && <p>{job.error}</p>}{inProgress && <p>You can close this window. Your image will appear in Images when it is ready.</p>}{(job?.status === "outcome_unknown" || attempt?.state === "outcome_unknown") && <p>Check the original request before generating again.</p>}{job && !["completed", "failed"].includes(job.status) || attempt?.state === "outcome_unknown" ? <button className="sp-secondary" type="button" disabled={state.busy || state.loading} onClick={() => void check(job?.id ?? attempt!.requestKey)}><SpacesIcon name="refresh" size={14} />Check status</button> : null}</section>}
      {output.length > 0 && <div className="sp-image-results">{output.map(asset => <article key={asset.id}><button type="button" className="sp-image-result-preview" onClick={() => onPreview?.(asset)} disabled={!onPreview} aria-label={`Preview ${asset.name}`}><SpacesImagePreview service={service} asset={asset} controls /></button><button type="button" className="sp-secondary" onClick={() => { if (onDownload) onDownload(asset); else void downloadSpacesImage(service, asset).catch(cause => setError(cause instanceof Error ? cause.message : "The image could not be downloaded.")); }}><SpacesIcon name="arrow-up" size={14} style={{ transform: "rotate(180deg)" }} />Download</button></article>)}</div>}
      <footer><p>{model?.source === "local" ? "Uses your configured OpenAI provider. Images are saved privately on this Mac." : "Uses your connected image provider. Results are saved to your library."}</p><button className="sp-primary" type="submit" disabled={state.busy || !configured || !model || !prompt.trim() || Boolean(attempt)}>{state.busy ? "Working…" : referenceAssetId ? "Generate edit" : "Generate image"}<SpacesIcon name="arrow-up" size={14} /></button></footer>
    </form>
  </dialog>;
  return typeof document === "undefined" ? content : createPortal(content, document.querySelector(".cw-shell") ?? document.body);
}
