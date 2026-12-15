export interface CoordinatorTranscriptEntry {
  readonly id: string;
  readonly kind: string;
  readonly [key: string]: unknown;
}

export interface CoordinatorTranscriptWindowRequest {
  readonly id: string;
  readonly beforeSeq?: number;
  readonly limit?: number;
}

export interface CoordinatorTranscriptWindowResponse {
  readonly entries: readonly CoordinatorTranscriptEntry[];
  readonly nextBeforeSeq?: number;
  readonly threadCounts: Readonly<Record<string, number>>;
}

export interface CoordinatorAgentThreadRequest {
  readonly id: string;
  readonly rootId: string;
}

export interface CoordinatorAgentThreadResponse {
  readonly entries: readonly CoordinatorTranscriptEntry[];
}

export type CoordinatorLocalBridgeTransport = "cloudflare-tunnel" | "outbound";
export interface CoordinatorLocalBridgePermissions {
  readonly capabilities: readonly string[];
  readonly browserOrigins: readonly string[];
}
export interface CoordinatorLocalBridgeConnectRequest extends CoordinatorLocalBridgePermissions {
  readonly transport: CoordinatorLocalBridgeTransport;
  readonly backgroundEnabled: boolean;
}
export interface CoordinatorLocalBridgeStatus extends CoordinatorLocalBridgePermissions {
  readonly enabled: boolean;
  readonly connected: boolean;
  readonly state: "disconnected" | "connecting" | "online" | "offline" | "blocked";
  readonly detail: string;
  readonly deviceId?: string;
  readonly label?: string;
  readonly transport: CoordinatorLocalBridgeTransport;
  readonly backgroundEnabled: boolean;
  readonly folders: readonly { readonly id: string; readonly label: string }[];
  readonly cloudflaredAvailable: boolean;
}

/** The renderer receives labels and grant identifiers, never arbitrary filesystem paths. */
export function parseCoordinatorLocalBridgeStatus(value: unknown): CoordinatorLocalBridgeStatus | null {
  const text = (candidate: unknown, max: number) => typeof candidate === "string" && candidate.length <= max && !candidate.includes("\0");
  const strings = (candidate: unknown, max: number) => Array.isArray(candidate) && candidate.length <= max && candidate.every(item => text(item, 2_000));
  if (!isRecord(value) || typeof value.enabled !== "boolean" || typeof value.connected !== "boolean"
    || typeof value.state !== "string" || !["disconnected", "connecting", "online", "offline", "blocked"].includes(value.state)
    || !text(value.detail, 4_000) || !(value.deviceId === undefined || text(value.deviceId, 500))
    || !(value.label === undefined || text(value.label, 500))
    || typeof value.transport !== "string" || !["cloudflare-tunnel", "outbound"].includes(value.transport)
    || typeof value.backgroundEnabled !== "boolean" || typeof value.cloudflaredAvailable !== "boolean"
    || !strings(value.capabilities, 100) || !strings(value.browserOrigins, 100)
    || !Array.isArray(value.folders) || value.folders.length > 100
    || !value.folders.every(folder => isRecord(folder) && text(folder.id, 500) && folder.id !== "" && text(folder.label, 2_000))) return null;
  return value as unknown as CoordinatorLocalBridgeStatus;
}

export interface CoordinatorUserMessageEditStateRequest { readonly agentId: string }
export type CoordinatorUserMessageEditState =
  | { readonly supported: false; readonly provider: string; readonly reason: string }
  | { readonly supported: true; readonly provider: "openai"; readonly mode: "branch";
      readonly branchId: string; readonly historyToken: string;
      readonly source: { readonly messageId: string; readonly clientNonce: string; readonly inputVersion: string;
        readonly prompt: string; readonly richText?: string; readonly attachments: readonly [] } };
export interface CoordinatorEditUserMessageRequest {
  readonly agentId: string; readonly messageId: string; readonly expectedHistoryToken: string;
  readonly expectedSourceInputVersion: string; readonly clientNonce: string; readonly prompt: string;
  readonly richText: string | null; readonly attachmentPaths: readonly string[]; readonly attachmentNames: readonly string[];
}
export interface CoordinatorEditUserMessageResponse {
  readonly accepted: true; readonly provider: "openai"; readonly mode: "branch";
  readonly branchId: string; readonly previousBranchId: string;
  readonly originalMessageId: string; readonly messageId: string; readonly clientNonce: string;
}

