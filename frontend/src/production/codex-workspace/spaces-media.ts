import type { AttachmentMedia } from "../../recovered/contracts/desktop-bridge";
import type { CommandPaletteFile } from "../command-palette-search-provider";
import type { ProductionCoordinatorClient } from "../coordinator-client";
import { createAttachmentFilesProvider, type AttachmentFileReaders } from "./draft-attachment-files";
import { isPraxaArtifactPath } from "./praxa-workspace-artifacts";
import { spaceFileKey } from "./spaces-model";
import { sameWorkspaceArtifact, workspaceArtifactsFromEntries, workspaceFileKind, type WorkspaceArtifact, type WorkspaceArtifactsPage, type WorkspaceFilesProvider } from "./workspace-files";

export type SpacesMediaOrigin = "generated" | "upload" | "unknown";
export type SpacesMediaSource = CommandPaletteFile | WorkspaceArtifact;
export interface SpacesMediaItem {
  readonly artifact: WorkspaceArtifact;
  /** Assistant-provided attachments are creations; user attachments are uploads. */
  readonly origin: SpacesMediaOrigin;
}
export interface SpacesMediaAdapterOptions {
  readonly accountKey: string;
  readonly client: Pick<ProductionCoordinatorClient, "call"> | null;
  readonly artifactsFor: () => readonly WorkspaceArtifact[];
  readonly entriesFor: (agentId: string) => readonly unknown[];
  readonly readersFor: (agentId: string) => AttachmentFileReaders;
  readonly assertCurrent: () => void;
  readonly listArtifactsFor?: (agentId: string, cursor?: string) => Promise<WorkspaceArtifactsPage>;
}
export interface SpacesMediaFilesPage {
  readonly artifacts: readonly WorkspaceArtifact[];
  /** An account-bound cursor understood only by this adapter. */
  readonly nextCursor?: string;
  readonly error?: string;
}
export interface SpacesMediaAdapter {
  resolve(source: SpacesMediaSource): Promise<SpacesMediaItem | null>;
  resolveMedia(source: SpacesMediaSource): Promise<AttachmentMedia | null>;
  filesFor(source: SpacesMediaSource): Promise<WorkspaceFilesProvider | null>;
  loadFiles(agentIds: readonly string[], cursor?: string): Promise<SpacesMediaFilesPage>;
  dispose(): void;
}

const TRANSCRIPT_LIMIT = 500;
const AGENT_CACHE_LIMIT = 64;
const METADATA_TTL = 60_000;
const MEDIA_CACHE_LIMIT = 48;
const MEDIA_CACHE_CHAR_LIMIT = 24 * 1024 * 1024;
const FILES_CHAT_BATCH = 6;
const FILES_CONCURRENCY = 3;

interface FilesJob { agentId: string; cursor?: string; seenCursors: readonly string[] }
interface FilesCursor {
  agentIdsKey: string;
  jobs: readonly FilesJob[];
  promise?: Promise<SpacesMediaFilesPage>;
}

/** The caller supplies one current account's inventory. Search dimensions win on duplicate files. */
export function mergeSpacesMediaFiles(files: readonly CommandPaletteFile[], artifacts: readonly WorkspaceArtifact[]): CommandPaletteFile[] {
  const merged = new Map<string, CommandPaletteFile>();
  for (const file of files) if (!merged.has(spaceFileKey(file))) merged.set(spaceFileKey(file), file);
  for (const artifact of artifacts) {
    if (!artifact.agentId || !artifact.entryId || !artifact.name || !Number.isFinite(artifact.timestampMs)) continue;
    const basename = artifact.name.split(/[\\/]/).at(-1) ?? artifact.name;
    const dot = basename.lastIndexOf(".");
    const file: CommandPaletteFile = {
      agentId: artifact.agentId, entryId: artifact.entryId, fileName: artifact.name,
      ext: dot > 0 ? basename.slice(dot).toLowerCase() : "",
      mime: artifact.mimeType ?? null, kind: workspaceFileKind(artifact), timestampMs: artifact.timestampMs,
      width: null, height: null,
    };
    const key = spaceFileKey(file);
    if (!merged.has(key)) merged.set(key, file);
  }
  return [...merged.values()];
}

