import type { CalendarAction } from "../../shared/calendar.js";
import { statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type {
  ProductionCoordinatorService,
  ProductionDisposable,
  ProductionServiceContext,
} from "../main-production-services.js";
import {
  createCoordinatorAccountRuntime,
  type CoordinatorAccountTransition,
  type CoordinatorAuthStatus,
  type CoordinatorRefusedAccountResult,
} from "./coordinator-account-runtime.js";
import {
  createCoordinatorControlExecutors,
  createWebAuthnPromptController,
  type CoordinatorGatewayConnector,
  type WebAuthnPromptWindow,
  type WebAuthnPromptWindowOptions,
} from "./coordinator-executors.js";
import { createCoordinatorHandoffTelemetry } from "./coordinator-handoff-telemetry.js";
import type {
  CoordinatorChildProcess,
  CoordinatorMessageChannel,
  CoordinatorMessagePort,
} from "./coordinator-launcher.js";
import {
  assertTrustedCoordinatorPortRequester,
  type CoordinatorPortRequesterContext,
} from "./coordinator-port-ipc-guard.js";
import {
  createCoordinatorResyncChain,
  type DisabledToolsByServer,
} from "./coordinator-resync.js";
import {
  COORDINATOR_PORT_CHANNEL,
  COORDINATOR_PORT_REQUEST_CHANNEL,
  createCoordinatorRuntime,
  resolveCoordinatorArtifactPath,
} from "./coordinator-runtime.js";
import {
  createCoordinatorRelaunchBackoff,
  createCoordinatorTelemetrySinks,
} from "./coordinator-telemetry.js";
import { createElectronDesktopConnectivity } from "./desktop-connectivity.js";
import type { BoxConnectionInfo } from "../../shared/node/egress-tunnel/box-connection.js";
import { createRoutedComputerController } from "../computer/routed-computer-controller.js";
import { normalizeSandLocalToolPermission } from "../../shared/local-tool-permission.js";
import { createRoutedAutomationNotificationController } from "../notifications/routed-automation-notification.js";
import type { NotificationAgent } from "../../shared/os-notification.js";
import { createRoutedRoutineReviewController } from "../automations/routed-routine-review.js";
import { createBackgroundAutomationService } from "../background/background-automation-service.js";
import { createLocalBridgeService } from "../local-bridge/service.js";
import { createSpaceDriveService } from "../spaces/drive-service.js";
import { createWorkspaceCollaborationService } from "../spaces/workspace-collaboration-service.js";
import { createPraxaSites } from "../spaces/site-hosting.js";
import { createAccountBoundPraxaClient, readPraxaAgentConfiguration } from "../../shared/node/praxa-agent-client.js";
import { createSpacesImageService } from "../spaces/image-service.js";
import { readPraxaEnvironment } from "../../shared/node/praxa-environment.js";
import type { SpaceConnectorServiceOptions } from "../spaces/connector-actions.js";
import type { StudioAction, StudioActionArgs, StudioAgentContext } from "../../shared/content-studio.js";
import { readPraxaAgentSession } from "../account/praxa-agent-session.js";
import { capturePraxaDesktopMigration } from "../account/praxa-desktop-migration.js";

export interface ProductionCoordinatorAuthStatus extends CoordinatorAuthStatus {
  readonly isAnysphereUser?: boolean;
}

export interface ProductionCoordinatorUtilityProcess {
  fork(
    modulePath: string,
    args: readonly string[],
    options: { readonly serviceName: string },
  ): CoordinatorChildProcess;
}

export interface ProductionCoordinatorMessageChannelConstructor {
  new(): CoordinatorMessageChannel;
}

export interface ProductionCoordinatorGatewayConnector
  extends CoordinatorGatewayConnector {
  issueLocalExecDaemonCredential(): unknown | Promise<unknown>;
}

export type ProductionCoordinatorTelemetryLevel =
  | "debug"
  | "info"
  | "warn"
  | "error";
export type ProductionCoordinatorTelemetryMetadata = Readonly<
  Record<string, string | undefined>
>;

export interface ProductionCoordinatorTelemetryUploader {
  reportBoxReachability(
    level: ProductionCoordinatorTelemetryLevel,
    metadata: ProductionCoordinatorTelemetryMetadata,
  ): void;
  reportBoxDnsDiagnostic(metadata: ProductionCoordinatorTelemetryMetadata): void;
  reportTransportStreamDown(
    level: ProductionCoordinatorTelemetryLevel,
    metadata: ProductionCoordinatorTelemetryMetadata,
  ): void;
  reportCoordinatorLifecycle(
    level: ProductionCoordinatorTelemetryLevel,
    metadata: ProductionCoordinatorTelemetryMetadata,
  ): void;
  reportRecoveryAction(
    level: ProductionCoordinatorTelemetryLevel,
    metadata: ProductionCoordinatorTelemetryMetadata,
  ): void;
  reportBoxMigrationWatch(
    level: ProductionCoordinatorTelemetryLevel,
    metadata: ProductionCoordinatorTelemetryMetadata,
  ): void;
  reportBoxRebuildEscalation(
    level: ProductionCoordinatorTelemetryLevel,
    metadata: ProductionCoordinatorTelemetryMetadata,
  ): void;
  reportBoxRebuildPendingStall(
    metadata: ProductionCoordinatorTelemetryMetadata,
  ): void;
  reportReplicaResync(
    level: ProductionCoordinatorTelemetryLevel,
    metadata: ProductionCoordinatorTelemetryMetadata,
  ): void;
  reportSendJournalRestore(
    level: ProductionCoordinatorTelemetryLevel,
    metadata: ProductionCoordinatorTelemetryMetadata,
  ): void;
  reportResyncCompleted(
    level: ProductionCoordinatorTelemetryLevel,
    metadata: ProductionCoordinatorTelemetryMetadata,
  ): void;
  reportAgentsUnreachable(
    level: ProductionCoordinatorTelemetryLevel,
    metadata: ProductionCoordinatorTelemetryMetadata,
  ): void;
}

export interface ProductionCoordinatorPorts<Status extends ProductionCoordinatorAuthStatus> {
  /** URL of the emitted Electron-main module that will sit under dist/electron-main. */
  readonly electronMainModuleUrl: string;
  readonly utilityProcess: ProductionCoordinatorUtilityProcess;
  readonly MessageChannelMain: ProductionCoordinatorMessageChannelConstructor;
  readonly net: { isOnline(): boolean };
  readonly powerMonitor: { on(event: "resume", listener: () => void): void };
  readonly createWebAuthnPromptWindow: (
    options: WebAuthnPromptWindowOptions,
  ) => WebAuthnPromptWindow;
  readonly localExecNative: NonNullable<
    Parameters<typeof createCoordinatorControlExecutors>[0]["native"]
  >;
  readonly createGatewayConnector: (
    context: ProductionServiceContext,
  ) => ProductionCoordinatorGatewayConnector;
  readonly getDataDir: (context: ProductionServiceContext) => string;
  readonly account: {
    authorizeAccount(
      slot: string,
      transition: CoordinatorAccountTransition,
      context: ProductionServiceContext,
    ): Promise<boolean>;
    revokeRefusedAccount(
      context: ProductionServiceContext,
    ): Promise<CoordinatorRefusedAccountResult<Status>>;
    prepareAccountTransition(
      transition: { readonly previousSlot: string; readonly nextSlot: string | null },
      context: ProductionServiceContext,
    ): Promise<void>;
    resetAccountState(context: ProductionServiceContext): void;
    deliverStatus(status: Status, context: ProductionServiceContext): void;
  };
  readonly resync: {
    getMcpCustomInstructionsAccountScope(): string | null | undefined;
    getMcpCustomInstructionsByServerId(): Record<string, string>;
    getMcpDisabledToolsByServerId(): DisabledToolsByServer;
    setMcpCustomInstructionsByServerId(value: Record<string, string>): void;
    setMcpDisabledToolsByServerId(value: DisabledToolsByServer): void;
    detectTimeZone(): string | null | undefined;
    getUserTimeZoneOverride(): string | null | undefined;
    getComputerUseModel(): unknown;
    getAutoReviewInstructions(): unknown;
    getLocalToolPermission(): unknown;
    getWebauthnProxyEnabled(): unknown;
    getFeatureFlagOverrides(): unknown;
    pushBoxSecrets(): Promise<unknown>;
    onHostSettingsTransportConnected(): void;
    onHostSettingsTransportDown(): void;
  };
  readonly events: {
    onAgentsEvent(payload: unknown): void;
    onAgentsRosterSeed(payload: unknown): void;
    onCoordinatorLaunched(): void;
  };
  readonly telemetry: {
    getUploader(): ProductionCoordinatorTelemetryUploader | null | undefined;
    isQuitting(): boolean;
    isRebuildInFlight(): boolean;
    reportHandoff(
      level: "info" | "warn" | "error",
      metadata: Readonly<Record<string, string | undefined>>,
    ): void;
    recordSendStage(
      report: {
        readonly name: string;
        readonly traceparent: string;
        readonly clientNonce: string;
        readonly startEpochMs: number;
        readonly durationMs: number;
        readonly attributes: { readonly "sand.attempt": number };
        readonly isError: boolean;
      },
    ): void;
    recordGatewayCommandSpan(report: unknown): void;
    reportProcessCrash(report: unknown): void;
    getRpcTraceWindowTraceparent(): string | undefined;
    flushNow(): void | Promise<void>;
  };
  readonly reportProblem: (area: string, detail: string) => void;
  readonly reportFailure: (area: string, leg: string, error: unknown) => void;
}

export interface ProductionCoordinatorAdapter {
  create(context: ProductionServiceContext): ProductionCoordinatorService;
  requestRendererPort(sink: (port: CoordinatorMessagePort) => void): void;
}

function requiredFunction(value: unknown, label: string): asserts value is (...args: never[]) => unknown {
  if (typeof value !== "function") {
    throw new Error(`Production coordinator requires ${label}.`);
  }
}

function assertCoordinatorArtifact(artifactPath: string): void {
  let isFile = false;
  try {
    isFile = statSync(artifactPath).isFile();
  } catch {
    // The fail-closed error below intentionally does not expose a lower-level
    // asar/filesystem implementation detail as a launchable configuration.
  }
  if (!isFile) {
    throw new Error(
      `Production coordinator artifact is missing or is not a file: ${artifactPath}`,
    );
  }
}

function validateProductionPorts<Status extends ProductionCoordinatorAuthStatus>(
  ports: ProductionCoordinatorPorts<Status>,
): void {
  if (typeof ports.electronMainModuleUrl !== "string" || ports.electronMainModuleUrl.length === 0) {
    throw new Error("Production coordinator requires electronMainModuleUrl.");
  }
  requiredFunction(ports.utilityProcess?.fork, "electron.utilityProcess.fork");
  requiredFunction(ports.MessageChannelMain, "electron.MessageChannelMain");
  requiredFunction(ports.net?.isOnline, "electron.net.isOnline");
  requiredFunction(ports.powerMonitor?.on, "electron.powerMonitor.on");
  requiredFunction(ports.createWebAuthnPromptWindow, "electron BrowserWindow for WebAuthn prompts");
  requiredFunction(ports.localExecNative?.spawnLocalExecDaemon, "local-exec daemon spawn");
  requiredFunction(ports.localExecNative?.terminateProcess, "native process termination");
  requiredFunction(ports.localExecNative?.isProcessAlive, "native process liveness");
  requiredFunction(ports.localExecNative?.readProcessIdentity, "native process identity");
  requiredFunction(ports.createGatewayConnector, "generated gateway connector");
  requiredFunction(ports.getDataDir, "coordinator data-directory resolver");
  requiredFunction(ports.account?.authorizeAccount, "account authorization");
  requiredFunction(ports.account?.revokeRefusedAccount, "refused-account revocation");
  requiredFunction(ports.account?.prepareAccountTransition, "account transition preparation");
  requiredFunction(ports.account?.resetAccountState, "account-state reset");
  requiredFunction(ports.account?.deliverStatus, "account-status delivery");
  requiredFunction(
    ports.resync?.getMcpCustomInstructionsAccountScope,
    "MCP account-scope reader",
  );
  requiredFunction(
    ports.resync?.getMcpCustomInstructionsByServerId,
    "MCP custom-instruction reader",
  );
  requiredFunction(
    ports.resync?.getMcpDisabledToolsByServerId,
    "MCP disabled-tools reader",
  );
  requiredFunction(
    ports.resync?.setMcpCustomInstructionsByServerId,
    "MCP custom-instruction writer",
  );
  requiredFunction(
    ports.resync?.setMcpDisabledToolsByServerId,
    "MCP disabled-tools writer",
  );
  requiredFunction(ports.resync?.detectTimeZone, "desktop time-zone detector");
  requiredFunction(
    ports.resync?.getUserTimeZoneOverride,
    "user time-zone override reader",
  );
  requiredFunction(ports.resync?.getComputerUseModel, "computer-use model reader");
  requiredFunction(
    ports.resync?.getAutoReviewInstructions,
    "auto-review instruction reader",
  );
  requiredFunction(
    ports.resync?.getLocalToolPermission,
    "local-tool permission reader",
  );
  requiredFunction(
    ports.resync?.getWebauthnProxyEnabled,
    "WebAuthn proxy enablement reader",
  );
  requiredFunction(
    ports.resync?.getFeatureFlagOverrides,
    "feature-flag override reader",
  );
  requiredFunction(ports.resync?.pushBoxSecrets, "box-secret resync");
  requiredFunction(
    ports.resync?.onHostSettingsTransportConnected,
    "host-settings transport-connect observer",
  );
  requiredFunction(
    ports.resync?.onHostSettingsTransportDown,
    "host-settings transport-down observer",
  );
  requiredFunction(ports.events?.onAgentsEvent, "agents event consumer");
  requiredFunction(ports.events?.onAgentsRosterSeed, "agents roster seed consumer");
  requiredFunction(
    ports.events?.onCoordinatorLaunched,
    "coordinator-launch observer",
  );
  requiredFunction(ports.telemetry?.getUploader, "coordinator telemetry uploader access");
  requiredFunction(ports.telemetry?.isQuitting, "coordinator quit-state reader");
  requiredFunction(
    ports.telemetry?.isRebuildInFlight,
    "coordinator rebuild-state reader",
  );
  requiredFunction(ports.telemetry?.reportHandoff, "coordinator handoff telemetry");
  requiredFunction(ports.telemetry?.recordSendStage, "send-stage telemetry");
  requiredFunction(ports.telemetry?.recordGatewayCommandSpan, "gateway command telemetry");
  requiredFunction(ports.telemetry?.reportProcessCrash, "coordinator crash telemetry");
  requiredFunction(
    ports.telemetry?.getRpcTraceWindowTraceparent,
    "RPC trace-window reader",
  );
  requiredFunction(ports.telemetry?.flushNow, "coordinator-connect telemetry flush");
  requiredFunction(ports.reportProblem, "coordinator problem reporting");
  requiredFunction(ports.reportFailure, "coordinator edge-failure reporting");
}

/**
 * Composes the shipped Electron-main side of the coordinator boundary. Generated
 * gateway/account collaborators and Electron ABI values remain mandatory ports;
 * this provider never substitutes an in-memory or artifact-backed fallback.
 */
export function createProductionCoordinatorAdapter<
  Status extends ProductionCoordinatorAuthStatus = ProductionCoordinatorAuthStatus,
>(ports: ProductionCoordinatorPorts<Status>): ProductionCoordinatorAdapter {
  validateProductionPorts(ports);
  const artifactPath = resolveCoordinatorArtifactPath(ports.electronMainModuleUrl);
  assertCoordinatorArtifact(artifactPath);

  let created = false;
  let active:
    | ReturnType<typeof createCoordinatorAccountRuntime<Status>>
    | undefined;

  return {
    create(context) {
      if (created) throw new Error("Production coordinator service was created more than once.");
      created = true;

      const baseConnector = ports.createGatewayConnector(context);
      const connector = context.connectorEgress.wrap({
        ...baseConnector,
        connect: async () => await baseConnector.connect() as BoxConnectionInfo,
      }) as unknown as ProductionCoordinatorGatewayConnector;
      if (connector == null || typeof connector.connect !== "function") {
        throw new Error("Production coordinator gateway connector did not provide connect().");
      }
      requiredFunction(
        connector.issueLocalExecDaemonCredential,
        "generated local-exec credential issuer",
      );
      const dataDir = ports.getDataDir(context);
      if (typeof dataDir !== "string" || dataDir.length === 0) {
        throw new Error("Production coordinator data directory is empty.");
      }
      const accountService = context.requireAccount();
      requiredFunction(
        accountService?.getStatus,
        "production account status reader",
      );
      requiredFunction(
        accountService?.subscribe,
        "production account status subscription",
      );

      const now = () => performance.now();
      const handoff = createCoordinatorHandoffTelemetry(ports.telemetry.reportHandoff);
      const connectivity = createElectronDesktopConnectivity({
        net: ports.net,
        powerMonitor: ports.powerMonitor,
        monotonicNow: now,
      });
      const telemetry = createCoordinatorTelemetrySinks({
        getUploader: ports.telemetry.getUploader,
        connectivity,
        isQuitting: ports.telemetry.isQuitting,
        isRebuildInFlight: ports.telemetry.isRebuildInFlight,
        monotonicNow: now,
      });
      const prompt = createWebAuthnPromptController({
        createWindow: ports.createWebAuthnPromptWindow,
      });
      let focusedState = { isFocused: false };
      let disposed = false;
      let observationSequence = 0;
      const computer = createRoutedComputerController({
        getAccount: () => accountService.getStatus(),
        getLocalToolPermission: () => normalizeSandLocalToolPermission(ports.resync.getLocalToolPermission()),
      });
      const routineReview = createRoutedRoutineReviewController({
        getAccount: () => accountService.getStatus(),
        getAgentRoutines: async agentId => {
          const rows = await context.coordinatorLegs.legs.listAgents!();
          if (!Array.isArray(rows)) return null;
          const bot = rows.find(row => row != null && typeof row === "object" && row.id === agentId && row.isGroup !== true);
          if (bot == null || typeof bot.name !== "string") return null;
          const routines = await context.coordinatorLegs.legs.getAgentAutomations!({ id: agentId });
          return Array.isArray(routines) ? { agentName: bot.name, routines } : null;
        },
      });
      const background = createBackgroundAutomationService({
        dataDir, userDataDir: context.native.app.getPath("userData"), executable: process.execPath,
        ...((process as NodeJS.Process & { defaultApp?: boolean }).defaultApp ? { appDirectory: resolve(dirname(fileURLToPath(ports.electronMainModuleUrl)), "../..") } : {}),
        ...(context.env.PRAXA_ENV_FILE == null ? {} : { envFile: context.env.PRAXA_ENV_FILE }),
        ...(context.env.PRAXA_API_ORIGIN == null ? {} : { apiOrigin: context.env.PRAXA_API_ORIGIN }),
        getAccountScope: () => context.settings.settingsStore.getMcpCustomInstructionsAccountScope(),
      });
      const localBridge = createLocalBridgeService({
        dataDir, userDataDir: context.native.app.getPath("userData"), executable: process.execPath,
        ...((process as NodeJS.Process & { defaultApp?: boolean }).defaultApp ? { appDirectory: resolve(dirname(fileURLToPath(ports.electronMainModuleUrl)), "../..") } : {}),
        ...(context.env.PRAXA_ENV_FILE == null ? {} : { envFile: context.env.PRAXA_ENV_FILE }),
        env: context.env,
        getSession: () => readPraxaAgentSession(context),
        safeStorage: context.native.safeStorage,
        pickFolders: async () => {
          const { dialog } = await import("electron");
          const result = await dialog.showOpenDialog({ title: "Choose folders for Praxa Local Bridge", properties: ["openDirectory", "multiSelections"] });
          return result.canceled ? [] : result.filePaths;
        },
      });
      let restoredBridgeScope: string | undefined;
      const restoreLocalBridge = () => {
        const scope = context.accountLifecycle.getAccountScope();
        if (!scope || scope === restoredBridgeScope || !context.accountLifecycle.isSignedIn() || context.accountLifecycle.isAccountDeparting()) return;
        restoredBridgeScope = scope;
        void localBridge.initialize().catch(error => ports.reportFailure("local-bridge", "restore", error));
      };
      const routedNotifications = createRoutedAutomationNotificationController({
        getAccount: () => accountService.getStatus(),
        getAgent: async (agentId) => {
          const rows = await context.coordinatorLegs.legs.listAgents!();
          if (!Array.isArray(rows)) return undefined;
          const agent = rows.find(row => row != null && typeof row === "object" && row.id === agentId);
          return agent != null && typeof agent.name === "string" && typeof agent.notifyOnUpdatesEnabled === "boolean" ? agent as NotificationAgent : undefined;
        },
        notify: (event) => context.requireNotifications().onRoutedAutomationResponse(event),
      });

      const syncWindowFocused = () =>
        context.coordinatorLegs.legs.setWindowFocused!(focusedState);
      const credentialFills = new Map<string, AbortController>();
      const resetCredentialFills = () => { for (const controller of credentialFills.values()) controller.abort(new Error("The account or conversation stopped.")); credentialFills.clear(); };
      const routedAccountActor = (request: unknown) => {
        if (request == null || typeof request !== "object" || Array.isArray(request)) throw new Error("An account-scoped agent request is required.");
        const value = request as Record<string, unknown>, accountScope = context.accountLifecycle.getAccountScope(), generation = context.accountLifecycle.getGeneration?.();
        const assertCurrent = () => {
          if (!accountScope || !context.accountLifecycle.isSignedIn() || context.accountLifecycle.isAccountDeparting() || context.accountLifecycle.getAccountScope() !== accountScope || context.accountLifecycle.getGeneration?.() !== generation || value.accountScope !== accountScope) throw new Error("The signed-in account changed. Try the request again in its original chat.");
        };
        assertCurrent();
        if (typeof value.agentId !== "string" || !value.agentId || value.agentId.length > 256) throw new Error("Choose a conversation in the current account.");
        return { value, agentId: value.agentId, accountScope: accountScope!, assertCurrent };
      };
      const credentialActor = (request: unknown) => {
        const actor = routedAccountActor(request);
        if (normalizeSandLocalToolPermission(ports.resync.getLocalToolPermission()) === "never") throw new Error("Local tools are disabled in Settings.");
        if (!context.agentCredentials) throw new Error("Imported account data is unavailable in this desktop runtime.");
        return { ...actor, service: context.agentCredentials };
      };
      const spaceConnectorOptions: SpaceConnectorServiceOptions = {
        authorize: routedAccountActor,
        listTools: async actor => {
          actor.assertCurrent();
          if (!context.agentSetup) throw new Error("Agent account permissions are unavailable.");
          const tools = await context.requireMcp().listRoutedTools(); actor.assertCurrent();
          const filtered = await context.agentSetup.filterTools(actor.agentId, tools); actor.assertCurrent();
          return filtered;
        },
        executeTool: async (actor, request) => {
          actor.assertCurrent();
          if (!context.agentSetup || request.agentId !== actor.agentId) throw new Error("An enabled connected account is required.");
          await context.agentSetup.assertToolAccess(actor.agentId, request.providerIdentifier); actor.assertCurrent();
          const result = await context.requireMcp().executeRoutedTool({ ...request, accountScope: actor.accountScope }); actor.assertCurrent();
          return result;
        },
      };
      const spaceDrive = createSpaceDriveService({
        ...spaceConnectorOptions,
        listConnectedTools: async actor => {
          actor.assertCurrent();
          const tools = await context.requireMcp().listRoutedTools();
          actor.assertCurrent();
          return tools;
        },
      });
      const workspaceCollaboration = createWorkspaceCollaborationService({ ...spaceConnectorOptions, dataDir });
      let siteHosting: { identity: string; service: ReturnType<typeof createPraxaSites> } | undefined;
      const resetSiteHosting = () => { siteHosting?.service.dispose(); siteHosting = undefined; };
      const spacesSiteHosting = async (raw: unknown) => {
        if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return { hostingError: { code: "invalid_site_request", message: "An account-scoped Site request is required.", noEffect: true } };
        const { accountScope: requestedScope, ...request } = raw as Record<string, unknown>;
        const accountScope = context.accountLifecycle.getAccountScope(), generation = context.accountLifecycle.getGeneration?.() ?? 0;
        const configuration = readPraxaAgentConfiguration(context.env, context.settings.settingsStore.getPraxaAgentConfiguration());
        const assertCurrent = () => {
          const currentConfiguration = readPraxaAgentConfiguration(context.env, context.settings.settingsStore.getPraxaAgentConfiguration());
          if (disposed || !accountScope || requestedScope !== accountScope || !context.accountLifecycle.isSignedIn() || context.accountLifecycle.isAccountDeparting()
            || context.accountLifecycle.getAccountScope() !== accountScope || (context.accountLifecycle.getGeneration?.() ?? 0) !== generation
            || !configuration || currentConfiguration?.apiUrl !== configuration.apiUrl || currentConfiguration?.productId !== configuration.productId) {
            throw new Error("The Sites account changed. Return to its original workspace before continuing.");
          }
        };
        assertCurrent();
        const session = await readPraxaAgentSession(context); assertCurrent();
        if (session.accountScope !== accountScope || session.epoch !== generation || session.apiUrl !== configuration!.apiUrl || session.productId !== configuration!.productId) throw new Error("The Sites account changed.");
        const identity = JSON.stringify([session.userId, session.accountScope, session.epoch, session.apiUrl, session.productId]);
        if (siteHosting?.identity !== identity) {
          resetSiteHosting();
          // Keep the legacy account-bound resource owners: the platform catalogue replaces these APIs.
          const client = createAccountBoundPraxaClient({ session, getSession: () => readPraxaAgentSession(context), assertCurrent });
          siteHosting = { identity, service: createPraxaSites({ client, productId: session.productId, assertCurrent }) };
        }
        const result = await siteHosting.service.dispatch("spacesSiteHosting", request); assertCurrent();
        return result.value;
      };
      const spacesImages = createSpacesImageService({
        dataDir,
        getAccount: () => {
          const key = context.accountLifecycle.getAccountScope();
          return key && context.accountLifecycle.isSignedIn() && !context.accountLifecycle.isAccountDeparting()
            ? { key, generation: context.accountLifecycle.getGeneration?.() ?? 0 } : null;
        },
        getApiKey: async () => {
          const accountScope = context.accountLifecycle.getAccountScope(), generation = context.accountLifecycle.getGeneration?.();
          if (!accountScope || !context.accountLifecycle.isSignedIn() || context.accountLifecycle.isAccountDeparting()) throw new Error("Sign in before creating images.");
          const saved = await context.secretsStores.userSecretsStore.reveal("OPENAI_API_KEY");
          if (context.accountLifecycle.getAccountScope() !== accountScope || context.accountLifecycle.getGeneration?.() !== generation || !context.accountLifecycle.isSignedIn() || context.accountLifecycle.isAccountDeparting()) throw new Error("The account changed while loading image credentials.");
          return saved?.trim() || readPraxaEnvironment(context.env).OPENAI_API_KEY?.trim() || null;
        },
      });
      const resync = createCoordinatorResyncChain({
        legs: context.coordinatorLegs.legs as {
          getHostSettings(): Promise<any>;
          setHostSettings(update: any): Promise<any>;
        },
        ...ports.resync,
        getAccountGeneration: () => context.accountLifecycle.getGeneration?.(),
        getRuntimeGeneration: () => context.coordinatorLegs.getGeneration(),
        getPersonalization: () => context.settings.settingsStore.getPersonalization(),
        getInferenceRouter: () => ({ inferenceProvider: context.settings.settingsStore.getInferenceProvider(), inferenceProviderModels: context.settings.settingsStore.getInferenceProviderModels() }),
        syncWindowFocused,
        monotonicNow: now,
        onCompleted: telemetry.resyncCompleted,
        reportFailure: (step, error) =>
          ports.reportFailure("coordinator-resync", step, error),
      });
      const executors = { ...createCoordinatorControlExecutors({
        connector,
        webauthnPrompt: prompt,
        recordSendStage: ports.telemetry.recordSendStage,
        recordGatewayCommandSpan: ports.telemetry.recordGatewayCommandSpan,
        onReachability: telemetry.reportBoxReachability,
        onDnsDiagnostic: telemetry.reportBoxDnsDiagnostic,
        onProcessCrash: ports.telemetry.reportProcessCrash,
        getRpcTraceWindowTraceparent: ports.telemetry.getRpcTraceWindowTraceparent,
        listRoutedMcpTools: async request => {
          const actor = routedAccountActor(request);
          if (!context.agentSetup) throw new Error("Agent account permissions are unavailable.");
          const tools = await context.requireMcp().listRoutedTools(); actor.assertCurrent();
          const filtered = await context.agentSetup.filterTools(actor.agentId, tools); actor.assertCurrent();
          return filtered;
        },
        executeRoutedMcpTool: async request => {
          const actor = routedAccountActor(request);
          if (!context.agentSetup || typeof actor.value.providerIdentifier !== "string") throw new Error("An enabled connected account is required.");
          await context.agentSetup.assertToolAccess(actor.agentId, actor.value.providerIdentifier); actor.assertCurrent();
          const result = await context.requireMcp().executeRoutedTool(request); actor.assertCurrent();
          return result;
        },
        native: ports.localExecNative,
      }),
        listSpaceDriveAccounts: spaceDrive.accounts,
        listSpaceDriveFiles: spaceDrive.list,
        workspaceCollaboration: workspaceCollaboration.dispatch,
        spacesSiteHosting,
        spacesImages: spacesImages.dispatch,
        executeCalendar: async (request: unknown) => {
          if (request == null || typeof request !== "object" || Array.isArray(request)) throw new Error("Invalid Calendar request.");
          const value = request as Record<string, unknown>;
          if (value.context == null || typeof value.context !== "object" || Array.isArray(value.context)) throw new Error("Calendar requires a bot context.");
          const actor = value.context as Record<string, unknown>, accountScope = context.accountLifecycle.getAccountScope();
          if (!context.accountLifecycle.isSignedIn() || context.accountLifecycle.isAccountDeparting() || !accountScope || actor.accountScope !== accountScope) throw new Error("Sign in to the bot's account to use Calendar.");
          if (normalizeSandLocalToolPermission(ports.resync.getLocalToolPermission()) === "never") throw new Error("Local tools are disabled in Settings.");
          if (typeof value.action !== "string" || typeof actor.agentId !== "string" || typeof actor.toolCallId !== "string" || typeof actor.turnId !== "string") throw new Error("Invalid Calendar bot context.");
          if (!context.calendar) throw new Error("Calendar is unavailable in this desktop runtime.");
          return context.calendar.dispatchForAgent(value.action as CalendarAction, value.args, { agentId: actor.agentId, accountScope, toolCallId: actor.toolCallId, turnId: actor.turnId });
        },
        executeContentStudio: async (request: unknown) => {
          if (request == null || typeof request !== "object" || Array.isArray(request)) throw new Error("Invalid Studio request.");
          const value = request as Record<string, unknown>;
          const authority = value.context;
          if (authority == null || typeof authority !== "object" || Array.isArray(authority)) throw new Error("Studio requires a bot context.");
          const actor = authority as Record<string, unknown>;
          const accountScope = context.accountLifecycle.getAccountScope();
          if (!context.accountLifecycle.isSignedIn() || context.accountLifecycle.isAccountDeparting() || !accountScope || actor.accountScope !== accountScope) throw new Error("Sign in to the bot's account to use Studio.");
          if (normalizeSandLocalToolPermission(ports.resync.getLocalToolPermission()) === "never") throw new Error("Local tools are disabled in Settings.");
          if (typeof value.action !== "string" || typeof actor.agentId !== "string" || !actor.agentId || typeof actor.toolCallId !== "string" || !actor.toolCallId || typeof actor.unattended !== "boolean") throw new Error("Invalid Studio bot context.");
          if (context.contentStudio == null) throw new Error("Studio is unavailable in this desktop runtime.");
          return context.contentStudio.dispatchForAgent(value.action as StudioAction, value.args as StudioActionArgs[StudioAction], { agentId: actor.agentId, accountScope, toolCallId: actor.toolCallId, unattended: actor.unattended } satisfies StudioAgentContext);
        },
        getRoutedDocumentSearchConfig: (request: unknown) => {
          const agentId = request != null && typeof request === "object" ? Reflect.get(request, "agentId") : undefined;
          if (typeof agentId !== "string" || !agentId) return Promise.reject(new Error("Document search requires a conversation."));
          return context.documentSearch == null ? Promise.resolve({ revision: "unavailable", citations: [] }) : context.documentSearch.getConfig(agentId);
        },
        searchAgentImportedHistory: async (request: unknown) => {
          const actor = credentialActor(request);
          if (typeof actor.value.query !== "string") throw new Error("Enter a history search query.");
          const result = await actor.service.searchHistory(actor.agentId, actor.value.query, typeof actor.value.limit === "number" ? actor.value.limit : undefined);
          actor.assertCurrent(); return result;
        },
        listAgentAutofillAccounts: async (request: unknown) => {
          const actor = credentialActor(request);
          if (typeof actor.value.origin !== "string") throw new Error("An exact website origin is required.");
          const result = await actor.service.listAutofillAccounts(actor.agentId, actor.value.origin);
          actor.assertCurrent(); return result;
        },
        fillAgentCredential: async (request: unknown) => {
          const actor = credentialActor(request), value = actor.value;
          if (typeof value.origin !== "string" || typeof value.credentialId !== "string" || typeof value.toolCallId !== "string" || !value.toolCallId || value.toolCallId.length > 256) throw new Error("A saved account and autofill call identity are required.");
          const key = JSON.stringify([actor.accountScope, actor.agentId, value.toolCallId]);
          if (credentialFills.has(key)) throw new Error("This saved-account request is already running.");
          const controller = new AbortController(); credentialFills.set(key, controller);
          try { const result = await actor.service.fillCredential(actor.agentId, { credentialId: value.credentialId, origin: value.origin }, controller.signal); actor.assertCurrent(); return result; }
          finally { if (credentialFills.get(key) === controller) credentialFills.delete(key); }
        },
        cancelAgentCredentialFill: (request: unknown) => {
          const actor = routedAccountActor(request);
          if (typeof actor.value.toolCallId !== "string") throw new Error("An autofill call identity is required.");
          const controller = credentialFills.get(JSON.stringify([actor.accountScope, actor.agentId, actor.value.toolCallId]));
          controller?.abort(new Error("Autofill was cancelled."));
          return { cancelled: controller != null };
        },
        getPraxaAgentSession: () => readPraxaAgentSession(context),
        readPraxaDesktopMigration: () => capturePraxaDesktopMigration(context),
        readChatBrowser: (request: unknown) => context.chatBrowser == null ? Promise.reject(new Error("The chat browser is unavailable.")) : context.chatBrowser.readChatBrowser(request),
        executeChatBrowserAction: (request: unknown) => context.chatBrowser == null ? Promise.reject(new Error("The chat browser is unavailable.")) : context.chatBrowser.executeChatBrowserAction(request),
        cancelChatBrowserAction: (request: unknown) => context.chatBrowser?.cancelChatBrowserAction(request),
        executeLocalDesktopComputerCall: computer.executeLocalDesktopComputerCall,
        cancelLocalDesktopComputerCall: computer.cancelLocalDesktopComputerCall,
        releaseLocalDesktopComputerSession: computer.releaseLocalDesktopComputerSession,
        approveOpenAIComputerSafetyChecks: computer.approveOpenAIComputerSafetyChecks,
        cancelOpenAIComputerSafetyChecks: computer.cancelOpenAIComputerSafetyChecks,
        notifyRoutedAutomationResponse: routedNotifications.notifyRoutedAutomationResponse,
        reviewRoutedRoutineMutation: routineReview.reviewRoutedRoutineMutation,
        cancelRoutedRoutineMutation: routineReview.cancelRoutedRoutineMutation,
        getBackgroundAutomationStatus: () => background.getStatus(),
        getLocalBridgeStatus: () => localBridge.getStatus(),
        connectLocalBridge: (request: unknown) => localBridge.connect(request),
        disconnectLocalBridge: () => localBridge.disconnect(),
        setLocalBridgeBackgroundEnabled: (request: unknown) => localBridge.setBackgroundEnabled(request),
        updateLocalBridgePermissions: (request: unknown) => localBridge.updatePermissions(request),
        addLocalBridgeFolder: () => localBridge.addFolder(),
        removeLocalBridgeFolder: (request: unknown) => localBridge.removeFolder(request),
        openLocalBridgeBrowserSignIn: (request: unknown) => localBridge.openBrowserSignIn(request),
        setBackgroundAutomationEnabled: async (request: unknown) => {
          if (typeof request !== "object" || request == null || Array.isArray(request) || Object.keys(request).some(key => key !== "enabled") || typeof (request as { enabled?: unknown }).enabled !== "boolean") throw new Error("Specify whether background monitoring is enabled.");
          if ((await accountService.getStatus()).kind !== "logged-in") throw new Error("Sign in before changing background monitoring.");
          return background.setEnabled((request as { enabled: boolean }).enabled);
        },
        resolveComposerContextReference: async (request: unknown) => {
          if (typeof request !== "object" || request == null) return null;
          const reference = request as Record<string, unknown>;
          if (typeof reference.id !== "string" || typeof reference.kind !== "string") return null;
          if (reference.providerId === "local-workspace" && (reference.kind === "page" || reference.kind === "browser")) {
            return await context.workspaceContent?.resolveReference({ providerId: "local-workspace", kind: reference.kind, id: reference.id }) ?? null;
          }
          if (reference.providerId === "local-files" && reference.kind === "workspace-file") {
            const file = await context.workspaceFiles?.resolveReference({ reference: reference.id });
            return file == null ? null : { label: file.label, content: file.kind === "text" ? file.text : undefined, mimeType: file.mimeType ?? undefined };
          }
          return null;
        },
      };
      const createRuntime = () => {
        computer.reset();
        routineReview.reset();
        routedNotifications.reset();
        return createCoordinatorRuntime({
          fork: (path, options) =>
            ports.utilityProcess.fork(path, [], { serviceName: options.serviceName }),
          createChannel: () => new ports.MessageChannelMain(),
          executors: executors as unknown as Record<
            string,
            ((args: unknown) => unknown | Promise<unknown>) | undefined
          >,
          onEvent: {
            "agents-event": ports.events.onAgentsEvent,
            "agents-roster-seed": ports.events.onAgentsRosterSeed,
            "transport-connected": (payload) => {
              telemetry.transportStream.onConnected(payload);
              void Promise.resolve(ports.telemetry.flushNow()).catch((error) =>
                ports.reportFailure("coordinator", "connect-flush", error),
              );
              void resync.onTransportConnected();
              ports.resync.onHostSettingsTransportConnected();
              context.hostSettingsFields.onTransportConnected();
            },
            "transport-down": (payload) => {
              telemetry.transportStream.onDown(payload);
              ports.resync.onHostSettingsTransportDown();
              context.hostSettingsFields.setBoxStreamLive(false);
            },
          },
          onMainDataPort: (port) => {
            ports.resync.onHostSettingsTransportDown();
            context.hostSettingsFields.setBoxStreamLive(false);
            try {
              context.coordinatorLegs.adoptPort(
                port as Parameters<typeof context.coordinatorLegs.adoptPort>[0],
              );
            } catch (error) {
              handoff.invokeFailed("main_data_port");
              throw error;
            }
            if (!ports.telemetry.isQuitting()) handoff.adopted("main_data_port");
            ports.events.onCoordinatorLaunched();
          },
          onProblem: (detail) => ports.reportProblem("coordinator", detail),
          onLifecycle: (event) => { if (event.outcome === "exited") { resetCredentialFills(); resetSiteHosting(); computer.reset(); routineReview.reset(); routedNotifications.reset(); } telemetry.coordinatorLifecycle(event); },
          relaunchBackoff: createCoordinatorRelaunchBackoff(),
          monotonicNow: now,
          processConfig: {
            appVersion: context.resources.metadata.version,
            isPackaged: context.native.app.isPackaged,
            dataDir,
          },
          artifactPath,
        });
      };

      const accountRuntime = createCoordinatorAccountRuntime<Status>({
        createRuntime,
        authorizeAccount: (slot, transition) =>
          ports.account.authorizeAccount(slot, transition, context),
        revokeRefusedAccount: () => ports.account.revokeRefusedAccount(context),
        prepareAccountTransition: async (transition) => {
          resetCredentialFills();
          resetSiteHosting();
          computer.reset();
          routineReview.reset();
          routedNotifications.reset();
          restoredBridgeScope = undefined;
          await localBridge.accountDeparted();
          await background.accountDeparted();
          context.accountLifecycle.beginTransition();
          context.hostSettingsFields.onAccountDeparted();
          return ports.account.prepareAccountTransition(transition, context);
        },
        resetAccountState: () => ports.account.resetAccountState(context),
        revokeMainDataPort: () => context.coordinatorLegs.revoke(),
        deliverStatus: (status) => { ports.account.deliverStatus(status, context); restoreLocalBridge(); },
        onProblem: (detail) => ports.reportProblem("coordinator-account", detail),
        onExitTimeout: handoff.exitTimeout,
      });
      active = accountRuntime;

      let unsubscribe: () => void;
      try {
        unsubscribe = accountService.subscribe(() => {
          const sequence = ++observationSequence;
          void accountService.getStatus().then(
            (status) => {
              if (disposed || sequence !== observationSequence) return;
              accountRuntime.observe(status as Status);
            },
            (error) =>
              ports.reportFailure("coordinator-account", "status-refresh", error),
          );
        });
      } catch (error) {
        active = undefined;
        void accountRuntime.dispose();
        throw error;
      }
      if (typeof unsubscribe !== "function") {
        active = undefined;
        void accountRuntime.dispose();
        throw new Error(
          "Production account status subscription did not return an unsubscribe function.",
        );
      }

      return {
        start: async (status) => { await accountRuntime.start(status as Status); restoreLocalBridge(); },
        getAccountRuntime: () => active,
        restartCoordinator: () => { void active?.restart(); },
        getTelemetryReportPipes: () => ({
          agentsUnreachable: telemetry.agentsUnreachable,
          recoveryAction: telemetry.recoveryAction,
          rebuildLifecycle: telemetry.rebuildLifecycle,
          reconciliation: telemetry.reconciliation,
          boxMigrationWatch: telemetry.boxMigrationWatch,
          resyncCompleted: telemetry.resyncCompleted,
        }),
        pushHostSettings: (update) => resync.pushHostSettings(update),
        readHostSettings: async () => {
          const getHostSettings = context.coordinatorLegs.legs.getHostSettings;
          requiredFunction(getHostSettings, "coordinator getHostSettings()");
          return await getHostSettings();
        },
        setWindowFocused(state) {
          focusedState = state;
          background.noteForegroundFocused(state.isFocused);
          return syncWindowFocused();
        },
        async dispose() {
          if (disposed) return;
          disposed = true;
          resetCredentialFills();
          resetSiteHosting();
          background.dispose();
          spacesImages.dispose();
          await localBridge.dispose();
          computer.dispose();
          routineReview.dispose();
          routedNotifications.dispose();
          observationSequence += 1;
          unsubscribe();
          prompt.finish();
          if (active === accountRuntime) active = undefined;
          await accountRuntime.dispose();
        },
      };
    },
    requestRendererPort(sink) {
      active?.requestRendererPort(sink as (port: unknown) => void);
    },
  };
}

export interface CoordinatorRendererWebContents {
  readonly mainFrame: unknown;
  isDestroyed(): boolean;
  postMessage(channel: string, message: unknown, transfer: readonly CoordinatorMessagePort[]): void;
}

export interface CoordinatorRendererPortIpcEvent<
  TContents extends CoordinatorRendererWebContents = CoordinatorRendererWebContents,
  TFrame = unknown,
> {
  readonly sender: TContents;
  readonly senderFrame: TFrame;
}

export interface CoordinatorRendererPortIpcPorts<
  TContents extends CoordinatorRendererWebContents = CoordinatorRendererWebContents,
  TFrame = unknown,
> {
  readonly ipcMain: {
    handle(
      channel: string,
      listener: (event: CoordinatorRendererPortIpcEvent<TContents, TFrame>) => unknown,
    ): void;
    removeHandler(channel: string): void;
  };
  readonly getTrustedContents: () => TContents | null | undefined;
  readonly requestRendererPort: (sink: (port: CoordinatorMessagePort) => void) => void;
  readonly reportHandoff: ProductionCoordinatorPorts<ProductionCoordinatorAuthStatus>["telemetry"]["reportHandoff"];
  readonly reportFailure: (area: string, leg: string, error: unknown) => void;
}

export interface CoordinatorRendererPortIpcRegistrar {
  register(context: ProductionServiceContext): ProductionDisposable;
}

/**
 * Coordinator-specific IPC registration is deliberately separate from service
 * construction so Electron main can preserve the shipped start-before-handle
 * ordering in its broader IPC registration phase.
 */
export function createCoordinatorRendererPortIpcRegistrar<
  TContents extends CoordinatorRendererWebContents = CoordinatorRendererWebContents,
  TFrame = unknown,
>(
  ports: CoordinatorRendererPortIpcPorts<TContents, TFrame>,
): CoordinatorRendererPortIpcRegistrar {
  requiredFunction(ports.ipcMain?.handle, "ipcMain.handle");
  requiredFunction(ports.ipcMain?.removeHandler, "ipcMain.removeHandler");
  requiredFunction(ports.getTrustedContents, "trusted coordinator webContents resolver");
  requiredFunction(ports.requestRendererPort, "coordinator renderer-port requester");
  requiredFunction(ports.reportHandoff, "coordinator renderer handoff telemetry");
  requiredFunction(ports.reportFailure, "coordinator renderer handoff failure reporting");

  let registered = false;
  return {
    register(_context) {
      if (registered) {
        throw new Error("Coordinator renderer-port IPC was registered more than once.");
      }
      registered = true;
      const handoff = createCoordinatorHandoffTelemetry(ports.reportHandoff);
      ports.ipcMain.handle(COORDINATOR_PORT_REQUEST_CHANNEL, (event) => {
        const trustedContents = ports.getTrustedContents();
        assertTrustedCoordinatorPortRequester({
          sender: event.sender,
          senderFrame: event.senderFrame,
          trustedContents,
          trustedMainFrame: trustedContents?.mainFrame as TFrame | null | undefined,
        } satisfies CoordinatorPortRequesterContext<TContents, TFrame>);
        handoff.requested();
        const requester = event.sender;
        ports.requestRendererPort((port) => {
          if (requester.isDestroyed()) return;
          try {
            requester.postMessage(COORDINATOR_PORT_CHANNEL, null, [port]);
          } catch (error) {
            handoff.invokeFailed("renderer_port");
            ports.reportFailure("coordinator", "renderer-port", error);
            throw error;
          }
          handoff.adopted("renderer_port");
        });
        return null;
      });
      let disposed = false;
      return {
        dispose() {
          if (disposed) return;
          disposed = true;
          ports.ipcMain.removeHandler(COORDINATOR_PORT_REQUEST_CHANNEL);
          registered = false;
        },
      };
    },
  };
}
