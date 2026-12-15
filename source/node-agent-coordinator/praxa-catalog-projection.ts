import type { AgentProfile, Conversation, Participant } from "@praxa/agent-sdk";

export type PraxaCatalogRow = Record<string, unknown> & { id: string; name: string; updatedAt: number };
export type PraxaCatalogDisplayState = { unread?: boolean; hidden?: boolean; notifications?: boolean; notifyOnUpdates?: boolean;
  isBusy?: boolean; currentActivity?: unknown; waitingReason?: string | undefined;
  unconfirmedClientNonces?: readonly string[]; awaitingUserResponse?: unknown };

function time(value?: string): number {
  const parsed = value == null ? NaN : Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function primaryPraxaConversation(profileId: string, conversations: readonly Conversation[], preferred?: ReadonlyMap<string, string>, opened?: ReadonlyMap<string, string>): Conversation | undefined {
  const direct = conversations.filter(row => row.agentId === profileId && row.kind === "direct" && !row.deleted && !row.archived);
  return direct.find(row => row.id === opened?.get(profileId)) ?? direct.find(row => row.id === preferred?.get(profileId)) ?? direct.find(row => row.main)
    ?? direct.slice().sort((left, right) => time(left.createdAt) - time(right.createdAt) || left.id.localeCompare(right.id))[0];
}

/** The profile that runs general "New chat" conversations: the account's main chat owner, else the shared assistant. */
export function generalAssistantProfileId(profiles: readonly AgentProfile[], conversations: readonly Conversation[]): string | undefined {
  const main = conversations.find(conversation => conversation.main && !conversation.deleted && !conversation.archived);
  return (profiles.find(profile => profile.id === main?.agentId)
    ?? profiles.find(profile => profile.id === "assistant")
    ?? profiles.find(profile => /^(praxa|default)$/i.test(profile.id) || /^praxa$/i.test(profile.name)) ?? profiles[0])?.id;
}

/** A renderer projection of canonical resources; these rows are never a second store. */
export function projectPraxaRoster(
  profiles: readonly AgentProfile[], conversations: readonly Conversation[],
  participants: ReadonlyMap<string, readonly Participant[]> = new Map(),
  options: { activeId?: string; preferredConversations?: ReadonlyMap<string, string>; openedConversations?: ReadonlyMap<string, string>; display?: ReadonlyMap<string, PraxaCatalogDisplayState> } = {},
): PraxaCatalogRow[] {
  const profileById = new Map(profiles.map(profile => [profile.id, profile]));
  const generalId = generalAssistantProfileId(profiles, conversations);
  const common = (rowId: string, name: string, updatedAt: number): PraxaCatalogRow => {
    const state = options.display?.get(rowId);
    return { id: rowId, name, updatedAt, isActive: rowId === options.activeId,
      isRunning: state?.isBusy === true, isComposingMessage: false, currentActivity: state?.currentActivity ?? null,
      waitingReason: state?.waitingReason ?? null,
      unconfirmedClientNonces: state?.unconfirmedClientNonces ?? [],
      lastEntry: null, lastMessageId: null,
      lastMessagePreview: null, newestEntryId: null, hasUnread: state?.unread ?? false,
      unreadCount: state?.unread ? 1 : 0, lastViewedAt: 0, lastActivityAt: updatedAt,
      awaitingUserResponse: state?.awaitingUserResponse ?? null, notificationsEnabled: state?.notifications ?? false,
      notifyOnUpdatesEnabled: state?.notifyOnUpdates ?? true, isHiddenFromSidebar: state?.hidden ?? false,
      avatarDataUrl: null, avatarVersion: null, origin: "user", conversationPartnerIds: [],
    };
  };
  const rows: PraxaCatalogRow[] = profiles.map(profile => {
    const conversation = primaryPraxaConversation(profile.id, conversations, options.preferredConversations, options.openedConversations);
    return { ...common(profile.id, profile.name, time(conversation?.updatedAt)), entityKind: "agent",
      description: profile.description ?? "", instructions: profile.instructions ?? "",
      capabilities: profile.capabilities, editable: profile.editable !== false, revision: profile.revision,
      avatarShape: profile.markId ?? null, avatarColor: null, isGroup: false, memberIds: [],
      ...(conversation == null ? {} : { conversationId: conversation.id, productId: conversation.productId }),
      canonicalAgentId: profile.id,
    };
  });
  for (const conversation of conversations) {
    if (conversation.deleted) continue;
    // Only acknowledged imported DMs and the account's main chat live under profiles.
    // Other chats keep their canonical conversation IDs even when a profile opens them.
    if (conversation.kind === "direct" && (conversation.main || options.preferredConversations?.get(conversation.agentId) === conversation.id)) continue;
    const members = (participants.get(conversation.id) ?? []).filter(member => member.kind === "agent" && member.state === "active" && member.agentId);
    const profile = profileById.get(conversation.agentId);
    rows.push({ ...common(conversation.id, conversation.title || profile?.name || "New chat", time(conversation.updatedAt)),
      // General chats run on the shared assistant but surface as owner-less rows so the sidebar lists them under
      // Recents instead of nesting them under the assistant's folder; canonicalAgentId keeps routing intact.
      entityKind: "chat", ...(conversation.kind === "direct" && conversation.agentId === generalId ? {} : { ownerAgentId: conversation.agentId }),
      description: "", title: conversation.title,
      isGroup: conversation.kind === "room", memberIds: members.map(member => member.agentId!),
      participants: participants.get(conversation.id) ?? [], isHiddenFromSidebar: conversation.archived || options.display?.get(conversation.id)?.hidden === true,
      isPinned: conversation.starred === true, revision: conversation.revision,
      conversationId: conversation.id, productId: conversation.productId, canonicalAgentId: conversation.agentId,
      ...(conversation.visibility === "group" ? { isSharedRoom: true, sharedRoomId: conversation.id } : {}),
    });
  }
  return rows.sort((left, right) => right.updatedAt - left.updatedAt || left.name.localeCompare(right.name));
}
