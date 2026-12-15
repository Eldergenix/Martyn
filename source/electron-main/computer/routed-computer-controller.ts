import { withProviderAbort } from "../../host/extensions/inference/codex-direct-responses.js";
import { normalizeSandLocalToolPermission, type SandLocalToolPermission } from "../../shared/local-tool-permission.js";
import { assertOpenAIComputerScreenshot, describeOpenAIComputerActions, parseOpenAIComputerCall, type OpenAIComputerAction, type OpenAIComputerCall, type OpenAIComputerScreenshot } from "../../shared/openai-computer-use.js";
import { createLocalDesktopComputer } from "./local-desktop-computer.js";

type Request = OpenAIComputerCall & { readonly agentId: string; readonly agentName: string; readonly sessionId: string; readonly taskPrompt: string };
export interface ComputerApproval {
  readonly target: "isolated" | "local-desktop";
  readonly firstCapture: boolean;
  readonly canAllowTask: boolean;
  readonly request: Request;
}
type ComputerApprovalDecision = boolean | "allow-task";
type LocalComputer = {
  prepareApproval?(actions: readonly OpenAIComputerAction[], signal?: AbortSignal): Promise<void | { readonly scopeId: string }>;
  execute(actions: readonly OpenAIComputerAction[], signal?: AbortSignal): Promise<OpenAIComputerScreenshot>;
};
type Account = { readonly kind: string; readonly authId?: string; readonly email?: string };

function identity(value: unknown, label: string): string {
  if (typeof value !== "string" || !value || value.length > 200 || /[\x00-\x1f]/.test(value)) throw new Error(`Invalid computer ${label}.`);
  return value;
}
function parseRequest(value: unknown): Request {
  if (typeof value !== "object" || value == null || Array.isArray(value)) throw new Error("Invalid computer request.");
  const row = value as Record<string, unknown>;
  return { ...parseOpenAIComputerCall(row), agentId: identity(row.agentId, "agent ID"), agentName: typeof row.agentName === "string" && row.agentName.trim() ? row.agentName.slice(0, 120) : String(row.agentId), sessionId: identity(row.sessionId, "session ID"), taskPrompt: typeof row.taskPrompt === "string" ? row.taskPrompt.slice(0, 4_000) : "" };
}
function accountSlot(status: Account): string {
  if (status.kind !== "logged-in") throw new Error("Sign in before using a computer.");
  return identity(status.authId ?? status.email, "account");
}
async function desktopApproval(approval: ComputerApproval, signal: AbortSignal): Promise<ComputerApprovalDecision> {
  const { dialog, BrowserWindow } = require("electron") as typeof import("electron");
  const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows().find(candidate => !candidate.isDestroyed());
  if (window == null) throw new Error("Open the Praxa window to approve computer use.");
  const checks = approval.request.pendingSafetyChecks.map(check => `${check.code ?? check.id}: ${check.message ?? "The model requests approval to continue."}`).join("\n");
  const result = await dialog.showMessageBox(window, {
    type: "warning",
    title: "Praxa computer approval",
    message: approval.target === "isolated" ? "Allow the bot to continue on its isolated computer?" : approval.firstCapture ? "Allow the bot to view your local desktop?" : "Allow this local desktop action?",
    detail: [approval.target === "local-desktop" ? `Your selected display's screenshot will be sent to OpenAI. Input actions control apps on your real desktop. After this dialog, the app in the last screenshot will be brought back to the front. ${approval.canAllowTask ? '"Task" permits this bot to continue the displayed task on this display and app until it stops or the account, app, display, or computer target changes. OpenAI safety checks still ask separately. "Allow" permits only this batch.' : "This approval applies to this batch only."}` : "OpenAI has requested confirmation before continuing.", `Bot: ${approval.request.agentName}`, approval.request.taskPrompt && `Task: ${approval.request.taskPrompt}`, describeOpenAIComputerActions(approval.request.actions), checks].filter(Boolean).join("\n\n"),
    buttons: approval.canAllowTask ? ["Cancel", "Allow", "Task"] : ["Cancel", "Allow"], defaultId: 0, cancelId: 0, noLink: true, signal,
  });
  signal.throwIfAborted();
  return approval.canAllowTask && result.response === 2 ? "allow-task" : result.response === 1;
}

