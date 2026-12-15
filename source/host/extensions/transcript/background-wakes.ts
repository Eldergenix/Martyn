import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  buildAdminBroadcastWakePrompt,
  clampAgentMessage,
} from "../../agents/agent-messaging.js";
import { sandErrorDetail } from "../../ports/telemetry.js";
import {
  buildChannelDeliveryFailureWakePrompt,
  buildChannelInboundWakePrompt,
  buildChannelOutboundMessage,
  humanizeChannelDeliveryFailure,
} from "../../../shared/channel-messaging.js";
import { formatChannelAddress } from "../../../shared/channels.js";
import type { SandInferenceProvider } from "../../../shared/inference-router.js";
import { SandSettingsStore } from "../../../shared/node/settings/sand-settings-store.js";
import {
  buildRoutedTimelineEventWakePrompt,
  type RoutedTimelineEventWake,
} from "../../../shared/routed-timeline-events.js";
import { buildTimelineEventWakePrompt } from "../../../shared/sand-timeline-events.js";
import { getSandRootDir } from "../../host-paths.js";
import { isSafeFolderId } from "../../storage/folder-id.js";
import { AgentToAgentMessaging } from "./agent-to-agent-messaging.js";
import { describeAgentRunError } from "./agent-run-error.js";
import { CompletionRevivals } from "./completion-revivals.js";
import { AgentGoneError } from "./session-runtime.js";
import { collectInboundImages } from "./send-message-shaping.js";
import { nextEntryId } from "./transcript-entry-ids.js";
import { getTranscript } from "./transcript-store.js";
import { classifyAgentError } from "./turn-runtime.js";
import type { TranscriptManagerLike } from "./transcript-hub.js";

export function distinctChannelAddresses(
  envelopes: readonly { address: any }[],
): string[] {
  return [
    ...new Set(
      envelopes.map((envelope) => formatChannelAddress(envelope.address)),
    ),
  ];
}

export class BackgroundWakes {
  readonly pendingInbound = new Map<string, any[]>();
  readonly revivingInboundAgentIds = new Set<string>();
  readonly pendingChannelFailures = new Map<string, any[]>();
  readonly revivingChannelFailureAgentIds = new Set<string>();
  readonly pendingEventWakes = new Map<string, any[]>();
  readonly revivingEventAgentIds = new Set<string>();
  private readonly claimingEventAgentIds = new Set<string>();
  private readonly issuedEventWakes = new Map<
    string,
    { readonly agentId: string; readonly session: any }
  >();
  private disposed = false;
  readonly dmPreemptedWakeAgentIds = new Set<string>();
  readonly completionRevivals: CompletionRevivals;
  readonly agentToAgent: AgentToAgentMessaging;
  readonly pendingSubagentCompletions;
  readonly revivingSubagentAgentIds;
  readonly pendingShellCompletions;
  readonly revivingShellAgentIds;
  readonly pendingAgentInbound;

  constructor(
    readonly tm: TranscriptManagerLike,
    private readonly getInferenceProvider: () => SandInferenceProvider = () =>
      new SandSettingsStore(
        join(getSandRootDir(), "settings.json"),
      ).getInferenceProvider(),
  ) {
    this.completionRevivals = new CompletionRevivals(tm);
    this.agentToAgent = new AgentToAgentMessaging(tm);
    this.pendingSubagentCompletions =
      this.completionRevivals.pendingSubagentCompletions;
    this.revivingSubagentAgentIds =
      this.completionRevivals.revivingSubagentAgentIds;
    this.pendingShellCompletions =
      this.completionRevivals.pendingShellCompletions;
    this.revivingShellAgentIds = this.completionRevivals.revivingShellAgentIds;
    this.pendingAgentInbound = this.agentToAgent.pendingAgentInbound;
  }
  handleBackgroundSubagentCompletion(
    ...args: Parameters<
      CompletionRevivals["handleBackgroundSubagentCompletion"]
    >
  ): void {
    this.completionRevivals.handleBackgroundSubagentCompletion(...args);
  }
  handleBackgroundShellCompletion(
    ...args: Parameters<CompletionRevivals["handleBackgroundShellCompletion"]>
  ): void {
    this.completionRevivals.handleBackgroundShellCompletion(...args);
  }
  reviveForSubagentCompletions(agentId: string) {
    return this.completionRevivals.reviveForSubagentCompletions(agentId);
  }
  reviveForShellCompletions(agentId: string) {
    return this.completionRevivals.reviveForShellCompletions(agentId);
  }
  sendToAgent(...args: Parameters<AgentToAgentMessaging["sendToAgent"]>) {
    return this.agentToAgent.sendToAgent(...args);
  }
  appendAgentOutboundEntry(
    ...args: Parameters<AgentToAgentMessaging["appendAgentOutboundEntry"]>
  ): void {
    this.agentToAgent.appendAgentOutboundEntry(...args);
  }