function record(value: unknown): Record<string, unknown> | null {
  return value != null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function spacesMediaOriginFromEntry(value: unknown): SpacesMediaOrigin {
  const entry = record(value);
  if (entry?.kind === "user-attachment" || entry?.kind === "message" && entry.role === "user") return "upload";
  if (entry?.kind === "send-message" || entry?.kind === "message" && entry.role === "assistant") return "generated";
  return "unknown";
}

function itemsFromEntries(agentId: string, entries: readonly unknown[]): SpacesMediaItem[] {
  return entries.flatMap(value => {
    const entry = record(value);
    const message = record(entry?.message);
    const origin = spacesMediaOriginFromEntry(entry);
    return workspaceArtifactsFromEntries(agentId, [value]).map(artifact => ({
      artifact: entry?.kind === "send-message" && message?.type === "attachment" && typeof message.file_name === "string" && message.file_name.trim()
        ? { ...artifact, name: message.file_name } : artifact,
      origin,
    }));
  });
}

function matches(source: SpacesMediaSource, artifact: WorkspaceArtifact): boolean {
  if (source.agentId !== artifact.agentId || source.entryId !== artifact.entryId) return false;
  if ("path" in source) return sameWorkspaceArtifact(source, artifact);
  return artifact.name === source.fileName || artifact.path.split(/[\\/]/).at(-1) === source.fileName;
}

function itemFor(source: SpacesMediaSource, items: readonly SpacesMediaItem[]): SpacesMediaItem | null {
  return items.find(item => matches(source, item.artifact)) ?? null;
}

/** Search results never supply a path. Resolve it from retained, account-owned attachment metadata. */
export function createSpacesMediaAdapter(options: SpacesMediaAdapterOptions): SpacesMediaAdapter {
  let disposed = false;
  let mediaChars = 0;
  const controller = new AbortController();
  const agentCache = new Map<string, { expiresAt: number; promise: Promise<readonly SpacesMediaItem[]> }>();
  const mediaCache = new Map<string, { promise: Promise<AttachmentMedia | null>; chars: number }>();
  const canonicalArtifacts = new Map<string, WorkspaceArtifact>();
  const filesCursors = new Map<string, FilesCursor>();
  const firstFilePages = new Map<string, Promise<SpacesMediaFilesPage>>();
  const assertCurrent = () => {
    if (disposed) throw new Error("This Spaces library is no longer open.");
    options.assertCurrent();
  };
  const liveItems = (agentId: string) => itemsFromEntries(agentId, options.entriesFor(agentId));
  const retainedArtifacts = () => [...options.artifactsFor(), ...canonicalArtifacts.values()];
  const liveArtifact = (source: SpacesMediaSource) => retainedArtifacts().find(artifact => matches(source, artifact));

  const loadFilePage = async (cursor: FilesCursor): Promise<SpacesMediaFilesPage> => {
    assertCurrent();
    const batch = cursor.jobs.slice(0, FILES_CHAT_BATCH);
    const remaining = cursor.jobs.slice(FILES_CHAT_BATCH);
    const pages: WorkspaceArtifactsPage[] = Array.from({ length: batch.length }, () => ({ items: [] }));
    const failures: string[] = [];
    const failedJobs = new Set<number>();
    let index = 0;
    const worker = async () => {
      while (index < batch.length) {
        const pageIndex = index++, job = batch[pageIndex]!;
        assertCurrent();
        try {
          const page = await options.listArtifactsFor!(job.agentId, job.cursor);
          assertCurrent();
          if (!page || !Array.isArray(page.items) || page.items.length > 50
            || page.nextCursor !== undefined && (typeof page.nextCursor !== "string" || !page.nextCursor || page.nextCursor.length > 512)) throw new Error("The file library returned an invalid page.");
          for (const artifact of page.items) {
            if (!artifact || artifact.kind !== "file" || artifact.agentId !== job.agentId || typeof artifact.id !== "string"
              || artifact.path !== `praxa-artifact:${artifact.id}` || !isPraxaArtifactPath(artifact.path)
              || typeof artifact.entryId !== "string" || !artifact.entryId || typeof artifact.name !== "string" || !artifact.name
              || !Number.isFinite(artifact.timestampMs) || typeof artifact.mimeType !== "string"
              || typeof artifact.size !== "number" || !Number.isSafeInteger(artifact.size) || artifact.size < 0) throw new Error("The file library returned an artifact with an invalid owner or metadata.");
          }
          if (page.nextCursor && (page.nextCursor === job.cursor || job.seenCursors.includes(page.nextCursor))) throw new Error("The file library repeated a page cursor.");
          // Validate the complete page before retaining any item from it.
          for (const artifact of page.items) canonicalArtifacts.set(JSON.stringify([artifact.agentId, artifact.id]), artifact);
          pages[pageIndex] = page;
        } catch (error) {
          assertCurrent();
          // Unsupported local runtimes keep their already-retained attachments.
          const code = record(error)?.code;
          if (code !== "source/capability-unavailable" && code !== "unknown-method") {
            failures.push(error instanceof Error ? error.message : "Some saved files could not be loaded.");
            failedJobs.add(pageIndex);
          }
          pages[pageIndex] = { items: options.artifactsFor().filter(artifact => artifact.agentId === job.agentId) };
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(FILES_CONCURRENCY, batch.length) }, worker));
    assertCurrent();
    for (let pageIndex = 0; pageIndex < pages.length; pageIndex += 1) {
      const nextCursor = pages[pageIndex]?.nextCursor;
      if (nextCursor) {
        const job = batch[pageIndex]!;
        remaining.push({ agentId: job.agentId, cursor: nextCursor, seenCursors: [...job.seenCursors, nextCursor] });
      }
      // A failed page advances only when the user explicitly requests the next
      // batch (Retry). The hook never follows a continuation automatically.
      if (failedJobs.has(pageIndex)) remaining.push(batch[pageIndex]!);
    }
    const uniqueRemaining = [...new Map(remaining.map(job => [JSON.stringify([job.agentId, job.cursor ?? null]), job])).values()];
    const nextCursor = uniqueRemaining.length ? crypto.randomUUID() : undefined;
    if (nextCursor) {
      filesCursors.set(nextCursor, { agentIdsKey: cursor.agentIdsKey, jobs: uniqueRemaining });
      while (filesCursors.size > 64) filesCursors.delete(filesCursors.keys().next().value!);
    }
    return { artifacts: pages.flatMap(page => page.items), ...(nextCursor ? { nextCursor } : {}),
      ...(failures.length ? { error: [...new Set(failures)].join(" ") } : {}) };
  };

  const loadFiles = async (agentIds: readonly string[], cursor?: string): Promise<SpacesMediaFilesPage> => {
    assertCurrent();
    const ids = [...new Set(agentIds.filter(id => typeof id === "string" && id.length > 0))];
    const agentIdsKey = JSON.stringify([...ids].sort());
    if (!options.listArtifactsFor) return { artifacts: retainedArtifacts().filter(artifact => ids.includes(artifact.agentId)) };
    if (cursor) {
      const retained = filesCursors.get(cursor);
      if (!retained || retained.agentIdsKey !== agentIdsKey) throw new Error("This file list changed. Reopen Spaces to refresh it.");
      const page = await (retained.promise ??= loadFilePage(retained));
      assertCurrent();
      return page;
    }
    let pending = firstFilePages.get(agentIdsKey);
    if (!pending) {
      pending = loadFilePage({ agentIdsKey, jobs: ids.map(agentId => ({ agentId, seenCursors: [] })) });
      firstFilePages.set(agentIdsKey, pending);
    }
    try { const page = await pending; assertCurrent(); return page; }
    finally { if (firstFilePages.get(agentIdsKey) === pending) firstFilePages.delete(agentIdsKey); }
  };

  // All visible results from one chat share one bounded read. Retain only file
  // metadata, never the transcript text, and never walk an entire chat history.
  const savedItems = (agentId: string): Promise<readonly SpacesMediaItem[]> => {
    assertCurrent();
    const cached = agentCache.get(agentId);
    if (cached && cached.expiresAt > Date.now()) {
      agentCache.delete(agentId); agentCache.set(agentId, cached);
      return cached.promise;
    }
    if (!options.client) return Promise.resolve([]);
    const slot = { expiresAt: Date.now() + METADATA_TTL, promise: Promise.resolve<readonly SpacesMediaItem[]>([]) };
    slot.promise = options.client.call("getAgentTranscriptWindow", { id: agentId, limit: TRANSCRIPT_LIMIT }, { signal: controller.signal }).then(value => {
      assertCurrent();
      const response = record(value);
      if (!response || !Array.isArray(response.entries) || response.entries.length > TRANSCRIPT_LIMIT) throw new Error("This chat returned invalid attachment metadata.");
      return itemsFromEntries(agentId, response.entries);
    }).catch(error => {
      if (agentCache.get(agentId) === slot) agentCache.delete(agentId);
      throw error;
    });
    agentCache.delete(agentId); agentCache.set(agentId, slot);
    while (agentCache.size > AGENT_CACHE_LIMIT) agentCache.delete(agentCache.keys().next().value!);
    return slot.promise;
  };

  const resolve = async (source: SpacesMediaSource): Promise<SpacesMediaItem | null> => {
    assertCurrent();
    const live = itemFor(source, liveItems(source.agentId));
    if (live) return live;
    const retained = liveArtifact(source);
    const retainedEntry = options.entriesFor(source.agentId).find(entry => record(entry)?.id === source.entryId);
    if (retained && retainedEntry) return { artifact: retained, origin: spacesMediaOriginFromEntry(retainedEntry) };
    if (retained && isPraxaArtifactPath(retained.path)) return { artifact: retained, origin: "unknown" };
    let saved: SpacesMediaItem | null;
    try { saved = itemFor(source, await savedItems(source.agentId)); }
    catch (error) {
      assertCurrent();
      const current = liveArtifact(source);
      if (current) return { artifact: current, origin: "unknown" };
      throw error;
    }
    assertCurrent();
    // A loaded entry is authoritative if it changed while the older snapshot
    // was being read; never revive a removed attachment from that entry.
    const currentEntries = options.entriesFor(source.agentId);
    const currentEntry = currentEntries.find(entry => record(entry)?.id === source.entryId);
    if (currentEntry) {
      const current = itemFor(source, itemsFromEntries(source.agentId, [currentEntry]));
      if (current) return current;
      const currentArtifact = liveArtifact(source);
      return currentArtifact ? { artifact: currentArtifact, origin: spacesMediaOriginFromEntry(currentEntry) } : null;
    }
    const currentArtifact = liveArtifact(source);
    if (currentArtifact) return { artifact: currentArtifact, origin: saved?.origin ?? "unknown" };
    return saved;
  };

  const assertItemCurrent = (source: SpacesMediaSource, item: SpacesMediaItem) => {
    assertCurrent();
    const artifact = item.artifact;
    const entry = options.entriesFor(artifact.agentId).find(value => record(value)?.id === artifact.entryId);
    const currentArtifact = liveArtifact(source);
    if (entry && !itemsFromEntries(artifact.agentId, [entry]).some(candidate => sameWorkspaceArtifact(candidate.artifact, artifact))
      && (!currentArtifact || !sameWorkspaceArtifact(currentArtifact, artifact))) throw new Error("This file is no longer attached to its source message.");
  };
  const providerFor = (source: SpacesMediaSource, item: SpacesMediaItem): WorkspaceFilesProvider => {
    const artifact = item.artifact;
    return createAttachmentFilesProvider({
      attachment: { path: artifact.path, name: artifact.name, ...(artifact.size == null ? {} : { size: artifact.size }), ...(artifact.mimeType == null ? {} : { mimeType: artifact.mimeType }) },
      scopeKey: JSON.stringify(["spaces-media", options.accountKey, artifact.agentId, artifact.entryId, artifact.path]),
      readers: options.readersFor(artifact.agentId), assertCurrent: () => assertItemCurrent(source, item),
      owner: { label: "Spaces file", pathError: "Choose the file attached to this message.", listingError: "This file has no folder listing.", bytesError: "The file returned an invalid preview." },
    });
  };

  const removeMedia = (key: string) => {
    const slot = mediaCache.get(key);
    if (slot) { mediaChars -= slot.chars; mediaCache.delete(key); }
  };
  return {
    resolve,
    loadFiles,
    async resolveMedia(source) {
      const item = await resolve(source);
      if (!item) return null;
      assertCurrent();
      const artifact = item.artifact;
      const key = JSON.stringify([artifact.agentId, artifact.entryId, artifact.path, artifact.name, artifact.mimeType, artifact.modifiedAt, artifact.size]);
      let slot = mediaCache.get(key);
      if (!slot) {
        slot = { promise: Promise.resolve(null), chars: 0 };
        const pending = slot;
        pending.promise = providerFor(source, item).resolveMedia(artifact.path).then(media => {
          assertCurrent();
          if (mediaCache.get(key) === pending) {
            pending.chars = media == null ? 0 : media.kind === "image" ? media.dataUrl.length : media.src.length;
            mediaChars += pending.chars;
            while (mediaChars > MEDIA_CACHE_CHAR_LIMIT || mediaCache.size > MEDIA_CACHE_LIMIT) removeMedia(mediaCache.keys().next().value!);
          }
          return media;
        }).catch(error => { if (mediaCache.get(key) === pending) removeMedia(key); throw error; });
        mediaCache.set(key, pending);
        while (mediaCache.size > MEDIA_CACHE_LIMIT) removeMedia(mediaCache.keys().next().value!);
      } else {
        mediaCache.delete(key); mediaCache.set(key, slot);
      }
      const media = await slot.promise;
      assertItemCurrent(source, item);
      return media;
    },
    async filesFor(source) {
      const item = await resolve(source);
      return item ? providerFor(source, item) : null;
    },
    dispose() {
      disposed = true;
      controller.abort();
      agentCache.clear(); mediaCache.clear(); mediaChars = 0;
      canonicalArtifacts.clear(); filesCursors.clear(); firstFilePages.clear();
    },
  };
}
