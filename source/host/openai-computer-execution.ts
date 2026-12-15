import { Buffer } from "node:buffer";
import {
  describeOpenAIComputerActions,
  parseOpenAIComputerActions,
  type OpenAIComputerAction,
  type OpenAIComputerCallResult,
  type OpenAIComputerScreenshot,
} from "../shared/openai-computer-use.js";
import { readJpegDimensions, readPngDimensions, readWebpOrHeicDimensions } from "../shared/media/image-dimensions.js";
import { createContext, type Context } from "../packages/context/core.js";
import { conversationIdKey, requestIdKey } from "../packages/agent/utils/request-id.js";
import { requestIdKey as auditRequestIdKey } from "../packages/chat-inference-proto/client.js";
import { computerUseExecutorResource } from "../packages/agent-exec/computer-use.js";
import type { ResourceAccessor } from "../packages/agent-exec/resource-provider.js";
import type { RemoteExecManager } from "../packages/agent-exec/remote.js";
import { SmartModeClassifierConversationMessage } from "../packages/proto/generated/agent/v1/smart_mode_classifier_exec_pb.js";
import { boxAgentWindowIndex, boxSupportsMultiWindow } from "./box/box-capabilities.js";
import { createAutoReviewGate } from "./runner/auto-review-gate.js";
import { createComputerUseCoordination } from "./runner/computer-use.js";
import { createHostComputerToolDependencies } from "./runner/host-computer-tool-dependencies.js";
import { createRemoteBoxResourceAccessor, type RemoteConnection } from "./runner/remote-box-resources.js";
import { normalizeSandComputerExactActionArgs, SandComputerPageChangedError } from "./runner/sand-computer-auto-review.js";
import type { SandAutoReviewController } from "./runner/sand-auto-review.js";
import {
  buildComputerParameters,
  createComputerTool,
  type ComputerActionArgs,
  type ComputerUseSuccess,
} from "./runner/tools/sand-computer-tool.js";
import { isNoMonitorComputerUseExecutor, SAND_BOX_NO_MONITOR_AVAILABLE_MESSAGE } from "./ports/box.js";
import type { HostGatewayDependencies } from "./host-gateway-api.js";

type DynamicApi = Record<string, any>;
interface CallIdentity { readonly agentId: string; readonly callId: string }
interface ActiveCall { readonly controller: AbortController; autoReviewController?: SandAutoReviewController }
const COMPUTER_CALL_TIMEOUT_MS = 5 * 60 * 1_000;

function method(api: DynamicApi, name: string): (...args: any[]) => any {
  if (typeof api?.[name] !== "function") throw new Error(`Computer execution requires host method: ${name}`);
  return api[name].bind(api);
}

function identity(value: unknown): CallIdentity {
  if (typeof value !== "object" || value == null || Array.isArray(value)) throw new Error("Invalid computer call request.");
  const row = value as Record<string, unknown>;
  for (const key of ["agentId", "callId"] as const) {
    if (typeof row[key] !== "string" || !row[key].trim() || row[key].length > 200) throw new Error(`Invalid computer call ${key}.`);
  }
  return { agentId: row.agentId as string, callId: row.callId as string };
}

function parseTaskPrompt(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length > 4_000) throw new Error("Invalid computer call task prompt.");
  return value.trim() || undefined;
}

function parseConversationId(value: unknown, agentId: string): string {
  if (value === undefined) return agentId;
  if (typeof value !== "string" || !value.trim() || value.length > 200) throw new Error("Invalid computer call conversationId.");
  return value;
}

function cancelledError(): Error {
  const error = new Error("The OpenAI computer call was cancelled.");
  error.name = "AbortError";
  return error;
}

