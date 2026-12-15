import type { ConversationAgentSummary } from "./model";
import { agentActivityPresentation } from "./sidebar-agent-status";

export const AGENT_SIDEBAR_STATUSES = [
  { value: "needs-attention", label: "Needs attention" },
  { value: "error", label: "Error" },
  { value: "unread", label: "Unread" },
  { value: "working", label: "Working" },
  { value: "draft", label: "Draft" },
  { value: "done", label: "Done" },
] as const;

export type AgentSidebarStatus = typeof AGENT_SIDEBAR_STATUSES[number]["value"];
export interface AgentSidebarSettings {
  readonly statuses: readonly AgentSidebarStatus[];
  readonly ordering: "updated" | "status";
}

const allStatuses = AGENT_SIDEBAR_STATUSES.map(({ value }) => value);
export const DEFAULT_AGENT_SIDEBAR_SETTINGS: AgentSidebarSettings = {
  statuses: allStatuses,
  ordering: "updated",
};

export function parseAgentSidebarSettings(serialized: string | null): AgentSidebarSettings {
  if (serialized == null) return DEFAULT_AGENT_SIDEBAR_SETTINGS;
  try {
    const parsed: unknown = JSON.parse(serialized);
    if (parsed == null || typeof parsed !== "object" || Array.isArray(parsed)) return DEFAULT_AGENT_SIDEBAR_SETTINGS;
    const input = parsed as { statuses?: unknown; ordering?: unknown };
    const rawStatuses = input.statuses;
    const statuses = Array.isArray(rawStatuses)
      ? allStatuses.filter(status => rawStatuses.includes(status))
      : [];
    return {
      statuses: statuses.length > 0 ? statuses : allStatuses,
      ordering: input.ordering === "status" ? "status" : "updated",
    };
  } catch {
    return DEFAULT_AGENT_SIDEBAR_SETTINGS;
  }
}

export function toggleAgentSidebarStatus(settings: AgentSidebarSettings, status: AgentSidebarStatus): AgentSidebarSettings {
  const selected = new Set(settings.statuses);
  if (selected.has(status)) selected.delete(status);
  else selected.add(status);
  return {
    ...settings,
    statuses: selected.size > 0 ? allStatuses.filter(value => selected.has(value)) : allStatuses,
  };
}

type FilterableAgent = ConversationAgentSummary & { hasUnread?: boolean };

function agentStatus(agent: FilterableAgent, isHostReachable: boolean): AgentSidebarStatus {
  const activity = agentActivityPresentation({ ...agent, isHostReachable });
  if (activity.phase === "unavailable" || activity.phase === "reconciling") return "error";
  if (activity.attention) return "needs-attention";
  if (activity.active) return "working";
  if (agent.draftPrompt?.trim()) return "draft";
  return agent.hasUnread ? "unread" : "done";
}

/** Filter the Agents folders without changing independently pinned or sectioned rows. */
export function projectAgentSidebarFolders<T extends FilterableAgent>(
  folders: readonly T[],
  children: ReadonlyMap<string, readonly T[]>,
  settings: AgentSidebarSettings,
  isHostReachable: boolean,
): { agents: T[]; childrenByAgent: ReadonlyMap<string, readonly T[]> } {
  const selected = new Set(settings.statuses);
  const showAll = allStatuses.every(status => selected.has(status));
  const statuses = new Map<T, AgentSidebarStatus>();
  const statusOf = (agent: T): AgentSidebarStatus => {
    let status = statuses.get(agent);
    if (status == null) {
      status = agentStatus(agent, isHostReachable);
      statuses.set(agent, status);
    }
    return status;
  };
  const matches = (agent: T): boolean => {
    if (showAll) return true;
    const status = statusOf(agent);
    return selected.has(status)
      || selected.has("unread") && (agent.hasUnread === true || status === "working" || status === "needs-attention");
  };
  const compare = (left: T, right: T): number => {
    if (settings.ordering === "status") {
      const priority = allStatuses.indexOf(statusOf(left)) - allStatuses.indexOf(statusOf(right));
      if (priority !== 0) return priority;
    }
    return right.updatedAt - left.updatedAt;
  };
  const childrenByAgent = new Map(children);
  const folderOrder = new Map<T, { status: AgentSidebarStatus; updatedAt: number }>();
  const agents: T[] = [];
  for (const folder of folders) {
    const nested = children.get(folder.id);
    const visibleChildren = nested?.filter(matches).sort(compare) ?? [];
    if (nested != null) childrenByAgent.set(folder.id, visibleChildren);
    if (matches(folder) || visibleChildren.length > 0) {
      let status = statusOf(folder);
      let updatedAt = folder.updatedAt;
      for (const child of visibleChildren) {
        const childStatus = statusOf(child);
        if (allStatuses.indexOf(childStatus) < allStatuses.indexOf(status)) status = childStatus;
        updatedAt = Math.max(updatedAt, child.updatedAt);
      }
      folderOrder.set(folder, { status, updatedAt });
      agents.push(folder);
    }
  }
  agents.sort((left, right) => {
    const leftOrder = folderOrder.get(left)!;
    const rightOrder = folderOrder.get(right)!;
    if (settings.ordering === "status") {
      const priority = allStatuses.indexOf(leftOrder.status) - allStatuses.indexOf(rightOrder.status);
      if (priority !== 0) return priority;
    }
    return rightOrder.updatedAt - leftOrder.updatedAt;
  });
  return { agents, childrenByAgent };
}
