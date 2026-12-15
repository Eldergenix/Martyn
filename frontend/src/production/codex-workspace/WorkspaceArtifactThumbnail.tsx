import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { AttachmentMedia } from "../../recovered/contracts/desktop-bridge";
import { CursorIcon } from "./CursorIcon";
import { workspaceFileKind, type WorkspaceArtifact } from "./workspace-files";
import type { WorkspacePreviewOwner } from "./workspace-preview-actions";
import "./WorkspaceArtifactThumbnail.css";

export interface WorkspaceArtifactThumbnailProps {
  /** The caller retains this exact account/session owner through async work. */
  owner: WorkspacePreviewOwner;
  artifact: WorkspaceArtifact;
  resolver?(artifact: WorkspaceArtifact): Promise<AttachmentMedia | null>;
  fallback: ReactNode;
  isVisible?: boolean;
  /** Fill the Files row envelope, or use the native compact summary preview. */
  variant?: "fill" | "preview";
}

interface ThumbnailRead {
  owner: WorkspacePreviewOwner;
  artifact: WorkspaceArtifact;
  resolver: WorkspaceArtifactThumbnailProps["resolver"];
  active: boolean;
}

interface ThumbnailResult {
  read: ThumbnailRead;
  status: "idle" | "loading" | "fallback" | "ready";
  src?: string;
}

function isCurrentRead(read: ThumbnailRead, current: ThumbnailRead): boolean {
  return read.active && read.owner.active && read === current;
}

/** Actual resolved media stays lazy and bound to one artifact/visible owner. */
export function WorkspaceArtifactThumbnail({ owner, artifact, resolver, fallback, isVisible = true, variant = "fill" }: WorkspaceArtifactThumbnailProps) {
  const host = useRef<HTMLSpanElement>(null);
  const read = useMemo<ThumbnailRead>(() => ({ owner, artifact, resolver, active: false }), [owner, artifact.id, artifact.agentId, artifact.entryId, artifact.path, artifact.reference, artifact.name, artifact.mimeType, artifact.size, artifact.modifiedAt, artifact.timestampMs, resolver, isVisible]);
  const renderedRead = useRef(read);
  renderedRead.current = read;
  const [result, setResult] = useState<ThumbnailResult>({ read, status: "idle" });
  const state: ThumbnailResult = isVisible && owner.active && result.read === read ? result : { read, status: "idle" };
  const image = workspaceFileKind(artifact) === "image";
  const compact = variant === "preview";

  useLayoutEffect(() => {
    read.active = isVisible;
    return () => { read.active = false; };
  }, [read, isVisible]);

  useEffect(() => {
    setResult({ read, status: "idle" });
    if (!isVisible || !image || read.resolver == null || host.current == null) return;
    let active = true;
    let requested = false;
    const current = () => active && isCurrentRead(read, renderedRead.current);
    const load = () => {
      if (!current() || requested) return;
      requested = true;
      setResult({ read, status: "loading" });
      void Promise.resolve().then(() => current() ? read.resolver!(read.artifact) : null).then((media) => {
        if (!current()) return;
        setResult(media?.kind === "image" ? { read, status: "loading", src: media.dataUrl } : { read, status: "fallback" });
      }).catch(() => { if (current()) setResult({ read, status: "fallback" }); });
    };
    const observer = new IntersectionObserver(([entry]) => {
      if (current() && entry?.isIntersecting) { observer.disconnect(); load(); }
    }, { rootMargin: "80px" });
    observer.observe(host.current);
    return () => { active = false; observer.disconnect(); };
  }, [read, image, isVisible]);

  const loading = state.status === "loading";
  const hasImage = state.src != null && state.status !== "fallback";
  const spinner = <CursorIcon name="refresh" size={14} className="cw-artifact-thumbnail__loading" />;
  return <span className={`cw-artifact-thumbnail${compact ? " cw-artifact-thumbnail--preview" : ""}`} ref={host} aria-busy={loading || undefined} title={state.status === "fallback" ? "Image preview unavailable" : undefined}>
    {hasImage ? <img key={state.src} alt="" src={state.src} draggable={false} hidden={!compact && state.status !== "ready"} decoding={compact ? "async" : undefined} loading={compact ? "lazy" : undefined} referrerPolicy="no-referrer" onLoad={() => setResult((current) => isCurrentRead(read, renderedRead.current) && current.read === read && current.src === state.src && current.status === "loading" ? { ...current, status: "ready" } : current)} onError={() => setResult((current) => isCurrentRead(read, renderedRead.current) && current.read === read && current.src === state.src && current.status === "loading" ? { read, status: "fallback" } : current)} /> : !compact && loading ? spinner : fallback}
    {!compact && hasImage && loading ? spinner : null}
    {loading ? <span className="cw-artifact-thumbnail__status">Loading image preview</span> : null}
  </span>;
}
