import { createHash } from "node:crypto";
import { posix } from "node:path";
import type { Approval, Operation, PraxaClient } from "@praxa/agent-sdk";
import { ApprovalDecisionRequestSchema, ApprovalSchema, IdSchema, OperationSchema } from "@praxa/agent-sdk/contracts";
import type { PraxaApprovalReview, PraxaApprovalSnapshot, PraxaApprovalView, PraxaReviewIdentity } from "../shared/praxa-approvals.js";
import { parsePraxaApprovalReviewInput, type PraxaApprovalReviewInput } from "../shared/praxa-approval-review.js";
import { redactSandAutoReviewInlineSecrets } from "../shared/sand-auto-review-redact.js";
import type { PraxaCatalogAddress } from "./praxa-catalog.js";

const METHODS = new Set(["getPraxaApprovals", "revealPraxaApproval", "revealPraxaApprovalExec", "decidePraxaApproval", "resumePraxaApprovedOperation", "reconcilePraxaApprovalOperation"]);
const RESUMABLE = new Set<Operation["state"]>(["waiting_for_device", "waiting_for_provider"]);
const UNCERTAIN = new Set<Operation["state"]>(["outcome_unknown", "needs_reconciliation"]);
const object = (value: unknown): Record<string, unknown> => value != null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const fingerprint = (operation: Operation) => createHash("sha256").update(JSON.stringify([
  operation.id, operation.conversationId, operation.submissionId, operation.resource, operation.capability, operation.action,
  operation.actionFingerprint, operation.snapshotFingerprint, operation.idempotencyKey, operation.selectedAccountId, operation.accountRevision,
  operation.grantId, operation.approvalId, operation.humanIntent,
])).digest("hex");
const safeName = (value: string) => /^[a-z0-9_.:-]{1,100}$/i.test(value) ? value.replaceAll("_", " ") : "saved action";

