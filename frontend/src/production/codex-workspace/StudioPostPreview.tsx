import { useId, useState } from "react";
import type { StudioAsset, StudioConnection, StudioDraft } from "../../../../source/shared/content-studio";
import { ThemeTab, ThemeTabs } from "../../recovered/ui/theme-tabs";
import { CursorIcon } from "./CursorIcon";
import { StudioAssetPreview, studioPublicUrl } from "./StudioMedia";
import "./studio-post-preview.css";

export interface StudioPostPreviewProps {
  caption: string;
  assets: readonly StudioAsset[];
  connection: StudioConnection | null | undefined;
  /** An editor value is only a proposed time until the saved draft is scheduled. */
  scheduledAt: number | null;
  status?: StudioDraft["status"];
}

const POST_STATUS: Record<StudioDraft["status"], { label: string; detail: string }> = {
  draft: { label: "Draft · not published", detail: "Save and approve the exact caption, media, and account in the editor." },
  approved: { label: "Approved · not published", detail: "This saved revision is approved. Revoke approval before changing its content." },
  scheduled: { label: "Scheduled · not published", detail: "This saved revision is approved for its scheduled time." },
  publishing: { label: "Publishing", detail: "Publication is in progress. Its final outcome has not been confirmed." },
  published: { label: "Published", detail: "This post is marked as published. This panel shows its saved content." },
  failed: { label: "Publication failed", detail: "Review the saved error and save a new revision before another attempt." },
  outcome_unknown: { label: "Publication needs attention", detail: "The outcome is unknown. Check the connected account before trying again." },
};

type ContentCheck = { label: string; detail: string; needsAttention: boolean };

