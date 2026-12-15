import type { PraxaClient } from "@praxa/agent-sdk";
import { ConnectionInventorySchema } from "@praxa/agent-sdk/contracts";
import type { PraxaCatalogAddress } from "./praxa-catalog.js";

/** Resolve saved human intent afresh; inventory alone never chooses or grants an account. */
export async function readPraxaSelectedAccountId(options: {
  readonly client: Pick<PraxaClient, "connections">;
  readonly address: PraxaCatalogAddress;
  readonly assertCurrent: () => void;
  readonly signal?: AbortSignal;
}): Promise<string | undefined> {
  const guard = () => { options.signal?.throwIfAborted(); options.assertCurrent(); };
  guard();
  const inventory = ConnectionInventorySchema.parse(await options.client.connections.list(
    { conversationId: options.address.conversationId }, options.signal ? { signal: options.signal } : {},
  ));
  guard();
  const selections = Object.entries(inventory.selectedByToolkit ?? {});
  if (!selections.length) return undefined;
  const selected = selections.map(([toolkit, selection]) => {
    const account = inventory.accounts.find(item => item.id === selection.accountId && item.toolkit === toolkit);
    if (!account || account.status !== "connected" || account.revision !== selection.revision
      || account.scopeState !== "known" || inventory.availability !== "known" && toolkit !== "agent_inbox") {
      throw new Error("A selected account changed or is unavailable. Refresh Connections and select it again.");
    }
    return account.id;
  });
  if (selected.length !== 1) {
    throw new Error("This chat has accounts selected for several apps. Add the app account to this message to choose which one to use.");
  }
  return selected[0];
}
