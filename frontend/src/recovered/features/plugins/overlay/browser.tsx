import { ThemeTab, ThemeTabs } from "../../../ui/theme-tabs";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { SandMenuContent, SandMenuItem, SandMenuRoot, SandMenuTrigger } from "../../../ui/sand-floating-primitives";
import { createPortal } from "react-dom";
import type { McpServerSummary, McpToolSummary, PluginVariableField } from "../../../contracts/desktop-bridge";
import { createPluginServerToolsController, type PluginServerToolsController } from "./server-tools";
import { createPluginPrivateSkillCopyController, pluginBrowserServerItem, pluginPrivateSkillMarketplaceUrl } from "./desktop";
import { PluginGitHubAuthBanner, type PluginGitHubAuthBannerProps } from "./github-auth-banner";
import { canRenamePluginAccount, canUpdatePrivateSkill, groupPluginServerAccounts, missingRequiredPluginFields, normalizePluginSetupValues, pluginAccountAction, pluginAccountLabel, pluginPrivateSkillSourceLabel, pluginPrivateSkillSubtitle, pluginTeamPolicyActions, pluginTeamPolicyLabel, togglePluginTool, type PluginInstallMode, type PluginPrivateSkill, type PluginSkillPublishTargets } from "./model";
import { CursorIcon, type CursorIconName } from "../../../../production/codex-workspace/CursorIcon";
import { CodexIcon } from "../../../../production/codex-workspace/CodexIcon";
import { PageInsights } from "../../../../production/codex-workspace/PageInsights";
import { TOOL_ASSET_URLS } from "../../onboarding/signed-in/tool-assets";
import { pluginsReferenceIdentity, pluginsReferenceKey, resolvePluginsReference, type PluginsInitialReference, type PluginsReferenceResolution } from "./reference";
import "./browser.css";

// @evidence src/app/dist/renderer/assets/view-B5Ug8wEm.js#L802

export type PluginBrowserTab = "marketplace" | "yours";
/** Retained for the recovered filter projection API. The production view uses the shipped two-axis filter below. */
export type PluginFilter = "all" | "installed" | "needs-attention";
export type PluginTypeFilter = "all" | "connectors" | "skills";
export type PluginOwnershipFilter = "all" | "team" | "public";
export interface PluginFilterState {
  type: PluginTypeFilter;
  ownership: PluginOwnershipFilter;
}

export type PluginBrowserItem = {
  iconUrl?: string;
  /** Stable catalog name, retained when an installed server has a custom display name. */
  logoName?: string;
} & (
  | {
      kind: "plugin";
      id: string;
      displayName: string;
      description: string;
      publisher?: string;
      installed: boolean;
      fields?: readonly PluginVariableField[];
      installMode?: PluginInstallMode;
      hasTeamConfiguredVariables?: boolean;
      busy?: boolean;
    }
  | {
      kind: "server";
      id: string;
      displayName: string;
      description: string;
      accountLabel?: string;
      accountSlots?: McpServerSummary[];
      policy?: PluginInstallMode;
      url?: string;
      status: "connected" | "authentication-required" | "initializing" | "disconnected" | "disabled-by-team-admin-policy" | "failed";
      busy?: boolean;
    }
  | {
      kind: "workflow";
      id: string;
      displayName: string;
      description: string;
      enabled: boolean;
      sourceUrl?: string;
      busy?: boolean;
    });

// @evidence src/app/dist/renderer/assets/view-B5Ug8wEm.js#byteOffset=23255 (Hl applies the type/ownership filter to private skills)
// @evidence recovered/frontend/app/assets/view-B5Ug8wEm.js#byteOffset=28963 (Windows private-skill filter projection)
export function filterPluginPrivateSkills(
  skills: readonly PluginPrivateSkill[],
  filter: PluginFilterState,
  query: string
): PluginPrivateSkill[] {
  const needle = query.trim().toLocaleLowerCase();
  return skills.filter((skill) => {
    if (filter.type === "connectors") return false;
    if (filter.ownership === "team" && skill.source !== "plugin") return false;
    if (filter.ownership === "public" && skill.source === "plugin") return false;
    return needle.length === 0 || `${skill.name} ${skill.description}`.toLocaleLowerCase().includes(needle);
  });
}

export interface PluginsBrowserProps {
  presentation?: "dialog" | "page";
  onRefresh?(): Promise<void> | void;
  items: readonly PluginBrowserItem[];
  githubAuth?: PluginGitHubAuthBannerProps;
  catalog?: readonly {
    id: string;
    name?: string;
    iconUrl?: string;
    connectors: readonly unknown[];
    skills: readonly unknown[];
    fields?: readonly PluginVariableField[];
    marketplace?: { ownership: "team" | "user" };
  }[];
  servers?: readonly McpServerSummary[];
  catalogLoading?: boolean;
  catalogError?: string | null;
  /** Opens an exact retained context identity. Remount to reactivate a dismissed identity. */
  initialReference?: PluginsInitialReference;
  privateSkills?: readonly PluginPrivateSkill[];
  privateSkillsAgentId?: string | null;
  privateSkillsLoading?: boolean;
  privateSkillsError?: string | null;
  onRefreshPrivateSkills?(): Promise<void> | void;
  onDeletePrivateSkill?(workflowId: string): Promise<void>;
  onUpdatePrivateSkill?(workflowId: string, spec: { name: string; description: string; body: string; trigger: PluginPrivateSkill["trigger"]; sourceRef: PluginPrivateSkill["sourceRef"] }): Promise<void>;
  onLoadPublishTargets?(): Promise<PluginSkillPublishTargets>;
  onPublishPrivateSkill?(workflowId: string, teamId: string): Promise<void>;
  onResyncPrivateSkill?(workflowId: string): Promise<void>;
  onUnpublishPrivateSkill?(workflowId: string): Promise<string | null>;
  // @evidence src/app/dist/renderer/assets/view-B5Ug8wEm.js#byteOffset=44463 (Mac private row toggle)
  // @evidence recovered/frontend/app/assets/view-B5Ug8wEm.js#byteOffset=55241 (Windows private row toggle)
  onTogglePrivateSkill?(workflowId: string, isEnabled: boolean): Promise<void>;
  privateSkillsTogglePendingId?: string | null;
  initialQuery?: string;
  initialTab?: PluginBrowserTab;
  onAuthenticate?(serverId: string, accountKey?: string): void;
  onAddAccount?(serverId: string, label: string): void;
  onRenameAccount?(args: { serverId: string; accountKey: string; newAccountKey: string }): void;
  onRemoveAccount?(args: { serverId: string; accountKey: string }): void;
  onInstall?(pluginId: string, values?: Record<string, string>, hasTeamConfiguredVariables?: boolean): Promise<void> | void;
  onEditSetup?(pluginId: string, values: Record<string, string>): Promise<void> | void;
  onRemove?(item: PluginBrowserItem): void;
  onToggleWorkflow?(workflowId: string, enabled: boolean): void;
  onLoadServerTools?(serverId: string): Promise<McpToolSummary[]>;
  onToggleServerTool?(serverId: string, toolName: string): Promise<McpToolSummary[]>;
}

export function filterPluginItems(
  items: readonly PluginBrowserItem[],
  tab: PluginBrowserTab,
  filter: PluginFilter,
  query: string
): PluginBrowserItem[] {
  const needle = query.trim().toLocaleLowerCase();
  return items.filter((item) => {
    const belongsToTab = tab === "marketplace" ? item.kind === "plugin" : item.kind !== "plugin" || item.installed;
    if (!belongsToTab) return false;
    if (filter === "installed" && !((item.kind === "plugin" && item.installed) || item.kind !== "plugin")) return false;
    if (filter === "needs-attention" && !(item.kind === "server" && item.status !== "connected")) return false;
    return needle.length === 0 || `${item.displayName} ${item.description}`.toLocaleLowerCase().includes(needle);
  });
}

