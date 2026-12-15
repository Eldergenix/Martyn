import type { AttachmentBytesResult, AttachmentMedia, AttachmentTextResult } from "../../recovered/contracts/desktop-bridge";
import { createPraxaWorkspaceFilesProvider, type PraxaWorkspaceFilesOptions } from "./praxa-workspace-files";
import { sameWorkspaceArtifact, type WorkspaceArtifact, type WorkspaceArtifactsPage, type WorkspaceFilesProvider } from "./workspace-files";

const ARTIFACT_PREFIX = "praxa-artifact:";
export interface PraxaWorkspaceArtifactsOptions extends PraxaWorkspaceFilesOptions {
  readonly artifacts: readonly WorkspaceArtifact[];
  readonly artifactsFor?: () => readonly WorkspaceArtifact[];
  readonly fallback: WorkspaceFilesProvider;
}
function record(value: unknown): Record<string, unknown> | null {
  return value != null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
export function isPraxaArtifactPath(path: string): boolean { return /^praxa-artifact:[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(path); }

/** Canonical files use authenticated SDK reads; legacy entries keep their existing transcript fence. */
export function createPraxaWorkspaceArtifactsProvider(options: PraxaWorkspaceArtifactsOptions): WorkspaceFilesProvider {
  // A path can exist in several chats. Only this provider's exact owner may
  // supply the workspace reader or its retained legacy attachment fence.
  const artifactsFor = () => options.artifactsFor?.() ?? options.artifacts;
  const retainedFor = (path: string): WorkspaceArtifact => {
    options.assertCurrent();
    const artifacts = artifactsFor();
    for (let index = artifacts.length - 1; index >= 0; index -= 1) {
      const artifact = artifacts[index]!;
      if (artifact.agentId === options.agentId && artifact.path === path) return artifact;
    }
    throw new Error("This artifact is unavailable in this chat.");
  };
  const call = async <T,>(method: string, args: Record<string, unknown>): Promise<T> => {
    options.assertCurrent();
    const value = await options.client.call(method, { ...args, agentId: options.agentId });
    options.assertCurrent(); return value as T;
  };
  const readRetained = async <T,>(path: string, work: (provider: WorkspaceFilesProvider) => Promise<T>): Promise<T> => {
    const retained = { ...retainedFor(path) };
    const provider = path.startsWith("/workspace/")
      ? createPraxaWorkspaceFilesProvider({ ...options, agentId: retained.agentId }) : options.fallback;
    const value = await work(provider);
    if (!sameWorkspaceArtifact(retained, retainedFor(path))) throw new Error("This artifact changed while it was being read.");
    return value;
  };
  return {
    scopeKey: `praxa-artifacts:${options.accountKey}:${options.agentId ?? "none"}`,
    label: "Chat artifacts",
    listDirectory: async () => { options.assertCurrent(); return { rootPath: "", path: "", parentPath: null, entries: artifactsFor() }; },
    async listArtifacts(cursor) {
      if (!options.agentId) return { items: [] };
      const value = await call<WorkspaceArtifactsPage>("listPraxaWorkspaceArtifacts", { ...(cursor ? { cursor } : {}) });
      if (!record(value) || !Array.isArray(value.items) || value.items.length > 50
        || value.nextCursor !== undefined && (typeof value.nextCursor !== "string" || value.nextCursor.length > 512)) throw new Error("The shared workspace returned an invalid file page.");
      for (const item of value.items) {
        if (!record(item) || item.kind !== "file" || typeof item.id !== "string" || item.path !== `${ARTIFACT_PREFIX}${item.id}`
          || !isPraxaArtifactPath(item.path) || item.agentId !== options.agentId || typeof item.name !== "string"
          || typeof item.entryId !== "string" || !Number.isFinite(item.timestampMs) || typeof item.size !== "number" || !Number.isSafeInteger(item.size) || item.size < 0
          || typeof item.mimeType !== "string") throw new Error("The shared workspace returned an invalid saved artifact.");
      }
      return value;
    },
    async readText(path) {
      if (!isPraxaArtifactPath(path)) return readRetained(path, provider => provider.readText(path));
      const value = await call<AttachmentTextResult>("readPraxaWorkspaceArtifactText", { path });
      if (!record(value) || !["text", "binary"].includes(value.kind) || typeof value.bytes !== "number" || !Number.isSafeInteger(value.bytes) || value.bytes < 0
        || value.kind === "text" && (typeof value.text !== "string" || typeof value.truncated !== "boolean")) throw new Error("The saved artifact returned an invalid text preview.");
      return value;
    },
    async readBytes(path, maxBytes) {
      if (!isPraxaArtifactPath(path)) return readRetained(path, provider => provider.readBytes(path, maxBytes));
      const value = await call<AttachmentBytesResult>("readPraxaWorkspaceArtifactBytes", { path, maxBytes });
      if (!record(value) || value.kind !== "bytes" && value.kind !== "too-large"
        || value.kind === "bytes" && !(value.bytes instanceof Uint8Array)
        || value.kind === "too-large" && (typeof value.size !== "number" || !Number.isSafeInteger(value.size) || value.size < 0)) throw new Error("The saved artifact returned an invalid download.");
      return value;
    },
    async resolveMedia(path) {
      if (!isPraxaArtifactPath(path)) return readRetained(path, provider => provider.resolveMedia(path));
      const value = await call<AttachmentMedia | null>("resolvePraxaWorkspaceArtifactMedia", { path });
      if (value === null) return null;
      if (!record(value) || !["image", "video", "audio"].includes(value.kind)
        || value.kind === "image" && typeof value.dataUrl !== "string"
        || value.kind !== "image" && typeof value.src !== "string") throw new Error("The saved artifact returned an invalid media preview.");
      return value;
    },
  };
}