function safeText(value: string, limit = 300): string {
  return redactSandAutoReviewInlineSecrets(value).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "").slice(0, limit);
}
function commandPreview(value: string): string {
  // Commands may contain credentials even when they are not a named environment field.
  // Quoted values and long opaque literals are omitted from the public review preview.
  const heredoc = /<<-?\s*(?:"[^"\n]+"|'[^'\n]+'|[A-Za-z_][A-Za-z0-9_]*)[^\n]*\n/.exec(value);
  const visible = heredoc ? `${value.slice(0, heredoc.index)}[heredoc script content omitted]` : value;
  return safeText(visible, 8_000)
    .replace(/(\b[A-Z_][A-Z0-9_]*\s*=\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s;]+)/g, "$1…")
    .replace(/((?:--(?:user|proxy-user|cookie|header|data(?:-raw|-binary)?|client-secret|access-key|secret-key|private-key)|-[ubHd])\s+)(?:"[^"\n]*"|'[^'\n]*'|[^\s;]+)/gi, "$1[argument omitted]")
    .replace(/"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)/g, "[quoted value omitted]")
    .replace(/`[^`]*`/g, "[substitution omitted]")
    .replace(/\b[A-Za-z0-9+/_=-]{32,}\b/g, "[opaque value omitted]")
    .slice(0, 2_000);
}

function reviewInput(approval: Approval, operation: Operation) {
  return parsePraxaApprovalReviewInput(operation.capability, operation.action, approval.snapshot.arguments);
}

function publicReview(input: PraxaApprovalReviewInput, identity: PraxaReviewIdentity): PraxaApprovalReview {
  if (input.kind !== "exec") return { ...identity, ...input };
  return { ...identity, command: input.command, ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
    ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }), environmentKeys: Object.keys(input.env ?? {}) };
}

/** The only mutation source is a human decision on a fresh canonical approval and the same saved operation. */
export function createPraxaApprovals(options: {
  readonly client: PraxaClient;
  readonly productId: string;
  readonly resolveConversation: (id: string, signal?: AbortSignal) => Promise<PraxaCatalogAddress>;
  readonly assertCurrent: () => void;
}) {
  let closed = false;
  const inFlight = new Set<string>();
  // Retain only the reviewed identity and content hash, never command text or private contents.
  const revealed = new Map<string, string>();
  const reviewIdentity = (approval: Approval, operation: Operation, input: PraxaApprovalReviewInput) =>
    `${fingerprint(operation)}:${approval.revision}:${operation.revision}:${createHash("sha256").update(JSON.stringify(input)).digest("hex")}`;
  const guard = (signal: AbortSignal) => {
    signal.throwIfAborted(); options.assertCurrent();
    if (closed) throw new Error("The approval workspace changed.");
  };
  const call = async <T,>(work: () => Promise<T>, signal: AbortSignal): Promise<T> => {
    guard(signal);
    let value: T;
    try { value = await work(); }
    catch { guard(signal); throw new Error("The saved approval request could not be confirmed. Refresh the original operation’s status."); }
    guard(signal); return value;
  };
  async function address(args: Record<string, unknown>, signal: AbortSignal): Promise<PraxaCatalogAddress> {
    const result = await call(() => options.resolveConversation(IdSchema.parse(args.agentId), signal), signal);
    if (result.productId !== options.productId) throw new Error("This approval chat belongs to another workspace.");
    return result;
  }
  function bound(approval: Approval, operation: Operation, conversationId: string): void {
    if (approval.productId !== options.productId || approval.conversationId !== conversationId || operation.conversationId !== conversationId
      || approval.operationId !== operation.id || operation.approvalId !== approval.id
      || approval.submissionId !== operation.submissionId || approval.actionFingerprint !== operation.actionFingerprint
      || approval.snapshot.capability !== operation.capability || approval.snapshot.action !== operation.action
      || approval.snapshotFingerprint !== operation.snapshotFingerprint) throw new Error("The saved approval or operation changed. Refresh its current review.");
  }
  function project(approval: Approval, operation: Operation): PraxaApprovalView {
    const argumentsValue = object(approval.snapshot.arguments);
    const input = reviewInput(approval, operation);
    const executable = input?.kind === "exec" ? input : null;
    const details: { label: string; value: string }[] = [];
    const valid = Date.parse(approval.expiresAt) > Date.now();
    const capability = safeName(operation.capability), action = safeName(operation.action);
    details.push({ label: "Action", value: `${capability} · ${action}` });
    if (operation.resource?.kind === "computer") details.push({ label: "Computer", value: operation.resource.id }, { label: "Generation", value: operation.resource.generation });
    if (executable) {
      const cwd = executable.cwd ? posix.normalize(executable.cwd) : null;
      details.push({ label: "Folder", value: cwd === null ? "Computer default (not specified)" : cwd === "/workspace" || cwd.startsWith("/workspace/") ? safeText(cwd) : "Outside the shared workspace (path omitted)" },
        { label: "Command size", value: `${executable.command.length} characters` });
      if (executable.env) details.push({ label: "Environment", value: `${Object.keys(executable.env).length} saved variable values (omitted)` });
      if (executable.timeoutMs === undefined) details.push({ label: "Time limit", value: "Computer default (not specified)" });
    }
    if (input?.kind === "mkdir" || input?.kind === "writeFile") {
      details.push({ label: "Path", value: "Hidden until Reveal" });
      if (input.kind === "writeFile") details.push({ label: "Contents", value: `${input.utf8Bytes} UTF-8 bytes (hidden until Reveal)` });
      else details.push({ label: "Parent directories", value: input.recursive === undefined ? "Default (not specified)" : input.recursive ? "Create missing parents" : "Do not create parents" });
    }
    if (input?.kind === "airbnb_discover") details.push({ label: "Scope", value: "Configured Airbnb MCP catalogue and tool schemas only" },
      { label: "Artifacts", value: input.saveArtifact === true ? "One private saved catalogue artifact" : "None" }, { label: "Unattended grants", value: "None created" });
    if (typeof argumentsValue.timeoutMs === "number" && Number.isSafeInteger(argumentsValue.timeoutMs) && argumentsValue.timeoutMs > 0) details.push({ label: "Time limit", value: `${argumentsValue.timeoutMs / 1000} seconds` });
    if (typeof argumentsValue.maxOutputBytes === "number" && Number.isSafeInteger(argumentsValue.maxOutputBytes) && argumentsValue.maxOutputBytes >= 0) details.push({ label: "Output limit", value: `${argumentsValue.maxOutputBytes} bytes` });
    if (operation.selectedAccountId) details.push({ label: "Connected account", value: operation.selectedAccountId });
    const command = executable ? commandPreview(executable.command) : undefined;
    return {
      id: approval.id, productId: approval.productId, conversationId: approval.conversationId!, operationId: operation.id,
      revision: approval.revision, state: approval.state, expiresAt: approval.expiresAt,
      actionFingerprint: approval.actionFingerprint, snapshotFingerprint: approval.snapshotFingerprint,
      summary: input?.kind === "mkdir" ? "Create the saved directory on Praxa’s Computer" : input?.kind === "writeFile" ? "Write the saved UTF-8 file on Praxa’s Computer"
        : input?.kind === "airbnb_discover" ? input.saveArtifact === true ? "Read and privately save the configured Airbnb tool catalogue" : "Read the configured Airbnb tool catalogue"
        : operation.capability === "computer" && operation.action === "exec" ? "Run the saved command on Praxa’s Computer" : `Allow the saved ${capability} · ${action} action`,
      reviewNotice: executable ? "This preview may omit quoted arguments and script text, environment values, credentials, URL queries and long values. Use Reveal to review the saved command before approving. Approval permits the entire original command, including hidden content, to read or change files and use the network on this Computer."
        : input?.kind === "writeFile" ? "Use Reveal to review the exact saved path and complete UTF-8 contents before approving. This action can replace existing file contents. This local review supports at most 32 KiB; nothing in the revealed contents is omitted."
        : input?.kind === "mkdir" ? "Use Reveal to review the exact saved directory path and parent-directory option before approving."
        : input?.kind === "airbnb_discover" ? input.saveArtifact === true
          ? "Use Reveal to review this one saved catalogue read and private artifact write. It reads the existing configured Airbnb MCP tool catalogue and schemas and creates one private saved catalogue artifact; it cannot search, book or pay, and creates no unattended grant."
          : "Use Reveal to review this one saved catalogue read. It reads the existing configured Airbnb MCP tool catalogue and schemas; it cannot search, book or pay, and creates no artifact or unattended grant."
        : operation.capability === "computer" && operation.action === "writeFile" ? "This local review supports complete UTF-8 files up to 32 KiB. This saved input falls outside those bounds or is malformed; you can deny it here."
        : operation.capability === "research" && operation.action === "airbnb_discover" ? "This local review supports only the configured catalogue read with an optional private artifact write. This saved input is malformed or chooses an unsupported endpoint or tool; you can deny it here."
        : "This desktop review cannot show the relevant details for this action. Approve it from a supported review surface; you can deny the current request here.",
      details, ...(command === undefined ? {} : { commandPreview: command, previewRedacted: command !== argumentsValue.command }),
      ...(input ? { reviewKind: input.kind, requiresReveal: input.kind !== "exec" || command !== input.command } : {}),
      operationRevision: operation.revision, operationState: operation.state, operationIdentity: fingerprint(operation),
      canDecide: valid && approval.state === "pending" && operation.state === "waiting_for_approval",
      canApprove: Boolean(input) && valid && approval.state === "pending" && operation.state === "waiting_for_approval",
      canResume: valid && approval.state === "approved" && RESUMABLE.has(operation.state), canReconcile: UNCERTAIN.has(operation.state),
    };
  }
  async function pair(args: Record<string, unknown>, signal: AbortSignal) {
    const chat = await address(args, signal);
    const approval = ApprovalSchema.parse(await call(() => options.client.approvals.get(IdSchema.parse(args.approvalId), { signal }), signal));
    if (approval.id !== args.approvalId) throw new Error("The current approval identity changed. Refresh its saved review.");
    const operation = OperationSchema.parse(await call(() => options.client.operations.get(approval.operationId, { signal }), signal));
    bound(approval, operation, chat.conversationId);
    if (args.operationId !== operation.id || args.expectedRevision !== approval.revision || args.expectedOperationRevision !== operation.revision
      || args.actionFingerprint !== approval.actionFingerprint || args.snapshotFingerprint !== approval.snapshotFingerprint
      || args.operationIdentity !== fingerprint(operation)) throw new Error("This approval review is out of date. Refresh before deciding or continuing.");
    return { approval, operation, chat };
  }
  async function currentComputer(operation: Operation, signal: AbortSignal) {
    if (operation.resource?.kind !== "computer") return;
    const computer = await call(() => options.client.computer.get({ signal }), signal);
    if (computer.id !== operation.resource.id || computer.generation !== operation.resource.generation || computer.state !== "running") {
      throw new Error("The Computer or generation changed. Refresh the current operation before continuing.");
    }
  }
  async function get(args: Record<string, unknown>, signal: AbortSignal): Promise<PraxaApprovalSnapshot> {
    const chat = await address(args, signal);
    if (args.cursor !== undefined && (typeof args.cursor !== "string" || args.cursor.length > 512)) throw new Error("The approval page is invalid.");
    const page = await call(() => options.client.approvals.list({ conversationId: chat.conversationId, limit: 20,
      ...(typeof args.cursor === "string" ? { cursor: args.cursor } : {}) }, { signal }), signal);
    const items: PraxaApprovalView[] = [];
    for (let offset = 0; offset < page.items.length; offset += 4) {
      const batch = await Promise.all(page.items.slice(offset, offset + 4).map(async raw => {
        const approval = ApprovalSchema.parse(raw);
        const operation = OperationSchema.parse(await call(() => options.client.operations.get(approval.operationId, { signal }), signal));
        bound(approval, operation, chat.conversationId); return project(approval, operation);
      }));
      items.push(...batch);
    }
    guard(signal); return { conversationId: chat.conversationId, items, ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}) };
  }
  return {
    async dispatch(method: string, raw: unknown, signal: AbortSignal): Promise<{ handled: boolean; value?: unknown }> {
      if (!METHODS.has(method)) return { handled: false };
      guard(signal); const args = object(raw);
      if (method === "getPraxaApprovals") return { handled: true, value: await get(args, signal) };
      const lock = IdSchema.parse(args.operationId);
      if (inFlight.has(lock)) throw new Error("A decision on this operation is already pending. Refresh its saved status afterward.");
      inFlight.add(lock);
      try {
        const { approval, operation, chat } = await pair(args, signal);
        if (method === "revealPraxaApproval" || method === "revealPraxaApprovalExec") {
          const input = reviewInput(approval, operation);
          if (!input || (method === "revealPraxaApprovalExec" && input.kind !== "exec") || approval.state !== "pending"
            || operation.state !== "waiting_for_approval" || Date.parse(approval.expiresAt) <= Date.now()) {
            throw new Error("This saved action cannot be revealed from its current review.");
          }
          guard(signal);
          const value = publicReview(input, { approvalId: approval.id, operationId: operation.id,
            operationIdentity: fingerprint(operation), revision: approval.revision, operationRevision: operation.revision,
            actionFingerprint: approval.actionFingerprint, snapshotFingerprint: approval.snapshotFingerprint,
            productId: approval.productId, conversationId: chat.conversationId });
          revealed.set(operation.id, reviewIdentity(approval, operation, input));
          return { handled: true, value };
        }
        let updatedApproval = approval, updatedOperation = operation;
        if (method === "decidePraxaApproval") {
          if (approval.state !== "pending" || operation.state !== "waiting_for_approval" || Date.parse(approval.expiresAt) <= Date.now()) throw new Error("This request is no longer awaiting a current decision.");
          const decision = ApprovalDecisionRequestSchema.parse({ decision: args.decision, expectedRevision: approval.revision,
            actionFingerprint: approval.actionFingerprint, snapshotFingerprint: approval.snapshotFingerprint });
          if (decision.decision === "approve") {
            const input = reviewInput(approval, operation);
            if (!input) throw new Error("This action needs a supported review of its relevant details before approval.");
            if ((input.kind !== "exec" || commandPreview(input.command) !== input.command)
              && revealed.get(operation.id) !== reviewIdentity(approval, operation, input)) {
              throw new Error(input.kind === "exec" ? "Reveal the exact saved command before approving its hidden content."
                : input.kind === "airbnb_discover" ? input.saveArtifact === true ? "Reveal the exact saved catalogue read and private artifact write before approving." : "Reveal the exact saved catalogue read before approving."
                : "Reveal the exact saved path and full file review before approving.");
            }
            await currentComputer(operation, signal);
          }
          updatedApproval = ApprovalSchema.parse(await call(() => options.client.approvals.decide(approval.id, decision, { signal }), signal));
          // This endpoint already continues an approved accepted record on the server.
          // Read that exact record; never submit a replacement command or assume approval proves execution.
          updatedOperation = OperationSchema.parse(await call(() => options.client.operations.get(operation.id, { signal }), signal));
          if (updatedApproval.id !== approval.id || updatedApproval.state !== (decision.decision === "approve" ? "approved" : "denied") || updatedApproval.revision !== approval.revision + 1) throw new Error("The decision needs a fresh saved-status check.");
        } else if (method === "resumePraxaApprovedOperation") {
          if (approval.state !== "approved" || Date.parse(approval.expiresAt) <= Date.now() || !RESUMABLE.has(operation.state)) throw new Error("This saved operation cannot be resumed from its current state. Refresh or reconcile it.");
          await currentComputer(operation, signal);
          updatedOperation = OperationSchema.parse(await call(() => options.client.operations.resume(operation.id, { expectedRevision: operation.revision }, { signal }), signal));
        } else {
          if (!UNCERTAIN.has(operation.state)) throw new Error("Only an uncertain saved operation needs reconciliation.");
          updatedOperation = OperationSchema.parse(await call(() => options.client.operations.reconcile(operation.id, { signal }), signal));
        }
        bound(updatedApproval, updatedOperation, chat.conversationId);
        if (fingerprint(updatedOperation) !== fingerprint(operation)) throw new Error("The original operation identity changed. Refresh its saved status.");
        return { handled: true, value: project(updatedApproval, updatedOperation) };
      } finally { inFlight.delete(lock); }
    },
    dispose() { closed = true; revealed.clear(); },
  };
}

export type PraxaApprovals = ReturnType<typeof createPraxaApprovals>;
