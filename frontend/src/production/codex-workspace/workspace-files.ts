import type { AttachmentBytesResult, AttachmentMedia, AttachmentTextResult } from "../../recovered/contracts/desktop-bridge";
import { attachmentBasename, inferAttachmentKind, type AttachmentKind } from "../../recovered/features/conversation/workspace/model";

/** Paths are opaque identifiers supplied by the selected computer's bounded file API. */
export interface WorkspaceFileEntry {
  readonly path: string;
  readonly name: string;
  readonly kind: "file" | "directory";
  readonly size?: number | null;
  readonly modifiedAt?: number | null;
  readonly mimeType?: string | null;
  readonly reference?: string;
}

export interface WorkspaceDirectory {
  readonly rootPath: string;
  readonly path: string;
  readonly parentPath: string | null;
  readonly entries: readonly WorkspaceFileEntry[];
  readonly truncated?: boolean;
}

/** The caller binds every operation to one account, computer, and allowed workspace. */
export interface WorkspaceFilesProvider {
  readonly scopeKey: string;
  readonly label: string;
  listDirectory(path?: string): Promise<WorkspaceDirectory>;
  readText(path: string): Promise<AttachmentTextResult | null>;
  readBytes(path: string, maxBytes: number): Promise<AttachmentBytesResult | null>;
  resolveMedia(path: string): Promise<AttachmentMedia | null>;
  listArtifacts?(cursor?: string): Promise<WorkspaceArtifactsPage>;
}

export interface WorkspaceArtifactsPage {
  readonly items: readonly WorkspaceArtifact[];
  readonly nextCursor?: string;
}

export interface WorkspaceArtifact extends WorkspaceFileEntry {
  readonly kind: "file";
  readonly id: string;
  readonly agentId: string;
  readonly entryId: string;
  readonly timestampMs: number;
}

/** File metadata, including its owning message, determines a preview's revision. */
export function sameWorkspaceArtifact(left: WorkspaceArtifact, right: WorkspaceArtifact): boolean {
  return left.id === right.id && left.agentId === right.agentId && left.entryId === right.entryId
    && left.path === right.path && left.name === right.name && left.kind === right.kind
    && left.size === right.size && left.modifiedAt === right.modifiedAt
    && left.mimeType === right.mimeType && left.reference === right.reference
    && left.timestampMs === right.timestampMs;
}

/** Streaming prose must not replace file providers or restart an open preview. */
export function retainWorkspaceArtifacts(previous: readonly WorkspaceArtifact[], next: readonly WorkspaceArtifact[]): readonly WorkspaceArtifact[] {
  return previous.length === next.length && previous.every((artifact, index) => sameWorkspaceArtifact(artifact, next[index]!)) ? previous : next;
}

export function workspaceFileKind(file: WorkspaceFileEntry): AttachmentKind {
  return inferAttachmentKind({ fileName: file.name, urlOrPath: file.path, mimeType: file.mimeType ?? undefined });
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value != null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function finite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** Only durable attachment fields are projected; prompts and text links are never scanned. */
export function workspaceArtifactsFromEntries(agentId: string, entries: readonly unknown[]): WorkspaceArtifact[] {
  const artifacts: WorkspaceArtifact[] = [];
  const seen = new Set<string>();
  for (const value of entries) {
    const entry = record(value);
    if (entry == null || typeof entry.id !== "string") continue;
    const entryId = entry.id;
    const timestampMs = finite(entry.timestampMs) ?? 0;
    const add = (path: unknown, name?: unknown, mimeType?: unknown, size?: unknown) => {
      if (typeof path !== "string" || path.length === 0 || /^(?:praxa|sand):\/\/box(?:[/?#]|$)/.test(path)) return;
      const id = `${agentId}:${entryId}:${path}`;
      if (seen.has(id)) return;
      seen.add(id);
      const byteSize = finite(size);
      artifacts.push({ id, agentId, entryId, timestampMs, kind: "file", path,
        name: typeof name === "string" && name.trim() ? name : path.startsWith("data:") ? "Embedded image" : attachmentBasename(path),
        ...(typeof mimeType === "string" ? { mimeType } : {}),
        ...(byteSize == null ? {} : { size: byteSize }), modifiedAt: timestampMs });
    };
    if (entry.kind === "message") {
      if (Array.isArray(entry.attachments)) for (const valueAttachment of entry.attachments) {
        const attachment = record(valueAttachment);
        if (attachment != null) add(attachment.path, attachment.name, attachment.mimeType, attachment.size);
      }
      if (Array.isArray(entry.images)) for (const valueImage of entry.images) {
        const image = record(valueImage);
        if (image != null) add(image.url, image.alt, "image/*");
      }
    } else if (entry.kind === "send-message") {
      const message = record(entry.message);
      if (message?.type === "attachment") add(message.url, message.alt);
      if (message?.type === "text" && Array.isArray(message.images)) for (const valueImage of message.images) {
        const image = record(valueImage);
        if (image != null) add(image.url, image.alt, "image/*");
      }
    } else if (entry.kind === "user-attachment") {
      add(entry.file_path, entry.file_name, entry.mimeType, entry.byteSize);
    }
  }
  return artifacts.sort((left, right) => right.timestampMs - left.timestampMs);
}

export function workspaceFileError(error: unknown): string {
  return error instanceof Error ? error.message : typeof error === "string" ? error : "The file could not be opened.";
}
