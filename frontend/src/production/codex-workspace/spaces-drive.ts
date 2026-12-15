import type { ProductionCoordinatorClient } from "../coordinator-client";
import type { SpaceDriveAccount, SpaceDriveFile, SpaceDrivePage, SpaceDriveQuery } from "../../../../source/shared/spaces-drive";
export type { SpaceDriveTab, SpaceDriveSort, SpaceDriveAccount, SpaceDriveFile, SpaceDrivePage, SpaceDriveQuery } from "../../../../source/shared/spaces-drive";

function record(value: unknown): Record<string, unknown> | undefined {
  return value != null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
function safeDriveUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 8192) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port && ["drive.google.com", "docs.google.com", "sheets.google.com", "slides.google.com"].includes(url.hostname);
  } catch { return false; }
}
function accountsFrom(value: unknown): SpaceDriveAccount[] {
  if (!Array.isArray(value) || value.length > 100) throw new Error("The connected Drive account list is unavailable.");
  return value.map(item => {
    const account = record(item);
    if (!account || typeof account.id !== "string" || !/^praxa:(?:googledrive|google_drive|gdrive):[^:]+$/.test(account.id) || typeof account.label !== "string" || !account.label || account.label.length > 160) throw new Error("The connected Drive account list is invalid.");
    return { id: account.id, label: account.label };
  });
}
function pageFrom(value: unknown): SpaceDrivePage {
  const page = record(value);
  if (!page || !Array.isArray(page.files) || page.files.length > 1000 || typeof page.incomplete !== "boolean" || page.nextPageToken !== undefined && (typeof page.nextPageToken !== "string" || page.nextPageToken.length > 8192)) throw new Error("Google Drive returned an invalid file list.");
  const files = page.files.map((item): SpaceDriveFile => {
    const file = record(item);
    if (!file || typeof file.id !== "string" || !/^[A-Za-z0-9_-]{1,300}$/.test(file.id) || typeof file.name !== "string" || !file.name || file.name.length > 2000 || typeof file.mimeType !== "string" || !file.mimeType || typeof file.folder !== "boolean" || !safeDriveUrl(file.url)) throw new Error("Google Drive returned invalid file metadata.");
    const modifiedAt = typeof file.modifiedAt === "string" && Number.isFinite(Date.parse(file.modifiedAt)) ? file.modifiedAt : undefined;
    const viewedAt = typeof file.viewedAt === "string" && Number.isFinite(Date.parse(file.viewedAt)) ? file.viewedAt : undefined;
    const size = typeof file.size === "number" && Number.isSafeInteger(file.size) && file.size >= 0 ? file.size : undefined;
    return { id: file.id, name: file.name, mimeType: file.mimeType, folder: file.folder, url: file.url, modifiedAt, viewedAt, size };
  });
  return { files, incomplete: page.incomplete, ...(typeof page.nextPageToken === "string" && page.nextPageToken ? { nextPageToken: page.nextPageToken } : {}) };
}

/** The desktop owns connector discovery, file-list arguments, and account authorization. */
export function createSpaceDriveBrowser(options: {
  client: Pick<ProductionCoordinatorClient, "call">;
  accountScope: string;
  agentId: string;
  assertCurrent?: () => void;
}) {
  const assertCurrent = (signal?: AbortSignal) => { signal?.throwIfAborted(); options.assertCurrent?.(); };
  const invoke = async (method: "listSpaceDriveAccounts" | "listSpaceDriveFiles", args: Record<string, unknown>, signal?: AbortSignal) => {
    assertCurrent(signal);
    const result = await options.client.call(method, { accountScope: options.accountScope, agentId: options.agentId, ...args }, { signal });
    assertCurrent(signal);
    return result;
  };
  return {
    async accounts(signal?: AbortSignal): Promise<SpaceDriveAccount[]> {
      return accountsFrom(await invoke("listSpaceDriveAccounts", {}, signal));
    },
    async list(accountId: string, query: SpaceDriveQuery, signal?: AbortSignal): Promise<SpaceDrivePage> {
      return pageFrom(await invoke("listSpaceDriveFiles", { accountId, query }, signal));
    },
  };
}
