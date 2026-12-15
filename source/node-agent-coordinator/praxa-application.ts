import { createAccountBoundPraxaClient, readPraxaAgentConfiguration, type PraxaDesktopSession } from "../shared/node/praxa-agent-client.js";
import { SandSettingsStore } from "../shared/node/settings/sand-settings-store.js";
import { createPraxaComputerAdapter } from "../electron-main/box/praxa-computer.js";
import { createPraxaCatalog, type PraxaCatalog } from "./praxa-catalog.js";
import { createPraxaPlatformCatalog } from "./praxa-platform-catalog.js";
import { createPraxaTranscript } from "./praxa-transcript.js";
import { createPraxaTranscriptPresentations } from "./praxa-transcript-presentation.js";
import { createPraxaWorkspace } from "./praxa-workspace.js";
import { createPraxaDesktopImporter, type PraxaDesktopCapture } from "./praxa-migration.js";
import { createPraxaHostPreferences } from "./praxa-host-preferences.js";
import { createPraxaRoutines } from "./praxa-routines.js";
import { createPraxaPlatformRoutines } from "./praxa-platform-routines.js";
import { combinePraxaRoutineHarnesses } from "./praxa-routine-harnesses.js";
import { createPraxaConnections } from "./praxa-connections.js";
import { readPraxaSelectedAccountId } from "./praxa-selected-account.js";
import { praxaHumanComputerArgs } from "./praxa-human-computer-context.js";
import { createPraxaSkills } from "./praxa-skills.js";
import { createPraxaApprovals } from "./praxa-approvals.js";
import { createPraxaPlatformApprovals } from "./praxa-platform-approvals.js";
import { createPraxaGenUiActions } from "./praxa-genui-actions.js";
import { join } from "node:path";
import { createPraxaRuntimePrewarm } from "./praxa-runtime-prewarm.js";

type DispatchResult = { handled: boolean; value?: unknown };
const computerMethods = new Set(["getPraxaComputerStatus", "wakePraxaComputer", "executePraxaComputerAction", "getPraxaComputerOperation",
  "reconcilePraxaComputerOperation", "getPraxaComputerFrame", "takePraxaComputerControl", "inputPraxaComputer", "resumePraxaComputer", "navigatePraxaComputer"]);

