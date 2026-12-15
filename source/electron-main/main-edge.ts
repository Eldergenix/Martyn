import { isSandAgentModelSelection, resolveComputerUseModelSelection } from "../shared/agents/sand-agent-model.js";
import { normalizeSandAutoReviewInstructions } from "../shared/sand-auto-review-instructions.js";
import { isSandLocalToolAction, normalizeSandLocalToolPermission, type SandLocalToolPermission } from "../shared/local-tool-permission.js";
import { isSandThemePreference } from "../shared/desktop.js";
import { isSandUpdateTrack } from "../shared/update-track.js";
import { isValidIanaTimeZone } from "../shared/timezone.js";
import { sandWebauthnProxyMirroredEnablement } from "../shared/webauthn-proxy-availability.js";
import { reportDesktopEdgeFailure } from "./desktop-edge-failures.js";
import { isSandInferenceProvider } from "../shared/inference-router.js";
import { OPENAI_MODEL_ID, isInferenceModelId, normalizeInferenceProviderModels } from "../shared/inference-provider-models.js";
import { inferenceModelConfigurations, inferenceEnvironmentCredentialStatus } from "../shared/node/inference-provider-settings.js";
import { getLocalInferenceCliStatus } from "../shared/node/inference-router-local.js";
import { isSandBoxRuntime } from "../shared/box-runtime.js";
import { getLocalDockerStatus, startLocalDockerBox, stopLocalDockerBox } from "./box/local-docker-host-connector.js";
import { readPraxaAgentConfiguration } from "../shared/node/praxa-agent-client.js";
import { normalizePraxaAgentConfiguration, type PraxaAgentConfiguration } from "../shared/praxa-agent-configuration.js";
import { preserveLegacyDesktopOwner } from "../shared/node/praxa-desktop-owner.js";
import type { SandSettingsStore } from "../shared/node/settings/sand-settings-store.js";
import { createLocalPermissionPolicy, LocalPermissionPolicyError } from "./local-permission-policy.js";

export const MAIN_EDGE_UNSERVED = "main/unserved-method";
export const MAIN_EDGE_UPDATE_UNAVAILABLE = "main/update-unavailable";
export const MAIN_EDGE_THEME_UNAVAILABLE = "main/theme-unavailable";
export const MAIN_EDGE_EGRESS_TUNNEL_UNAVAILABLE = "main/egress-tunnel-unavailable";

type UnknownRecord = Record<string, unknown>;
type Handler = (request: UnknownRecord) => unknown;
type HandlerMap = Record<string, Handler>;
export type ServedMainEdgeHandlerMap = Record<string, {
  readonly trust: "appWindow";
  readonly run: (request: UnknownRecord, sender?: unknown) => unknown;
}>;

export class EdgeCallFailure extends Error {
  readonly code: string;
  readonly detail: string;
  constructor(args: { readonly code: string; readonly detail: string }) { super(`${args.code}: ${args.detail}`); this.name = "EdgeCallFailure"; this.code = args.code; this.detail = args.detail; }
}
export class SandHostSettingsUnreachableError extends Error {}

export interface MainEdgeDeps {
  readonly readLiveUpdateService: () => UnknownRecord | null;
  readonly readThemeController: () => UnknownRecord | null;
  readonly readEgressTunnelController: () => UnknownRecord | null;
  readonly settingsStore: UnknownRecord;
  readonly agentPrefsStore: UnknownRecord;
  readonly boxToggleStore: UnknownRecord;
  readonly onboardingSeen: UnknownRecord;
  readonly shell: UnknownRecord;
  readonly boxRecovery: UnknownRecord;
  readonly windowChrome: UnknownRecord;
  readonly avatarImages: UnknownRecord;
  readonly attachments: UnknownRecord;
  readonly cursorAccount: UnknownRecord;
  readonly experiments: UnknownRecord;
  readonly syncHostSettingsToBox: (settings: UnknownRecord) => Promise<UnknownRecord | null>;
  readonly readHostSettingsFromBox: () => Promise<UnknownRecord>;
  readonly recordLocalToolApproval: (approval: { id: string; action: string; target: string }) => Promise<void>;
  readonly clearLocalToolApprovals: () => Promise<void>;
  readonly getComputerUseModelOverride: () => unknown;
  readonly fetchAvailableModels: () => unknown;
  readonly emitEgressTunnelChanged: (enabled: boolean) => void;
  readonly emitWebauthnProxyChanged: (enabled: boolean) => void;
  readonly ensureTranscriptionManager: () => Promise<UnknownRecord>;
  readonly platform: NodeJS.Platform;
  readonly env?: NodeJS.ProcessEnv;
  readonly delay?: (milliseconds: number) => Promise<void>;
  readonly detectTimeZone?: () => string | null | undefined;
  readonly getPermissionPolicyContext?: () => { readonly accountScope: string | null; readonly generation: number | null; readonly runtimeGeneration?: number | null; readonly departing: boolean };
}

