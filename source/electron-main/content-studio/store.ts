import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { chmod, mkdir, open, rename, unlink } from "node:fs/promises";
import path from "node:path";
import type { StudioAsset, StudioDraft, StudioJob, StudioProject } from "../../shared/content-studio.js";
import { studioGenerationSettings } from "../../shared/content-studio-models.js";
import { safeStudioUrl, type StudioReferenceUrls } from "./providers.js";

export const STUDIO_LIMITS = { projects: 100, assets: 2_000, jobs: 4_000, drafts: 2_000, fileBytes: 16 * 1024 * 1024 } as const;
export interface StoredStudioJob extends StudioJob {
  fingerprint: string;
  effectivePrompt: string;
  referenceUrls: string[];
  roleUrls?: StudioReferenceUrls;
  initiatingAgentId: string | null;
  projectDigest: string;
}
export interface StoredStudioDraft extends StudioDraft { publishAttemptId: string | null }
export interface StudioData {
  version: 1;
  projects: StudioProject[];
  assets: StudioAsset[];
  jobs: StoredStudioJob[];
  drafts: StoredStudioDraft[];
}
export interface StudioAccountFence { key: string; generation: number; filename: string }

export function studioObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid Studio request.");
  return value as Record<string, unknown>;
}
export function studioIdentifier(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(value)) throw new Error("Invalid Studio item identifier.");
  return value;
}
export function studioText(value: unknown, maximum: number, empty = false): string {
  if (typeof value !== "string" || value.length > maximum || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) throw new Error("Invalid or oversized Studio text.");
  const result = value.trim();
  if (!empty && !result) throw new Error("Enter the required Studio text.");
  return result;
}
export function studioIds(value: unknown, maximum = 16): string[] {
  if (!Array.isArray(value) || value.length > maximum) throw new Error("Too many Studio references.");
  const result = value.map(studioIdentifier);
  if (new Set(result).size !== result.length) throw new Error("Duplicate Studio references.");
  return result;
}
export function studioTimestamp(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > 8_640_000_000_000_000) throw new Error("Invalid Studio time.");
  return value;
}
function nullableId(value: unknown): string | null { return value === null ? null : studioIdentifier(value); }
function status<T extends string>(value: unknown, allowed: readonly T[]): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) throw new Error("Invalid Studio state.");
  return value as T;
}
function integer(value: unknown, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) throw new Error("Invalid Studio limit.");
  return value;
}
function digest(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) throw new Error("Invalid Studio operation identity.");
  return value;
}
function array(value: unknown, limit: number): unknown[] {
  if (!Array.isArray(value) || value.length > limit) throw new Error("Studio storage limit exceeded.");
  return value;
}

