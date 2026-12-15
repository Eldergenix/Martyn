import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { DesktopBridge } from "../../../contracts/desktop-bridge";
import type { PluginBrowserItem } from "./browser";
import type { PluginGitHubAuthBannerProps } from "./github-auth-banner";
import { pluginAuthenticationNotice, pluginPrivateSkillsFromCoordinator, pluginSkillPublishTargetsFromCoordinator, type PluginPrivateSkill, type PluginSkillPublishTargets } from "./model";
import {
  authenticatePluginBrowserServer,
  createPluginPrivateSkillEnableController,
  pluginAccountRemovalNotice,
  pluginAccountRenameNotice,
  deletePrivatePluginSkill,
  pluginPrivateSkillDeletionNotice,
  loadPrivateSkillPublishTargets,
  installMarketplacePlugin,
  listPluginServerTools,
  createPluginsDesktopController,
  removePluginBrowserItem,
  publishPrivatePluginSkill,
  pluginBrowserRemovalNotice,
  togglePluginServerTool,
  resyncPublishedPluginSkill,
  unpublishPublishedPluginSkill,
  updatePrivatePluginSkill,
  updateMarketplacePluginSetup,
  createPluginPrivateSkillSyncController,
  type PluginPrivateSkillEnableSource,
  type PluginPrivateSkillSyncController,
  type PluginPrivateSkillSyncSource
} from "./desktop";
import { PluginsDialogShell } from "./view";
import { PageInsights } from "../../../../production/codex-workspace/PageInsights";
import { publishSurfaceNotice, type PluginsNoticeEvent } from "../../../contracts/surface-notice";
import type { PluginsInitialReference } from "./reference";
export type { PluginsInitialReference } from "./reference";

export interface PluginsDesktopSurfaceProps {
  bridge: DesktopBridge;
  presentation?: "dialog" | "page";
  githubAuth?: PluginGitHubAuthBannerProps;
  activeAgentId?: string | null;
  privateSkillSource?: { getAgentWorkflows(agentId: string): Promise<unknown>; deleteAgentWorkflow(agentId: string, workflowId: string): Promise<unknown>; updateAgentWorkflow(agentId: string, workflowId: string, spec: Parameters<typeof updatePrivatePluginSkill>[3]): Promise<unknown>; getSkillPublishTargets(): Promise<unknown>; publishSkill(workflowId: string, teamId: string): Promise<unknown>; resyncPublishedSkill(workflowId: string): Promise<unknown>; unpublishSkill(workflowId: string): Promise<unknown> };
  /** Optional coordinator sync handoff; absent keeps plugin-skill sync fail-closed. */
  privateSkillSyncSource?: PluginPrivateSkillSyncSource;
  privateSkillEnableSource?: PluginPrivateSkillEnableSource;
  initialQuery?: string;
  initialReference?: PluginsInitialReference;
  isOpen: boolean;
  onClose(): void;
  onNotice?(event: PluginsNoticeEvent): void;
  onStatus?(status: string): void;
}

const EMPTY_PRIVATE_SKILL_ENABLE_SNAPSHOT = { status: "idle", skills: [], pendingWorkflowId: null, error: null } as const;
const EMPTY_PRIVATE_SKILL_ENABLE_SUBSCRIBE = () => () => {};
const readEmptyPrivateSkillEnableSnapshot = () => EMPTY_PRIVATE_SKILL_ENABLE_SNAPSHOT;
const EMPTY_PRIVATE_SKILL_SYNC_SNAPSHOT = { status: "idle", skills: [], pendingPluginId: null, added: null, error: null } as const;
const EMPTY_PRIVATE_SKILL_SYNC_SUBSCRIBE = () => () => {};
const readEmptyPrivateSkillSyncSnapshot = () => EMPTY_PRIVATE_SKILL_SYNC_SNAPSHOT;
const EMPTY_PRIVATE_SKILLS: PluginPrivateSkill[] = [];