  deliverToChannel(
    runSession: any,
    message: unknown,
    addressToken: string,
  ): void {
    const agentId = runSession?.id ?? this.tm.sessions.activeSession?.id;
    if (agentId == null) return;
    const outbound = buildChannelOutboundMessage(message as any);
    if (outbound == null) return;
    void this.tm
      .channelDelivery(agentId, addressToken, outbound)
      .catch((error: unknown) => {
        const rawDetail =
          error instanceof Error ? error.message : "Channel delivery failed";
        const reason = humanizeChannelDeliveryFailure(addressToken, rawDetail);
        this.tm.trayErrors.pushError({
          agentId,
          title: "Message not delivered",
          detail: reason,
        });
        this.queueChannelDeliveryFailure(agentId, { addressToken, reason });
      });
  }
  queueChannelDeliveryFailure(agentId: string, failure: unknown): void {
    if (
      this.tm.pendingWakes.enqueuePendingWake(
        this.pendingChannelFailures,
        agentId,
        [failure],
      )
    )
      void this.reviveForChannelFailures(agentId);
  }
  async reviveForChannelFailures(agentId: string): Promise<void> {
    if (
      !this.tm.execution.canExecute ||
      this.revivingChannelFailureAgentIds.has(agentId)
    )
      return;
    this.revivingChannelFailureAgentIds.add(agentId);
    try {
      while ((this.pendingChannelFailures.get(agentId)?.length ?? 0) > 0) {
        const failures = this.pendingChannelFailures.get(agentId) ?? [];
        this.pendingChannelFailures.delete(agentId);
        if (!(await this.runChannelFailureWake(agentId, failures))) {
          this.pendingChannelFailures.set(agentId, [
            ...failures,
            ...(this.pendingChannelFailures.get(agentId) ?? []),
          ]);
          break;
        }
      }
    } finally {
      this.revivingChannelFailureAgentIds.delete(agentId);
    }
  }
  async runChannelFailureWake(
    agentId: string,
    failures: readonly any[],
  ): Promise<boolean> {
    if (failures.length === 0) return true;
    if (!this.tm.execution.canExecute) return false;
    let session: any;
    try {
      session = await this.tm.sessions.resolveBackgroundSession(agentId);
    } catch (error) {
      return error instanceof AgentGoneError;
    }
    if (this.tm.groupChat.isGroupSession(session)) return true;
    await this.runBackgroundWake(
      session,
      "connector",
      "channel-failure",
      async (runner) => {
        await runner.run(buildChannelDeliveryFailureWakePrompt(failures), {
          hidden: true,
          ...this.tm.widgetResponses.collectUnansweredQuestionPrompts(session),
        });
      },
      "Delivery-failure follow-up failed",
      "channel_failure",
    );
    return true;
  }