export function PluginsBrowser({
  presentation = "dialog",
  onRefresh,
  items,
  githubAuth,
  catalog = [],
  servers = [],
  catalogLoading = false,
  catalogError = null,
  initialReference,
  initialQuery = "",
  initialTab = "marketplace",
  onAuthenticate,
  onAddAccount,
  onRenameAccount,
  onRemoveAccount,
  onInstall,
  onEditSetup,
  onRemove,
  onToggleWorkflow,
  onLoadServerTools,
  onToggleServerTool,
  privateSkills = [],
  privateSkillsAgentId = null,
  privateSkillsLoading = false,
  privateSkillsError = null,
  onRefreshPrivateSkills,
  onDeletePrivateSkill,
  onUpdatePrivateSkill,
  onLoadPublishTargets,
  onPublishPrivateSkill,
  onResyncPrivateSkill,
  onUnpublishPrivateSkill,
  onTogglePrivateSkill,
  privateSkillsTogglePendingId = null
}: PluginsBrowserProps) {
  const [tab, setTab] = useState<PluginBrowserTab>(initialTab);
  const [marketplaceFilter, setMarketplaceFilter] = useState<PluginFilterState>({ type: "all", ownership: "all" });
  const [yoursFilter, setYoursFilter] = useState<PluginFilterState>({ type: "all", ownership: "all" });
  const [query, setQuery] = useState(initialQuery);
  const [pageSection, setPageSection] = useState<"plugins" | "skills">("plugins");
  const [skillsQuery, setSkillsQuery] = useState("");
  const [showAllSkills, setShowAllSkills] = useState(false);
  const [manageSkills, setManageSkills] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedPrivateSkillId, setSelectedPrivateSkillId] = useState<string | null>(null);
  const [dismissedReferenceKey, setDismissedReferenceKey] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [navigationTarget, setNavigationTarget] = useState<HTMLElement | null>(null);
  const directoryId = useId();
  const referenceKey = initialReference == null ? null : pluginsReferenceKey(initialReference);
  const activeReference = initialReference != null && referenceKey !== dismissedReferenceKey ? initialReference : null;
  const referenceResolution = activeReference == null ? null : resolvePluginsReference(activeReference, {
    items, servers, catalog, catalogLoading, catalogError,
    privateSkills, privateSkillsAgentId, privateSkillsLoading, privateSkillsError
  });
  const activePageSection = activeReference?.kind === "skill" ? "skills" : pageSection;
  const leaveDetail = (section: "plugins" | "skills" = activePageSection) => {
    setDismissedReferenceKey(referenceKey);
    setSelectedId(null);
    setSelectedPrivateSkillId(null);
    setPageSection(section);
    if (section === "skills" && presentation === "dialog") setTab("yours");
  };
  useEffect(() => { setQuery(initialQuery); }, [initialQuery]);
  useEffect(() => {
    setNavigationTarget(presentation === "page" ? document.getElementById("cw-contextual-navigation") : null);
  }, [presentation]);
  const activeFilter = tab === "marketplace" ? marketplaceFilter : yoursFilter;
  const setActiveFilter = tab === "marketplace" ? setMarketplaceFilter : setYoursFilter;
  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return items.filter((item) => {
      const belongsToTab = tab === "marketplace" ? item.kind === "plugin" : item.kind !== "plugin" || item.installed;
      if (!belongsToTab) return false;
      const facts = item.kind === "plugin" ? catalog.find((entry) => entry.id === item.id) : null;
      if (item.kind === "plugin" && activeFilter.type === "connectors" && (facts?.connectors.length ?? 0) === 0) return false;
      if (item.kind === "plugin" && activeFilter.type === "skills" && (facts?.skills.length ?? 0) === 0) return false;
      if (item.kind === "plugin" && activeFilter.ownership === "team" && facts?.marketplace?.ownership !== "team") return false;
      if (item.kind === "plugin" && activeFilter.ownership === "public" && facts?.marketplace?.ownership === "team") return false;
      return needle.length === 0 || `${item.displayName} ${item.description}`.toLocaleLowerCase().includes(needle);
    });
  }, [activeFilter, catalog, items, query, tab]);
  const selected = referenceResolution?.status === "ready" ? referenceResolution.item ?? null
    : activeReference != null || selectedId == null ? null : items.find((item) => `${item.kind}:${item.id}` === selectedId) ?? null;
  const selectedPluginConnections = useMemo(() => {
    if (selected?.kind !== "plugin" || !selected.installed) return [];
    const ownedServers = servers.filter(server => server.pluginId === selected.id || server.pluginId == null && server.id === selected.id);
    const metadata = catalog.find(entry => entry.id === selected.id);
    return [...groupPluginServerAccounts(ownedServers).values()].map(accounts => {
      const server = accounts[0];
      const existing = items.find(item => item.kind === "server" && item.id === server.id);
      return { ...pluginBrowserServerItem(server, accounts, metadata), accountSlots: accounts,
        ...(server.url == null ? {} : { url: server.url }), busy: selected.busy || existing?.busy };
    });
  }, [selected, servers, catalog, items]);
  const visiblePrivateSkills = useMemo(() => filterPluginPrivateSkills(privateSkills, activeFilter, query), [activeFilter, privateSkills, query]);
  const privateFilterActive = activeFilter.type !== "all" || activeFilter.ownership !== "all";
  const selectedPrivateSkill = referenceResolution?.status === "ready" ? referenceResolution.skill ?? null
    : activeReference != null || selectedPrivateSkillId == null ? null : privateSkills.find((skill) => skill.id === selectedPrivateSkillId) ?? null;
  const standaloneSkills = useMemo(() => filterPluginPrivateSkills(privateSkills, { type: "all", ownership: "all" }, skillsQuery), [privateSkills, skillsQuery]);
  const standaloneWorkflows = useMemo(() => items.filter((item): item is Extract<PluginBrowserItem, { kind: "workflow" }> => item.kind === "workflow" && !privateSkills.some((skill) => skill.id === item.id) && `${item.displayName} ${item.description}`.toLocaleLowerCase().includes(skillsQuery.trim().toLocaleLowerCase())), [items, privateSkills, skillsQuery]);
  const privateSkillDetail = selectedPrivateSkill == null ? null : <PluginSkillDetail key={`${privateSkillsAgentId}:${selectedPrivateSkill.id}`} presentation={presentation === "page" ? "modal" : "inline"} onBack={() => leaveDetail("skills")} onToggle={selectedPrivateSkill.source === "workflow" && onTogglePrivateSkill != null ? () => onTogglePrivateSkill(selectedPrivateSkill.id, !selectedPrivateSkill.isEnabledForAgent) : undefined} togglePending={privateSkillsTogglePendingId === selectedPrivateSkill.id} onDelete={selectedPrivateSkill.source === "workflow" && onDeletePrivateSkill != null ? () => onDeletePrivateSkill(selectedPrivateSkill.id) : undefined} onLoadPublishTargets={selectedPrivateSkill.source === "workflow" ? onLoadPublishTargets : undefined} onPublish={selectedPrivateSkill.source === "workflow" && onPublishPrivateSkill != null ? (teamId) => onPublishPrivateSkill(selectedPrivateSkill.id, teamId) : undefined} onResync={selectedPrivateSkill.source === "plugin" && selectedPrivateSkill.pluginId != null && onResyncPrivateSkill != null ? () => onResyncPrivateSkill(selectedPrivateSkill.id) : undefined} onUnpublish={selectedPrivateSkill.source === "plugin" && selectedPrivateSkill.pluginId != null && onUnpublishPrivateSkill != null ? async () => { const restoredWorkflowId = await onUnpublishPrivateSkill(selectedPrivateSkill.id); leaveDetail("skills"); setSelectedPrivateSkillId(restoredWorkflowId); return restoredWorkflowId; } : undefined} onUpdate={selectedPrivateSkill.source === "workflow" && onUpdatePrivateSkill != null ? (spec) => onUpdatePrivateSkill(selectedPrivateSkill.id, spec) : undefined} skill={selectedPrivateSkill} />;

  const installedPlugins = items.filter(item => item.kind === "plugin" && item.installed);
  const connections = items.filter((item): item is Extract<PluginBrowserItem, { kind: "server" }> => item.kind === "server");
  const connectionIssues = connections.filter(item => item.status !== "connected" && item.status !== "initializing");
  const selectedCatalog = selected?.kind === "plugin" ? catalog.find(item => item.id === selected.id) : null;
  const referenceIssue = referenceResolution != null && referenceResolution.status !== "ready" ? referenceResolution : null;
  const insightsError = pageError ?? catalogError ?? (activePageSection === "skills" ? privateSkillsError : null) ?? (referenceIssue?.status === "error" ? referenceIssue.message : null);
  const insightsLoading = catalogLoading || refreshing || (activePageSection === "skills" && privateSkillsLoading) || referenceIssue?.status === "loading";
  const openInsightsItem = (item: PluginBrowserItem) => { leaveDetail(item.kind === "workflow" ? "skills" : "plugins"); setSelectedId(`${item.kind}:${item.id}`); };
  const insights = presentation !== "page" ? null : <PageInsights pageId="plugins" title={selected?.displayName ?? selectedPrivateSkill?.name ?? (activePageSection === "skills" ? "Skills" : "Plugins")} subtitle={selected || selectedPrivateSkill ? "Selected tool details" : "Connections, skills and setup guidance"} status={insightsError ? "error" : insightsLoading ? "loading" : "ready"} error={insightsError}>
    {insightsLoading && items.length > 0 ? <p className="cw-page-insights__caption">These are the latest received details while the directory refreshes.</p> : null}
    {referenceIssue?.status === "unavailable" ? <p className="cw-page-insights__empty">{referenceIssue.message}</p> : null}
    <div className="cw-page-insights__stats">
      <div className="cw-page-insights__stat"><strong className="cw-page-insights__stat-value">{installedPlugins.length}</strong><span className="cw-page-insights__stat-label">Installed plugins</span></div>
      <div className="cw-page-insights__stat"><strong className="cw-page-insights__stat-value">{connections.filter(item => item.status === "connected").length}</strong><span className="cw-page-insights__stat-label">Connected tools</span></div>
      <div className="cw-page-insights__stat"><strong className="cw-page-insights__stat-value">{privateSkills.length + items.filter(item => item.kind === "workflow" && !privateSkills.some(skill => skill.id === item.id)).length}</strong><span className="cw-page-insights__stat-label">Available skills</span></div>
    </div>
    {selected ? <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">Selected tool</h3>{selected.description ? <p className="cw-page-insights__notes">{selected.description}</p> : null}<dl className="cw-page-insights__detail-list"><dt>Status</dt><dd>{selected.busy ? "Action in progress…" : selected.kind === "plugin" && !selected.installed ? "Not installed" : selected.kind === "server" && selected.status === "connected" ? "Connected" : pluginItemStatus(selected)}</dd>{selected.kind === "plugin" && selected.publisher ? <><dt>Publisher</dt><dd>{selected.publisher}</dd></> : null}{selectedCatalog ? <><dt>Includes</dt><dd>{selectedCatalog.connectors.length} connectors · {selectedCatalog.skills.length} skills</dd></> : null}{selected.kind === "server" ? <><dt>Accounts</dt><dd>{selected.accountSlots?.length ?? (selected.accountLabel ? 1 : "Not reported")}</dd>{selected.accountLabel ? <><dt>Account</dt><dd>{selected.accountLabel}</dd></> : null}{selected.policy ? <><dt>Team policy</dt><dd>{pluginTeamPolicyLabel(selected.policy) ?? (selected.policy === "user" ? "User" : "Not specified")}</dd></> : null}</> : null}</dl></section> : selectedPrivateSkill ? <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">Selected skill</h3><p className="cw-page-insights__notes">{selectedPrivateSkill.description || pluginPrivateSkillSubtitle(selectedPrivateSkill)}</p><dl className="cw-page-insights__detail-list"><dt>Status</dt><dd>{selectedPrivateSkill.isEnabledForAgent ? "Enabled for this chat" : "Disabled for this chat"}</dd><dt>Source</dt><dd>{pluginPrivateSkillSourceLabel(selectedPrivateSkill)}</dd></dl></section> : null}
    <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">{connectionIssues.length > 0 ? "Connections to review" : "Connected tools"}</h3>
      {(connectionIssues.length > 0 ? connectionIssues : connections).length === 0 ? <p className="cw-page-insights__empty">No tool connections are reported in this workspace.</p> : <ul className="cw-page-insights__list">{(connectionIssues.length > 0 ? connectionIssues : connections).slice(0, 6).map(item => <li key={item.id}><button type="button" className="cw-page-insights__row" onClick={() => openInsightsItem(item)}><span className="cw-page-insights__row-title">{item.displayName}</span><span className="cw-page-insights__row-detail">{pluginItemStatus(item)}{item.accountLabel ? ` · ${item.accountLabel}` : ""}</span></button></li>)}</ul>}
    </section>
    <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">Guidance</h3><p className="cw-page-insights__caption">{connectionIssues.length > 0 ? "Review the reported connection state before relying on a tool. Authentication and team policy changes use the tool’s existing setup controls." : privateSkillsAgentId == null && activePageSection === "skills" ? "Open a conversation to view its private skills. Installed plugins and workspace connections remain available in the directory." : "Review a plugin’s connectors, skills and account access before enabling it for a task."}</p><div className="cw-page-insights__actions"><button type="button" onClick={() => { leaveDetail("plugins"); setTab("marketplace"); }}>Browse plugins</button><button type="button" onClick={() => leaveDetail("skills")}>View skills</button>{onRefresh ? <button type="button" disabled={refreshing} onClick={() => { setRefreshing(true); setPageError(null); void Promise.resolve().then(onRefresh).catch(reason => setPageError(reason instanceof Error ? reason.message : String(reason))).finally(() => setRefreshing(false)); }}>{refreshing ? "Refreshing…" : "Refresh directory"}</button> : null}</div></section>
  </PageInsights>;

  const navigation = navigationTarget == null ? null : createPortal(<nav className="codex-plugins-sidebar" aria-label="Customize">
    <button aria-current={selected == null && activePageSection === "plugins" && activeReference == null ? "page" : undefined} onClick={() => leaveDetail("plugins")} type="button"><CodexPluginIcon name="plugin" /><span>Plugins</span></button>
    <button aria-current={selected == null && activePageSection === "skills" ? "page" : undefined} onClick={() => leaveDetail("skills")} type="button"><CodexPluginIcon name="skills" /><span>Skills</span></button>
    <h3>Installed</h3>
    {items.filter((item) => (item.kind !== "plugin" || item.installed) && !(item.kind === "plugin" && items.some((server) => server.kind === "server" && server.id === item.id))).map((item) => <button key={`${item.kind}:${item.id}`} aria-current={selected?.kind === item.kind && selected.id === item.id ? "page" : undefined} onClick={() => { leaveDetail(); setSelectedId(`${item.kind}:${item.id}`); }} type="button"><CodexPluginLogo item={item} /><span>{item.displayName}</span></button>)}
  </nav>, navigationTarget);

  if (activeReference != null && referenceResolution != null && referenceResolution.status !== "ready") {
    return <>{insights}{navigation}<PluginReferenceState
      key={referenceKey}
      presentation={presentation}
      reference={activeReference}
      resolution={referenceResolution}
      onBack={() => leaveDetail(activeReference.kind === "skill" ? "skills" : "plugins")}
      onRetry={activeReference.kind === "skill" ? onRefreshPrivateSkills : onRefresh}
    /></>;
  }

  if (selected != null) {
    return (
      <>{insights}{navigation}<PluginDetail
        key={`${selected.kind}:${selected.id}`}
        presentation={presentation}
        item={selected}
        pluginConnections={selectedPluginConnections}
        onAuthenticate={onAuthenticate}
        onAddAccount={onAddAccount}
        onRenameAccount={onRenameAccount}
        onRemoveAccount={onRemoveAccount}
        onBack={() => leaveDetail()}
        onInstall={onInstall}
        onEditSetup={onEditSetup}
        onRemove={onRemove}
        onToggleWorkflow={onToggleWorkflow}
        onLoadServerTools={onLoadServerTools}
        onToggleServerTool={onToggleServerTool}
      /></>
    );
  }
  if (selectedPrivateSkill != null && presentation !== "page") return privateSkillDetail;

  if (selectedPrivateSkill == null && (presentation === "dialog" || activePageSection === "plugins") && items.length === 0 && (catalogLoading || catalogError != null)) {
    return <>{insights}{navigation}<div className="codex-plugins-browser">
      <header className="codex-plugins-header"><div className="codex-plugins-heading-row"><h1>Plugins</h1></div></header>
      <div className="codex-plugins-content" aria-busy={catalogLoading || refreshing || undefined}>
        <div className="codex-plugins-empty" aria-live="polite" role={catalogError == null ? "status" : "alert"}>
          <strong>{catalogLoading ? "Loading plugins…" : "Couldn’t load plugins"}</strong>
          {catalogLoading ? null : <><p>{pageError ?? catalogError}</p>{onRefresh == null ? null : <button disabled={refreshing} onClick={() => {
            setRefreshing(true);
            setPageError(null);
            void Promise.resolve().then(onRefresh).catch((reason) => setPageError(reason instanceof Error ? reason.message : String(reason))).finally(() => setRefreshing(false));
          }} type="button">{refreshing ? "Retrying…" : "Retry"}</button>}</>}
        </div>
      </div>
    </div></>;
  }

  if (presentation === "page") {
    const skillsPage = activePageSection === "skills";
    const pageQuery = skillsPage ? skillsQuery : query;
    const skillCount = standaloneSkills.length + standaloneWorkflows.length;
    const visibleSkillLimit = skillsQuery.trim().length > 0 || showAllSkills || manageSkills ? skillCount : 6;
    const openItem = (item: PluginBrowserItem) => setSelectedId(`${item.kind}:${item.id}`);
    const runAction = async (action: () => Promise<void> | void) => {
      setPageError(null);
      try { await action(); } catch (reason) { setPageError(reason instanceof Error ? reason.message : String(reason)); }
    };
    return <>{insights}{navigation}<div className="codex-plugins-browser">
      <header className="codex-plugins-header">
        <div className="codex-plugins-heading-row">
          <h1 id="sand-plugins-modal-heading">{skillsPage ? "Skills" : "Plugins"}</h1>
          <div className="codex-plugins-header-actions">
            <label className="codex-plugins-search">
              <CodexPluginIcon name="search" />
              <input aria-label={skillsPage ? "Search skills" : "Search plugins"} onKeyDown={(event) => { if (event.key === "Escape" && pageQuery) { event.preventDefault(); event.stopPropagation(); skillsPage ? setSkillsQuery("") : setQuery(""); } }} onChange={(event) => skillsPage ? setSkillsQuery(event.currentTarget.value) : setQuery(event.currentTarget.value)} placeholder={skillsPage ? "Search skills" : "Search plugins"} spellCheck={false} type="search" value={pageQuery} />
              {!pageQuery ? null : <button aria-label="Clear search" className="codex-plugins-search-clear" onClick={(event) => { skillsPage ? setSkillsQuery("") : setQuery(""); event.currentTarget.parentElement?.querySelector("input")?.focus(); }} type="button"><CodexPluginIcon name="close" /></button>}
            </label>
            {!skillsPage ? <PluginFilterMenu filter={activeFilter} onChange={setActiveFilter} compact /> : null}
            {onRefresh == null ? null : <button aria-label="Refresh" title="Refresh" className="codex-plugins-icon-button" aria-busy={refreshing || undefined} disabled={refreshing} onClick={() => { setRefreshing(true); void runAction(onRefresh).finally(() => setRefreshing(false)); }} type="button"><CodexPluginIcon name="refresh" /></button>}
            <button aria-label={skillsPage ? "Manage skills" : "Manage plugins"} title="Manage" className="codex-plugins-icon-button" aria-pressed={skillsPage ? manageSkills : tab === "yours"} onClick={() => skillsPage ? setManageSkills((value) => !value) : setTab((current) => current === "yours" ? "marketplace" : "yours")} type="button"><CodexPluginIcon name="settings" /></button>
          </div>
        </div>
        <p className="codex-plugins-subtitle">{skillsPage ? "Extend Praxa with task-specific skills" : "Connect plugins to let Praxa work across your tools"}</p>
        {!skillsPage ? <div className="codex-plugins-navigation">
          <ThemeTabs aria-label="Plugin directory" role="tablist" onKeyDown={(event) => {
            if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            const next = event.key === "Home" ? "marketplace" : event.key === "End" ? "yours" : tab === "marketplace" ? "yours" : "marketplace";
            setTab(next);
            event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next === "marketplace" ? 0 : 1]?.focus();
          }}>
            <ThemeTab id={`${directoryId}-marketplace`} aria-controls={`${directoryId}-panel`} aria-selected={tab === "marketplace"} tabIndex={tab === "marketplace" ? 0 : -1} onClick={() => setTab("marketplace")} role="tab" type="button">Public</ThemeTab>
            <ThemeTab id={`${directoryId}-yours`} aria-controls={`${directoryId}-panel`} aria-selected={tab === "yours"} tabIndex={tab === "yours" ? 0 : -1} onClick={() => setTab("yours")} role="tab" type="button">Personal</ThemeTab>
          </ThemeTabs>
        </div> : null}
      </header>
      <div className="codex-plugins-content" id={`${directoryId}-panel`} role={skillsPage ? undefined : "tabpanel"} aria-labelledby={skillsPage ? undefined : `${directoryId}-${tab}`} aria-busy={refreshing || undefined}>
        {githubAuth == null ? null : <PluginGitHubAuthBanner {...githubAuth} />}
        {pageError == null ? null : <div className="codex-plugins-notice" role="alert"><span>{pageError}</span><button onClick={() => setPageError(null)} type="button">Dismiss</button></div>}
        {skillsPage ? <section className="codex-skills-section" aria-label="Installed skills">
          {skillCount > 0 ? <h2>{skillsQuery.trim().length > 0 ? "Skills" : "Installed"}</h2> : null}
          {privateSkillsError != null ? <p role="alert">{privateSkillsError}</p> : null}
          {privateSkillsLoading ? <p className="codex-skills-empty" role="status">Loading skills…</p> : skillCount === 0 ? <div className="codex-skills-empty"><p>No skills found</p>{privateSkillsAgentId == null ? <span>Open a chat to see its private skills</span> : null}</div> : <div className="codex-plugins-grid codex-skills-grid">
            {standaloneSkills.slice(0, visibleSkillLimit).map((skill) => <div className="codex-plugin-card codex-skill-card" data-disabled={!skill.isEnabledForAgent || undefined} key={skill.id} role="button" tabIndex={0} onClick={() => setSelectedPrivateSkillId(skill.id)} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); setSelectedPrivateSkillId(skill.id); } }}>
              <span className="codex-plugin-logo"><CodexPluginIcon name="skills" /></span>
              <div className="codex-plugin-card-copy"><strong>{skill.name}</strong><span title={skill.description}>{skill.description}</span></div>
              {manageSkills && skill.source === "workflow" && onTogglePrivateSkill != null ? <button aria-checked={skill.isEnabledForAgent} aria-label={`Enable ${skill.name}`} className="codex-plugin-toggle" disabled={privateSkillsTogglePendingId === skill.id} onClick={(event) => { event.stopPropagation(); void runAction(() => onTogglePrivateSkill(skill.id, !skill.isEnabledForAgent)); }} role="switch" type="button"><span /></button> : skill.isEnabledForAgent ? <span className="codex-skill-status" aria-label="Enabled"><CodexPluginIcon name="check" /></span> : <span className="codex-skill-disabled">Disabled</span>}
            </div>)}
            {standaloneWorkflows.slice(0, Math.max(0, visibleSkillLimit - standaloneSkills.length)).map((item) => <button className="codex-plugin-card codex-skill-card" data-disabled={!item.enabled || undefined} key={item.id} onClick={() => openItem(item)} type="button"><span className="codex-plugin-logo"><CodexPluginIcon name="skills" /></span><span className="codex-plugin-card-copy"><strong>{item.displayName}</strong><span title={item.description}>{item.description}</span></span>{item.enabled ? <span className="codex-skill-status" aria-label="Enabled"><CodexPluginIcon name="check" /></span> : <span className="codex-skill-disabled">Disabled</span>}</button>)}
          </div>}
          {skillCount > 6 && skillsQuery.trim().length === 0 && !manageSkills ? <button className="codex-skills-expand" aria-label={showAllSkills ? "Show fewer skills" : `Show ${skillCount - 6} more skills`} aria-expanded={showAllSkills} onClick={() => setShowAllSkills((value) => !value)} type="button">{showAllSkills ? "Collapse" : "Expand"}</button> : null}
        </section> : <div className="codex-plugins-grid">
          {visible.length === 0 ? <div className="codex-plugins-empty" role="status"><span className="codex-plugins-empty-icon"><CodexPluginIcon name="plugin" /></span><strong>{query.trim() || privateFilterActive ? "No matching plugins" : tab === "yours" ? "No plugins installed" : "Plugins unavailable"}</strong><p>{query.trim() || privateFilterActive ? "Try a different search or clear your filters." : tab === "yours" ? "Install a plugin to connect your tools to Praxa." : "Try refreshing the plugin directory."}</p>{query.trim() || privateFilterActive ? <button onClick={() => { setQuery(""); setActiveFilter({ type: "all", ownership: "all" }); }} type="button">Clear filters</button> : tab === "yours" ? <button onClick={() => setTab("marketplace")} type="button">Browse plugins</button> : onRefresh == null ? null : <button disabled={refreshing} onClick={() => { setRefreshing(true); void runAction(onRefresh).finally(() => setRefreshing(false)); }} type="button">{refreshing ? "Refreshing…" : "Try again"}</button>}</div> : visible.map((item) => {
            const installed = item.kind !== "plugin" || item.installed;
            const needsConnection = item.kind === "server" && item.status === "authentication-required";
            const healthy = item.kind === "server" ? item.status === "connected" : item.kind === "workflow" ? item.enabled : item.installed;
            const actionText = needsConnection ? "Connect" : !installed ? "Install" : "Manage";
            const actionLabel = `${actionText} ${item.displayName}`;
            const showActionText = !installed || needsConnection;
            return <div className="codex-plugin-card" aria-label={`View ${item.displayName}`} key={`${item.kind}:${item.id}`} role="button" tabIndex={0} onClick={() => openItem(item)} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); openItem(item); } }}>
              <CodexPluginLogo item={item} />
              <div className="codex-plugin-card-copy"><strong>{item.displayName}</strong><span title={item.description}>{item.description}</span>{item.kind === "server" && !healthy ? <small className="codex-plugin-card-status" data-status={item.status}>{pluginItemStatus(item)}</small> : null}</div>
              <button aria-label={actionLabel} title={installed ? pluginItemStatus(item) : actionLabel} className={`codex-plugin-card-action${showActionText ? " codex-plugin-card-action--label" : ""}${!installed ? " codex-plugin-card-action--install" : ""}`} aria-busy={item.busy || undefined} disabled={item.busy} onClick={(event) => {
                event.stopPropagation();
                if (item.kind === "plugin" && !item.installed && onInstall != null && ((item.fields?.length ?? 0) === 0 || item.hasTeamConfiguredVariables === true)) void runAction(() => onInstall(item.id, undefined, item.hasTeamConfiguredVariables));
                else if (item.kind === "server" && item.status === "authentication-required" && onAuthenticate != null) onAuthenticate(item.id, item.accountSlots?.[0]?.accountKey ?? item.accountLabel);
                else openItem(item);
              }} type="button">{item.busy ? <CodexPluginIcon name="refresh" /> : !installed ? <CodexPluginIcon name="plus" /> : showActionText ? actionText : <CodexPluginIcon name={healthy ? "check" : "settings"} />}</button>
            </div>;
          })}
        </div>}
        {!skillsPage && tab === "yours" && (!privateFilterActive || privateSkillsAgentId == null || visiblePrivateSkills.length > 0) ? <section className="codex-private-skills" aria-label="Private skills">
          <h2>Created by you</h2>
          {privateSkillsError != null ? <p role="alert">{privateSkillsError}</p> : privateSkillsAgentId == null ? <p>Open a chat to see its private skills</p> : privateSkillsLoading ? <p role="status">Loading skills…</p> : visiblePrivateSkills.length === 0 ? <p>{query.trim().length > 0 ? `No private skills match "${query.trim()}"` : "No private skills yet"}</p> : <div className="codex-plugins-grid">
            {visiblePrivateSkills.map((skill) => <div className="codex-plugin-card" key={skill.id}>
              <span className="codex-plugin-logo"><CodexPluginIcon name="puzzle" /></span>
              <button className="codex-plugin-card-copy codex-plugin-skill-open" onClick={() => setSelectedPrivateSkillId(skill.id)} type="button"><strong>{skill.name}</strong><span>{pluginPrivateSkillSubtitle(skill)}</span></button>
              {skill.source === "workflow" && onTogglePrivateSkill != null ? <button aria-checked={skill.isEnabledForAgent} aria-label={`Enable ${skill.name}`} className="codex-plugin-toggle" disabled={privateSkillsTogglePendingId === skill.id} onClick={() => { void runAction(() => onTogglePrivateSkill(skill.id, !skill.isEnabledForAgent)); }} role="switch" type="button"><span /></button> : null}
            </div>)}
          </div>}
        </section> : null}
      </div>
    </div>{privateSkillDetail}</>;
  }

  return (
    <div className="sand-plugins">
      <header>
        <h2 id="sand-plugins-modal-heading">Plugins</h2>
        <ThemeTabs aria-label="Plugins view" role="tablist">
          <ThemeTab aria-selected={tab === "marketplace"} onClick={() => setTab("marketplace")} role="tab" type="button">Marketplace</ThemeTab>
          <ThemeTab aria-selected={tab === "yours"} onClick={() => setTab("yours")} role="tab" type="button">Yours</ThemeTab>
        </ThemeTabs>
      </header>

      <div className="sand-plugins__bar">
        <PluginFilterMenu filter={activeFilter} onChange={setActiveFilter} />
        <label className="sand-plugins__search">
          <span aria-hidden="true">⌕</span>
          <input aria-label="Search plugins" onChange={(event) => setQuery(event.currentTarget.value)} placeholder="Search plugins" spellCheck={false} type="search" value={query} />
        </label>
      </div>

      {githubAuth == null ? null : <PluginGitHubAuthBanner {...githubAuth} />}

      <div className="sand-plugins__grid">
        {visible.length === 0 ? <p>{emptyPluginsMessage(tab, query, activeFilter.type !== "all" || activeFilter.ownership !== "all")}</p> : visible.map((item) => (
          <button className="sand-plugins-row sand-plugins-row__open" key={`${item.kind}:${item.id}`} onClick={() => setSelectedId(`${item.kind}:${item.id}`)} type="button">
            <CodexPluginLogo item={item} />
            <span className="sand-plugins-row__main">
              <strong className="sand-plugins-row__name">{item.displayName}</strong>
              <span className="sand-plugins-row__subtitle">{item.description}</span>
              <small>{pluginItemStatus(item)}</small>
            </span>
            <span aria-hidden="true">›</span>
          </button>
        ))}
      </div>
      {tab === "yours" && (!privateFilterActive || privateSkillsAgentId == null || visiblePrivateSkills.length > 0) ? <section aria-label="Private">
        <h3>Private</h3>
        {privateSkillsError != null ? <p role="alert">{privateSkillsError}</p> : privateSkillsAgentId == null ? <p>Open an agent to see its private skills</p> : privateSkillsLoading ? <p role="status" /> : visiblePrivateSkills.length === 0 ? <p>{query.trim().length > 0 ? `No private skills match "${query.trim()}"` : "No private skills yet. Ask your Bot to create one for you."}</p> : <div>
          {visiblePrivateSkills.map((skill) => <div className="sand-plugins-row" key={`private:${skill.id}`}>
            <span aria-hidden="true">▤</span>
            <button className="sand-plugins-row__open" onClick={() => setSelectedPrivateSkillId(skill.id)} type="button">
              <span className="sand-plugins-row__main"><strong className="sand-plugins-row__name">{skill.name}</strong><span className="sand-plugins-row__subtitle">{pluginPrivateSkillSubtitle(skill)}</span></span>
              <span aria-hidden="true">›</span>
            </button>
            {skill.source === "workflow" && onTogglePrivateSkill != null ? <button
              aria-checked={skill.isEnabledForAgent}
              aria-label={`Enable ${skill.name}`}
              disabled={privateSkillsTogglePendingId === skill.id}
              onClick={() => { void onTogglePrivateSkill(skill.id, !skill.isEnabledForAgent).catch(() => {}); }}
              role="switch"
              type="button"
            >{skill.isEnabledForAgent ? "On" : "Off"}</button> : null}
          </div>)}
        </div>}
      </section> : null}
    </div>
  );
}

