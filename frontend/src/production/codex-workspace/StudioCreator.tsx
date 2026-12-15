import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ContentStudioBridge, StudioAsset, StudioGenerationSettings, StudioInfluencerOptions, StudioInfluencerTier, StudioModel, StudioPresetPage } from "../../../../source/shared/content-studio";
import { ThemeTab, ThemeTabs } from "../../recovered/ui/theme-tabs";
import { SandSelect } from "../../recovered/ui/sand-floating-primitives";
import { CursorIcon, type CursorIconName } from "./CursorIcon";
import { StudioAssetPreview, studioPublicUrl } from "./StudioMedia";
import { StudioPresetPicker, StudioPresetThumbnail } from "./StudioPresetPicker";
import { StudioModelPicker } from "./StudioModelPicker";
import { StudioVisualDirection } from "./StudioVisualDirection";
import { StudioPromptEditor, type StudioPromptReference } from "./StudioPromptEditor";
import { StudioReferencePicker } from "./StudioReferencePicker";
import { StudioAppearanceCatalog } from "./StudioAppearanceCatalog";
import "./studio-creator-ux.css";

export type StudioReferenceRole = "reference" | "startFrame" | "endFrame" | "product" | "model" | "identity" | "sourceVideo";
export interface StudioCreatorProps {
  bridge: ContentStudioBridge;
  models: readonly StudioModel[];
  model: StudioModel | null;
  assets: readonly StudioAsset[];
  prompt: string;
  aspectRatio: string;
  duration: number | null;
  references: readonly string[];
  settings: StudioGenerationSettings;
  presetMode: boolean;
  disabled: boolean;
  providerReady: boolean;
  submitting: boolean;
  uncertain: boolean;
  campaignReady?: boolean;
  campaignBrief?: string;
  workspaceKey?: string;
  onCampaign?(): void;
  onModel(model: StudioModel): void;
  onPrompt(prompt: string): void;
  onAspectRatio(value: string): void;
  onDuration(value: number): void;
  onReferences(ids: string[]): void;
  onSettings(settings: StudioGenerationSettings): void;
  onPresetMode(value: boolean): void;
  onUpload(file: File, role: StudioReferenceRole): void;
  onAddUrl(url: string, role: StudioReferenceRole): void;
  onProvider(): void;
  onGenerate(): void;
}

const FAMILIES: { id: StudioModel["family"]; label: string; icon: CursorIconName }[] = [
  { id: "image", label: "Image", icon: "image" }, { id: "video", label: "Video", icon: "play" }, { id: "influencer", label: "Character", icon: "agent" }, { id: "video-edit", label: "Restyle", icon: "edit" },
];
const HUMAN_TIERS: { id: StudioInfluencerTier; label: string; detail: string }[] = [{ id: "normal", label: "Natural", detail: "Everyday appearance" }, { id: "freak", label: "Bold", detail: "Distinctive features" }, { id: "total", label: "Extreme", detail: "Stronger transformations" }];
const ANIMAL_TIERS: { id: StudioInfluencerTier; label: string }[] = [{ id: "cats", label: "Cat" }, { id: "dogs", label: "Dog" }, { id: "capybaras", label: "Capybara" }, { id: "birds", label: "Bird" }, { id: "frogs", label: "Frog" }, { id: "insects", label: "Insect" }];
const roleKey = { product: "productAssetId", model: "modelAssetId", identity: "identityAssetId", sourceVideo: "sourceVideoAssetId" } as const;
const ROLE_LABELS: Record<StudioReferenceRole, string> = { reference: "Image references", startFrame: "Start frame", endFrame: "End frame", product: "Product photo", model: "Model reference", identity: "Identity photo", sourceVideo: "Source video" };

function ReferenceTile({ label, asset, selected, required, disabled, uploadDisabled, kind = "image", wide = false, onChoose, onUpload, onRemove }: { label: string; asset?: StudioAsset; selected: boolean; required?: boolean; disabled: boolean; uploadDisabled: boolean; kind?: "image" | "video"; wide?: boolean; onChoose(): void; onUpload(): void; onRemove(): void }) {
  return <div className={`cw-studio-role-tile${wide ? " cw-studio-role-tile--wide" : ""}`}>
    <div className="cw-studio-role-label"><strong>{label}</strong><small>{required ? "Required" : "Optional"}</small></div>
    <div className="cw-studio-role-visual"><button type="button" className="cw-studio-role-preview" aria-label={`Choose ${label.toLowerCase()} from library`} disabled={disabled} onClick={onChoose}>{asset ? <StudioAssetPreview asset={asset} /> : <span><CursorIcon name={kind === "video" ? "play" : "plus"} size={21} /><small>{selected ? "Reference unavailable" : "Choose"}</small></span>}</button>{selected && <button type="button" className="cw-studio-role-remove" aria-label={`Remove ${label.toLowerCase()}`} disabled={disabled} onClick={onRemove}><CursorIcon name="close" size={12} /></button>}</div>
    <div className="cw-studio-role-actions"><button type="button" disabled={disabled} onClick={onChoose}>{asset ? "Replace" : "Library"}</button><button type="button" disabled={disabled || uploadDisabled} onClick={onUpload}><CursorIcon name="plus" size={11} />Upload</button></div>
  </div>;
}