  wakeForInbound(agentId: string, envelope: unknown): void {
    if (
      this.tm.pendingWakes.enqueuePendingWake(this.pendingInbound, agentId, [
        envelope,
      ])
    )
      void this.reviveForInbound(agentId);
  }
  async reviveForInbound(agentId: string): Promise<void> {
    if (
      !this.tm.execution.canExecute ||
      this.revivingInboundAgentIds.has(agentId)
    )
      return;
    this.revivingInboundAgentIds.add(agentId);
    try {
      while ((this.pendingInbound.get(agentId)?.length ?? 0) > 0) {
        const envelopes = this.pendingInbound.get(agentId) ?? [];
        this.pendingInbound.delete(agentId);
        await this.runInboundWake(agentId, envelopes);
      }
    } finally {
      this.revivingInboundAgentIds.delete(agentId);
    }
  }
  async runInboundWake(
    agentId: string,
    envelopes: readonly any[],
  ): Promise<void> {
    if (envelopes.length === 0 || !this.tm.execution.canExecute) return;
    let session: any;
    try {
      session = await this.tm.sessions.resolveBackgroundSession(agentId);
    } catch {
      return;
    }
    if (
      this.tm.groupChat.isGroupSession(session) ||
      this.tm.groupChat.isRemoteRoomSession(session)
    )
      return;
    this.appendChannelInboundEntries(
      session,
      envelopes.filter((envelope) => envelope.isDisplayed !== true),
    );
    const sourceAddresses = distinctChannelAddresses(envelopes);
    const runner = this.tm.runnerRegistry.getRunner(session);
    this.tm.runLifecycle.beginSessionRun(session);
    await this.tm.runLifecycle.enqueueExclusiveRun(
      session.id,
      async () => {
        this.tm.turnRuntime.activeRequestPrompts.delete(session.id);
        this.tm.turnRuntime.activeRequestSources.set(session.id, "connector");
        this.dmPreemptedWakeAgentIds.delete(session.id);
        try {
          this.notifyChannelActivity(session.id, sourceAddresses, true);
          const result = await runner.run(
            buildChannelInboundWakePrompt(envelopes),
            {
              hidden: true,
              ...this.tm.widgetResponses.collectUnansweredQuestionPrompts(
                session,
              ),
              selectedImages: collectInboundImages(envelopes),
            },
          );
          const preempted = this.dmPreemptedWakeAgentIds.delete(session.id);
          if (result.aborted && result.quiescedForUpgrade !== true) {
            if (!preempted || this.tm.sessions.isAgentGone(agentId)) return;
            const redrivable = envelopes
              .filter((envelope) => envelope.isRedriven !== true)
              .map((envelope) => ({
                ...envelope,
                isDisplayed: true,
                isRedriven: true,
              }));
            if (redrivable.length > 0)
              this.pendingInbound.set(agentId, [
                ...redrivable,
                ...(this.pendingInbound.get(agentId) ?? []),
              ]);
            return;
          }
          if (!result.aborted && result.sentMessageCount === 0)
            await this.tm.automationRuntime.ensureHiddenTurnReply(runner);
          await this.tm.roster.emitAgentUpdate(session.id);
        } catch (error) {
          this.reportWakeError(
            session,
            "connector",
            "Channel message follow-up failed",
            error,
          );
        } finally {
          this.notifyChannelActivity(session.id, sourceAddresses, false);
          this.tm.runLifecycle.endSessionRun(session);
        }
      },
      { lane: "background", source: "connector" },
    );
  }
  notifyChannelActivity(
    agentId: string,
    addresses: readonly string[],
    isActive: boolean,
  ): void {
    for (const address of addresses)
      this.tm.channelActivity?.(agentId, address, isActive);
  }
  appendChannelInboundEntries(session: any, envelopes: readonly any[]): void {
    const isActive = session.id === this.tm.sessions.activeSession?.id;
    for (const envelope of envelopes) {
      const entry = {
        kind: "message",
        id: nextEntryId(
          isActive ? getTranscript() : session.db.getTranscriptEntries(),
          "user-message",
        ),
        role: "user",
        content: envelope.text,
        isStreaming: false,
        timestampMs: envelope.timestampMs,
        channel: formatChannelAddress(envelope.address),
        channelSender: envelope.sender,
      };
      if (isActive) this.tm.appendEntry(entry);
      else session.db.appendTranscriptEntry(entry);
    }
    if (!isActive) {
      this.tm.sessionStore.markSessionActivity(session);
      void this.tm.roster.emitAgentUpdate(session.id);
    }
  }

