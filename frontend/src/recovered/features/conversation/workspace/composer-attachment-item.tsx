import { useEffect, useId, useRef, useState, type RefObject } from "react";
import type { AttachmentMedia } from "../../../contracts/desktop-bridge";
import { attachmentBasename, formatAttachmentBytes, inferAttachmentKind, type AttachmentKind, type DraftAttachment } from "./model";
import { ComposerAttachmentIcon, type ComposerAttachmentIconName } from "./composer-attachment-icons";
import "./composer-attachment-item.css";

export interface ComposerAttachmentItemProps {
  readonly attachment: DraftAttachment;
  readonly disabled?: boolean;
  readonly scopeKey?: string;
  readonly resolveAttachmentMedia?: (source: string) => Promise<AttachmentMedia | null>;
  readonly onOpenAttachment?: (attachment: DraftAttachment, trigger: HTMLButtonElement) => void | Promise<void>;
  readonly onRemoveAttachment?: (attachment: DraftAttachment) => void | Promise<void>;
}

const MAX_THUMBNAIL_DATA_URL_LENGTH = 8 * 1024 * 1024;
const MAX_THUMBNAIL_PIXELS = 64 * 1024 * 1024;
const kindLabels: Record<AttachmentKind, string> = {
  image: "Image", video: "Video", audio: "Audio", pdf: "PDF", markdown: "Markdown",
  table: "Spreadsheet", json: "JSON", document: "Document", archive: "Archive", text: "Text file", file: "File",
};
const kindIcons: Record<AttachmentKind, ComposerAttachmentIconName> = {
  image: "image", video: "video", audio: "audio", pdf: "pdf", markdown: "text",
  table: "table", json: "code", document: "document", archive: "archive", text: "text", file: "file",
};

/** Only bounded raster bytes supplied by the staged-attachment owner become src. */
export function composerAttachmentThumbnailSource(media: AttachmentMedia | null): string | null {
  if (media?.kind !== "image" || media.dataUrl.length > MAX_THUMBNAIL_DATA_URL_LENGTH) return null;
  const { width, height } = media;
  if ((width != null && (!Number.isFinite(width) || width <= 0 || width > 32_768))
    || (height != null && (!Number.isFinite(height) || height <= 0 || height > 32_768))
    || (width != null && height != null && width * height > MAX_THUMBNAIL_PIXELS)) return null;
  return /^data:image\/(?:png|jpeg|jpg|webp|gif|avif|bmp|x-icon|vnd\.microsoft\.icon);base64,[A-Za-z0-9+/]+={0,2}$/iu.test(media.dataUrl) ? media.dataUrl : null;
}

function useAttachmentVisibility(ref: RefObject<HTMLDivElement | null>, enabled: boolean): boolean {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    if (ref.current == null || typeof IntersectionObserver === "undefined") { setVisible(true); return; }
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      setVisible(true); observer.disconnect();
    }, { rootMargin: "200px 0px" });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [enabled, ref]);
  return visible;
}

interface ThumbnailState {
  readonly source: string;
  readonly scopeKey: string | undefined;
  readonly resolver: ComposerAttachmentItemProps["resolveAttachmentMedia"];
  readonly state: "loading" | "ready" | "missing";
  readonly src: string | null;
}
interface OpenState {
  readonly source: string;
  readonly scopeKey: string | undefined;
  readonly state: "pending" | "failed";
}

