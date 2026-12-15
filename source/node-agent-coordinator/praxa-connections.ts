import type { PraxaClient } from "@praxa/agent-sdk";
import { ConnectionCompleteRequestSchema, ConnectionSelectRequestSchema, IdSchema, ToolkitSlugSchema } from "@praxa/agent-sdk/contracts";
import type { PraxaConnectionSnapshot } from "../shared/praxa-connections.js";
import type { PraxaCatalogAddress } from "./praxa-catalog.js";

const METHODS = new Set(["getPraxaConnections", "refreshPraxaConnections", "authorizePraxaConnection", "completePraxaConnection", "dismissPraxaConnection", "selectPraxaConnection"]);

/** Desktop and mobile select the same canonical account for the same chat. */
export function createPraxaConnections(options: {
  readonly client: PraxaClient;
  readonly resolveConversation: (id: string, signal?: AbortSignal) => Promise<PraxaCatalogAddress>;
  readonly assertCurrent: () => void;
}) {
  let disposed = false;
  const pendingAuthorizations = new Map<string, { conversationId: string; toolkit: string; expiresAt: string }>();
  const fence = (signal: AbortSignal) => {
    signal.throwIfAborted(); options.assertCurrent();
    if (disposed) throw new Error("The connected-account session was closed.");
  };
  const call = async <T>(work: () => Promise<T>, signal: AbortSignal): Promise<T> => {
    fence(signal); const value = await work(); fence(signal); return value;
  };
  async function snapshot(address: PraxaCatalogAddress, signal: AbortSignal): Promise<PraxaConnectionSnapshot> {
    const [inventory, catalog] = await Promise.allSettled([
      call(() => options.client.connections.list({ conversationId: address.conversationId }, { signal }), signal),
      call(() => options.client.connections.catalog({ signal }), signal),
    ]);
    fence(signal);
    if (inventory.status === "rejected") throw inventory.reason;
    for (const [id, authorization] of pendingAuthorizations) if (Date.parse(authorization.expiresAt) <= Date.now()) pendingAuthorizations.delete(id);
    const pending = [...pendingAuthorizations].find(([, authorization]) => authorization.conversationId === address.conversationId);
    return { conversationId: address.conversationId, inventory: inventory.value,
      catalog: catalog.status === "fulfilled" ? catalog.value : { availability: "unknown", toolkits: [] },
      ...(pending ? { pendingAuthorization: { requestId: pending[0], toolkit: pending[1].toolkit, expiresAt: pending[1].expiresAt } } : {}),
      ...(catalog.status === "rejected" ? { warning: "Available services couldn't be loaded. Your connected accounts are shown below." } : {}) };
  }
  return {
    async dispatch(method: string, raw: unknown, signal: AbortSignal): Promise<{ handled: boolean; value?: unknown }> {
      if (!METHODS.has(method)) return { handled: false };
      fence(signal);
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Choose a chat before managing connected accounts.");
      const request = raw as Record<string, unknown>;
      const agentId = IdSchema.parse(request.agentId);
      const address = await call(() => options.resolveConversation(agentId, signal), signal);
      if (method === "getPraxaConnections") return { handled: true, value: await snapshot(address, signal) };
      if (method === "refreshPraxaConnections") {
        await call(() => options.client.connections.refresh({ signal }), signal);
        return { handled: true, value: await snapshot(address, signal) };
      }
      if (method === "authorizePraxaConnection") {
        const toolkit = ToolkitSlugSchema.parse(request.toolkit);
        const catalog = await call(() => options.client.connections.catalog({ signal }), signal);
        if (catalog.availability !== "known" || !catalog.toolkits.some(item => item.slug === toolkit && item.authAvailable)) {
          throw new Error("This service is not available to connect. Refresh the account list.");
        }
        for (const [id, authorization] of pendingAuthorizations) if (Date.parse(authorization.expiresAt) <= Date.now()) pendingAuthorizations.delete(id);
        if ([...pendingAuthorizations.values()].some(authorization => authorization.conversationId === address.conversationId)) {
          throw new Error("Finish or dismiss this chat's pending sign-in before starting another.");
        }
        if (pendingAuthorizations.size >= 20) throw new Error("Finish or let an existing sign-in expire before starting another.");
        const value = await call(() => options.client.connections.authorize({ toolkit }, { signal }), signal);
        const url = new URL(value.redirectUrl);
        if (url.protocol !== "https:" || url.username || url.password) throw new Error("The service did not provide a secure sign-in link.");
        if (Date.parse(value.expiresAt) <= Date.now()) throw new Error("This sign-in request expired. Start again.");
        pendingAuthorizations.set(value.requestId, { conversationId: address.conversationId, toolkit, expiresAt: value.expiresAt });
        return { handled: true, value };
      }
      if (method === "completePraxaConnection" || method === "dismissPraxaConnection") {
        const input = ConnectionCompleteRequestSchema.parse({ requestId: request.requestId });
        const authorization = pendingAuthorizations.get(input.requestId);
        if (!authorization || authorization.conversationId !== address.conversationId || !Number.isFinite(Date.parse(authorization.expiresAt))
          || Date.parse(authorization.expiresAt) <= Date.now()) throw new Error("This sign-in expired or belongs to another chat. Start connecting again.");
        if (method === "completePraxaConnection") await call(() => options.client.connections.complete(input, { signal }), signal);
        pendingAuthorizations.delete(input.requestId);
        // Completion connects an account; only an explicit selection authorizes this chat to use it.
        return { handled: true, value: await snapshot(address, signal) };
      }
      const accountId = IdSchema.parse(request.accountId);
      const input = ConnectionSelectRequestSchema.parse({ conversationId: address.conversationId, revision: request.revision });
      const inventory = await call(() => options.client.connections.list({ conversationId: address.conversationId }, { signal }), signal);
      const account = inventory.accounts.find(item => item.id === accountId);
      if (!account || account.status !== "connected" || account.revision !== input.revision
        || inventory.availability !== "known" && account.toolkit !== "agent_inbox") {
        throw new Error("This account changed or is unavailable. Refresh before selecting it.");
      }
      await call(() => options.client.connections.select(accountId, input, { signal }), signal);
      return { handled: true, value: await snapshot(address, signal) };
    },
    dispose() { disposed = true; pendingAuthorizations.clear(); },
  };
}
