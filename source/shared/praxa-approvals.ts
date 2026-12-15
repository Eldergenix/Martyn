import type { Approval, Operation } from "@praxa/agent-sdk/contracts";

/** Renderer-safe approval metadata. Private snapshots, environment values and operation results stay in Node. */
export interface PraxaApprovalView {
  readonly id: string;
  readonly productId: string;
  readonly conversationId: string;
  readonly operationId: string;
  readonly revision: number;
  readonly state: Approval["state"];
  readonly expiresAt: string;
  readonly actionFingerprint: string;
  readonly snapshotFingerprint: string;
  readonly summary: string;
  readonly details: readonly { readonly label: string; readonly value: string }[];
  readonly commandPreview?: string;
  readonly previewRedacted?: boolean;
  readonly reviewKind?: "exec" | "mkdir" | "writeFile" | "airbnb_discover" | "platform";
  readonly requiresReveal?: boolean;
  readonly reviewNotice: string;
  readonly operationRevision: number;
  readonly operationState: Operation["state"];
  readonly operationIdentity: string;
  readonly canDecide: boolean;
  readonly canApprove: boolean;
  readonly canResume: boolean;
  readonly canReconcile: boolean;
}

export interface PraxaApprovalSnapshot {
  readonly conversationId: string;
  readonly items: readonly PraxaApprovalView[];
  readonly nextCursor?: string;
}

export interface PraxaApprovalAction {
  readonly agentId: string;
  readonly approvalId: string;
  readonly operationId: string;
  readonly expectedRevision: number;
  readonly expectedOperationRevision: number;
  readonly actionFingerprint: string;
  readonly snapshotFingerprint: string;
  readonly operationIdentity: string;
}

export interface PraxaReviewIdentity {
  readonly approvalId: string;
  readonly operationId: string;
  readonly operationIdentity: string;
  readonly revision: number;
  readonly operationRevision: number;
  readonly actionFingerprint: string;
  readonly snapshotFingerprint: string;
  readonly productId: string;
  readonly conversationId: string;
}

/** Explicit local human review only; never includes environment values or the private snapshot. */
export interface PraxaExecReview extends PraxaReviewIdentity {
  readonly command: string;
  readonly cwd?: string;
  readonly timeoutMs?: number;
  readonly environmentKeys: readonly string[];
}

export type PraxaFileReview = PraxaReviewIdentity & (
  | { readonly kind: "mkdir"; readonly path: string; readonly recursive?: boolean }
  | { readonly kind: "writeFile"; readonly path: string; readonly content: string; readonly encoding: "utf8"; readonly utf8Bytes: number }
);
export type PraxaAirbnbCatalogueReview = PraxaReviewIdentity & { readonly kind: "airbnb_discover"; readonly saveArtifact?: boolean };
export type PraxaPlatformReview = PraxaReviewIdentity & { readonly kind: "platform"; readonly toolName: string; readonly argumentsJson: string; readonly selectedAccountId?: string };
export type PraxaApprovalReview = PraxaExecReview | PraxaFileReview | PraxaAirbnbCatalogueReview | PraxaPlatformReview;
export { parsePraxaApprovalReview, parsePraxaExecReview } from "./praxa-approval-review.js";

const approvalStates = new Set(["pending", "approved", "denied", "expired", "invalidated"]);
const operationStates = new Set(["accepted", "running", "waiting_for_approval", "waiting_for_device", "waiting_for_provider", "needs_reconciliation", "completed", "cancelled", "failed", "outcome_unknown"]);
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, max: number): value is string => typeof value === "string" && value.length > 0 && value.length <= max;
const revision = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** Check the public IPC projection without importing or accepting a private approval snapshot. */
export function parsePraxaApprovalView(value: unknown): PraxaApprovalView | null {
  if (!record(value) || !["id", "productId", "conversationId", "operationId"].every(key => text(value[key], 200))
    || !revision(value.revision) || !revision(value.operationRevision)
    || !text(value.state, 50) || !approvalStates.has(value.state)
    || !text(value.operationState, 50) || !operationStates.has(value.operationState)
    || !text(value.expiresAt, 100) || !Number.isFinite(Date.parse(value.expiresAt))
    || !text(value.actionFingerprint, 200) || !text(value.snapshotFingerprint, 200)
    || !text(value.summary, 4_000) || !text(value.reviewNotice, 1_000) || typeof value.operationIdentity !== "string" || !/^[a-f0-9]{64}$/.test(value.operationIdentity)
    || !["canDecide", "canApprove", "canResume", "canReconcile"].every(key => typeof value[key] === "boolean")
    || !Array.isArray(value.details) || value.details.length > 12
    || !value.details.every(detail => record(detail) && text(detail.label, 50) && text(detail.value, 300))
    || (value.commandPreview !== undefined && (typeof value.commandPreview !== "string" || value.commandPreview.length > 2_000))
    || (value.previewRedacted !== undefined && typeof value.previewRedacted !== "boolean")
    || (value.reviewKind !== undefined && !["exec", "mkdir", "writeFile", "airbnb_discover", "platform"].includes(String(value.reviewKind)))
    || (value.requiresReveal !== undefined && typeof value.requiresReveal !== "boolean")) return null;
  return value as unknown as PraxaApprovalView;
}

export function parsePraxaApprovalSnapshot(value: unknown): PraxaApprovalSnapshot | null {
  if (!record(value) || !text(value.conversationId, 200) || !Array.isArray(value.items) || value.items.length > 20
    || (value.nextCursor !== undefined && !text(value.nextCursor, 512))) return null;
  const items = value.items.map(parsePraxaApprovalView);
  if (items.some(item => item === null || item.conversationId !== value.conversationId)
    || new Set(items.map(item => item!.id)).size !== items.length) return null;
  return { conversationId: value.conversationId, items: items as PraxaApprovalView[], ...(value.nextCursor ? { nextCursor: value.nextCursor as string } : {}) };
}