  async broadcastToAgents(
    targets: "all" | readonly string[],
    message: string,
  ): Promise<{ total: number; scheduled: number }> {
    const text = clampAgentMessage(message);
    if (text.length === 0 || !this.tm.execution.canExecute)
      return { total: 0, scheduled: 0 };
    const ids =
      targets === "all"
        ? await this.tm.sessionStore.listAgentIds()
        : [...new Set(targets)];
    let scheduled = 0;
    for (const id of ids)
      if (await this.scheduleBroadcast(id, text)) scheduled += 1;
    return { total: ids.length, scheduled };
  }
  async scheduleBroadcast(agentId: string, message: string): Promise<boolean> {
    if (this.tm.sessions.isAgentGone(agentId)) return false;
    let session: any;
    try {
      session = await this.tm.sessions.resolveBackgroundSession(agentId);
    } catch {
      return false;
    }
    if (
      this.tm.groupChat.isGroupSession(session) ||
      this.tm.groupChat.isRemoteRoomSession(session)
    )
      return false;
    void this.runBackgroundWake(
      session,
      "broadcast",
      "broadcast",
      async (runner) => {
        const result = await runner.run(
          buildAdminBroadcastWakePrompt(message),
          { hidden: true },
        );
        if (!result.aborted && result.sentMessageCount === 0)
          await this.tm.automationRuntime.ensureHiddenTurnReply(runner);
      },
      "Broadcast message failed",
    );
    return true;
  }

  emitTimelineEvent(agentId: string, event: unknown): void {
    if (!this.disposed && !this.tm.disposed && !this.tm.sessions.isAgentGone(agentId))
      void this.recordTimelineEvent(agentId, event);
  }
  async recordTimelineEvent(agentId: string, event: unknown): Promise<void> {
    let session: any;
    try {
      session = await this.tm.sessions.resolveBackgroundSession(agentId);
    } catch {
      return;
    }
    if (
      this.disposed ||
      this.tm.disposed ||
      this.tm.sessions.isAgentGone(agentId) ||
      this.tm.groupChat.isGroupSession(session) ||
      this.tm.groupChat.isRemoteRoomSession(session)
    )
      return;
    this.appendTimelineEventEntry(session, event);
    if (!this.tm.runLifecycle.runningAgentIds().has(agentId))
      this.queueEventWake(agentId, event);
  }
  appendTimelineEventEntry(session: any, event: unknown): void {
    const entry = {
      kind: "event",
      id: `event-${randomUUID()}`,
      event,
      timestampMs: Date.now(),
    };
    if (session.id === this.tm.sessions.activeSession?.id)
      this.tm.appendEntry(entry);
    else session.db.appendTranscriptEntry(entry);
  }
  queueEventWake(agentId: string, event: unknown): void {
    if (this.disposed || this.tm.disposed) return;
    if (
      this.tm.pendingWakes.enqueuePendingWake(this.pendingEventWakes, agentId, [
        event,
      ])
    )
      void this.reviveForEvents(agentId);
  }
  async reviveForEvents(agentId: string): Promise<void> {
    if (
      this.disposed ||
      this.tm.disposed ||
      this.getInferenceProvider() !== "cursor" ||
      !this.tm.execution.canExecute ||
      this.claimingEventAgentIds.has(agentId) ||
      this.revivingEventAgentIds.has(agentId)
    )
      return;
    this.revivingEventAgentIds.add(agentId);
    try {
      while (
        !this.disposed &&
        !this.tm.disposed &&
        this.getInferenceProvider() === "cursor" &&
        (this.pendingEventWakes.get(agentId)?.length ?? 0) > 0
      ) {
        const events = this.pendingEventWakes.get(agentId) ?? [];
        this.pendingEventWakes.delete(agentId);
        try {
          await this.runEventWake(agentId, events);
        } catch (error) {
          console.error(
            `[transcript-manager] event wake revival failed for ${agentId}:`,
            error,
          );
        }
      }
    } finally {
      this.revivingEventAgentIds.delete(agentId);
    }
  }
  async runEventWake(agentId: string, events: readonly any[]): Promise<void> {
    if (events.length === 0 || this.disposed || this.tm.disposed) return;
    if (this.getInferenceProvider() !== "cursor") {
      this.restoreEventWake(agentId, events);
      return;
    }
    if (!this.tm.execution.canExecute) return;
    let session: any;
    try {
      session = await this.tm.sessions.resolveBackgroundSession(agentId);
    } catch {
      return;
    }
    if (
      this.disposed ||
      this.tm.disposed ||
      this.tm.sessions.isAgentGone(agentId) ||
      this.tm.groupChat.isGroupSession(session) ||
      this.tm.groupChat.isRemoteRoomSession(session)
    )
      return;
    if (this.getInferenceProvider() !== "cursor") {
      this.restoreEventWake(agentId, events);
      return;
    }
    await this.runBackgroundWake(
      session,
      "event",
      "event",
      async (runner) => {
        if (this.disposed || this.tm.disposed) return;
        if (this.getInferenceProvider() !== "cursor") {
          this.restoreEventWake(agentId, events);
          return;
        }
        await runner.run(buildTimelineEventWakePrompt(events), {
          hidden: true,
          isSilenceAllowed: true,
        });
      },
      "Timeline event follow-up failed",
    );
  }

