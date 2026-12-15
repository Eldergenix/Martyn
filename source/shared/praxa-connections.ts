import type { ConnectionCatalog, ConnectionInventory, ConnectorAccountReference } from "@praxa/agent-sdk/contracts";

/** A saved chip's read target, never a grant or a selected account. */
export interface PraxaConnectionReference extends ConnectorAccountReference {
  readonly conversationId: string;
}

/** Public account metadata only; credentials stay with the shared API. */
export interface PraxaConnectionSnapshot {
  readonly conversationId: string;
  readonly inventory: ConnectionInventory;
  readonly catalog: ConnectionCatalog;
  readonly warning?: string;
  readonly pendingAuthorization?: { readonly requestId: string; readonly toolkit: string; readonly expiresAt: string };
}