/** Native _Mn/Xjn tiles and v0c thumbnails share staging, ownership and actions. */
export function ComposerAttachmentItem({ attachment, disabled = false, scopeKey, resolveAttachmentMedia, onOpenAttachment, onRemoveAttachment }: ComposerAttachmentItemProps) {
  const label = attachment.name || attachmentBasename(attachment.path);
  const kind = inferAttachmentKind({ mimeType: attachment.mimeType, fileName: label, urlOrPath: attachment.path });
  const descriptionId = useId(), statusId = useId();
  const ref = useRef<HTMLDivElement | null>(null);
  const visible = useAttachmentVisibility(ref, kind === "image" && resolveAttachmentMedia != null);
  const [thumbnail, setThumbnail] = useState<ThumbnailState | null>(null);
  const [openState, setOpenState] = useState<OpenState | null>(null);
  const operation = useRef(0);
  const pendingOperation = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    if (kind !== "image" || resolveAttachmentMedia == null || !visible) return;
    const request = { source: attachment.path, scopeKey, resolver: resolveAttachmentMedia };
    setThumbnail({ ...request, state: "loading", src: null });
    void Promise.resolve().then(() => active ? resolveAttachmentMedia(attachment.path) : null).then(media => {
      if (!active) return;
      const src = composerAttachmentThumbnailSource(media);
      setThumbnail({ ...request, state: src == null ? "missing" : "ready", src });
    }).catch(() => { if (active) setThumbnail({ ...request, state: "missing", src: null }); });
    return () => { active = false; };
  }, [attachment.path, kind, scopeKey, resolveAttachmentMedia, visible]);

  useEffect(() => {
    operation.current += 1;
    pendingOperation.current = null;
    return () => { operation.current += 1; pendingOperation.current = null; };
  }, [attachment.path, scopeKey]);

  const currentThumbnail = kind === "image" && thumbnail?.source === attachment.path && thumbnail.scopeKey === scopeKey
    && thumbnail.resolver === resolveAttachmentMedia ? thumbnail : null;
  const currentOpen = openState?.source === attachment.path && openState.scopeKey === scopeKey ? openState : null;
  const imageSource = currentThumbnail?.src ?? null;
  const loading = currentThumbnail?.state === "loading";
  const opening = currentOpen?.state === "pending";
  const description = `${kindLabels[kind]}${attachment.size == null ? "" : ` · ${formatAttachmentBytes(attachment.size)}`}`;
  const previewState = currentThumbnail?.state ?? "idle";
  const openError = currentOpen?.state === "failed";

  return <div aria-label={label} className="cw-composer-attachment" data-kind={kind} data-layout={imageSource == null ? "file" : "image"}
    data-preview-state={previewState} data-disabled={disabled || undefined} ref={ref} role="listitem" title={`${label} · ${description}`}>
    <span className="cw-composer-attachment__surface">
      {imageSource == null ? <><span aria-hidden="true" className="cw-composer-attachment__preview" data-loading={loading || undefined}>
        <ComposerAttachmentIcon name="preview-file" size={24} />
      </span><span className="cw-composer-attachment__filename"><ComposerAttachmentIcon name={kindIcons[kind]} size={16} />
        <span>{label}</span></span></> : <img alt={label} className="cw-composer-attachment__image" decoding="async" draggable={false} loading="lazy" referrerPolicy="no-referrer" src={imageSource} onError={() => {
          setThumbnail(current => current != null && current === currentThumbnail ? { ...current, state: "missing", src: null } : current);
        }} />}
      {onOpenAttachment == null ? null : <button aria-busy={opening || undefined} aria-describedby={openError ? `${descriptionId} ${statusId}` : descriptionId} aria-label={opening ? `Opening ${label}…` : `Open ${label}`}
        className="cw-composer-attachment__open" disabled={disabled || opening} onClick={event => {
          event.preventDefault(); event.stopPropagation();
          if (disabled || pendingOperation.current != null) return;
          const nextOperation = ++operation.current;
          pendingOperation.current = nextOperation;
          const trigger = event.currentTarget;
          const request = { source: attachment.path, scopeKey };
          setOpenState({ ...request, state: "pending" });
          void Promise.resolve().then(() => operation.current === nextOperation ? onOpenAttachment(attachment, trigger) : undefined).then(() => {
            if (operation.current === nextOperation) setOpenState(null);
          }, () => { if (operation.current === nextOperation) setOpenState({ ...request, state: "failed" }); })
            .finally(() => { if (pendingOperation.current === nextOperation) pendingOperation.current = null; });
        }} type="button" />}
    </span>
    {onRemoveAttachment == null ? null : <button aria-label={`Remove ${label}`} className="cw-composer-attachment__remove" disabled={disabled} onPointerDown={event => event.preventDefault()} onClick={event => {
      event.preventDefault(); event.stopPropagation();
      if (!disabled) void onRemoveAttachment(attachment);
    }} type="button"><ComposerAttachmentIcon name="close" size={12} /></button>}
    <span className="cw-composer-attachment__sr-only" id={descriptionId}>{description}</span>
    <span aria-live="polite" className="cw-composer-attachment__sr-only" id={statusId} role="status">{opening ? `Opening ${label}…` : openError ? `Could not open ${label}. Try again.` : ""}</span>
  </div>;
}