function readData(value: unknown): StudioData {
  const input = studioObject(value);
  if (input.version !== 1) throw new Error("Unsupported Studio data version.");
  const projects: StudioProject[] = array(input.projects, STUDIO_LIMITS.projects).map(value => {
    const v = studioObject(value);
    if (typeof v.automationEnabled !== "boolean") throw new Error("Invalid Studio automation setting.");
    return { id: studioIdentifier(v.id), name: studioText(v.name, 120), brandBrief: studioText(v.brandBrief, 4_000, true),
      referenceAssetIds: studioIds(v.referenceAssetIds), agentId: nullableId(v.agentId), automationEnabled: v.automationEnabled,
      objective: v.objective === undefined ? "" : studioText(v.objective, 2_000, true),
      status: v.status === undefined ? "planning" : status(v.status, ["planning", "active", "completed"]),
      startsAt: v.startsAt == null ? null : studioTimestamp(v.startsAt), endsAt: v.endsAt == null ? null : studioTimestamp(v.endsAt),
      dailyGenerationLimit: integer(v.dailyGenerationLimit, 1, 20), createdAt: studioTimestamp(v.createdAt), updatedAt: studioTimestamp(v.updatedAt) };
  });
  const assets: StudioAsset[] = array(input.assets, STUDIO_LIMITS.assets).map(value => {
    const v = studioObject(value);
    return { id: studioIdentifier(v.id), projectId: studioIdentifier(v.projectId), jobId: nullableId(v.jobId),
      kind: status(v.kind, ["image", "video", "audio"]), name: studioText(v.name, 160), url: safeStudioUrl(v.url), createdAt: studioTimestamp(v.createdAt) };
  });
  const jobs: StoredStudioJob[] = array(input.jobs, STUDIO_LIMITS.jobs).map(value => {
    const v = studioObject(value);
    const roleUrls: StudioReferenceUrls = {};
    if (v.roleUrls !== undefined) {
      const inputRoles = studioObject(v.roleUrls);
      if (Object.keys(inputRoles).some(key => !["product", "model", "identity", "sourceVideo"].includes(key))) throw new Error("Invalid Studio reference role.");
      for (const key of ["product", "model", "identity", "sourceVideo"] as const) if (inputRoles[key] !== undefined) roleUrls[key] = safeStudioUrl(inputRoles[key]);
    }
    return { id: studioIdentifier(v.id), projectId: studioIdentifier(v.projectId), requestKey: studioIdentifier(v.requestKey),
      modelId: studioText(v.modelId, 200), prompt: studioText(v.prompt, 8_000, true), referenceAssetIds: studioIds(v.referenceAssetIds),
      aspectRatio: studioText(v.aspectRatio, 32, true), duration: v.duration === null ? null : integer(v.duration, 1, 600),
      ...(v.settings === undefined ? {} : { settings: studioGenerationSettings(v.settings) }),
      ...(v.roleUrls === undefined ? {} : { roleUrls }),
      status: status(v.status, ["submitting", "queued", "processing", "completed", "failed", "outcome_unknown"]),
      providerRequestId: v.providerRequestId === null ? null : studioText(v.providerRequestId, 512), assetIds: studioIds(v.assetIds),
      error: v.error === null ? null : studioText(v.error, 500, true), createdAt: studioTimestamp(v.createdAt), updatedAt: studioTimestamp(v.updatedAt),
      fingerprint: digest(v.fingerprint), effectivePrompt: studioText(v.effectivePrompt, 12_100, true),
      referenceUrls: array(v.referenceUrls, 16).map(safeStudioUrl), initiatingAgentId: nullableId(v.initiatingAgentId), projectDigest: digest(v.projectDigest) };
  });
  const drafts: StoredStudioDraft[] = array(input.drafts, STUDIO_LIMITS.drafts).map(value => {
    const v = studioObject(value), revision = integer(v.revision, 1, Number.MAX_SAFE_INTEGER);
    const publication = v.publication === null ? null : studioObject(v.publication);
    return { id: studioIdentifier(v.id), projectId: studioIdentifier(v.projectId), caption: studioText(v.caption, 4_000, true),
      assetIds: studioIds(v.assetIds, 4), connectionId: studioText(v.connectionId, 300, true), revision,
      approvedRevision: v.approvedRevision === null ? null : integer(v.approvedRevision, 1, revision),
      scheduledAt: v.scheduledAt === null ? null : studioTimestamp(v.scheduledAt),
      status: status(v.status, ["draft", "approved", "scheduled", "publishing", "published", "failed", "outcome_unknown"]),
      publication: publication === null ? null : { id: studioText(publication.id, 512), url: publication.url === null ? null : safeStudioUrl(publication.url), publishedAt: studioTimestamp(publication.publishedAt) },
      publicationRequestId: v.publicationRequestId == null ? null : studioText(v.publicationRequestId, 512),
      error: v.error === null ? null : studioText(v.error, 500, true), createdAt: studioTimestamp(v.createdAt), updatedAt: studioTimestamp(v.updatedAt),
      publishAttemptId: nullableId(v.publishAttemptId) };
  });
  for (const records of [projects, assets, jobs, drafts]) if (new Set(records.map(v => v.id)).size !== records.length) throw new Error("Duplicate Studio items.");
  const byProject = new Map(projects.map(v => [v.id, v])), byAsset = new Map(assets.map(v => [v.id, v])), byJob = new Map(jobs.map(v => [v.id, v]));
  const references = (projectId: string, ids: string[]) => ids.every(id => byAsset.get(id)?.projectId === projectId);
  if (assets.some(v => !byProject.has(v.projectId) || v.jobId !== null && byJob.get(v.jobId)?.projectId !== v.projectId) ||
      projects.some(v => !references(v.id, v.referenceAssetIds)) ||
      jobs.some(v => !byProject.has(v.projectId) || !references(v.projectId, v.referenceAssetIds) || !references(v.projectId, v.assetIds)
        || !references(v.projectId, [v.settings?.productAssetId, v.settings?.modelAssetId, v.settings?.identityAssetId, v.settings?.sourceVideoAssetId].filter((id): id is string => Boolean(id)))) ||
      drafts.some(v => !byProject.has(v.projectId) || !references(v.projectId, v.assetIds))) throw new Error("Studio item ownership is invalid.");
  return { version: 1, projects, assets, jobs, drafts };
}

