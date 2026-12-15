import type { ConversationTranscriptEntry } from "../../recovered/features/conversation/workspace/model";
import { transcriptAttachmentsForEntry, type TranscriptAttachmentEntry } from "../../recovered/features/conversation/workspace/transcript-attachments";
import { createAttachmentFilesProvider, type AttachmentFileReaders, type AttachmentFilesProviderOwner } from "./draft-attachment-files";
import type { WorkspaceFilesProvider } from "./workspace-files";

export interface TranscriptAttachmentPreviewOwner {
  readonly scopeKey: string;
  filesFor(entryId: string, path: string): WorkspaceFilesProvider;
}

export interface TranscriptAttachmentPreviewOptions {
  readonly scopeKey: string;
  assertCurrent(): void;
  entriesFor(): readonly ConversationTranscriptEntry[];
  readersFor(entry: TranscriptAttachmentEntry): AttachmentFileReaders;
}

const MESSAGE_PROVIDER_OWNER: AttachmentFilesProviderOwner = {
  label: "Message attachment",
  pathError: "This file is not attached to the retained message.",
  listingError: "A message attachment has no folder listing.",
  bytesError: "The message returned an invalid file preview.",
};

/** A retained message ID and its actual attachment authorize each read, including pending sends. */
export function createTranscriptAttachmentPreviewOwner({ scopeKey, assertCurrent, entriesFor, readersFor }: TranscriptAttachmentPreviewOptions): TranscriptAttachmentPreviewOwner {
  const attachmentFor = (entryId: string, path: string) => {
    assertCurrent();
    const entry = entriesFor().find((candidate): candidate is TranscriptAttachmentEntry => candidate.id === entryId && (candidate.kind === "message" || candidate.kind === "send-message"));
    const attachment = entry == null ? undefined : transcriptAttachmentsForEntry(entry).find(item => item.path === path);
    if (entryId.length === 0 || path.length === 0 || entry == null || attachment == null) throw new Error("This file is no longer attached to this message.");
    return { entry, attachment };
  };
  return {
    scopeKey,
    filesFor(entryId, path) {
      const { attachment } = attachmentFor(entryId, path);
      const readers: AttachmentFileReaders = {
        readAttachmentText: target => readersFor(attachmentFor(entryId, path).entry).readAttachmentText(target),
        readAttachmentBytes: (target, maxBytes) => readersFor(attachmentFor(entryId, path).entry).readAttachmentBytes(target, maxBytes),
        resolveAttachmentMedia: target => readersFor(attachmentFor(entryId, path).entry).resolveAttachmentMedia(target),
      };
      return createAttachmentFilesProvider({ attachment, readers, scopeKey: JSON.stringify([scopeKey, entryId, path]),
        assertCurrent: () => { attachmentFor(entryId, path); }, owner: MESSAGE_PROVIDER_OWNER });
    },
  };
}
