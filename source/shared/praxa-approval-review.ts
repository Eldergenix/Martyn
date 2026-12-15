import { AirbnbCatalogueRequestSchema, SandboxOperationArgumentsSchemas } from "@praxa/agent-sdk/contracts";
import type { PraxaApprovalReview, PraxaApprovalView, PraxaExecReview, PraxaReviewIdentity } from "./praxa-approvals.js";

export const PRAXA_FILE_REVIEW_BYTES = 32_768;
type ExecInput = { readonly kind: "exec"; readonly command: string; readonly cwd?: string; readonly timeoutMs?: number; readonly env?: Record<string, string> };
type DirectoryInput = { readonly kind: "mkdir"; readonly path: string; readonly recursive?: boolean };
type WriteInput = { readonly kind: "writeFile"; readonly path: string; readonly content: string; readonly encoding: "utf8"; readonly utf8Bytes: number };
type CatalogueInput = { readonly kind: "airbnb_discover"; readonly saveArtifact?: boolean };
export type PraxaApprovalReviewInput = ExecInput | DirectoryInput | WriteInput | CatalogueInput;

const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const ownerFields = new Set(["computerId", "generation", "computerRevision"]);
const utf8Size = (value: string) => {
  const bytes = new TextEncoder().encode(value);
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes) === value ? bytes.length : null;
};

/** The single typed review owner for both canonical input and the explicitly revealed local payload. */
export function parsePraxaApprovalReviewInput(capability: string, action: string, raw: unknown): PraxaApprovalReviewInput | null {
  if (!record(raw)) return null;
  if (capability === "research" && action === "airbnb_discover") {
    const parsed = AirbnbCatalogueRequestSchema.safeParse(raw);
    return parsed.success ? { kind: "airbnb_discover", ...(parsed.data.saveArtifact === undefined ? {} : { saveArtifact: parsed.data.saveArtifact }) } : null;
  }
  if (capability !== "computer") return null;
  const fields = action === "exec" ? ["command", "cwd", "timeoutMs", "env"] : action === "mkdir" ? ["path", "recursive"]
    : action === "writeFile" ? ["path", "content", "encoding"] : null;
  if (!fields || Object.keys(raw).some(key => !fields.includes(key) && !ownerFields.has(key))) return null;
  const input = Object.fromEntries(fields.filter(key => raw[key] !== undefined).map(key => [key, raw[key]]));
  if (action === "exec") {
    const parsed = SandboxOperationArgumentsSchemas.exec.safeParse(input);
    return parsed.success ? { kind: "exec", ...parsed.data } : null;
  }
  if (action === "mkdir") {
    const parsed = SandboxOperationArgumentsSchemas.mkdir.safeParse(input);
    return parsed.success && utf8Size(parsed.data.path) !== null ? { kind: "mkdir", ...parsed.data } : null;
  }
  const parsed = SandboxOperationArgumentsSchemas.writeFile.safeParse(input);
  if (!parsed.success || parsed.data.encoding !== "utf8" || utf8Size(parsed.data.path) === null) return null;
  const utf8Bytes = utf8Size(parsed.data.content);
  return utf8Bytes !== null && utf8Bytes <= PRAXA_FILE_REVIEW_BYTES ? { kind: "writeFile", ...parsed.data, encoding: "utf8", utf8Bytes } : null;
}

function reviewIdentity(value: Record<string, unknown>, item: PraxaApprovalView): PraxaReviewIdentity | null {
  const same = value.approvalId === item.id && value.operationId === item.operationId && value.operationIdentity === item.operationIdentity
    && value.revision === item.revision && value.operationRevision === item.operationRevision
    && value.actionFingerprint === item.actionFingerprint && value.snapshotFingerprint === item.snapshotFingerprint
    && value.productId === item.productId && value.conversationId === item.conversationId;
  return same ? { approvalId: item.id, operationId: item.operationId, operationIdentity: item.operationIdentity,
    revision: item.revision, operationRevision: item.operationRevision, actionFingerprint: item.actionFingerprint,
    snapshotFingerprint: item.snapshotFingerprint, productId: item.productId, conversationId: item.conversationId } : null;
}

export function parsePraxaApprovalReview(value: unknown, item: PraxaApprovalView): PraxaApprovalReview | null {
  if (!record(value)) return null;
  const identity = reviewIdentity(value, item);
  if (!identity) return null;
  if (value.kind === "platform") {
    if (item.reviewKind !== "platform" || typeof value.toolName !== "string" || !value.toolName || value.toolName.length > 240
      || typeof value.argumentsJson !== "string" || value.argumentsJson.length > PRAXA_FILE_REVIEW_BYTES
      || value.selectedAccountId !== undefined && (typeof value.selectedAccountId !== "string" || value.selectedAccountId.length > 240)) return null;
    try { const parsed: unknown = JSON.parse(value.argumentsJson); if (!record(parsed)) return null; } catch { return null; }
    return { ...identity, kind: "platform", toolName: value.toolName, argumentsJson: value.argumentsJson,
      ...(typeof value.selectedAccountId === "string" ? { selectedAccountId: value.selectedAccountId } : {}) };
  }
  if (value.kind === "airbnb_discover") {
    if (item.reviewKind !== "airbnb_discover") return null;
    const parsed = parsePraxaApprovalReviewInput("research", "airbnb_discover", value.saveArtifact === undefined ? {} : { saveArtifact: value.saveArtifact });
    return parsed?.kind === "airbnb_discover" ? { ...identity, ...parsed } : null;
  }
  if (value.kind === "mkdir" || value.kind === "writeFile") {
    if (item.reviewKind !== value.kind) return null;
    if (value.kind === "writeFile" && value.encoding !== "utf8") return null;
    const input = value.kind === "mkdir" ? { path: value.path, ...(value.recursive === undefined ? {} : { recursive: value.recursive }) }
      : { path: value.path, content: value.content, encoding: value.encoding };
    const parsed = parsePraxaApprovalReviewInput("computer", value.kind, input);
    if (!parsed || (parsed.kind !== "mkdir" && parsed.kind !== "writeFile") || (parsed.kind === "writeFile" && value.utf8Bytes !== parsed.utf8Bytes)) return null;
    return { ...identity, ...parsed };
  }
  if (value.kind !== undefined) return null;
  if (item.reviewKind !== undefined && item.reviewKind !== "exec") return null;
  if (!Array.isArray(value.environmentKeys) || value.environmentKeys.length > 64 || value.environmentKeys.some(key => typeof key !== "string")
    || new Set(value.environmentKeys).size !== value.environmentKeys.length) return null;
  const parsed = parsePraxaApprovalReviewInput("computer", "exec", { command: value.command,
    ...(value.cwd === undefined ? {} : { cwd: value.cwd }), ...(value.timeoutMs === undefined ? {} : { timeoutMs: value.timeoutMs }),
    env: Object.fromEntries(value.environmentKeys.map(key => [key, ""])) });
  return parsed?.kind === "exec" ? { ...identity, command: parsed.command, ...(parsed.cwd === undefined ? {} : { cwd: parsed.cwd }),
    ...(parsed.timeoutMs === undefined ? {} : { timeoutMs: parsed.timeoutMs }), environmentKeys: value.environmentKeys as string[] } : null;
}

/** Compatibility entry point: the exec-only RPC keeps its original payload and validation. */
export function parsePraxaExecReview(value: unknown, item: PraxaApprovalView): PraxaExecReview | null {
  const review = parsePraxaApprovalReview(value, item);
  return review && "command" in review ? review : null;
}
