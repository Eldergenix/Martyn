import type { PraxaClient } from "@praxa/agent-sdk";
import { ConnectorAccountReferenceSchema, ConnectorAccountsSchema, type UserMessage } from "@praxa/agent-sdk/contracts";

type MessageAccounts = NonNullable<UserMessage["connectorAccounts"]>;

/** Rich text chooses an account; only canonical API admission grants its use. */
export function praxaMessageAccounts(richText: string | undefined, conversationId: string): MessageAccounts {
  if (!richText) return [];
  const accounts = new Map<string, MessageAccounts[number]>();
  const walk = (value: unknown): void => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const node = value as Record<string, unknown>;
    const attrs = node.attrs && typeof node.attrs === "object" && !Array.isArray(node.attrs)
      ? node.attrs as Record<string, unknown> : null;
    const legacyApp = (node.type === "mention" || node.type === "workflowReference")
      && typeof attrs?.id === "string" && attrs.id.startsWith("mcp:");
    if (legacyApp || node.type === "contextReference" && attrs?.kind === "app") {
      if (node.type !== "contextReference" || attrs?.providerId !== "praxa-connected-account") {
        throw new Error("This app reference is from an earlier account list. Remove it and add the app again.");
      }
      const parsed = ConnectorAccountReferenceSchema.safeParse({ accountId: attrs.accountId,
        toolkit: attrs.accountToolkit, revision: attrs.accountRevision });
      if (!parsed.success || attrs.id !== parsed.data.accountId) throw new Error("This app reference is incomplete. Remove it and add the app again.");
      if (attrs.conversationId !== conversationId) throw new Error("This app reference belongs to another chat. Remove it and add the app again.");
      const selected = parsed.data, previous = accounts.get(selected.toolkit);
      if (previous && (previous.accountId !== selected.accountId || previous.revision !== selected.revision)) {
        throw new Error("Choose one account for each app in this message.");
      }
      accounts.set(selected.toolkit, selected);
      if (accounts.size > 20) throw new Error("Use at most twenty app accounts in one message.");
    }
    if (Array.isArray(node.content)) for (const child of node.content) walk(child);
  };
  // The sender validates the document's size, node count and depth first.
  walk(JSON.parse(richText));
  return accounts.size ? ConnectorAccountsSchema.parse([...accounts.values()]) : [];
}

/** Compatibility and freshness are checked before a first POST. Recovery of an
 * existing admission never depends on an account's later connection state. */
export async function assertPraxaMessageAccounts(client: PraxaClient, conversationId: string,
  accounts: MessageAccounts, fence: () => void, signal?: AbortSignal): Promise<void> {
  if (!accounts.length) return;
  fence(); signal?.throwIfAborted();
  const inventory = await client.connections.list({ conversationId, messageAccountBinding: "per-message-v1" }, signal ? { signal } : {});
  fence(); signal?.throwIfAborted();
  if (inventory.messageAccountBinding !== "per-message-v1") {
    throw new Error("This app reference can't be used by the current agent service yet. Your message hasn't been sent.");
  }
  for (const selected of accounts) {
    const account = inventory.accounts.find(account => account.id === selected.accountId);
    if (!account || account.toolkit !== selected.toolkit || account.revision !== selected.revision || account.status !== "connected"
      || inventory.availability !== "known" && account.toolkit !== "agent_inbox") {
      throw new Error("The selected app account changed or is unavailable. Remove the reference and add the app again.");
    }
  }
}
