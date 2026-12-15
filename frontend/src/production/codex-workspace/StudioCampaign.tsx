import type { StudioAsset, StudioDraft, StudioJob, StudioProject } from "../../../../source/shared/content-studio";
import { CursorIcon } from "./CursorIcon";
import { StudioAssetPreview } from "./StudioMedia";
import { StudioWorkflowCards } from "./StudioExamples";
import type { StudioExample } from "./studio-examples";

interface CampaignProps {
  project: StudioProject;
  assets: readonly StudioAsset[];
  drafts: readonly StudioDraft[];
  jobs: readonly StudioJob[];
  agentName: string | null;
  providerReady: boolean;
  disabled: boolean;
  onEdit(): void;
  onCreate(family: "image" | "video" | "influencer" | "video-edit"): void;
  onLibrary(): void;
  onCalendar(): void;
  onAutomate(): void;
  onPreview(asset: StudioAsset): void;
  onDraft(draft: StudioDraft): void;
  onProvider(): void;
  onExample(example: StudioExample): void;
}

const shortDate = (value: number) => new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const STATUS_LABELS = { planning: "Planning", active: "Active", completed: "Completed" };

export function StudioLanding({ providerReady, onCreate, onProvider, onExample }: { providerReady: boolean; onCreate(family?: "image" | "video" | "influencer" | "video-edit" | null): void; onProvider(): void; onExample(example: StudioExample): void }) {
  return <div className="cw-studio-landing"><section className="cw-studio-landing-intro"><span className="cw-studio-eyebrow">A creative workspace for your brand</span><h2>One campaign.<br />Every piece of content.</h2><p>Bring your brief, images, videos and social posts into one place. Create with Higgsfield, build a content calendar, and give your Praxa bot a routine.</p><div className="cw-studio-inline-actions"><button type="button" className="cw-data-button cw-data-button--primary" onClick={() => onCreate()}><CursorIcon name="plus" size={14} />New</button><button aria-label={providerReady ? "Manage Higgsfield connection" : "Connect Higgsfield"} title={providerReady ? "Higgsfield configured" : "Higgsfield setup needed"} type="button" className="cw-studio-provider-status" data-connected={providerReady} onClick={onProvider}><span />{providerReady ? "Settings" : "Connect"}<CursorIcon name="chevron-right" size={12} /></button></div></section><section aria-label="Start creating"><div className="cw-studio-section-heading"><h2>What are you creating?</h2><small>Powered by Higgsfield</small></div><StudioWorkflowCards actionLabel="Start" onCreate={onCreate} onPreview={onExample} /></section><div className="cw-studio-landing-steps" aria-label="Your campaign workflow">{[{ step: "01", title: "Set the direction", text: "Save a brief, a goal and your brand references." }, { step: "02", title: "Create & refine", text: "Generate media, edit your favorites and prepare posts." }, { step: "03", title: "Plan & publish", text: "Review each post, choose a date and approve it." }].map(item => <div key={item.step}><span>{item.step}</span><div><strong>{item.title}</strong><p>{item.text}</p></div></div>)}</div></div>;
}