const MODIFIER_KEYS: Readonly<Record<string, string>> = {
  CTRL: "ctrl", CONTROL: "ctrl", CONTROL_L: "ctrl", CONTROL_R: "ctrl",
  ALT: "alt", OPTION: "alt", ALT_L: "alt", ALT_R: "alt",
  SHIFT: "shift", SHIFT_L: "shift", SHIFT_R: "shift",
  META: "super", CMD: "super", COMMAND: "super", WIN: "super", WINDOWS: "super", SUPER: "super", SUPER_L: "super", SUPER_R: "super",
};
const KEY_NAMES: Readonly<Record<string, string>> = {
  ENTER: "Return", RETURN: "Return", ESC: "Escape", ESCAPE: "Escape", SPACE: "space", SPACEBAR: "space",
  TAB: "Tab", BACKSPACE: "BackSpace", DELETE: "Delete", DEL: "Delete", INSERT: "Insert",
  ARROWUP: "Up", ARROWDOWN: "Down", ARROWLEFT: "Left", ARROWRIGHT: "Right", UP: "Up", DOWN: "Down", LEFT: "Left", RIGHT: "Right",
  PAGEUP: "Prior", PAGEDOWN: "Next", HOME: "Home", END: "End", CAPSLOCK: "Caps_Lock", NUMLOCK: "Num_Lock", PRINTSCREEN: "Print",
};
const CHARACTER_KEYS: Readonly<Record<string, string>> = {
  " ": "space", "+": "plus", "-": "minus", "=": "equal", ".": "period", ",": "comma", "/": "slash", "\\": "backslash",
  ";": "semicolon", ":": "colon", "'": "apostrophe", '"': "quotedbl", "`": "grave", "~": "asciitilde",
  "[": "bracketleft", "]": "bracketright", "{": "braceleft", "}": "braceright", "!": "exclam", "@": "at", "#": "numbersign",
  "$": "dollar", "%": "percent", "^": "asciicircum", "&": "ampersand", "*": "asterisk", "(": "parenleft", ")": "parenright",
  "<": "less", ">": "greater", "?": "question", "|": "bar", "_": "underscore",
};

function keyName(key: string, modifierOnly = false): string {
  const upper = key.toUpperCase().replace(/[ -]/g, "");
  const modifier = MODIFIER_KEYS[upper];
  if (modifier != null) return modifier;
  if (modifierOnly) throw new Error(`Unsupported computer pointer modifier: ${key}.`);
  const named = KEY_NAMES[upper];
  if (named != null) return named;
  if (/^F(?:[1-9]|1\d|2[0-4])$/i.test(key)) return key.toUpperCase();
  if (/^[A-Za-z0-9]$/.test(key)) return key.toLowerCase();
  if (CHARACTER_KEYS[key] != null) return CHARACTER_KEYS[key]!;
  if (/^[A-Za-z][A-Za-z0-9_]{1,63}$/.test(key)) return key;
  throw new Error(`Unsupported isolated computer key: ${key}.`);
}

/** Translate the full batch first so malformed later actions cannot partially execute it. */
function mapActions(actions: readonly OpenAIComputerAction[], taskPrompt?: string): ComputerActionArgs[] {
  return actions.flatMap((action): ComputerActionArgs[] => {
    const description = `${taskPrompt == null ? "" : `Task: ${taskPrompt.slice(0, 250)}. `}OpenAI requested: ${describeOpenAIComputerActions([action])}`.slice(0, 500);
    const modifierKeys = "keys" in action && action.type !== "keypress" && action.keys != null
      ? action.keys.map(key => keyName(key, true)).join("+") : undefined;
    const modifiers = modifierKeys == null ? {} : { modifierKeys };
    const coordinate = "x" in action ? { x: Math.round(action.x), y: Math.round(action.y) } : {};
    switch (action.type) {
      case "click": return [{ action: "click", ...coordinate, button: action.button === "wheel" ? "middle" : action.button, description, ...modifiers }];
      case "double_click": return [{ action: "click", ...coordinate, button: "left", count: 2, description, ...modifiers }];
      case "move": return [{ action: "move", ...coordinate }];
      case "drag": return [{ action: "drag", path: action.path.map(point => ({ x: Math.round(point.x), y: Math.round(point.y) })), description, ...modifiers }];
      case "type": return [{ action: "type", text: action.text, description }];
      case "keypress": return [{ action: "key", key: action.keys.map(key => keyName(key)).join("+"), description }];
      case "wait": return [{ action: "wait", durationMs: 1_000 }];
      case "screenshot": return [{ action: "screenshot" }];
      case "scroll": {
        // The assigned X11 executor accepts wheel notches; native API deltas are pixels.
        const result: ComputerActionArgs[] = [];
        for (const [delta, negative, positive] of [[action.scroll_y, "up", "down"], [action.scroll_x, "left", "right"]] as const) {
          if (delta !== 0) result.push({ action: "scroll", ...coordinate, direction: delta < 0 ? negative : positive, amount: Math.max(1, Math.round(Math.abs(delta) / 100)), ...modifiers });
        }
        return result.length > 0 ? result : [{ action: "move", ...coordinate }];
      }
    }
  });
}

