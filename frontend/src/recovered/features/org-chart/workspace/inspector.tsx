import { SandButton, SandIconButton } from "../../../ui/sand-kit-primitives";
import { agentActivityLabel, agentActivityPresentation } from "../../conversation/workspace/sidebar-agent-status";
import { OrgChartAgentAvatar, type OrgChartIdentityAgent } from "./agent-identity";

// @evidence src/app/dist/renderer/assets/view-D0otXpJy.js#L1
// me/te: exact agent-selection inspector, shared avatar sizes and controls,
// group-member projection, activity labels, and Open chat/Open room callbacks.

export type OrgChartInspectorAgent = OrgChartIdentityAgent;

export interface OrgChartAgentInspectorProps {
  agent: OrgChartInspectorAgent;
  byId: ReadonlyMap<string, OrgChartInspectorAgent>;
  onOpenAgent?(agentId: string): void;
  onClose(): void;
}

export function OrgChartAgentInspector({ agent, byId, onOpenAgent, onClose }: OrgChartAgentInspectorProps) {
  const activity = agentActivityPresentation(agent);
  const members = agent.isGroup
    ? agent.memberIds.map((memberId) => byId.get(memberId)).filter((member): member is OrgChartInspectorAgent => member != null)
    : [];
  const lastActivity = new Date(agent.updatedAt);
  const hasActivityTime = Number.isFinite(lastActivity.getTime());

  return <aside aria-label="Org chart details" className="sand-org-chart-inspector">
    <SandIconButton className="sand-org-chart-inspector__close" icon="close" label="Close details" onClick={onClose} size="sm" />
    <div className="sand-org-chart-inspector__scroll">
      <div className="sand-org-chart-inspector__identity">
        <OrgChartAgentAvatar agent={agent} size="xl" />
        <h2>{agent.name}</h2>
        <span className="sand-org-chart-inspector__activity" data-phase={activity.phase} data-active={activity.active || undefined} data-attention={activity.attention || undefined}>{agentActivityLabel(activity)}</span>
      </div>
      {agent.description?.trim() ? <section className="sand-org-chart-inspector__section">
        <h3>About</h3>
        <p>{agent.description.trim()}</p>
      </section> : null}
      {members.length > 0 ? <section className="sand-org-chart-inspector__section">
        <h3>{members.length} {members.length === 1 ? "member" : "members"}</h3>
        <div className="sand-org-chart-inspector__members">
          {members.slice(0, 12).map((member) => <span key={member.id} title={member.name}><OrgChartAgentAvatar agent={member} showStatus={false} size="md" /></span>)}
          {members.length > 12 ? <span className="sand-org-chart-inspector__member-count">+{members.length - 12}</span> : null}
        </div>
      </section> : null}
      {agent.lastMessage?.length ? <section className="sand-org-chart-inspector__section">
        <h3>Last activity</h3>
        <p>{agent.lastMessage}</p>
        {hasActivityTime ? <time dateTime={lastActivity.toISOString()}>{lastActivity.toLocaleString()}</time> : null}
      </section> : null}
      {onOpenAgent ? <div className="sand-org-chart-inspector__open">
        <SandButton onClick={() => onOpenAgent(agent.id)} size="sm" variant="secondary">{agent.isGroup ? "Open room" : "Open chat"}</SandButton>
      </div> : null}
    </div>
  </aside>;
}
