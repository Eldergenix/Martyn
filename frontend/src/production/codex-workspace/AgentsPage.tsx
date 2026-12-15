import { useId, useRef, useState } from "react";
import { isPraxaAgent } from "../../../../source/shared/agents/entity-kind";
import type { ConversationAgentSummary } from "../../recovered/features/conversation/workspace/model";
import { AgentAvatar } from "../../recovered/features/conversation/workspace/agent-avatar";
import { agentActivityLabel, agentActivityPresentation, SidebarConversationStatus } from "../../recovered/features/conversation/workspace/sidebar-agent-status";
import { CursorIcon } from "./CursorIcon";
import { PageInsights } from "./PageInsights";
import { ThemeTab, ThemeTabs } from "../../recovered/ui/theme-tabs";
import "./data-pages.css";
import "./agents-page.css";
import "./page-controls.css";

export interface AgentsPageProps {
  agents: readonly (ConversationAgentSummary & { isGroup?: boolean; description?: string | null; hasUnread?: boolean })[];
  isHostReachable?: boolean;
  rosterLoading?: boolean;
  rosterError?: string | null;
  onCreateAgent(): void;
  onOpenAgent(agentId: string): void;
  onNewAgentChat(agentId: string): void;
  onSetupAgent(agentId: string): void;
}

type AgentFilter = "all" | "working" | "attention";