/** A local layout preview. No preview control changes the post or its media files. */
export function StudioPostPreview({ caption, assets, connection, scheduledAt, status = "draft" }: StudioPostPreviewProps) {
  const headingId = useId();
  const captionId = useId();
  const [previewPlatform, setPreviewPlatform] = useState<StudioConnection["platform"]>("instagram");
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [fit, setFit] = useState<"contain" | "cover">("contain");
  const [reviewMedia, setReviewMedia] = useState(false);
  const [expandedCaptionKey, setExpandedCaptionKey] = useState<string | null>(null);
  const platform = connection?.platform ?? previewPlatform;
  const instagram = platform === "instagram";
  const platformLabel = instagram ? "Instagram" : "X";
  const selectedIndex = Math.max(0, assets.findIndex(asset => asset.id === selectedAssetId));
  const selectedAsset = assets[selectedIndex];
  const isReel = instagram && selectedAsset?.kind === "video";
  const canShowGrid = !instagram && assets.length > 1 && assets.every(asset => asset.kind === "image");
  const showGrid = canShowGrid && !reviewMedia;
  const captionCharacters = Array.from(caption);
  const captionLimit = instagram ? 2200 : 280;
  const collapsedLength = instagram ? 125 : 280;
  const captionKey = `${platform}:${caption}`;
  const expanded = expandedCaptionKey === captionKey;
  const isTruncated = captionCharacters.length > collapsedLength;
  const visibleCaption = isTruncated && !expanded ? `${captionCharacters.slice(0, collapsedLength).join("").trimEnd()}…` : caption;
  const accountLabel = connection?.label || "Account not selected";
  const accountInitial = connection?.label.trim() ? Array.from(connection.label.trim())[0].toLocaleUpperCase() : "";
  const publicationState = POST_STATUS[status];
  const validSchedule = scheduledAt != null && Number.isFinite(scheduledAt) && !Number.isNaN(new Date(scheduledAt).getTime());
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const scheduleLabel = validSchedule ? new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(scheduledAt as number) : null;
  const proposedSchedule = status === "draft" || status === "failed";
  const needsFutureTime = proposedSchedule && validSchedule && (scheduledAt as number) <= Date.now();

  const checks: ContentCheck[] = [
    { label: "Account", detail: connection ? `${accountLabel} · ${platformLabel}` : "Choose a connected account in the editor.", needsAttention: !connection },
    {
      label: "Caption",
      detail: captionCharacters.length > captionLimit
        ? `Remove ${captionCharacters.length - captionLimit} characters to fit Studio’s ${platformLabel} limit.`
        : !caption.trim() && !assets.length
          ? "Add a caption or media to begin a post."
          : !caption.trim()
            ? "No caption. The selected media will carry this post."
            : `${captionCharacters.length.toLocaleString()} of ${captionLimit.toLocaleString()} characters.`,
      needsAttention: captionCharacters.length > captionLimit || !caption.trim() && !assets.length,
    },
  ];
  const mediaIssue = assets.some(asset => asset.kind === "audio")
    ? "Studio social publishing does not support audio attachments."
    : assets.some(asset => !studioPublicUrl(asset.url))
      ? "An attachment has no valid public HTTPS URL. Replace it before publishing."
      : instagram && assets.length !== 1
        ? "Studio’s Instagram connection needs exactly one image or video."
        : !instagram && (assets.length > 4 || assets.some(asset => asset.kind === "video") && assets.length > 1)
          ? "For X, choose up to four images or one video."
          : connection && assets.some(asset => asset.kind === "video") && connection.supportsVideo !== true
            ? "This connected account does not support video publishing."
            : connection && assets.some(asset => asset.kind === "image") && !connection.supportsImages
              ? "This connected account does not support image publishing."
              : null;
  checks.push({ label: "Media", detail: mediaIssue ?? (assets.length ? `${assets.length} ${assets.length === 1 ? "attachment" : "attachments"} selected. Review the framing in the preview.` : "Text-only X post. No attachment needed."), needsAttention: Boolean(mediaIssue) });
  if (scheduledAt != null && proposedSchedule) checks.push({
    label: "Schedule",
    detail: !validSchedule ? "Choose a valid date and time before scheduling." : needsFutureTime ? "Choose a future time before approving a schedule." : "Proposed time selected. Approve the schedule in the editor.",
    needsAttention: !validSchedule || needsFutureTime,
  });
  const attentionCount = checks.filter(check => check.needsAttention).length;

  const selectAsset = (index: number) => {
    const asset = assets[index];
    if (asset) { setSelectedAssetId(asset.id); setReviewMedia(true); }
  };
  const captionPreview = <div className="cw-studio-post-preview-caption" id={captionId}>
    {caption.trim() ? <><span>{visibleCaption}</span>{isTruncated && <button type="button" onClick={() => setExpandedCaptionKey(expanded ? null : captionKey)} aria-expanded={expanded} aria-controls={captionId}>{expanded ? "Less" : "More"}</button>}</> : <span className="cw-studio-post-preview-placeholder">{assets.length ? "No caption" : "Your caption will appear here."}</span>}
  </div>;

  return <section className="cw-studio-post-preview" aria-labelledby={headingId}>
    <header className="cw-studio-post-preview-heading"><div><h2 id={headingId}>Post preview</h2><span>Review the post your audience will see</span></div><span className="cw-studio-post-preview-state" data-state={status}>{publicationState.label}</span></header>
    <div className="cw-studio-post-preview-tools">
      {connection ? <span className="cw-studio-post-preview-platform">{platformLabel}<span>{isReel ? "Reel" : "Feed"}</span></span> : <ThemeTabs className="cw-studio-post-preview-switch" aria-label="Preview platform" role="group" density="compact">{(["instagram", "x"] as const).map(value => <ThemeTab role="button" type="button" key={value} selected={platform === value} aria-pressed={platform === value} onClick={() => { setPreviewPlatform(value); setReviewMedia(false); }}>{value === "instagram" ? "Instagram" : "X"}</ThemeTab>)}</ThemeTabs>}
      {assets.length > 0 && <ThemeTabs className="cw-studio-post-preview-switch" aria-label="Preview framing" role="group" density="compact"><ThemeTab role="button" type="button" selected={fit === "contain"} aria-pressed={fit === "contain"} onClick={() => setFit("contain")} title="Show the whole asset within the preview frame">Fit</ThemeTab><ThemeTab role="button" type="button" selected={fit === "cover"} aria-pressed={fit === "cover"} onClick={() => setFit("cover")} title="Fill the preview frame without editing the source file">Fill</ThemeTab></ThemeTabs>}
    </div>
    {canShowGrid && <ThemeTabs className="cw-studio-post-preview-layout" role="group" density="compact"><ThemeTab role="button" type="button" selected={!reviewMedia} aria-pressed={!reviewMedia} onClick={() => setReviewMedia(false)}>Layout</ThemeTab><ThemeTab role="button" type="button" selected={reviewMedia} aria-pressed={reviewMedia} onClick={() => setReviewMedia(true)}>Review</ThemeTab></ThemeTabs>}
    <article className="cw-studio-social-card" data-platform={platform} aria-label={`${platformLabel} ${isReel ? "Reel" : "post"} layout preview`}>
      <header className="cw-studio-social-account"><span className="cw-studio-social-avatar" aria-hidden="true">{accountInitial || <CursorIcon name="person" size={16} />}</span><div><strong>{accountLabel}</strong><span>{connection ? `${platformLabel} · ${isReel ? "Video" : "Post"} preview` : `Previewing ${platformLabel} · no account connected`}</span></div></header>
      {!instagram && captionPreview}
      {showGrid ? <div className="cw-studio-social-grid" data-count={Math.min(assets.length, 4)} data-fit={fit}>{assets.slice(0, 4).map((asset, index) => <button type="button" key={asset.id} onClick={() => selectAsset(index)} aria-label={`Review attachment ${index + 1}: ${asset.name}`}><StudioAssetPreview key={asset.id} asset={asset} />{index === 3 && assets.length > 4 && <span className="cw-studio-social-grid-overflow">+{assets.length - 4} more</span>}</button>)}</div>
        : selectedAsset ? <div className="cw-studio-social-media" data-fit={fit} data-format={isReel ? "reel" : instagram ? "feed" : "wide"}><StudioAssetPreview key={selectedAsset.id} asset={selectedAsset} controls={selectedAsset.kind === "video"} />{assets.length > 1 && <span className="cw-studio-social-position">{selectedIndex + 1} / {assets.length}</span>}</div>
          : instagram && <div className="cw-studio-social-empty"><CursorIcon name="image" size={26} /><strong>Add campaign media</strong><span>Select an image or video in the editor.</span></div>}
      {assets.length > 1 && !showGrid && <nav className="cw-studio-social-carousel" aria-label="Review post attachments"><button type="button" disabled={selectedIndex === 0} aria-label="Previous attachment" onClick={() => selectAsset(selectedIndex - 1)}><CursorIcon name="chevron-left" size={14} /></button><div>{assets.map((asset, index) => <button type="button" key={asset.id} className="cw-studio-social-dot" aria-label={`Show attachment ${index + 1}: ${asset.name}`} aria-current={index === selectedIndex ? "true" : undefined} onClick={() => selectAsset(index)}><span /></button>)}</div><button type="button" disabled={selectedIndex >= assets.length - 1} aria-label="Next attachment" onClick={() => selectAsset(selectedIndex + 1)}><CursorIcon name="chevron-right" size={14} /></button></nav>}
      {instagram && captionPreview}
      <footer className="cw-studio-social-footer"><span>{isReel ? "9:16 video frame" : instagram ? "4:5 feed frame" : showGrid ? "Image grid" : selectedAsset ? "16:9 media frame" : "Text post"}</span><span data-over-limit={captionCharacters.length > captionLimit}>{captionCharacters.length.toLocaleString()} / {captionLimit.toLocaleString()}</span></footer>
    </article>
    <p className="cw-studio-post-preview-note">{!connection && "Selecting a preview does not connect an account. "}Layout and caption collapse are approximate. Fit and Fill only change this preview. Publishing uses the selected source files.</p>
    {scheduledAt != null && status !== "published" && <div className="cw-studio-post-preview-schedule"><CursorIcon name="calendar" size={14} /><div><span>{proposedSchedule ? "Proposed publish time" : "Scheduled time"}</span><strong>{scheduleLabel ?? "No valid time selected"}</strong><small>{timeZone}{proposedSchedule ? " · not yet scheduled" : ""}</small></div></div>}
    <details className="cw-studio-post-preview-checks" open><summary><span>Content checks</span><span>{attentionCount ? `${attentionCount} to review` : "No content issues found"}<CursorIcon name="chevron-down" size={12} /></span></summary><ul>{checks.map(check => <li key={check.label} data-attention={check.needsAttention}><CursorIcon name={check.needsAttention ? "info" : "check"} size={13} /><div><strong>{check.label}</strong><span>{check.detail}</span></div></li>)}</ul><p>{publicationState.detail}</p></details>
  </section>;
}