function invariant(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
function invoke(target: UnknownRecord, method: string, ...args: unknown[]): unknown { const fn = target[method]; invariant(typeof fn === "function", `Missing main-edge dependency method ${method}.`); return Reflect.apply(fn, target, args); }
function req(value: unknown): UnknownRecord { return typeof value === "object" && value != null && !Array.isArray(value) ? value as UnknownRecord : {}; }
function detectTimeZone(): string | null { const value = Intl.DateTimeFormat().resolvedOptions().timeZone; return value.length > 0 ? value : null; }
const sleep = (milliseconds: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, milliseconds));

export function createMainEdgeTrust() { return { appWindow: { kind: "require" as const, test: (sender: { isAppWindowTopFrame?: boolean }) => sender.isAppWindowTopFrame === true, denial: "The main edge is only accessible from the Sand app window's top frame." } }; }
export const unserved = (): never => { throw new EdgeCallFailure({ code: MAIN_EDGE_UNSERVED, detail: "This method still rides its hand-wired preload channel." }); };
function required(read: () => UnknownRecord | null, code: string, detail: string): UnknownRecord { const value = read(); if (value == null) throw new EdgeCallFailure({ code, detail }); return value; }
function updateService(deps: MainEdgeDeps) { return required(deps.readLiveUpdateService, MAIN_EDGE_UPDATE_UNAVAILABLE, "The update service is not running."); }
function themeController(deps: MainEdgeDeps) { return required(deps.readThemeController, MAIN_EDGE_THEME_UNAVAILABLE, "The theme controller is not running."); }
function egressController(deps: MainEdgeDeps) { return required(deps.readEgressTunnelController, MAIN_EDGE_EGRESS_TUNNEL_UNAVAILABLE, "The egress tunnel controller is not running."); }
async function echo(deps: MainEdgeDeps, field: string, value: unknown, label: string): Promise<unknown> { const result = await deps.syncHostSettingsToBox({ [field]: value }); if (result == null) throw new SandHostSettingsUnreachableError(`Couldn't reach the computer to save ${label}.`); return result[field] ?? null; }
function computerUseModel(deps: MainEdgeDeps): unknown { const stored = invoke(deps.agentPrefsStore, "getComputerUseModel"); const override = deps.getComputerUseModelOverride(); return resolveComputerUseModelSelection({ ...(isSandAgentModelSelection(stored) ? { storedModel: stored } : {}), ...(isSandAgentModelSelection(override) ? { overrideModel: override } : {}) }) ?? null; }
function parseAgentModel(value: unknown, requireNonWhitespaceId: boolean): { modelId: string; maxMode: boolean; parameters: { id: string; value: string }[] } | null {
  if (typeof value !== "object" || value == null || Array.isArray(value)) return null;
  const record = value as UnknownRecord;
  if (typeof record.modelId !== "string" || record.modelId.length === 0 || (requireNonWhitespaceId && record.modelId.trim().length === 0) || typeof record.maxMode !== "boolean" || !Array.isArray(record.parameters)) return null;
  const parameters: { id: string; value: string }[] = [];
  for (const raw of record.parameters) { if (typeof raw !== "object" || raw == null || Array.isArray(raw)) return null; const parameter = raw as UnknownRecord; if (typeof parameter.id !== "string" || parameter.id.length === 0 || typeof parameter.value !== "string") return null; parameters.push({ id: parameter.id, value: parameter.value }); }
  return { modelId: record.modelId, maxMode: record.maxMode, parameters };
}

