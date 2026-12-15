import { AgentAvatar, type AgentAvatarSize } from "../../conversation/workspace/agent-avatar";
import type { ConversationAgentSummary } from "../../conversation/workspace/model";
import { agentActivityPresentation, SidebarConversationStatus } from "../../conversation/workspace/sidebar-agent-status";
import type { OrgChartAgent } from "./model";

export type OrgChartIdentityAgent = OrgChartAgent & Pick<ConversationAgentSummary,
  "name" | "avatarDataUrl" | "avatarShape" | "avatarColor" | "isSharedRoom" |
  "currentActivity" | "isComposingMessage" | "waitingReason">;

/** The network uses the same identity and factual activity as the agent directory. */
export function OrgChartAgentAvatar({ agent, size, showStatus = true }: {
  agent: OrgChartIdentityAgent;
  size: AgentAvatarSize;
  showStatus?: boolean;
}) {
  const activity = agentActivityPresentation(agent);
  return <span aria-hidden="true" className="sand-org-chart-agent-avatar" data-size={size}>
    <AgentAvatar
      agentId={agent.id}
      name={agent.name}
      dataUrl={agent.avatarDataUrl}
      shape={agent.avatarShape}
      color={agent.avatarColor}
      kind={agent.isSharedRoom ? "shared-room" : agent.isGroup ? "group" : "agent"}
      memberIds={agent.memberIds}
      size={size}
      currentActivity={agent.currentActivity}
      awaitingUserResponse={agent.awaitingUserResponse}
      isRunning={agent.isRunning}
      isComposingMessage={agent.isComposingMessage}
      isStatic={!activity.active}
    />
    {showStatus && activity.phase !== "idle" ? <span className="sand-org-chart-agent-avatar__status">
      <SidebarConversationStatus announceStatus={false} presentation={activity} />
    </span> : null}
  </span>;
}
