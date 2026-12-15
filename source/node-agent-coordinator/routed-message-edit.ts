import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseCoordinatorEditUserMessageResponse, type CoordinatorEditUserMessageResponse } from "../shared/rpc/coordinator.js";
import type { RoutedResponsePreTurnSnapshot } from "./routed-response-state.js";

export const ROUTED_MAIN_BRANCH = "main";
export const routedEditDigest = (value: unknown): string => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const record = (value: unknown): Record<string, unknown> | null => value != null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const id = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 500 && !value.includes("\0");
const hash = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const text = (value: unknown): value is string => typeof value === "string" && value.length <= 1_000_000;
export interface RoutedEditableInput { readonly prompt: string; readonly richText?: string; readonly attachmentPaths: readonly []; readonly attachmentNames: readonly [] }
export interface RoutedEditTurn {
  readonly accountId: string; readonly branchId: string; readonly input: RoutedEditableInput; readonly inputVersion: string;
  readonly status: "pending" | "complete"; readonly hasAction: boolean;
  readonly snapshotId?: string; readonly snapshotDigest?: string;
}
export interface RoutedEditAdmission { readonly accountId: string; readonly digest: string; readonly response: CoordinatorEditUserMessageResponse }
export interface RoutedEditBranch {
  readonly accountId: string; readonly id: string; readonly previousBranchId: string;
  readonly snapshotId: string; readonly snapshotDigest: string; readonly sourceMessageId: string; readonly prefixIds: readonly string[];
}
export interface RoutedEditSnapshot {
  readonly version: 1; readonly accountId: string; readonly agentId: string; readonly memberId: string; readonly messageId: string;
  readonly branchId: string; readonly inputVersion: string; readonly prefixIds: readonly string[];
  readonly nativeEntries: readonly Record<string, unknown>[]; readonly nativeToken: string;
  readonly messages: readonly { role: "user" | "assistant"; content: string }[]; readonly learningContext: string;
  readonly responseState?: RoutedResponsePreTurnSnapshot;
}

/** Hidden input contexts must have an authoritative preservation contract before they can be edited. */
export function routedEditableInput(args: Record<string, unknown>): RoutedEditableInput | null {
  if (!text(args.prompt) || !args.prompt.trim() || !(args.richText === undefined || text(args.richText))
    || args.replyTo != null || args.isFork === true || args.browserSessionId != null || args.browserContext != null
    || !(args.attachmentPaths === undefined || Array.isArray(args.attachmentPaths) && args.attachmentPaths.length === 0)
    || !(args.attachmentNames === undefined || Array.isArray(args.attachmentNames) && args.attachmentNames.length === 0)) return null;
  return { prompt: args.prompt, ...(args.richText === undefined ? {} : { richText: args.richText }), attachmentPaths: [], attachmentNames: [] };
}
export function parseRoutedEditTurn(value: unknown): RoutedEditTurn | null {
  const row = record(value), input = row == null || record(row.input) == null ? null : routedEditableInput(row.input as Record<string, unknown>);
  if (row == null || input == null || !id(row.accountId) || !id(row.branchId) || !hash(row.inputVersion) || row.inputVersion !== routedEditDigest(input)
    || !["pending", "complete"].includes(String(row.status)) || typeof row.hasAction !== "boolean"
    || !(row.snapshotId === undefined && row.snapshotDigest === undefined || id(row.snapshotId) && hash(row.snapshotDigest))) return null;
  return row as unknown as RoutedEditTurn;
}
export function parseRoutedEditAdmission(value: unknown): RoutedEditAdmission | null {
  const row = record(value), response = parseCoordinatorEditUserMessageResponse(row?.response);
  return row != null && id(row.accountId) && hash(row.digest) && response != null ? { accountId: row.accountId, digest: row.digest, response } : null;
}
export function parseRoutedEditBranches(value: unknown): Readonly<Record<string, RoutedEditBranch>> | undefined {
  if (value === undefined) return;
  const branches = record(value);
  if (branches == null) throw new Error("The saved conversation branch is malformed.");
  for (const [agentId, raw] of Object.entries(branches)) {
    const branch = record(raw);
    if (!id(agentId) || branch == null || !id(branch.accountId) || !id(branch.id) || branch.id === ROUTED_MAIN_BRANCH
      || !id(branch.previousBranchId) || branch.id === branch.previousBranchId || !id(branch.snapshotId) || !hash(branch.snapshotDigest)
      || !id(branch.sourceMessageId) || !Array.isArray(branch.prefixIds) || branch.prefixIds.length > 20_000
      || !branch.prefixIds.every(id) || new Set(branch.prefixIds).size !== branch.prefixIds.length) throw new Error("The saved conversation branch is malformed.");
  }
  return branches as unknown as Readonly<Record<string, RoutedEditBranch>>;
}
export function routedBranchEntries<T extends { readonly id: string; readonly branchId?: string }>(entries: readonly T[], branch: RoutedEditBranch | undefined): readonly T[] {
  if (branch == null) return entries;
  const prefix = new Set(branch.prefixIds);
  if (branch.prefixIds.some(id => !entries.some(entry => entry.id === id))) throw new Error("The saved conversation branch lost part of its history.");
  return entries.filter(entry => prefix.has(entry.id) || entry.branchId === branch.id);
}