export function StudioCreator(props: StudioCreatorProps) {
  const { bridge, model, models, assets, prompt, aspectRatio, duration, references, settings, providerReady, presetMode } = props;
  // Preserve the exact input fingerprint while an earlier paid submission is unresolved.
  const disabled = props.disabled || props.uncertain;
  const campaignReady = props.campaignReady !== false;
  const referenceDisabled = disabled || !campaignReady;
  const [presets, setPresets] = useState<{ kind: "marketing" | "video-edit"; page: StudioPresetPage } | null>(null);
  const [presetLoading, setPresetLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [presetPickerOpen, setPresetPickerOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [referencePicker, setReferencePicker] = useState<StudioReferenceRole | null>(null);
  const [appearance, setAppearance] = useState<StudioInfluencerOptions | null>(null);
  const [appearanceLoading, setAppearanceLoading] = useState(false);
  const [appearanceQuery, setAppearanceQuery] = useState("");
  const [urlOpen, setUrlOpen] = useState(false);
  const [urlValue, setUrlValue] = useState("");
  const [urlRole, setUrlRole] = useState<StudioReferenceRole>("reference");
  const [catalogRetry, setCatalogRetry] = useState(0);
  const uploadInput = useRef<HTMLInputElement>(null);
  const uploadRole = useRef<StudioReferenceRole>("reference");
  const catalogEpoch = useRef(0);
  const family = model?.family ?? "image";
  const familyModels = models.filter(item => item.family === family);
  const influencer = settings.influencer ?? { tier: "normal" as const };
  const animal = !["normal", "freak", "total"].includes(influencer.tier);
  const catalogKind = family === "video-edit" ? "video-edit" : family === "image" && presetMode ? "marketing" : null;

  useEffect(() => { setPresetPickerOpen(false); setReferencePicker(null); setModelPickerOpen(false); setUrlOpen(false); }, [model?.id, catalogKind]);
  useEffect(() => {
    const epoch = ++catalogEpoch.current;
    let current = true;
    setCatalogError(null);
    setPresetLoading(false); setAppearanceLoading(false);
    if (!providerReady) {
      setPresets(null); setAppearance(null); setPresetPickerOpen(false);
    } else if (catalogKind) {
      setPresets(null); setPresetLoading(true);
      void bridge.dispatch("listPresets", { kind: catalogKind }).then(page => { if (current) setPresets({ kind: catalogKind, page }); }).catch(() => { if (current) setCatalogError("Could not load the Higgsfield preset catalog. Try again before creating with a preset."); }).finally(() => { if (current && epoch === catalogEpoch.current) setPresetLoading(false); });
    } else if (family === "influencer") {
      setAppearanceLoading(true);
      void bridge.dispatch("listInfluencerOptions", undefined).then(value => { if (current) setAppearance(value); }).catch(() => { if (current) setCatalogError("Appearance options are unavailable. You can still describe a character in the brief."); }).finally(() => { if (current) setAppearanceLoading(false); });
    }
    return () => { current = false; catalogEpoch.current++; };
  }, [bridge, family, catalogKind, catalogRetry, providerReady]);

  const loadMorePresets = async () => {
    if (!providerReady || !presets?.page.cursor || presetLoading) return;
    const epoch = catalogEpoch.current;
    setPresetLoading(true); setCatalogError(null);
    try {
      const page = await bridge.dispatch("listPresets", { kind: presets.kind, cursor: presets.page.cursor });
      if (epoch === catalogEpoch.current) setPresets(previous => previous?.kind === presets.kind ? { kind: presets.kind, page: { ...page, items: [...previous.page.items, ...page.items.filter(item => !previous.page.items.some(old => old.id === item.id))] } } : previous);
    } catch { if (epoch === catalogEpoch.current) setCatalogError("Could not load more presets. Your current selection is unchanged."); }
    finally { if (epoch === catalogEpoch.current) setPresetLoading(false); }
  };
  const updateSettings = (patch: Partial<StudioGenerationSettings>) => { if (!disabled) props.onSettings({ ...settings, ...patch }); };
  const updateInfluencer = (patch: Partial<NonNullable<StudioGenerationSettings["influencer"]>>) => updateSettings({ influencer: { ...influencer, ...patch } });
  const selectAppearance = useCallback((selection: Record<string, string[]>) => {
    if (!disabled) props.onSettings({ ...settings, influencer: { ...(settings.influencer ?? { tier: "normal" }), selection } });
  }, [disabled, settings, props.onSettings]);
  const selectTier = (tier: StudioInfluencerTier) => { if (disabled || tier === influencer.tier) return; setAppearanceQuery(""); updateSettings({ influencer: { tier, ...(influencer.seed ? { seed: influencer.seed } : {}), variationIndex: 0, selection: {} } }); };
  const upload = (role: StudioReferenceRole) => {
    if (referenceDisabled || !providerReady) return;
    uploadRole.current = role;
    if (uploadInput.current) { uploadInput.current.accept = role === "sourceVideo" ? "video/mp4" : "image/png,image/jpeg,image/webp"; uploadInput.current.click(); }
  };
  const selectedForRole = (role: StudioReferenceRole): string[] => role === "reference" ? [...references] : role === "startFrame" ? references.slice(0, 1) : role === "endFrame" ? references.slice(1, 2) : settings[roleKey[role]] ? [settings[roleKey[role]]!] : [];
  const selectReference = (role: StudioReferenceRole, id: string) => {
    if (referenceDisabled || !model) return;
    if (role === "reference") props.onReferences(references.includes(id) ? references.filter(value => value !== id) : references.length < model.maxReferences ? [...references, id] : [...references]);
    else if (role === "startFrame") props.onReferences(id ? [id, ...references.slice(1, model.maxReferences)] : []);
    else if (role === "endFrame") { if (references[0]) props.onReferences([references[0], ...(id ? [id] : [])]); }
    else updateSettings({ [roleKey[role]]: id || undefined });
  };
  const roleTile = (role: Exclude<StudioReferenceRole, "reference">, required = false, wide = false) => {
    const id = selectedForRole(role)[0];
    return <ReferenceTile label={ROLE_LABELS[role]} asset={assets.find(asset => asset.id === id)} selected={Boolean(id)} required={required} wide={wide} disabled={referenceDisabled || role === "endFrame" && !references[0]} uploadDisabled={!providerReady} kind={role === "sourceVideo" ? "video" : "image"} onChoose={() => setReferencePicker(role)} onUpload={() => upload(role)} onRemove={() => selectReference(role, "")} />;
  };
  const promptRequired = model?.promptOptional !== true;
  const promptLimit = family === "influencer" ? 4000 : 8000;
  const needs: string[] = [];
  if (!model) needs.push("Choose a model");
  if (promptRequired && !prompt.trim()) needs.push(family === "influencer" ? "Add a character brief" : "Add a prompt");
  if (family === "video-edit" && !settings.sourceVideoAssetId) needs.push("Add a source video");
  if (catalogKind && !settings.presetId) needs.push(family === "video-edit" ? "Choose a visual style" : "Choose a campaign look");
  if (family === "image" && presetMode && !settings.productAssetId) needs.push("Add a product photo");
  if (model?.reference === "required" && !references.length) needs.push(family === "video" ? "Add a start frame" : "Add a reference image");
  const selectedPreset = catalogKind && presets?.kind === catalogKind ? presets.page.items.find(item => item.id === settings.presetId) : null;
  const genericReferences = model && model.reference !== "none" && !(family === "video" && model.reference === "required") && !(family === "image" && presetMode);
  const canSwapFrames = family === "video" && model?.reference === "required" && model.maxReferences >= 2 && references.length === 2 && references.every(id => assets.some(asset => asset.id === id && asset.kind === "image" && studioPublicUrl(asset.url)));
  const hasMediaInputs = model && (model.reference !== "none" || family === "influencer" || family === "video-edit");
  const defaultUrlRole: StudioReferenceRole = family === "video-edit" ? "sourceVideo" : presetMode ? "product" : family === "influencer" ? "identity" : family === "video" && model?.reference === "required" ? "startFrame" : "reference";
  const promptLabel = family === "influencer" ? "Character brief" : family === "video-edit" ? "Additional direction" : "Prompt";
  const videoModes = [{ label: "Text", reference: "none" }, { label: "Image", reference: "required" }].filter(mode => familyModels.some(item => item.reference === mode.reference));
  const appearanceCategories = useMemo(() => appearance?.categories.filter(category => category.tiers.includes(influencer.tier)) ?? [], [appearance, influencer.tier]);
  const appearanceCount = Object.values(influencer.selection ?? {}).reduce((sum, values) => sum + values.length, 0);
  const starters = family === "video" ? [{ label: "Product reveal", prompt: "A cinematic product reveal. Open with a close detail, glide into a three-quarter hero angle, then settle on a clean final composition. Soft directional lighting and controlled camera movement." }, { label: "Lifestyle moment", prompt: "An authentic lifestyle scene with natural light and subtle movement. A confident subject interacts with the product, then turns toward camera. Keep the atmosphere warm and considered." }]
    : family === "influencer" ? [{ label: "Brand ambassador", prompt: "A confident, approachable brand ambassador with a distinctive, natural look. Clean contemporary styling and an expressive, friendly presence." }]
    : family === "video-edit" ? [] : [{ label: "Product campaign", prompt: "A refined campaign photograph for this brand. Preserve the product details in the reference. Soft directional studio light, natural shadows and a clean composition with room for a short headline." }, { label: "Social editorial", prompt: "An original editorial campaign image with one clear focal point, a distinctive composition and generous negative space. Follow the saved brand brief. No added text or logos." }];
  const outputSummary = [settings.resolution?.toUpperCase() ?? model?.resolutions[0]?.toUpperCase(), aspectRatio && aspectRatio.toLowerCase() !== "auto" ? aspectRatio : null, duration ? `${duration}s` : null].filter(Boolean).join(" · ");

  const promptReferences: StudioPromptReference[] = references.flatMap((id, index) => {
    const asset = assets.find(item => item.id === id);
    const frame = family === "video" && model?.reference === "required";
    return asset ? [{ asset, label: frame ? index === 0 ? "Start frame" : "End frame" : `Reference ${index + 1}`, cue: frame ? index === 0 ? "the subject in the start frame" : "the composition in the end frame" : `the subject in reference image ${index + 1}` }] : [];
  });
  for (const [key, label, cue] of [["productAssetId", "Product photo", "the product in the product photo"], ["modelAssetId", "Model reference", "the person in the model reference"], ["identityAssetId", "Identity photo", "the character in the identity photo"], ["sourceVideoAssetId", "Source video", "the motion in the source video"]] as const) {
    const asset = assets.find(item => item.id === settings[key]);
    if (asset) promptReferences.push({ asset, label, cue });
  }

  const promptFirst = family === "image" && !presetMode || family === "video" && model?.reference === "none";
  const promptSection = <section className="cw-studio-control-section cw-studio-prompt-section"><label className="cw-studio-field"><span>{promptLabel}{!promptRequired && <small>Optional</small>}</span><textarea value={prompt} onChange={event => props.onPrompt(event.target.value)} disabled={disabled} rows={family === "influencer" ? 4 : 6} maxLength={promptLimit} placeholder={family === "influencer" ? "Describe their appearance, style and personality…" : family === "video-edit" ? "Add details for this transformation…" : presetMode ? "Describe your campaign, setting and mood…" : family === "video" ? "Describe the scene, action, camera movement and mood…" : "Describe your subject, setting, lighting and composition…"} /></label><div className="cw-studio-prompt-meta"><span>{family === "influencer" ? "Portrait + full-body view" : campaignReady ? "Campaign brief included" : "Build your creative direction"}</span><span aria-label={`${prompt.length} of ${promptLimit} characters`}>{prompt.length.toLocaleString()} / {promptLimit.toLocaleString()}</span></div><div className="cw-studio-prompt-tools"><StudioVisualDirection family={family} prompt={prompt} limit={promptLimit} disabled={disabled} onApply={props.onPrompt} />{model && <StudioPromptEditor key={`${props.workspaceKey ?? "studio"}:${model.id}`} model={model} prompt={prompt} label={promptLabel} duration={duration} limit={promptLimit} disabled={disabled} references={promptReferences} campaignBrief={props.campaignBrief} onApply={props.onPrompt} />}</div>{starters.length > 0 && <details className="cw-studio-prompt-ideas"><summary>Prompt ideas<CursorIcon name="chevron-down" size={11} /></summary><div className="cw-studio-starters">{starters.map(starter => <button type="button" key={starter.label} disabled={disabled} onClick={() => props.onPrompt(starter.prompt)}>{starter.label}<CursorIcon name="arrow-right" size={11} /></button>)}</div></details>}</section>;

  return <section className="cw-studio-creation" aria-label="Higgsfield creative workspace">
    <header className="cw-studio-creator-header"><ThemeTabs className="cw-studio-family-tabs" aria-label="Creation tools" role="group">{FAMILIES.filter(item => models.some(candidate => candidate.family === item.id)).map(item => <ThemeTab role="button" type="button" key={item.id} selected={family === item.id} aria-pressed={family === item.id} disabled={disabled} onClick={() => { if (family === item.id) return; const target = models.find(candidate => candidate.family === item.id && candidate.provider === "higgsfield") ?? models.find(candidate => candidate.family === item.id); if (target) props.onModel(target); }}><CursorIcon name={item.icon} size={14} />{item.label}</ThemeTab>)}</ThemeTabs></header>
    <div className="cw-studio-creator-scroll">
      {model ? <>
        <button type="button" className="cw-studio-model-trigger" aria-label={`Choose generation model, current model ${model.label}`} aria-haspopup="dialog" disabled={disabled} onClick={() => setModelPickerOpen(true)}><span className="cw-studio-model-trigger-icon"><CursorIcon name={family === "influencer" ? "agent" : model.kind === "video" ? "play" : "image"} size={18} /></span><span><small>{model.provider === "higgsfield" ? "Higgsfield" : "MuAPI"}</small><strong>{model.label}</strong></span><CursorIcon name="chevron-down" size={13} /></button>
        {family === "video" && videoModes.length > 1 && <ThemeTabs className="cw-studio-segmented cw-studio-input-modes" aria-label="Video input mode" role="group">{videoModes.map(mode => <ThemeTab role="button" type="button" key={mode.reference} selected={model.reference === mode.reference} aria-pressed={model.reference === mode.reference} disabled={disabled} onClick={() => { if (model.reference === mode.reference) return; const next = familyModels.find(item => item.reference === mode.reference); if (next) props.onModel(next); }}>{mode.label}</ThemeTab>)}</ThemeTabs>}
        {family === "image" && model.supportsPresets && <ThemeTabs className="cw-studio-segmented cw-studio-input-modes" aria-label="Image creation mode" role="group"><ThemeTab role="button" type="button" selected={!presetMode} aria-pressed={!presetMode} disabled={disabled} onClick={() => { if (presetMode) props.onPresetMode(false); }}>Generate</ThemeTab><ThemeTab role="button" type="button" selected={presetMode} aria-pressed={presetMode} disabled={disabled} onClick={() => { if (!presetMode) props.onPresetMode(true); }}>Preset</ThemeTab></ThemeTabs>}
        {promptFirst && promptSection}
        {!providerReady && <div className="cw-studio-setup cw-studio-creator-setup"><CursorIcon name="settings" size={14} /><span>{catalogKind ? "Connect Higgsfield to browse presets." : family === "influencer" ? "Connect Higgsfield to browse appearance options." : "Connect Higgsfield to generate."} You can still edit and save your direction.</span><button type="button" onClick={props.onProvider} disabled={disabled}>Connect Higgsfield</button></div>}
        {family === "influencer" && <section className="cw-studio-control-section"><div className="cw-studio-control-heading"><h3>Character</h3><small>2K · 16:9 sheet</small></div><ThemeTabs className="cw-studio-segmented cw-studio-input-modes" aria-label="Character mode" role="group"><ThemeTab role="button" type="button" selected={!animal} aria-pressed={!animal} disabled={disabled} onClick={() => { if (animal) selectTier("normal"); }}><CursorIcon name="agent" size={13} />Human</ThemeTab><ThemeTab role="button" type="button" selected={animal} aria-pressed={animal} disabled={disabled} onClick={() => { if (!animal) selectTier("cats"); }}><CursorIcon name="image" size={13} />Animal</ThemeTab></ThemeTabs>{animal ? <ThemeTabs className="cw-studio-animal-types" aria-label="Animal type" role="group">{ANIMAL_TIERS.map(tier => <ThemeTab role="button" key={tier.id} type="button" selected={influencer.tier === tier.id} aria-pressed={influencer.tier === tier.id} disabled={disabled} onClick={() => selectTier(tier.id)}>{tier.label}</ThemeTab>)}</ThemeTabs> : <ThemeTabs className="cw-studio-human-types" aria-label="Human appearance style" role="group">{HUMAN_TIERS.map(tier => <ThemeTab role="button" key={tier.id} type="button" selected={influencer.tier === tier.id} aria-pressed={influencer.tier === tier.id} disabled={disabled} onClick={() => selectTier(tier.id)}><strong>{tier.label}</strong><small>{tier.detail}</small></ThemeTab>)}</ThemeTabs>}</section>}
        {hasMediaInputs && <section className="cw-studio-control-section cw-studio-media-inputs"><div className="cw-studio-control-heading"><h3>{family === "influencer" ? "Reference images" : family === "video-edit" ? "Source & references" : "Media inputs"}</h3><button type="button" className="cw-studio-text-button" disabled={referenceDisabled} aria-expanded={urlOpen} onClick={() => { setUrlRole(defaultUrlRole); setUrlOpen(value => !value); }}><CursorIcon name="link-external" size={11} />URL</button></div>
          {!campaignReady && <p className="cw-studio-campaign-reference">Save to a campaign to add references.</p>}
          {family === "influencer" && <div className="cw-studio-role-grid">{roleTile("identity", false, true)}</div>}
          {family === "video-edit" && <div className="cw-studio-role-grid">{roleTile("sourceVideo", true, true)}</div>}
          {family === "image" && presetMode && <div className="cw-studio-role-grid">{roleTile("product", true)}{roleTile("model")}</div>}
          {family === "video" && model.reference === "required" && <><div className="cw-studio-role-grid">{roleTile("startFrame", true, model.maxReferences < 2)}{model.maxReferences > 1 && roleTile("endFrame")}</div>{canSwapFrames && <div className="cw-studio-frame-actions"><button type="button" className="cw-studio-text-button" disabled={referenceDisabled} onClick={() => { if (!referenceDisabled && canSwapFrames) props.onReferences([...references].reverse()); }}><CursorIcon name="refresh" size={11} />Swap</button></div>}<p className="cw-studio-help cw-studio-input-hint">The start frame sets your shot.{model.maxReferences > 1 ? " Add an end frame to guide the finish." : ""}</p></>}
          {genericReferences && <div className="cw-studio-selected-reference-section"><div className="cw-studio-selected-reference-heading"><span>{family === "influencer" ? "Clothing & items" : family === "video-edit" ? "Character references" : "Reference images"}</span><small>{references.length} / {model.maxReferences}</small></div><div className="cw-studio-selected-references">{references.map((id, index) => { const asset = assets.find(item => item.id === id); return <div className="cw-studio-selected-reference" key={id}><button type="button" className="cw-studio-selected-reference-preview" disabled={referenceDisabled} aria-label={`Manage reference ${index + 1}: ${asset?.name ?? "unavailable image"}`} onClick={() => setReferencePicker("reference")}>{asset ? <StudioAssetPreview asset={asset} /> : <CursorIcon name="image" size={19} />}</button><span className="cw-studio-reference-number">{index + 1}</span><button type="button" className="cw-studio-role-remove" disabled={referenceDisabled} aria-label={`Remove reference ${index + 1}`} onClick={() => selectReference("reference", id)}><CursorIcon name="close" size={11} /></button></div>; })}<button type="button" className="cw-studio-add-reference" disabled={referenceDisabled || references.length >= model.maxReferences} onClick={() => setReferencePicker("reference")}><CursorIcon name="plus" size={19} /><span>{references.length ? "Add" : "Add"}</span></button></div><div className="cw-studio-reference-add-actions"><button type="button" className="cw-studio-text-button" disabled={referenceDisabled || !providerReady || references.length >= model.maxReferences} onClick={() => upload("reference")}><CursorIcon name="plus" size={12} />Upload</button>{references.length > 0 && <button type="button" className="cw-studio-text-button" disabled={referenceDisabled} onClick={() => props.onReferences([])}>Clear</button>}</div></div>}
          {urlOpen && <form className="cw-studio-url-import" onSubmit={event => { event.preventDefault(); if (referenceDisabled || !urlValue.trim() || urlRole === "reference" && references.length >= model.maxReferences) return; props.onAddUrl(urlValue, urlRole); setUrlValue(""); setUrlOpen(false); }}><label className="cw-studio-field"><span>Use as</span><SandSelect ariaLabel="Use media as" value={urlRole} disabled={referenceDisabled} onValueChange={value => setUrlRole(value as StudioReferenceRole)} options={[...(genericReferences ? [{ value: "reference", label: "Image reference" }] : []), ...(family === "video" && model.reference === "required" ? [{ value: "startFrame", label: "Start frame" }, ...(model.maxReferences > 1 ? [{ value: "endFrame", label: "End frame", disabled: !references[0] }] : [])] : []), ...(family === "influencer" ? [{ value: "identity", label: "Identity photo" }] : []), ...(family === "image" && presetMode ? [{ value: "product", label: "Product photo" }, { value: "model", label: "Model reference" }] : []), ...(family === "video-edit" ? [{ value: "sourceVideo", label: "Source video" }] : [])]} /></label><div className="cw-studio-url-form"><input type="url" required aria-label="Public media HTTPS URL" placeholder="https://…" value={urlValue} onChange={event => setUrlValue(event.target.value)} disabled={referenceDisabled} /><button type="submit" className="cw-data-button" disabled={referenceDisabled || !urlValue.trim() || urlRole === "reference" && references.length >= model.maxReferences}>Add</button></div></form>}
          <details className="cw-studio-input-guidance"><summary>Supported files & reference tips<CursorIcon name="chevron-down" size={11} /></summary><p>JPEG, PNG or WebP, up to 10 MB. Uploads are sent to Higgsfield for generation.{family === "influencer" ? " Identity guides likeness; item images guide clothing and accessories." : ""}{family === "video-edit" ? " Source video: MP4, at least 4 seconds, up to 200 MB. The first 30 seconds are used; source framing and audio are preserved." : ""}{presetMode ? " Preset enhancement adds 10% to the equivalent direct request." : ""}</p></details>
        </section>}
        {catalogKind && <section className="cw-studio-control-section"><div className="cw-studio-control-heading"><h3>{family === "video-edit" ? "Visual style" : "Campaign look"}</h3><small>Required</small></div><button type="button" className="cw-studio-look-summary" aria-label={`${settings.presetId ? "Change" : "Choose"} ${family === "video-edit" ? "visual style" : "campaign look"}`} aria-haspopup="dialog" disabled={disabled || !providerReady} onClick={() => setPresetPickerOpen(true)}><span><StudioPresetThumbnail preset={selectedPreset} /></span><span><strong>{selectedPreset?.name ?? (settings.presetId ? "Preset selected" : "Choose")}</strong><small>{!providerReady ? "Connect Higgsfield to browse" : settings.presetId ? "Change" : presetLoading ? "Loading catalog…" : "Browse"}</small></span><CursorIcon name="chevron-right" size={15} /></button></section>}
        {providerReady && catalogError && !presetPickerOpen && <div className="cw-studio-setup"><span>{catalogError}</span><button type="button" disabled={disabled || presetLoading || appearanceLoading} onClick={() => setCatalogRetry(value => value + 1)}>Retry</button></div>}
        {!promptFirst && promptSection}
        {family === "influencer" && <section className="cw-studio-appearance-panel"><div className="cw-studio-control-heading"><h3>Appearance</h3><small>{appearanceCount ? `${appearanceCount} traits selected` : "Make it your own"}</small></div><div>{appearanceLoading ? <p className="cw-studio-help" role="status">Loading appearance options…</p> : appearanceCategories.length > 0 ? <><label className="cw-studio-search"><CursorIcon name="search" size={13} /><input type="search" aria-label="Find appearance options" placeholder="Find a feature or style…" value={appearanceQuery} onChange={event => setAppearanceQuery(event.target.value)} /></label>{appearanceCount > 0 && <button type="button" className="cw-studio-text-button cw-studio-appearance-clear" disabled={disabled} onClick={() => updateInfluencer({ selection: {} })}>Reset</button>}<StudioAppearanceCatalog categories={appearanceCategories} tier={influencer.tier} selection={influencer.selection} query={appearanceQuery} disabled={disabled} onSelection={selectAppearance} /></> : <p className="cw-studio-help">Describe the appearance you want in the character brief.</p>}</div></section>}
        <section className="cw-studio-control-section cw-studio-output-settings"><div className="cw-studio-control-heading"><h3>Output settings</h3>{outputSummary && <small>{outputSummary}</small>}</div><div className="cw-studio-fields-row">{model.resolutions.length > 0 && <label className="cw-studio-field"><span>Resolution</span>{model.resolutions.length === 1 ? <div className="cw-studio-fixed-setting">{model.resolutions[0]!.toUpperCase()}</div> : <SandSelect ariaLabel="Resolution" value={settings.resolution ?? model.resolutions[0]} disabled={disabled} onValueChange={resolution => updateSettings({ resolution })} options={model.resolutions.map(value => ({ value, label: value.toUpperCase() }))} />}</label>}{model.aspectRatios.length > 0 && <label className="cw-studio-field"><span>Aspect ratio</span>{model.aspectRatios.length === 1 ? <div className="cw-studio-fixed-setting">{model.aspectRatios[0]}</div> : <SandSelect ariaLabel="Aspect ratio" value={aspectRatio || model.aspectRatios[0]} disabled={disabled} onValueChange={props.onAspectRatio} options={model.aspectRatios.map(value => ({ value, label: value.toLowerCase() === "auto" ? "Auto" : value }))} />}</label>}{model.durations.length > 0 && <label className="cw-studio-field"><span>Duration</span><SandSelect ariaLabel="Duration" value={duration ?? Math.min(...model.durations)} disabled={disabled} onValueChange={props.onDuration} options={[...model.durations].sort((a, b) => a - b).map(value => ({ value, label: `${value} sec` }))} /></label>}</div>{!model.aspectRatios.length && <p className="cw-studio-help cw-studio-input-hint">{model.reference === "required" || family === "video-edit" ? "Framing follows your source media." : "This model sets the output framing."}</p>}{model.supportsSound && <label className="cw-studio-audio-toggle"><span><CursorIcon name="mic" size={14} /><strong>Generate audio</strong></span><input type="checkbox" checked={settings.sound !== false} disabled={disabled} onChange={event => updateSettings({ sound: event.target.checked })} /></label>}</section>
        {family === "influencer" && <details className="cw-studio-advanced cw-studio-character-advanced"><summary>Seed & variations<CursorIcon name="chevron-down" size={12} /></summary><div><div className="cw-studio-fields-row"><label className="cw-studio-field"><span>Selection seed</span><input type="number" min={1} max={1000000} step={1} value={influencer.seed ?? ""} disabled={disabled} placeholder="Random" onChange={event => updateInfluencer({ seed: event.target.value ? Number(event.target.value) : undefined })} /></label>{animal && <label className="cw-studio-field"><span>Variation</span><input type="number" min={0} max={2147483647} step={1} value={influencer.variationIndex ?? 0} disabled={disabled} onChange={event => updateInfluencer({ variationIndex: Number(event.target.value) })} /></label>}</div>{animal && <label className="cw-studio-field"><span>Body color · optional</span><input type="text" value={influencer.bodyColor ?? ""} disabled={disabled} maxLength={7} placeholder="#D9A066" pattern="#[0-9a-fA-F]{6}" onChange={event => updateInfluencer({ bodyColor: event.target.value || undefined })} /></label>}<p className="cw-studio-help">A fixed seed and animal variation preserve the character selection, not identical pixels.</p></div></details>}
      </> : <p className="cw-studio-help">No generation models are available from the desktop service.</p>}
    </div>
    <footer className="cw-studio-create-footer"><div className="cw-studio-generation-readiness" role="status"><CursorIcon name={props.uncertain || !providerReady || needs.length ? "info" : "check"} size={13} /><span>{props.uncertain ? "Check your last submission before making changes." : !campaignReady ? "Save this creation to a campaign." : !providerReady ? "Connect Higgsfield to start creating." : needs.length ? needs.join(" · ") : "Ready to generate"}</span></div><button type="button" className="cw-data-button cw-data-button--primary cw-studio-generate" disabled={props.disabled || !model || (!campaignReady ? disabled || !props.onCampaign : !props.uncertain && (!providerReady || needs.length > 0))} onClick={campaignReady ? props.onGenerate : props.onCampaign}><CursorIcon name={props.uncertain ? "refresh" : "skills"} size={15} />{props.submitting ? "Submitting…" : props.uncertain ? "Check" : !campaignReady ? "Save" : family === "video-edit" ? "Restyle" : family === "influencer" ? "Create" : "Generate"}</button><p className="cw-studio-help">{campaignReady ? "Uses your Higgsfield API balance" : "Your prompt and settings will be kept"}</p></footer>
    {modelPickerOpen && <StudioModelPicker models={familyModels} selectedId={model?.id} disabled={disabled} onSelect={next => { if (!disabled && next.id !== model?.id) props.onModel(next); }} onClose={() => setModelPickerOpen(false)} />}
    {referencePicker && model && <StudioReferencePicker title={referencePicker === "reference" ? family === "influencer" ? "Choose clothing & items" : "Choose reference images" : `Choose ${ROLE_LABELS[referencePicker].toLowerCase()}`} assets={assets} kind={referencePicker === "sourceVideo" ? "video" : "image"} selectedIds={selectedForRole(referencePicker)} max={referencePicker === "reference" ? model.maxReferences : 1} multiple={referencePicker === "reference"} disabled={referenceDisabled} uploadDisabled={!providerReady || referencePicker === "reference" && references.length >= model.maxReferences} onSelect={id => selectReference(referencePicker, id)} onReorder={referencePicker === "reference" ? ids => { if (!referenceDisabled) props.onReferences(ids); } : undefined} onUpload={() => upload(referencePicker)} onClose={() => setReferencePicker(null)} />}
    {providerReady && presetPickerOpen && catalogKind && <StudioPresetPicker kind={catalogKind} page={presets?.kind === catalogKind ? presets.page : null} selectedId={settings.presetId} loading={presetLoading} error={catalogError} disabled={disabled} onSelect={presetId => updateSettings({ presetId })} onLoadMore={() => void loadMorePresets()} onRetry={() => { if (presets?.kind === catalogKind && presets.page.items.length && presets.page.cursor) void loadMorePresets(); else setCatalogRetry(value => value + 1); }} onClose={() => setPresetPickerOpen(false)} />}
    <input hidden ref={uploadInput} type="file" onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file && !referenceDisabled && providerReady) props.onUpload(file, uploadRole.current); }} />
  </section>;
}
