import { formatAttachmentBytes } from "../../recovered/features/conversation/workspace/model";
import type { WorkspaceFileEntry, WorkspaceFilesProvider } from "./workspace-files";

export const WORKSPACE_DOWNLOAD_BYTE_CAP = 25 * 1024 * 1024;

/** Saves the original bytes from the scoped reader, never a rendered or truncated preview. */
export async function downloadWorkspaceFile(provider: WorkspaceFilesProvider, file: WorkspaceFileEntry, assertCurrent: () => void = () => {}): Promise<boolean> {
  assertCurrent();
  const result = await provider.readBytes(file.path, WORKSPACE_DOWNLOAD_BYTE_CAP);
  assertCurrent();
  if (result == null) throw new Error("This file is unavailable.");
  if (result.kind === "too-large") throw new Error(`This file is ${formatAttachmentBytes(result.size)}. The download limit is ${formatAttachmentBytes(WORKSPACE_DOWNLOAD_BYTE_CAP)}.`);
  if (!(result.bytes instanceof Uint8Array) || result.bytes.byteLength > WORKSPACE_DOWNLOAD_BYTE_CAP) throw new Error("The workspace returned an invalid download.");
  const name = (file.name.split(/[\\/]/).at(-1) ?? "").replace(/[<>:"|?*\x00-\x1f]/g, "_").replace(/[. ]+$/, "") || "download";
  const type = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(file.mimeType ?? "") ? file.mimeType! : "application/octet-stream";
  const url = URL.createObjectURL(new Blob([result.bytes.slice().buffer], { type }));
  const link = document.createElement("a");
  link.href = url; link.download = name; link.hidden = true;
  document.body.append(link);
  try { assertCurrent(); link.click(); }
  finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 30_000); }
  return true;
}
