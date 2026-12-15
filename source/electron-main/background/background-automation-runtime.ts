import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  BACKGROUND_AUTOMATION_HEARTBEAT_MS, backgroundAutomationReviewPath,
  backgroundAutomationStatusPath, readBackgroundAutomationConfig,
  type BackgroundAutomationConfig, type BackgroundAutomationState, type BackgroundAutomationStatus,
} from "../../shared/background-automations.js";
import { SandSettingsStore } from "../../shared/node/settings/sand-settings-store.js";
import { readPraxaEnvironment } from "../../shared/node/praxa-environment.js";
import { PraxaConnectorAdapter } from "../../shared/node/praxa-connectors.js";
import { withAutomationFileLock } from "../../shared/node/automation-process-lease.js";
import { SandPraxaAuthService } from "../account/praxa-auth.js";
import { DesktopSecretStore, SECRETS_FILENAME, type SecureStorageCodec } from "../secrets/secret-store.js";
import { createPersistedGatewayDescriptorStore } from "../box/gateway-descriptor-cache.js";
import { LOCAL_DOCKER_GATEWAY_URL } from "../box/local-docker-host-connector.js";
import { createCoordinatorInferenceRouter } from "../../node-agent-coordinator/inference-router.js";
import { createCoordinatorLocalAutomations } from "../../node-agent-coordinator/local-automations.js";
import { CoordinatorGatewayClient, createCoordinatorGatewayClientTiming } from "../../node-agent-coordinator/gateway/gateway-client.js";
import type { NotificationAgent } from "../../shared/os-notification.js";
import { createAgentSetupService } from "../agent-setup/agent-setup-service.js";
import { resolvePraxaAgentScopeId } from "../../shared/agents/entity-kind.js";
import { createBackgroundAutomationCleanup } from "./background-automation-cleanup.js";

interface Review { id: string; createdAt: number; agentId?: string; method: string; detail: string }
interface ReviewStore { schemaVersion: 1; accountScope: string; reviews: Review[] }
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
function record(value: unknown): Record<string, unknown> | undefined { return value != null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined; }

