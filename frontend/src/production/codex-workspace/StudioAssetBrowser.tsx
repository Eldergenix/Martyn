import { useEffect, useId, useMemo, useState, type CSSProperties } from "react";
import type { StudioAsset, StudioJob, StudioModel } from "../../../../source/shared/content-studio";
import { ThemeTab, ThemeTabs } from "../../recovered/ui/theme-tabs";
import { SandSelect } from "../../recovered/ui/sand-floating-primitives";
import { CursorIcon } from "./CursorIcon";
import { StudioAssetPreview } from "./StudioMedia";
import { StudioPickerDialog } from "./StudioReferencePicker";
import "./studio-asset-browser.css";

export interface StudioAssetBrowserProps {
  accountKey: string;
  projectId: string;
  assets: readonly StudioAsset[];
  jobs: readonly StudioJob[];
  models: readonly StudioModel[];
  disabled: boolean;
  mutationsLocked: boolean;
  onPreview(asset: StudioAsset): void;
  onPost(asset: StudioAsset): void;
  onEdit(asset: StudioAsset, family: "image" | "video" | "video-edit"): void;
  onCreate(): void;
  onCheckJob(job: StudioJob): void;
  onReuseJob(job: StudioJob): void;
}

type MediaFilter = "all" | "image" | "video" | "audio" | "reference";
const FILTERS: { value: MediaFilter; label: string }[] = [
  { value: "all", label: "All" }, { value: "image", label: "Images" },
  { value: "video", label: "Videos" }, { value: "reference", label: "References" },
];
const JOB_LABELS: Record<StudioJob["status"], string> = {
  submitting: "Submitting", queued: "Queued", processing: "Creating", completed: "Ready", failed: "Failed", outcome_unknown: "Needs attention",
};
const dateLabel = (value: number) => new Date(value).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const isActive = (job: StudioJob) => job.status === "submitting" || job.status === "queued" || job.status === "processing";
const isSettled = (job: StudioJob) => job.status === "completed" || job.status === "failed";
const typeLabel = (asset: StudioAsset) => !asset.jobId ? "Reference" : asset.kind === "video" ? "Video" : asset.kind === "audio" ? "Audio" : "Image";

function readFavorites(key: string): { ids: string[]; error: string | null } {
  if (typeof window === "undefined") return { ids: [], error: null };
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return { ids: [], error: null };
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value) || !value.every(id => typeof id === "string")) throw new Error("Invalid favorites");
    return { ids: [...new Set(value)], error: null };
  } catch {
    return { ids: [], error: "Favorites could not be loaded on this device. You can still browse and compare your media." };
  }
}

function GenerationActivity({ jobs, models, disabled, mutationsLocked, onCheckJob, onReuseJob }: Pick<StudioAssetBrowserProps, "jobs" | "models" | "disabled" | "mutationsLocked" | "onCheckJob" | "onReuseJob">) {
  const [showAll, setShowAll] = useState(false);
  const pending = jobs.filter(isActive).length;
  const attention = jobs.filter(job => job.status === "outcome_unknown" || job.status === "failed").length;
  const ordered = [...jobs].sort((a, b) => b.createdAt - a.createdAt);
  if (!jobs.length) return null;
  return <details className="cw-studio-asset-activity" open={pending > 0 || attention > 0 || undefined}>
    <summary><CursorIcon name="clock" size={14} /><span>Generation activity</span><small>{jobs.length} requests{pending ? ` · ${pending} creating` : ""}{attention ? ` · ${attention} need attention` : ""}</small><CursorIcon name="chevron-down" size={12} /></summary>
    <div className="cw-studio-asset-activity-list">{(showAll ? ordered : ordered.slice(0, 8)).map(job => <div className="cw-studio-asset-activity-row" key={job.id}>
      <span className="cw-studio-asset-status" data-status={job.status}>{JOB_LABELS[job.status]}</span>
      <div><strong>{models.find(model => model.id === job.modelId)?.label ?? job.modelId}</strong><p>{job.prompt || "Character or preset generation"}</p><small>{dateLabel(job.createdAt)}{job.duration ? ` · ${job.duration}s` : ""}{job.aspectRatio ? ` · ${job.aspectRatio}` : ""}</small>{job.error && <p className="cw-studio-asset-activity-error">{job.error}</p>}{job.status === "outcome_unknown" && <p className="cw-studio-asset-activity-error">Check this request before creating again. Its outcome is not confirmed.</p>}</div>
      <button type="button" className="cw-data-button" disabled={disabled || isSettled(job) && mutationsLocked} onClick={() => isSettled(job) ? onReuseJob(job) : onCheckJob(job)}><CursorIcon name={isSettled(job) ? "edit" : "refresh"} size={12} />{isSettled(job) ? "Reuse" : "Check"}</button>
    </div>)}</div>
    {jobs.length > 8 && <button type="button" className="cw-studio-text-button cw-studio-asset-activity-more" onClick={() => setShowAll(!showAll)}>{showAll ? "Recent" : "All"}</button>}
  </details>;
}