/** A bounded, account-selected journal. Renderer requests never choose a path. */
export function createStudioStore(deps: { dataDir: string; getAccountKey(): string | null }) {
  const directory = path.join(deps.dataDir, "content-studio");
  let pending: Promise<unknown> = Promise.resolve(), generation = 0, observedAccount: string | null = null;
  function capture(): StudioAccountFence {
    const key = deps.getAccountKey();
    if (key !== observedAccount) { observedAccount = key; generation += 1; }
    if (typeof key !== "string" || !key.trim() || key.length > 4_096) throw new Error("Sign in to use Content Studio.");
    return { key, generation, filename: path.join(directory, `${createHash("sha256").update(key).digest("hex")}.json`) };
  }
  function assertCurrent(account: StudioAccountFence) {
    if (generation !== account.generation || deps.getAccountKey() !== account.key) throw new Error("Your account changed. Open Content Studio again.");
  }
  async function load(account: StudioAccountFence): Promise<StudioData> {
    assertCurrent(account);
    let file;
    try { file = await open(account.filename, constants.O_RDONLY | constants.O_NOFOLLOW); }
    catch (error) {
      assertCurrent(account);
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, projects: [], assets: [], jobs: [], drafts: [] };
      throw error;
    }
    try {
      const stat = await file.stat(); assertCurrent(account);
      if (!stat.isFile() || stat.size > STUDIO_LIMITS.fileBytes) throw new Error("Studio storage is too large.");
      const buffer = Buffer.allocUnsafe(stat.size + 1);
      let offset = 0;
      while (offset < buffer.length) {
        const result = await file.read(buffer, offset, buffer.length - offset, null); assertCurrent(account);
        if (!result.bytesRead) break;
        offset += result.bytesRead;
      }
      if (offset > stat.size) throw new Error("Studio data changed while reading. Try again.");
      return readData(JSON.parse(buffer.subarray(0, offset).toString("utf8")));
    } finally { await file.close(); }
  }
  async function save(account: StudioAccountFence, data: StudioData) {
    assertCurrent(account);
    const contents = JSON.stringify(readData(data));
    if (Buffer.byteLength(contents) > STUDIO_LIMITS.fileBytes) throw new Error("Studio storage limit reached.");
    await mkdir(directory, { recursive: true, mode: 0o700 }); assertCurrent(account);
    await chmod(directory, 0o700); assertCurrent(account);
    const temporaryPath = path.join(directory, `.${randomUUID()}.tmp`);
    let file;
    try {
      file = await open(temporaryPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600); assertCurrent(account);
      await file.writeFile(contents, { encoding: "utf8" }); await file.sync(); await file.close(); file = undefined;
      assertCurrent(account); await rename(temporaryPath, account.filename); assertCurrent(account);
    } catch (error) { await file?.close().catch(() => undefined); await unlink(temporaryPath).catch(() => undefined); throw error; }
  }
  function queue<T>(account: StudioAccountFence, operation: (data: StudioData) => Promise<T>, write: boolean): Promise<T> {
    const result = pending.then(async () => {
      assertCurrent(account); const data = await load(account); const result = await operation(data); assertCurrent(account);
      if (write) await save(account, data);
      return structuredClone(result);
    });
    pending = result.catch(() => undefined);
    return result;
  }
  return {
    capture, assertCurrent,
    read: (account: StudioAccountFence) => queue(account, async data => data, false),
    transact: <T>(account: StudioAccountFence, operation: (data: StudioData) => T | Promise<T>) => queue(account, async data => operation(data), true),
    reset() { generation += 1; observedAccount = deps.getAccountKey(); },
  };
}