  private restoreEventWake(agentId: string, events: readonly any[]): void {
    if (this.disposed || this.tm.disposed || this.tm.sessions.isAgentGone(agentId)) return;
    this.pendingEventWakes.set(agentId, [
      ...events,
      ...(this.pendingEventWakes.get(agentId) ?? []),
    ]);
  }

  async takeRoutedTimelineEventWakes(value: unknown): Promise<RoutedTimelineEventWake[]> {
    const args = value as { limit?: unknown; excludeAgentIds?: unknown };
    if (
      args == null ||
      typeof args !== "object" ||
      Array.isArray(args) ||
      !Number.isSafeInteger(args.limit) ||
      (args.limit as number) < 0 ||
      (args.limit as number) > 32 ||
      !Array.isArray(args.excludeAgentIds) ||
      args.excludeAgentIds.length > 1_000 ||
      args.excludeAgentIds.some(id => !isSafeFolderId(id) || id.length > 200)
    )
      throw new Error("Malformed timeline event wake request");
    if (this.disposed || this.tm.disposed) return [];
    if (this.getInferenceProvider() === "cursor") {
      for (const agentId of this.pendingEventWakes.keys()) void this.reviveForEvents(agentId);
      return [];
    }
    const excluded = new Set<string>(args.excludeAgentIds);
    const wakes: RoutedTimelineEventWake[] = [];
    for (const agentId of [...this.pendingEventWakes.keys()]) {
      if (wakes.length >= (args.limit as number) || this.disposed || this.tm.disposed) break;
      if (this.getInferenceProvider() === "cursor") break;
      if (this.tm.sessions.isAgentGone(agentId)) {
        this.pendingEventWakes.delete(agentId);
        continue;
      }
      if (
        excluded.has(agentId) ||
        this.claimingEventAgentIds.has(agentId) ||
        this.revivingEventAgentIds.has(agentId) ||
        this.tm.runLifecycle.runningAgentIds().has(agentId)
      )
        continue;
      // Reserve before resolving a session: concurrent drain requests must not
      // claim the same in-memory batch while that asynchronous work is pending.
      this.claimingEventAgentIds.add(agentId);
      try {
        let session: any;
        try { session = await this.tm.sessions.resolveBackgroundSession(agentId); }
        catch { continue; }
        if (this.disposed || this.tm.disposed || this.getInferenceProvider() === "cursor") continue;
        if (
          session?.id !== agentId ||
          this.tm.sessions.isAgentGone(agentId) ||
          this.tm.groupChat.isGroupSession(session) ||
          this.tm.groupChat.isRemoteRoomSession(session)
        ) {
          this.pendingEventWakes.delete(agentId);
          continue;
        }
        if (this.tm.runLifecycle.runningAgentIds().has(agentId)) continue;
        const events = this.pendingEventWakes.get(agentId) ?? [];
        if (events.length === 0) continue;
        const wake: RoutedTimelineEventWake = {
          agentId,
          wakeId: `timeline-event-${randomUUID()}`,
          prompt: buildRoutedTimelineEventWakePrompt(events),
          runToken: randomUUID(),
        };
        this.pendingEventWakes.delete(agentId);
        this.issuedEventWakes.set(wake.runToken, { agentId, session });
        wakes.push(wake);
      } finally {
        this.claimingEventAgentIds.delete(agentId);
      }
    }
    if (!this.disposed && !this.tm.disposed && this.getInferenceProvider() === "cursor")
      for (const agentId of this.pendingEventWakes.keys()) void this.reviveForEvents(agentId);
    return wakes;
  }