/** Main-process authority: effective local permission, scoped consent and safety checks gate capture/input. */
export function createRoutedComputerController(options: {
  readonly getAccount: () => Promise<Account>;
  /** Effective choice after team policy; absence retains the existing ask behavior. */
  readonly getLocalToolPermission?: () => SandLocalToolPermission;
  readonly approve?: (request: ComputerApproval, signal: AbortSignal) => Promise<ComputerApprovalDecision>;
  readonly createComputer?: () => LocalComputer;
}) {
  const approve = options.approve ?? desktopApproval;
  const active = new Map<string, AbortController>();
  const completed = new Set<string>();
  let epoch = 0;
  let disposed = false;
  let localBusy = false;
  let lease: { readonly agentId: string; readonly sessionId: string; readonly epoch: number; readonly slot: string; readonly taskPrompt: string; readonly computer: LocalComputer; captured: boolean; taskScope?: string } | undefined;
  const permission = () => normalizeSandLocalToolPermission(options.getLocalToolPermission?.());
  const key = (request: Pick<Request, "agentId" | "sessionId" | "callId">) => `${request.agentId}\0${request.sessionId}\0${request.callId}`;
  const bind = async (expectedEpoch: number, signal: AbortSignal, expectedSlot?: string) => {
    signal.throwIfAborted();
    if (disposed || expectedEpoch !== epoch) throw new Error("The computer session ended because the account or coordinator changed.");
    const slot = accountSlot(await options.getAccount());
    signal.throwIfAborted();
    if (disposed || expectedEpoch !== epoch || (expectedSlot != null && expectedSlot !== slot)) throw new Error("The computer session ended because the account changed.");
    return slot;
  };
  const run = async (request: Request, target: ComputerApproval["target"]) => {
    const requestKey = key(request);
    if (active.has(requestKey) || completed.has(requestKey)) throw new Error("This computer call was already attempted; it will not be replayed.");
    if (target === "local-desktop" && localBusy) throw new Error("Another local desktop action is running. Wait for it to finish.");
    if (target === "local-desktop" && lease != null && (lease.agentId !== request.agentId || lease.sessionId !== request.sessionId)) throw new Error("Another bot is using the local desktop. Finish or stop that turn first.");
    const controller = new AbortController();
    active.set(requestKey, controller);
    completed.add(requestKey);
    if (completed.size > 2_000) completed.delete(completed.values().next().value!);
    if (target === "local-desktop") localBusy = true;
    const expectedEpoch = epoch;
    try {
      const slot = await bind(expectedEpoch, controller.signal);
      if (target === "local-desktop" && permission() === "never") throw new Error("Local desktop control is disabled in settings.");
      if (target === "local-desktop" && lease != null && (lease.slot !== slot || lease.taskPrompt !== request.taskPrompt)) throw new Error("The local desktop session ended because the account or task changed.");
      if (target === "local-desktop" && lease == null) lease = { agentId: request.agentId, sessionId: request.sessionId, epoch: expectedEpoch, slot, taskPrompt: request.taskPrompt, computer: (options.createComputer ?? createLocalDesktopComputer)(), captured: false };
      const ownedLease = target === "local-desktop" ? lease : undefined;
      if (ownedLease != null && !ownedLease.captured && (request.actions.length !== 1 || request.actions[0]?.type !== "screenshot")) throw new Error("Capture the local desktop before sending input.");
      const prepared = await ownedLease?.computer.prepareApproval?.(request.actions, controller.signal);
      const scopeId = prepared == null ? undefined : prepared.scopeId;
      if (ownedLease?.taskScope != null && ownedLease.taskScope !== scopeId) {
        delete ownedLease.taskScope;
        ownedLease.captured = false;
        if (request.actions.length !== 1 || request.actions[0]?.type !== "screenshot") throw new Error("Capture the local desktop again because the app or display changed.");
      }
      await bind(expectedEpoch, controller.signal, slot);
      const effectivePermission = permission();
      if (target === "local-desktop" && effectivePermission === "never") throw new Error("Local desktop control is disabled in settings.");
      const canAllowTask = target === "local-desktop" && ownedLease?.captured === false && scopeId != null && effectivePermission === "ask";
      const needsApproval = target === "isolated" || request.pendingSafetyChecks.length > 0 || (effectivePermission !== "always" && ownedLease?.taskScope == null);
      const decision = needsApproval ? await withProviderAbort(() => approve({ target, firstCapture: ownedLease?.captured === false, canAllowTask, request }, controller.signal), controller.signal) : true;
      if (decision !== true && !(decision === "allow-task" && canAllowTask)) throw new Error("Computer use was denied by the user.");
      await bind(expectedEpoch, controller.signal, slot);
      if (target === "isolated") return { acknowledgedSafetyChecks: request.pendingSafetyChecks };
      if (ownedLease == null || lease !== ownedLease || ownedLease.epoch !== epoch) throw new Error("The local desktop session has ended.");
      if (permission() === "never" || (!needsApproval && effectivePermission === "always" && permission() !== "always" && ownedLease.taskScope == null)) throw new Error("Local desktop permission changed before the action ran.");
      // Keep the desktop lease busy until the OS adapter has released held input,
      // even when the provider stopped waiting as soon as it was cancelled.
      const result = await ownedLease.computer.execute(request.actions, controller.signal);
      await bind(expectedEpoch, controller.signal, slot);
      assertOpenAIComputerScreenshot(result);
      ownedLease.captured = true;
      if (decision === "allow-task" && canAllowTask && scopeId != null) ownedLease.taskScope = scopeId;
      return { ...result, ...(request.pendingSafetyChecks.length === 0 ? {} : { acknowledgedSafetyChecks: request.pendingSafetyChecks }) };
    } catch (error) {
      // A denial, stop, stale focus/frame, or uncertain execution must end any task grant.
      if (target === "local-desktop" && lease?.agentId === request.agentId && lease.sessionId === request.sessionId) lease = undefined;
      throw error;
    } finally {
      active.delete(requestKey);
      if (target === "local-desktop") localBusy = false;
    }
  };
  const reset = () => {
    epoch += 1;
    for (const controller of active.values()) controller.abort(new Error("The computer session has ended."));
    lease = undefined;
    completed.clear();
  };
  return {
    async executeLocalDesktopComputerCall(value: unknown) { return await run(parseRequest(value), "local-desktop"); },
    async approveOpenAIComputerSafetyChecks(value: unknown) {
      const request = parseRequest(value);
      if (request.pendingSafetyChecks.length === 0) throw new Error("There are no computer safety checks to approve.");
      return await run(request, "isolated");
    },
    cancelLocalDesktopComputerCall(value: unknown) { const request = parseRequest(value); const controller = active.get(key(request)); controller?.abort(); if (lease?.agentId === request.agentId && lease.sessionId === request.sessionId) lease = undefined; return { cancelled: controller != null }; },
    cancelOpenAIComputerSafetyChecks(value: unknown) { const request = parseRequest(value); const controller = active.get(key(request)); controller?.abort(); return { cancelled: controller != null }; },
    releaseLocalDesktopComputerSession(value: unknown) {
      const row = value as { agentId?: unknown; sessionId?: unknown } | null;
      const agentId = identity(row?.agentId, "agent ID");
      const sessionId = identity(row?.sessionId, "session ID");
      if (lease?.agentId !== agentId || lease.sessionId !== sessionId) return;
      for (const [requestKey, controller] of active) if (requestKey.startsWith(`${agentId}\0${sessionId}\0`)) controller.abort();
      lease = undefined;
    },
    reset,
    dispose() { disposed = true; reset(); },
  };
}
