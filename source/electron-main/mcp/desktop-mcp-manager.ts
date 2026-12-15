import { routedMcpResult } from "../../shared/node/mcp/mcp-routed-metadata.js";
import { DashboardService } from "../../packages/proto/generated/aiserver/v1/dashboard_connect.js";
import { McpError, McpResult } from "../../packages/proto/generated/agent/v1/mcp_exec_pb.js";
import { reportDesktopEdgeFailure } from "../desktop-edge-failures.js";
import { createSandCursorBackendClient, getSandInferenceBackendUrl } from "../../shared/node/cursor-backend/cursor-inference.js";
import {
  createAccountMcpWriter,
  backfillUserPluginInstalls,
  fetchAccountMcpServers,
  fetchEffectiveUserPlugins,
  type AccountMcpClient,
  type AccountMcpDependencies,
} from "../../shared/node/cursor-backend/account-mcp.js";
import {
  createDashboardSandBackendMcpExec,
  type DashboardMcpExecClient,
} from "../../shared/node/cursor-backend/backend-mcp-exec.js";
import { pinMcpDiagnosticsReporter } from "../../shared/node/mcp/mcp-diagnostics.js";
import { SandMcpManager } from "../../shared/node/mcp/mcp-manager.js";
import { createMcpToolsDiscovery } from "../../shared/node/mcp/tools-discovery.js";
import { readPraxaEnvironment } from "../../shared/node/praxa-environment.js";
import { PraxaConnectorAdapter, type PraxaConnectorSettings, type PraxaConnectorAccountInventory } from "../../shared/node/praxa-connectors.js";
import { startPraxaConnectorCallback, confirmPraxaConnectorAction } from "./praxa-connector-interaction.js";
import { dirname, join } from "node:path";
import { CustomMcpManager, isCustomMcpServerIdentifier } from "./custom-mcp-manager.js";

export interface DesktopMcpManagerFacade {
  addServer?(request: { name: string; configJson: string }): Promise<unknown>;
  getServerConfig?(serverId: string): Promise<unknown>;
  updateServer?(request: { serverId: string; name: string; configJson: string }): Promise<unknown>;
  restartServer?(serverId: string): Promise<unknown>;
  setServerEnabled?(request: { serverId: string; enabled: boolean }): Promise<unknown>;
  getAccountInventory?(): Promise<PraxaConnectorAccountInventory>;
  listServers(): Promise<unknown>;
  listEffectivePlugins(): Promise<unknown>;
  getCatalog(getAccessToken: unknown): Promise<unknown>;
  resolvePluginLogo(url: string): Promise<unknown>;
  installEntry(request: unknown, getAccessToken: unknown): Promise<unknown>;
  updatePluginInstall(request: unknown, getAccessToken: unknown): Promise<unknown>;
  removeServer(serverId: string): Promise<unknown>;
  uninstallPlugin(pluginId: string): Promise<unknown>;
  authenticateServer(serverId: string, accountKey: string, trigger?: string): Promise<unknown>;
  renameAccount(args: { serverId: string; accountKey: string; newAccountKey: string }): Promise<unknown>;
  removeAccount(args: { serverId: string; accountKey: string }): Promise<unknown>;
  setServerCustomInstructions(request: unknown): Promise<unknown>;
  listServerTools(serverId: string): Promise<unknown>;
  listRoutedTools(): Promise<unknown>;
  executeRoutedTool(request: {
    readonly providerIdentifier: string;
    readonly name: string;
    readonly toolName: string;
    readonly args: unknown;
    readonly toolCallId: string;
    readonly agentId?: string;
  }): Promise<unknown>;
  toggleMcpToolDisabled(request: unknown): Promise<unknown>;
  setAuthCompletionObserver(observer: (completion: unknown) => void): void;
  dispose(): Promise<void> | void;
}