// @evidence src/app/dist/renderer/assets/view-B5Ug8wEm.js#L1374
// @evidence src/app/dist/renderer/assets/view-B5Ug8wEm.js#L1463
// @evidence src/app/dist/renderer/assets/view-B5Ug8wEm.js#L1389
// @evidence src/app/dist/renderer/assets/view-B5Ug8wEm.js#L1248
// @evidence src/app/dist/renderer/assets/view-B5Ug8wEm.js#L1317
export function PluginSkillDetail({ skill, presentation = "inline", onBack, onToggle, togglePending, onDelete, onUpdate, onLoadPublishTargets, onPublish, onResync, onUnpublish }: { skill: PluginPrivateSkill; presentation?: "inline" | "modal"; onBack(): void; onToggle?(): Promise<void>; togglePending?: boolean; onDelete?(): Promise<void>; onUpdate?(spec: { name: string; description: string; body: string; trigger: PluginPrivateSkill["trigger"]; sourceRef: PluginPrivateSkill["sourceRef"] }): Promise<void>; onLoadPublishTargets?(): Promise<PluginSkillPublishTargets>; onPublish?(teamId: string): Promise<void>; onResync?(): Promise<void>; onUnpublish?(): Promise<string | null> }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [editing, setEditing] = useState(presentation !== "modal");
  const titleId = useId();
  useEffect(() => {
    if (presentation !== "modal") return;
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, [presentation]);
  const [name, setName] = useState(skill.name);
  const [description, setDescription] = useState(skill.description);
  const [body, setBody] = useState(skill.body);
  const [savePending, setSavePending] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [publishTargets, setPublishTargets] = useState<PluginSkillPublishTargets | null>(null);
  const [publishPending, setPublishPending] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [syncPending, setSyncPending] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncConfirmed, setSyncConfirmed] = useState(false);
  const [unpublishPending, setUnpublishPending] = useState(false);
  const [unpublishError, setUnpublishError] = useState<string | null>(null);
  const [copyController] = useState(() => createPluginPrivateSkillCopyController({
    writeText: (value: string) => globalThis.navigator?.clipboard?.writeText(value) ?? Promise.reject(new Error("Clipboard unavailable"))
  }));
  const copyStatus = useSyncExternalStore(copyController.subscribe, copyController.getSnapshot, copyController.getSnapshot);
  const editable = skill.source === "workflow" && onUpdate != null;
  const canSave = editable && canUpdatePrivateSkill(skill, { name, description, body }) && !savePending && !deletePending;
  useEffect(() => {
    setName(skill.name);
    setDescription(skill.description);
    setBody(skill.body);
    setSaveError(null);
    setDeleteError(null);
    setPublishTargets(null);
    setPublishError(null);
    setSyncError(null);
    setSyncConfirmed(false);
    setUnpublishError(null);
  }, [skill]);
  useEffect(() => () => copyController.dispose(), [copyController]);
  useEffect(() => {
    if (!syncConfirmed) return;
    const timeout = setTimeout(() => setSyncConfirmed(false), 2000);
    return () => clearTimeout(timeout);
  }, [syncConfirmed]);
  const saveSkill = async () => {
    if (!canSave || onUpdate == null) return;
    setSaveError(null);
    setSavePending(true);
    try {
      await onUpdate({ name: name.trim(), description: description.trim(), body, trigger: skill.trigger, sourceRef: skill.sourceRef });
    } catch (reason) {
      setSaveError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSavePending(false);
    }
  };
  const deleteSkill = async () => {
    if (onDelete == null || deletePending) return;
    setDeleteError(null);
    setDeletePending(true);
    try {
      await onDelete();
      onBack();
    } catch (reason) {
      setDeleteError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setDeletePending(false);
    }
  };
  const openPublish = async () => {
    if (onLoadPublishTargets == null || onPublish == null || publishPending) return;
    setPublishError(null);
    if (skill.description.trim().length === 0) {
      setPublishError("Add a description first");
      return;
    }
    setPublishTargets(null);
    setPublishPending(true);
    try {
      setPublishTargets(await onLoadPublishTargets());
    } catch (reason) {
      setPublishTargets({ kind: "unavailable", reason: reason instanceof Error ? reason.message : String(reason) });
    } finally {
      setPublishPending(false);
    }
  };
  const publish = async (teamId: string) => {
    if (onPublish == null || publishPending) return;
    setPublishError(null);
    setPublishPending(true);
    try {
      await onPublish(teamId);
      setPublishTargets(null);
    } catch (reason) {
      setPublishError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setPublishPending(false);
    }
  };
  const sync = async () => {
    if (onResync == null || syncPending) return;
    setSyncError(null);
    setSyncConfirmed(false);
    setSyncPending(true);
    try {
      await onResync();
      setSyncConfirmed(true);
    } catch (reason) {
      setSyncError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSyncPending(false);
    }
  };
  const unpublish = async () => {
    if (onUnpublish == null || unpublishPending) return;
    setUnpublishError(null);
    setUnpublishPending(true);
    try {
      await onUnpublish();
    } catch (reason) {
      setUnpublishError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setUnpublishPending(false);
    }
  };
  const copyLink = () => {
    if (skill.source !== "plugin" || skill.pluginId == null) return;
    void copyController.copy(pluginPrivateSkillMarketplaceUrl(skill.pluginId));
  };
  const copyLabel = copyStatus === "copied" ? "Copied" : copyStatus === "error" ? "Retry" : "Copy";
  const content = <article className={presentation === "modal" ? "codex-skill-preview" : "sand-plugins-skill-detail"}>
    {presentation === "modal" ? <header className="codex-skill-preview-header">
      <div className="codex-skill-preview-controls">
        {onToggle == null ? null : <button aria-checked={skill.isEnabledForAgent} aria-label={`Enable ${skill.name}`} className="codex-plugin-toggle" disabled={togglePending} onClick={() => { setSaveError(null); void onToggle().catch((reason) => setSaveError(reason instanceof Error ? reason.message : String(reason))); }} role="switch" type="button"><span /></button>}
        {editable ? <button className="codex-plugins-icon-button" aria-label={editing ? "Preview skill" : "Edit skill"} title={editing ? "Preview" : "Edit"} onClick={() => setEditing((value) => !value)} type="button"><CodexPluginIcon name={editing ? "skills" : "edit"} /></button> : null}
        <button aria-label="Close" className="codex-plugins-icon-button" onClick={onBack} type="button"><CodexPluginIcon name="close" /></button>
      </div>
      <span className="codex-skill-preview-logo"><CodexPluginIcon name="skills" /></span>
      <div><span className="codex-skill-preview-kind">Skill</span><h2 id={titleId}>{skill.name}{!skill.isEnabledForAgent ? <small>Disabled</small> : null}</h2>{skill.description.length > 0 ? <p>{skill.description}</p> : null}</div>
    </header> : <header>
      <button aria-label="Back" onClick={onBack} type="button">←</button>
      <div><h2>{skill.name}</h2><span>{pluginPrivateSkillSourceLabel(skill)}</span></div>
    </header>}
    {presentation !== "modal" && skill.description.length > 0 ? <p>{skill.description}</p> : null}
    <div className={presentation === "modal" ? "codex-skill-preview-body" : undefined}>
    {onResync != null || onUnpublish != null || skill.source === "plugin" && skill.pluginId != null ? <div>{onResync != null ? <button disabled={savePending || deletePending || publishPending || syncPending || unpublishPending} onClick={() => void sync()} type="button">{syncPending ? "Syncing…" : syncConfirmed ? "Synced" : "Sync"}</button> : null}{skill.source === "plugin" && skill.pluginId != null ? <button onClick={copyLink} type="button">{copyLabel}</button> : null}{onUnpublish != null ? <button disabled={savePending || deletePending || publishPending || syncPending || unpublishPending} onClick={() => void unpublish()} type="button">{unpublishPending ? "Unpublishing…" : "Unpublish"}</button> : null}{syncError != null ? <p role="alert">{syncError}</p> : null}{unpublishError != null ? <p role="alert">{unpublishError}</p> : null}</div> : null}
    {editing ? <div className={presentation === "modal" ? "codex-skill-editor" : undefined}>
      <label>Name<input onChange={(event) => setName(event.currentTarget.value)} readOnly={!editable} spellCheck={false} type="text" value={name} /></label>
      <label>Description<input onChange={(event) => setDescription(event.currentTarget.value)} placeholder="Use when…" readOnly={!editable} spellCheck={false} type="text" value={description} /></label>
      <label>Instructions<textarea onChange={(event) => setBody(event.currentTarget.value)} placeholder="Markdown instructions the agent follows when it runs this skill" readOnly={!editable} spellCheck={false} value={body} /></label>
    </div> : <div className="codex-skill-instructions">{skill.body}</div>}
    {saveError != null ? <p role="alert">{saveError}</p> : null}
    </div>
    <footer className={presentation === "modal" ? "codex-skill-preview-footer" : undefined}>
    {editable && editing ? <button disabled={!canSave} onClick={() => void saveSkill()} type="button">Save</button> : null}
    {onPublish != null ? <div>
      <button disabled={savePending || deletePending || publishPending} onClick={() => void openPublish()} type="button">Publish</button>
      {publishTargets?.kind === "unavailable" ? <p role="alert">{publishTargets.reason}</p> : publishTargets?.kind === "ready" ? publishTargets.teams.length === 1 ? <div><p>All team members can view</p><button disabled={publishPending} onClick={() => void publish(publishTargets.teams[0].teamId)} type="button">Publish</button></div> : <div><h3>Publish to</h3>{publishTargets.teams.map((team) => <button disabled={publishPending} key={team.teamId} onClick={() => void publish(team.teamId)} type="button">{team.name}</button>)}</div> : publishPending ? <p role="status" /> : null}
      {publishError != null ? <p role="alert">{publishError}</p> : null}
    </div> : null}
    {deleteError != null ? <p role="alert">{deleteError}</p> : null}
    {onDelete != null ? <button disabled={deletePending} onClick={() => void deleteSkill()} type="button">Delete</button> : null}
    </footer>
  </article>;
  return presentation === "modal" ? <dialog className="codex-skill-dialog" ref={dialogRef} aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); onBack(); }} onClick={(event) => { if (event.target === event.currentTarget) { const bounds = event.currentTarget.getBoundingClientRect(); if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onBack(); } }}>{content}</dialog> : content;
}

