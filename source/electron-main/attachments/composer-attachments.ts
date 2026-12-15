import { constants } from "node:fs";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import { basename, extname, join, relative, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { attachmentByteLimitForName, formatAttachmentTooLargeNotice } from "../../shared/media/attachment-limits.js";
import { AUDIO_MIME_FROM_EXTENSION, CLIENT_NATIVE_IMAGE_MIME_FROM_EXTENSION, IMAGE_MIME_FROM_EXTENSION, VIDEO_MIME_FROM_EXTENSION } from "../../shared/media/media-extensions.js";

const MAX_FILES = 6;
const MAX_BATCH_BYTES = 200 * 1024 * 1024;
const MAX_VISITED_ENTRIES = 512;
const MAX_FOLDER_DEPTH = 16;
const CAPTURE_SELECTION_TTL_MS = 5 * 60 * 1000;
const OMITTED_FOLDER_NAMES = new Set(["node_modules", ".git", ".hg", ".svn"]);

interface AttachmentFile { name: string; mimeType: string; bytes: Uint8Array }
interface AttachmentSelection { files: AttachmentFile[]; notices: string[] }
interface CaptureSource {
  id: string;
  name: string;
  thumbnail: { isEmpty(): boolean; toDataURL(): string; toPNG(): Buffer };
}
export interface ComposerAttachmentPorts {
  pickPaths(): Promise<readonly string[] | null>;
  getCaptureSources(options: { types: ("screen" | "window")[]; thumbnailSize: { width: number; height: number }; fetchWindowIcons: boolean }): Promise<readonly CaptureSource[]>;
}

function attachmentMimeType(name: string): string {
  const extension = extname(name).toLowerCase();
  return IMAGE_MIME_FROM_EXTENSION[extension] ?? CLIENT_NATIVE_IMAGE_MIME_FROM_EXTENSION[extension]
    ?? VIDEO_MIME_FROM_EXTENSION[extension] ?? AUDIO_MIME_FROM_EXTENSION[extension]
    ?? ({ ".pdf": "application/pdf", ".json": "application/json", ".csv": "text/csv", ".txt": "text/plain", ".md": "text/markdown", ".html": "text/html" } as Record<string, string>)[extension]
    ?? "application/octet-stream";
}

function boundedFilename(name: string): string {
  const flattened = name.replace(/[\\/\0]/g, "__");
  if (flattened.length <= 240) return flattened;
  const extension = extname(flattened).slice(0, 24);
  return `${flattened.slice(0, 220)}${extension}`;
}

/** Paths enter only from a native dialog. The renderer cannot request a path read. */
export function createComposerAttachmentService(ports: ComposerAttachmentPorts) {
  const captureSelections = new Map<string, { id: string; name: string; kind: "screen" | "window"; at: number }>();
  let picking = false;

  async function pickFilesAndFolders(maxFiles?: unknown): Promise<AttachmentSelection> {
    const limit = typeof maxFiles === "number" && Number.isFinite(maxFiles)
      ? Math.max(0, Math.min(MAX_FILES, Math.floor(maxFiles))) : MAX_FILES;
    if (limit === 0 || picking) return { files: [], notices: [] };
    picking = true;
    try {
      const selected = await ports.pickPaths();
      if (selected == null) return { files: [], notices: [] };
      const files: AttachmentFile[] = [];
      const notices = new Set<string>();
      const seenPaths = new Set<string>();
      const usedNames = new Set<string>();
      let totalBytes = 0;
      let visited = 0;

      const visit = async (path: string, label: string, root: string, depth: number): Promise<void> => {
        if (files.length >= limit) { notices.add(`Only ${limit} more ${limit === 1 ? "file can" : "files can"} be attached to this message.`); return; }
        if (++visited > MAX_VISITED_ENTRIES || depth > MAX_FOLDER_DEPTH) { notices.add("Some folder contents were skipped because the folder is too large or deeply nested."); return; }
        try {
          const info = await lstat(path);
          if (info.isSymbolicLink()) { notices.add("Symbolic links were skipped."); return; }
          const canonicalPath = await realpath(path);
          const inside = relative(root, canonicalPath);
          if (inside === ".." || inside.startsWith(`..${sep}`)) { notices.add("Files outside the selected folder were skipped."); return; }
          if (seenPaths.has(canonicalPath)) return;
          seenPaths.add(canonicalPath);
          if (info.isDirectory()) {
            const directory = await opendir(canonicalPath);
            for await (const entry of directory) {
              if (visited >= MAX_VISITED_ENTRIES) { notices.add("Some folder contents were skipped because the folder is too large."); break; }
              if (entry.name.startsWith(".") || OMITTED_FOLDER_NAMES.has(entry.name)) { visited += 1; notices.add("Hidden files and dependency folders were skipped."); continue; }
              await visit(join(canonicalPath, entry.name), join(label, entry.name), root, depth + 1);
              if (files.length >= limit || visited >= MAX_VISITED_ENTRIES) {
                notices.add(files.length >= limit ? `Folder selection is limited to ${limit} ${limit === 1 ? "file" : "files"} for this message.` : "Some folder contents were skipped because the folder is too large.");
                break;
              }
            }
            return;
          }
          if (!info.isFile()) { notices.add(`“${label}” is not a regular file.`); return; }
          const file = await open(canonicalPath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
          try {
            const current = await file.stat();
            const byteLimit = attachmentByteLimitForName(path);
            if (!current.isFile() || current.size === 0) { notices.add(`“${label}” is empty or unavailable.`); return; }
            if (current.size > byteLimit) { notices.add(formatAttachmentTooLargeNotice(label)); return; }
            if (totalBytes + current.size > MAX_BATCH_BYTES) { notices.add("Selected attachments exceed the 200 MB combined limit."); return; }
            // Read only the measured size plus one byte, even if the file grows.
            const bytes = Buffer.alloc(current.size + 1);
            let length = 0;
            while (length < bytes.length) {
              const read = await file.read(bytes, length, bytes.length - length, length);
              if (read.bytesRead === 0) break;
              length += read.bytesRead;
            }
            if (length !== current.size) { notices.add(`“${label}” changed while reading. Attach it again.`); return; }
            const originalName = boundedFilename(label);
            let name = originalName;
            let suffix = 1;
            while (usedNames.has(name)) name = `${++suffix}-${originalName}`;
            usedNames.add(name);
            files.push({ name, mimeType: attachmentMimeType(path), bytes: new Uint8Array(bytes.subarray(0, length)) });
            totalBytes += length;
          } finally { await file.close(); }
        } catch { notices.add(`Could not read “${label}”.`); }
      };
      for (const path of selected.slice(0, MAX_VISITED_ENTRIES)) {
        try {
          const root = await realpath(path);
          await visit(path, basename(path), root, 0);
        } catch { notices.add(`Could not read “${basename(path)}”.`); }
      }
      if (files.length === 0 && notices.size === 0 && selected.length > 0) notices.add("The selected folders contain no attachable files.");
      return { files, notices: [...notices] };
    } finally { picking = false; }
  }

  async function listCaptureSources(rawKind?: unknown) {
    const types: ("screen" | "window")[] = rawKind === "screen" || rawKind === "window" ? [rawKind] : ["screen", "window"];
    const sources = await ports.getCaptureSources({ types, thumbnailSize: { width: 320, height: 200 }, fetchWindowIcons: false });
    captureSelections.clear();
    return sources.slice(0, 40).filter(source => !source.thumbnail.isEmpty()).map(source => {
      const kind = source.id.startsWith("screen:") ? "screen" as const : "window" as const;
      const id = randomUUID();
      captureSelections.set(id, { id: source.id, name: source.name, kind, at: Date.now() });
      return { id, name: source.name, kind, thumbnailDataUrl: source.thumbnail.toDataURL() };
    });
  }

  async function captureSource(selectionId: unknown): Promise<AttachmentSelection> {
    const selection = typeof selectionId === "string" ? captureSelections.get(selectionId) : undefined;
    if (selection == null || Date.now() - selection.at > CAPTURE_SELECTION_TTL_MS) throw new Error("Choose a screen or app again before attaching a capture.");
    captureSelections.delete(selectionId as string);
    const sources = await ports.getCaptureSources({ types: [selection.kind], thumbnailSize: { width: 2048, height: 2048 }, fetchWindowIcons: false });
    const source = sources.find(item => item.id === selection.id);
    if (source == null || source.thumbnail.isEmpty()) throw new Error("The selected screen or app is no longer available. Choose it again.");
    const bytes = source.thumbnail.toPNG();
    if (bytes.length === 0 || bytes.length > attachmentByteLimitForName("capture.png")) throw new Error("The selected capture is empty or too large to attach.");
    return { files: [{ name: boundedFilename(`${selection.kind === "screen" ? "Screenshot" : "Appshot"}-${selection.name}-${Date.now()}.png`), mimeType: "image/png", bytes: new Uint8Array(bytes) }], notices: [] };
  }

  return {
    pickFilesAndFolders, listCaptureSources, captureSource,
    async dispatch(action: string, args?: unknown) {
      const request = typeof args === "object" && args != null ? args as Record<string, unknown> : {};
      if (action === "pickFilesAndFolders") return await pickFilesAndFolders(request.maxFiles);
      if (action === "listCaptureSources") return await listCaptureSources(request.kind);
      if (action === "captureSource") return await captureSource(request.id);
      throw new Error("Unknown composer attachment action.");
    },
  };
}
