import type { NotificationAgent } from "../../shared/os-notification.js";

export interface RoutedAutomationNotification {
  readonly agentId: string;
  readonly runId: string;
  readonly messageId: string;
  readonly automationName: string;
  readonly summary: string;
}

export interface RoutedAutomationNotificationEvent {
  readonly agent: NotificationAgent;
  readonly messageId: string;
  readonly automationName: string;
  readonly summary: string;
}

type Account = { readonly kind: string; readonly authId?: string; readonly email?: string };

function textField(value: unknown, name: string, maxLength: number, multiline = false): string {
  if (typeof value !== "string" || !value.trim() || value.length > maxLength || (multiline ? /[\x00-\x08\x0b\x0c\x0e-\x1f]/ : /[\x00-\x1f]/).test(value)) {
    throw new Error(`Invalid routine notification ${name}.`);
  }
  return value.trim();
}

function parseRequest(value: unknown): RoutedAutomationNotification {
  if (typeof value !== "object" || value == null || Array.isArray(value)) throw new Error("Invalid routine notification request.");
  const row = value as Record<string, unknown>;
  return {
    agentId: textField(row.agentId, "agent ID", 200),
    runId: textField(row.runId, "run ID", 200),
    messageId: textField(row.messageId, "message ID", 200),
    automationName: textField(row.automationName, "name", 160),
    summary: textField(row.summary, "summary", 8_000, true),
  };
}

function accountSlot(account: Account): string | null {
  if (account.kind !== "logged-in") return null;
  const slot = account.authId ?? account.email;
  return typeof slot === "string" && slot.length > 0 && slot.length <= 1_024 && !/[\x00-\x1f]/.test(slot) ? slot : null;
}

/** Notifications follow live account/agent preferences, never a caller's copied roster. */
export function createRoutedAutomationNotificationController(options: {
  readonly getAccount: () => Promise<Account>;
  readonly getAgent: (agentId: string) => Promise<NotificationAgent | undefined>;
  readonly notify: (event: RoutedAutomationNotificationEvent) => boolean;
}) {
  const completed = new Set<string>();
  let epoch = 0;
  let disposed = false;

  const reset = () => { epoch += 1; completed.clear(); };

  return {
    async notifyRoutedAutomationResponse(value: unknown): Promise<{ notified: boolean }> {
      const request = parseRequest(value);
      const expectedEpoch = epoch;
      if (disposed) return { notified: false };
      const slot = accountSlot(await options.getAccount());
      if (slot == null || disposed || expectedEpoch !== epoch) return { notified: false };
      const key = `${slot}\0${request.runId}`;
      if (completed.has(key)) return { notified: false };
      // Claim before the asynchronous roster read so concurrent deliveries do not repeat.
      completed.add(key);
      if (completed.size > 2_000) completed.delete(completed.values().next().value!);
      const agent = await options.getAgent(request.agentId);
      const currentSlot = accountSlot(await options.getAccount());
      if (disposed || expectedEpoch !== epoch || slot !== currentSlot || agent?.id !== request.agentId) return { notified: false };
      if (agent.notifyOnUpdatesEnabled !== true || agent.isHiddenFromSidebar === true) return { notified: false };
      return { notified: options.notify({ agent, messageId: request.messageId, automationName: request.automationName, summary: request.summary }) };
    },
    reset,
    dispose() { disposed = true; reset(); },
  };
}