export interface DesktopMcpManagerOptions {
  readonly settingsStore: unknown;
  readonly onAccountScopeApplied: () => void;
  readonly getAccessToken: (args: { backendUrl: string }) => Promise<string>;
  readonly getMachineId: () => string | Promise<string>;
  readonly listBoxMcpServers: (serverIdentifiers: unknown) => Promise<readonly Record<string, unknown>[]>;
  readonly onConnectorAuth: (report: unknown) => void;
  readonly onMcpDiagnostic?: (failure: { readonly leg: string; readonly errorClass: string }) => void;
}

function generatedAccountClient(credentials: Pick<AccountMcpDependencies, "getAccessToken" | "getMachineId">): AccountMcpClient {
  return createSandCursorBackendClient(DashboardService, {
    getAccessToken: async (options) => await credentials.getAccessToken({ backendUrl: options?.backendUrl }),
    getMachineId: credentials.getMachineId,
  }) as unknown as AccountMcpClient;
}

function generatedBackendClient(credentials: Pick<AccountMcpDependencies, "getAccessToken" | "getMachineId">): DashboardMcpExecClient {
  return createSandCursorBackendClient(DashboardService, {
    getAccessToken: async (options) => await credentials.getAccessToken({ backendUrl: options?.backendUrl }),
    getMachineId: credentials.getMachineId,
  }) as unknown as DashboardMcpExecClient;
}

