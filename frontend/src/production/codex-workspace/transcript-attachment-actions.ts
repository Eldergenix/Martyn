import type { TranscriptAttachmentActions } from "../../recovered/features/conversation/workspace/media-viewer";
import type { DraftAttachment } from "../../recovered/features/conversation/workspace/model";
import { transcriptAttachmentsForEntry, type TranscriptAttachmentEntry } from "../../recovered/features/conversation/workspace/transcript-attachments";
import type { TranscriptAttachmentPreviewOwner } from "./transcript-attachment-files";
import { downloadWorkspaceFile } from "./workspace-file-download";
import type { WorkspaceFilesProvider } from "./workspace-files";

/** Retain message-bound callbacks while unrelated response tokens stream. */
export function createTranscriptAttachmentActionsProvider({ owner, assertCurrent, onOpen }: {
  readonly owner: TranscriptAttachmentPreviewOwner;
  readonly assertCurrent: () => void;
  readonly onOpen?: (attachment: DraftAttachment, provider: WorkspaceFilesProvider, trigger: HTMLButtonElement) => void | Promise<void>;
}): (entry: TranscriptAttachmentEntry) => TranscriptAttachmentActions | undefined {
  const cached = new Map<string, TranscriptAttachmentActions>();
  return entry => {
    if (!transcriptAttachmentsForEntry(entry).length) return undefined;
    const existing = cached.get(entry.id);
    if (existing) { cached.delete(entry.id); cached.set(entry.id, existing); return existing; }
    const entryId = entry.id;
    const actions: TranscriptAttachmentActions = {
      resolveMedia: async path => owner.filesFor(entryId, path).resolveMedia(path),
      readAttachmentBytes: async (path, maxBytes) => owner.filesFor(entryId, path).readBytes(path, maxBytes),
      downloadAttachment: async path => {
        const provider = owner.filesFor(entryId, path);
        const file = (await provider.listDirectory()).entries[0];
        if (!file) throw new Error("This attachment is no longer available.");
        return downloadWorkspaceFile(provider, file, assertCurrent);
      },
      ...(onOpen ? { onOpenAttachment: (attachment: DraftAttachment, trigger: HTMLButtonElement) => {
        assertCurrent();
        return onOpen(attachment, owner.filesFor(entryId, attachment.path), trigger);
      } } : {}),
    };
    if (cached.size >= 256) cached.delete(cached.keys().next().value!);
    cached.set(entryId, actions);
    return actions;
  };
}