function pluginItemStatus(item: PluginBrowserItem): string {
  if (item.kind === "plugin") return item.installed ? pluginTeamPolicyLabel(item.installMode ?? "user") ?? "Added" : item.publisher ?? "";
  if (item.kind === "workflow") return item.enabled ? "Enabled" : "Disabled";
  // @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#L130049
  if (item.status === "disabled-by-team-admin-policy") return "Disabled by team admin";
  // @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#L134674
  if (item.status === "authentication-required") return "Authentication required";
  // Immutable LBn status projection: connected/disconnected/error/initializing/needsAuth/disabledByTeamAdminPolicy.
  // @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#L523
  if (item.status === "initializing") return "Starting";
  if (item.status === "disconnected") return "Disconnected";
  if (item.status === "failed") return "Error";
  return pluginTeamPolicyLabel(item.policy ?? "user") ?? (item.status === "connected" ? item.accountLabel ?? "Connected" : "Needs attention");
}

function emptyPluginsMessage(tab: PluginBrowserTab, query: string, isFilterActive: boolean): string {
  if (isFilterActive) return "No plugins match the current filters";
  const trimmed = query.trim();
  if (tab === "marketplace") return trimmed.length > 0 ? `No plugins match "${trimmed}"` : "The marketplace isn't available right now. Check back later.";
  return trimmed.length > 0 ? `No installed plugins match "${trimmed}"` : "Nothing installed yet. Find plugins in the Marketplace tab.";
}