const editId = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 500 && !value.includes("\0");
const editHash = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const editText = (value: unknown): value is string => typeof value === "string" && value.length <= 1_000_000;
export function parseCoordinatorUserMessageEditStateRequest(value: unknown): CoordinatorUserMessageEditStateRequest | null {
  return isRecord(value) && editId(value.agentId) && Object.keys(value).every(key => key === "agentId") ? { agentId: value.agentId } : null;
}
export function parseCoordinatorEditUserMessageRequest(value: unknown): CoordinatorEditUserMessageRequest | null {
  if (!isRecord(value) || !editId(value.agentId) || !editId(value.messageId) || !editId(value.clientNonce)
    || !editHash(value.expectedHistoryToken) || !editHash(value.expectedSourceInputVersion)
    || !editText(value.prompt) || !value.prompt.trim() || !(value.richText === null || editText(value.richText))
    || !Array.isArray(value.attachmentPaths) || value.attachmentPaths.length !== 0
    || !Array.isArray(value.attachmentNames) || value.attachmentNames.length !== 0
    || Object.keys(value).some(key => !["agentId", "messageId", "expectedHistoryToken", "expectedSourceInputVersion", "clientNonce", "prompt", "richText", "attachmentPaths", "attachmentNames"].includes(key))) return null;
  return { agentId: value.agentId, messageId: value.messageId, clientNonce: value.clientNonce,
    expectedHistoryToken: value.expectedHistoryToken, expectedSourceInputVersion: value.expectedSourceInputVersion,
    prompt: value.prompt, richText: value.richText, attachmentPaths: [], attachmentNames: [] };
}
export function parseCoordinatorUserMessageEditState(value: unknown): CoordinatorUserMessageEditState | null {
  if (!isRecord(value)) return null;
  if (value.supported === false) return editId(value.provider) && typeof value.reason === "string" && value.reason.length > 0 && value.reason.length <= 2_000
    && Object.keys(value).every(key => ["supported", "provider", "reason"].includes(key))
    ? { supported: false, provider: value.provider, reason: value.reason } : null;
  const source = value.source;
  if (value.supported !== true || value.provider !== "openai" || value.mode !== "branch" || !editId(value.branchId) || !editHash(value.historyToken)
    || !isRecord(source) || !editId(source.messageId) || !editId(source.clientNonce) || !editHash(source.inputVersion)
    || !editText(source.prompt) || !source.prompt.trim() || !(source.richText === undefined || editText(source.richText))
    || !Array.isArray(source.attachments) || source.attachments.length !== 0
    || Object.keys(source).some(key => !["messageId", "clientNonce", "inputVersion", "prompt", "richText", "attachments"].includes(key))
    || Object.keys(value).some(key => !["supported", "provider", "mode", "branchId", "historyToken", "source"].includes(key))) return null;
  return { supported: true, provider: "openai", mode: "branch", branchId: value.branchId, historyToken: value.historyToken,
    source: { messageId: source.messageId, clientNonce: source.clientNonce, inputVersion: source.inputVersion, prompt: source.prompt,
      ...(source.richText === undefined ? {} : { richText: source.richText }), attachments: [] } };
}
export function parseCoordinatorEditUserMessageResponse(value: unknown): CoordinatorEditUserMessageResponse | null {
  if (!isRecord(value) || value.accepted !== true || value.provider !== "openai" || value.mode !== "branch"
    || !editId(value.branchId) || !editId(value.previousBranchId) || value.branchId === value.previousBranchId
    || !editId(value.originalMessageId) || !editId(value.messageId) || value.originalMessageId === value.messageId || !editId(value.clientNonce)
    || Object.keys(value).some(key => !["accepted", "provider", "mode", "branchId", "previousBranchId", "originalMessageId", "messageId", "clientNonce"].includes(key))) return null;
  return { accepted: true, provider: "openai", mode: "branch", branchId: value.branchId, previousBranchId: value.previousBranchId,
    originalMessageId: value.originalMessageId, messageId: value.messageId, clientNonce: value.clientNonce };
}

/** A click identifies a saved surface; the coordinator supplies its authoritative action context. */
export interface CoordinatorGenUiActionRequest {
  readonly agentId: string;
  readonly surfaceId: string;
  readonly surfaceRevision: number;
  readonly actionId: string;
  readonly idempotencyKey: string;
}

