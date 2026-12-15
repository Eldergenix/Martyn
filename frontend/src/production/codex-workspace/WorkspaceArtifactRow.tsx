import { useLayoutEffect, useMemo, type ReactNode } from "react";
import type { AttachmentMedia } from "../../recovered/contracts/desktop-bridge";
import { formatAttachmentBytes } from "../../recovered/features/conversation/workspace/model";
import { CodexIcon } from "./CodexIcon";
import { WorkspaceArtifactThumbnail } from "./WorkspaceArtifactThumbnail";
import { workspaceFileKind, type WorkspaceArtifact } from "./workspace-files";
import { useWorkspacePreviewAction, type WorkspacePreviewOwner } from "./workspace-preview-actions";

interface WorkspaceArtifactRowProps {
  artifact: WorkspaceArtifact;
  scopeKey?: string;
  fallbackIcon: ReactNode;
  typeLabel: string;
  current: boolean;
  tabIndex: number;
  onFocus(): void;
  onOpen(): void;
  onResolveMedia?(artifact: WorkspaceArtifact): Promise<AttachmentMedia | null>;
  onDownload?(artifact: WorkspaceArtifact): Promise<void>;
}

/** One retained artifact identity, with actual owner-scoped preview/actions. */
export function WorkspaceArtifactRow({ artifact, scopeKey, fallbackIcon, typeLabel, current, tabIndex, onFocus, onOpen, onResolveMedia, onDownload }: WorkspaceArtifactRowProps) {
  const owner = useMemo<WorkspacePreviewOwner>(() => ({ active: false }), [scopeKey, artifact.id, artifact.agentId, artifact.entryId, artifact.path, artifact.reference, artifact.name, artifact.mimeType, artifact.size, artifact.modifiedAt, artifact.timestampMs, onResolveMedia, onDownload]);
  useLayoutEffect(() => { owner.active = true; return () => { owner.active = false; }; }, [owner]);
  const copyAction = useWorkspacePreviewAction(owner), downloadAction = useWorkspacePreviewAction(owner);
  const copying = copyAction.status === "pending", copied = copyAction.status === "succeeded";
  const downloading = downloadAction.status === "pending", downloaded = downloadAction.status === "succeeded";
  const savedReference = artifact.path.startsWith("praxa-artifact:") || artifact.path.startsWith("data:");
  const copyLabel = savedReference ? "Copy artifact reference" : "Copy file path";
  const copy = () => copyAction.run(async () => {
    if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) throw new Error("Clipboard access is unavailable.");
    await navigator.clipboard.writeText(artifact.path);
  });
  const download = () => onDownload == null ? undefined : downloadAction.run(() => onDownload(artifact));
  const timestamp = new Date(artifact.timestampMs);
  const hasDate = artifact.timestampMs > 0 && Number.isFinite(timestamp.valueOf());
  return <div className="cw-artifact-row" role="listitem" data-current={current || undefined}>
    <div className="cw-artifact-row__main">
      <button className="cw-artifact" tabIndex={tabIndex} aria-current={current || undefined} aria-label={`Open ${typeLabel.toLocaleLowerCase()}: ${artifact.name}`} onFocus={onFocus} onClick={onOpen} title={artifact.name} type="button">
        <span className="cw-artifact__icon" data-kind={workspaceFileKind(artifact)}><WorkspaceArtifactThumbnail owner={owner} artifact={artifact} resolver={onResolveMedia} fallback={fallbackIcon} /></span>
        <span className="cw-artifact__text"><strong>{artifact.name}</strong><small className="cw-artifact__metadata">{typeLabel}{artifact.size == null ? "" : ` · ${formatAttachmentBytes(artifact.size)}`}</small><small className="cw-artifact__open-label" aria-hidden="true">Open file</small></span>
        {hasDate ? <time className="cw-artifact__date" dateTime={timestamp.toISOString()} title={timestamp.toLocaleString()}>{timestamp.toLocaleDateString(undefined, { month: "short", day: "numeric" })}</time> : null}
      </button>
      <div className="cw-artifact-row__actions" role="group" aria-label={`Actions for ${artifact.name}`} onFocus={onFocus}>
        <button aria-label={copying ? `${copyLabel.replace(/^Copy /, "Copying ")}…` : copied ? "Copied" : copyLabel} title={copying ? "Copying…" : copied ? "Copied" : copyLabel} aria-busy={copying || undefined} disabled={copying} tabIndex={tabIndex} onClick={() => void copy()} type="button"><CodexIcon name={copied ? "check-compact" : "copy-compact"} size={16} /></button>
        {onDownload == null ? null : <button aria-label={downloading ? `Downloading ${artifact.name}` : `Download ${artifact.name}`} title={downloading ? "Downloading…" : downloaded ? "Download started" : "Download file"} aria-busy={downloading || undefined} disabled={downloading} tabIndex={tabIndex} onClick={() => void download()} type="button"><CodexIcon name={downloading ? "loading" : "download"} size={16} className={downloading ? "cw-files-spinning" : undefined} /></button>}
      </div>
    </div>
    {copyAction.error == null ? null : <p className="cw-artifact-row__error" role="alert">Couldn’t copy: {copyAction.error}</p>}
    {downloadAction.error == null ? null : <p className="cw-artifact-row__error" role="alert">Couldn’t download: {downloadAction.error}</p>}
    <span className="cw-files-sr-status" role="status">{[copying ? "Copying…" : copied ? `${savedReference ? "Artifact reference" : "File path"} copied` : "", downloading ? "Downloading…" : downloaded ? "Download started" : ""].filter(Boolean).join(" · ")}</span>
  </div>;
}
