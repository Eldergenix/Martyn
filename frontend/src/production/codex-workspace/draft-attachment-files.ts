import type { AttachmentMedia, DesktopBridge } from "../../recovered/contracts/desktop-bridge";
import type { DraftAttachment } from "../../recovered/features/conversation/workspace/model";
import type { WorkspaceFileEntry, WorkspaceFilesProvider } from "./workspace-files";

export type AttachmentFileReaders = Pick<DesktopBridge, "readAttachmentText" | "readAttachmentBytes" | "resolveAttachmentMedia">;
const PREVIEW_BYTE_CAP = 25 * 1024 * 1024;

export interface AttachmentFilesProviderOwner {
  readonly label: string;
  readonly pathError: string;
  readonly listingError: string;
  readonly bytesError: string;
}

const DRAFT_PROVIDER_OWNER: AttachmentFilesProviderOwner = {
  label: "Draft attachment",
  pathError: "This file is not attached to the current draft.",
  listingError: "A draft attachment has no folder listing.",
  bytesError: "The draft returned an invalid file preview.",
};

export interface DraftAttachmentPreviewOwner {
  readonly scopeKey: string;
  resolveMedia(path: string): Promise<AttachmentMedia | null>;
  filesFor(path: string): WorkspaceFilesProvider;
}

/** The composer supplies its live draft; a reference or another chat cannot supply a path. */
export function createDraftAttachmentPreviewOwner({ scopeKey, readers, assertCurrent, attachmentsFor }: {
  scopeKey: string; readers: AttachmentFileReaders; assertCurrent(): void; attachmentsFor(): readonly DraftAttachment[];
}): DraftAttachmentPreviewOwner {
  const attachmentFor = (path: string) => {
    assertCurrent();
    const attachment = attachmentsFor().find(item => item.path === path);
    if (attachment == null) throw new Error("This file is no longer attached to the draft.");
    return attachment;
  };
  return {
    scopeKey,
    async resolveMedia(path) {
      attachmentFor(path);
      const media = await readers.resolveAttachmentMedia(path);
      attachmentFor(path);
      return media;
    },
    filesFor(path) {
      return createDraftAttachmentFilesProvider({ attachment: attachmentFor(path), scopeKey: JSON.stringify([scopeKey, path]), readers,
        assertCurrent: () => { attachmentFor(path); } });
    },
  };
}

export function draftAttachmentFile(attachment: DraftAttachment): WorkspaceFileEntry {
  return { kind: "file", path: attachment.path, name: attachment.name,
    ...(attachment.size === undefined ? {} : { size: attachment.size }),
    ...(attachment.mimeType === undefined ? {} : { mimeType: attachment.mimeType }) };
}

/** One retained draft attachment, with its original owner checked before and after every read. */
export function createDraftAttachmentFilesProvider(options: {
  attachment: DraftAttachment; scopeKey: string; readers: AttachmentFileReaders; assertCurrent(): void;
}): WorkspaceFilesProvider {
  return createAttachmentFilesProvider({ ...options, owner: DRAFT_PROVIDER_OWNER });
}

/** One retained attachment. The caller supplies its live owner fence and scoped readers. */
export function createAttachmentFilesProvider({ attachment, scopeKey, readers, assertCurrent, owner }: {
  attachment: DraftAttachment; scopeKey: string; readers: AttachmentFileReaders; assertCurrent(): void; owner: AttachmentFilesProviderOwner;
}): WorkspaceFilesProvider {
  const file = draftAttachmentFile({ ...attachment });
  const assertPath = (path: string) => {
    assertCurrent();
    if (path !== file.path) throw new Error(owner.pathError);
  };
  return {
    scopeKey, label: owner.label,
    async listDirectory(path) {
      assertCurrent();
      if (path !== undefined && path !== "") throw new Error(owner.listingError);
      return { rootPath: "", path: "", parentPath: null, entries: [{ ...file }] };
    },
    async readText(path) {
      assertPath(path);
      const value = await readers.readAttachmentText(path);
      assertPath(path);
      return value;
    },
    async readBytes(path, maxBytes) {
      assertPath(path);
      if (!Number.isFinite(maxBytes) || maxBytes < 1) throw new Error("The file preview limit is invalid.");
      const limit = Math.min(PREVIEW_BYTE_CAP, Math.floor(maxBytes));
      const value = await readers.readAttachmentBytes(path, limit);
      assertPath(path);
      if (value?.kind === "bytes" && (!(value.bytes instanceof Uint8Array) || value.bytes.byteLength > limit)) throw new Error(owner.bytesError);
      return value;
    },
    async resolveMedia(path) {
      assertPath(path);
      const value = await readers.resolveAttachmentMedia(path);
      assertPath(path);
      return value;
    },
  };
}
