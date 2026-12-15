import { createHash } from "node:crypto";
import type { Approval, PraxaClient } from "@praxa/sdk";
import type { PraxaApprovalView, PraxaPlatformReview } from "../shared/praxa-approvals.js";
import { redactSandAutoReviewInlineSecrets } from "../shared/sand-auto-review-redact.js";
import type { PraxaCatalogAddress } from "./praxa-catalog.js";
import { reviewablePlatformBrowserArguments } from "./praxa-platform-browser-review.js";

const methods = new Set(["getPraxaApprovals", "revealPraxaApproval", "revealPraxaApprovalExec", "decidePraxaApproval",
  "resumePraxaApprovedOperation", "reconcilePraxaApprovalOperation"]);
const noExpiry = "9999-12-31T23:59:59.999Z";
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const identity = (item: Approval) => hash([item.id, item.operationId, item.userId, item.productId, item.conversationId,
  item.submissionId, item.revision, item.intent]);
function reviewable(item: Approval): boolean {
  const value = JSON.stringify(item.intent.arguments, null, 2);
  return value.length <= 32_768 && (/^praxa_browser_(?:navigate|click|fill|press)$/.test(item.intent.toolName)
    ? reviewablePlatformBrowserArguments(item.intent.toolName, item.intent.arguments)
    : redactSandAutoReviewInlineSecrets(value) === value);
}
function present(item: Approval): PraxaApprovalView {
  const valid = !item.intent.expiresAt || Date.parse(item.intent.expiresAt) > Date.now();
  const pending = item.status === "pending" && valid;
  return { id: item.id, productId: item.productId, conversationId: item.conversationId, operationId: item.operationId,
    revision: item.revision, state: item.status === "rejected" ? "denied" : item.status,
    expiresAt: item.intent.expiresAt ?? noExpiry, actionFingerprint: item.intent.hash, snapshotFingerprint: hash(item.intent),
    summary: redactSandAutoReviewInlineSecrets(item.intent.summary).slice(0, 4000),
    details: [{ label: "Tool", value: item.intent.toolName.slice(0, 300) },
      ...(item.intent.selectedAccountId ? [{ label: "Connected account", value: item.intent.selectedAccountId.slice(0, 300) }] : [])],
    reviewKind: "platform", requiresReveal: true,
    reviewNotice: reviewable(item) ? "Reveal the exact saved action before allowing it once. This decision does not create an unattended grant."
      : "These arguments cannot be safely shown within this review. You can deny the request here.",
    operationRevision: item.revision, operationIdentity: identity(item),
    operationState: item.status === "pending" ? "waiting_for_approval" : item.status === "approved" ? "accepted" : "cancelled",
    canDecide: pending, canApprove: pending && reviewable(item), canResume: false, canReconcile: false };
}

/** A platform review is bound to its immutable intent; approving never resubmits the tool. */
export function createPraxaPlatformApprovals(options: {
  client: PraxaClient; userId: string; productId: string; assertCurrent: () => void;
  resolveConversation: (id: string, signal?: AbortSignal) => Promise<PraxaCatalogAddress>;
  isPlatform: (id: string, options?: { signal?: AbortSignal }) => Promise<boolean>;
}) {
  const revealed = new Set<string>(), inFlight = new Set<string>(); let closed = false;
  const guard = (signal: AbortSignal) => { signal.throwIfAborted(); options.assertCurrent(); if (closed) throw new Error("The approval account changed."); };
  function bound(item: Approval, address: PraxaCatalogAddress): void {
    if (item.userId !== options.userId || item.productId !== options.productId || item.conversationId !== address.conversationId) {
      throw new Error("The approval belongs to another account or chat.");
    }
  }
  return {
    async dispatch(method: string, raw: unknown, signal: AbortSignal): Promise<{ handled: boolean; value?: unknown }> {
      if (!methods.has(method)) return { handled: false };
      guard(signal);
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Choose a saved approval.");
      const args = raw as Record<string, unknown>;
      if (typeof args.agentId !== "string") throw new Error("Choose the approval’s chat.");
      const address = await options.resolveConversation(args.agentId, signal); guard(signal);
      if (!await options.isPlatform(address.conversationId, { signal })) return { handled: false };
      guard(signal);
      if (method === "getPraxaApprovals") {
        const items = await options.client.approvals.list({ conversationId: address.conversationId, signal }); guard(signal);
        for (const item of items) bound(item, address);
        const offset = args.cursor === undefined ? 0 : typeof args.cursor === "string" && args.cursor.startsWith("platform:")
          ? items.findIndex(item => item.id === args.cursor!.toString().slice(9)) + 1 : -1;
        if (offset < 0 || args.cursor !== undefined && offset === 0) throw new Error("Refresh this approval page.");
        const selected = items.slice(offset, offset + 20);
        return { handled: true, value: { conversationId: address.conversationId, items: selected.map(present),
          ...(offset + selected.length < items.length ? { nextCursor: `platform:${selected.at(-1)!.id}` } : {}) } };
      }
      if (typeof args.approvalId !== "string") throw new Error("Choose a saved approval.");
      if (inFlight.has(args.approvalId)) throw new Error("A decision is pending. Refresh this same approval afterward.");
      const id = args.approvalId; inFlight.add(id);
      try {
        const item = await options.client.approvals.get(id, { signal }); guard(signal); bound(item, address);
        const view = present(item), fingerprint = identity(item);
        if (item.id !== id || args.operationId !== item.operationId || args.expectedRevision !== item.revision
          || args.expectedOperationRevision !== view.operationRevision || args.actionFingerprint !== view.actionFingerprint
          || args.snapshotFingerprint !== view.snapshotFingerprint || args.operationIdentity !== fingerprint) throw new Error("This approval changed. Refresh its exact saved action.");
        if (method === "revealPraxaApproval") {
          if (!view.canApprove) throw new Error("The saved action is unavailable for review.");
          const value: PraxaPlatformReview = { kind: "platform", approvalId: id, operationId: item.operationId,
            operationIdentity: fingerprint, revision: item.revision, operationRevision: view.operationRevision,
            actionFingerprint: view.actionFingerprint, snapshotFingerprint: view.snapshotFingerprint,
            productId: item.productId, conversationId: item.conversationId, toolName: item.intent.toolName,
            argumentsJson: JSON.stringify(item.intent.arguments, null, 2),
            ...(item.intent.selectedAccountId ? { selectedAccountId: item.intent.selectedAccountId } : {}) };
          revealed.add(fingerprint); return { handled: true, value };
        }
        if (method !== "decidePraxaApproval") throw new Error("Refresh the original platform submission to inspect its outcome; it cannot be replayed here.");
        if (!view.canDecide || args.decision !== "approve" && args.decision !== "deny") throw new Error("This request is not awaiting that decision.");
        if (args.decision === "approve" && (!view.canApprove || !revealed.has(fingerprint))) throw new Error("Reveal the exact saved action before approving.");
        const updated = await options.client.approvals.respond(id, { decision: args.decision === "approve" ? "approve" : "reject",
          intentHash: item.intent.hash, expectedRevision: item.revision }, { signal }); guard(signal); bound(updated, address);
        if (updated.id !== id || updated.operationId !== item.operationId || updated.intent.hash !== item.intent.hash
          || updated.revision !== item.revision + 1 || updated.status !== (args.decision === "approve" ? "approved" : "rejected")) {
          throw new Error("The decision needs a fresh read of this original approval.");
        }
        revealed.delete(fingerprint); return { handled: true, value: present(updated) };
      } finally { inFlight.delete(id); }
    },
    dispose() { closed = true; revealed.clear(); },
  };
}
