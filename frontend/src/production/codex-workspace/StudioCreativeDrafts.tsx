import { useState } from "react";
import type { StudioAsset, StudioModel } from "../../../../source/shared/content-studio";
import { SandSelect } from "../../recovered/ui/sand-floating-primitives";
import { CursorIcon } from "./CursorIcon";
import { StudioAssetPreview } from "./StudioMedia";
import type { StudioCreativeDraft } from "./studio-creative-drafts";
import "./studio-creative-drafts.css";

interface Props {
  drafts: readonly StudioCreativeDraft[];
  models: readonly StudioModel[];
  assets: readonly StudioAsset[];
  activeId: string | null;
  disabled: boolean;
  canPlan: boolean;
  onOpen(draft: StudioCreativeDraft): void;
  onCopy(draft: StudioCreativeDraft): void;
  onRename(draft: StudioCreativeDraft): void;
  onRemove(draft: StudioCreativeDraft): void;
  onPlan(draft: StudioCreativeDraft): void;
  onSave(): void;
}

export function StudioCreativeDrafts({ drafts, models, assets, activeId, disabled, canPlan, onOpen, onCopy, onRename, onRemove, onPlan, onSave }: Props) {
  const [query, setQuery] = useState("");
  const [family, setFamily] = useState("all");
  const visible = drafts.filter(draft => `${draft.name} ${draft.prompt}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()) && (family === "all" || models.find(model => model.id === draft.modelId)?.family === family)).toSorted((a, b) => b.updatedAt - a.updatedAt);
  return <section className="cw-studio-creative-drafts" aria-label="Saved creative drafts">
    <div className="cw-studio-section-heading"><div><h2>Keep a few directions in play</h2><p className="cw-studio-help">Save prompts, references and settings for this campaign. Drafts stay on this device.</p></div><button type="button" className="cw-data-button" disabled={disabled} onClick={onSave}><CursorIcon name="plus" size={13} />Save</button></div>
    {drafts.length > 0 && <div className="cw-studio-creative-filters"><label className="cw-studio-search"><CursorIcon name="search" size={14} /><input type="search" aria-label="Search creative drafts" placeholder="Find a direction…" value={query} onChange={event => setQuery(event.target.value)} /></label><label className="cw-studio-field"><SandSelect ariaLabel="Creative draft type" value={family} onValueChange={setFamily} options={[{ value: "all", label: "All creative drafts" }, { value: "image", label: "Images" }, { value: "video", label: "Videos" }, { value: "influencer", label: "Characters" }, { value: "video-edit", label: "Video edits" }]} /></label></div>}
    {visible.length ? <div className="cw-studio-creative-list">{visible.map(draft => {
      const model = models.find(item => item.id === draft.modelId);
      const referenceId = draft.settings.productAssetId ?? draft.settings.identityAssetId ?? draft.settings.sourceVideoAssetId ?? draft.references[0];
      const reference = assets.find(asset => asset.id === referenceId && asset.projectId === draft.projectId);
      const refCount = new Set([...draft.references, draft.settings.productAssetId, draft.settings.modelAssetId, draft.settings.identityAssetId, draft.settings.sourceVideoAssetId].filter(Boolean)).size;
      return <article className="cw-studio-creative-card" key={draft.id} data-active={activeId === draft.id}>
        <div className="cw-studio-creative-card-heading"><span className="cw-studio-creative-thumb">{reference ? <StudioAssetPreview asset={reference} /> : <CursorIcon name={model?.kind === "video" ? "play" : "image"} size={23} />}</span><div><h3>{draft.name}</h3><span>{model?.label ?? "Model unavailable"}</span></div><button type="button" className="cw-data-icon-button" aria-label={`Rename ${draft.name}`} disabled={disabled} onClick={() => onRename(draft)}><CursorIcon name="edit" size={13} /></button></div>
        <p className="cw-studio-creative-direction">{draft.prompt || "Direction is optional for this model. Continue with its saved character or style settings."}</p>
        <div className="cw-studio-creative-meta">{draft.aspectRatio && <span>{draft.aspectRatio === "auto" ? "Auto framing" : draft.aspectRatio}</span>}{draft.settings.resolution && <span>{draft.settings.resolution.toUpperCase()}</span>}{draft.duration != null && <span>{draft.duration}s</span>}{draft.presetMode && <span>Campaign preset</span>}<span>{refCount} {refCount === 1 ? "reference" : "references"}</span></div>
        <div className="cw-studio-creative-saved"><span>{activeId === draft.id ? "Open in creator" : "Saved"}</span><time dateTime={new Date(draft.updatedAt).toISOString()}>{new Date(draft.updatedAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</time></div>
        <div className="cw-studio-creative-actions"><button type="button" className="cw-data-button" disabled={disabled || !model} onClick={() => onOpen(draft)}>Open<CursorIcon name="arrow-right" size={13} /></button><button type="button" className="cw-studio-text-button" disabled={disabled} onClick={() => onCopy(draft)}>Duplicate</button><button type="button" className="cw-studio-text-button" disabled={disabled || !canPlan} title={canPlan ? "Prepare a message with this direction for your campaign bot" : "Assign a content bot in Campaign settings"} onClick={() => onPlan(draft)}><CursorIcon name="robot" size={13} />Plan</button><button type="button" className="cw-data-icon-button" aria-label={`Remove ${draft.name}`} disabled={disabled} onClick={() => onRemove(draft)}><CursorIcon name="trash" size={13} /></button></div>
      </article>;
    })}</div> : <div className="cw-studio-library-empty"><CursorIcon name={drafts.length ? "search" : "edit"} size={26} /><h3>{drafts.length ? "No matching creative drafts" : "Your next idea can wait here"}</h3><p>{drafts.length ? "Try another phrase or show all creation types." : "Save a product shot, a video concept or a character direction. Come back to refine it before generating."}</p>{drafts.length ? <button type="button" className="cw-data-button" onClick={() => { setQuery(""); setFamily("all"); }}>Clear</button> : <button type="button" className="cw-data-button" disabled={disabled} onClick={onSave}>Save</button>}</div>}
  </section>;
}