/** Details are derived from the same roster projection as the visible page. */
export function AgentPageInsights({ pageId, agents, visibleAgents = agents, selectedAgentId, onSelectAgent, isHostReachable, rosterStatus, rosterLoading = false, rosterError, onOpenAgent, onSetupAgent, onNewAgentChat, onCreateAgent, onClearFilters, query }: {
  pageId: "projects" | "org-chart";
  agents: AgentsPageProps["agents"];
  visibleAgents?: AgentsPageProps["agents"];
  selectedAgentId?: string | null;
  onSelectAgent?(agentId: string | null): void;
  isHostReachable?: boolean;
  rosterLoading?: boolean;
  rosterStatus?: "loading" | "ready" | "error" | "unavailable";
  rosterError?: string | null;
  onOpenAgent: AgentsPageProps["onOpenAgent"];
  onSetupAgent?: AgentsPageProps["onSetupAgent"];
  onNewAgentChat?: AgentsPageProps["onNewAgentChat"];
  onCreateAgent?: AgentsPageProps["onCreateAgent"];
  onClearFilters?(): void;
  query?: string;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const readStatus = rosterStatus ?? (rosterError ? "error" : rosterLoading ? "loading" : isHostReachable === false ? "unavailable" : "ready");
  const hasRosterData = agents.length > 0;
  const presentations = new Map(agents.map(agent => [agent.id, agentActivityPresentation({ ...agent, isHostReachable })] as const));
  const working = agents.filter(agent => presentations.get(agent.id)?.active);
  const attention = agents.filter(agent => presentations.get(agent.id)?.attention);
  const rows = [...visibleAgents].sort((left, right) => {
    const weight = (id: string) => presentations.get(id)?.attention ? 2 : presentations.get(id)?.active ? 1 : 0;
    return weight(right.id) - weight(left.id) || right.updatedAt - left.updatedAt;
  }).slice(0, 8);
  const selected = selectedAgentId === undefined
    ? visibleAgents.find(agent => agent.id === selectedId) ?? rows[0] ?? null
    : visibleAgents.find(agent => agent.id === selectedAgentId) ?? null;
  const selectAgent = (agentId: string) => {
    if (selectedAgentId === undefined) setSelectedId(agentId);
    onSelectAgent?.(agentId);
  };
  const activity = selected ? presentations.get(selected.id) : null;
  return <PageInsights pageId={pageId} title={pageId === "org-chart" ? "Agent network" : "Agents"} subtitle={query?.trim() ? `Matches for “${query.trim()}”` : "Reported activity and agent details"} status={readStatus === "error" || readStatus === "unavailable" ? "error" : readStatus} error={rosterError ?? (readStatus === "unavailable" ? "The agent roster is unavailable for this connection." : null)}>
    {isHostReachable === false ? <p className="cw-page-insights__caption">Your computer is disconnected. Activity below reflects the latest received updates.</p> : null}
    {hasRosterData || readStatus === "ready" ? <div className="cw-page-insights__stats">{[[agents.length, "Agents"], [working.length, "Working"], [attention.length, "Need attention"]].map(([count, label]) => <div className="cw-page-insights__stat" key={label}><strong className="cw-page-insights__stat-value">{count}</strong><span className="cw-page-insights__stat-label">{label}</span></div>)}</div> : null}
    <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">{attention.length > 0 ? "Review agent activity" : "Agent overview"}</h3>
      {rows.length === 0 ? <p className="cw-page-insights__empty">{readStatus === "loading" ? "Loading agent details…" : !hasRosterData && readStatus !== "ready" ? "Agent details are unavailable until the roster loads." : agents.length === 0 ? "No agents are available in this workspace yet." : "No agents match the current filters."}</p> : <ul className="cw-page-insights__list">{rows.map(agent => <li key={agent.id}><button type="button" className="cw-page-insights__row" data-selected={selected?.id === agent.id} aria-pressed={selected?.id === agent.id} onClick={() => selectAgent(agent.id)}><span className="cw-page-insights__row-title">{agent.name}</span><span className="cw-page-insights__row-detail">{agentActivityLabel(presentations.get(agent.id)!)}</span></button></li>)}</ul>}
      {visibleAgents.length > rows.length ? <p className="cw-page-insights__caption">Showing {rows.length} of {visibleAgents.length} agents, with attention and active work first.</p> : null}
      {onClearFilters ? <div className="cw-page-insights__actions"><button type="button" onClick={onClearFilters}>Clear filters</button></div> : null}
    </section>
    {selected ? <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">{selected.name}</h3>{selected.description?.trim() ? <p className="cw-page-insights__notes">{selected.description.trim()}</p> : null}<dl className="cw-page-insights__detail-list"><dt>Activity</dt><dd>{activity ? agentActivityLabel(activity) : "No activity reported"}</dd>{selected.lastMessage?.trim() ? <><dt>Latest</dt><dd>{selected.lastMessage.length > 240 ? `${selected.lastMessage.slice(0, 237)}…` : selected.lastMessage}</dd></> : null}</dl><div className="cw-page-insights__actions"><button type="button" onClick={() => onOpenAgent(selected.id)}>Open conversation</button>{onSetupAgent ? <button type="button" onClick={() => onSetupAgent(selected.id)}>Setup</button> : null}{onNewAgentChat ? <button type="button" onClick={() => onNewAgentChat(selected.id)}>New chat</button> : null}</div></section> : null}
    <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">Guidance</h3><p className="cw-page-insights__caption">{!hasRosterData && readStatus !== "ready" ? "Load the agent roster to inspect reported activity and agent details." : attention.length > 0 ? "Open an agent that needs attention to review its request or reported issue." : agents.length === 0 ? "Create an agent with its own instructions and connected accounts to reuse it across conversations." : pageId === "org-chart" ? "Select an agent to inspect its latest reported activity, then open its conversation or setup." : "Use Setup to review an agent’s instructions and connections before starting a new task."}</p>{onCreateAgent ? <div className="cw-page-insights__actions"><button type="button" onClick={onCreateAgent}>Create agent</button></div> : null}</section>
  </PageInsights>;
}

/** Reusable identities live here; ordinary and group conversations stay in chats. */
export function AgentsPage({ agents, isHostReachable, rosterLoading, rosterError, onCreateAgent, onOpenAgent, onNewAgentChat, onSetupAgent }: AgentsPageProps) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<AgentFilter>("all");
  const titleId = useId();
  const resultsId = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  const namedAgents = agents.filter(isPraxaAgent);
  const activityByAgent = new Map(namedAgents.map(agent => [agent.id, agentActivityPresentation({ ...agent, isHostReachable })] as const));
  const matchesActivity = (agent: ConversationAgentSummary, value: AgentFilter) => {
    const activity = activityByAgent.get(agent.id);
    return value === "all" || (value === "working" ? activity?.active : activity?.attention);
  };
  const visible = namedAgents.filter((agent) => matchesActivity(agent, filter) && `${agent.name} ${agent.description ?? ""}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const clearSearch = () => { setQuery(""); searchInput.current?.focus(); };
  const clearFilters = () => { setFilter("all"); clearSearch(); };
  return <section className="cw-data-surface praxa-agents-page" aria-labelledby={titleId}>
    <AgentPageInsights pageId="projects" agents={namedAgents} visibleAgents={visible} isHostReachable={isHostReachable} rosterLoading={rosterLoading} rosterError={rosterError} onOpenAgent={onOpenAgent} onSetupAgent={onSetupAgent} onNewAgentChat={onNewAgentChat} onCreateAgent={onCreateAgent} query={query} onClearFilters={query.trim() || filter !== "all" ? clearFilters : undefined} />
    <header className="cw-data-header">
      <div className="cw-data-header__content cw-data-width">
        <div className="cw-data-header__row">
          <div className="cw-data-header__title"><h1 id={titleId}>Agents</h1></div>
          <div className="cw-data-header__actions"><div className="cw-data-toolbar">
            <div className="cw-data-search" role="search" aria-label="Search agents"><CursorIcon name="search" size={16} /><input ref={searchInput} type="search" autoComplete="off" aria-label="Search agents" placeholder="Search agents" value={query} onChange={(event) => setQuery(event.currentTarget.value)} onKeyDown={(event) => { if (event.key === "Escape" && query) { event.preventDefault(); event.stopPropagation(); clearSearch(); } }} />{query ? <button type="button" aria-label="Clear search" title="Clear search" onClick={clearSearch}><CursorIcon name="close" size={14} /></button> : null}</div>
            <button type="button" className="cw-data-button cw-data-button--primary" onClick={onCreateAgent} aria-label="Create a new Praxa agent"><CursorIcon name="plus" size={14} />Create</button>
          </div></div>
        </div>
      </div>
    </header>
    <div className="cw-data-subtitle cw-data-width"><p>Create an agent with its own instructions and connected accounts, then keep its conversations together.</p></div>
    {namedAgents.length > 0 ? <div className="cw-data-navigation cw-data-width praxa-agent-navigation"><ThemeTabs className="praxa-agent-filters" role="group" aria-label="Filter agents by activity">{([ ["all", "All agents"], ["working", "Working"], ["attention", "Needs attention"] ] as const).map(([value, label]) => {
      const count = namedAgents.filter(agent => matchesActivity(agent, value)).length;
      return <ThemeTab key={value} type="button" role="button" aria-pressed={filter === value} aria-controls={resultsId} aria-label={`${label}, ${count} ${count === 1 ? "agent" : "agents"}`} onClick={() => setFilter(value)}>{label}<span aria-hidden="true">{count}</span></ThemeTab>;
    })}</ThemeTabs></div> : null}
    <div id={resultsId} className="cw-data-browse"><div className="cw-data-stack"><div className="cw-data-content cw-data-width">
      <p className="cw-data-visually-hidden" role="status">{visible.length} {visible.length === 1 ? "agent" : "agents"}{filter === "working" ? " working" : filter === "attention" ? " needing attention" : " shown"}{query.trim() ? ` matching ${query.trim()}` : ""}.</p>
      {visible.length > 0 ? <div className="praxa-agent-directory" role="list" aria-label="Agents">
        {visible.map((agent) => {
          const itemId = `${resultsId}-${encodeURIComponent(agent.id)}`;
          const status = activityByAgent.get(agent.id)!;
          return <article className="praxa-agent-directory__item" role="listitem" key={agent.id}>
            <button className="praxa-agent-directory__identity" type="button" onClick={() => onOpenAgent(agent.id)} aria-label={`Open ${agent.name}`} aria-describedby={`${itemId}-description ${itemId}-status`}>
              <AgentAvatar agentId={agent.id} name={agent.name} dataUrl={agent.avatarDataUrl} color={agent.avatarColor} shape={agent.avatarShape} currentActivity={agent.currentActivity} isRunning={agent.isRunning} isComposingMessage={agent.isComposingMessage} awaitingUserResponse={agent.awaitingUserResponse || null} state={status.active ? undefined : "idle"} size="lg" />
              <span className="praxa-agent-directory__copy"><strong title={agent.name}>{agent.name}</strong><small id={`${itemId}-description`} title={agent.description?.trim() || undefined}>{agent.description?.trim() || "Praxa agent"}</small></span>
              <span className="praxa-agent-directory__status" data-state={status.attention ? "attention" : status.active ? "working" : status.phase} data-phase={status.phase} title={agentActivityLabel(status)}><SidebarConversationStatus presentation={status} announceStatus={false} /><span id={`${itemId}-status`}>{status.label}</span></span>
            </button>
            <div className="praxa-agent-directory__actions">
              <button type="button" className="cw-data-button" onClick={() => onSetupAgent(agent.id)} aria-label={`Set up ${agent.name}`}><CursorIcon name="settings" size={14} />Setup</button>
              <button type="button" className="cw-data-button" onClick={() => onNewAgentChat(agent.id)} aria-label={`New chat with ${agent.name}`}><CursorIcon name="new" size={14} />Chat</button>
            </div>
          </article>;
        })}
      </div> : <div className="cw-data-empty"><div className="cw-data-empty__content">
        <span className="cw-data-empty__icon"><CursorIcon name="person" size={24} /></span>
        <div className="cw-data-empty__text"><h2>{query.trim() ? "No agents found" : filter !== "all" ? (filter === "working" ? "No agents working" : "You’re all caught up") : "Create your first agent"}</h2><p>{query.trim() ? "Try another name or change the activity filter." : filter !== "all" ? "Your agents will appear here when their activity changes." : "Give an agent its own instructions and connected accounts, then start a conversation."}</p></div>
        {!query.trim() && namedAgents.length === 0 ? <button type="button" className="cw-data-button cw-data-button--primary" onClick={onCreateAgent} aria-label="Create a new Praxa agent"><CursorIcon name="plus" size={14} />Create</button> : null}
        {query.trim() || filter !== "all" ? <button type="button" className="cw-data-button" onClick={clearFilters}>Clear filters</button> : null}
      </div></div>}
    </div></div></div>
  </section>;
}
