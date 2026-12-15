import { useMemo, useState } from "react";
import type { OrgChartAgent, OrgChartEdge } from "./model";
import { buildOrgChartEdges } from "./model";
import { OrgChartGraph, type RenderableOrgChartAgent } from "./graph";
import { OrgChartAgentInspector, type OrgChartInspectorAgent } from "./inspector";
import { SandButton, SandIconButton } from "../../../ui/sand-kit-primitives";

// @evidence src/app/dist/renderer/assets/view-D0otXpJy.js#L1

export interface OrgChartWorkspaceProps {
  params: Record<string, never>;
  agents?: readonly (OrgChartAgent | RenderableOrgChartAgent)[];
  rosterStatus?: "loading" | "ready" | "error" | "unavailable";
  rosterError?: string | null;
  isRetrying?: boolean;
  onRetry?(): void;
  selectedAgentId?: string | null;
  onSelectAgent?(agentId: string | null): void;
  onClose?(): void;
  onOpenAgent?(agentId: string): void;
  renderGraph?: (agents: readonly OrgChartAgent[], edges: readonly OrgChartEdge[]) => React.ReactNode;
}

export function orgChartSummary(agents: readonly OrgChartAgent[], edges: readonly OrgChartEdge[]): string {
  const groups = agents.filter((agent) => agent.isGroup).length;
  const agentCount = agents.length - groups;
  const links = edges.filter((edge) => edge.kind === "message").length;
  return `${agentCount} ${agentCount === 1 ? "agent" : "agents"} · ${groups} ${groups === 1 ? "group" : "groups"} · ${links} message ${links === 1 ? "link" : "links"}`;
}

export default function OrgChartWorkspaceView({ agents = [], rosterStatus = "ready", rosterError, isRetrying = false, onRetry, selectedAgentId, onSelectAgent, onClose, onOpenAgent, renderGraph }: OrgChartWorkspaceProps) {
  const edges = buildOrgChartEdges(agents);
  const [localSelectedAgentId, setLocalSelectedAgentId] = useState<string | null>(null);
  const renderableAgents = useMemo(() => agents.filter((agent): agent is OrgChartInspectorAgent => "name" in agent && typeof agent.name === "string"), [agents]);
  const byId = useMemo(() => new Map(renderableAgents.map((agent) => [agent.id, agent])), [renderableAgents]);
  const selection = selectedAgentId === undefined ? localSelectedAgentId : selectedAgentId;
  const selectedAgent = selection == null ? undefined : byId.get(selection);
  const selectAgent = (agentId: string | null) => {
    if (agentId != null && !byId.has(agentId)) return;
    if (selectedAgentId === undefined) setLocalSelectedAgentId(agentId);
    onSelectAgent?.(agentId);
  };
  const graph = renderGraph
    ? renderGraph(agents, edges)
    : <OrgChartGraph agents={renderableAgents as RenderableOrgChartAgent[]} onSelectAgent={selectAgent} selectedAgentId={selectedAgent?.id ?? null} />;
  const hasRosterData = agents.length > 0;
  const showGraph = hasRosterData || rosterStatus === "ready";
  const rosterNotice = rosterStatus === "ready" ? null : <div className="sand-org-chart__roster-state" data-roster-status={rosterStatus}
    role={rosterStatus === "error" ? "alert" : "status"} aria-busy={rosterStatus === "loading" || isRetrying}>
    <p>{rosterStatus === "loading" ? hasRosterData ? "Updating agent network…" : "Loading agent network…"
      : rosterError || (rosterStatus === "error" ? "The latest agent roster could not be loaded." : "The agent network is currently unavailable.")}</p>
    {hasRosterData ? <p>Showing the latest received agents.</p> : null}
    {onRetry && (rosterStatus !== "loading" || isRetrying) ? <SandButton disabled={isRetrying} onClick={onRetry} size="sm" variant="secondary">{isRetrying ? "Retrying…" : "Retry"}</SandButton> : null}
  </div>;
  return <div className="sand-org-chart">
    <header className="sand-org-chart__header">
      <div className="sand-org-chart__heading"><h1>Org chart</h1><small>{showGraph ? orgChartSummary(agents, edges) : "Agent roster not loaded"}</small></div>
      <span aria-hidden="true" style={{ flexGrow: 1 }} />
      <SandIconButton className="sand-org-chart__close" icon="close" label="Close org chart" onClick={onClose} size="md" />
    </header>
    {showGraph ? rosterNotice : null}
    <div className="sand-org-chart__stage">{showGraph ? graph : <div className="sand-org-chart-network__empty">{rosterNotice}</div>}{showGraph && selectedAgent != null ? <OrgChartAgentInspector agent={selectedAgent} byId={byId} onClose={() => selectAgent(null)} onOpenAgent={onOpenAgent} /> : null}</div>
    <footer className="sand-org-chart__footer">Solid links are real agent-to-agent message history; dashed links are group membership. A link lights up while both agents are mid-turn. Scroll to zoom, drag to pan, double-click to reset.</footer>
  </div>;
}