function storedPraxaConfiguration(deps: MainEdgeDeps): PraxaAgentConfiguration | undefined {
  const method = deps.settingsStore.getPraxaAgentConfiguration;
  return typeof method === "function" ? Reflect.apply(method, deps.settingsStore, []) as PraxaAgentConfiguration | undefined : undefined;
}
async function boxRuntimeState(deps: MainEdgeDeps): Promise<UnknownRecord> {
  const mode = invoke(deps.settingsStore, "getBoxRuntime");
  invariant(isSandBoxRuntime(mode), "Unknown box runtime.");
  const configuration = readPraxaAgentConfiguration(deps.env, storedPraxaConfiguration(deps));
  const status = mode === "local-docker"
    ? await getLocalDockerStatus(String(Reflect.get(deps.settingsStore, "settingsPath")))
    : mode === "e2b" ? { available: configuration !== undefined, ready: false, managedBy: "praxa-agent-api",
      detail: configuration ? "Uses this Praxa account's shared E2B Computer. Sign in to connect." : "Configure the Praxa Agent API used by the mobile app." } : null;
  return { mode, configured: configuration !== undefined, configuration: configuration ?? null, status };
}
async function changeBoxRuntime(deps: MainEdgeDeps, raw: UnknownRecord): Promise<UnknownRecord> {
  const request = req(raw);
  const mode = request.mode;
  invariant(isSandBoxRuntime(mode), "Unknown box runtime.");
  invoke(deps.settingsStore, "assertBoxRuntime", mode);
  const previousMode = invoke(deps.settingsStore, "getBoxRuntime");
  invariant(isSandBoxRuntime(previousMode), "Unknown previous box runtime.");
  const previousConfiguration = storedPraxaConfiguration(deps);
  const requestedConfiguration = request.configuration === undefined ? undefined : normalizePraxaAgentConfiguration(request.configuration);
  const effectiveConfiguration = readPraxaAgentConfiguration(deps.env, requestedConfiguration ?? previousConfiguration);
  invariant(mode !== "e2b" || effectiveConfiguration !== undefined, "Configure the same Praxa Agent API URL used by the mobile app before selecting E2B.");
  const settingsPath = String(Reflect.get(deps.settingsStore, "settingsPath"));
  preserveLegacyDesktopOwner(deps.settingsStore as unknown as SandSettingsStore);
  try {
    if (mode === "local-docker") await startLocalDockerBox(settingsPath);
    else if (mode === "remote" && previousMode === "local-docker") await stopLocalDockerBox();
    // E2B keeps the old local computer available for the account-bound, read-only import.
    if (requestedConfiguration) invoke(deps.settingsStore, "setPraxaAgentConfiguration", requestedConfiguration);
    invoke(deps.settingsStore, "setBoxRuntime", mode);
    await Promise.resolve(invoke(deps.boxRecovery, "restartCoordinator"));
  } catch (error) {
    if (requestedConfiguration) invoke(deps.settingsStore, "setPraxaAgentConfiguration", previousConfiguration);
    invoke(deps.settingsStore, "setBoxRuntime", previousMode);
    throw error;
  }
  return await boxRuntimeState(deps);
}

