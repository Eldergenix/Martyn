import { useId, useMemo } from "react";
import type { AttachmentCardProjection } from "../attachment-data";
import { projectLeafEntry, useTranscriptCardLeafProviders, type TranscriptCardLeafProps } from "./shared";
import { TranscriptAttachmentGallery, type MediaResolver } from "../../../workspace/media-viewer";
import { attachmentBasename } from "../../../workspace/model";
import LinkCardView from "./link-card";

// @evidence src/app/dist/renderer/assets/view-BKPMMMAd.js#byteOffset=1242 (box card state projection)
// @evidence src/app/dist/renderer/assets/view-BKPMMMAd.js#byteOffset=4426 (attachment URL classification and card branches)
// @evidence src/app/dist/renderer/assets/view-BKPMMMAd.js#byteOffset=5253 (box status and screenshot presentation)
// @evidence src/app/dist/renderer/assets/view-BKPMMMAd.js#byteOffset=5829 (media branch receives adjacency/timestamp and uses the shared media shell)
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=4546989 (image/video extension classification)
// @evidence src/app/dist/renderer/assets/view-BKPMMMAd.js#SHA256=3de209b62671d33a486a008fa23d53f069bd77123bba36b9206b9d237bdf9706

const BOX_STATUS: Record<string, { label: string; tone: "done" | "muted" }> = {
  handed_back: { label: "Done", tone: "done" },
  replied: { label: "Answered", tone: "done" },
  dismissed: { label: "Skipped", tone: "muted" },
  closed: { label: "Closed", tone: "muted" },
};

function BoxAttachment({ projection }: { projection: Extract<AttachmentCardProjection, { kind: "box" }> }) {
  const titleId = useId();
  const resolution = projection.resolution ?? (projection.requestId == null ? "none" : "closed");
  const status = BOX_STATUS[resolution] ?? { label: "Status unavailable", tone: "muted" as const };
  const instruction = projection.instruction?.trim();
  const request = projection.request?.trim();
  const hasRequest = request != null && request.length > 0 && request !== instruction;
  return <article aria-labelledby={titleId} className="sand-box-card sand-78zum5 sand-dt5ytf sand-1v2ro7d sand-5c4s84 sand-193iq5w sand-c7ga6q sand-gqmno8 sand-dpxx8g sand-1heor9g" data-tone={status.tone}>
    <div className="sand-box-card__header sand-78zum5 sand-1cy8zhl sand-167g77z sand-h8yej3 sand-euugli"><h2 className="sand-box-card__title sand-dj266r sand-1yf7rl7 sand-at24cr sand-j3b58b sand-1iyjqo2 sand-s83m0k sand-dl72j9 sand-euugli sand-1wd3ewq sand-b3r6kr sand-lyipyv sand-uxw1ft" id={titleId}>Computer</h2><span className="sand-box-card__badge sand-3nfvp2 sand-6s0dn4 sand-17d4w8g sand-2lah0s sand-1nn3v0j sand-y13l1i sand-1120s5i sand-163pfp sand-149ho13" data-tone={status.tone}><span aria-hidden="true" className={`sand-1v4s8kt sand-ols6we sand-149ho13 sand-2lah0s ${status.tone === "done" ? "sand-1h27yg5" : "sand-xa9ouo"}`} />{status.label}</span></div>
    <div className="sand-box-card__heading">{instruction == null || instruction.length === 0 ? <span className="sand-box-card__subtitle">Linux desktop</span> : <><span className="sand-box-card__instruction">{instruction}</span>{hasRequest ? <span className="sand-box-card__request">{request}</span> : null}</>}</div>
    <div className="sand-box-card__frame sand-1n2onr6 sand-h8yej3 sand-o004bd sand-ur7f20 sand-b3r6kr sand-1ua6jya sand-78zum5 sand-6s0dn4 sand-l56j7k sand-4b2ntj sand-egtswm" data-tone={status.tone}>{projection.screenshotDataUrl == null ? <span aria-hidden="true" className="sand-box-card__placeholder sand-4b2ntj sand-1ks1olk" data-icon-name="device-desktop" data-size="lg" /> : <img alt="" aria-hidden className="sand-box-card__image sand-h8yej3 sand-5yr21d sand-l1xv1r sand-1lliihq" draggable={false} src={projection.screenshotDataUrl} />}</div>
  </article>;
}

function AgentAttachment({ projection, adjacency, resolveMedia, attachmentActions }: { projection: Extract<AttachmentCardProjection, { kind: "media" | "file" }>; adjacency?: TranscriptCardLeafProps["adjacency"]; resolveMedia: MediaResolver; attachmentActions?: TranscriptCardLeafProps["attachmentActions"] }) {
  const alt = projection.kind === "media" ? projection.alt : undefined;
  const attachments = useMemo(() => [{ path: projection.url, name: attachmentBasename(projection.url), alt, timestampMs: projection.timestampMs }], [projection.url, alt, projection.timestampMs]);
  const gallery = <TranscriptAttachmentGallery attachments={attachments} {...attachmentActions} resolveMedia={resolveMedia} role="assistant" />;
  return projection.kind === "file" ? gallery : <div aria-label="Agent attachment" className="sand-attachment sand-zt30nv sand-78zum5 sand-dt5ytf sand-167g77z sand-qz0629 sand-ixl9f9 sand-1717udv sand-c342km sand-ng3xce sand-jbqb8w" data-group-start={adjacency?.isGroupStart || undefined} data-image={true} role="group">{gallery}</div>;
}

export function AttachmentTranscriptCard(props: TranscriptCardLeafProps) {
  const entry = projectLeafEntry(props.entry);
  const providers = useTranscriptCardLeafProviders();
  const adapter = providers?.attachments ?? null;
  if (entry == null || entry.message.type !== "attachment" || adapter == null) return null;
  const projection = adapter.project(entry);
  if (projection == null) return null;
  if (projection.kind === "legacy-link") {
    const urlCards = providers?.urlCards;
    return urlCards == null ? null : <LinkCardView provider={urlCards} url={projection.url} whenUnavailable="url-card" />;
  }
  if (projection.kind === "box") return <BoxAttachment projection={projection} />;
  return <AgentAttachment key={JSON.stringify([providers?.scope.accountSlot, providers?.scope.agentId, entry.id, projection.url])} adjacency={props.adjacency} attachmentActions={props.attachmentActions} projection={projection} resolveMedia={props.attachmentActions?.resolveMedia ?? adapter.resolveMedia} />;
}

export default AttachmentTranscriptCard;