export async function createPraxaApplication(options: {
  readonly dataDir: string;
  readonly getSession: () => Promise<PraxaDesktopSession>;
  readonly capture: () => Promise<PraxaDesktopCapture>;
  readonly postEvent: (family: string, payload: unknown) => void;
  readonly onRoster: (rows: readonly unknown[]) => void;
  readonly signal: AbortSignal;
}) {
  const session = await options.getSession();
  const settings = new SandSettingsStore(join(options.dataDir, "settings.json"));
  const initialConfiguration = readPraxaAgentConfiguration(process.env, settings.getPraxaAgentConfiguration());
  let closed = false;
  const assertCurrent = () => {
    options.signal.throwIfAborted();
    const currentConfiguration = readPraxaAgentConfiguration(process.env, settings.getPraxaAgentConfiguration());
    if (closed || settings.getMcpCustomInstructionsAccountScope() !== session.accountScope || settings.getBoxRuntime() !== "e2b"
      || currentConfiguration?.apiUrl !== initialConfiguration?.apiUrl || currentConfiguration?.productId !== initialConfiguration?.productId) {
      throw new Error("The signed-in Praxa account or Computer changed.");
    }
  };
  const assertBoundSession = async () => {
    assertCurrent();
    const current = await options.getSession();
    assertCurrent();
    if (current.userId !== session.userId || current.accountScope !== session.accountScope || current.epoch !== session.epoch
      || current.apiUrl !== session.apiUrl || current.productId !== session.productId) throw new Error("The signed-in Praxa account, API, product or session generation changed.");
  };
  assertCurrent();
  const boundClient = createAccountBoundPraxaClient({ session, getSession: options.getSession, assertCurrent });
  const platformCatalog = createPraxaPlatformCatalog(boundClient), client = platformCatalog.client;
  const prewarm = createPraxaRuntimePrewarm({ prepare: signal => client.platform.runtime.prepare({ signal }), assertCurrent, signal: options.signal });
  prewarm.request();
  const importer = createPraxaDesktopImporter({ enabled: false, client: boundClient, session, dataDir: options.dataDir, capture: options.capture, assertCurrent, assertBoundSession,
    signal: options.signal, postEvent: options.postEvent, onAcknowledged: async (imported, signal) => { await catalog.adoptImports(imported, signal); } });
  const catalog: PraxaCatalog = createPraxaCatalog({ client, postEvent: options.postEvent, assertCurrent, onRoster: options.onRoster, ...importer.initialProjection });
  const presentations = createPraxaTranscriptPresentations({ dataDir: options.dataDir, session, assertCurrent });
  const transcript = createPraxaTranscript({ client, platform: client.platform, platformBaseUrl: session.apiUrl, isPlatformConversation: platformCatalog.isPlatform,
    getSelectedAccountId: (address, signal) => readPraxaSelectedAccountId({ client, address, signal, assertCurrent }),
    presentations, resolveConversation: catalog.resolveConversation, postEvent: options.postEvent, assertCurrent,
    onAssistantMessage: catalog.noteAssistantMessage, onConversationViewed: catalog.noteConversationViewed,
    onBusyChange: (agentId, activity) => catalog.setActivity(agentId, activity) });
  const computer = createPraxaComputerAdapter({ getClient: userId => {
    assertCurrent(); if (userId !== session.userId) throw new Error("This Computer belongs to another account."); return client;
  }, getSession: () => {
    try { assertCurrent(); return session; } catch { return undefined; }
  } });
  const workspace = createPraxaWorkspace({ client, computerAdapter: computer, resolveConversation: catalog.resolveConversation,
    isPlatformConversation: platformCatalog.isPlatform, assertCurrent });
  const preferences = createPraxaHostPreferences(settings, catalog.canonicalId);
  try { await catalog.refresh(options.signal); }
  catch (error) { prewarm.dispose(); importer.dispose(); workspace.dispose(); transcript.dispose(); catalog.dispose(); throw error; }
  const routineOptions = { resolveConversation: catalog.resolveConversation, getRoster: catalog.getRoster, assertCurrent, postEvent: options.postEvent };
  const routines = combinePraxaRoutineHarnesses(
    createPraxaPlatformRoutines({ ...routineOptions, client: client.platform, isPlatform: platformCatalog.isPlatform }),
    createPraxaRoutines({ ...routineOptions, client }));
  const connections = createPraxaConnections({ client, resolveConversation: catalog.resolveConversation, assertCurrent });
  const approvals = createPraxaApprovals({ client, productId: session.productId, resolveConversation: catalog.resolveConversation, assertCurrent });
  const platformApprovals = createPraxaPlatformApprovals({ client: client.platform, userId: session.userId, productId: session.productId,
    resolveConversation: catalog.resolveConversation, isPlatform: platformCatalog.isPlatform, assertCurrent });
  const genUiActions = createPraxaGenUiActions({ client, productId: session.productId,
    resolveConversation: catalog.resolveConversation, readSurface: transcript.getCurrentGenUiSurface, assertCurrent });
  const skills = createPraxaSkills({ client, userId: session.userId, assertCurrent,
    resolveContext: async (id, signal) => {
      assertCurrent(); signal?.throwIfAborted();
      const canonical = catalog.canonicalId(id);
      const row = catalog.getRoster().find(candidate => candidate.id === canonical);
      if (!row || row.productId !== undefined && row.productId !== session.productId) throw new Error("Choose a current agent or chat in this workspace.");
      // Reading recipes must not allocate a DM or change the selected conversation.
      return { productId: session.productId,
        ...(typeof row.conversationId === "string" ? { conversationId: row.conversationId } : {}) };
    },
  });
  let paused = false;
  let refreshing = false;
  const refreshCatalog = () => {
    if (closed || paused || refreshing || options.signal.aborted) return;
    refreshing = true;
    void catalog.refresh(options.signal).catch(() => undefined).finally(() => { refreshing = false; });
  };
  const catalogTimer = setInterval(refreshCatalog, 15_000);
  catalogTimer.unref();
  async function dispatch(method: string, raw: unknown, signal: AbortSignal, fromMain = false): Promise<DispatchResult> {
    assertCurrent();
    signal.throwIfAborted();
    if (closed) throw new Error("The Praxa workspace was closed.");
    if (fromMain && method === "resolvePraxaConversationContext") {
      const request = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
      if (typeof request.agentId !== "string") throw new Error("Choose a chat in this account.");
      const address = await catalog.resolveConversation(request.agentId, signal);
      assertCurrent(); signal.throwIfAborted();
      return { handled: true, value: { conversationId: address.conversationId, productId: address.productId } };
    }
    if (method === "getPraxaDesktopImportStatus" || method === "getPraxaDesktopImportAliases" || method === "retryPraxaDesktopImport") {
      await assertBoundSession(); signal.throwIfAborted();
      return { handled: true, value: method === "getPraxaDesktopImportStatus" ? importer.getStatus()
        : method === "getPraxaDesktopImportAliases" ? importer.getAliases() : await importer.retry(signal) };
    }
    if (fromMain && method === "cancelPrompt") {
      const args = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
      if (args.accountScope !== session.accountScope) throw new Error("The document revocation belongs to a different account.");
    }
    if (computerMethods.has(method)) return { handled: true, value: await computer.dispatch(method,
      await praxaHumanComputerArgs(raw, platformCatalog.isPlatform, signal), signal) };
    if (method === "setConversationVisible") {
      const request = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
      catalog.setConversationVisible(typeof request.id === "string" ? request.id : "", request.isVisible === true);
      if (request.isVisible === true && !paused) prewarm.request();
      return { handled: true, value: undefined };
    }
    const resultAction = await genUiActions.dispatch(method, raw, signal);
    if (resultAction.handled) return resultAction;
    const platformDecision = await platformApprovals.dispatch(method, raw, signal);
    if (platformDecision.handled) return platformDecision;
    const decisions = await approvals.dispatch(method, raw, signal);
    if (decisions.handled) return decisions;
    const accounts = await connections.dispatch(method, raw, signal);
    if (accounts.handled) return accounts;
    const recipes = await skills.dispatch(method, raw, signal);
    if (recipes.handled) return recipes;
    const files = await workspace.dispatch(method, raw, signal);
    if (files.handled) return files;
    const messages = await transcript.dispatch(method, raw, signal);
    if (messages.handled) return messages;
    const resources = await catalog.dispatch(method, raw, signal);
    if (resources.handled) return resources;
    const routine = await routines.dispatch(method, raw, signal);
    if (routine.handled) return routine;
    const preference = preferences.dispatch(method, raw);
    if (preference.handled) return preference;
    if (method === "getHostStatus") return { handled: true, value: { runtime: "praxa", agents: catalog.getRoster(), desktopImport: importer.getStatus() } };
    if (["setWindowFocused", "setGatewayPaused"].includes(method)) {
      const request = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
      if (method === "setWindowFocused") catalog.setWindowFocused(request.isFocused === true);
      if (method === "setGatewayPaused") paused = request.paused === true;
      if (!paused) refreshCatalog();
      if (paused) prewarm.suspend();
      else if (method === "setGatewayPaused" || request.isFocused === true) prewarm.request();
      return { handled: true, value: undefined };
    }
    if (method === "isAgentNetworkEnabled" || method === "isEgressTunnelAvailable") return { handled: true, value: true };
    return { handled: false };
  }
  // Cloud catalog readiness is independent of any retained Docker source read.
  importer.start();
  return { session, dispatch, roster: () => catalog.getRoster(), dispose() {
    if (closed) return; closed = true; prewarm.dispose(); clearInterval(catalogTimer); importer.dispose(); genUiActions.dispose(); platformApprovals.dispose(); approvals.dispose(); connections.dispose(); skills.dispose(); routines.dispose(); workspace.dispose(); transcript.dispose(); catalog.dispose();
  } };
}
