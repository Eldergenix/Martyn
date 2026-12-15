/** Chats are transcript containers; agents are explicitly created reusable identities. */
export type PraxaEntityKind = "chat" | "agent";
export interface PraxaEntityMetadata {
  readonly entityKind?: PraxaEntityKind;
  readonly ownerAgentId?: string;
}

type Entity = Record<string, unknown>;
function record(value: unknown): Entity | null {
  return value != null && typeof value === "object" && !Array.isArray(value) ? value as Entity : null;
}

/** Missing metadata is deliberately legacy-agent behavior, never a name-based migration. */
export function praxaEntityKind(value: unknown): PraxaEntityKind {
  return record(value)?.entityKind === "chat" ? "chat" : "agent";
}

export function isPraxaAgent(value: unknown): boolean {
  const row = record(value);
  return row != null && praxaEntityKind(row) === "agent" && row.isGroup !== true
    && row.isSharedRoom !== true && row.remoteRoom == null && row.sharedRoomId == null
    && ![row.memberIds, row.memberAgentIds, row.members, row.remoteMembers].some(ids => Array.isArray(ids) && ids.length > 0);
}

/** Resolve against the current account roster. A caller-supplied owner is never authority. */
export function resolvePraxaAgentScopeId(conversationId: string, roster: unknown): string | null {
  if (!Array.isArray(roster)) throw new Error("The current account's conversations are unavailable.");
  const rows = roster.flatMap(value => { const row = record(value); return row == null ? [] : [row]; });
  const conversation = rows.find(row => row.id === conversationId);
  if (conversation == null) throw new Error("This conversation is no longer available in the current account.");
  if (praxaEntityKind(conversation) !== "chat") return isPraxaAgent(conversation) ? conversationId : null;
  if (conversation.ownerAgentId == null) return null;
  const owner = rows.find(row => row.id === conversation.ownerAgentId);
  if (owner == null || !isPraxaAgent(owner)) throw new Error("The Praxa agent for this chat is no longer available.");
  return String(owner.id);
}

/** Retain only explicitly persisted classification fields. */
export function praxaEntityMetadata(value: unknown): PraxaEntityMetadata {
  const row = record(value);
  if (row?.entityKind !== "chat" && row?.entityKind !== "agent") return {};
  return {
    entityKind: row.entityKind,
    ...(row.entityKind === "chat" && typeof row.ownerAgentId === "string" && row.ownerAgentId.length > 0 ? { ownerAgentId: row.ownerAgentId } : {}),
  };
}