export function createMainEdgeHandlers(deps: MainEdgeDeps): HandlerMap {
  let runtimeChange: Promise<unknown> = Promise.resolve();
  const permissionPolicy = createLocalPermissionPolicy({
    getScope: () => {
      const runtime = invoke(deps.settingsStore, "getBoxRuntime");
      invariant(isSandBoxRuntime(runtime), "Unknown box runtime.");
      const storedScope = invoke(deps.settingsStore, "getMcpCustomInstructionsAccountScope") ?? null;
      invariant(storedScope === null || typeof storedScope === "string", "Unknown permission account.");
      const context = deps.getPermissionPolicyContext?.();
      const configuration = readPraxaAgentConfiguration(deps.env, storedPraxaConfiguration(deps));
      return {
        key: JSON.stringify([storedScope, context?.accountScope ?? null, context?.generation ?? null, context?.runtimeGeneration ?? null, context?.departing ?? false, runtime, configuration?.apiUrl, configuration?.productId]),
        accountScope: storedScope, runtime,
        departing: context?.departing === true || context !== undefined && context.accountScope !== storedScope,
      };
    },
    getChoice: () => invoke(deps.settingsStore, "getLocalToolPermissionChoice") as SandLocalToolPermission,
    getPermission: () => invoke(deps.settingsStore, "getLocalToolPermission") as SandLocalToolPermission,
    getCeiling: () => invoke(deps.settingsStore, "getLocalToolPermissionCeiling") as SandLocalToolPermission | undefined,
    setPermission: permission => { invoke(deps.settingsStore, "setLocalToolPermission", permission); },
    readHostSettings: deps.readHostSettingsFromBox,
    syncHostSettings: deps.syncHostSettingsToBox,
  });
  const permissionRequest = async <T,>(work: () => Promise<T>): Promise<T> => {
    try { return await work(); }
    catch (error) {
      if (error instanceof LocalPermissionPolicyError) throw new EdgeCallFailure({ code: error.code, detail: error.message });
      throw error;
    }
  };
  const handlers: HandlerMap = {
    getUpdateStatus: () => invoke(updateService(deps), "getStatus"),
    checkForUpdates: () => invoke(updateService(deps), "checkForUpdates", { trigger: "explicit" }),
    setUpdateTrack: (raw) => { const { track } = req(raw); const service = updateService(deps); return track === null ? invoke(service, "setTrackOverride", null) : isSandUpdateTrack(track) ? invoke(service, "setTrackOverride", track) : invoke(service, "getStatus"); },
    quitAndInstallUpdate: () => { invoke(updateService(deps), "quitAndInstall"); },
    setAutoUpdateWhenIdleOptIn: (raw) => invoke(updateService(deps), "setAutoUpdateWhenIdleOptIn", req(raw).enabled === true),

    getTimeZone: () => ({ detectedTimeZone: (deps.detectTimeZone ?? detectTimeZone)() ?? null, overrideTimeZone: invoke(deps.settingsStore, "getUserTimeZoneOverride") ?? null }),
    setTimeZoneOverride: (raw) => { const { timeZone } = req(raw); if (timeZone === null) invoke(deps.settingsStore, "setUserTimeZoneOverride", undefined); else if (typeof timeZone === "string" && isValidIanaTimeZone(timeZone)) invoke(deps.settingsStore, "setUserTimeZoneOverride", timeZone); const detected = (deps.detectTimeZone ?? detectTimeZone)(); void deps.syncHostSettingsToBox({ ...(detected == null ? {} : { userTimeZone: detected }), userTimeZoneOverride: invoke(deps.settingsStore, "getUserTimeZoneOverride") ?? "" }); return { detectedTimeZone: (deps.detectTimeZone ?? detectTimeZone)() ?? null, overrideTimeZone: invoke(deps.settingsStore, "getUserTimeZoneOverride") ?? null }; },
    getAutoReviewInstructions: () => invoke(deps.settingsStore, "getAutoReviewInstructions"),
    setAutoReviewInstructions: async (raw) => { const value = req(raw).instructions; const instructions = typeof value === "object" && value != null && !Array.isArray(value) ? value as { isEnabled?: unknown; allowInstructions?: unknown; blockInstructions?: unknown } : undefined; const normalized = normalizeSandAutoReviewInstructions(instructions); invoke(deps.settingsStore, "setAutoReviewInstructions", normalized); try { await deps.syncHostSettingsToBox({ autoReviewInstructions: normalized }); } catch (error) { reportDesktopEdgeFailure("host-settings", "auto-review", error); } return invoke(deps.settingsStore, "getAutoReviewInstructions"); },
    getLocalToolPermission: () => invoke(deps.settingsStore, "getLocalToolPermission"),
    getLocalToolPermissionCeiling: () => invoke(deps.settingsStore, "getLocalToolPermissionCeiling") ?? null,
    getLocalToolPermissionPolicy: () => permissionRequest(() => permissionPolicy.read()),
    setLocalToolPermissionPolicy: raw => permissionRequest(() => {
      const { permission, expectedScopeId } = req(raw);
      if (typeof expectedScopeId !== "string" || expectedScopeId.length === 0) throw new LocalPermissionPolicyError("permission-policy-scope-required", "Refresh permissions before saving a local choice.");
      return permissionPolicy.set(permission, expectedScopeId);
    }),
    setLocalToolPermission: raw => permissionRequest(async () => {
      const result = await permissionPolicy.set(normalizeSandLocalToolPermission(req(raw).permission));
      if (result.runtime !== "e2b" && result.hostSync.status !== "confirmed") throw new LocalPermissionPolicyError("permission-policy-runtime-unconfirmed", "Your local permission was saved, but the host runtime did not confirm it. Refresh permission status before continuing.");
      return result.effectivePermission;
    }),
    recordLocalToolApproval: async (raw) => { const { approvalId, action, target } = req(raw); invariant(typeof approvalId === "string" && approvalId.length > 0 && isSandLocalToolAction(action) && typeof target === "string", "A local-tool approval needs its request id and action."); await deps.recordLocalToolApproval({ id: approvalId, action, target }); },
    clearLocalToolApprovals: async () => { await deps.clearLocalToolApprovals().catch((error: unknown) => reportDesktopEdgeFailure("local-tool-approvals", "clear", error)); },

    getThemeState: () => invoke(themeController(deps), "getState"),
    setThemePreference: (raw) => { const controller = themeController(deps); const preference = req(raw).preference; return isSandThemePreference(preference) ? invoke(controller, "setPreference", preference) : invoke(controller, "getState"); },
    getAgentDefaultModel: async () => { const settings = await deps.readHostSettingsFromBox(); invoke(deps.agentPrefsStore, "setAgentDefaultModel", settings.agentDefaultModel); return settings.agentDefaultModel ?? null; },
    setAgentDefaultModel: async (raw) => { const model = parseAgentModel(req(raw).model, false); if (model == null) return invoke(deps.agentPrefsStore, "getAgentDefaultModel") ?? null; const result = await deps.syncHostSettingsToBox({ agentDefaultModel: model }); if (result == null) throw new SandHostSettingsUnreachableError("Couldn't reach the computer to save the default model."); invoke(deps.agentPrefsStore, "setAgentDefaultModel", result.agentDefaultModel); return result.agentDefaultModel ?? null; },
    getComputerUseModel: () => computerUseModel(deps),
    setComputerUseModel: (raw) => { const requested = req(raw).model; const model = requested === null ? null : parseAgentModel(requested, true); if (requested === null || model != null) { invoke(deps.agentPrefsStore, "setComputerUseModel", model ?? undefined); void deps.syncHostSettingsToBox({ computerUseModel: invoke(deps.agentPrefsStore, "getComputerUseModel") ?? null }); } return computerUseModel(deps); },
    getHostPinnedAgents: async () => (await deps.readHostSettingsFromBox()).pinnedAgentIds ?? null,
    setHostPinnedAgents: (raw) => echo(deps, "pinnedAgentIds", req(raw).pinnedAgentIds, "pinned agents"),
    getHostSidebarSections: async () => (await deps.readHostSettingsFromBox()).sidebarSections ?? null,
    setHostSidebarSections: (raw) => echo(deps, "sidebarSections", req(raw).sections, "sidebar sections"),
    getAvailableModels: () => deps.fetchAvailableModels(),
    getInferenceRouter: async () => {
      const provider = invoke(deps.settingsStore, "getInferenceProvider");
      const models = normalizeInferenceProviderModels(invoke(deps.settingsStore, "getInferenceProviderModels"));
      return { provider: isSandInferenceProvider(provider) ? provider : "openai", models, effectiveModels: inferenceModelConfigurations(models), environmentCredentials: inferenceEnvironmentCredentialStatus(), usage: invoke(deps.settingsStore, "getInferenceRouterUsage") ?? null, local: getLocalInferenceCliStatus() };
    },
    setInferenceRouter: async (raw) => {
      const { provider, model } = req(raw);
      invariant(isSandInferenceProvider(provider), "Unknown inference provider.");
      const models = normalizeInferenceProviderModels(invoke(deps.settingsStore, "getInferenceProviderModels"));
      if (model !== undefined) {
        invariant(provider !== "cursor", "Cursor model preferences use the default model setting.");
        invariant(provider !== "openai" || model === null || model === OPENAI_MODEL_ID, `OpenAI uses ${OPENAI_MODEL_ID}. Its model is managed by the app.`);
        invariant(model === null || isInferenceModelId(model), "Enter a valid model ID (up to 200 characters, with no spaces).");
        if (model === null || provider === "openai") delete models[provider]; else models[provider] = model;
        invoke(deps.settingsStore, "setInferenceProviderModels", models);
      }
      invoke(deps.settingsStore, "setInferenceProvider", provider);
      const settings = await deps.syncHostSettingsToBox({ inferenceProvider: provider, inferenceProviderModels: models }).catch(() => null);
      return { provider, models, effectiveModels: inferenceModelConfigurations(models), environmentCredentials: inferenceEnvironmentCredentialStatus(), synced: settings != null, usage: invoke(deps.settingsStore, "getInferenceRouterUsage") ?? null, local: getLocalInferenceCliStatus() };
    },
    getBoxRuntime: async () => { await runtimeChange; return await boxRuntimeState(deps); },
    setBoxRuntime: (raw) => { const result = runtimeChange.then(() => changeBoxRuntime(deps, raw)); runtimeChange = result.then(() => undefined, () => undefined); return result; },

    getEgressTunnelEnabled: () => invoke(deps.boxToggleStore, "getEgressTunnelEnabled"),
    setEgressTunnelEnabled: (raw) => { const enabled = req(raw).enabled === true; invoke(deps.boxToggleStore, "setEgressTunnelEnabled", enabled); invoke(egressController(deps), "setEnabled", enabled); deps.emitEgressTunnelChanged(enabled); return enabled; },
    getEgressTunnelStatus: () => invoke(egressController(deps), "getStatus"),
    getWebauthnProxyEnabled: () => invoke(deps.boxToggleStore, "getWebauthnProxyEnabled"),
    setWebauthnProxyEnabled: async (raw) => { const enabled = req(raw).enabled === true; invoke(deps.boxToggleStore, "setWebauthnProxyEnabled", enabled); deps.emitWebauthnProxyChanged(enabled); const mirrored = sandWebauthnProxyMirroredEnablement(enabled, deps.platform); for (let attempt = 0; attempt < 3; attempt += 1) { const applied = await deps.syncHostSettingsToBox({ webauthnProxyEnabled: mirrored }); if (applied?.webauthnProxyEnabled === mirrored) break; await (deps.delay ?? sleep)(250 * (attempt + 1)); } return invoke(deps.boxToggleStore, "getWebauthnProxyEnabled"); },
    getOnboardingSeen: async () => await Promise.resolve(invoke(deps.onboardingSeen, "reconcile")) === true,
    setOnboardingSeen: (raw) => { const seen = req(raw).seen; if (typeof seen === "boolean") void Promise.resolve(invoke(deps.onboardingSeen, "apply", seen)); },

    openExternal: (raw) => invoke(deps.shell, "openExternalUrl", req(raw).url),
    openCloudAgent: async (raw) => { const bcId = typeof req(raw).bcId === "string" ? (req(raw).bcId as string).trim() : ""; if (bcId.length === 0) return; const base = process.env.SAND_CURSOR_WEBSITE_URL?.trim() || process.env.CURSOR_WEBSITE_URL?.trim() || "https://cursor.com"; await Promise.resolve(invoke(deps.shell, "openInSystemBrowser", new URL(`/agents/${encodeURIComponent(bcId)}`, base).toString())); },
    submitFeedback: (raw) => invoke(deps.shell, "submitFeedback", raw),
    markDeepLinksReady: () => { invoke(deps.shell, "markDeepLinksReady"); },
    getBoxMigrationStatus: () => invoke(deps.boxRecovery, "readBoxMigrationStatus"),
    forceReconnectGateway: () => { invoke(deps.boxRecovery, "restartCoordinator"); },
    forceRecreateComputer: () => invoke(deps.boxRecovery, "forceRecreateComputer"),
    updateComputer: async (raw) => { const { id } = req(raw); invariant(typeof id === "string", "A computer update names the agent by its string id."); const force = req(raw).force === true; const result = req(await Promise.resolve(invoke(deps.boxRecovery, "recreateComputer", { preserveData: true, force }))); if (result.status !== "dev-fallback") return result; await Promise.resolve(invoke(deps.boxRecovery, "updateForeverBox", { id, force })); return { status: "dev-fallback-finished" }; },

    getWindowState: () => invoke(deps.windowChrome, "getWindowState"), minimizeWindow: () => { invoke(deps.windowChrome, "minimize"); }, toggleMaximizeWindow: () => { invoke(deps.windowChrome, "toggleMaximize"); }, closeWindow: () => { invoke(deps.windowChrome, "close"); },
    setTitleBarOverlayTone: (raw) => { invoke(deps.windowChrome, "setTitleBarOverlayTone", req(raw).isOverlayTone === true); },
    setKeyboardShortcutCapture: (raw) => { invoke(deps.windowChrome, "setKeyboardShortcutCapture", req(raw).active === true); },
    resizeWindowWidth: (raw) => { const delta = req(raw).deltaWidth; return typeof delta === "number" && Number.isFinite(delta) && delta !== 0 ? invoke(deps.windowChrome, "resizeWidth", delta) : 0; },
    pickAvatarSource: () => invoke(deps.avatarImages, "pickSource"), pickAvatarFile: () => invoke(deps.avatarImages, "pickFile"), generateAgentAvatarImage: (raw) => invoke(deps.avatarImages, "generateImage", req(raw).description),
    resolveAttachmentMedia: (raw) => invoke(deps.attachments, "resolveMedia", req(raw).source), readAttachmentText: (raw) => invoke(deps.attachments, "readText", req(raw).path), readAttachmentBytes: (raw) => invoke(deps.attachments, "readBytes", req(raw).path, req(raw).maxBytes), stageAttachmentBytes: (raw) => invoke(deps.attachments, "stageBytes", req(raw).filename, req(raw).bytes), downloadAttachment: (raw) => invoke(deps.attachments, "download", req(raw).path, req(raw).suggestedName), commitStagedAttachments: (raw) => invoke(deps.attachments, "commitStaged", req(raw).paths, req(raw).filenames), discardStagedAttachment: (raw) => invoke(deps.attachments, "discardStaged", req(raw).path), getLinkMetadata: (raw) => invoke(deps.attachments, "getLinkMetadata", req(raw).url),
    getAccountOverview: () => invoke(deps.cursorAccount, "getAccountOverview"),
    updateAccountProfile: (raw) => invoke(deps.cursorAccount, "updateProfile", raw),
    manageAccountSubscription: () => invoke(deps.cursorAccount, "manageSubscription"),
    getAccountProfileActivity: (raw) => invoke(deps.cursorAccount, "getProfileActivity", raw),
    updateAccountProfileSharing: (raw) => invoke(deps.cursorAccount, "updateProfileSharing", raw),
    getAccountReferralInvitations: (raw) => invoke(deps.cursorAccount, "getReferralInvitations", req(raw).range),
    sendAccountReferralInvitations: (raw) => invoke(deps.cursorAccount, "sendReferralInvitations", raw),
    resendAccountReferralInvitation: (raw) => invoke(deps.cursorAccount, "resendReferralInvitation", raw),
    getCursorAuthStatus: () => invoke(deps.cursorAccount, "getAuthStatus"), loginCursor: () => invoke(deps.cursorAccount, "login"), cancelCursorLogin: () => invoke(deps.cursorAccount, "cancelLogin"), logoutCursor: () => invoke(deps.cursorAccount, "logout"), updateCursorAccountName: (raw) => invoke(deps.cursorAccount, "updateAccountName", req(raw).name), getCursorAvatar: () => invoke(deps.cursorAccount, "getAvatar"), getCursorWeeklyUsage: () => invoke(deps.cursorAccount, "getWeeklyUsage"), getCursorUsageSummary: () => invoke(deps.cursorAccount, "getUsageSummary"), getCursorPrReviewPreferences: () => invoke(deps.cursorAccount, "getPrReviewPreferences"), getCursorPrivacyModeEnabled: () => invoke(deps.cursorAccount, "getPrivacyModeEnabled"), getSandAccess: () => invoke(deps.cursorAccount, "getSandAccess"), getSandAccessFresh: () => invoke(deps.cursorAccount, "getSandAccessFresh"), invokeCursorDashboardAction: (raw) => invoke(deps.cursorAccount, "invokeDashboardAction", raw), cancelCursorSandTrial: () => invoke(deps.cursorAccount, "cancelTrial"),
    transcribeAudio: async (raw) => { const request = req(raw); const audio = request.audio instanceof Uint8Array ? request.audio : request.audio instanceof ArrayBuffer ? new Uint8Array(request.audio) : null; invariant(audio != null && audio.length > 0, "transcribeAudio requires non-empty audio bytes."); const mimeType = typeof request.mimeType === "string" && request.mimeType.length > 0 ? request.mimeType : "audio/webm"; const language = typeof request.language === "string" && request.language.length > 0 ? request.language : undefined; const manager = await deps.ensureTranscriptionManager(); return await Promise.resolve(invoke(manager, "transcribe", { audio, mimeType, ...(language === undefined ? {} : { language }) })); },
    getExperimentsSnapshot: async () => invoke(req(await Promise.resolve(invoke(deps.experiments, "ensureService"))), "getSnapshot"),
    applyFeatureFlagOverride: async (raw) => { const service = req(await Promise.resolve(invoke(deps.experiments, "ensureService"))); invoke(service, "applyFeatureFlagOverrideCommand", req(raw).command); },
    refreshFeatureFlags: async () => { const service = req(await Promise.resolve(invoke(deps.experiments, "ensureService"))); await Promise.resolve(invoke(service, "refreshNow")); },
    startRpcTraceWindow: async () => { const service = req(await Promise.resolve(invoke(deps.experiments, "ensureService"))); const snapshot = req(invoke(service, "getSnapshot")); if (snapshot.featureFlags == null || invoke(deps.experiments, "isTelemetryDisabled") === true) return false; return invoke(deps.experiments, "startRpcTraceWindow"); },
  };
  for (const name of ["getDesktopEnvironment", "getSidebarCollapsed", "setSidebarCollapsed", "reportAgentLoad", "reportAccessBlocked", "reportAgentsUnreachable", "reportRecoveryAction", "reportRebuildLifecycle", "reportReconciliation", "reportBoxVisibility", "reportSendLatency", "reportSendAck", "reportReactionAck", "reportRenderTtfr", "reportRenderStream", "reportVncSession", "reportVncLiveness", "reportOpenComputer", "reportUpdatePrompt", "reportSigninGate", "reportOnboardingStep", "reportClientFailure", "listSecrets", "revealSecret", "upsertSecrets", "removeSecrets", "getMcpState", "getEffectivePlugins", "getMcpCatalog", "getMcpTeamPopularity", "getMcpPluginLogo", "installEntry", "updatePluginInstall", "removeMcpServer", "uninstallPlugin", "authenticateMcpServer", "renameMcpAccount", "removeMcpAccount", "setMcpCustomInstructions", "listMcpServerTools", "toggleMcpToolDisabled"]) handlers[name] = unserved;
  return handlers;
}

/** Exact `edgeFamily()("appWindow", ...)` stamp applied by every emitted group. */
export function createMainEdgeServedHandlers(deps: MainEdgeDeps): ServedMainEdgeHandlerMap {
  const handlers = createMainEdgeHandlers(deps);
  return Object.fromEntries(
    Object.entries(handlers).map(([name, run]) => [name, { trust: "appWindow", run }]),
  );
}