/** Artifact anchor: electron-main/main.cjs:497780, `async function createSandDesktopMcpManager(options)`. */
export async function createSandDesktopMcpManager(options: DesktopMcpManagerOptions): Promise<DesktopMcpManagerFacade> {
  pinMcpDiagnosticsReporter(options.onMcpDiagnostic ?? null);
  const env = readPraxaEnvironment();
  if (env.PRAXA_ENV_FILE || env.EXPO_PUBLIC_SUPABASE_URL || env.SUPABASE_URL || env.PRAXA_API_ORIGIN) {
    return withCustomMcpServers(new PraxaConnectorAdapter({
      ...(env.PRAXA_API_ORIGIN == null ? {} : { apiOrigin: env.PRAXA_API_ORIGIN }),
      getAccessToken: options.getAccessToken,
      settingsStore: options.settingsStore as PraxaConnectorSettings,
      startAuthCallback: startPraxaConnectorCallback,
      confirmAction: async (action) => {
        const { dialog } = require("electron") as { dialog: Parameters<typeof confirmPraxaConnectorAction>[1] };
        return confirmPraxaConnectorAction(action, dialog);
      },
      onConnectorAuth: options.onConnectorAuth,
    }), options);
  }
  const accountMcpDeps: AccountMcpDependencies = {
    getAccessToken: async (request) => await options.getAccessToken({ backendUrl: request?.backendUrl ?? getSandInferenceBackendUrl() }),
    getMachineId: async () => await options.getMachineId(),
    getBackendUrl: getSandInferenceBackendUrl,
    createClient: generatedAccountClient,
  };
  const backendMcpExec = createDashboardSandBackendMcpExec({
    getAccessToken: accountMcpDeps.getAccessToken,
    getMachineId: accountMcpDeps.getMachineId,
    createClient: generatedBackendClient,
  });
  const manager = new SandMcpManager({
    settingsStore: options.settingsStore,
    onAccountScopeApplied: options.onAccountScopeApplied,
    accountServersProvider: () => fetchAccountMcpServers(accountMcpDeps),
    accountMcpWriter: createAccountMcpWriter(accountMcpDeps),
    effectivePluginsProvider: () => fetchEffectiveUserPlugins(accountMcpDeps),
    getMachineId: accountMcpDeps.getMachineId,
    backendMcpExec,
    onConnectorAuth: options.onConnectorAuth,
  });
  const discovery = createMcpToolsDiscovery({
    definitionSource: manager.definitionSourceView(),
    lastAccountDisplayConfig: () => manager.lastAccountDisplayConfigView(),
    settingsStore: () => manager.settingsStoreView(),
    backendMcpExec,
  }, {
    boxMcpExec: {
      loadServers: async () => {},
      listTools: async (serverIdentifiers: unknown) => (await options.listBoxMcpServers(serverIdentifiers)).map((server) => ({ ...server, tools: [] })),
      executeTool: async (args: { readonly name: string }) => new McpResult({
        result: {
          case: "error",
          value: new McpError({ error: `MCP tools run on Praxa's computer, not the desktop app (tool "${args.name}").` }),
        },
      }),
    },
  });
  manager.setBoxRuntime(discovery);
  // The discovery cache owns account/config invalidation. A second permanent
  // snapshot here would keep removed tools or an old account's catalog alive.
  void discovery.getTools().catch((error: unknown) => reportDesktopEdgeFailure("mcp-manager", "routed-tools-warm", error));
  let hasKickedInstallBackfill = false;
  const kickInstallBackfillOnce = (): void => {
    if (hasKickedInstallBackfill) return;
    hasKickedInstallBackfill = true;
    void backfillUserPluginInstalls(accountMcpDeps).catch((error: unknown) => reportDesktopEdgeFailure("mcp-manager", "install-backfill", error));
  };
  return withCustomMcpServers({
    listServers: () => {
      kickInstallBackfillOnce();
      return manager.listServers();
    },
    listEffectivePlugins: () => manager.listEffectivePlugins(),
    getCatalog: (getAccessToken) => manager.getCatalog(getAccessToken),
    resolvePluginLogo: (url) => manager.resolvePluginLogo(url),
    installEntry: (request, getAccessToken) => manager.installEntry(request, getAccessToken),
    updatePluginInstall: (request, getAccessToken) => manager.updatePluginInstall(request, getAccessToken),
    removeServer: (serverId) => manager.removeServer(serverId),
    uninstallPlugin: (pluginId) => manager.uninstallPlugin(pluginId),
    authenticateServer: (serverId, accountKey, trigger) => manager.authenticateServer(serverId, accountKey, null, false, trigger ?? null),
    renameAccount: (args) => manager.renameAccount(args.serverId, args.accountKey, args.newAccountKey),
    removeAccount: (args) => manager.removeAccount(args.serverId, args.accountKey),
    setServerCustomInstructions: (request) => manager.setServerCustomInstructions(request),
    listServerTools: (serverId) => manager.listServerTools(serverId),
    listRoutedTools: () => discovery.getTools(),
    executeRoutedTool: async (request) => {
      const result = await discovery.executeTool(
      undefined,
      {
        providerIdentifier: request.providerIdentifier,
        name: request.name,
        toolName: request.toolName,
        args: request.args,
        toolCallId: request.toolCallId,
      },
      request.agentId == null ? undefined : { agentId: request.agentId },
      );
      return { ...result, mcpResult: routedMcpResult(result) };
    },
    toggleMcpToolDisabled: (request) => manager.toggleMcpToolDisabled(request),
    setAuthCompletionObserver: (observer) => manager.setAuthCompletionObserver(observer),
    dispose: () => manager.dispose(),
  }, options);
}