export function StudioAssetBrowser(props: StudioAssetBrowserProps) {
  return <StudioAssetBrowserContent key={JSON.stringify([props.accountKey, props.projectId])} {...props} />;
}

function StudioAssetBrowserContent({ accountKey, projectId, assets: allAssets, jobs: allJobs, models, disabled: busy, mutationsLocked, onPreview, onPost, onEdit, onCreate, onCheckJob, onReuseJob }: StudioAssetBrowserProps) {
  const disabled = busy || mutationsLocked;
  const storageKey = `praxa:studio:asset-favorites:v1:${encodeURIComponent(accountKey)}:${encodeURIComponent(projectId)}`;
  const [favorites, setFavorites] = useState(() => readFavorites(storageKey));
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<MediaFilter>("all");
  const [modelId, setModelId] = useState("all");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [sort, setSort] = useState<"newest" | "oldest">("newest");
  const [layout, setLayout] = useState<"grid" | "masonry">("grid");
  const [density, setDensity] = useState(1);
  const [compareMode, setCompareMode] = useState(false);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [comparing, setComparing] = useState(false);
  const [selectionNotice, setSelectionNotice] = useState("");
  const densityId = useId();
  const assets = useMemo(() => allAssets.filter(asset => asset.projectId === projectId), [allAssets, projectId]);
  const jobs = useMemo(() => allJobs.filter(job => job.projectId === projectId), [allJobs, projectId]);
  const jobById = useMemo(() => new Map(jobs.map(job => [job.id, job])), [jobs]);
  const modelById = useMemo(() => new Map(models.map(model => [model.id, model])), [models]);
  const availableModelIds = [...new Set(assets.flatMap(asset => {
    const job = asset.jobId ? jobById.get(asset.jobId) : undefined;
    return job ? [job.modelId] : [];
  }))];
  const search = query.trim().toLocaleLowerCase();
  const favoriteIds = new Set(favorites.ids);
  const selected = compareIds.flatMap(id => {
    const asset = assets.find(item => item.id === id && item.kind === "image");
    return asset ? [asset] : [];
  });
  const visible = assets.filter(asset => {
    const job = asset.jobId ? jobById.get(asset.jobId) : undefined;
    return (filter === "all" || (filter === "reference" ? !asset.jobId : asset.kind === filter)) &&
      (modelId === "all" || job?.modelId === modelId) && (!favoritesOnly || favoriteIds.has(asset.id)) &&
      (!search || [asset.name, job?.prompt, job && modelById.get(job.modelId)?.label, job?.modelId].filter(Boolean).join(" ").toLocaleLowerCase().includes(search));
  }).sort((a, b) => sort === "newest" ? b.createdAt - a.createdAt : a.createdAt - b.createdAt);
  const imageCount = assets.filter(asset => asset.kind === "image").length;
  const favoriteCount = assets.filter(asset => favoriteIds.has(asset.id)).length;
  const pendingCount = jobs.filter(isActive).length;
  const hasFilters = Boolean(search || filter !== "all" || modelId !== "all" || favoritesOnly);

  useEffect(() => { if (comparing && selected.length !== 2) setComparing(false); }, [comparing, selected.length]);
  useEffect(() => {
    if (!compareMode || comparing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      event.preventDefault(); setCompareMode(false); setCompareIds([]); setSelectionNotice("");
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [compareMode, comparing]);

  const resetFilters = () => { setQuery(""); setFilter("all"); setModelId("all"); setFavoritesOnly(false); };
  const toggleFavorite = (id: string) => {
    const ids = favorites.ids.includes(id) ? favorites.ids.filter(value => value !== id) : [...favorites.ids, id];
    let error: string | null = null;
    try { window.localStorage.setItem(storageKey, JSON.stringify(ids)); }
    catch { error = "Your favorites are available for this visit. This device could not save them."; }
    setFavorites({ ids, error });
  };
  const toggleCompare = (asset: StudioAsset) => {
    if (asset.kind !== "image") return;
    const current = selected.map(item => item.id);
    if (current.includes(asset.id)) { setCompareIds(current.filter(id => id !== asset.id)); setSelectionNotice(""); }
    else if (current.length < 2) { setCompareIds([...current, asset.id]); setSelectionNotice(""); }
    else setSelectionNotice("Two images are selected. Remove one to compare a different image.");
  };
  const clearCompare = () => { setCompareIds([]); setCompareMode(false); setComparing(false); setSelectionNotice(""); };
  const editCompared = (asset: StudioAsset, family: "image" | "video") => { setComparing(false); onEdit(asset, family); };

  return <section className="cw-studio-asset-browser" aria-label="Campaign media library">
    <header className="cw-studio-asset-browser-heading"><div><h2>Media library</h2><p>{assets.length} {assets.length === 1 ? "asset" : "assets"}{pendingCount ? ` · ${pendingCount} creating` : ""}<span>Every result and reference, in one place.</span></p></div><button type="button" className="cw-data-button" disabled={disabled} onClick={onCreate}><CursorIcon name="plus" size={13} />Create</button></header>
    <div className="cw-studio-asset-browser-toolbar">
      <ThemeTabs className="cw-studio-asset-browser-filters" aria-label="Media types" role="group">{[...FILTERS, ...(assets.some(asset => asset.kind === "audio") ? [{ value: "audio" as const, label: "Audio" }] : [])].map(item => <ThemeTab role="button" key={item.value} type="button" selected={filter === item.value} aria-pressed={filter === item.value} onClick={() => setFilter(item.value)}>{item.label}</ThemeTab>)}<span className="cw-studio-asset-filter-divider" /><button type="button" aria-pressed={favoritesOnly} onClick={() => setFavoritesOnly(!favoritesOnly)}><CursorIcon name="check" size={12} />Favorites{favoriteCount > 0 && <small>{favoriteCount}</small>}</button></ThemeTabs>
      <label className="cw-studio-asset-browser-search"><CursorIcon name="search" size={14} /><input type="search" aria-label="Search media names, prompts, and models" placeholder="Search names, prompts, or models…" value={query} onChange={event => setQuery(event.target.value)} /></label>
    </div>
    <div className="cw-studio-asset-browser-controls">
      <label className="cw-studio-asset-select"><CursorIcon name="filter" size={12} /><SandSelect ariaLabel="Filter media by model" value={modelId} onValueChange={setModelId} options={[{ value: "all", label: "All models" }, ...availableModelIds.map(id => ({ value: id, label: modelById.get(id)?.label ?? id }))]} /></label>
      <label className="cw-studio-asset-select"><SandSelect ariaLabel="Sort media by date" value={sort} onValueChange={setSort} options={[{ value: "newest", label: "Newest first" }, { value: "oldest", label: "Oldest first" }]} /></label>
      {hasFilters && <button type="button" className="cw-studio-asset-clear-filters" onClick={resetFilters}>Clear<CursorIcon name="close" size={11} /></button>}
      <div className="cw-studio-asset-view-controls"><label className="cw-studio-asset-density" htmlFor={densityId}><CursorIcon name="image" size={12} /><span>Size</span><input id={densityId} aria-label="Media thumbnail size" type="range" min={0} max={2} step={1} value={density} aria-valuetext={["Small", "Medium", "Large"][density]} onChange={event => setDensity(Number(event.target.value))} /></label><ThemeTabs className="cw-studio-asset-layout" aria-label="Media layout" role="group" density="compact"><ThemeTab role="button" type="button" selected={layout === "grid"} aria-pressed={layout === "grid"} onClick={() => setLayout("grid")} title="Square grid"><CursorIcon name="grid" size={13} /><span>Grid</span></ThemeTab><ThemeTab role="button" type="button" selected={layout === "masonry"} aria-pressed={layout === "masonry"} onClick={() => setLayout("masonry")} title="Natural image proportions"><CursorIcon name="layout-sidebar-right" size={13} /><span>Masonry</span></ThemeTab></ThemeTabs></div>
    </div>
    <div className="cw-studio-asset-browser-count"><span aria-live="polite">{hasFilters ? `${visible.length} of ${assets.length} assets` : `${assets.length} ${assets.length === 1 ? "asset" : "assets"}`}{favoritesOnly && " · Favorites on this device"}</span><button type="button" aria-pressed={compareMode} disabled={!compareMode && imageCount < 2} title={imageCount < 2 ? "Add at least two campaign images to compare" : "Compare two campaign images"} onClick={() => { if (compareMode) clearCompare(); else { setCompareMode(true); setFilter("image"); setSelectionNotice(""); } }}><CursorIcon name="copy" size={12} />{compareMode ? "Cancel" : "Compare"}</button></div>
    {favorites.error && <p className="cw-studio-asset-storage-note" role="status">{favorites.error}</p>}
    {compareMode && <div className="cw-studio-asset-compare-hint" role="status"><CursorIcon name="copy" size={13} /><span>{selectionNotice || `Choose two campaign images to compare. ${selected.length} of 2 selected.`}</span><kbd>Esc</kbd></div>}
    {visible.length ? <div className={`cw-studio-asset-browser-grid cw-studio-asset-browser-grid--${layout}`} style={{ "--studio-asset-width": `${[150, 205, 275][density]}px` } as CSSProperties}>{visible.map(asset => {
      const job = asset.jobId ? jobById.get(asset.jobId) : undefined;
      const selectedIndex = selected.findIndex(item => item.id === asset.id);
      const favorite = favoriteIds.has(asset.id);
      return <article key={asset.id} className="cw-studio-asset-browser-card" data-selected={selectedIndex >= 0}>
        <div className="cw-studio-asset-browser-visual"><button type="button" className="cw-studio-asset-browser-preview" disabled={compareMode && asset.kind !== "image"} aria-label={compareMode ? `${selectedIndex >= 0 ? "Remove" : "Select"} ${asset.name} ${selectedIndex >= 0 ? "from" : "for"} comparison` : `Preview ${asset.name}`} aria-pressed={compareMode && asset.kind === "image" ? selectedIndex >= 0 : undefined} onClick={() => compareMode ? toggleCompare(asset) : onPreview(asset)}><StudioAssetPreview asset={asset} /><span className="cw-studio-asset-browser-type"><CursorIcon name={asset.kind === "video" ? "play" : asset.kind === "audio" ? "mic" : "image"} size={10} />{typeLabel(asset)}</span></button><button type="button" className="cw-studio-asset-favorite" aria-pressed={favorite} aria-label={`${favorite ? "Remove" : "Add"} ${asset.name} ${favorite ? "from" : "to"} favorites`} title={favorite ? "Remove from favorites" : "Add to favorites"} onClick={() => toggleFavorite(asset.id)}><CursorIcon name={favorite ? "check" : "plus"} size={13} /></button>{compareMode && asset.kind === "image" && <span className="cw-studio-asset-comparison-check" data-selected={selectedIndex >= 0} aria-hidden="true">{selectedIndex >= 0 ? selectedIndex + 1 : ""}</span>}</div>
        <div className="cw-studio-asset-browser-caption"><strong title={asset.name}>{asset.name}</strong><small>{job ? modelById.get(job.modelId)?.label ?? job.modelId : "Imported reference"}</small><time dateTime={new Date(asset.createdAt).toISOString()}>{dateLabel(asset.createdAt)}</time></div>
        <div className="cw-studio-asset-browser-actions">{asset.kind !== "audio" && <><button type="button" disabled={disabled} onClick={() => onEdit(asset, asset.kind === "video" ? "video-edit" : "image")}><CursorIcon name="edit" size={11} />{asset.kind === "video" ? "Restyle" : "Edit"}</button>{asset.kind === "image" && <button type="button" disabled={disabled} onClick={() => onEdit(asset, "video")}><CursorIcon name="play" size={10} />Animate</button>}<button type="button" disabled={disabled} onClick={() => onPost(asset)} title={`Create a post with ${asset.name}`}><CursorIcon name="calendar" size={11} />Post</button></>}{asset.kind === "audio" && <button type="button" onClick={() => onPreview(asset)}>Inspect<CursorIcon name="arrow-right" size={11} /></button>}</div>
      </article>;
    })}</div> : <div className="cw-studio-asset-browser-empty"><CursorIcon name={favoritesOnly ? "check" : hasFilters ? "search" : "image"} size={28} /><h3>{favoritesOnly && !favoriteCount ? "Keep your strongest takes close" : assets.length ? "No media matches these filters" : pendingCount ? "Your first results are on their way" : "A home for every campaign asset"}</h3><p>{favoritesOnly && !favoriteCount ? "Use the plus on an asset to save a favorite on this device, then come back to find it quickly." : assets.length ? "Search by a name or prompt, choose another model, or clear your filters." : pendingCount ? "Completed media will appear here. You can check its progress in Generation activity." : "Your generated images, videos, character sheets, and uploaded references will live here."}</p>{hasFilters ? <button type="button" className="cw-data-button" onClick={resetFilters}>All</button> : !pendingCount && <button type="button" className="cw-data-button" disabled={disabled} onClick={onCreate}>Create<CursorIcon name="arrow-right" size={13} /></button>}</div>}
    {compareMode && <div className="cw-studio-asset-compare-tray" aria-label="Selected images for comparison"><div className="cw-studio-asset-compare-slots">{[0, 1].map(index => { const asset = selected[index]; return asset ? <button type="button" key={index} title={`Remove ${asset.name} from comparison`} aria-label={`Remove ${asset.name} from comparison`} onClick={() => toggleCompare(asset)}><StudioAssetPreview asset={asset} /><span>{index + 1}</span><CursorIcon name="close" size={11} /></button> : <span className="cw-studio-asset-compare-slot" key={index}><CursorIcon name="image" size={15} /></span>; })}<span>{selected.length === 2 ? "Ready to compare" : "Select two images"}</span></div><button type="button" className="cw-studio-asset-compare-clear" disabled={!selected.length} onClick={() => { setCompareIds([]); setSelectionNotice(""); }}>Clear</button><button type="button" className="cw-data-button" disabled={selected.length !== 2} onClick={() => setComparing(true)}>Compare<CursorIcon name="arrow-right" size={13} /></button></div>}
    <GenerationActivity jobs={jobs} models={models} disabled={busy} mutationsLocked={mutationsLocked} onCheckJob={onCheckJob} onReuseJob={onReuseJob} />
    {comparing && selected.length === 2 && <StudioPickerDialog title="Compare images" description="Review both takes at their original proportions. Editing or animating opens a new creation for you to review." className="cw-studio-asset-compare" onClose={() => setComparing(false)}><div className="cw-studio-asset-compare-body">{selected.map((asset, index) => {
      const job = asset.jobId ? jobById.get(asset.jobId) : undefined;
      return <article className="cw-studio-asset-compare-panel" key={asset.id}><div className="cw-studio-asset-compare-stage"><StudioAssetPreview asset={asset} /><span>{index + 1}</span></div><div className="cw-studio-asset-compare-meta"><h3>{asset.name}</h3><small>{job ? modelById.get(job.modelId)?.label ?? job.modelId : "Imported reference"} · {dateLabel(asset.createdAt)}</small>{job && <div className="cw-studio-asset-compare-tags">{job.aspectRatio && <span>{job.aspectRatio}</span>}{job.settings?.resolution && <span>{job.settings.resolution}</span>}{job.settings?.presetId && <span>Preset</span>}{job.settings?.influencer && <span>{job.settings.influencer.tier} character</span>}</div>}<p>{job?.prompt || (job ? "Character or preset generation" : "This reference has no generation prompt.")}</p><div className="cw-studio-asset-compare-actions"><button type="button" className="cw-data-button" disabled={disabled} onClick={() => editCompared(asset, "image")}><CursorIcon name="edit" size={12} />Edit</button><button type="button" className="cw-data-button" disabled={disabled} onClick={() => editCompared(asset, "video")}><CursorIcon name="play" size={12} />Animate</button><button type="button" className="cw-data-button" disabled={disabled} onClick={() => { setComparing(false); onPost(asset); }}><CursorIcon name="calendar" size={12} />Post</button></div></div></article>;
    })}</div><footer><button type="button" className="cw-studio-text-button" onClick={clearCompare}>Clear</button><button type="button" className="cw-data-button" onClick={() => setComparing(false)}>Back</button></footer></StudioPickerDialog>}
  </section>;
}
