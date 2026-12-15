import { useEffect, useId, useRef, useState } from "react";
import type { AttachmentMedia } from "../../../contracts/desktop-bridge";
import { ComposerAttachmentIcon } from "./composer-attachment-icons";
import { attachmentBasename, formatAttachmentBytes, inferAttachmentKind, type AttachmentKind, type DraftAttachment } from "./model";
import { SentAttachmentFileIcon, SentAttachmentLoadingIcon } from "./sent-attachment-icons";
import "./sent-user-attachment.css";

export type SentUserAttachmentLayout = "media" | "card" | "pill";
type MediaResolver = (source: string) => Promise<AttachmentMedia | null>;
type AttachmentOpen = (attachment: DraftAttachment, trigger: HTMLButtonElement) => void | Promise<void>;

// Native pn/oD displays imported document formats as thread cards; ordinary
// file references remain qjn pills. Media uses the separate ln thumbnail owner.
const importedDocumentExtensions = new Set(["csv", "docx", "ipynb", "pdf", "pptx", "tex", "tsv", "xlsm", "xlsx"]);

export function sentUserAttachmentLayout(attachment: DraftAttachment): SentUserAttachmentLayout {
  const kind = inferAttachmentKind({ mimeType: attachment.mimeType, fileName: attachment.name, urlOrPath: attachment.path });
  if (kind === "image" || kind === "video") return "media";
  const label = attachment.name || attachmentBasename(attachment.path);
  const extension = label.lastIndexOf(".");
  return extension > 0 && importedDocumentExtensions.has(label.slice(extension + 1).toLowerCase()) ? "card" : "pill";
}

interface MediaState {
  readonly path: string;
  readonly resolver: MediaResolver;
  readonly kind: AttachmentKind;
  readonly state: "loading" | "ready" | "failed";
  readonly media: AttachmentMedia | null;
}

export interface SentUserAttachmentItemProps {
  readonly attachment: DraftAttachment;
  readonly resolveMedia?: MediaResolver;
  readonly onOpenMedia?: (trigger: HTMLButtonElement) => void;
  readonly onOpenPdf?: (trigger: HTMLButtonElement) => void;
  readonly onOpenAttachment?: AttachmentOpen;
}

