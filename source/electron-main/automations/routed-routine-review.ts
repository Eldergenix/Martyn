import { timingSafeEqual } from "node:crypto";
import { withProviderAbort } from "../../host/extensions/inference/codex-direct-responses.js";
import { isSafeFolderId } from "../../host/storage/folder-id.js";
import { parseRoutedRoutineReviewProposal, parseRoutedRoutineTrigger, routedRoutineReviewDigest, routedRoutineSpecEquals, type RoutedRoutineReviewProposal, type RoutedRoutineSpec } from "../../node-agent-coordinator/routed-routines.js";
import { describeTrigger } from "../../shared/automation-schedule.js";

type Account = { readonly kind: string; readonly authId?: string; readonly email?: string };
export type RoutineReviewAgent = { readonly agentName: string; readonly routines: readonly unknown[] };

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value != null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function token(value: unknown, label: string, max = 200): string {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\x00-\x1f]/.test(value)) throw new Error(`Invalid routine review ${label}.`);
  return value;
}
function accountSlot(account: Account): string {
  if (account.kind !== "logged-in") throw new Error("Sign in before reviewing a routine change.");
  return token(account.authId ?? account.email, "account");
}
function digestMatches(proposal: RoutedRoutineReviewProposal): boolean {
  const expected = routedRoutineReviewDigest(proposal);
  return /^[a-f0-9]{64}$/.test(proposal.digest) && timingSafeEqual(Buffer.from(proposal.digest, "hex"), Buffer.from(expected, "hex"));
}
function savedConfig(value: unknown): RoutedRoutineSpec {
  const row = record(value);
  if (row == null || typeof row.name !== "string" || !row.name.trim() || row.name.length > 80 || typeof row.prompt !== "string" || !row.prompt.trim() || row.prompt.length > 128 * 1024 || row.name.includes("\0") || row.prompt.includes("\0") || typeof row.isEnabled !== "boolean") throw new Error("The saved routine is invalid; its current configuration cannot be reviewed.");
  return { name: row.name, prompt: row.prompt, trigger: parseRoutedRoutineTrigger(row.trigger), isEnabled: row.isEnabled };
}
function configurationDetail(label: string, spec: RoutedRoutineSpec): string {
  return [label, `Name: ${spec.name}`, `State: ${spec.isEnabled ? "Enabled" : "Paused"}`, `When: ${describeTrigger(spec.trigger)}`, `Exact trigger: ${JSON.stringify(spec.trigger, null, 2)}`, `Instruction:\n${spec.prompt}`].join("\n");
}
async function routineApproval(proposal: RoutedRoutineReviewProposal, signal: AbortSignal): Promise<boolean> {
  const { dialog, BrowserWindow } = require("electron") as typeof import("electron");
  const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows().find(candidate => !candidate.isDestroyed());
  if (window == null) throw new Error("Open the Praxa window to review this routine change.");
  const action = proposal.action === "create" ? "Create" : proposal.action === "update" ? "Update" : proposal.action === "resume" ? "Resume" : "Delete";
  const result = await dialog.showMessageBox(window, {
    type: "warning",
    title: "Praxa routine review",
    message: `${action} this routine for ${proposal.agentName}?`,
    detail: [
      `Bot: ${proposal.agentName} (${proposal.agentId})`,
      proposal.taskPrompt && `Requested task:\n${proposal.taskPrompt}`,
      proposal.before != null && configurationDetail(proposal.action === "delete" ? "Routine to delete:" : "Current routine:", proposal.before),
      proposal.after != null && configurationDetail("Proposed routine:", proposal.after),
      proposal.action === "delete" ? "This deletes the saved routine and its run history." : "An enabled routine may act while you are away. Existing connected-app and tool permissions still apply. This approval covers only the configuration shown above.",
    ].filter(Boolean).join("\n\n"),
    buttons: ["Cancel", action], defaultId: 0, cancelId: 0, noLink: true, signal,
  });
  signal.throwIfAborted();
  return result.response === 1;
}