export function StudioCampaignOverview({ project, assets, drafts, jobs, agentName, providerReady, disabled, onEdit, onCreate, onLibrary, onCalendar, onAutomate, onPreview, onDraft, onProvider, onExample }: CampaignProps) {
  const toReview = drafts.filter(draft => draft.status === "draft" || draft.status === "failed");
  const scheduled = drafts.filter(draft => draft.status === "scheduled");
  const published = drafts.filter(draft => draft.status === "published");
  const attention = jobs.filter(job => job.status === "failed" || job.status === "outcome_unknown");
  const upcoming = [...scheduled].sort((a, b) => (a.scheduledAt ?? 0) - (b.scheduledAt ?? 0))[0];

  return <div className="cw-studio-campaign">
    <section className="cw-studio-campaign-brief" aria-label="Campaign brief">
      <div className="cw-studio-section-heading"><div><span className="cw-studio-eyebrow">Campaign brief</span><h2>{project.objective || "Give your campaign a clear direction"}</h2></div><span className="cw-studio-campaign-stage" data-stage={project.status ?? "planning"}>{STATUS_LABELS[project.status ?? "planning"]}</span></div>
      <p>{project.brandBrief || "Define the audience, visual style and story you want to tell. Your brief follows every generation and gives your bot a shared direction."}</p>
      <div className="cw-studio-campaign-meta"><span><CursorIcon name="calendar" size={14} />{project.startsAt ? shortDate(project.startsAt) : "No start date"}{project.endsAt ? ` — ${shortDate(project.endsAt)}` : ""}</span><span><CursorIcon name="agent" size={14} />{agentName ?? "No content bot assigned"}</span><button className="cw-studio-text-button" type="button" disabled={disabled} onClick={onEdit}>Edit<CursorIcon name="arrow-right" size={13} /></button></div>
    </section>

    <div className="cw-studio-campaign-metrics" aria-label="Campaign progress">
      {[{ count: assets.filter(asset => asset.jobId).length, label: "Created assets", action: onLibrary }, { count: toReview.length, label: "Ready for review", action: onCalendar }, { count: scheduled.length, label: "Scheduled posts", action: onCalendar }, { count: published.length, label: "Published posts", action: onCalendar }].map(metric => <button type="button" key={metric.label} onClick={metric.action}><strong>{metric.count}</strong><span>{metric.label}<CursorIcon name="arrow-right" size={12} /></span></button>)}
    </div>

    <section aria-label="Creative tools"><div className="cw-studio-section-heading"><h2>Make something for your campaign</h2><button aria-label={providerReady ? "Manage Higgsfield connection" : "Connect Higgsfield"} title={providerReady ? "Higgsfield configured" : "Higgsfield setup needed"} type="button" className="cw-studio-provider-status" data-connected={providerReady} disabled={disabled} onClick={onProvider}><span />{providerReady ? "Settings" : "Connect"}<CursorIcon name="chevron-right" size={12} /></button></div><StudioWorkflowCards disabled={disabled} actionLabel="Open" onCreate={onCreate} onPreview={onExample} /></section>

    <div className="cw-studio-overview-bottom"><section><div className="cw-studio-section-heading"><h2>Recent media</h2><button className="cw-studio-text-button" type="button" onClick={onLibrary}>Library<CursorIcon name="arrow-right" size={13} /></button></div>{assets.length ? <div className="cw-studio-recent-media">{assets.slice(0, 4).map(asset => <button type="button" key={asset.id} aria-label={`Preview ${asset.name}`} onClick={() => onPreview(asset)}><StudioAssetPreview asset={asset} /><span>{asset.name}</span></button>)}</div> : <div className="cw-studio-overview-empty"><CursorIcon name="image" size={20} /><p>Your campaign’s images and videos will appear here.</p></div>}{attention.length > 0 && <p className="cw-studio-help"><button className="cw-studio-text-button" type="button" onClick={onLibrary}>{attention.length} {attention.length === 1 ? "generation needs" : "generations need"} attention</button></p>}</section>
      <section><div className="cw-studio-section-heading"><h2>Next up</h2><button type="button" className="cw-studio-text-button" onClick={onCalendar}>Calendar<CursorIcon name="arrow-right" size={13} /></button></div>{upcoming ? <button type="button" className="cw-studio-next-post" disabled={disabled} onClick={() => onDraft(upcoming)}><span><CursorIcon name="calendar" size={15} />{new Date(upcoming.scheduledAt!).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span><strong>{upcoming.caption || "Media post"}</strong><small>Scheduled · Open</small></button> : <div className="cw-studio-overview-empty"><CursorIcon name="calendar" size={20} /><p>{toReview.length ? `${toReview.length} saved ${toReview.length === 1 ? "draft is" : "drafts are"} waiting for review. Choose a post and schedule its approved revision.` : "Plan your next post in the calendar. You decide what goes live and when."}</p></div>}<button type="button" className="cw-studio-bot-shortcut" title={project.automationEnabled ? "Manage your content routine" : "Turn this brief into a daily creative routine"} aria-label={project.automationEnabled ? "Manage your content routine" : "Let your bot prepare the next draft"} onClick={onAutomate}><CursorIcon name="robot" size={18} /><span><strong>Automate</strong>{project.automationEnabled && <small>{`Up to ${project.dailyGenerationLimit} generations per day`}</small>}</span><CursorIcon name="chevron-right" size={14} /></button></section>
    </div>
  </div>;
}
