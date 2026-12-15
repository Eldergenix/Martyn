import { GenUiActionRequestSchema, GenUiSurfaceSchema, IdSchema, OperationSchema,
  type GenUiSurface, type Operation } from "@praxa/agent-sdk/contracts";
import type { FlueConversationMessage, PraxaClient } from "@praxa/agent-sdk";
import type { CoordinatorGenUiActionResponse } from "../shared/rpc/coordinator.js";
import type { PraxaCatalogAddress } from "./praxa-catalog.js";

const requestSchema = GenUiActionRequestSchema.pick({ surfaceId: true, surfaceRevision: true, actionId: true,
  idempotencyKey: true }).extend({ agentId: IdSchema }).strict();
const surfaceListSchema = GenUiSurfaceSchema.array().max(20);

/** Only SDK materialized data parts can supply action/resource identities. Text and renderer drafts cannot. */
export function currentPraxaGenUiSurface(sources: readonly { agentId: string; messages: readonly FlueConversationMessage[] }[],
  surfaceId: string): GenUiSurface | undefined {
  let latest: GenUiSurface | undefined, owner: string | undefined;
  for (const source of sources) for (const message of source.messages) {
    if (message.role !== "assistant" || message.display !== "visible") continue;
    for (const part of message.parts) {
      if (part.type !== "data-praxa.genui") continue;
      let serialized: string | undefined;
      try { serialized = JSON.stringify(part.data); } catch { continue; }
      if (!serialized || serialized.length > 1_048_576) continue;
      const result = surfaceListSchema.safeParse(part.data);
      if (!result.success || new Set(result.data.map(surface => surface.surfaceId)).size !== result.data.length) continue;
      for (const surface of result.data) {
        if (surface.surfaceId !== surfaceId) continue;
        if (owner !== undefined && owner !== source.agentId) throw new Error("This result has conflicting agent ownership. Refresh the chat.");
        owner = source.agentId;
        if (latest && latest.revision === surface.revision && JSON.stringify(latest) !== JSON.stringify(surface)) {
          throw new Error("This result has conflicting saved content. Refresh the chat.");
        }
        if (!latest || surface.revision > latest.revision) latest = surface;
      }
    }
  }
  return latest;
}

function publicStatus(operation: Operation): CoordinatorGenUiActionResponse {
  return { status: operation.state, operationId: operation.id, revision: operation.revision,
    ...(operation.approvalId ? { approvalId: operation.approvalId } : {}) };
}

/** Explicit clicks invoke the existing authenticated API policy; this adapter never grants or approves authority. */
export function createPraxaGenUiActions(options: {
  readonly client: PraxaClient;
  readonly productId: string;
  readonly resolveConversation: (id: string, signal?: AbortSignal) => Promise<PraxaCatalogAddress>;
  readonly readSurface: (address: PraxaCatalogAddress, surfaceId: string, signal: AbortSignal) => Promise<GenUiSurface | undefined>;
  readonly assertCurrent: () => void;
}) {
  let closed = false;
  const inFlight = new Set<string>();
  const guard = (signal: AbortSignal) => {
    signal.throwIfAborted(); options.assertCurrent();
    if (closed) throw new Error("The result action workspace changed.");
  };
  return {
    async dispatch(method: string, raw: unknown, signal: AbortSignal): Promise<{ handled: boolean; value?: CoordinatorGenUiActionResponse }> {
      if (method !== "invokePraxaGenUiAction") return { handled: false };
      guard(signal);
      const request = requestSchema.parse(raw);
      const address = await options.resolveConversation(request.agentId, signal);
      guard(signal);
      if (address.productId !== options.productId) throw new Error("This result belongs to another workspace.");
      const lock = JSON.stringify([address.conversationId, request.surfaceId, request.actionId]);
      if (inFlight.has(lock)) throw new Error("This saved action is already pending. Refresh its status before continuing.");
      inFlight.add(lock);
      try {
        const surface = await options.readSurface(address, request.surfaceId, signal);
        guard(signal);
        if (!surface || surface.revision !== request.surfaceRevision) throw new Error("This result changed. Refresh it before choosing an action.");
        if (surface.family === "approval" || surface.family === "browser_takeover") {
          throw new Error("Open the existing approval review or Computer control to continue this action.");
        }
        const matches = surface.actions.filter(action => action.actionId === request.actionId);
        const action = matches.length === 1 ? matches[0] : undefined;
        if (!action || action.surfaceRevision !== surface.revision || Date.parse(action.expiresAt) <= Date.now()
          || !surface.sources.some(source => source.kind === "operation" && source.operationId === action.operationId)
          || !surface.sources.some(source => source.kind === "resource")) {
          throw new Error("This saved action changed or expired. Refresh the result.");
        }
        const original = OperationSchema.parse(await options.client.operations.get(action.operationId, { signal }));
        guard(signal);
        if (original.id !== action.operationId || original.conversationId !== address.conversationId) {
          throw new Error("The saved action belongs to another operation or chat.");
        }
        // Uncertain source effects must reconcile their exact saved operation, never execute again.
        if (original.state === "outcome_unknown" || original.state === "needs_reconciliation") {
          return { handled: true, value: publicStatus(original) };
        }
        const current = await options.readSurface(address, request.surfaceId, signal);
        guard(signal);
        if (!current || JSON.stringify(current) !== JSON.stringify(surface) || Date.parse(action.expiresAt) <= Date.now()) {
          throw new Error("This result changed while its action was being reviewed. Refresh it.");
        }
        const input = GenUiActionRequestSchema.parse({ conversationId: address.conversationId,
          surfaceId: surface.surfaceId, surfaceRevision: surface.revision, actionId: action.actionId,
          resourceId: action.resourceId, expectedRevision: action.resourceRevision,
          operationId: original.id, idempotencyKey: request.idempotencyKey });
        // /v1/actions rereads the durable surface and current resource, checks exact revisions,
        // account ownership/expiry, and uses existing approval, execution and reconciliation policy.
        // No retry: transport loss leaves this click unconfirmed with its original idempotency key.
        const operation = OperationSchema.parse(await options.client.actions.invoke(input, { signal }));
        guard(signal);
        if (operation.conversationId !== address.conversationId) throw new Error("The action response belongs to another chat.");
        if (!["task.cancel", "task.retry", "pdf.open"].includes(action.kind) && operation.id !== original.id) {
          throw new Error("The action response changed the original saved operation. Refresh its status.");
        }
        return { handled: true, value: publicStatus(operation) };
      } finally { inFlight.delete(lock); }
    },
    dispose() { closed = true; inFlight.clear(); },
  };
}