export interface CoordinatorGenUiActionResponse {
  readonly status: "accepted" | "running" | "waiting_for_approval" | "waiting_for_device" | "waiting_for_provider"
    | "needs_reconciliation" | "completed" | "cancelled" | "failed" | "outcome_unknown";
  readonly operationId: string;
  readonly revision: number;
  readonly approvalId?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTranscriptEntry(value: unknown): value is CoordinatorTranscriptEntry {
  return isRecord(value) && typeof value.id === "string" && value.id.length > 0 && typeof value.kind === "string" && value.kind.length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function parseCoordinatorTranscriptWindowResponse(value: unknown): CoordinatorTranscriptWindowResponse | null {
  if (!isRecord(value) || !Array.isArray(value.entries) || !value.entries.every(isTranscriptEntry) || !isRecord(value.threadCounts)) return null;
  const threadCounts: Record<string, number> = {};
  for (const [rootId, count] of Object.entries(value.threadCounts)) {
    if (rootId.length === 0 || !isFiniteNumber(count)) return null;
    threadCounts[rootId] = count;
  }
  if (value.nextBeforeSeq !== undefined && !isFiniteNumber(value.nextBeforeSeq)) return null;
  return {
    entries: value.entries,
    ...(value.nextBeforeSeq === undefined ? {} : { nextBeforeSeq: value.nextBeforeSeq }),
    threadCounts,
  };
}

export function parseCoordinatorTranscriptWindowRequest(value: unknown): CoordinatorTranscriptWindowRequest | null {
  if (!isRecord(value)) return null;
  const id = value.id;
  const beforeSeq = value.beforeSeq;
  const limit = value.limit;
  if (typeof id !== "string" || id.length === 0) return null;
  if (beforeSeq !== undefined && (!isFiniteNumber(beforeSeq) || !Number.isInteger(beforeSeq))) return null;
  if (limit !== undefined && !isFiniteNumber(limit)) return null;
  return {
    id,
    ...(beforeSeq === undefined ? {} : { beforeSeq }),
    ...(limit === undefined ? {} : { limit }),
  };
}

export function parseCoordinatorAgentThreadResponse(value: unknown): CoordinatorAgentThreadResponse | null {
  return isRecord(value) && Array.isArray(value.entries) && value.entries.every(isTranscriptEntry)
    ? { entries: value.entries }
    : null;
}

export function parseCoordinatorAgentThreadRequest(value: unknown): CoordinatorAgentThreadRequest | null {
  return isRecord(value) && typeof value.id === "string" && value.id.length > 0 && typeof value.rootId === "string" && value.rootId.length > 0
    ? { id: value.id, rootId: value.rootId }
    : null;
}

export function validateCoordinatorReply(method: string, value: unknown): unknown {
  if (Object.hasOwn(COORDINATOR_METHOD_TABLE, method)
    && COORDINATOR_METHOD_TABLE[method as CoordinatorMethod].reply === "local-bridge-status"
    && parseCoordinatorLocalBridgeStatus(value) == null) throw new Error(`${method} returned a malformed local bridge status`);
  if (method === "getUserMessageEditState" && parseCoordinatorUserMessageEditState(value) == null) throw new Error("Malformed getUserMessageEditState reply");
  if (method === "editUserMessage" && parseCoordinatorEditUserMessageResponse(value) == null) throw new Error("Malformed editUserMessage reply");
  if (method === "getAgentTranscriptWindow" && parseCoordinatorTranscriptWindowResponse(value) == null) {
    throw new Error("getAgentTranscriptWindow returned a malformed transcript window");
  }
  if (method === "getAgentThread" && parseCoordinatorAgentThreadResponse(value) == null) {
    throw new Error("getAgentThread returned a malformed agent thread");
  }
  return value;
}

export const COORDINATOR_METHOD_TABLE = {
  getLocalBridgeStatus: { args: "none", reply: "local-bridge-status" },
  connectLocalBridge: { args: "object", reply: "local-bridge-status" },
  disconnectLocalBridge: { args: "none", reply: "local-bridge-status" },
  setLocalBridgeBackgroundEnabled: { args: "object", reply: "local-bridge-status" },
  updateLocalBridgePermissions: { args: "object", reply: "local-bridge-status" },
  addLocalBridgeFolder: { args: "none", reply: "local-bridge-status" },
  removeLocalBridgeFolder: { args: "object", reply: "local-bridge-status" },
  openLocalBridgeBrowserSignIn: { args: "object", reply: "local-bridge-status" },
  getPraxaDesktopImportStatus: { args: "none", reply: "record" },
  getPraxaDesktopImportAliases: { args: "none", reply: "record" },
  retryPraxaDesktopImport: { args: "none", reply: "record" },
  getPraxaConnections: { args: "object", reply: "record" },
  refreshPraxaConnections: { args: "object", reply: "record" },
  authorizePraxaConnection: { args: "object", reply: "record" },
  completePraxaConnection: { args: "object", reply: "record" },
  dismissPraxaConnection: { args: "object", reply: "record" },
  selectPraxaConnection: { args: "object", reply: "record" },
  getPraxaRoutineConfiguration: { args: "object", reply: "record" },
  invokePraxaGenUiAction: { args: "object", reply: "record" },
  getPraxaApprovals: { args: "object", reply: "record" },
  revealPraxaApproval: { args: "object", reply: "record" },
  revealPraxaApprovalExec: { args: "object", reply: "record" },
  decidePraxaApproval: { args: "object", reply: "record" },
  resumePraxaApprovedOperation: { args: "object", reply: "record" },
  reconcilePraxaApprovalOperation: { args: "object", reply: "record" },
  getPraxaComputerStatus: { args: "none", reply: "record" },
  wakePraxaComputer: { args: "none", reply: "record" },
  executePraxaComputerAction: { args: "object", reply: "record" },
  getPraxaComputerOperation: { args: "object", reply: "record" },
  reconcilePraxaComputerOperation: { args: "object", reply: "record" },
  getPraxaComputerFrame: { args: "object", reply: "record" },
  takePraxaComputerControl: { args: "object", reply: "record" },
  inputPraxaComputer: { args: "object", reply: "record" },
  resumePraxaComputer: { args: "object", reply: "record" },
  navigatePraxaComputer: { args: "object", reply: "record" },
  listPraxaWorkspace: { args: "object", reply: "record" },
  readPraxaWorkspaceText: { args: "object", reply: "record" },
  readPraxaWorkspaceBytes: { args: "object", reply: "record" },
  resolvePraxaWorkspaceMedia: { args: "object", reply: "record-or-null" },
  listPraxaWorkspaceArtifacts: { args: "object", reply: "record" },
  readPraxaWorkspaceArtifactText: { args: "object", reply: "record" },
  readPraxaWorkspaceArtifactBytes: { args: "object", reply: "record" },
  resolvePraxaWorkspaceArtifactMedia: { args: "object", reply: "record-or-null" },
  getAgentTranscriptWindow: { args: "object", reply: "transcript-window" },
  getAgentThread: { args: "object", reply: "agent-thread" },
  getAgentTranscriptTail: { args: "object", reply: "transcript-page" },
  openAgentTail: { args: "object", reply: "transcript-page" },
  sendPrompt: { args: "object", reply: "send-result" },
  getUserMessageEditState: { args: "object", reply: "record" },
  editUserMessage: { args: "object", reply: "record" },
  cancelPrompt: { args: "object", reply: "record" },
  promptAcceptanceStatus: { args: "object", reply: "acceptance-lookup" },
  respondToWidget: { args: "object", reply: "record-or-null" },
  resolveAutoReviewApproval: { args: "object", reply: "void" },
  resolveLocalToolPermission: { args: "object", reply: "void" },
  dismissWidget: { args: "object", reply: "record" },
  submitSecret: { args: "object", reply: "void" },
  reactToMessage: { args: "object", reply: "void" },
  listAgents: { args: "none", reply: "array" },
  countAgents: { args: "none", reply: "count" },
  searchAgents: { args: "object", reply: "array" },
  searchMedia: { args: "object", reply: "array" },
  createAgent: { args: "object", reply: "record" },
  createGroup: { args: "object", reply: "record" },
  setGroupMembers: { args: "object", reply: "record-or-null" },
  updateAgent: { args: "object", reply: "record-or-null" },
  deleteAgents: { args: "object", reply: "record" },
  duplicateAgent: { args: "object", reply: "record" },
  kickstartAgent: { args: "object", reply: "record-or-null" },
  requestDiskSaverAudit: { args: "object", reply: "record-or-null" },
  broadcastToAgents: { args: "object", reply: "record" },
  getCloudAgentInfo: { args: "object", reply: "record-or-null" },
  getListenerIntegrations: { args: "none", reply: "record" },
  getListenerConnectUrl: { args: "object", reply: "connect-url" },
  setAgentUnread: { args: "object", reply: "void" },
  setConversationVisible: { args: "object", reply: "void" },
  setAgentHiddenFromSidebar: { args: "object", reply: "void" },
  setAgentNotificationsEnabled: { args: "object", reply: "void" },
  setAgentNotifyOnUpdates: { args: "object", reply: "void" },
  setAgentAvatarBytes: { args: "object", reply: "record-or-null" },
  getAgentAvatar: { args: "object", reply: "record" },
  getAgentWorkflows: { args: "object", reply: "array" },
  getRoutedLearningState: { args: "object", reply: "record" },
  mutateRoutedLearning: { args: "object", reply: "record" },
  createAgentWorkflow: { args: "object", reply: "array" },
  updateAgentWorkflow: { args: "object", reply: "array" },
  setAgentWorkflowEnabled: { args: "object", reply: "array" },
  deleteAgentWorkflow: { args: "object", reply: "array" },
  runAgentWorkflowNow: { args: "object", reply: "void" },
  importAgentWorkflowText: { args: "object", reply: "import-result" },
  importAgentWorkflowUrl: { args: "object", reply: "import-result" },
  portAgentLocalSkills: { args: "object", reply: "import-result" },
  getConversationOutline: { args: "object", reply: "array" },
  skillsCatalog: { args: "none", reply: "array" },
  syncPluginSkills: { args: "none", reply: "array" },
  getPluginSyncStatus: { args: "none", reply: "record" },
  listRoutedMcpTools: { args: "none", reply: "array" },
  executeRoutedMcpTool: { args: "object", reply: "record" },
  listSpaceDriveAccounts: { args: "object", reply: "array" },
  listSpaceDriveFiles: { args: "object", reply: "record" },
  workspaceCollaboration: { args: "object", reply: "record" },
  spacesSiteHosting: { args: "object", reply: "record-or-null" },
  spacesImages: { args: "object", reply: "record-or-null" },
  getSkillPublishTargets: { args: "none", reply: "record" },
  publishSkill: { args: "object", reply: "record" },
  resyncPublishedSkill: { args: "object", reply: "record" },
  unpublishSkill: { args: "object", reply: "record" },
  getSubagents: { args: "object", reply: "array" },
  getAsyncTasks: { args: "object", reply: "array" },
  getForeverBoxStatus: { args: "object", reply: "box-status" },
  ensureForeverBox: { args: "object", reply: "box-status" },
  handBackForeverBox: { args: "object", reply: "void" },
  startTeachRecording: { args: "object", reply: "record" },
  stopTeachRecording: { args: "object", reply: "record" },
  getTeachRecordingStatus: { args: "none", reply: "record" },
  getTrays: { args: "none", reply: "array" },
  dismissTray: { args: "object", reply: "void" },
  clearTrays: { args: "none", reply: "void" },
  getAgentChannels: { args: "object", reply: "channels-view" },
  connectChannel: { args: "object", reply: "channels-view" },
  disconnectChannel: { args: "object", reply: "channels-view" },
  refreshChannel: { args: "object", reply: "channels-view" },
  getBoxSecretsStatus: { args: "none", reply: "box-secrets" },
  getAgentAutomations: { args: "object", reply: "array" },
  getBackgroundAutomationStatus: { args: "none", reply: "record" },
  setBackgroundAutomationEnabled: { args: "object", reply: "record" },
  listAllAutomations: { args: "none", reply: "array" },
  listAllAutomationDefinitions: { args: "none", reply: "array" },
  pollDueScheduledAutomations: { args: "none", reply: "array" },
  beginRoutedAutomationRun: { args: "object", reply: "record-or-null" },
  finishRoutedAutomationRun: { args: "object", reply: "void" },
  takeRoutedTimelineEventWakes: { args: "object", reply: "array" },
  finishRoutedTimelineEventWake: { args: "object", reply: "void" },
  runLocalAutomation: { args: "object", reply: "void" },
  isAgentNetworkEnabled: { args: "none", reply: "boolean" },
  isGlobalSearchEnabled: { args: "none", reply: "boolean" },
  isEgressTunnelAvailable: { args: "none", reply: "boolean" },
  getSharingState: { args: "none", reply: "record" },
  createRoomFromAgent: { args: "object", reply: "record" },
  createRoomInvite: { args: "object", reply: "record" },
  joinSharedRoom: { args: "object", reply: "record" },
  respondToRoomJoinRequest: { args: "object", reply: "record" },
  createSharedRoom: { args: "object", reply: "record" },
  addOwnAgentToSharedRoom: { args: "object", reply: "record" },
  removeOwnAgentFromSharedRoom: { args: "object", reply: "record" },
  setSharedRoomTyping: { args: "object", reply: "void" },
  leaveSharedRoom: { args: "object", reply: "record" },
  setAgentAutomationEnabled: { args: "object", reply: "array" },
  createAgentAutomation: { args: "object", reply: "array" },
  updateAgentAutomation: { args: "object", reply: "array" },
  deleteAgentAutomation: { args: "object", reply: "array" },
  runAgentAutomationNow: { args: "object", reply: "void" }
} as const;

export type CoordinatorMethod = keyof typeof COORDINATOR_METHOD_TABLE;

export function isCoordinatorMethod(name: string): name is CoordinatorMethod {
  return Object.hasOwn(COORDINATOR_METHOD_TABLE, name);
}
