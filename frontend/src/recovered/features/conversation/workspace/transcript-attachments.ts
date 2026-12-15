import { projectAttachmentCardEntry } from "../cards/transcript-card/attachment-data";
import type { TranscriptCardEntry } from "../cards/transcript-card/protocol";
import { attachmentBasename, type DraftAttachment, type TranscriptMessage } from "./model";

export type TranscriptAttachmentEntry = TranscriptMessage | TranscriptCardEntry;

/** Actual files on a retained entry; computer cards and link cards carry no file authority. */
export function transcriptAttachmentsForEntry(entry: TranscriptAttachmentEntry): readonly DraftAttachment[] {
  if (entry.kind === "message") return entry.attachments ?? [];
  const projection = projectAttachmentCardEntry(entry);
  if (projection == null || (projection.kind !== "file" && projection.kind !== "media") || projection.url.trim().length === 0) return [];
  return [{ path: projection.url, name: attachmentBasename(projection.url) }];
}
