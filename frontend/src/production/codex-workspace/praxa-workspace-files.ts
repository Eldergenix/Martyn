import type { AttachmentBytesResult, AttachmentMedia, AttachmentTextResult } from "../../recovered/contracts/desktop-bridge";
import type { ProductionCoordinatorClient } from "../coordinator-client";
import type { WorkspaceDirectory, WorkspaceFilesProvider } from "./workspace-files";

export interface PraxaWorkspaceFilesOptions {
  readonly client: Pick<ProductionCoordinatorClient, "call">;
  readonly accountKey: string;
  readonly agentId?: string;
  readonly computerId?: string;
  readonly generation?: string;
  readonly assertCurrent: () => void;
}

function record(value: unknown): Record<string, unknown> | null {
  return value != null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** A file-tree provider for the same account's canonical E2B /workspace. */
export function createPraxaWorkspaceFilesProvider(options: PraxaWorkspaceFilesOptions): WorkspaceFilesProvider {
  const call = async <T,>(method: string, args: Record<string, unknown>): Promise<T> => {
    options.assertCurrent();
    const result = await options.client.call(method, { ...args, requestId: crypto.randomUUID(), ...(options.agentId ? { agentId: options.agentId } : {}),
      ...(options.computerId ? { computerId: options.computerId } : {}), ...(options.generation ? { generation: options.generation } : {}) });
    options.assertCurrent();
    return result as T;
  };
  return {
    scopeKey: `praxa-e2b:${options.accountKey}:${options.computerId ?? "owned"}:${options.generation ?? "current"}`,
    label: "Praxa shared workspace",
    async listDirectory(path = "/workspace") {
      const value = await call<WorkspaceDirectory>("listPraxaWorkspace", { path });
      if (!record(value) || value.rootPath !== "/workspace" || typeof value.path !== "string" || !Array.isArray(value.entries)) throw new Error("The shared workspace returned an invalid directory listing.");
      return value;
    },
    async readText(path) {
      const value = await call<AttachmentTextResult>("readPraxaWorkspaceText", { path });
      if (!record(value) || (value.kind !== "binary" && value.kind !== "text") || typeof value.bytes !== "number"
        || value.kind === "text" && (typeof value.text !== "string" || typeof value.truncated !== "boolean")) throw new Error("The shared workspace returned an invalid text preview.");
      return value;
    },
    async readBytes(path, maxBytes) {
      const value = await call<AttachmentBytesResult>("readPraxaWorkspaceBytes", { path, maxBytes });
      if (!record(value) || value.kind !== "bytes" && value.kind !== "too-large") throw new Error("The shared workspace returned an invalid file preview.");
      if (value.kind === "bytes" && !(value.bytes instanceof Uint8Array)) throw new Error("The shared workspace file bytes are unavailable.");
      if (value.kind === "too-large" && typeof value.size !== "number") throw new Error("The shared workspace file size is unavailable.");
      return value;
    },
    async resolveMedia(path) {
      const value = await call<AttachmentMedia | null>("resolvePraxaWorkspaceMedia", { path });
      if (value === null) return null;
      if (!record(value) || !["image", "video", "audio"].includes(value.kind)
        || value.kind === "image" && typeof value.dataUrl !== "string"
        || value.kind !== "image" && typeof value.src !== "string") throw new Error("The shared workspace returned an invalid media preview.");
      return value;
    },
  };
}
