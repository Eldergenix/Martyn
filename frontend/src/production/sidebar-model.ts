import { isPraxaAgent } from "../../../source/shared/agents/entity-kind";

// Pinned sidebar ordering recovered from the shipped pinned rail.
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#L49795

export interface SidebarOrderAgent {
  id: string;
  isPinned?: boolean;
}

export type PinnedMovePosition = "before" | "after";

export interface SidebarConversationEntity extends SidebarOrderAgent {
  entityKind?: "chat" | "agent";
  ownerAgentId?: string;
  isGroup?: boolean;
  isSharedRoom?: boolean;
  memberIds?: readonly string[];
}

/** A chat appears once: an explicit pin/section wins, then its owning agent. */
export function organizeSidebarConversations<T extends SidebarConversationEntity>(
  agents: readonly T[],
  pinnedAgentIds: readonly string[],
  sections: readonly { id: string; isSynthetic: boolean; agents: readonly T[] }[] = []
): { pinned: T[]; agents: T[]; recents: T[]; childrenByAgent: ReadonlyMap<string, readonly T[]> } {
  const { pinned, unpinned } = partitionSidebarAgents(agents, pinnedAgentIds);
  const customSectionIds = new Set(sections.filter((section) => !section.isSynthetic).flatMap((section) => section.agents.map((agent) => agent.id)));
  const ownerIds = new Set(agents.filter(isPraxaAgent).map((agent) => agent.id));
  const childrenByAgent = new Map<string, T[]>();
  const agentFolders: T[] = [];
  const recents: T[] = [];
  for (const item of unpinned) {
    if (customSectionIds.has(item.id)) continue;
    if (isPraxaAgent(item)) {
      agentFolders.push(item);
    } else if (item.entityKind === "chat" && !item.isGroup && !item.isSharedRoom && !item.memberIds?.length && item.ownerAgentId != null && item.ownerAgentId !== item.id && ownerIds.has(item.ownerAgentId)) {
      const children = childrenByAgent.get(item.ownerAgentId) ?? [];
      children.push(item);
      childrenByAgent.set(item.ownerAgentId, children);
    } else {
      // Orphaned chats remain reachable when their agent is hidden or deleted.
      recents.push(item);
    }
  }
  return { pinned, agents: agentFolders, recents, childrenByAgent };
}

export function partitionSidebarAgents<T extends SidebarOrderAgent>(agents: readonly T[], pinnedAgentIds: readonly string[]): { pinned: T[]; unpinned: T[] } {
  const pinnedById = new Map(agents.filter((agent) => agent.isPinned).map((agent) => [agent.id, agent]));
  const pinned: T[] = [];
  const pinnedSet = new Set<string>();
  for (const agentId of pinnedAgentIds) {
    const agent = pinnedById.get(agentId);
    if (agent == null || pinnedSet.has(agent.id)) continue;
    pinned.push(agent);
    pinnedSet.add(agent.id);
  }
  for (const agent of agents) {
    if (agent.isPinned && !pinnedSet.has(agent.id)) {
      pinned.push(agent);
      pinnedSet.add(agent.id);
    }
  }
  return { pinned, unpinned: agents.filter((agent) => !pinnedSet.has(agent.id) && !agent.isPinned) };
}

// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#L49795
export function movePinnedAgent(storedIds: readonly string[], movedId: string, targetId: string, position: PinnedMovePosition): string[] {
  if (movedId === targetId) return [...storedIds];
  const withoutMoved = storedIds.filter((id) => id !== movedId);
  const targetIndex = withoutMoved.indexOf(targetId);
  if (targetIndex < 0) return [...storedIds];
  const insertIndex = position === "before" ? targetIndex : targetIndex + 1;
  return [...withoutMoved.slice(0, insertIndex), movedId, ...withoutMoved.slice(insertIndex)];
}