const MAX_SNAPSHOT_BYTES = 16 * 1024 * 1024;
/** Immutable private context is stored separately; public transcript rows carry only its identity and digest. */
export function createRoutedEditSnapshots(dataDir: string) {
  const directory = join(dataDir, "message-edit-state");
  const pathFor = (snapshotId: string) => join(directory, `${routedEditDigest(snapshotId)}.json`);
  return {
    async save(snapshotId: string, snapshot: RoutedEditSnapshot, assertCurrent: () => void): Promise<string> {
      const serialized = JSON.stringify(snapshot);
      if (!id(snapshotId) || Buffer.byteLength(serialized, "utf8") > MAX_SNAPSHOT_BYTES) throw new Error("The saved pre-turn context exceeds the edit limit.");
      assertCurrent();
      await mkdir(directory, { recursive: true, mode: 0o700 });
      assertCurrent();
      await writeFile(pathFor(snapshotId), serialized, { mode: 0o600, flag: "wx" });
      assertCurrent();
      return routedEditDigest(snapshot);
    },
    async read(snapshotId: string, expectedDigest: string): Promise<RoutedEditSnapshot> {
      if (!id(snapshotId) || !hash(expectedDigest)) throw new Error("The saved pre-turn context is unavailable.");
      const path = pathFor(snapshotId), file = await stat(path);
      if (!file.isFile() || file.size > MAX_SNAPSHOT_BYTES) throw new Error("The saved pre-turn context is unavailable.");
      const serialized = await readFile(path, "utf8");
      if (Buffer.byteLength(serialized, "utf8") > MAX_SNAPSHOT_BYTES) throw new Error("The saved pre-turn context is unavailable.");
      const snapshot = record(JSON.parse(serialized));
      if (snapshot == null || snapshot.version !== 1 || routedEditDigest(snapshot) !== expectedDigest
        || !id(snapshot.accountId) || !id(snapshot.agentId) || !id(snapshot.memberId) || !id(snapshot.messageId)
        || !id(snapshot.branchId) || !hash(snapshot.inputVersion) || !hash(snapshot.nativeToken)
        || !Array.isArray(snapshot.prefixIds) || snapshot.prefixIds.length > 20_000 || !snapshot.prefixIds.every(id)
        || !Array.isArray(snapshot.nativeEntries) || snapshot.nativeEntries.length > 200 || snapshot.nativeEntries.some(entry => record(entry) == null)
        || routedEditDigest(snapshot.nativeEntries) !== snapshot.nativeToken || !text(snapshot.learningContext)
        || !Array.isArray(snapshot.messages) || snapshot.messages.length > 2_000 || snapshot.messages.some(raw => {
          const message = record(raw); return message == null || !["user", "assistant"].includes(String(message.role)) || !text(message.content);
        })) throw new Error("The saved pre-turn context is malformed.");
      return snapshot as unknown as RoutedEditSnapshot;
    },
  };
}

/** Empty tool evidence alone never proves that the provider performed no action. */
export function routedEditHasProviderAction(items: readonly Record<string, unknown>[]): boolean {
  return items.some(item => item.type !== "reasoning" && !((item.type === "message" || item.type === undefined) && ["user", "assistant", "system", "developer"].includes(String(item.role))));
}
