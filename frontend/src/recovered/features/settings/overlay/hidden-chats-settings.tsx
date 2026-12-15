import { useEffect, useId, useRef, useState } from "react";
import type { CursorAuthStatus, DesktopBridge } from "../../../contracts/desktop-bridge";
import type { ProductionCoordinatorClient } from "../../../../production/coordinator-client";
import { projectRendererAgent, projectRendererAgents, type RendererAgent } from "../../../../production/model";
import { SandButton } from "../../../ui/sand-kit-primitives";
import { SandSelect } from "../../../ui/sand-floating-primitives";
import { SandTextField } from "../../../ui/sand-form-primitives";
import "./hidden-chats-settings.css";

export interface HiddenChatsSettingsPanelProps {
  readonly bridge: DesktopBridge;
  readonly coordinatorClient?: ProductionCoordinatorClient | null;
  readonly onOpenChat?: (id: string) => void;
  readonly onRestored?: (id: string) => void;
}

function accountScope(status: CursorAuthStatus): string | null {
  return status.kind === "logged-in" ? status.authId ?? status.email ?? "signed-in" : null;
}

function upsert(agents: readonly RendererAgent[], agent: RendererAgent): RendererAgent[] {
  return [agent, ...agents.filter(item => item.id !== agent.id)];
}

