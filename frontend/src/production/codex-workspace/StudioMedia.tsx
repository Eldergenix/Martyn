import { memo, useEffect, useRef, useState } from "react";
import type { StudioAsset, StudioJob, StudioModel } from "../../../../source/shared/content-studio";
import { ThemeTab, ThemeTabs } from "../../recovered/ui/theme-tabs";
import { CursorIcon } from "./CursorIcon";

export function studioPublicUrl(value: string): string | undefined {
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined; } catch { return undefined; }
}

const pendingThumbnails = new Map<HTMLVideoElement, () => void>();
let thumbnailObserver: IntersectionObserver | null = null;

function observeThumbnail(video: HTMLVideoElement, onVisible: () => void) {
  if (typeof IntersectionObserver === "undefined") {
    onVisible();
    return () => {};
  }
  thumbnailObserver ??= new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const target = entry.target as HTMLVideoElement;
      const notify = pendingThumbnails.get(target);
      pendingThumbnails.delete(target);
      thumbnailObserver?.unobserve(target);
      notify?.();
    }
    if (!pendingThumbnails.size) {
      thumbnailObserver?.disconnect();
      thumbnailObserver = null;
    }
  }, { rootMargin: "200px" });
  pendingThumbnails.set(video, onVisible);
  thumbnailObserver.observe(video);
  return () => {
    pendingThumbnails.delete(video);
    thumbnailObserver?.unobserve(video);
    if (!pendingThumbnails.size) {
      thumbnailObserver?.disconnect();
      thumbnailObserver = null;
    }
  };
}

function StudioVideoThumbnail({ url, name, onError }: { url: string; name: string; onError(): void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (visible || !video.current) return;
    return observeThumbnail(video.current, () => setVisible(true));
  }, [visible]);
  // Keep a loaded first frame when scrolling back, without fetching every offscreen clip.
  return <video ref={video} src={visible ? url : undefined} preload="metadata" muted playsInline aria-label={name} onError={onError} />;
}

export const StudioAssetPreview = memo(function StudioAssetPreview({ asset, controls = false }: { asset: StudioAsset; controls?: boolean }) {
  const url = studioPublicUrl(asset.url);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (!url || failedUrl === url) return <span className="cw-studio-media-fallback"><CursorIcon name="file" size={24} />Preview unavailable</span>;
  if (asset.kind === "video") return controls
    ? <video src={url} controls preload="metadata" playsInline aria-label={asset.name} onError={() => setFailedUrl(url)} />
    : <StudioVideoThumbnail key={url} url={url} name={asset.name} onError={() => setFailedUrl(url)} />;
  if (asset.kind === "audio") return controls ? <audio src={url} controls preload="metadata" aria-label={asset.name} onError={() => setFailedUrl(url)} /> : <span className="cw-studio-media-fallback"><CursorIcon name="mic" size={24} />Audio</span>;
  return <img src={url} alt={asset.name} loading={controls ? "eager" : "lazy"} decoding="async" referrerPolicy="no-referrer" onError={() => setFailedUrl(url)} />;
}, (previous, next) => previous.asset.url === next.asset.url && previous.asset.kind === next.asset.kind && previous.asset.name === next.asset.name && previous.controls === next.controls);

const JOB_LABELS: Record<StudioJob["status"], string> = { submitting: "Submitting", queued: "Queued", processing: "Creating", completed: "Ready", failed: "Failed", outcome_unknown: "Needs attention" };
const dateLabel = (value: number) => new Date(value).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

interface StudioMediaProps {
  assets: readonly StudioAsset[];
  jobs: readonly StudioJob[];
  models: readonly StudioModel[];
  disabled: boolean;
  compact?: boolean;
  onPreview(asset: StudioAsset): void;
  onPost(asset: StudioAsset): void;
  onCreate(): void;
  onCheckJob(job: StudioJob): void;
  onReuseJob(job: StudioJob): void;
}