export function PluginsDesktopSurface({ presentation = "dialog", bridge, githubAuth, activeAgentId: currentAgentId = null, privateSkillSource, privateSkillSyncSource, privateSkillEnableSource, initialQuery, initialReference, isOpen, onClose, onNotice, onStatus }: PluginsDesktopSurfaceProps) {
  const activeAgentId = initialReference?.kind === "skill" ? initialReference.agentId : currentAgentId;
  const privateSkillScope = useMemo(() => ({ activeAgentId, privateSkillSource, privateSkillSyncSource, privateSkillEnableSource, bridge }), [activeAgentId, bridge, privateSkillEnableSource, privateSkillSource, privateSkillSyncSource]);
  const privateSkillScopeRef = useRef(privateSkillScope);
  privateSkillScopeRef.current = privateSkillScope;
  const [controllerSkillsScope, setControllerSkillsScope] = useState<typeof privateSkillScope | null>(null);
  const [loadedSkillsScope, setLoadedSkillsScope] = useState<typeof privateSkillScope | null>(null);
  const controller = useMemo(() => createPluginsDesktopController(bridge), [bridge]);
  const controllerSnapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const snapshot = controllerSnapshot.data;
  const error = controllerSnapshot.failure == null ? null : controllerSnapshot.failure instanceof Error ? controllerSnapshot.failure.message : String(controllerSnapshot.failure);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const controllerBusyKey = controllerSnapshot.pendingKeys.at(-1) ?? null;
  const [storedPrivateSkills, setStoredPrivateSkills] = useState<PluginPrivateSkill[]>([]);
  const privateSkills = loadedSkillsScope === privateSkillScope ? storedPrivateSkills : EMPTY_PRIVATE_SKILLS;
  const [privateSkillsLoading, setPrivateSkillsLoading] = useState(false);
  const [privateSkillsError, setPrivateSkillsError] = useState<string | null>(null);
  const mountedRef = useRef(false);
  const privateSkillLoadRequest = useRef(0);
  const setPrivateSkills = useCallback((skills: PluginPrivateSkill[]) => {
    if (privateSkillScopeRef.current !== privateSkillScope) return;
    setStoredPrivateSkills(skills);
    setLoadedSkillsScope(privateSkillScope);
  }, [privateSkillScope]);
  const requirePrivateSkillScope = useCallback(() => {
    if (activeAgentId == null || privateSkillSource == null) throw new Error("No source chat is available for this skill");
    if (!mountedRef.current || privateSkillScopeRef.current !== privateSkillScope) throw new Error("This skill’s chat context has changed. Open the reference again.");
  }, [activeAgentId, privateSkillScope, privateSkillSource]);
  const privateSkillEnableController = useMemo(
    () => privateSkillEnableSource == null ? null : createPluginPrivateSkillEnableController(privateSkillEnableSource),
    [privateSkillEnableSource]
  );
  const privateSkillEnableSnapshot = useSyncExternalStore(
    privateSkillEnableController?.subscribe ?? EMPTY_PRIVATE_SKILL_ENABLE_SUBSCRIBE,
    privateSkillEnableController?.getSnapshot ?? readEmptyPrivateSkillEnableSnapshot,
    privateSkillEnableController?.getSnapshot ?? readEmptyPrivateSkillEnableSnapshot
  );
  const privateSkillSyncController = useMemo<PluginPrivateSkillSyncController | null>(
    () => privateSkillSyncSource == null ? null : createPluginPrivateSkillSyncController(privateSkillSyncSource),
    [privateSkillSyncSource]
  );
  const privateSkillSyncSnapshot = useSyncExternalStore(
    privateSkillSyncController?.subscribe ?? EMPTY_PRIVATE_SKILL_SYNC_SUBSCRIBE,
    privateSkillSyncController?.getSnapshot ?? readEmptyPrivateSkillSyncSnapshot,
    privateSkillSyncController?.getSnapshot ?? readEmptyPrivateSkillSyncSnapshot
  );

  const refresh = useCallback(async () => {
    return await controller.retry();
  }, [controller]);

  const load = useCallback(async () => {
    try {
      await refresh();
    } catch (reason) {
      if (!mountedRef.current) return;
      const message = reason instanceof Error ? reason.message : String(reason);
      publishSurfaceNotice({ kind: "error", operation: "plugins-load", message }, onNotice, onStatus);
    }
  }, [onNotice, onStatus, refresh]);

  useEffect(() => {
    mountedRef.current = isOpen;
    if (isOpen) controller.open();
    else controller.close();
    return () => {
      mountedRef.current = false;
      controller.close();
    };
  }, [controller, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const unsubscribeAuth = bridge.mcp.onAuthCompleted(() => { void controller.retry().catch(() => {}); });
    return unsubscribeAuth;
  }, [bridge, controller, isOpen]);

  useEffect(() => () => controller.dispose(), [controller]);

  const refreshPrivateSkills = useCallback(async () => {
    const request = ++privateSkillLoadRequest.current;
    if (!isOpen || privateSkillSource == null || activeAgentId == null) {
      setPrivateSkills([]);
      setPrivateSkillsLoading(false);
      setPrivateSkillsError(null);
      return;
    }
    const isCurrent = () => mountedRef.current && privateSkillScopeRef.current === privateSkillScope && request === privateSkillLoadRequest.current;
    setPrivateSkills([]);
    setPrivateSkillsLoading(true);
    setPrivateSkillsError(null);
    try {
      const value = await privateSkillSource.getAgentWorkflows(activeAgentId);
      if (!isCurrent()) return;
      setPrivateSkills(pluginPrivateSkillsFromCoordinator(value));
      setPrivateSkillsLoading(false);
    } catch (reason) {
      if (!isCurrent()) return;
      const message = reason instanceof Error ? reason.message : String(reason);
      setPrivateSkills([]);
      setPrivateSkillsLoading(false);
      setPrivateSkillsError(message);
      publishSurfaceNotice({ kind: "error", operation: "plugins-private-skills-load", message }, onNotice, onStatus);
      throw reason;
    }
  }, [activeAgentId, isOpen, onNotice, onStatus, privateSkillScope, privateSkillSource, setPrivateSkills]);

  useEffect(() => {
    void refreshPrivateSkills().catch(() => {});
    return () => { privateSkillLoadRequest.current += 1; };
  }, [refreshPrivateSkills]);

  useEffect(() => {
    if (!isOpen || activeAgentId == null || loadedSkillsScope !== privateSkillScope) {
      privateSkillSyncController?.reset();
      privateSkillEnableController?.reset();
      setControllerSkillsScope(null);
      return;
    }
    privateSkillSyncController?.setScope(activeAgentId, privateSkills);
    privateSkillEnableController?.setScope(activeAgentId, privateSkills);
    setControllerSkillsScope(privateSkillScope);
  }, [activeAgentId, isOpen, loadedSkillsScope, privateSkillEnableController, privateSkillScope, privateSkillSyncController, privateSkills]);

  useEffect(() => () => privateSkillSyncController?.dispose(), [privateSkillSyncController]);

  useEffect(() => () => privateSkillEnableController?.dispose(), [privateSkillEnableController]);

  const deletePrivateSkill = useCallback(async (workflowId: string) => {
    if (activeAgentId == null || privateSkillSource == null) throw new Error("No active agent is available");
    requirePrivateSkillScope();
    const skillName = privateSkills.find((skill) => skill.id === workflowId)?.name ?? "skill";
    const nextSkills = await deletePrivatePluginSkill(privateSkillSource, activeAgentId, workflowId);
    requirePrivateSkillScope();
    if (mountedRef.current) {
      setPrivateSkills(nextSkills);
      publishSurfaceNotice({ kind: "success", operation: "plugins-private-skill-delete", message: pluginPrivateSkillDeletionNotice(skillName) }, onNotice, onStatus);
    }
  }, [activeAgentId, onNotice, onStatus, privateSkillSource, privateSkills, requirePrivateSkillScope, setPrivateSkills]);

  const updatePrivateSkill = useCallback(async (workflowId: string, spec: Parameters<typeof updatePrivatePluginSkill>[3]) => {
    if (activeAgentId == null || privateSkillSource == null) throw new Error("No active agent is available");
    requirePrivateSkillScope();
    const nextSkills = await updatePrivatePluginSkill(privateSkillSource, activeAgentId, workflowId, spec);
    requirePrivateSkillScope();
    if (mountedRef.current) {
      setPrivateSkills(nextSkills);
      publishSurfaceNotice({ kind: "success", operation: "plugins-private-skill-update", message: `Saved ${spec.name}` }, onNotice, onStatus);
    }
  }, [activeAgentId, onNotice, onStatus, privateSkillSource, requirePrivateSkillScope, setPrivateSkills]);

  const loadPrivatePublishTargets = useCallback(async (): Promise<PluginSkillPublishTargets> => {
    if (privateSkillSource == null) return { kind: "unavailable", reason: "No team is available to publish to." };
    requirePrivateSkillScope();
    const targets = await loadPrivateSkillPublishTargets(privateSkillSource);
    requirePrivateSkillScope();
    return pluginSkillPublishTargetsFromCoordinator(targets);
  }, [privateSkillSource, requirePrivateSkillScope]);

  const publishPrivateSkill = useCallback(async (workflowId: string, teamId: string) => {
    if (activeAgentId == null || privateSkillSource == null) throw new Error("No active agent is available");
    requirePrivateSkillScope();
    const skillName = privateSkills.find((skill) => skill.id === workflowId)?.name ?? "skill";
    const result = await publishPrivatePluginSkill(privateSkillSource, workflowId, teamId);
    requirePrivateSkillScope();
    if (typeof result !== "object" || result == null || typeof (result as Record<string, unknown>).promotedWorkflowId !== "string") {
      throw new Error(`Published ${skillName}, but kept your private copy because the shared one has not arrived here yet. Edit the private copy until it does.`);
    }
    const nextSkills = await privateSkillSource.getAgentWorkflows(activeAgentId);
    requirePrivateSkillScope();
    if (mountedRef.current) setPrivateSkills(pluginPrivateSkillsFromCoordinator(nextSkills));
  }, [activeAgentId, privateSkillSource, privateSkills, requirePrivateSkillScope, setPrivateSkills]);

  const resyncPrivateSkill = useCallback(async (workflowId: string) => {
    if (activeAgentId == null || privateSkillSource == null) throw new Error("No active agent is available");
    requirePrivateSkillScope();
    await resyncPublishedPluginSkill(privateSkillSource, workflowId);
    requirePrivateSkillScope();
    const nextSkills = await privateSkillSource.getAgentWorkflows(activeAgentId);
    requirePrivateSkillScope();
    if (mountedRef.current) setPrivateSkills(pluginPrivateSkillsFromCoordinator(nextSkills));
  }, [activeAgentId, privateSkillSource, requirePrivateSkillScope, setPrivateSkills]);

  const unpublishPrivateSkill = useCallback(async (workflowId: string): Promise<string | null> => {
    if (activeAgentId == null || privateSkillSource == null) throw new Error("No active agent is available");
    requirePrivateSkillScope();
    const result = await unpublishPublishedPluginSkill(privateSkillSource, workflowId);
    requirePrivateSkillScope();
    const restoredWorkflowId = typeof result === "object" && result != null && typeof (result as Record<string, unknown>).restoredWorkflowId === "string"
      ? (result as Record<string, unknown>).restoredWorkflowId as string
      : null;
    const nextSkills = await privateSkillSource.getAgentWorkflows(activeAgentId);
    requirePrivateSkillScope();
    if (mountedRef.current) setPrivateSkills(pluginPrivateSkillsFromCoordinator(nextSkills));
    return restoredWorkflowId;
  }, [activeAgentId, privateSkillSource, requirePrivateSkillScope, setPrivateSkills]);

  const togglePrivateSkill = useCallback(async (workflowId: string, isEnabled: boolean): Promise<void> => {
    if (privateSkillEnableController == null) return;
    requirePrivateSkillScope();
    const changed = await privateSkillEnableController.setEnabled(workflowId, isEnabled);
    requirePrivateSkillScope();
    if (!changed) {
      const current = privateSkillEnableController.getSnapshot();
      if (current.status === "failed") {
        const message = current.error instanceof Error ? current.error.message : String(current.error);
        publishSurfaceNotice({ kind: "error", operation: "plugins-private-skill-toggle", message }, onNotice, onStatus);
      }
    }
  }, [onNotice, onStatus, privateSkillEnableController, requirePrivateSkillScope]);

  const syncPrivateSkillsForPlugin = useCallback(async (pluginId: string, sourceRefs: readonly string[], reportFailure: boolean, displayName?: string): Promise<void> => {
    if (privateSkillSyncController == null || activeAgentId == null) return;
    if (!mountedRef.current || privateSkillScopeRef.current !== privateSkillScope) return;
    const synced = await privateSkillSyncController.sync(pluginId, sourceRefs);
    if (!mountedRef.current || privateSkillScopeRef.current !== privateSkillScope) return;
    const current = privateSkillSyncController.getSnapshot();
    if (!synced && current.status === "failed" && reportFailure) {
      const message = current.error instanceof Error ? current.error.message : String(current.error);
      publishSurfaceNotice({ kind: "error", operation: "plugins-private-skill-sync", message: displayName == null ? message : `Added ${displayName}, but its skills didn't sync: ${message}` }, onNotice, onStatus);
    }
    if (synced && mountedRef.current) setPrivateSkills([...current.skills]);
  }, [activeAgentId, onNotice, onStatus, privateSkillScope, privateSkillSyncController, setPrivateSkills]);

  const run = async (key: string, operation: PluginsNoticeEvent["operation"], action: () => Promise<unknown>, rethrow = false) => {
    setBusyKey(key);
    try {
      await controller.execute(key, action);
    } catch (reason) {
      if (!mountedRef.current) return;
      const message = reason instanceof Error ? reason.message : String(reason);
      publishSurfaceNotice({ kind: "error", operation, message }, onNotice, onStatus);
      if (rethrow) throw reason;
    } finally {
      if (mountedRef.current) setBusyKey(null);
    }
  };

  const authenticate = async (serverId: string, accountKey?: string) => {
    const result = await authenticatePluginBrowserServer(bridge, serverId, accountKey);
    const notice = pluginAuthenticationNotice(result);
    publishSurfaceNotice({ kind: notice.kind, operation: "plugins-authenticate", message: notice.text }, onNotice, onStatus);
    if (notice.kind === "error") throw new Error(notice.text);
    return result;
  };

  const removeBrowserItem = async (item: PluginBrowserItem) => {
    const result = await removePluginBrowserItem(bridge, item);
    if (item.kind === "plugin" && result.removed) {
      const refs = snapshot?.catalog.find((entry) => entry.id === item.id)?.skills.flatMap((skill) => skill.sourceUrl == null ? [] : [skill.sourceUrl]) ?? [];
      await syncPrivateSkillsForPlugin(item.id, refs, false).catch((reason) => {
        if (mountedRef.current) {
          const message = reason instanceof Error ? reason.message : String(reason);
          publishSurfaceNotice({ kind: "error", operation: "plugins-private-skill-sync", message }, onNotice, onStatus);
        }
      });
    }
    const notice = pluginBrowserRemovalNotice(item.displayName, result);
    publishSurfaceNotice({ kind: notice.kind, operation: "plugins-browser-remove", message: notice.text }, onNotice, onStatus);
  };

  if (!isOpen) return null;

  if (snapshot == null && initialReference == null) {
    return (
      <div aria-label="Plugins" aria-modal={presentation === "dialog" ? true : undefined} className={presentation === "page" ? "cw-page cw-plugins-page" : "sand-plugins-dialog"} role={presentation === "page" ? "main" : "dialog"}>
        {presentation === "page" ? <PageInsights pageId="plugins" title="Plugins" status={error == null ? "loading" : "error"} error={error}><p className="cw-page-insights__empty">{error == null ? "Your plugin directory and tool connections will appear here when loading finishes." : "The plugin directory is unavailable. Retry to load the current account’s connections."}</p>{error != null ? <div className="cw-page-insights__actions"><button type="button" onClick={() => void load()}>Retry</button></div> : null}</PageInsights> : null}
        {presentation === "page" ? <header className="codex-plugins-header"><div className="codex-plugins-heading-row"><h1>Plugins</h1></div></header> : <button aria-label="Close" className="sand-plugins-dialog__close" onClick={onClose} type="button">×</button>}
        <div className={presentation === "page" ? "codex-plugins-content" : undefined} aria-live="polite" role={error == null ? "status" : "alert"}>
          {error == null ? "Loading plugins…" : presentation === "page" ? "Couldn’t load plugins. Check your connection and try again." : error}
          {error == null ? null : <button onClick={() => void load()} type="button">Retry</button>}
        </div>
      </div>
    );
  }

  const pendingKey = busyKey ?? controllerBusyKey;
  const items = (snapshot?.items ?? []).map((item) => ({ ...item, busy: pendingKey === `${item.kind}:${item.id}`
    || item.kind === "server" && (item.accountSlots ?? [{ id: item.id }]).some((account) => pendingKey?.startsWith(`server:${account.id}:`)) }));
  const controllersInScope = controllerSkillsScope === privateSkillScope;
  const synchronizedPrivateSkills = controllersInScope && privateSkillSyncSnapshot.status === "ready" ? [...privateSkillSyncSnapshot.skills] : privateSkills;
  const privateSkillsForView = !controllersInScope || privateSkillEnableController == null || privateSkillEnableSnapshot.status === "idle"
    ? synchronizedPrivateSkills
    : [...privateSkillEnableSnapshot.skills];
  return (
    <PluginsDialogShell
      presentation={presentation}
      onRefresh={async () => { await refresh(); }}
      catalog={snapshot?.catalog ?? []}
      catalogLoading={controllerSnapshot.status === "loading" || snapshot == null && error == null}
      catalogError={error}
      servers={snapshot?.serverState.servers ?? []}
      githubAuth={githubAuth}
      initialQuery={initialQuery}
      initialReference={initialReference}
      isOpen={isOpen}
      items={items}
      privateSkills={privateSkillsForView}
      privateSkillsAgentId={privateSkillSource == null ? null : activeAgentId}
      privateSkillsError={loadedSkillsScope === privateSkillScope ? privateSkillsError : null}
      privateSkillsLoading={privateSkillSource != null && activeAgentId != null && (loadedSkillsScope !== privateSkillScope || privateSkillsLoading)}
      onRefreshPrivateSkills={privateSkillSource == null || activeAgentId == null ? undefined : refreshPrivateSkills}
      onDeletePrivateSkill={deletePrivateSkill}
      onUpdatePrivateSkill={updatePrivateSkill}
      onLoadPublishTargets={loadPrivatePublishTargets}
      onPublishPrivateSkill={publishPrivateSkill}
      onResyncPrivateSkill={resyncPrivateSkill}
      onUnpublishPrivateSkill={unpublishPrivateSkill}
      onTogglePrivateSkill={privateSkillEnableController == null ? undefined : togglePrivateSkill}
      privateSkillsTogglePendingId={controllersInScope && privateSkillEnableSnapshot.status === "pending" ? privateSkillEnableSnapshot.pendingWorkflowId : null}
      onAuthenticate={(serverId, accountKey) => void run(`server:${serverId}:${accountKey ?? "default"}`, "plugins-authenticate", () => authenticate(serverId, accountKey))}
      onAddAccount={(serverId, label) => void run(`server:${serverId}:${label}`, "plugins-authenticate", () => authenticate(serverId, label))}
      onRenameAccount={(args) => void run(`server:${args.serverId}:${args.accountKey}`, "plugins-account-rename", async () => { await bridge.mcp.renameAccount(args); publishSurfaceNotice({ kind: "success", operation: "plugins-account-rename", message: pluginAccountRenameNotice(args.newAccountKey) }, onNotice, onStatus); })}
      onRemoveAccount={(args) => void run(`server:${args.serverId}:${args.accountKey}`, "plugins-account-remove", async () => { await bridge.mcp.removeAccount(args); publishSurfaceNotice({ kind: "success", operation: "plugins-account-remove", message: pluginAccountRemovalNotice(args.accountKey) }, onNotice, onStatus); })}
      onClose={onClose}
      onInstall={(pluginId, values, hasTeamConfiguredVariables) => run(`plugin:${pluginId}`, "plugins-install", async () => {
        await installMarketplacePlugin(bridge, pluginId, values, hasTeamConfiguredVariables);
        const refs = snapshot?.catalog.find((entry) => entry.id === pluginId)?.skills.flatMap((skill) => skill.sourceUrl == null ? [] : [skill.sourceUrl]) ?? [];
        await syncPrivateSkillsForPlugin(pluginId, refs, true, snapshot?.catalog.find((entry) => entry.id === pluginId)?.displayName);
      }, true)}
      onEditSetup={(pluginId, values) => run(`plugin:${pluginId}`, "plugins-edit-setup", () => updateMarketplacePluginSetup(bridge, pluginId, values), true)}
      onRemove={(item: PluginBrowserItem) => void run(`${item.kind}:${item.id}`, "plugins-remove", () => removeBrowserItem(item))}
      onLoadServerTools={(serverId) => listPluginServerTools(bridge, serverId)}
      onToggleServerTool={(serverId, toolName) => togglePluginServerTool(bridge, serverId, toolName)}
    />
  );
}