function screenshot(result: ComputerUseSuccess, displayNumber: number): OpenAIComputerScreenshot {
  const encoded = result.screenshot;
  if (typeof encoded !== "string" || !encoded || encoded.length > 12_000_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw new Error("The isolated computer did not return a screenshot.");
  const bytes = Buffer.from(encoded, "base64");
  const mime = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? "png"
    : bytes[0] === 0xff && bytes[1] === 0xd8 ? "jpeg"
    : bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP" ? "webp" : undefined;
  if (mime == null) throw new Error("The isolated computer returned an unsupported screenshot format.");
  const dimensions = mime === "png" ? readPngDimensions(bytes) : mime === "jpeg" ? readJpegDimensions(bytes) : readWebpOrHeicDimensions(bytes);
  return { imageUrl: `data:image/${mime};base64,${encoded}`, ...(dimensions == null ? {} : { width: dimensions.width, height: dimensions.height }), displayId: String(displayNumber) };
}

async function conversationContext(manager: DynamicApi, agentId: string, taskPrompt?: string): Promise<SmartModeClassifierConversationMessage[]> {
  const tail = await method(manager, "getAgentTranscriptTail")(agentId, { limit: 40 });
  const messages: SmartModeClassifierConversationMessage[] = [];
  let users = 0, assistants = 0;
  for (const entry of [...(tail?.entries ?? [])].reverse()) {
    const role = entry.role ?? (entry.kind === "message" && entry.fromAgent == null ? "user" : entry.kind === "send-message" ? "assistant" : undefined);
    const content = entry.content ?? entry.text ?? (entry.message?.type === "text" ? entry.message.text : undefined);
    if (typeof content !== "string" || !content.trim()) continue;
    if (role === "user" && users < 2) users += 1;
    else if (role === "assistant" && assistants < 4) assistants += 1;
    else continue;
    messages.push(new SmartModeClassifierConversationMessage({ role, content: content.slice(0, 4_000) }));
  }
  messages.reverse();
  // The routed turn is stored by the coordinator, so carry its current user request
  // into this review only; do not fabricate an entry in the durable host transcript.
  if (taskPrompt != null) messages.push(new SmartModeClassifierConversationMessage({ role: "user", content: taskPrompt }));
  return messages;
}

/** Native OpenAI calls use the same assigned resources, review controller, and tool as host turns. */
export function createOpenAIComputerExecution(deps: Pick<HostGatewayDependencies, "extensions" | "emitGatewayEvent" | "now">) {
  const active = new Map<string, ActiveCall>();
  const activeAgents = new Set<string>();
  const attempted = new Set<string>();
  const now = deps.now ?? Date.now;
  let disposed = false;
  const keyFor = ({ agentId, callId }: CallIdentity) => JSON.stringify([agentId, callId]);

  async function executeOpenAIComputerCall(value: unknown): Promise<OpenAIComputerCallResult> {
    const { agentId, callId } = identity(value), key = keyFor({ agentId, callId });
    const request = value as Record<string, unknown>;
    const conversationId = parseConversationId(request.conversationId, agentId);
    const taskPrompt = parseTaskPrompt(request.taskPrompt);
    const actions = mapActions(parseOpenAIComputerActions(request.actions), taskPrompt);
    if (disposed) throw new Error("The computer execution host has stopped.");
    if (attempted.has(key)) throw new Error("This computer call has already been attempted; it cannot be replayed.");
    const manager = deps.extensions.api("transcript");
    const assertOwner = () => {
      if (method(manager.sessions, "isAgentGone")(agentId)) throw new Error("The computer call agent does not exist.");
      if (method(manager.runLifecycle, "liveRunningAgentIds")().has(agentId)) throw new Error("This agent's computer is already in use by another host turn.");
      if (conversationId !== agentId) {
        const profile = method(manager.sessionStore, "getAgentProfileText")(conversationId);
        if (method(manager.sessions, "isAgentGone")(conversationId) || profile?.entityKind !== "chat" || profile.ownerAgentId !== agentId) {
          throw new Error("This computer call conversation does not belong to the agent.");
        }
      }
    };
    assertOwner();
    if (activeAgents.has(agentId)) throw new Error("This agent already has an active OpenAI computer call.");
    attempted.add(key);
    const call: ActiveCall = { controller: new AbortController() };
    active.set(key, call);
    activeAgents.add(agentId);
    const [ctx, cancelContext] = createContext().with(conversationIdKey, conversationId).with(requestIdKey, callId).with(auditRequestIdKey, callId).withCancel();
    const cancel = () => cancelContext(call.controller.signal.reason);
    call.controller.signal.addEventListener("abort", cancel, { once: true });
    const timeout = setTimeout(() => {
      const error = new Error("The OpenAI computer call exceeded its five-minute limit.");
      error.name = "AbortError";
      call.controller.abort(error);
      call.autoReviewController?.expire("ttl");
    }, COMPUTER_CALL_TIMEOUT_MS);
    timeout.unref();
    const assertUsable = () => { call.controller.signal.throwIfAborted(); if (disposed) throw cancelledError(); assertOwner(); };
    const startedAtMs = now();
    let computerUse: ReturnType<typeof createComputerUseCoordination<Context>> | undefined;
    let actionAuditor: DynamicApi | undefined;
    let screenshotCount = 0;
    try {
      const session = await method(manager.sessions, "resolveBackgroundSession")(agentId);
      assertUsable();
      if (session?.id !== agentId || method(manager.groupChat, "isRemoteRoomSession")(session) || method(manager.groupChat, "isGroupSession")(session)) throw new Error("OpenAI computer use requires a local direct chat with its own desktop.");
      const conversation = conversationId === agentId ? session : await method(manager.sessions, "resolveBackgroundSession")(conversationId);
      assertUsable();
      if (conversation?.id !== conversationId || method(manager.groupChat, "isRemoteRoomSession")(conversation) || method(manager.groupChat, "isGroupSession")(conversation)) throw new Error("OpenAI computer approvals require a local direct chat.");
      // Routed chats share their saved agent's desktop, but approvals must be
      // persisted and announced in the chat where the user requested the action.
      const autoReview = method(deps.extensions.api("auto-review"), "bindRunner")({ agentId: conversationId, approvalsResolvable: true, onUpdate: (update: unknown) => method(manager, "handleAgentUpdate")(update, conversation) });
      call.autoReviewController = autoReview.autoReviewController;
      if (call.autoReviewController == null || autoReview.autoReviewModes == null || typeof autoReview.getAutoReviewModes !== "function") throw new Error("The computer approval controller is unavailable.");
      const autoReviewController = call.autoReviewController;
      const gate = createAutoReviewGate({ baseModes: autoReview.autoReviewModes, getModes: autoReview.getAutoReviewModes, controller: () => call.autoReviewController, resolveBoxId: () => agentId, getInstructions: autoReview.getAutoReviewInstructions });
      const validateActions = () => {
        const mode = gate.currentModes().computer;
        const parameters = buildComputerParameters({ mode });
        for (const action of actions) { parameters.parse(action); if (mode !== "off") normalizeSandComputerExactActionArgs(action); }
      };
      validateActions();
      const box = deps.extensions.api("forever-box").box;
      let displayNumber: number | undefined;
      const readDisplayNumber = () => {
        const display = boxAgentWindowIndex(box, agentId) ?? (boxSupportsMultiWindow(box) ? undefined : 1);
        if (display == null || !Number.isInteger(display) || display < 1 || (displayNumber != null && displayNumber !== display)) throw new Error(SAND_BOX_NO_MONITOR_AVAILABLE_MESSAGE);
        return displayNumber = display;
      };
      const resolveDisplayNumber = async (context: Context) => {
        assertUsable();
        await method(box, "ensureReady")(context, agentId);
        assertUsable();
        return readDisplayNumber();
      };
      const ensureReady = async (context: Context, owner: string): Promise<RemoteConnection> => {
        assertUsable();
        if (owner !== agentId) throw new Error("The computer resource belongs to another agent.");
        const connection = await method(box, "ensureReady")(context, owner);
        assertUsable();
        const accessor = connection?.remoteAccessor as ResourceAccessor<RemoteExecManager> | undefined;
        if (typeof accessor?.get !== "function" || !connection.vncUrl) throw new Error(SAND_BOX_NO_MONITOR_AVAILABLE_MESSAGE);
        const executor = accessor.get(computerUseExecutorResource);
        if (isNoMonitorComputerUseExecutor(executor) || typeof executor?.execute !== "function") throw new Error(SAND_BOX_NO_MONITOR_AVAILABLE_MESSAGE);
        readDisplayNumber();
        return { remoteAccessor: accessor, terminalsFolder: method(box, "getTerminalsFolder")() ?? "" };
      };
      actionAuditor = deps.extensions.api("action-audit");
      const auditor = { record: (record: any) => method(actionAuditor!, "record")(record) };
      computerUse = createComputerUseCoordination({ ctx, remoteBox: { ensureReady }, getConversationId: () => agentId, resolveBoxId: () => agentId, actionAuditor: () => auditor });
      const resourceAccessor = createRemoteBoxResourceAccessor({
        remoteBox: { ensureReady, maxWindows: () => method(box, "maxWindows")(), getAgentWindowIndex: (id: string) => method(box, "getAgentWindowIndex")(id), isPreparing: (id: string) => method(box, "isPreparing")(id) },
        remoteBoxHasDesktop: true,
        resolveBoxId: () => agentId,
        getConversationId: () => agentId,
        setRemoteBoxTerminalsFolder: () => {},
        autoReviewGate: { assertNoPendingApproval: () => { assertUsable(); gate.assertNoPendingApproval(); }, currentModes: () => ({ ...gate.currentModes() }) },
        auditShellCommand: (_id, kind, command, target, attribution) => auditor.record({ agentId, ...attribution, occurredAtMs: now(), action: { kind: "shellCommand", shellKind: kind, command, target } }),
        computerUse: { getOrCreateNavigationProbe: () => computerUse!.getOrCreateNavigationProbe(), recordAuditIntent: actionCase => { if (actionCase != null) computerUse!.recordAuditIntent(actionCase); } },
        probeNavigationAfterComputerUse: (context, connection) => { if (displayNumber != null) computerUse!.getOrCreateNavigationProbe()?.probe(context, connection.remoteAccessor, displayNumber); },
        ...(autoReview.autoReviewClassifierExecutor == null ? {} : { autoReviewClassifierExecutor: autoReview.autoReviewClassifierExecutor }),
      });
      // Connect and verify ownership before asking approval or exposing a screenshot.
      await ensureReady(ctx, agentId);
      const persistImage = method(manager, "createAssetImagePersister")(session);
      let lastSuccess: ComputerUseSuccess | undefined;
      for (let index = 0; index < actions.length; index += 1) {
        assertUsable();
        validateActions();
        const projection = createHostComputerToolDependencies<Context>({
          resourceAccessor,
          autoReview: {
            mode: gate.currentModes().computer, agentId: conversationId,
            boxIdentity: { boxId: agentId, windowGeneration: `${autoReviewController.hostGeneration}:${agentId}:${displayNumber}` },
            autoReviewController, manualReviewOnClassifierError: true, resolveDisplayNumber,
            ...(gate.userInstructions() == null ? {} : { userAutoRunInstructions: gate.userInstructions()! }),
            extractConversationContext: () => conversationContext(manager, conversationId, taskPrompt), getApprovalExpiryPolicy: () => "park",
          },
          persistImage: async (bytes, mime) => { const saved = await persistImage(bytes, mime); return typeof saved?.fileUrl === "string" ? { fileUrl: saved.fileUrl } : undefined; },
          isUnicodeTypingEnabled: () => method(deps.extensions.api("experiments"), "isUnicodeTypingEnabled")(),
          onComputerAction: action => deps.emitGatewayEvent?.({ channel: "computer-action", payload: { agentId, ...action } }),
        });
        const execute = projection.execute;
        const tool = createComputerTool({ ...projection, execute: (context, args) => { assertUsable(); return execute(context, args); } });
        const meta = { context: ctx, toolCallId: `${callId}:${index}`, signal: call.controller.signal, stateHandler: session };
        let result;
        try {
          result = await tool.execute(actions[index], meta);
        } catch (error) {
          if (!(error instanceof SandComputerPageChangedError)) throw error;
          // The guard rejected this step before input. Observe the new page, but
          // never replay this step or any earlier action from the original batch.
          assertUsable();
          const captured = await tool.execute({ action: "screenshot" }, { ...meta, toolCallId: `${meta.toolCallId}:page-changed` });
          assertUsable();
          if (captured.result.case !== "success" || displayNumber == null) throw error;
          const fresh = captured.result.value as ComputerUseSuccess;
          const image = screenshot(fresh, displayNumber);
          screenshotCount += 1;
          return {
            ...image,
            actionError: {
              code: "page_changed",
              completedActions: index,
              message: `The page changed after review. ${index} earlier host action steps completed. The blocked action and remaining steps were not executed. Inspect this fresh screenshot and replan; do not replay completed actions or treat this observation as approval for a new action.`,
            },
          };
        }
        assertUsable();
        if (result.result.case !== "success") throw new Error(result.result.case === "error" ? (result.result.value as { error: string }).error : "The computer action did not complete.");
        lastSuccess = result.result.value as ComputerUseSuccess;
        if (lastSuccess.screenshot != null) screenshotCount += 1;
      }
      if (lastSuccess == null || displayNumber == null) throw new Error("The isolated computer did not return a screenshot.");
      return screenshot(lastSuccess, displayNumber);
    } finally {
      clearTimeout(timeout);
      call.controller.abort(cancelledError());
      call.autoReviewController?.expire("session_end");
      call.controller.signal.removeEventListener("abort", cancel);
      active.delete(key);
      activeAgents.delete(agentId);
      if (actionAuditor != null && computerUse != null) {
        const counts = Object.fromEntries(computerUse.auditActionCounts());
        method(actionAuditor, "record")({ agentId, boxId: agentId, turnId: callId, occurredAtMs: startedAtMs, action: { kind: "computerUseSession", toolCallId: callId, actionCount: Object.values(counts).reduce((sum, count) => sum + count, 0), actionCounts: counts, durationMs: now() - startedAtMs, screenshotCount } });
      }
    }
  }

  function cancelOpenAIComputerCall(value: unknown): { cancelled: boolean } {
    const key = keyFor(identity(value));
    attempted.add(key); // A Stop arriving before dispatch also prevents a later replay.
    const call = active.get(key);
    if (call == null) return { cancelled: false };
    call.controller.abort(cancelledError());
    return { cancelled: true };
  }

  function dispose(): void {
    disposed = true;
    for (const call of active.values()) { call.controller.abort(cancelledError()); call.autoReviewController?.expire("session_end"); }
  }
  return { executeOpenAIComputerCall, cancelOpenAIComputerCall, dispose };
}
