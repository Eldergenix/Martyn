import { memo, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { StudioAsset, StudioJob, StudioModel } from "../../../../source/shared/content-studio";
import { ThemeTab, ThemeTabs } from "../../recovered/ui/theme-tabs";
import { SandSelect } from "../../recovered/ui/sand-floating-primitives";
import { CursorIcon, type CursorIconName } from "./CursorIcon";
import { StudioAssetPreview } from "./StudioMedia";
import { StudioExamplePoster } from "./StudioExamples";
import { HIGGSFIELD_EXAMPLES, type StudioExample } from "./studio-examples";
import "./studio-creation-canvas.css";

export interface StudioCreationCanvasProps {
  campaignKey?: string;
  model: StudioModel | null;
  models: readonly StudioModel[];
  assets: readonly StudioAsset[];
  jobs: readonly StudioJob[];
  disabled: boolean;
  mutationsLocked?: boolean;
  example: StudioExample | null;
  draftsOpen: boolean;
  draftsCount: number;
  onDraftsOpen(open: boolean): void;
  children?: ReactNode;
  onPreview(asset: StudioAsset): void;
  onEdit(asset: StudioAsset, family: "image" | "video" | "video-edit"): void;
  onPost(asset: StudioAsset): void;
  onCheckJob(job: StudioJob): void;
  onReuseJob(job: StudioJob): void;
  onExample(example: StudioExample): void;
  onExplore(): void;
  onExampleSource(example: StudioExample): void;
}

type CanvasView = "preview" | "history" | "explore";
type Selection = { kind: "asset" | "example" | "job"; id: string } | null;
type JobFilter = "all" | "active" | "completed" | "attention";
const JOB_LABELS: Record<StudioJob["status"], string> = { submitting: "Submitting", queued: "Queued", processing: "Creating", completed: "Ready", failed: "Failed", outcome_unknown: "Needs attention" };
const ACTIVE_STATUSES = new Set<StudioJob["status"]>(["submitting", "queued", "processing"]);
const dateLabel = (value: number) => new Date(value).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const isSettled = (job: StudioJob) => job.status === "completed" || job.status === "failed";
const jobIcon = (job: StudioJob): CursorIconName => job.status === "completed" ? "check" : job.status === "failed" || job.status === "outcome_unknown" ? "info" : "clock";
const jobMetadata = (job: StudioJob) => [job.settings?.resolution, job.aspectRatio === "auto" ? "Auto format" : job.aspectRatio, job.duration ? `${job.duration}s` : null, job.settings?.sound === true ? "Sound on" : null].filter(Boolean);

export const StudioCreationCanvas = memo(function StudioCreationCanvas(props: StudioCreationCanvasProps) {
  return <CreationCanvas key={props.campaignKey ?? "studio"} {...props} />;
});

function CreationCanvas({ model, models, assets, jobs, disabled, mutationsLocked = false, example, draftsOpen, draftsCount, onDraftsOpen, children, onPreview, onEdit, onPost, onCheckJob, onReuseJob, onExample, onExplore, onExampleSource }: StudioCreationCanvasProps) {
  const generated = useMemo(() => assets.filter(asset => asset.jobId).sort((a, b) => b.createdAt - a.createdAt), [assets]);
  const orderedJobs = useMemo(() => [...jobs].sort((a, b) => b.createdAt - a.createdAt), [jobs]);
  const examples = useMemo(() => HIGGSFIELD_EXAMPLES.filter(item => !model || item.family === model.family), [model?.family]);
  const [view, setView] = useState<CanvasView>(example || generated.length ? "preview" : "explore");
  const [selection, setSelection] = useState<Selection>(example ? { kind: "example", id: example.id } : generated[0] ? { kind: "asset", id: generated[0].id } : null);
  const [historyQuery, setHistoryQuery] = useState("");
  const [historyFilter, setHistoryFilter] = useState<JobFilter>("all");
  const [historyLayout, setHistoryLayout] = useState<"grid" | "list">("grid");
  const [exploreQuery, setExploreQuery] = useState("");
  const [category, setCategory] = useState("all");
  const panelId = useId();
  const previousExample = useRef<string | null>(null);
  const previousNewest = useRef(generated[0]?.id);
  const previousNewestJob = useRef(orderedJobs[0]?.id);
  const editsDisabled = disabled || mutationsLocked;
  const activeCount = jobs.filter(job => ACTIVE_STATUSES.has(job.status)).length;
  const attentionCount = jobs.filter(job => job.status === "outcome_unknown" || job.status === "failed").length;

  useEffect(() => {
    if (example?.id && example.id !== previousExample.current) {
      setSelection({ kind: "example", id: example.id });
      setView("preview");
      onDraftsOpen(false);
    } else if (!example && previousExample.current && selection?.kind === "example") {
      setSelection(generated[0] ? { kind: "asset", id: generated[0].id } : null);
      setView(generated.length ? "preview" : "explore");
    }
    previousExample.current = example?.id ?? null;
  }, [example?.id, generated, selection, onDraftsOpen]);

  useEffect(() => { setExploreQuery(""); setCategory("all"); }, [model?.family]);

  useEffect(() => {
    const newest = orderedJobs[0];
    if (newest && newest.id !== previousNewestJob.current) {
      setSelection({ kind: "job", id: newest.id });
      setHistoryFilter("all");
      setHistoryQuery("");
      setView("history");
      onDraftsOpen(false);
    }
    previousNewestJob.current = newest?.id;
  }, [orderedJobs, onDraftsOpen]);

  useEffect(() => {
    const newest = generated[0];
    if (newest && newest.id !== previousNewest.current) {
      setSelection({ kind: "asset", id: newest.id });
      setView("preview");
      onDraftsOpen(false);
    }
    previousNewest.current = newest?.id;
  }, [generated, onDraftsOpen]);

  const selectedJob = selection?.kind === "job" ? jobs.find(job => job.id === selection.id) : undefined;
  const selectedAsset = selection?.kind === "asset" ? generated.find(asset => asset.id === selection.id) : selectedJob?.status === "completed" ? generated.find(asset => asset.jobId === selectedJob.id) : undefined;
  const selectedExample = selection?.kind === "example" ? HIGGSFIELD_EXAMPLES.find(item => item.id === selection.id) ?? (example?.id === selection.id ? example : null) : null;
  const assetJob = selectedAsset ? jobs.find(job => job.id === selectedAsset.jobId) : undefined;
  const assetModel = assetJob ? models.find(item => item.id === assetJob.modelId) : undefined;
  const history = orderedJobs.filter(job => {
    const query = historyQuery.trim().toLocaleLowerCase();
    const matchesStatus = historyFilter === "all" || (historyFilter === "active" ? ACTIVE_STATUSES.has(job.status) : historyFilter === "completed" ? job.status === "completed" : job.status === "failed" || job.status === "outcome_unknown");
    return matchesStatus && (!query || `${job.prompt} ${models.find(item => item.id === job.modelId)?.label ?? job.modelId}`.toLocaleLowerCase().includes(query));
  });
  const exampleQuery = exploreQuery.trim().toLocaleLowerCase();
  const visibleExamples = examples.filter(item => (category === "all" || item.category === category) && (!exampleQuery || `${item.title} ${item.description} ${item.modelLabel}`.toLocaleLowerCase().includes(exampleQuery)));
  const categories = [...new Set(examples.map(item => item.category))];
  const showView = (next: CanvasView) => { setView(next); onDraftsOpen(false); };
  const selectAsset = (asset: StudioAsset) => { setSelection({ kind: "asset", id: asset.id }); showView("preview"); };
  const selectExample = (item: StudioExample) => { setSelection({ kind: "example", id: item.id }); showView("preview"); onExample(item); };
  const selectJob = (job: StudioJob) => { setSelection({ kind: "job", id: job.id }); showView("preview"); };
  const tabs = [{ id: "preview", label: "Preview", icon: "image" }, { id: "history", label: "History", icon: "clock" }, { id: "explore", label: "Explore", icon: "grid" }, { id: "drafts", label: "Drafts", icon: "folder" }] as const;
  const activeTab = draftsOpen ? "drafts" : view;
  const chooseTab = (id: typeof tabs[number]["id"]) => id === "drafts" ? onDraftsOpen(true) : showView(id);

  return <section className="cw-studio-canvas" aria-label="Creation workspace">
    <ThemeTabs className="cw-studio-canvas-tabs" role="tablist" aria-label="Creation workspace views" keyboardNavigation={false}>{tabs.map((tab, index) => <ThemeTab key={tab.id} id={`${panelId}-${tab.id}`} type="button" role="tab" selected={activeTab === tab.id} aria-selected={activeTab === tab.id} aria-controls={`${panelId}-panel`} tabIndex={activeTab === tab.id ? 0 : -1} className={tab.id === "drafts" ? "cw-studio-canvas-drafts-tab" : undefined} onClick={() => chooseTab(tab.id)} onKeyDown={event => {
      const nextIndex = event.key === "ArrowRight" ? (index + 1) % tabs.length : event.key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : null;
      if (nextIndex == null) return;
      event.preventDefault(); chooseTab(tabs[nextIndex].id); event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('button[role="tab"]')[nextIndex]?.focus();
    }}><CursorIcon name={tab.icon} size={14} /><span>{tab.label}</span>{tab.id === "history" && jobs.length > 0 && <small>{jobs.length}</small>}{tab.id === "drafts" && draftsCount > 0 && <small>{draftsCount}</small>}{tab.id === "history" && activeCount > 0 && <i className="cw-studio-canvas-activity-dot" aria-label={`${activeCount} generations in progress`} />}</ThemeTab>)}</ThemeTabs>
    <div className={`cw-studio-canvas-body cw-studio-canvas-body--${activeTab}`} id={`${panelId}-panel`} role="tabpanel" aria-labelledby={`${panelId}-${activeTab}`} tabIndex={0}>
      {draftsOpen ? <div className="cw-studio-canvas-drafts">{children}</div> : view === "explore" ? <>
        <div className="cw-studio-canvas-explore-heading"><div><h2>Start with a look</h2><p>Choose a Higgsfield example to prepare your own direction.</p></div><button type="button" className="cw-studio-text-button" onClick={onExplore}>Explore<CursorIcon name="arrow-right" size={12} /></button></div>
        <div className="cw-studio-canvas-explore-tools"><ThemeTabs className="cw-studio-canvas-category-filter" role="group" aria-label="Example category" density="compact"><ThemeTab role="button" type="button" selected={category === "all"} aria-pressed={category === "all"} onClick={() => setCategory("all")}>All <small>{examples.length}</small></ThemeTab>{categories.length > 1 && categories.map(item => <ThemeTab role="button" type="button" key={item} selected={category === item} aria-pressed={category === item} onClick={() => setCategory(item)}>{item}</ThemeTab>)}</ThemeTabs><label className="cw-studio-canvas-search"><CursorIcon name="search" size={13} /><input type="search" aria-label="Search these examples" placeholder="Find a look…" value={exploreQuery} onChange={event => setExploreQuery(event.target.value)} /></label></div>
        {visibleExamples.length > 0 ? <div className="cw-studio-canvas-examples">{visibleExamples.map(item => <article key={item.id} className="cw-studio-canvas-example"><button type="button" className="cw-studio-canvas-example-visual" disabled={editsDisabled || !models.some(candidate => candidate.id === item.modelId)} onClick={() => selectExample(item)} aria-label={`Use direction from ${item.title}, a Higgsfield showcase`}><StudioExamplePoster example={item} /><span className="cw-studio-canvas-showcase-label">Higgsfield showcase</span>{item.videoUrl && <span className="cw-studio-canvas-play"><CursorIcon name="play" size={18} /></span>}<span className="cw-studio-canvas-example-use">Use<CursorIcon name="arrow-right" size={13} /></span></button><div className="cw-studio-canvas-example-caption"><strong>{item.title}</strong><small>{item.modelLabel}</small></div></article>)}</div> : <CanvasEmpty icon="search" title="No matching looks" detail="Try another search or category." action="Clear" onAction={() => { setExploreQuery(""); setCategory("all"); }} />}
        <p className="cw-studio-canvas-source-note">Official Higgsfield showcase. These examples are inspiration, separate from your campaign’s generated media.</p>
      </> : view === "history" ? <>
        <div className="cw-studio-canvas-history-heading"><div><h2>Generation history</h2><p>{jobs.length ? `${jobs.length} ${jobs.length === 1 ? "request" : "requests"}${activeCount ? ` · ${activeCount} in progress` : ""}` : "Your campaign’s requests and results appear here."}</p></div><ThemeTabs className="cw-studio-canvas-layout" role="group" aria-label="History layout" density="compact"><ThemeTab role="button" type="button" aria-label="Grid view" selected={historyLayout === "grid"} aria-pressed={historyLayout === "grid"} onClick={() => setHistoryLayout("grid")}><CursorIcon name="grid" size={14} /></ThemeTab><ThemeTab role="button" type="button" aria-label="List view" selected={historyLayout === "list"} aria-pressed={historyLayout === "list"} onClick={() => setHistoryLayout("list")}><CursorIcon name="list-bullets" size={14} /></ThemeTab></ThemeTabs></div>
        {jobs.length > 0 && <div className="cw-studio-canvas-history-tools"><label className="cw-studio-canvas-search"><CursorIcon name="search" size={13} /><input type="search" aria-label="Search generation history" placeholder="Search prompts or models…" value={historyQuery} onChange={event => setHistoryQuery(event.target.value)} /></label><label className="cw-studio-canvas-select"><CursorIcon name="filter" size={13} /><SandSelect ariaLabel="Filter generation status" value={historyFilter} onValueChange={setHistoryFilter} options={[{ value: "all", label: "All statuses" }, { value: "active", label: `In progress${activeCount ? ` (${activeCount})` : ""}` }, { value: "completed", label: "Ready" }, { value: "attention", label: `Needs attention${attentionCount ? ` (${attentionCount})` : ""}` }]} /></label></div>}
        {history.length ? <div className={`cw-studio-canvas-history cw-studio-canvas-history--${historyLayout}`}>{history.map(job => {
          const output = generated.find(asset => asset.jobId === job.id);
          const jobModel = models.find(item => item.id === job.modelId);
          return <article className="cw-studio-canvas-job" key={job.id}>
            <button className="cw-studio-canvas-job-visual" type="button" onClick={() => selectJob(job)} aria-label={output ? `Preview ${output.name}` : `View ${JOB_LABELS[job.status].toLocaleLowerCase()} request`}>
              {output ? <StudioAssetPreview asset={output} /> : <span className="cw-studio-canvas-job-placeholder"><CursorIcon name={jobIcon(job)} size={24} /><span>{JOB_LABELS[job.status]}</span></span>}
              <span className="cw-studio-canvas-status" data-status={job.status}>{JOB_LABELS[job.status]}</span>
            </button>
            <div className="cw-studio-canvas-job-detail"><strong>{jobModel?.label ?? job.modelId}</strong><p>{job.prompt || (jobModel?.family === "influencer" ? "Character reference sheet" : "Preset generation")}</p><div className="cw-studio-canvas-metadata">{jobMetadata(job).map((value, index) => <span key={`${value}-${index}`}>{value}</span>)}</div>{job.status === "outcome_unknown" && <small className="cw-studio-canvas-job-warning">Check the existing request before generating again.</small>}{job.error && <small className="cw-studio-canvas-job-error" title={job.error}>{job.error}</small>}<time dateTime={new Date(job.createdAt).toISOString()}>{dateLabel(job.createdAt)}</time></div>
            <div className="cw-studio-canvas-job-actions">{isSettled(job) ? <button type="button" disabled={editsDisabled || !jobModel} onClick={() => onReuseJob(job)}><CursorIcon name="edit" size={12} />Reuse</button> : <button type="button" disabled={disabled} onClick={() => onCheckJob(job)}><CursorIcon name="refresh" size={12} />Check</button>}<button type="button" onClick={() => selectJob(job)}>{output ? "View" : "Details"}<CursorIcon name="arrow-right" size={12} /></button></div>
          </article>;
        })}</div> : <CanvasEmpty icon={jobs.length ? "search" : "clock"} title={jobs.length ? "No matching requests" : "Your next creation starts here"} detail={jobs.length ? "Try another prompt, model or status filter." : "Prepare a direction in the controls, or start from a Higgsfield example. Submitted requests will appear here with their actual status."} action={jobs.length ? "Clear filters" : "Explore examples"} onAction={jobs.length ? () => { setHistoryQuery(""); setHistoryFilter("all"); } : () => showView("explore")} />}
      </> : <div className="cw-studio-canvas-preview">
        {selectedAsset ? <>
          <div className="cw-studio-canvas-preview-heading"><div><span className="cw-studio-canvas-overline">Campaign result</span><h2>{selectedAsset.name}</h2><p>{assetModel?.label ?? (selectedAsset.kind === "video" ? "Generated video" : selectedAsset.kind === "audio" ? "Generated audio" : "Generated image")}{assetJob ? ` · ${dateLabel(assetJob.createdAt)}` : ""}</p></div><button type="button" className="cw-data-icon-button" aria-label="Open media preview" title="Open media preview" onClick={() => onPreview(selectedAsset)}><CursorIcon name="link-external" size={15} /></button></div>
          <div className="cw-studio-canvas-stage"><StudioAssetPreview key={selectedAsset.id} asset={selectedAsset} controls /></div>
          <div className="cw-studio-canvas-result-tools"><div className="cw-studio-canvas-metadata">{assetJob && jobMetadata(assetJob).map((value, index) => <span key={`${value}-${index}`}>{value}</span>)}</div><div className="cw-studio-canvas-result-actions">{selectedAsset.kind === "image" && <>{models.some(item => item.family === "image" && item.reference !== "none") && <button type="button" className="cw-data-button" disabled={editsDisabled} onClick={() => onEdit(selectedAsset, "image")}><CursorIcon name="edit" size={12} />Edit</button>}{models.some(item => item.family === "video" && item.reference !== "none") && <button type="button" className="cw-data-button" disabled={editsDisabled} onClick={() => onEdit(selectedAsset, "video")}><CursorIcon name="play" size={12} />Animate</button>}</>}{selectedAsset.kind === "video" && models.some(item => item.family === "video-edit") && <button type="button" className="cw-data-button" disabled={editsDisabled} onClick={() => onEdit(selectedAsset, "video-edit")}><CursorIcon name="edit" size={12} />Restyle</button>}{selectedAsset.kind !== "audio" && <button type="button" className="cw-data-button" disabled={editsDisabled} onClick={() => onPost(selectedAsset)}><CursorIcon name="plus" size={12} />Post</button>}{assetJob && <button type="button" className="cw-studio-text-button" disabled={editsDisabled || !assetModel} onClick={() => onReuseJob(assetJob)}>Reuse</button>}</div></div>
          {assetJob?.prompt && <details className="cw-studio-canvas-prompt"><summary>Generation prompt<CursorIcon name="chevron-down" size={12} /></summary><p>{assetJob.prompt}</p></details>}
        </> : selectedExample ? <>
          <div className="cw-studio-canvas-preview-heading"><div><span className="cw-studio-canvas-overline">Higgsfield showcase</span><h2>{selectedExample.title}</h2><p>{selectedExample.modelLabel}</p></div><button type="button" className="cw-studio-text-button" onClick={() => onExampleSource(selectedExample)}>Source<CursorIcon name="link-external" size={12} /></button></div>
          <div className="cw-studio-canvas-stage cw-studio-canvas-stage--showcase"><StudioExamplePoster key={selectedExample.id} example={selectedExample} controls /><span className="cw-studio-canvas-stage-credit">Higgsfield showcase</span></div>
          <div className="cw-studio-canvas-example-direction"><p>Edit the prompt and references to make this look yours.</p><button type="button" className="cw-studio-text-button" disabled={editsDisabled || !models.some(item => item.id === selectedExample.modelId)} onClick={() => onExample(selectedExample)}><CursorIcon name="refresh" size={12} />Reset</button></div>
          {selectedExample.prompt && <details className="cw-studio-canvas-prompt"><summary>{selectedExample.promptKind === "suggested" ? "Suggested direction" : "Example direction"}<CursorIcon name="chevron-down" size={12} /></summary><p>{selectedExample.prompt}</p></details>}
        </> : selectedJob ? <>
          <div className="cw-studio-canvas-preview-heading"><div><span className="cw-studio-canvas-overline">Generation request</span><h2>{models.find(item => item.id === selectedJob.modelId)?.label ?? selectedJob.modelId}</h2><p>{dateLabel(selectedJob.createdAt)}</p></div><span className="cw-studio-canvas-status" data-status={selectedJob.status}>{JOB_LABELS[selectedJob.status]}</span></div>
          <div className="cw-studio-canvas-stage cw-studio-canvas-stage--pending"><CanvasEmpty icon={jobIcon(selectedJob)} title={selectedJob.status === "outcome_unknown" ? "This request needs a status check" : selectedJob.status === "failed" ? "This creation didn’t complete" : selectedJob.status === "completed" ? "The output is unavailable" : selectedJob.status === "queued" ? "Your creation is in the queue" : selectedJob.status === "submitting" ? "Submitting your direction" : "Your creation is in progress"} detail={selectedJob.error || (selectedJob.status === "outcome_unknown" ? "Its outcome has not been confirmed. Check this request before submitting it again." : selectedJob.status === "failed" ? "Review the direction and settings before preparing another request." : selectedJob.status === "completed" ? "The request finished, but no campaign media is available to preview." : "The result will appear here when it’s ready. You can keep working on other directions.")} />{!isSettled(selectedJob) ? <button type="button" className="cw-data-button" disabled={disabled} onClick={() => onCheckJob(selectedJob)}><CursorIcon name="refresh" size={13} />Check</button> : <button type="button" className="cw-data-button" disabled={editsDisabled || !models.some(item => item.id === selectedJob.modelId)} onClick={() => onReuseJob(selectedJob)}>Reuse</button>}</div>
          <div className="cw-studio-canvas-metadata cw-studio-canvas-request-meta">{jobMetadata(selectedJob).map((value, index) => <span key={`${value}-${index}`}>{value}</span>)}</div>{selectedJob.prompt && <details className="cw-studio-canvas-prompt" open><summary>Generation prompt<CursorIcon name="chevron-down" size={12} /></summary><p>{selectedJob.prompt}</p></details>}
        </> : <CanvasEmpty icon="image" title="A space for your next creation" detail="Your generated media appears here. Explore a look to get started, or review your campaign’s generation history." action="Explore" onAction={() => showView("explore")} />}
        {(selectedExample ? examples.length > 1 : generated.length > 0) && <div className="cw-studio-canvas-filmstrip"><span>{selectedExample ? "More looks" : "Campaign results"}</span><div role="group" aria-label={selectedExample ? "More Higgsfield showcases" : "Campaign result previews"}>{selectedExample ? examples.map(item => <button type="button" key={item.id} title={item.title} aria-label={`Use direction from ${item.title}`} aria-pressed={selectedExample.id === item.id} disabled={editsDisabled || !models.some(candidate => candidate.id === item.modelId)} onClick={() => selectExample(item)}><StudioExamplePoster example={item} />{item.videoUrl && <i><CursorIcon name="play" size={10} /></i>}</button>) : generated.map(asset => <button type="button" key={asset.id} title={asset.name} aria-label={`Preview ${asset.name}`} aria-pressed={selectedAsset?.id === asset.id} onClick={() => selectAsset(asset)}><StudioAssetPreview asset={asset} />{asset.kind === "video" && <i><CursorIcon name="play" size={10} /></i>}</button>)}</div><button type="button" className="cw-data-icon-button" title={selectedExample ? "Explore all looks" : "View history"} aria-label={selectedExample ? "Explore all looks" : "View history"} onClick={() => showView(selectedExample ? "explore" : "history")}><CursorIcon name="grid" size={15} /></button></div>}
      </div>}
    </div>
  </section>;
}

function CanvasEmpty({ icon, title, detail, action, onAction }: { icon: CursorIconName; title: string; detail: string; action?: string; onAction?(): void }) {
  return <div className="cw-studio-canvas-empty"><span><CursorIcon name={icon} size={26} /></span><h3>{title}</h3><p>{detail}</p>{action && onAction && <button type="button" className="cw-data-button" onClick={onAction}>{action}<CursorIcon name="arrow-right" size={12} /></button>}</div>;
}