export function StudioMediaLibrary({ assets, jobs, models, disabled, compact = false, onPreview, onPost, onCreate, onCheckJob, onReuseJob }: StudioMediaProps) {
  const [filter, setFilter] = useState<"all" | "image" | "video" | "reference">("all");
  const [query, setQuery] = useState("");
  const visible = assets.filter(asset => (filter === "all" || (filter === "reference" ? !asset.jobId : asset.kind === filter)) && asset.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const pending = jobs.filter(job => ["submitting", "queued", "processing"].includes(job.status));

  return <section className={`cw-studio-library${compact ? " cw-studio-library--compact" : ""}`} aria-label="Campaign media library">
    <div className="cw-studio-section-heading"><div><h2>{compact ? "Your creative workspace" : "Campaign library"}</h2><p className="cw-studio-help">{assets.length} {assets.length === 1 ? "asset" : "assets"}{pending.length ? ` · ${pending.length} creating` : ""}</p></div>{!compact && <button className="cw-data-button" type="button" disabled={disabled} onClick={onCreate}><CursorIcon name="plus" size={14} />Create</button>}</div>
    {assets.length > 0 && <div className="cw-studio-library-toolbar"><ThemeTabs className="cw-studio-segmented" aria-label="Filter media" role="group" density="compact">{(["all", "image", "video", "reference"] as const).map(value => <ThemeTab role="button" type="button" key={value} selected={filter === value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{value === "all" ? "All" : value === "image" ? "Images" : value === "video" ? "Videos" : "References"}</ThemeTab>)}</ThemeTabs>{!compact && <label className="cw-studio-search"><CursorIcon name="search" size={14} /><input aria-label="Search campaign media" value={query} onChange={event => setQuery(event.target.value)} placeholder="Find an asset…" type="search" /></label>}</div>}
    {visible.length ? <div className="cw-studio-gallery">{visible.map(asset => <article className="cw-studio-asset" key={asset.id}>
      <button type="button" className="cw-studio-asset-preview" onClick={() => onPreview(asset)} aria-label={`Preview ${asset.name}`}><StudioAssetPreview asset={asset} /><span className="cw-studio-kind"><CursorIcon name={asset.kind === "video" ? "play" : asset.kind === "audio" ? "mic" : "image"} size={12} />{asset.kind === "video" ? "Video" : asset.kind === "audio" ? "Audio" : asset.jobId ? "Image" : "Reference"}</span></button>
      <div className="cw-studio-asset-details"><strong title={asset.name}>{asset.name}</strong><small>{dateLabel(asset.createdAt)}</small></div>
      <div className="cw-studio-asset-actions"><button type="button" disabled={disabled || asset.kind === "audio"} onClick={() => onPost(asset)}>Post<CursorIcon name="arrow-right" size={12} /></button><button type="button" onClick={() => onPreview(asset)}>Inspect</button></div>
    </article>)}</div> : <div className="cw-studio-library-empty"><div className="cw-studio-empty-glyph"><CursorIcon name={filter === "video" ? "play" : "image"} size={27} /></div><h3>{assets.length ? "No matching assets" : pending.length ? "Your creation is on its way" : "From your first idea to a finished campaign"}</h3><p>{assets.length ? "Try another filter or search." : pending.length ? "You can keep working. Completed media will appear here automatically." : "Generate a campaign image, bring a product shot to life, or create a consistent character. Every result stays with this campaign."}</p>{assets.length > 0 && <button type="button" className="cw-studio-text-button" onClick={() => { setFilter("all"); setQuery(""); }}>All</button>}</div>}
    {jobs.length > 0 && <section className="cw-studio-jobs" aria-label="Generation history"><div className="cw-studio-section-heading"><h2>Generation history</h2><small>{pending.length} in progress</small></div>{jobs.slice(0, compact ? 5 : 30).map(job => <div className="cw-studio-job" key={job.id}>
      <CursorIcon name={job.status === "completed" ? "check" : job.status === "failed" || job.status === "outcome_unknown" ? "info" : "clock"} size={15} />
      <div><strong>{models.find(item => item.id === job.modelId)?.label ?? job.modelId}</strong><p>{job.prompt || "Character or preset generation"}</p><small>{dateLabel(job.createdAt)}{job.duration ? ` · ${job.duration}s` : ""}{job.aspectRatio ? ` · ${job.aspectRatio}` : ""}</small>{job.error && <small className="cw-studio-error-text">{job.error}</small>}{job.status === "outcome_unknown" && <small>Check this request before starting it again. Its outcome is not confirmed.</small>}</div>
      <span className="cw-studio-status" data-status={job.status}>{JOB_LABELS[job.status]}</span>
      {job.status === "completed" || job.status === "failed" ? <button type="button" className="cw-data-icon-button" disabled={disabled} title="Use these settings" aria-label="Use these generation settings" onClick={() => onReuseJob(job)}><CursorIcon name="edit" size={14} /></button> : <button type="button" className="cw-data-icon-button" disabled={disabled} title="Check generation status" aria-label="Check generation status" onClick={() => onCheckJob(job)}><CursorIcon name="refresh" size={14} /></button>}
    </div>)}</section>}
  </section>;
}