  async finishRoutedTimelineEventWake(value: unknown): Promise<void> {
    const args = value as { runToken?: unknown; status?: unknown; detail?: unknown; delivered?: unknown };
    if (
      args == null ||
      typeof args !== "object" ||
      Array.isArray(args) ||
      typeof args.runToken !== "string" ||
      !["ok", "error"].includes(String(args.status)) ||
      (args.detail !== undefined && (typeof args.detail !== "string" || args.detail.length > 100_000)) ||
      typeof args.delivered !== "boolean"
    )
      throw new Error("Malformed timeline event wake completion");
    const run = this.issuedEventWakes.get(args.runToken);
    if (run == null) throw new Error("Timeline event wake completion token was not issued by this host");
    // Consume the token before publishing any side effects; an unknown transport
    // result must never allow a second arrival, error report, or replay.
    this.issuedEventWakes.delete(args.runToken);
    if (this.disposed || this.tm.disposed || this.tm.sessions.isAgentGone(run.agentId)) return;
    if (args.delivered) {
      if (this.tm.sessions.activeSession?.id === run.agentId)
        this.tm.sessions.markActiveSessionArrival(run.session);
      else this.tm.sessionStore.markSessionActivity(run.session);
    }
    if (args.status === "error")
      this.reportWakeError(
        run.session,
        "event",
        "Timeline event follow-up failed",
        new Error((args.detail as string | undefined) || "Timeline event follow-up failed"),
      );
    await this.tm.roster.emitAgentUpdate(run.agentId);
  }

  dispose(): void {
    this.disposed = true;
    this.pendingEventWakes.clear();
    this.claimingEventAgentIds.clear();
    this.issuedEventWakes.clear();
  }
  hasRunningBackgroundShellWork(): boolean {
    for (const runner of this.tm.runnerRegistry.runners.values())
      if (runner.hasRunningBackgroundShellWork()) return true;
    return false;
  }

  private async runBackgroundWake(
    session: any,
    requestSource: string,
    queueSource: string,
    run: (runner: any) => Promise<unknown>,
    trayTitle: string,
    errorSource = requestSource,
  ): Promise<void> {
    const runner = this.tm.runnerRegistry.getRunner(session);
    this.tm.runLifecycle.beginSessionRun(session);
    await this.tm.runLifecycle.enqueueExclusiveRun(
      session.id,
      async () => {
        this.tm.turnRuntime.activeRequestPrompts.delete(session.id);
        this.tm.turnRuntime.activeRequestSources.set(session.id, requestSource);
        try {
          await run(runner);
          await this.tm.roster.emitAgentUpdate(session.id);
        } catch (error) {
          this.reportWakeError(session, errorSource, trayTitle, error);
        } finally {
          this.tm.runLifecycle.endSessionRun(session);
        }
      },
      { lane: "background", source: queueSource },
    );
  }
  private reportWakeError(
    session: any,
    source: string,
    title: string,
    error: unknown,
  ): void {
    this.tm.telemetry.reportAgentError({
      source,
      conversationId: session.id,
      requestId: this.tm.runLifecycle.lastRequestIdBySession.get(session.id),
      error: classifyAgentError(error),
      detail: sandErrorDetail(error),
    });
    this.tm.trayErrors.pushError({
      agentId: session.id,
      title,
      ...describeAgentRunError(error),
    });
  }
}
