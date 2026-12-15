import type { DesktopPreferences } from "../../shared/desktop-preferences.js";
import {
  SandOsNotificationDecider,
  buildNotificationContent,
  toNotificationSnapshot,
  type NotificationAgent,
  type NotificationTransition,
} from "../../shared/os-notification.js";
import type { RoutedAutomationNotificationEvent } from "./routed-automation-notification.js";

export interface DesktopNotificationPort {
  on(event: "click", listener: () => void): void;
  once(event: "close", listener: () => void): void;
  show(): void;
  close(): void;
}

export interface NotificationWindowPort {
  isFocused(): boolean;
  isMinimized(): boolean;
  restore(): void;
  show(): void;
  focus(): void;
}

export class SandOsNotificationManager {
  private decider = new SandOsNotificationDecider();
  private readonly active = new Set<DesktopNotificationPort>();
  private hasSeededBaseline = false;
  private generation = 0;
  private preSeedDeltas: Array<{ readonly agent: NotificationAgent }> = [];

  constructor(private readonly deps: {
    readonly getWindow: () => NotificationWindowPort | null;
    readonly isSupported: () => boolean;
    readonly createNotification: (options: { readonly title: string; readonly body: string; readonly silent: boolean; readonly urgency: "critical" | "normal" }) => DesktopNotificationPort;
    readonly openAgent: (agentId: string) => void;
    readonly now?: () => number;
    readonly getPreferences?: () => Pick<DesktopPreferences, "notifyOnCompletion" | "notifyOnAttention" | "notificationSound">;
  }) {}

  handleAgentsEvent(event: { readonly agents: readonly NotificationAgent[] }): void {
    const window = this.deps.getWindow();
    if (window == null || !this.deps.isSupported()) return;
    const transitions = this.decider.decide({ agents: event.agents.map(toNotificationSnapshot), isWindowFocused: window.isFocused(), nowMs: (this.deps.now ?? Date.now)() });
    this.flushPreSeedDeltas();
    for (const transition of transitions) this.show(transition);
  }

  handleAgentUpsertedEvent(event: { readonly agent: NotificationAgent }): void {
    if (!this.hasSeededBaseline) { this.preSeedDeltas.push(event); return; }
    this.processDelta(event);
  }

  seedBaseline(agents: readonly NotificationAgent[]): void {
    this.decider.seedBaseline(agents.map(toNotificationSnapshot));
    this.flushPreSeedDeltas();
  }

  onRoutedAutomationResponse(event: RoutedAutomationNotificationEvent): boolean {
    const window = this.deps.getWindow();
    if (window == null || !this.deps.isSupported()) return false;
    const transitions = this.decider.decideRoutedReply({
      ...toNotificationSnapshot(event.agent),
      lastMessageId: event.messageId,
      lastMessagePreview: `${event.automationName}: ${event.summary}`,
    }, { isWindowFocused: window.isFocused(), nowMs: (this.deps.now ?? Date.now)() });
    return transitions.some((transition) => this.show(transition));
  }

  forget(agentId: string): void { this.decider.forget(agentId); }

  reset(): void {
    this.generation += 1;
    this.decider = new SandOsNotificationDecider();
    this.hasSeededBaseline = false;
    this.preSeedDeltas = [];
    for (const notification of this.active) notification.close();
    this.active.clear();
  }

  private processDelta(event: { readonly agent: NotificationAgent }): void {
    const snapshot = toNotificationSnapshot(event.agent);
    const window = this.deps.getWindow();
    if (window == null || !this.deps.isSupported()) { this.decider.observeAgent(snapshot); return; }
    for (const transition of this.decider.decideAgent(snapshot, { isWindowFocused: window.isFocused(), nowMs: (this.deps.now ?? Date.now)() })) this.show(transition);
  }

  private flushPreSeedDeltas(): void {
    if (this.hasSeededBaseline) return;
    this.hasSeededBaseline = true;
    const buffered = this.preSeedDeltas;
    this.preSeedDeltas = [];
    for (const event of buffered) this.processDelta(event);
  }

  private show(transition: NotificationTransition): boolean {
    const preferences = this.deps.getPreferences?.();
    if (preferences != null && !(transition.kind === "agent-done" ? preferences.notifyOnCompletion : preferences.notifyOnAttention)) return false;
    const { title, body } = buildNotificationContent(transition);
    const notification = this.deps.createNotification({ title, body, silent: preferences == null ? transition.kind === "agent-done" : !preferences.notificationSound, urgency: transition.kind === "agent-needs-input" ? "critical" : "normal" });
    const generation = this.generation;
    notification.on("click", () => { if (generation === this.generation) this.focusAgent(transition.agentId); });
    notification.once("close", () => this.active.delete(notification));
    this.active.add(notification);
    notification.show();
    return true;
  }

  private focusAgent(agentId: string): void {
    const window = this.deps.getWindow();
    if (window != null) {
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
    }
    this.deps.openAgent(agentId);
  }
}