/** Native sent-user surfaces, with preview authority supplied by the gallery. */
export function SentUserAttachmentItem({ attachment, resolveMedia, onOpenMedia, onOpenPdf, onOpenAttachment }: SentUserAttachmentItemProps) {
  const label = attachment.name || attachmentBasename(attachment.path);
  const kind = inferAttachmentKind({ mimeType: attachment.mimeType, fileName: label, urlOrPath: attachment.path });
  const layout = sentUserAttachmentLayout(attachment);
  const [mediaState, setMediaState] = useState<MediaState | null>(null);
  const [openState, setOpenState] = useState<{ readonly path: string; readonly owner: AttachmentOpen; readonly state: "pending" | "failed" } | null>(null);
  const operation = useRef(0);
  const pending = useRef<number | null>(null);
  const descriptionId = useId(), statusId = useId();

  useEffect(() => {
    let active = true;
    if (resolveMedia == null || (kind !== "image" && kind !== "video" && kind !== "audio")) return;
    const request = { path: attachment.path, resolver: resolveMedia, kind };
    setMediaState({ ...request, state: "loading", media: null });
    void Promise.resolve().then(() => active ? resolveMedia(attachment.path) : null).then(media => {
      if (!active) return;
      setMediaState({ ...request, state: media?.kind === kind ? "ready" : "failed", media: media?.kind === kind ? media : null });
    }).catch(() => { if (active) setMediaState({ ...request, state: "failed", media: null }); });
    return () => { active = false; };
  }, [attachment.path, kind, resolveMedia]);

  useEffect(() => {
    operation.current += 1;
    pending.current = null;
    return () => { operation.current += 1; pending.current = null; };
  }, [attachment.path, onOpenAttachment]);

  const currentMedia = mediaState?.path === attachment.path && mediaState.resolver === resolveMedia && mediaState.kind === kind ? mediaState : null;
  const media = currentMedia?.media ?? null;
  const currentOpen = openState?.path === attachment.path && openState.owner === onOpenAttachment ? openState : null;
  const opening = currentOpen?.state === "pending";
  const openFailed = currentOpen?.state === "failed";
  const loading = (resolveMedia != null && currentMedia == null) || currentMedia?.state === "loading";
  const extensionIndex = label.lastIndexOf(".");
  const subtitle = extensionIndex > 0 && extensionIndex < label.length - 1 ? label.slice(extensionIndex + 1).toUpperCase() : "File";
  const description = `${label} · ${subtitle}${attachment.size == null ? "" : ` · ${formatAttachmentBytes(attachment.size)}`}`;

  function failMedia() {
    setMediaState(current => current === currentMedia && current != null ? { ...current, state: "failed", media: null } : current);
  }

  if (layout === "media") {
    const content = media?.kind === "image"
      ? <img alt={label} className="sand-user-attachment__image" decoding="async" draggable={false} onError={failMedia} referrerPolicy="no-referrer" src={media.dataUrl} />
      : media?.kind === "video"
        ? <><video aria-label={label} className="sand-user-attachment__image" muted onError={failMedia} playsInline preload="metadata" src={media.src} /><span aria-hidden="true" className="sand-user-attachment__video-glyph"><ComposerAttachmentIcon name="video" size={16} /></span></>
        : <span aria-hidden="true" className="sand-user-attachment__media-placeholder">{loading ? <SentAttachmentLoadingIcon size={16} /> : <ComposerAttachmentIcon name={kind === "video" ? "video" : "image"} size={16} />}</span>;
    if (currentMedia?.state === "failed") return <span aria-label={`${label}: ${kind === "image" ? "Image" : "Video"} failed to load`} className="sand-user-attachment sand-user-attachment--media" data-preview-state="failed" role="img">Failed</span>;
    const props = { className: "sand-user-attachment sand-user-attachment--media", "data-preview-state": loading ? "loading" : media == null ? "unavailable" : "ready", title: label };
    return media == null || onOpenMedia == null
      ? <span {...props} aria-label={`${label}${loading ? ": Loading preview" : media == null ? ": Preview unavailable" : ""}`} aria-busy={loading || undefined} role={loading ? "status" : "img"}>{content}</span>
      : <button {...props} aria-label={`Open ${label}`} onClick={event => onOpenMedia(event.currentTarget)} type="button">{content}</button>;
  }

  const canOpen = (kind === "pdf" && onOpenPdf != null) || onOpenAttachment != null;
  const content = <><span aria-hidden="true" className="sand-user-attachment__file-icon"><SentAttachmentFileIcon attachment={attachment} size={layout === "card" ? 24 : 14} /></span>
    <span className="sand-user-attachment__file-label"><span className="sand-user-attachment__title">{label}</span>
      {layout === "card" ? <span className="sand-user-attachment__subtitle"><span className="sand-user-attachment__extension">{subtitle}</span>{canOpen ? <span className="sand-user-attachment__open-hint">Open file</span> : null}</span> : null}</span></>;
  const props = { className: `sand-user-attachment sand-user-attachment--${layout}`, "data-kind": kind, title: description };

  return <span className="sand-user-attachment-item">
    {canOpen ? <button {...props} aria-label={opening ? `Opening ${label}…` : `Open ${label}`} aria-busy={opening || undefined} aria-describedby={openFailed ? `${descriptionId} ${statusId}` : descriptionId} disabled={opening} onClick={event => {
      event.preventDefault(); event.stopPropagation();
      if (pending.current != null) return;
      const trigger = event.currentTarget;
      if (onOpenAttachment == null) {
        if (kind === "pdf" && onOpenPdf != null) onOpenPdf(trigger);
        return;
      }
      const owner = onOpenAttachment, request = ++operation.current;
      pending.current = request;
      setOpenState({ path: attachment.path, owner, state: "pending" });
      void Promise.resolve().then(() => operation.current === request ? owner(attachment, trigger) : undefined).then(() => {
        if (operation.current === request) setOpenState(null);
      }).catch(() => { if (operation.current === request) setOpenState({ path: attachment.path, owner, state: "failed" }); })
        .finally(() => { if (pending.current === request) pending.current = null; });
    }} type="button">{content}</button> : <span {...props} aria-label={description}>{content}</span>}
    {media?.kind === "audio" ? <audio aria-label={label} className="sand-user-attachment__audio" controls onError={failMedia} preload="metadata" src={media.src} /> : null}
    <span className="sand-user-attachment__sr-only" id={descriptionId}>{description}</span>
    <span aria-live="polite" className="sand-user-attachment__sr-only" id={statusId} role="status">{opening ? `Opening ${label}…` : openFailed ? `Could not open ${label}. Try again.` : ""}</span>
  </span>;
}