/** Keep account connectors and user-added local servers in one real tool inventory. */
function withCustomMcpServers(base: DesktopMcpManagerFacade, options: DesktopMcpManagerOptions): DesktopMcpManagerFacade {
  const settings = options.settingsStore as { settingsPath: string; getLocalToolPermission(): "always" | "ask" | "never" };
  const custom = new CustomMcpManager({
    filePath: join(dirname(settings.settingsPath), "custom-mcp-servers.json"),
    getPermission: () => settings.getLocalToolPermission(),
    confirmAction: async ({ serverName, toolName, args }) => {
      const { dialog } = require("electron") as { dialog: { showMessageBox(options: Record<string, unknown>): Promise<{ response: number }> } };
      const result = await dialog.showMessageBox({
        type: "question", title: "Allow MCP tool?", message: `Allow ${serverName} to run ${toolName}?`,
        detail: JSON.stringify(args, null, 2).slice(0, 8000), buttons: ["Cancel", "Allow"], defaultId: 0, cancelId: 0,
      });
      return result.response === 1;
    },
  });
  const customId = (value: unknown): boolean => isCustomMcpServerIdentifier(value);
  const list = async () => {
    const [local, remote] = await Promise.allSettled([custom.listServers(), base.listServers()]);
    if (local.status === "rejected") throw local.reason;
    const state = remote.status === "fulfilled" ? remote.value as { servers?: unknown[] } : null;
    return { servers: [...(state?.servers ?? []), ...local.value.servers],
      ...(remote.status === "rejected" ? { warnings: [remote.reason instanceof Error ? remote.reason.message : "Account connections could not be loaded."] } : {}) };
  };
  return {
    addServer: async (request) => { await custom.addServer(request); return list(); },
    getServerConfig: (id) => custom.getServerConfig(id),
    updateServer: async (request) => { await custom.updateServer(request); return list(); },
    restartServer: async (id) => { await custom.restartServer(id); return list(); },
    setServerEnabled: async (request) => { await custom.setServerEnabled(request); return list(); },
    ...(base.getAccountInventory == null ? {} : { getAccountInventory: () => base.getAccountInventory!() }),
    listServers: list,
    listEffectivePlugins: () => base.listEffectivePlugins(),
    getCatalog: (token) => base.getCatalog(token),
    resolvePluginLogo: (url) => base.resolvePluginLogo(url),
    installEntry: async (request, token) => { await base.installEntry(request, token); return list(); },
    updatePluginInstall: async (request, token) => { await base.updatePluginInstall(request, token); return list(); },
    removeServer: async (id) => { if (customId(id)) { await custom.removeServer(id); return { removed: true, state: await list() }; } const result = await base.removeServer(id) as Record<string, unknown>; return { ...result, state: await list() }; },
    uninstallPlugin: async (id) => { const result = await base.uninstallPlugin(id) as Record<string, unknown>; return { ...result, state: await list() }; },
    authenticateServer: async (id, accountKey, trigger) => customId(id)
      ? { status: "not-supported", serverName: (await custom.getServerConfig(id)).name, message: "Configure the server's authentication headers or bearer-token environment variable in its settings." }
      : base.authenticateServer(id, accountKey, trigger),
    renameAccount: async (args) => { await base.renameAccount(args); return list(); },
    removeAccount: async (args) => { await base.removeAccount(args); return list(); },
    setServerCustomInstructions: async (request) => { const args = request as { serverId: string; instructions: string }; await (customId(args.serverId) ? custom.setServerCustomInstructions(args) : base.setServerCustomInstructions(args)); return list(); },
    listServerTools: (id) => customId(id) ? custom.listServerTools(id) : base.listServerTools(id),
    toggleMcpToolDisabled: (request) => { const args = request as { serverId: string; toolName: string }; return customId(args.serverId) ? custom.toggleMcpToolDisabled(args) : base.toggleMcpToolDisabled(args); },
    listRoutedTools: async () => {
      const [local, remote] = await Promise.allSettled([custom.listRoutedTools(), base.listRoutedTools()]);
      if (local.status === "rejected") throw local.reason;
      if (remote.status === "rejected" && local.value.length === 0) throw remote.reason;
      return [...(remote.status === "fulfilled" && Array.isArray(remote.value) ? remote.value : []), ...local.value];
    },
    executeRoutedTool: (request) => customId(request.providerIdentifier) ? custom.executeRoutedTool(request) : base.executeRoutedTool(request),
    setAuthCompletionObserver: (listener) => base.setAuthCompletionObserver(listener),
    dispose: async () => { await Promise.allSettled([custom.dispose(), base.dispose()]); },
  };
}