/** Main-process human review authority. Saving remains in the scoped coordinator tool. */
export function createRoutedRoutineReviewController(options: {
  readonly getAccount: () => Promise<Account>;
  /** Resolve the actual bot and its saved routines from the active account's host. */
  readonly getAgentRoutines: (agentId: string) => Promise<RoutineReviewAgent | null | undefined>;
  readonly approve?: (proposal: RoutedRoutineReviewProposal, signal: AbortSignal) => Promise<boolean>;
}) {
  const approve = options.approve ?? routineApproval;
  const active = new Map<string, AbortController>();
  const attemptedProposals = new Set<string>();
  const attemptedCalls = new Set<string>();
  let epoch = 0;
  let disposed = false;
  const key = (agentId: string, proposalId: string) => `${agentId}\0${proposalId}`;
  const bind = async (expectedEpoch: number, signal: AbortSignal, expectedSlot?: string): Promise<string> => {
    signal.throwIfAborted();
    if (disposed || epoch !== expectedEpoch) throw new Error("The routine review ended because the account or coordinator changed.");
    const slot = accountSlot(await withProviderAbort(options.getAccount, signal));
    signal.throwIfAborted();
    if (disposed || epoch !== expectedEpoch || expectedSlot != null && slot !== expectedSlot) throw new Error("The routine review ended because the account changed.");
    return slot;
  };
  const readCurrent = async (proposal: RoutedRoutineReviewProposal, expectedEpoch: number, slot: string, signal: AbortSignal): Promise<string> => {
    await bind(expectedEpoch, signal, slot);
    const agent = await withProviderAbort(() => options.getAgentRoutines(proposal.agentId), signal);
    await bind(expectedEpoch, signal, slot);
    if (agent == null || !Array.isArray(agent.routines) || agent.routines.length > 50) throw new Error("This bot is no longer available in the active account.");
    const agentName = token(agent.agentName, "bot name", 200);
    if (proposal.before != null) {
      const matches = agent.routines.filter(row => record(row)?.id === proposal.routineId);
      if (matches.length !== 1) throw new Error("The saved routine was not found uniquely for this bot. List its routines and prepare a fresh proposal.");
      if (!routedRoutineSpecEquals(savedConfig(matches[0]), proposal.before)) throw new Error("The saved routine changed while this proposal was being reviewed. No change was made; list it and prepare a fresh proposal.");
    }
    return agentName;
  };
  const reset = () => {
    epoch += 1;
    for (const controller of active.values()) controller.abort(new Error("The routine review session has ended."));
    active.clear();
    attemptedProposals.clear();
    attemptedCalls.clear();
  };
  return {
    async reviewRoutedRoutineMutation(value: unknown): Promise<{ approved: boolean }> {
      const proposal = parseRoutedRoutineReviewProposal(value);
      if (!digestMatches(proposal)) throw new Error("The routine proposal digest does not match the configuration to review.");
      if (disposed) throw new Error("The routine review session has ended.");
      const proposalKey = key(proposal.agentId, proposal.proposalId);
      if (attemptedProposals.has(proposalKey)) throw new Error("This routine proposal was already attempted and will not be replayed.");
      if (active.size !== 0) throw new Error("Another routine review is open. Finish or cancel it before proposing another change.");
      // Do not evict old attempts and thereby silently permit replay during a long session.
      if (attemptedProposals.size >= 2_000) throw new Error("This review session has reached its proposal limit. Reopen the app before reviewing a fresh routine change.");
      const controller = new AbortController();
      const expectedEpoch = epoch;
      active.set(proposalKey, controller);
      attemptedProposals.add(proposalKey);
      try {
        const slot = await bind(expectedEpoch, controller.signal);
        const callKey = `${slot}\0${proposal.agentId}\0${proposal.sessionId}\0${proposal.toolCallId}`;
        if (attemptedCalls.has(callKey)) throw new Error("This routine tool call was already reviewed and will not be replayed.");
        attemptedCalls.add(callKey);
        const agentName = await readCurrent(proposal, expectedEpoch, slot, controller.signal);
        // Display the host roster's name, never a provider-supplied name. Clone so a
        // presentation port cannot change the configuration checked after review.
        const shown = structuredClone(proposal);
        shown.agentName = agentName;
        shown.digest = routedRoutineReviewDigest(shown);
        const allowed = await withProviderAbort(() => approve(shown, controller.signal), controller.signal);
        await bind(expectedEpoch, controller.signal, slot);
        if (allowed !== true) return { approved: false };
        const currentName = await readCurrent(proposal, expectedEpoch, slot, controller.signal);
        if (currentName !== agentName) throw new Error("The bot changed while this routine was being reviewed. Prepare a fresh proposal.");
        return { approved: true };
      } finally {
        if (active.get(proposalKey) === controller) active.delete(proposalKey);
      }
    },
    cancelRoutedRoutineMutation(value: unknown) {
      const row = record(value);
      if (row == null || Object.keys(row).some(field => field !== "agentId" && field !== "proposalId")) throw new Error("Invalid routine review cancellation.");
      const agentId = token(row.agentId, "bot id");
      const proposalId = token(row.proposalId, "proposal id");
      if (!isSafeFolderId(agentId)) throw new Error("Invalid routine review bot id.");
      const controller = active.get(key(agentId, proposalId));
      controller?.abort(new Error("The routine review was cancelled."));
      return { cancelled: controller != null };
    },
    reset,
    dispose() { disposed = true; reset(); },
  };
}