export function HiddenChatsSettingsPanel({ bridge, coordinatorClient, onOpenChat, onRestored }: HiddenChatsSettingsPanelProps) {
  const id = useId();
  const [scope, setScope] = useState<string | null | undefined>(undefined);
  const [agents, setAgents] = useState<RendererAgent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("updated");
  const [reload, setReload] = useState(0);
  const currentScope = useRef(scope);
  currentScope.current = scope;

  useEffect(() => {
    let active = true;
    let revision = 0;
    setScope(undefined);
    const unsubscribe = bridge.cursorAccount.onStatusChanged(status => {
      revision += 1;
      if (active) setScope(accountScope(status));
    });
    const initialRevision = revision;
    void bridge.cursorAccount.getStatus().then(status => {
      if (active && revision === initialRevision) setScope(accountScope(status));
    }).catch(reason => {
      if (!active || revision !== initialRevision) return;
      setScope(null); setError(reason instanceof Error ? reason.message : "Could not load your account.");
    });
    return () => { active = false; currentScope.current = undefined; unsubscribe(); };
  }, [bridge, reload]);

  useEffect(() => {
    let active = true;
    let loadVersion = 0;
    let eventVersion = 0;
    let fullEventVersion = 0;
    const recentUpdates = new Map<string, { version: number; agent: RendererAgent }>();
    setAgents([]); setPendingId(null); setNotice("");
    if (scope == null || coordinatorClient == null) { setLoading(scope === undefined); return; }
    const load = async () => {
      const request = ++loadVersion;
      const startVersion = eventVersion;
      setLoading(true); setError(null);
      try {
        const result = await coordinatorClient.call("listAgents");
        if (!active || request !== loadVersion || fullEventVersion > startVersion) return;
        let next = projectRendererAgents(result);
        for (const update of recentUpdates.values()) if (update.version > startVersion) next = upsert(next, update.agent);
        setAgents(next);
      } catch (reason) {
        if (active && request === loadVersion) setError(reason instanceof Error ? reason.message : "Could not load hidden chats.");
      } finally { if (active && request === loadVersion) setLoading(false); }
    };
    const stopAgents = coordinatorClient.subscribe("agents", value => {
      if (!active) return;
      fullEventVersion = ++eventVersion; recentUpdates.clear();
      setAgents(projectRendererAgents(value)); setLoading(false); setError(null);
    });
    const stopUpdate = coordinatorClient.subscribe("agent-upserted", value => {
      if (!active) return;
      const raw = typeof value === "object" && value != null && "agent" in value ? value.agent : value;
      const agent = projectRendererAgent(raw);
      if (agent == null) return;
      recentUpdates.set(agent.id, { version: ++eventVersion, agent });
      setAgents(current => upsert(current, agent));
    });
    const stopTransport = coordinatorClient.subscribeTransport(state => {
      if (!active) return;
      if (state === "connected") void load();
      else { setLoading(false); setError("Your computer is disconnected. Reconnect to restore hidden chats."); }
    });
    void load();
    return () => { active = false; stopAgents(); stopUpdate(); stopTransport(); };
  }, [coordinatorClient, scope]);

  const restore = async (agent: RendererAgent) => {
    if (coordinatorClient == null || scope == null || pendingId != null) return;
    const expectedScope = scope;
    setPendingId(agent.id); setError(null); setNotice("");
    try {
      await coordinatorClient.call("setAgentHiddenFromSidebar", { id: agent.id, isHidden: false });
      if (currentScope.current !== expectedScope) return;
      setAgents(current => current.map(item => item.id === agent.id ? { ...item, isHidden: false } : item));
      setNotice(`${agent.name} is back in the sidebar.`);
      onRestored?.(agent.id);
    } catch (reason) {
      if (currentScope.current === expectedScope) setError(reason instanceof Error ? reason.message : "Could not restore this chat. Please try again.");
    } finally { if (currentScope.current === expectedScope) setPendingId(null); }
  };

  const hidden = agents.filter(agent => agent.isHidden);
  const filtered = hidden.filter(agent => `${agent.name} ${agent.title ?? ""}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
    .sort((a, b) => sort === "name" ? a.name.localeCompare(b.name) : b.updatedAt - a.updatedAt);

  return <div className="sand-hidden-settings">
    <p className="sand-hidden-settings__description">Hidden chats keep their history and their agents remain active. Restore a chat to show it in the sidebar again.</p>
    <div className="sand-hidden-settings__toolbar">
      <SandTextField id={`${id}-search`} label="Search hidden chats" placeholder="Search chats" type="search" value={query} onChange={event => setQuery(event.target.value)} />
      <SandSelect ariaLabel="Sort hidden chats" value={sort} options={[{ value: "updated", label: "Recently updated" }, { value: "name", label: "Alphabetical" }]} onValueChange={setSort} />
    </div>
    {error == null ? null : <div className="sand-hidden-settings__error"><p role="alert">{error}</p><SandButton variant="secondary" onClick={() => setReload(value => value + 1)}>Retry</SandButton></div>}
    {loading ? <p role="status">Loading hidden chats…</p> : scope == null ? <p className="sand-hidden-settings__description">Sign in to manage hidden chats.</p> : coordinatorClient == null ? <p className="sand-hidden-settings__description">Connect your computer to manage hidden chats.</p> : filtered.length === 0 ? <p className="sand-hidden-settings__empty">{hidden.length === 0 ? "No hidden chats" : "No matching chats"}</p> : <ul className="sand-hidden-settings__list" aria-label="Hidden chats">
      {filtered.map(agent => <li className="sand-hidden-settings__row" key={agent.id}>
        <span className="sand-hidden-settings__avatar" aria-hidden="true">{agent.avatarDataUrl ? <img src={agent.avatarDataUrl} alt="" /> : agent.name.trim().slice(0, 1).toLocaleUpperCase()}</span>
        <div className="sand-hidden-settings__copy"><strong>{agent.name}</strong><span>{agent.isGroup ? agent.memberIds.length > 0 ? `Group · ${agent.memberIds.length} agents` : "Group" : "Chat"}{Number.isFinite(new Date(agent.updatedAt).getTime()) && agent.updatedAt > 0 ? <> · <time dateTime={new Date(agent.updatedAt).toISOString()}>{new Date(agent.updatedAt).toLocaleDateString()}</time></> : null}</span></div>
        {onOpenChat == null ? null : <SandButton variant="secondary" disabled={pendingId != null} onClick={() => onOpenChat(agent.id)}>View</SandButton>}
        <SandButton variant="secondary" disabled={pendingId != null} pending={pendingId === agent.id} onClick={() => void restore(agent)}>{pendingId === agent.id ? "Restoring…" : "Restore"}</SandButton>
      </li>)}
    </ul>}
    <p className="sand-hidden-settings__notice" role="status" aria-live="polite">{notice}</p>
  </div>;
}