export async function createBackgroundAutomationRuntime(options: {
  readonly config: BackgroundAutomationConfig;
  readonly safeStorage: SecureStorageCodec;
  readonly onNotification?: (event: { agentId: string; runId: string; messageId: string; automationName: string; summary: string }, agent: NotificationAgent) => Promise<void>;
  readonly onStopRequested?: () => void;
}) {
  const initial = options.config;
  const settings = new SandSettingsStore(join(initial.dataDir, "settings.json"));
  const secretsPath = join(initial.userDataDir, SECRETS_FILENAME);
  const statusPath = backgroundAutomationStatusPath(initial.dataDir);
  const reviewPath = backgroundAutomationReviewPath(initial.dataDir);
  const lifetime = new AbortController();
  const cleanup = createBackgroundAutomationCleanup();
  let stopping = false, ready = false, connected = false;
  let tickInFlight: Promise<void> | undefined;
  let completedChecks = 0, pendingReviewCount = 0;
  let state: BackgroundAutomationState = "starting", detail = "Authenticating the saved account for background monitoring.";
  const assertAccount = async (): Promise<void> => {
    lifetime.signal.throwIfAborted();
    const config = await readBackgroundAutomationConfig(initial.dataDir);
    if (config?.enabled !== true || config.revision !== initial.revision || config.accountScope !== initial.accountScope || settings.getMcpCustomInstructionsAccountScope() !== initial.accountScope) throw new Error("Background monitoring stopped or changed account.");
  };
  const environment = readPraxaEnvironment({ ...(initial.envFile == null ? {} : { PRAXA_ENV_FILE: initial.envFile }), ...(initial.apiOrigin == null ? {} : { PRAXA_API_ORIGIN: initial.apiOrigin }) });
  const secrets = new DesktopSecretStore({ filePath: secretsPath, safeStorage: options.safeStorage, isPackaged: true });
  const auth = new SandPraxaAuthService({ secrets, sessionLockPath: secretsPath, env: environment, openExternal: () => { throw new Error("Sign in using the Praxa desktop app."); } });
  const authenticate = async () => {
    await assertAccount();
    const status = await auth.getStatus();
    await assertAccount();
    if (status.kind !== "logged-in" || typeof status.authId !== "string" || hash(status.authId) !== initial.accountScope) throw new Error("Open Praxa and sign in to the same account to resume background monitoring.");
  };
  const adapter = new PraxaConnectorAdapter({ apiOrigin: environment.PRAXA_API_ORIGIN, settingsStore: settings,
    getAccessToken: async request => { await authenticate(); const token = await auth.getValidAccessToken(request); await assertAccount(); return token; },
    // No native confirmation callback in this service. The existing backend
    // permission result remains authoritative and never receives an auto-ack.
  });
  const descriptor = createPersistedGatewayDescriptorStore({ filePath: join(initial.userDataDir, "gateway-descriptor.json"), codec: {
    isAvailable: () => options.safeStorage.isEncryptionAvailable(),
    encrypt: value => options.safeStorage.encryptString(value).toString("base64"),
    decrypt: value => options.safeStorage.decryptString(Buffer.from(value, "base64")),
  } });
  const saveStatus = async () => {
    const value: BackgroundAutomationStatus = { enabled: !stopping, state, detail, accountScope: initial.accountScope, pid: process.pid, heartbeatAt: Date.now(), pendingReviewCount, completedChecks,
      localTriggerStatuses: automations.getTriggerStatuses() };
    await mkdir(dirname(statusPath), { recursive: true, mode: 0o700 });
    const temporary = `${statusPath}.${process.pid}.${randomUUID()}.tmp`;
    await writeFile(temporary, `${JSON.stringify(value)}\n`, { mode: 0o600 }); await rename(temporary, statusPath);
  };
  const queueReview = async (method: string, args: unknown, reason: string) => {
    await assertAccount();
    await withAutomationFileLock(reviewPath, async () => {
      let current: ReviewStore = { schemaVersion: 1, accountScope: initial.accountScope, reviews: [] };
      try { const saved = JSON.parse(await readFile(reviewPath, "utf8")) as ReviewStore; if (saved.schemaVersion === 1 && saved.accountScope === initial.accountScope && Array.isArray(saved.reviews)) current = saved; } catch {}
      const row = record(args), agentId = typeof row?.agentId === "string" ? row.agentId : undefined;
      const id = hash(`${agentId ?? ""}\0${method}\0${reason}`).slice(0, 32);
      if (!current.reviews.some(review => review.id === id)) current.reviews.push({ id, createdAt: Date.now(), method, detail: reason, ...(agentId == null ? {} : { agentId }) });
      current.reviews = current.reviews.slice(-128); pendingReviewCount = current.reviews.length;
      await mkdir(dirname(reviewPath), { recursive: true, mode: 0o700 });
      const temporary = `${reviewPath}.${process.pid}.${randomUUID()}.tmp`;
      await writeFile(temporary, `${JSON.stringify(current)}\n`, { mode: 0o600 });
      await assertAccount(); await rename(temporary, reviewPath);
    });
    state = "needs-review"; detail = "A saved routine needs your approval. Open Praxa and continue in its chat; the action has not been approved or repeated.";
  };
  const gateway = new CoordinatorGatewayClient({ timing: createCoordinatorGatewayClientTiming(),
    resolveConnection: async () => {
      await authenticate();
      if (settings.getBoxRuntime() === "local-docker") {
        const raw = record(JSON.parse(await readFile(join(initial.dataDir, "local-docker-vm.json"), "utf8")));
        if (typeof raw?.token !== "string" || raw.token.length < 32) throw new Error("Start the local computer in Praxa before enabling background monitoring.");
        return { baseUrl: LOCAL_DOCKER_GATEWAY_URL, token: raw.token };
      }
      const connection = await descriptor.read(initial.accountScope);
      if (connection == null) throw new Error("Open Praxa to reconnect its computer before background monitoring can resume.");
      const url = new URL(connection.baseUrl);
      if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) throw new Error("The saved computer connection is not secure.");
      return connection;
    },
    onEvent: () => {},
    onTransportEvent: event => { connected = record(event)?.family === "transport-connected"; },
  });
  const agentSetup = createAgentSetupService({
    dataDir: initial.userDataDir,
    getAccountScope: () => settings.getMcpCustomInstructionsAccountScope(),
    resolveAgentScope: async agentId => {
      await assertAccount();
      const rows = await gateway.dispatchCommand("listAgents", {}); await assertAccount();
      const ownerAgentId = resolvePraxaAgentScopeId(agentId, rows);
      const actor = Array.isArray(rows) ? record(rows.find(row => record(row)?.id === agentId)) : undefined;
      if (ownerAgentId == null && (actor?.entityKind !== "chat" || actor.isGroup === true || actor.isSharedRoom === true || actor.remoteRoom != null)) throw new Error("Connected-app actions require an individual agent or general chat.");
      const owner = Array.isArray(rows) ? rows.find(row => record(row)?.id === ownerAgentId) : undefined;
      return ownerAgentId == null ? null : { agentId, ownerAgentId, requiresSetup: record(owner)?.entityKind === "agent" };
    },
    connectors: { getAccountInventory: () => adapter.getAccountInventory(), authenticateServer: async () => { throw new Error("Connect accounts using the Praxa desktop app."); } },
  });
  const dispatch = async (method: string, args: unknown): Promise<unknown> => {
    const terminal = await cleanup.dispatch(method, args);
    if (terminal.handled) return terminal.value;
    if (["finishRoutedAutomationRun", "finishRoutedTimelineEventWake", "cancelOpenAIComputerCall"].includes(method)) throw new Error("This background process does not own the routine, conversation update, or computer call being stopped.");
    await assertAccount();
    if (method === "executeCalendar") throw new Error("Built-in Calendar requires Praxa to stay open and signed in. No Calendar change was made by this background worker.");
    if (method === "executeContentStudio") throw new Error("Studio generation and publishing require the Praxa desktop app to stay open, awake, and signed in. Open the app to continue this Studio routine; no media job or post was submitted by the background worker.");
    if (method === "listRoutedMcpTools") {
      const request = record(args);
      if (typeof request?.agentId !== "string" || request.accountScope !== initial.accountScope) throw new Error("Agent account context is required for connected-app discovery.");
      const tools = await adapter.listRoutedTools(); await assertAccount();
      return agentSetup.filterTools(request.agentId, tools);
    }
    if (method === "executeRoutedMcpTool") {
      const request = record(args);
      if (typeof request?.agentId !== "string" || typeof request.providerIdentifier !== "string" || request.accountScope !== initial.accountScope) throw new Error("Agent account context is required for connected-app actions.");
      await agentSetup.assertToolAccess(request.agentId, request.providerIdentifier); await assertAccount();
      const result = await adapter.executeRoutedTool(args as Parameters<typeof adapter.executeRoutedTool>[0]);
      if (result.connectorApproval != null) await queueReview(method, args, "A connected-app action requires user approval in Praxa.");
      return result;
    }
    if (["approveOpenAIComputerSafetyChecks", "executeLocalDesktopComputerCall"].includes(method)) {
      await queueReview(method, args, "Computer control requires interactive approval in Praxa.");
      throw new Error("This computer action needs interactive review. Open Praxa and continue in the chat; background monitoring cannot approve or control the local desktop.");
    }
    if (["cancelOpenAIComputerSafetyChecks", "cancelLocalDesktopComputerCall", "releaseLocalDesktopComputerSession", "resolveComposerContextReference"].includes(method)) return null;
    if (method === "beginRoutedAutomationRun") {
      const admitted = await gateway.request(method, args);
      const token = record(admitted.result)?.runToken;
      if (typeof token === "string") cleanup.retainRun(token, admitted.connection);
      return admitted.result;
    }
    if (method === "takeRoutedTimelineEventWakes") {
      const claimed = await gateway.request(method, args);
      if (Array.isArray(claimed.result)) for (const wake of claimed.result) {
        const token = record(wake)?.runToken;
        if (typeof token === "string") cleanup.retainTimelineWake(token, claimed.connection);
      }
      return claimed.result;
    }
    if (method === "executeOpenAIComputerCall") {
      const connection = await gateway.resolveConnection();
      cleanup.retainComputerCall(args, connection);
      try { return await gateway.dispatchCommand(method, args, { requiredBaseUrl: connection.baseUrl }); }
      finally { cleanup.forgetComputerCall(args); }
    }
    return gateway.dispatchCommand(method, args);
  };
  const router = createCoordinatorInferenceRouter({ dataDir: initial.dataDir, dispatchRemote: dispatch, postEvent: () => {}, onAutomationResponse: async response => {
    if (options.onNotification == null) return;
    await assertAccount();
    const rows = await gateway.dispatchCommand("listAgents", {});
    const agent = Array.isArray(rows) ? rows.find(row => record(row)?.id === response.agentId) : undefined;
    if (typeof record(agent)?.name !== "string" || typeof record(agent)?.notifyOnUpdatesEnabled !== "boolean") return;
    await assertAccount(); await options.onNotification(response, agent as NotificationAgent);
  } });
  const automations = createCoordinatorLocalAutomations({ dataDir: initial.dataDir, dispatchRemote: dispatch, runAutomation: router.runAutomation, runTimelineEvent: router.runTimelineEvent,
    isAgentBusy: router.isAgentBusy, getBusyAgentIds: router.getBusyAgentIds, getAccountScope: () => settings.getMcpCustomInstructionsAccountScope(), isReady: () => ready && connected, runnerMode: "background" });
  const tick = (): Promise<void> => {
    if (tickInFlight != null) return tickInFlight;
    const work = (async () => {
      if (stopping) return;
      try {
        await authenticate(); ready = true; automations.setPaused(false);
        await automations.tick(); completedChecks++;
        if (pendingReviewCount > 0) { state = "needs-review"; detail = "A saved routine needs your approval. Open Praxa and continue in its chat."; }
        else if (!connected) { state = "waiting"; detail = "Waiting for the saved computer to reconnect. Keep the computer awake and its runtime available."; }
        else if (!automations.isRunning()) { state = "waiting"; detail = "Another process holds the exclusive automation claim. Monitoring has not claimed any work; it will never steal a live claim."; }
        else { state = "running"; detail = "Saved schedules and connected email/calendar triggers are monitored while Praxa is closed. Approval-required actions wait for the app."; }
      } catch {
        ready = false; automations.setPaused(true); state = "blocked";
        detail = "Background monitoring is waiting for the saved account, unlocked keychain, or computer connection. Open Praxa to reconnect.";
      }
      await saveStatus();
    })();
    tickInFlight = work.finally(() => { tickInFlight = undefined; });
    return tickInFlight;
  };
  // Restore pending review count, without importing any secret execution envelope.
  try { const saved = JSON.parse(await readFile(reviewPath, "utf8")) as ReviewStore; if (saved.accountScope === initial.accountScope && Array.isArray(saved.reviews)) pendingReviewCount = saved.reviews.length; } catch {}
  await saveStatus(); gateway.start();
  const timer = setInterval(() => {
    void readBackgroundAutomationConfig(initial.dataDir).then(config => {
      if (config?.enabled !== true || config.revision !== initial.revision || config.accountScope !== initial.accountScope || settings.getMcpCustomInstructionsAccountScope() !== initial.accountScope) options.onStopRequested?.();
      else void tick().catch(() => undefined);
    }).catch(() => options.onStopRequested?.());
  }, BACKGROUND_AUTOMATION_HEARTBEAT_MS);
  void tick().catch(() => undefined);
  return {
    async shutdown(): Promise<void> {
      if (stopping) return;
      stopping = true; ready = false; clearInterval(timer); lifetime.abort();
      router.dispose(); agentSetup.dispose(); adapter.dispose(); auth.dispose();
      await automations.stop(); await tickInFlight?.catch(() => undefined);
      gateway.close();
      state = "disabled"; detail = "Background monitoring stopped."; await saveStatus();
    },
    tick,
  };
}