// @evidence src/app/dist/renderer/assets/view-B5Ug8wEm.js#L510
// @evidence src/app/dist/renderer/assets/view-B5Ug8wEm.js#L525
export function PluginFilterMenu({ filter, onChange, compact = false }: { filter: PluginFilterState; onChange(next: PluginFilterState): void; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const typeHeadingId = useId();
  const ownershipHeadingId = useId();
  const active = filter.type !== "all" || filter.ownership !== "all";
  const select = (next: Partial<PluginFilterState>) => onChange({ ...filter, ...next });
  return <SandMenuRoot open={open} onOpenChange={(next) => {
    if (next) setActiveIndex((["all", "connectors", "skills"] as const).indexOf(filter.type));
    setOpen(next);
  }} activeIndex={activeIndex} onActiveIndexChange={setActiveIndex} closeOnSelect={false} focusItemOnOpen placement="bottom-end">
    <div className={compact ? "codex-plugins-filter" : undefined}>
      <SandMenuTrigger><button className={compact ? "cw-data-menu__trigger" : "cw-data-button"} aria-label="Filter plugins" title="Filter plugins" aria-pressed={active} type="button">{compact ? <CodexPluginIcon name="filter" /> : "Filter"}</button></SandMenuTrigger>
    </div>
    <SandMenuContent ariaLabel="Filter plugins" style={{ minWidth: 190 }}>
      <div role="group" aria-labelledby={typeHeadingId}>
        <h3 className="ui-menu__heading" id={typeHeadingId}>Type</h3>
        {([["all", "All types"], ["connectors", "Connectors"], ["skills", "Skills"]] as const).map(([value, label], index) => <SandMenuItem index={index} selected={filter.type === value} onSelect={() => select({ type: value })} role="menuitemradio" key={value}><span className="ui-menu__item-label">{label}</span>{filter.type === value ? <span aria-hidden="true" data-component="select-item-indicator"><CursorIcon name="check" size={12} /></span> : null}</SandMenuItem>)}
      </div>
      <div role="group" aria-labelledby={ownershipHeadingId}>
        <h3 className="ui-menu__heading" id={ownershipHeadingId}>Ownership</h3>
        {([["all", "All"], ["team", "Team"], ["public", "Public"]] as const).map(([value, label], index) => <SandMenuItem index={index + 3} selected={filter.ownership === value} onSelect={() => select({ ownership: value })} role="menuitemradio" key={value}><span className="ui-menu__item-label">{label}</span>{filter.ownership === value ? <span aria-hidden="true" data-component="select-item-indicator"><CursorIcon name="check" size={12} /></span> : null}</SandMenuItem>)}
      </div>
    </SandMenuContent>
  </SandMenuRoot>;
}

function PluginReferenceState({ presentation, reference, resolution, onBack, onRetry }: {
  presentation: "dialog" | "page";
  reference: PluginsInitialReference;
  resolution: Exclude<PluginsReferenceResolution, { status: "ready" }>;
  onBack(): void;
  onRetry?: () => Promise<void> | void;
}) {
  const [retryPending, setRetryPending] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const kind = reference.kind === "app" ? "App" : reference.kind === "skill" ? "Skill" : "Plugin";
  const loading = resolution.status === "loading";
  return <article className={`codex-plugin-detail codex-plugin-reference-state${presentation === "dialog" ? " sand-plugins-detail" : ""}`} aria-label={`${kind} details`} aria-busy={loading || retryPending || undefined}>
    <div className="codex-plugin-detail-navigation"><button aria-label={reference.kind === "skill" ? "Back to skills" : "Back to plugins"} className="codex-plugins-icon-button" onClick={onBack} type="button"><CodexPluginIcon name="back" /></button></div>
    <div className="codex-plugin-detail-sections">
      <header className="codex-plugin-detail-header">
        <div className="codex-plugin-detail-heading"><h1>{loading ? `${kind} details` : resolution.status === "error" ? `Couldn’t load ${kind.toLocaleLowerCase()}` : `${kind} unavailable`}</h1></div>
        <code className="codex-plugin-reference-identity">{pluginsReferenceIdentity(reference)}</code>
      </header>
      <section className="codex-plugin-reference-feedback" aria-live="polite" role={resolution.status === "error" ? "alert" : "status"}>
        <p>{resolution.message}</p>
        {retryError == null ? null : <p role="alert">{retryError}</p>}
        {loading || onRetry == null ? null : <button disabled={retryPending} onClick={() => {
          setRetryPending(true);
          setRetryError(null);
          void Promise.resolve().then(onRetry).catch((reason) => setRetryError(reason instanceof Error ? reason.message : String(reason))).finally(() => setRetryPending(false));
        }} type="button">{retryPending ? "Retrying…" : "Retry"}</button>}
      </section>
    </div>
  </article>;
}

function PluginDetail({
  presentation = "dialog",
  item,
  pluginConnections = [],
  onBack,
  onAuthenticate,
  onAddAccount,
  onRenameAccount,
  onRemoveAccount,
  onInstall,
  onEditSetup,
  onRemove,
  onToggleWorkflow,
  onLoadServerTools,
  onToggleServerTool
}: {
  presentation?: "dialog" | "page";
  item: PluginBrowserItem;
  pluginConnections?: readonly Extract<PluginBrowserItem, { kind: "server" }>[];
  onBack(): void;
  onAuthenticate?: PluginsBrowserProps["onAuthenticate"];
  onAddAccount?: PluginsBrowserProps["onAddAccount"];
  onRenameAccount?: PluginsBrowserProps["onRenameAccount"];
  onRemoveAccount?: PluginsBrowserProps["onRemoveAccount"];
  onInstall?: PluginsBrowserProps["onInstall"];
  onEditSetup?: PluginsBrowserProps["onEditSetup"];
  onRemove?: PluginsBrowserProps["onRemove"];
  onToggleWorkflow?: PluginsBrowserProps["onToggleWorkflow"];
  onLoadServerTools?: PluginsBrowserProps["onLoadServerTools"];
  onToggleServerTool?: PluginsBrowserProps["onToggleServerTool"];
}) {
  const [setupOpen, setSetupOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const runAction = async (action: () => Promise<void> | void) => {
    setActionError(null);
    try { await action(); } catch (reason) { setActionError(reason instanceof Error ? reason.message : String(reason)); }
  };
  const fields = item.kind === "plugin" ? item.fields ?? [] : [];
  const connectTarget = item.kind === "server" && item.status === "authentication-required" ? item
    : pluginConnections.find(connection => connection.status === "authentication-required");
  const accounts = item.kind === "server" ? [item] : pluginConnections;
  const accountSections = accounts.map(connection => <AccountManager key={connection.id} item={connection}
    heading={accounts.length > 1 ? `${connection.displayName} accounts` : "Accounts"}
    disabled={item.busy === true || connection.busy === true} onAuthenticate={onAuthenticate} onAddAccount={onAddAccount}
    onRenameAccount={onRenameAccount} onRemoveAccount={onRemoveAccount} />);
  if (presentation === "page") {
    return <article className="codex-plugin-detail">
      <div className="codex-plugin-detail-navigation"><button aria-label="Back to plugins" className="codex-plugins-icon-button" onClick={onBack} type="button"><CodexPluginIcon name="back" /></button></div>
      <div className="codex-plugin-detail-sections">
        <header className="codex-plugin-detail-header">
          <CodexPluginLogo item={item} />
          <div className="codex-plugin-detail-heading-row">
            <div className="codex-plugin-detail-heading"><h1>{item.displayName}</h1>{item.description.length > 0 ? <p>{item.description}</p> : null}</div>
            <div className="codex-plugin-detail-actions">
              {item.kind === "plugin" && !item.installed && onInstall != null ? <button aria-label={`Install ${item.displayName}`} title={`Install ${item.displayName}`} aria-busy={item.busy || undefined} className="codex-plugin-primary-action codex-plugin-install-action" disabled={item.busy} onClick={() => fields.length > 0 && item.hasTeamConfiguredVariables !== true ? setSetupOpen(true) : void runAction(() => onInstall(item.id, undefined, item.hasTeamConfiguredVariables))} type="button"><CodexPluginIcon name={item.busy ? "refresh" : "plus"} /></button> : null}
              {connectTarget && onAuthenticate != null ? <button className="codex-plugin-primary-action" disabled={item.busy || connectTarget.busy} onClick={() => onAuthenticate(connectTarget.id, connectTarget.accountSlots?.[0]?.accountKey ?? connectTarget.accountLabel)} type="button">Connect</button> : null}
              {item.kind === "workflow" && onToggleWorkflow != null ? <button aria-checked={item.enabled} aria-label={`Enable ${item.displayName}`} className="codex-plugin-toggle" disabled={item.busy} onClick={() => onToggleWorkflow(item.id, !item.enabled)} role="switch" type="button"><span /></button> : null}
              {item.kind === "plugin" && item.installed && pluginTeamPolicyActions(item.installMode ?? "user").length > 0 && onRemove != null ? <button disabled={item.busy} onClick={() => onRemove(item)} type="button">{item.installMode === "team-default" ? "Remove" : "Uninstall"}</button> : null}
              {item.kind === "server" && item.status !== "disabled-by-team-admin-policy" && pluginTeamPolicyActions(item.policy ?? "user").length > 0 && onRemove != null ? <button disabled={item.busy} onClick={() => onRemove(item)} type="button">Disconnect</button> : null}
            </div>
          </div>
        </header>
        {actionError == null ? null : <p role="alert">{actionError}</p>}
        {setupOpen && item.kind === "plugin" ? <section className="codex-plugin-detail-section"><div className="codex-plugin-detail-section-heading"><h2>Setup</h2><button onClick={() => setSetupOpen(false)} type="button">Cancel</button></div><PluginSetupForm fields={fields} initialValues={{}} intro={item.installed ? "Saving replaces all of this plugin's setup values and applies them to its connectors. Current values aren't shown; a field left blank is cleared." : `${item.displayName} needs a few values before it can be added`} isBusy={item.busy === true} onSubmit={async (values) => { if (item.installed) await onEditSetup?.(item.id, values); else await onInstall?.(item.id, values); setSetupOpen(false); }} submitLabel={item.installed ? "Save" : "Install"} installLabel={item.installed ? undefined : `Install ${item.displayName}`} /></section> : null}
        {item.kind === "plugin" && item.installed && fields.length > 0 && !setupOpen ? <section className="codex-plugin-detail-section"><div className="codex-plugin-detail-section-heading"><h2>Setup</h2><button disabled={item.busy} onClick={() => setSetupOpen(true)} type="button">Edit</button></div></section> : null}
        {accountSections}
        {item.kind === "server" && onLoadServerTools != null && onToggleServerTool != null ? <PluginServerTools key={item.id} presentation="page" serverId={item.id} onLoad={onLoadServerTools} onToggle={onToggleServerTool} /> : null}
        <section className="codex-plugin-detail-section"><div className="codex-plugin-detail-section-heading"><h2>Information</h2></div><dl className="codex-plugin-detail-properties">
          {item.kind === "plugin" && item.publisher ? <div><dt>Developer</dt><dd>{item.publisher}</dd></div> : null}
          <div><dt>Status</dt><dd>{item.kind === "plugin" ? item.installed ? "Installed" : "Not installed" : pluginItemStatus(item)}</dd></div>
        </dl></section>
      </div>
    </article>;
  }
  if (setupOpen && item.kind === "plugin") {
    return <PluginSetupForm
      fields={fields}
      initialValues={{}}
      intro={item.installed ? "Saving replaces all of this plugin's setup values and applies them to its connectors. Current values aren't shown; a field left blank is cleared." : `${item.displayName} needs a few values before it can be added`}
      isBusy={item.busy === true}
      onSubmit={async (values) => {
        if (item.installed) await onEditSetup?.(item.id, values);
        else await onInstall?.(item.id, values);
        setSetupOpen(false);
      }}
      submitLabel={item.installed ? "Save" : "Add"}
    />;
  }
  return (
    <article className="sand-plugins-detail">
      <header>
        <button aria-label="Back" onClick={onBack} type="button">←</button>
        <CodexPluginLogo item={item} />
        <div><h2>{item.displayName}</h2><small>{pluginItemStatus(item)}</small></div>
      </header>
      <p>{item.description}</p>
      {actionError == null ? null : <p role="alert">{actionError}</p>}
      <div>
        {item.kind === "plugin" && !item.installed && onInstall != null ? <button disabled={item.busy} onClick={() => fields.length > 0 && item.hasTeamConfiguredVariables !== true ? setSetupOpen(true) : void runAction(() => onInstall(item.id, undefined, item.hasTeamConfiguredVariables))} type="button">{item.busy ? "Installing…" : "Add"}</button> : null}
        {connectTarget && onAuthenticate != null ? <button disabled={item.busy || connectTarget.busy} onClick={() => onAuthenticate(connectTarget.id, connectTarget.accountSlots?.[0]?.accountKey ?? connectTarget.accountLabel)} type="button">Authenticate</button> : null}
        {item.kind === "workflow" && onToggleWorkflow != null ? <button disabled={item.busy} onClick={() => onToggleWorkflow(item.id, !item.enabled)} type="button">{item.enabled ? "Disable" : "Enable"}</button> : null}
        {item.kind === "plugin" && item.installed && pluginTeamPolicyActions(item.installMode ?? "user").length > 0 ? <button disabled={item.busy} onClick={() => onRemove?.(item)} type="button">{item.installMode === "team-default" ? "Remove" : "Uninstall"}</button> : null}
        {item.kind === "server" && item.status !== "disabled-by-team-admin-policy" && pluginTeamPolicyActions(item.policy ?? "user").length > 0 ? <button disabled={item.busy} onClick={() => onRemove?.(item)} type="button">Remove</button> : null}
      </div>
      {item.kind === "plugin" && item.installed && fields.length > 0 ? <button disabled={item.busy} onClick={() => setSetupOpen(true)} type="button">Edit</button> : null}
      {accountSections}
      {item.kind === "server" && onLoadServerTools != null && onToggleServerTool != null ? <PluginServerTools key={item.id} serverId={item.id} onLoad={onLoadServerTools} onToggle={onToggleServerTool} /> : null}
    </article>
  );
}

// @evidence src/app/dist/renderer/assets/view-B5Ug8wEm.js#L918
// @evidence src/app/dist/renderer/assets/view-B5Ug8wEm.js#L953
// @evidence src/app/dist/renderer/assets/view-B5Ug8wEm.js#L971
export function pluginToolSummary(enabledCount: number, totalCount: number): string {
  return `${enabledCount} of ${totalCount} enabled`;
}

// @evidence src/app/dist/renderer/assets/view-B5Ug8wEm.js#byteOffset=31735 (status badge keeps enum in data-status and exposes statusDetail as title)
// @evidence recovered/frontend/app/assets/view-B5Ug8wEm.js#byteOffset=39211 (Windows status badge projection)
export function PluginAccountStatus({ account }: { account: McpServerSummary }) {
  const label = pluginAccountStatusLabel(account.status);
  return <span data-status={account.status} role="status" title={account.statusDetail ?? undefined}>{label}</span>;
}

export function pluginAccountStatusLabel(status: McpServerSummary["status"]): string {
  switch (status) {
    case "connected": return "Connected";
    case "needsAuth": return "Authentication required";
    case "initializing": return "Starting";
    case "disconnected": return "Disconnected";
    case "disabledByTeamAdminPolicy": return "Disabled by team admin";
    case "error": return "Error";
  }
}

export function PluginServerTools({ serverId, presentation = "dialog", onLoad, onToggle }: { serverId: string; presentation?: "dialog" | "page"; onLoad(serverId: string): Promise<McpToolSummary[]>; onToggle(serverId: string, toolName: string): Promise<McpToolSummary[]> }) {
  const [controller] = useState<PluginServerToolsController>(() => createPluginServerToolsController(
    () => onLoad(serverId),
    (toolName) => onToggle(serverId, toolName)
  ));
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const tools = snapshot.tools;
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();

  useEffect(() => {
    controller.open();
    return () => controller.dispose();
  }, [controller]);

  const enabledTools = tools.filter((tool) => !tool.isDisabled);
  const summary = pluginToolSummary(enabledTools.length, tools.length);
  if (presentation === "page") return <section className="codex-plugin-detail-section" aria-label="Tools">
    <div className="codex-plugin-detail-section-heading"><h2>Tools</h2>{tools.length > 0 ? <span>{summary}</span> : null}</div>
    {snapshot.status === "loading" ? <p role="status">Loading tools…</p> : null}
    {snapshot.failure != null ? <p role="alert">{snapshot.failure instanceof Error ? snapshot.failure.message : String(snapshot.failure)}</p> : null}
    {snapshot.status !== "loading" && snapshot.failure == null && tools.length === 0 ? <p>No tools available</p> : null}
    <div className="codex-plugin-tool-list">{tools.map((tool) => <div className="codex-plugin-tool-row" key={tool.name}><div><strong>{tool.title ?? tool.name}</strong>{tool.description ? <p>{tool.description}</p> : null}</div><button aria-checked={!tool.isDisabled} aria-label={`Enable ${tool.title ?? tool.name}`} className="codex-plugin-toggle" disabled={snapshot.pendingTool != null} onClick={() => void controller.toggle(tool.name).catch(() => {})} role="switch" type="button"><span /></button></div>)}</div>
  </section>;
  if (tools.length === 0) return null;
  return <section aria-label="Tools">
    <button aria-controls={detailsId} aria-expanded={expanded} onClick={() => setExpanded((value) => !value)} type="button">Tools <span>{summary}</span>⌄</button>
    {expanded ? <div id={detailsId}>
      {snapshot.status === "loading" ? <p role="status" /> : null}
      {snapshot.failure != null ? <p role="alert">{snapshot.failure instanceof Error ? snapshot.failure.message : String(snapshot.failure)}</p> : null}
      {tools.map((tool) => {
        const label = tool.title ?? tool.name;
        const action = tool.isDisabled ? "Enable" : "Disable";
        return <button aria-label={`${action} ${label}`} disabled={snapshot.pendingTool != null} key={tool.name} onClick={() => void controller.toggle(tool.name).catch(() => {})} title={tool.description ?? undefined} type="button">{action} {label}</button>;
      })}
    </div> : null}
  </section>;
}

// @evidence src/app/dist/renderer/assets/view-B5Ug8wEm.js#L1205
// @evidence src/app/dist/renderer/assets/view-B5Ug8wEm.js#L1614
export function PluginSetupForm({ intro, fields, initialValues, submitLabel, installLabel, isBusy, onSubmit }: {
  intro: string;
  fields: readonly PluginVariableField[];
  initialValues: Record<string, string>;
  submitLabel: string;
  installLabel?: string;
  isBusy: boolean;
  onSubmit(values: Record<string, string>): Promise<void>;
}) {
  const [values, setValues] = useState(() => Object.fromEntries(fields.map((field) => [field.key, initialValues[field.key] ?? field.defaultValue ?? ""])));
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const missing = missingRequiredPluginFields(fields, values);
  return <form className="sand-plugin-setup" onSubmit={(event) => {
    event.preventDefault();
    if (missing.length > 0) { setSubmitted(true); return; }
    setError(null);
    setPending(true);
    void onSubmit(normalizePluginSetupValues(fields, values)).catch((reason) => {
      setError(reason instanceof Error ? reason.message : String(reason));
    }).finally(() => setPending(false));
  }}>
    <p>{intro}</p>
    <div>
      {fields.map((field) => {
        const invalid = submitted && missing.some((missingField) => missingField.key === field.key);
        return <div key={field.key}>
          <label htmlFor={`plugin-${field.key}`}>{field.label}{field.isRequired ? null : " (optional)"}</label>
          <input aria-invalid={invalid || undefined} id={`plugin-${field.key}`} onChange={(event) => { const nextValue = event.currentTarget.value; setValues((current) => ({ ...current, [field.key]: nextValue })); }} placeholder={field.placeholder ?? field.key} type={field.isSecret ? "password" : "text"} value={values[field.key] ?? ""} />
          {invalid ? <p>{field.label} is required</p> : !invalid && field.hint != null ? <p>{field.hint}</p> : null}
        </div>;
      })}
    </div>
    {missing.length > 0 && submitted ? <span>Fill in the required {missing.length === 1 ? "field" : "fields"} to continue</span> : null}
    {error != null ? <p role="alert">{error}</p> : null}
    <button aria-label={installLabel} title={installLabel} aria-busy={installLabel != null && (isBusy || pending) || undefined} className={installLabel == null ? undefined : "codex-plugin-install-action"} disabled={isBusy || pending} type="submit">{installLabel == null ? submitLabel : <CodexPluginIcon name={isBusy || pending ? "refresh" : "plus"} />}</button>
  </form>;
}

function AccountManager({
  item,
  heading = "Accounts",
  disabled,
  onAuthenticate,
  onAddAccount,
  onRenameAccount,
  onRemoveAccount
}: {
  item: Extract<PluginBrowserItem, { kind: "server" }>;
  heading?: string;
  disabled: boolean;
  onAuthenticate?: PluginsBrowserProps["onAuthenticate"];
  onAddAccount?: PluginsBrowserProps["onAddAccount"];
  onRenameAccount?: PluginsBrowserProps["onRenameAccount"];
  onRemoveAccount?: PluginsBrowserProps["onRemoveAccount"];
}) {
  const accounts: readonly McpServerSummary[] = item.accountSlots ?? [{
    id: item.id,
    name: item.displayName,
    serverIdentifier: item.id,
    accountKey: item.accountLabel ?? "default",
    rowServerIdentifier: item.id,
    transport: "http",
    toolCount: 0,
    customInstructions: "",
    isTeamServer: false,
    status: item.status === "authentication-required" ? "needsAuth" : item.status === "connected" ? "connected" : "error"
  }];
  const [editing, setEditing] = useState<{ accountKey: string; draft: string; confirming: boolean } | null>(null);
  const [newLabel, setNewLabel] = useState<string | null>(null);
  const submitRename = () => {
    if (editing == null) return;
    const next = editing.draft.trim();
    setEditing(null);
    if (next.length > 0 && next !== editing.accountKey) onRenameAccount?.({ serverId: item.id, accountKey: editing.accountKey, newAccountKey: next });
  };
  const submitAdd = () => {
    const label = newLabel?.trim() ?? "";
    const action = pluginAccountAction(accounts, label);
    setNewLabel(null);
    if (action === "authenticate") onAuthenticate?.(item.id, label);
    if (action === "add") onAddAccount?.(item.id, label);
  };
  if (accounts.length === 0) return null;
  return (
    <section aria-label="Accounts">
      <h3>{heading}</h3>
      {accounts.map((account) => {
        const canRename = canRenamePluginAccount(account, account);
        const active = editing?.accountKey === account.accountKey;
        return <div key={account.serverIdentifier}>
          {active ? <input aria-label={`Rename ${pluginAccountLabel(account.accountKey)} account`} onChange={(event) => { const nextDraft = event.currentTarget.value; setEditing((current) => current == null ? current : { ...current, draft: nextDraft }); }} onKeyDown={(event) => { if (event.key === "Enter") submitRename(); if (event.key === "Escape") setEditing(null); }} type="text" value={editing?.draft ?? ""} /> : <span>{pluginAccountLabel(account.accountKey)}</span>}
          {canRename ? <button aria-label={active ? `Save ${pluginAccountLabel(account.accountKey)} account` : `Edit ${pluginAccountLabel(account.accountKey)} account`} disabled={disabled} onClick={() => active ? submitRename() : setEditing({ accountKey: account.accountKey, draft: account.accountKey, confirming: false })} type="button">{active ? "✓" : "Edit"}</button> : null}
          <PluginAccountStatus account={account} />
          {account.status === "error" && account.statusDetail != null ? <span role="alert">{account.statusDetail}</span> : null}
          {account.status === "needsAuth" ? <button disabled={disabled} onClick={() => onAuthenticate?.(account.id, account.accountKey)} type="button">Authenticate</button> : null}
          {canRename && account.accountKey !== "default" ? editing?.accountKey === account.accountKey && editing.confirming ? <button disabled={disabled} onClick={() => { setEditing(null); onRemoveAccount?.({ serverId: account.id, accountKey: account.accountKey }); }} type="button">Confirm</button> : <button disabled={disabled} onClick={() => setEditing({ accountKey: account.accountKey, draft: account.accountKey, confirming: true })} type="button">Remove</button> : null}
        </div>;
      })}
      {item.url == null ? null : newLabel == null ? <button disabled={disabled} onClick={() => setNewLabel("")} type="button">Add</button> : <div><input aria-label="New account label" autoFocus onChange={(event) => setNewLabel(event.currentTarget.value)} onKeyDown={(event) => { if (event.key === "Enter") submitAdd(); if (event.key === "Escape") setNewLabel(null); }} placeholder="Label this account, e.g. work or personal" type="text" value={newLabel} /><button disabled={disabled} onClick={submitAdd} type="button">Authorize</button><button onClick={() => setNewLabel(null)} type="button">Cancel</button></div>}
    </section>
  );
}

// Exact SVG assets from the local Codex 26.930.51102 distribution.
const codexPluginIcons = {
  gmail: "<svg width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M6.54552 19.5021V11.7747L4.14899 9.58218L2 8.36554V18.1384C2 18.893 2.61137 19.5021 3.36366 19.5021H6.54552Z\" fill=\"#4285F4\"/><path d=\"M17.4546 19.5021H20.6365C21.391 19.5021 22.0001 18.8907 22.0001 18.1384V8.36554L19.566 9.75916L17.4546 11.7747V19.5021Z\" fill=\"#34A853\"/><path d=\"M6.54533 11.7747L6.21924 8.75535L6.54533 5.86554L12 9.9565L17.4546 5.86554L17.8194 8.59933L17.4546 11.7747L12 15.8657L6.54533 11.7747Z\" fill=\"#EA4335\"/><path d=\"M17.4546 5.86552V11.7747L22.0001 8.36556V6.54734C22.0001 4.86095 20.0751 3.89957 18.7274 4.91095L17.4546 5.86552Z\" fill=\"#FBBC04\"/><path d=\"M2 8.3655L4.09056 9.93341L6.54552 11.7746V5.86546L5.27277 4.91089C3.92275 3.89951 2 4.86089 2 6.54728V8.3655Z\" fill=\"#C5221F\"/></svg>\n",
  slack: "<svg width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M6.36058 14.5772C6.36058 15.7106 5.44531 16.6266 4.31286 16.6266C3.18041 16.6266 2.26514 15.7106 2.26514 14.5772C2.26514 13.4438 3.18041 12.5278 4.31286 12.5278H6.36058V14.5772ZM7.38444 14.5772C7.38444 13.4438 8.2997 12.5278 9.43216 12.5278C10.5646 12.5278 11.4799 13.4438 11.4799 14.5772V19.7006C11.4799 20.834 10.5646 21.75 9.43216 21.75C8.2997 21.75 7.38444 20.834 7.38444 19.7006V14.5772Z\" fill=\"#E01E5A\"/><path d=\"M9.43253 6.34875C8.30008 6.34875 7.38481 5.43274 7.38481 4.29937C7.38481 3.16601 8.30008 2.25 9.43253 2.25C10.565 2.25 11.4803 3.16601 11.4803 4.29937V6.34875H9.43253ZM9.43253 7.38896C10.565 7.38896 11.4803 8.30497 11.4803 9.43833C11.4803 10.5717 10.565 11.4877 9.43253 11.4877H4.29772C3.16527 11.4877 2.25 10.5717 2.25 9.43833C2.25 8.30497 3.16527 7.38896 4.29772 7.38896H9.43253Z\" fill=\"#36C5F0\"/><path d=\"M17.6388 9.43833C17.6388 8.30497 18.5541 7.38896 19.6865 7.38896C20.819 7.38896 21.7343 8.30497 21.7343 9.43833C21.7343 10.5717 20.819 11.4877 19.6865 11.4877H17.6388V9.43833ZM16.615 9.43833C16.615 10.5717 15.6997 11.4877 14.5673 11.4877C13.4348 11.4877 12.5195 10.5717 12.5195 9.43833V4.29937C12.5195 3.16601 13.4348 2.25 14.5673 2.25C15.6997 2.25 16.615 3.16601 16.615 4.29937V9.43833Z\" fill=\"#2EB67D\"/><path d=\"M14.5673 17.6513C15.6997 17.6513 16.615 18.5673 16.615 19.7006C16.615 20.834 15.6997 21.75 14.5673 21.75C13.4348 21.75 12.5195 20.834 12.5195 19.7006V17.6513H14.5673ZM14.5673 16.6266C13.4348 16.6266 12.5195 15.7106 12.5195 14.5772C12.5195 13.4438 13.4348 12.5278 14.5673 12.5278H19.7021C20.8345 12.5278 21.7498 13.4438 21.7498 14.5772C21.7498 15.7106 20.8345 16.6266 19.7021 16.6266H14.5673Z\" fill=\"#ECB22E\"/></svg>\n",
  notion: "<svg width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M6.1039 5.90972C6.68754 6.38386 6.90648 6.34768 8.00238 6.27457L18.3342 5.65418C18.5534 5.65418 18.3711 5.43557 18.2981 5.39924L16.5822 4.15879C16.2534 3.90354 15.8153 3.61122 14.9758 3.68434L4.9715 4.41403C4.60665 4.45021 4.53377 4.63262 4.67909 4.77886L6.1039 5.90972ZM6.72422 8.31752V19.1884C6.72422 19.7726 7.01618 19.9912 7.6733 19.955L19.028 19.298C19.6854 19.2619 19.7586 18.86 19.7586 18.3854V7.58753C19.7586 7.1137 19.5763 6.85816 19.1739 6.89464L7.30815 7.58753C6.87027 7.62433 6.72422 7.84337 6.72422 8.31752ZM17.9335 8.90066C18.0063 9.22933 17.9335 9.55768 17.6043 9.5946L17.0571 9.70361V17.7292C16.5822 17.9845 16.1441 18.1304 15.7791 18.1304C15.1947 18.1304 15.0484 17.9479 14.6107 17.401L11.0321 11.783V17.2186L12.1645 17.4741C12.1645 17.4741 12.1645 18.1304 11.2509 18.1304L8.73222 18.2765C8.65905 18.1304 8.73222 17.7659 8.98769 17.6929L9.64494 17.5108V10.324L8.73237 10.2509C8.6592 9.92222 8.84146 9.44837 9.35298 9.41159L12.0549 9.22946L15.7791 14.9205V9.88603L14.8296 9.77704C14.7567 9.37526 15.0484 9.08353 15.4135 9.04735L17.9335 8.90066ZM4.13151 3.4291L14.5376 2.66279C15.8155 2.55318 16.1443 2.6266 16.9475 3.21005L20.2692 5.54473C20.8173 5.9462 21 6.05551 21 6.49316V19.298C21 20.1005 20.7077 20.5751 19.6856 20.6477L7.60101 21.3775C6.83376 21.4141 6.4686 21.3047 6.0668 20.7937L3.6206 17.6199C3.18227 17.0357 3 16.5986 3 16.0873V4.70545C3 4.04918 3.29242 3.50177 4.13151 3.4291Z\" fill=\"black\"/></svg>\n",
  github: "<svg width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M12 1.95068C17.525 1.95068 22 6.42568 22 11.9507C21.9995 14.0459 21.3419 16.0883 20.1198 17.7902C18.8977 19.4922 17.1727 20.768 15.1875 21.4382C14.6875 21.5382 14.5 21.2257 14.5 20.9632C14.5 20.6257 14.5125 19.5507 14.5125 18.2132C14.5125 17.2757 14.2 16.6757 13.8375 16.3632C16.0625 16.1132 18.4 15.2632 18.4 11.4257C18.4 10.3257 18.0125 9.43818 17.375 8.73818C17.475 8.48818 17.825 7.46318 17.275 6.08818C17.275 6.08818 16.4375 5.81318 14.525 7.11318C13.725 6.88818 12.875 6.77568 12.025 6.77568C11.175 6.77568 10.325 6.88818 9.525 7.11318C7.6125 5.82568 6.775 6.08818 6.775 6.08818C6.225 7.46318 6.575 8.48818 6.675 8.73818C6.0375 9.43818 5.65 10.3382 5.65 11.4257C5.65 15.2507 7.975 16.1132 10.2 16.3632C9.9125 16.6132 9.65 17.0507 9.5625 17.7007C8.9875 17.9632 7.55 18.3882 6.65 16.8757C6.4625 16.5757 5.9 15.8382 5.1125 15.8507C4.275 15.8632 4.775 16.3257 5.125 16.5132C5.55 16.7507 6.0375 17.6382 6.15 17.9257C6.35 18.4882 7 19.5632 9.5125 19.1007C9.5125 19.9382 9.525 20.7257 9.525 20.9632C9.525 21.2257 9.3375 21.5257 8.8375 21.4382C6.8458 20.7752 5.11342 19.502 3.88611 17.799C2.65881 16.096 1.9989 14.0498 2 11.9507C2 6.42568 6.475 1.95068 12 1.95068Z\" fill=\"#0D0D0D\"/></svg>\n",
  figma: "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M5 5.5A3.5 3.5 0 0 1 8.5 2H12v7H8.5A3.5 3.5 0 0 1 5 5.5z\" /><path d=\"M12 2h3.5a3.5 3.5 0 1 1 0 7H12V2z\" /><path d=\"M12 12.5a3.5 3.5 0 1 1 7 0 3.5 3.5 0 1 1-7 0z\" /><path d=\"M5 19.5A3.5 3.5 0 0 1 8.5 16H12v3.5a3.5 3.5 0 1 1-7 0z\" /><path d=\"M5 12.5A3.5 3.5 0 0 1 8.5 9H12v7H8.5A3.5 3.5 0 0 1 5 12.5z\" /></svg>\n",
  linear: "<svg width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><g clip-path=\"url(#clip0_8150_7012)\"><path d=\"M2.41207 13.8046C2.36757 13.6149 2.59357 13.4954 2.73135 13.6332L10.0338 20.9356C10.1716 21.0734 10.0521 21.2994 9.86243 21.2549C6.17729 20.3904 3.27655 17.4897 2.41207 13.8046ZM2.16737 10.8778C2.16384 10.9345 2.18514 10.9898 2.22528 11.0299L12.6371 21.4417C12.6772 21.4818 12.7325 21.5032 12.7892 21.4996C13.263 21.4701 13.7279 21.4076 14.1817 21.3144C14.3346 21.283 14.3877 21.0952 14.2773 20.9848L2.68218 9.3897C2.57181 9.27932 2.38395 9.33244 2.35255 9.48534C2.25936 9.93906 2.19688 10.404 2.16737 10.8778ZM3.00918 7.44108C2.97588 7.51584 2.99284 7.6032 3.05071 7.66108L16.0059 20.6163C16.0638 20.6742 16.1512 20.6911 16.2259 20.6578C16.5831 20.4987 16.9293 20.3193 17.263 20.121C17.3734 20.0554 17.3905 19.9037 17.2997 19.8129L3.85412 6.36734C3.76331 6.27652 3.61158 6.29356 3.54598 6.40398C3.34771 6.73766 3.16829 7.08386 3.00918 7.44108ZM4.69873 5.1148C4.62471 5.04078 4.62013 4.92206 4.68987 4.84398C6.52289 2.79186 9.18927 1.5 12.1574 1.5C17.6855 1.5 22.167 5.98146 22.167 11.5096C22.167 14.4777 20.8751 17.1441 18.823 18.9771C18.745 19.0469 18.6262 19.0423 18.5522 18.9683L4.69873 5.1148Z\" fill=\"#222326\"/></g><defs><clipPath id=\"clip0_8150_7012\"><rect width=\"20\" height=\"20\" fill=\"white\" transform=\"translate(2.16699 1.5)\"/></clipPath></defs></svg>\n",
  googledrive: "<svg width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M3.51105 18.4269L4.39307 19.9615C4.57634 20.2846 4.8398 20.5384 5.14908 20.723L8.29914 15.2307H1.99902C1.99902 15.5884 2.09066 15.9461 2.27394 16.2692L3.51105 18.4269Z\" fill=\"#0066DA\"/><path d=\"M11.999 8.76916L8.84897 3.27686C8.53969 3.46147 8.27623 3.71532 8.09295 4.03839L2.27394 14.1922C2.09403 14.5083 1.99926 14.8663 1.99902 15.2307H8.29914L11.999 8.76916Z\" fill=\"#00AC47\"/><path d=\"M18.8492 20.723C19.1585 20.5384 19.422 20.2846 19.6053 19.9615L19.9718 19.3269L21.7244 16.2692C21.9077 15.9461 21.9993 15.5884 21.9993 15.2307H15.6987L17.0394 17.8846L18.8492 20.723Z\" fill=\"#EA4335\"/><path d=\"M11.9982 8.76923L15.1483 3.27692C14.839 3.09231 14.4839 3 14.1173 3H9.87907C9.51252 3 9.15742 3.10385 8.84814 3.27692L11.9982 8.76923Z\" fill=\"#00832D\"/><path d=\"M15.6983 15.2307H8.29849L5.14844 20.723C5.45772 20.9076 5.81281 20.9999 6.17937 20.9999H17.8174C18.1839 20.9999 18.539 20.8961 18.8483 20.723L15.6983 15.2307Z\" fill=\"#2684FC\"/><path d=\"M18.8146 9.11532L15.9051 4.03839C15.7218 3.71532 15.4584 3.46147 15.1491 3.27686L11.999 8.76916L15.6989 15.2307H21.9876C21.9876 14.873 21.8959 14.5153 21.7127 14.1922L18.8146 9.11532Z\" fill=\"#FFBA00\"/></svg>\n",
  googlecalendar: "<svg width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M16.7369 7.26318H7.26318V16.7368H16.7369V7.26318Z\" fill=\"white\"/><path d=\"M16.7367 21L20.9999 16.7369L18.8683 16.3732L16.7367 16.7369L16.3477 18.6866L16.7367 21Z\" fill=\"#EA4335\"/><path d=\"M3 16.7369V19.579C3 20.3641 3.63592 21 4.42105 21H7.26316L7.70087 18.8684L7.26316 16.7369L4.94057 16.3732L3 16.7369Z\" fill=\"#188038\"/><path d=\"M20.9999 7.26316V4.42105C20.9999 3.63592 20.364 3 19.5788 3H16.7367C16.4773 4.05721 16.3477 4.83523 16.3477 5.33408C16.3477 5.83291 16.4773 6.47593 16.7367 7.26316C17.6796 7.53315 18.3901 7.66815 18.8683 7.66815C19.3465 7.66815 20.057 7.53315 20.9999 7.26316Z\" fill=\"#1967D2\"/><path d=\"M21 7.26318H16.7368V16.7368H21V7.26318Z\" fill=\"#FBBC04\"/><path d=\"M16.7369 16.7368H7.26318V21H16.7369V16.7368Z\" fill=\"#34A853\"/><path d=\"M16.7368 3H4.42105C3.63592 3 3 3.63592 3 4.42105V16.7368H7.26316V7.26316H16.7368V3Z\" fill=\"#4285F4\"/><path d=\"M9.20617 14.6124C8.8521 14.3732 8.60696 14.0239 8.47314 13.562L9.295 13.2233C9.3696 13.5076 9.49985 13.7278 9.68577 13.8841C9.87052 14.0404 10.0955 14.1174 10.3584 14.1174C10.6272 14.1174 10.8581 14.0357 11.0512 13.8723C11.2442 13.7089 11.3413 13.5004 11.3413 13.2482C11.3413 12.9901 11.2395 12.7793 11.0358 12.6158C10.8321 12.4524 10.5763 12.3707 10.2708 12.3707H9.79591V11.5572H10.2222C10.4851 11.5572 10.7066 11.4861 10.8866 11.344C11.0666 11.2019 11.1566 11.0077 11.1566 10.7602C11.1566 10.5399 11.076 10.3647 10.915 10.2332C10.7539 10.1018 10.5502 10.0354 10.3027 10.0354C10.0612 10.0354 9.86933 10.0994 9.72723 10.2285C9.58522 10.3579 9.47844 10.5213 9.41696 10.7033L8.60341 10.3647C8.71117 10.0591 8.90894 9.78914 9.19906 9.55584C9.48921 9.32255 9.85985 9.20532 10.3099 9.20532C10.6426 9.20532 10.9422 9.26928 11.2075 9.39834C11.4727 9.52743 11.6812 9.70624 11.8316 9.93361C11.982 10.1622 12.0566 10.4179 12.0566 10.7022C12.0566 10.9923 11.9867 11.2374 11.847 11.4387C11.7072 11.6401 11.5355 11.794 11.3318 11.9018V11.9503C11.5948 12.0588 11.8233 12.2368 11.9926 12.4654C12.1643 12.6964 12.2508 12.9723 12.2508 13.2944C12.2508 13.6165 12.1691 13.9043 12.0056 14.1565C11.8422 14.4087 11.616 14.6077 11.3295 14.7522C11.0417 14.8966 10.7184 14.9701 10.3596 14.9701C9.94394 14.9712 9.56025 14.8516 9.20617 14.6124ZM14.2545 10.534L13.3521 11.1865L12.9009 10.502L14.5197 9.3344H15.1402V14.8422H14.2545V10.534Z\" fill=\"#4285F4\"/></svg>\n",
  outlook: "<svg width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><mask id=\"mask0_8150_7038\" style=\"mask-type:alpha\" maskUnits=\"userSpaceOnUse\" x=\"2\" y=\"2\" width=\"20\" height=\"20\"><path d=\"M2.5 9.15351C2.5 8.12417 3.02773 7.1667 3.89802 6.61704L10.398 2.51177C11.3766 1.89373 12.6234 1.89373 13.602 2.51178L20.102 6.61704C20.9723 7.1667 21.5 8.12417 21.5 9.15351V18.5C21.5 20.1569 20.1569 21.5 18.5 21.5H5.5C3.84315 21.5 2.5 20.1569 2.5 18.5V9.15351Z\" fill=\"#D9D9D9\"/></mask><g mask=\"url(#mask0_8150_7038)\"><path d=\"M2.5 10.0318C2.5 9.10555 2.5 8.64243 2.62632 8.221C2.73816 7.84788 2.9216 7.50011 3.16638 7.19711C3.44285 6.85489 3.82508 6.59337 4.58952 6.07033L7.48253 4.0909C9.11254 2.97563 9.92755 2.41799 10.8114 2.20168C11.5923 2.01057 12.4077 2.01057 13.1886 2.20168C14.0725 2.41799 14.8875 2.97563 16.5175 4.0909L19.4105 6.07033C20.1749 6.59337 20.5571 6.85489 20.8336 7.19711C21.0784 7.50011 21.2618 7.84788 21.3737 8.221C21.5 8.64243 21.5 9.10555 21.5 10.0318V16.7C21.5 18.3802 21.5 19.2202 21.173 19.862C20.8854 20.4265 20.4265 20.8854 19.862 21.173C19.2202 21.5 18.3802 21.5 16.7 21.5H7.3C5.61984 21.5 4.77976 21.5 4.13803 21.173C3.57354 20.8854 3.1146 20.4265 2.82698 19.862C2.5 19.2202 2.5 18.3802 2.5 16.7V10.0318Z\" fill=\"url(#paint0_linear_8150_7038)\"/><path d=\"M17.0491 7.67109L8.5 13.5L1 8.5L12 1L17.0318 4.35453C18.2118 5.14123 18.2209 6.87214 17.0491 7.67109Z\" fill=\"url(#paint1_linear_8150_7038)\"/><path d=\"M13.9227 5.26442L4.5 11L1 8.5L12 1.5L13.9378 2.71113C14.8844 3.30273 14.8762 4.68405 13.9227 5.26442Z\" fill=\"url(#paint2_linear_8150_7038)\"/><path d=\"M4 21.5V21L20.6066 9.9289C21.0206 9.65292 21.3169 9.23255 21.4375 8.74987L22 6.5V21.5H4Z\" fill=\"url(#paint3_linear_8150_7038)\"/><path d=\"M1 8.5V21.5H12.6116C13.9307 21.5 15 20.4307 15 19.1116C15 18.313 14.6009 17.5673 13.9364 17.1243L1 8.5Z\" fill=\"url(#paint4_linear_8150_7038)\"/></g><g filter=\"url(#filter0_d_8150_7038)\"><rect x=\"1\" y=\"11.5\" width=\"9\" height=\"9\" rx=\"1.75\" fill=\"url(#paint5_linear_8150_7038)\"/></g><path d=\"M3.1001 15.9309C3.1001 15.4187 3.17548 14.9888 3.32626 14.6412C3.43878 14.3851 3.5918 14.1553 3.78533 13.9518C3.98111 13.7482 4.19489 13.5973 4.42668 13.499C4.73498 13.3664 5.09053 13.3 5.49335 13.3C6.22246 13.3 6.8053 13.5299 7.24187 13.9895C7.68069 14.4491 7.9001 15.0883 7.9001 15.9069C7.9001 16.7187 7.68294 17.3544 7.24862 17.814C6.8143 18.2714 6.23371 18.5 5.50685 18.5C4.77098 18.5 4.18589 18.2725 3.75157 17.8175C3.31726 17.3601 3.1001 16.7313 3.1001 15.9309ZM4.12963 15.8966C4.12963 16.466 4.25903 16.8982 4.51782 17.1932C4.77661 17.4859 5.10516 17.6322 5.50347 17.6322C5.90179 17.6322 6.22809 17.487 6.48238 17.1966C6.73892 16.9039 6.86719 16.466 6.86719 15.8829C6.86719 15.3066 6.74229 14.8767 6.4925 14.5932C6.24496 14.3096 5.91529 14.1679 5.50347 14.1679C5.09166 14.1679 4.75973 14.3119 4.50769 14.6C4.25565 14.8859 4.12963 15.3181 4.12963 15.8966Z\" fill=\"white\"/><defs><filter id=\"filter0_d_8150_7038\" x=\"0.5\" y=\"11.25\" width=\"10\" height=\"10\" filterUnits=\"userSpaceOnUse\" color-interpolation-filters=\"sRGB\"><feFlood flood-opacity=\"0\" result=\"BackgroundImageFix\"/><feColorMatrix in=\"SourceAlpha\" type=\"matrix\" values=\"0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 127 0\" result=\"hardAlpha\"/><feOffset dy=\"0.25\"/><feGaussianBlur stdDeviation=\"0.25\"/><feComposite in2=\"hardAlpha\" operator=\"out\"/><feColorMatrix type=\"matrix\" values=\"0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0.25 0\"/><feBlend mode=\"normal\" in2=\"BackgroundImageFix\" result=\"effect1_dropShadow_8150_7038\"/><feBlend mode=\"normal\" in=\"SourceGraphic\" in2=\"effect1_dropShadow_8150_7038\" result=\"shape\"/></filter><linearGradient id=\"paint0_linear_8150_7038\" x1=\"19.5\" y1=\"7\" x2=\"10\" y2=\"15\" gradientUnits=\"userSpaceOnUse\"><stop stop-color=\"#3F33CF\"/><stop offset=\"0.460436\" stop-color=\"#1A47BA\"/><stop offset=\"1\" stop-color=\"#1140A7\"/></linearGradient><linearGradient id=\"paint1_linear_8150_7038\" x1=\"16.5\" y1=\"4.5\" x2=\"5.5\" y2=\"12\" gradientUnits=\"userSpaceOnUse\"><stop stop-color=\"#7583F7\"/><stop offset=\"0.459442\" stop-color=\"#237FE9\"/><stop offset=\"1\" stop-color=\"#0F5CC8\"/></linearGradient><linearGradient id=\"paint2_linear_8150_7038\" x1=\"13.5\" y1=\"2.5\" x2=\"4\" y2=\"10.5\" gradientUnits=\"userSpaceOnUse\"><stop stop-color=\"#A4B7FC\"/><stop offset=\"0.646453\" stop-color=\"#42D1FE\"/><stop offset=\"1\" stop-color=\"#159CFF\"/></linearGradient><linearGradient id=\"paint3_linear_8150_7038\" x1=\"21.5\" y1=\"13.5\" x2=\"9.5\" y2=\"20\" gradientUnits=\"userSpaceOnUse\"><stop stop-color=\"#81AFF3\"/><stop offset=\"0.462193\" stop-color=\"#14A5F5\"/><stop offset=\"1\" stop-color=\"#079BEF\"/></linearGradient><linearGradient id=\"paint4_linear_8150_7038\" x1=\"3\" y1=\"17\" x2=\"15\" y2=\"19\" gradientUnits=\"userSpaceOnUse\"><stop stop-color=\"#43C6FF\"/><stop offset=\"1\" stop-color=\"#37CEFF\"/></linearGradient><linearGradient id=\"paint5_linear_8150_7038\" x1=\"5.5\" y1=\"11.5\" x2=\"5.5\" y2=\"20.5\" gradientUnits=\"userSpaceOnUse\"><stop stop-color=\"#1F94E5\"/><stop offset=\"1\" stop-color=\"#1447AE\"/></linearGradient></defs></svg>\n",
  dropbox: "<svg width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M6.62777 3.00696L1.25488 6.38196L6.62777 9.75695L12.0016 6.38196L17.3745 9.75695L22.7474 6.38196L17.3745 3.00696L12.0016 6.38196L6.62777 3.00696Z\" fill=\"#0061FE\"/><path d=\"M6.62777 16.507L1.25488 13.132L6.62777 9.75696L12.0016 13.132L6.62777 16.507Z\" fill=\"#0061FE\"/><path d=\"M12.0015 13.132L17.3744 9.75696L22.7473 13.132L17.3744 16.507L12.0015 13.132Z\" fill=\"#0061FE\"/><path d=\"M12.0013 21.007L6.62744 17.632L12.0013 14.257L17.3742 17.632L12.0013 21.007Z\" fill=\"#0061FE\"/></svg>\n",
  canva: "<svg width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M12 22C17.5228 22 22 17.5228 22 12C22 6.47715 17.5228 2 12 2C6.47715 2 2 6.47715 2 12C2 17.5228 6.47715 22 12 22Z\" fill=\"#7D2AE7\"/><path d=\"M12 22C17.5228 22 22 17.5228 22 12C22 6.47715 17.5228 2 12 2C6.47715 2 2 6.47715 2 12C2 17.5228 6.47715 22 12 22Z\" fill=\"url(#paint0_radial_8150_6854)\"/><path d=\"M12 22C17.5228 22 22 17.5228 22 12C22 6.47715 17.5228 2 12 2C6.47715 2 2 6.47715 2 12C2 17.5228 6.47715 22 12 22Z\" fill=\"url(#paint1_radial_8150_6854)\"/><path d=\"M12 22C17.5228 22 22 17.5228 22 12C22 6.47715 17.5228 2 12 2C6.47715 2 2 6.47715 2 12C2 17.5228 6.47715 22 12 22Z\" fill=\"url(#paint2_radial_8150_6854)\"/><path d=\"M12 22C17.5228 22 22 17.5228 22 12C22 6.47715 17.5228 2 12 2C6.47715 2 2 6.47715 2 12C2 17.5228 6.47715 22 12 22Z\" fill=\"url(#paint3_radial_8150_6854)\"/><path d=\"M16.3172 14.0514C16.2346 14.0514 16.162 14.1211 16.0864 14.2733C15.2329 16.0039 13.7588 17.2284 12.053 17.2284C10.0806 17.2284 8.85912 15.4479 8.85912 12.9881C8.85912 8.82143 11.1807 6.41235 13.2198 6.41235C14.1726 6.41235 14.7545 7.01114 14.7545 7.96403C14.7545 9.09497 14.112 9.69376 14.112 10.0926C14.112 10.2717 14.2234 10.3801 14.4442 10.3801C15.3315 10.3801 16.3728 9.36055 16.3728 7.92026C16.3728 6.52375 15.1574 5.49725 13.1183 5.49725C9.74837 5.49725 6.75342 8.62151 6.75342 12.9443C6.75342 16.2904 8.66418 18.5016 11.6124 18.5016C14.7416 18.5016 16.5509 15.3882 16.5509 14.3777C16.5509 14.1539 16.4365 14.0514 16.3172 14.0514Z\" fill=\"white\"/><defs><radialGradient id=\"paint0_radial_8150_6854\" cx=\"0\" cy=\"0\" r=\"1\" gradientUnits=\"userSpaceOnUse\" gradientTransform=\"translate(5.86316 19.7263) rotate(-49.4156) scale(15.4683)\"><stop stop-color=\"#6420FF\"/><stop offset=\"1\" stop-color=\"#6420FF\" stop-opacity=\"0\"/></radialGradient><radialGradient id=\"paint1_radial_8150_6854\" cx=\"0\" cy=\"0\" r=\"1\" gradientUnits=\"userSpaceOnUse\" gradientTransform=\"translate(7.29474 4.27368) rotate(54.7035) scale(17.4434)\"><stop stop-color=\"#00C4CC\"/><stop offset=\"1\" stop-color=\"#00C4CC\" stop-opacity=\"0\"/></radialGradient><radialGradient id=\"paint2_radial_8150_6854\" cx=\"0\" cy=\"0\" r=\"1\" gradientUnits=\"userSpaceOnUse\" gradientTransform=\"translate(5.86316 19.7263) rotate(-45.1954) scale(15.2811 7.02796)\"><stop stop-color=\"#6420FF\"/><stop offset=\"1\" stop-color=\"#6420FF\" stop-opacity=\"0\"/></radialGradient><radialGradient id=\"paint3_radial_8150_6854\" cx=\"0\" cy=\"0\" r=\"1\" gradientUnits=\"userSpaceOnUse\" gradientTransform=\"translate(10.1789 4.69474) rotate(66.5198) scale(15.7459 26.3779)\"><stop stop-color=\"#00C4CC\" stop-opacity=\"0.725916\"/><stop offset=\"0.0001\" stop-color=\"#00C4CC\"/><stop offset=\"1\" stop-color=\"#00C4CC\" stop-opacity=\"0\"/></radialGradient></defs></svg>\n",
  jira: "<svg width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M20.248 3H11.5801C11.5801 4.03775 11.9923 5.03299 12.7261 5.76679C13.4599 6.50058 14.4552 6.91283 15.4929 6.91283H17.0896V8.45439C17.091 10.6134 18.8409 12.3633 20.9999 12.3647V3.75198C20.9999 3.33667 20.6633 3 20.248 3Z\" fill=\"#1868DB\"/><path d=\"M15.9594 7.31897H7.2915C7.29289 9.47801 9.04279 11.2279 11.2018 11.2293H12.7985V12.7759C12.8013 14.9349 14.5523 16.6837 16.7114 16.6837V8.07095C16.7114 7.65564 16.3747 7.31897 15.9594 7.31897Z\" fill=\"#1868DB\"/><path d=\"M11.6679 11.6353H3C3 13.7963 4.75183 15.5481 6.91283 15.5481H8.51455V17.0897C8.51593 19.2468 10.2628 20.9959 12.4199 21V12.3873C12.4199 11.972 12.0832 11.6353 11.6679 11.6353Z\" fill=\"#1868DB\"/></svg>\n",
  trello: "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\" ry=\"2\" /><rect width=\"3\" height=\"9\" x=\"7\" y=\"7\" /><rect width=\"3\" height=\"5\" x=\"14\" y=\"7\" /></svg>\n",
  microsoftteams: "<svg width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><circle cx=\"9.75\" cy=\"5\" r=\"3\" fill=\"url(#paint0_radial_8150_7022)\"/><circle cx=\"9.75\" cy=\"5\" r=\"3\" fill=\"url(#paint1_linear_8150_7022)\"/><circle cx=\"17.25\" cy=\"7\" r=\"3\" fill=\"url(#paint2_radial_8150_7022)\"/><circle cx=\"17.25\" cy=\"7\" r=\"3\" fill=\"url(#paint3_linear_8150_7022)\"/><path d=\"M9 14C9 12.3431 10.3431 11 12 11H18C19.6569 11 21 12.3431 21 14V18C21 20.2091 19.2091 22 17 22H12C10.3431 22 9 20.6569 9 19V14Z\" fill=\"url(#paint4_linear_8150_7022)\"/><path d=\"M4 12C4 10.3431 5.34315 9 7 9H11.5C13.1569 9 14.5 10.3431 14.5 12V18V18.3333C14.5 19.4152 14.8509 20.4679 15.5 21.3333L16 22H10C6.68629 22 4 19.3137 4 16V12Z\" fill=\"url(#paint5_linear_8150_7022)\"/><path d=\"M4 12C4 10.3431 5.34315 9 7 9H11.5C13.1569 9 14.5 10.3431 14.5 12V18V18.3333C14.5 19.4152 14.8509 20.4679 15.5 21.3333L16 22H10C6.68629 22 4 19.3137 4 16V12Z\" fill=\"url(#paint6_linear_8150_7022)\"/><g filter=\"url(#filter0_d_8150_7022)\"><rect x=\"2\" y=\"11\" width=\"9\" height=\"9\" rx=\"1.75\" fill=\"url(#paint7_linear_8150_7022)\"/></g><path d=\"M5.99356 17.8999V13.7457H4.5V12.8999H8.5V13.7457H7.00987V17.8999H5.99356Z\" fill=\"white\"/><defs><filter id=\"filter0_d_8150_7022\" x=\"1.5\" y=\"10.75\" width=\"10\" height=\"10\" filterUnits=\"userSpaceOnUse\" color-interpolation-filters=\"sRGB\"><feFlood flood-opacity=\"0\" result=\"BackgroundImageFix\"/><feColorMatrix in=\"SourceAlpha\" type=\"matrix\" values=\"0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 127 0\" result=\"hardAlpha\"/><feOffset dy=\"0.25\"/><feGaussianBlur stdDeviation=\"0.25\"/><feComposite in2=\"hardAlpha\" operator=\"out\"/><feColorMatrix type=\"matrix\" values=\"0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0.25 0\"/><feBlend mode=\"normal\" in2=\"BackgroundImageFix\" result=\"effect1_dropShadow_8150_7022\"/><feBlend mode=\"normal\" in=\"SourceGraphic\" in2=\"effect1_dropShadow_8150_7022\" result=\"shape\"/></filter><radialGradient id=\"paint0_radial_8150_7022\" cx=\"0\" cy=\"0\" r=\"1\" gradientUnits=\"userSpaceOnUse\" gradientTransform=\"translate(8 3.5) rotate(48.8141) scale(5.31507)\"><stop stop-color=\"#99AEFF\"/><stop offset=\"1\" stop-color=\"#716DEC\"/></radialGradient><linearGradient id=\"paint1_linear_8150_7022\" x1=\"9\" y1=\"5\" x2=\"9.75\" y2=\"8\" gradientUnits=\"userSpaceOnUse\"><stop stop-color=\"#6763DF\" stop-opacity=\"0\"/><stop offset=\"1\" stop-color=\"#433FC5\"/></linearGradient><radialGradient id=\"paint2_radial_8150_7022\" cx=\"0\" cy=\"0\" r=\"1\" gradientUnits=\"userSpaceOnUse\" gradientTransform=\"translate(15.5 5.5) rotate(48.8141) scale(5.31507)\"><stop stop-color=\"#99AEFF\"/><stop offset=\"1\" stop-color=\"#716DEC\"/></radialGradient><linearGradient id=\"paint3_linear_8150_7022\" x1=\"16.5\" y1=\"7\" x2=\"17.25\" y2=\"10\" gradientUnits=\"userSpaceOnUse\"><stop stop-color=\"#6763DF\" stop-opacity=\"0\"/><stop offset=\"1\" stop-color=\"#433FC5\"/></linearGradient><linearGradient id=\"paint4_linear_8150_7022\" x1=\"21\" y1=\"15.5\" x2=\"13\" y2=\"15.5\" gradientUnits=\"userSpaceOnUse\"><stop stop-color=\"#6562E7\"/><stop offset=\"1\" stop-color=\"#3549BD\"/></linearGradient><linearGradient id=\"paint5_linear_8150_7022\" x1=\"10\" y1=\"9\" x2=\"10\" y2=\"22\" gradientUnits=\"userSpaceOnUse\"><stop stop-color=\"#87B3F9\"/><stop offset=\"0.729604\" stop-color=\"#7291FD\"/><stop offset=\"1\" stop-color=\"#5E64DB\"/></linearGradient><linearGradient id=\"paint6_linear_8150_7022\" x1=\"12\" y1=\"9.5\" x2=\"7.5\" y2=\"16\" gradientUnits=\"userSpaceOnUse\"><stop stop-color=\"#9899E8\"/><stop offset=\"1\" stop-color=\"#9899E8\" stop-opacity=\"0\"/></linearGradient><linearGradient id=\"paint7_linear_8150_7022\" x1=\"6.5\" y1=\"11\" x2=\"6.5\" y2=\"20\" gradientUnits=\"userSpaceOnUse\"><stop stop-color=\"#6363D1\"/><stop offset=\"1\" stop-color=\"#312C9F\"/></linearGradient></defs></svg>\n",
  onedrive: "<svg width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M9.38866 8.82379L9.38887 8.82304L14.0073 11.5894L16.7593 10.4313C17.3185 10.1895 17.9215 10.0656 18.5307 10.0662C18.6322 10.0662 18.7326 10.0708 18.8324 10.0774C18.5015 8.78728 17.803 7.621 16.8218 6.72032C15.8407 5.81965 14.619 5.22335 13.3053 5.00389C11.9916 4.78443 10.6424 4.95126 9.42175 5.48411C8.20108 6.01696 7.16145 6.89288 6.4292 8.00543C6.45273 8.00514 6.47589 8.00366 6.49948 8.00366C7.52017 8.00228 8.52092 8.28635 9.38866 8.82379Z\" fill=\"#0364B8\"/><path d=\"M0.5 13.75C0.5 17.2018 3.29822 20 6.75 20H13V13.75C13 10.2982 10.2018 7.5 6.75 7.5C3.29822 7.5 0.5 10.2982 0.5 13.75Z\" fill=\"url(#paint0_linear_8150_6822)\"/><path d=\"M0.5 13.75C0.5 17.2018 3.29822 20 6.75 20H13V13.75C13 10.2982 10.2018 7.5 6.75 7.5C3.29822 7.5 0.5 10.2982 0.5 13.75Z\" fill=\"url(#paint1_linear_8150_6822)\"/><path d=\"M19 10.5C19 6.91015 16.0899 4 12.5 4C4.5 4 6.31188 15.5 2.5 15.5C1.56829 15.5 0.787655 14.8623 0.56543 14C0.56543 17.3137 3.25172 20 6.56543 20H13C13 15.0635 19 16.3151 19 10.5Z\" fill=\"url(#paint2_linear_8150_6822)\"/><path d=\"M19 10.5C19 6.91015 16.0899 4 12.5 4C4.5 4 6.31188 15.5 2.5 15.5C1.56829 15.5 0.787655 14.8623 0.56543 14C0.56543 17.3137 3.25172 20 6.56543 20H13C13 15.0635 19 16.3151 19 10.5Z\" fill=\"url(#paint3_linear_8150_6822)\" fill-opacity=\"0.2\"/><path d=\"M17.8971 10H18C20.7614 10 23 12.2386 23 15C23 17.7614 20.7614 20 18 20H9C13 18 12 10 17.8971 10Z\" fill=\"url(#paint4_linear_8150_6822)\"/><path d=\"M17.8971 10H18C20.7614 10 23 12.2386 23 15C23 17.7614 20.7614 20 18 20H9C13 18 12 10 17.8971 10Z\" fill=\"url(#paint5_linear_8150_6822)\" fill-opacity=\"0.2\"/><defs><linearGradient id=\"paint0_linear_8150_6822\" x1=\"6.75\" y1=\"7.5\" x2=\"2.5\" y2=\"18\" gradientUnits=\"userSpaceOnUse\"><stop stop-color=\"#226BD0\"/><stop offset=\"1\" stop-color=\"#122A91\"/></linearGradient><linearGradient id=\"paint1_linear_8150_6822\" x1=\"2\" y1=\"10\" x2=\"4\" y2=\"12\" gradientUnits=\"userSpaceOnUse\"><stop stop-color=\"#72BFFF\" stop-opacity=\"0.59\"/><stop offset=\"1\" stop-color=\"#2B7DC1\" stop-opacity=\"0\"/></linearGradient><linearGradient id=\"paint2_linear_8150_6822\" x1=\"9.78271\" y1=\"4\" x2=\"9.78271\" y2=\"20\" gradientUnits=\"userSpaceOnUse\"><stop stop-color=\"#2BB7F3\"/><stop offset=\"0.580805\" stop-color=\"#1580ED\"/><stop offset=\"1\" stop-color=\"#1D5DBC\"/></linearGradient><linearGradient id=\"paint3_linear_8150_6822\" x1=\"6.5\" y1=\"10.5\" x2=\"12\" y2=\"16.5\" gradientUnits=\"userSpaceOnUse\"><stop stop-color=\"#006DC1\" stop-opacity=\"0\"/><stop offset=\"1\" stop-color=\"#033357\"/></linearGradient><linearGradient id=\"paint4_linear_8150_6822\" x1=\"18.5\" y1=\"10.5\" x2=\"16\" y2=\"20\" gradientUnits=\"userSpaceOnUse\"><stop stop-color=\"#3DDBF1\"/><stop offset=\"1\" stop-color=\"#369EE6\"/></linearGradient><linearGradient id=\"paint5_linear_8150_6822\" x1=\"14\" y1=\"12.5\" x2=\"16\" y2=\"15.5\" gradientUnits=\"userSpaceOnUse\"><stop stop-color=\"#62D5FF\"/><stop offset=\"1\" stop-color=\"#62D5FF\" stop-opacity=\"0\"/></linearGradient></defs></svg>\n"
} as const;

const cursorPluginIcons = {
  close: "close", back: "back", edit: "edit", skills: "skills",
  search: "search", refresh: "refresh", settings: "settings", filter: "filter",
  plus: "plus", check: "check",
} as const satisfies Record<string, CursorIconName>;

function CodexPluginIcon({ name }: { name: keyof typeof codexPluginIcons | keyof typeof cursorPluginIcons | "plugin" | "puzzle" }) {
  if (name === "plugin" || name === "puzzle") return <span className="codex-plugin-icon" aria-hidden="true"><CodexIcon name="plugins" /></span>;
  if (name in cursorPluginIcons) {
    return <span className="codex-plugin-icon" aria-hidden="true"><CursorIcon name={cursorPluginIcons[name as keyof typeof cursorPluginIcons]} /></span>;
  }
  return <span className="codex-plugin-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: codexPluginIcons[name as keyof typeof codexPluginIcons] }} />;
}

const normalizePluginLogoName = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
const pluginLogoAliases: Readonly<Record<string, string>> = {
  googleworkspace: "workspace", gsuite: "workspace", microsoft365: "microsoft-365", office365: "microsoft-365",
  googlemail: "gmail", microsoftoutlook: "outlook", microsoftonedrive: "onedrive", teams: "microsoftteams",
  gdrive: "googledrive", gcalendar: "googlecalendar", atlassianjira: "jira", mondaycom: "monday",
  quickbooksonline: "quickbooks", intuitquickbooks: "quickbooks", oraclenetsuite: "netsuite",
};
const pluginLogoNames = new Map([...Object.keys(TOOL_ASSET_URLS), ...Object.keys(codexPluginIcons)].map((name) => [normalizePluginLogoName(name), name]));

function pluginLogoName(item: PluginBrowserItem): string | undefined {
  // Match complete names and identifier segments: substring matching confuses
  // Box with Dropbox, Zoom with ZoomInfo, and arbitrary user-named plugins.
  for (const candidate of [item.logoName, item.displayName, ...item.id.split(/[:/@]/)]) {
    if (!candidate) continue;
    const name = normalizePluginLogoName(candidate.replace(/\s*\([^)]*\)\s*$/, "").replace(/(?:[\s_-]+(?:mcp|connector|plugin|server))+$/i, ""));
    const known = pluginLogoAliases[name] ?? pluginLogoNames.get(name);
    if (known != null) return known;
  }
  return undefined;
}

function pluginLogoUrl(value: string | undefined): string | undefined {
  if (!value?.trim()) return undefined;
  const url = value.trim();
  if (/^data:image\/(?:png|jpeg|gif|webp|avif|svg\+xml)(?:;|,)/i.test(url)) return url;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password ? parsed.href : undefined;
  } catch { return undefined; }
}

function CodexPluginLogo({ item }: { item: PluginBrowserItem }) {
  const [failedSources, setFailedSources] = useState<readonly string[]>([]);
  const known = item.kind === "workflow" ? undefined : pluginLogoName(item);
  const bundled = known == null ? undefined : TOOL_ASSET_URLS[known];
  const inline = known != null && known in codexPluginIcons
    ? `data:image/svg+xml,${encodeURIComponent(codexPluginIcons[known as keyof typeof codexPluginIcons])}`
    : undefined;
  const source = [pluginLogoUrl(item.iconUrl), bundled, inline].find((candidate) => candidate != null && !failedSources.includes(candidate));
  return <span aria-hidden="true" className="codex-plugin-logo" data-has-logo={source != null || undefined}>
    {source == null ? <CodexPluginIcon name={item.kind === "workflow" ? "skills" : "puzzle"} /> : <img alt="" className="codex-plugin-logo-image" decoding="async" draggable={false} onError={() => setFailedSources((failed) => failed.includes(source) ? failed : [...failed, source])} referrerPolicy="no-referrer" src={source} />}
  </span>;
}
