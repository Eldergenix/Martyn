import { isPraxaAgent } from "../../../source/shared/agents/entity-kind";

interface ConversationIdentity {
  id: string;
  entityKind?: "chat" | "agent";
  ownerAgentId?: string;
  isGroup?: boolean;
  isSharedRoom?: boolean;
  memberIds?: readonly string[];
}

/** General chats keep their own surface; owned chats display their saved agent. */
export function conversationAgentIdentity<T extends ConversationIdentity>(conversation: T | null | undefined, roster: readonly T[]): T | null {
  if (!conversation) return null;
  if (isPraxaAgent(conversation)) return conversation;
  if (conversation.entityKind !== "chat" || conversation.isGroup || conversation.isSharedRoom || conversation.memberIds?.length) return null;
  return roster.find(agent => agent.id === conversation.ownerAgentId && isPraxaAgent(agent)) ?? null;
}
