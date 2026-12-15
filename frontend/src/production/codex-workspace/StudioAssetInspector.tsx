import { useState } from "react";
import type { StudioAsset, StudioJob, StudioModel } from "../../../../source/shared/content-studio";
import { CursorIcon } from "./CursorIcon";
import { StudioAssetPreview, studioPublicUrl } from "./StudioMedia";
import { StudioPickerDialog } from "./StudioReferencePicker";
import "./studio-asset-inspector.css";

interface StudioAssetInspectorProps {
  asset: StudioAsset;
  assets: readonly StudioAsset[];
  jobs: readonly StudioJob[];
  models: readonly StudioModel[];
  disabled: boolean;
  onClose(): void;
  onPreview(asset: StudioAsset): void;
  onEdit(asset: StudioAsset, family: "image" | "video" | "video-edit"): void;
  onCharacter(asset: StudioAsset): void;
  onPost(asset: StudioAsset): void;
  onReuse(job: StudioJob): void;
  onOpenOriginal(url: string): Promise<void>;
}

export function StudioAssetInspector(props: StudioAssetInspectorProps) {
  // A different asset starts with its own copy/open feedback and playback state.
  return <AssetInspector key={props.asset.id} {...props} />;
}

function AssetInspector({ asset, assets, jobs, models, disabled, onClose, onPreview, onEdit, onCharacter, onPost, onReuse, onOpenOriginal }: StudioAssetInspectorProps) {
  const [copied, setCopied] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const job = jobs.find(item => item.id === asset.jobId && item.projectId === asset.projectId);
  const model = models.find(item => item.id === job?.modelId);
  const originalUrl = studioPublicUrl(asset.url);
  const references = new Map<string, string>();
  if (job) {
    job.referenceAssetIds.forEach((id, index) => references.set(id, model?.family === "video" && model.reference === "required" ? index === 0 ? "Start frame" : "End frame" : `Reference ${index + 1}`));
    for (const [key, label] of [["productAssetId", "Product photo"], ["modelAssetId", "Model reference"], ["identityAssetId", "Identity photo"], ["sourceVideoAssetId", "Source video"]] as const) {
      const id = job.settings?.[key];
      if (id) references.set(id, label);
    }
  }
  const siblings = assets.filter(item => item.projectId === asset.projectId && item.kind === asset.kind);
  const index = siblings.findIndex(item => item.id === asset.id);
  const copyPrompt = async () => {
    if (!job?.prompt) return;
    setActionError(null);
    try {
      if (!navigator.clipboard) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(job.prompt);
      setCopied(true);
    } catch { setActionError("Could not copy the prompt. Select the prompt text below and copy it."); }
  };
  const openOriginal = async () => {
    if (!originalUrl) return;
    setActionError(null);
    try { await onOpenOriginal(originalUrl); }
    catch { setActionError("Could not open the original media. Try again."); }
  };
  const metadata = [
    ["Model", model?.label ?? job?.modelId],
    ["Resolution", job?.settings?.resolution?.toUpperCase()],
    ["Format", job?.aspectRatio && job.aspectRatio !== "auto" ? job.aspectRatio : undefined],
    ["Duration", job?.duration ? `${job.duration} seconds` : undefined],
    ["Audio", typeof job?.settings?.sound === "boolean" ? job.settings.sound ? "Generated" : "Off" : undefined],
    ["Character", job?.settings?.influencer?.tier],
    ["Selection seed", job?.settings?.influencer?.seed],
    ["Preset", job?.settings?.presetId],
  ].filter(([, value]) => value != null && value !== "");
  return <StudioPickerDialog title={asset.name} description={asset.jobId ? "Review this campaign result, its prompt and references, then choose what to make next." : "A campaign reference you can reuse in your next creation."} className="cw-studio-asset-inspector" onClose={onClose}>
    <div className="cw-studio-inspector-layout">
      <div className="cw-studio-inspector-media">
        <div className="cw-studio-inspector-stage"><StudioAssetPreview asset={asset} controls /></div>
        <div className="cw-studio-inspector-media-toolbar"><span>{asset.jobId ? "Generated" : "Reference"} · {asset.kind}</span><div><button type="button" className="cw-data-icon-button" aria-label="Previous media" disabled={index <= 0} onClick={() => siblings[index - 1] && onPreview(siblings[index - 1])}><CursorIcon name="chevron-left" size={15} /></button><small>{index + 1} / {siblings.length}</small><button type="button" className="cw-data-icon-button" aria-label="Next media" disabled={index < 0 || index >= siblings.length - 1} onClick={() => siblings[index + 1] && onPreview(siblings[index + 1])}><CursorIcon name="chevron-right" size={15} /></button><button type="button" className="cw-studio-text-button" disabled={!originalUrl} onClick={() => void openOriginal()}>Open<CursorIcon name="link-external" size={12} /></button></div></div>
      </div>
      <aside className="cw-studio-inspector-details">
        <div className="cw-studio-inspector-details-scroll">
          <section><div className="cw-studio-control-heading"><h3>Creation details</h3></div><dl>{metadata.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}<div><dt>Created</dt><dd>{new Date(asset.createdAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</dd></div></dl></section>
          {job?.prompt && <section className="cw-studio-inspector-prompt"><div className="cw-studio-control-heading"><h3>Prompt</h3><button type="button" className="cw-studio-text-button" onClick={() => void copyPrompt()}><CursorIcon name={copied ? "check" : "copy"} size={12} />{copied ? "Copied" : "Copy"}</button></div><p tabIndex={0}>{job.prompt}</p></section>}
          {references.size > 0 && <section><div className="cw-studio-control-heading"><h3>Input references</h3><small>{references.size}</small></div><div className="cw-studio-inspector-references">{[...references.entries()].map(([id, label]) => {
            const reference = assets.find(item => item.id === id && item.projectId === asset.projectId);
            return <button type="button" key={id} disabled={!reference} title={reference?.name ?? "This reference is unavailable"} onClick={() => reference && onPreview(reference)}><span>{reference ? <StudioAssetPreview asset={reference} /> : <CursorIcon name="image" size={20} />}</span><strong>{label}</strong><small>{reference?.name ?? "Unavailable"}</small></button>;
          })}</div></section>}
          {actionError && <p className="cw-studio-error-text" role="alert">{actionError}</p>}
        </div>
        <div className="cw-studio-inspector-next"><h3>Make something next</h3>
          {job && <button type="button" className="cw-data-button cw-data-button--primary" disabled={disabled || !model} onClick={() => onReuse(job)}><CursorIcon name="refresh" size={13} />Recreate</button>}
          <div className="cw-studio-inspector-actions">
            {asset.kind === "image" && <>{models.some(item => item.family === "image" && item.reference !== "none") && <button type="button" className="cw-data-button" disabled={disabled} onClick={() => onEdit(asset, "image")}><CursorIcon name="edit" size={13} />Edit</button>}{models.some(item => item.family === "video" && item.reference === "required") && <button type="button" className="cw-data-button" disabled={disabled} onClick={() => onEdit(asset, "video")}><CursorIcon name="play" size={13} />Animate</button>}{models.some(item => item.family === "influencer") && <button type="button" className="cw-data-button" disabled={disabled} onClick={() => onCharacter(asset)}><CursorIcon name="agent" size={13} />Character</button>}</>}
            {asset.kind === "video" && models.some(item => item.family === "video-edit") && <button type="button" className="cw-data-button" disabled={disabled} onClick={() => onEdit(asset, "video-edit")}><CursorIcon name="edit" size={13} />Restyle</button>}
            {asset.kind !== "audio" && <button type="button" className="cw-data-button" disabled={disabled} onClick={() => onPost(asset)}><CursorIcon name="calendar" size={13} />Post</button>}
          </div><p>Opens the editor with your media. Review before generating or publishing.</p>
        </div>
      </aside>
    </div>
  </StudioPickerDialog>;
}
