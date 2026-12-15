import type { Routine, RoutineOccurrence } from "@praxa/agent-sdk";

export function describePraxaRoutine(routine: Routine): string {
  const trigger = routine.trigger;
  if (trigger.kind === "event") return `When ${trigger.eventType} occurs · ${routine.timezone}`;
  if (trigger.kind === "follow_up") return `Follow up by ${new Date(trigger.deadlineAt).toLocaleString("en-US", { timeZone: routine.timezone })}`;
  if (trigger.cadence === "once") return `${new Date(trigger.at!).toLocaleString("en-US", { timeZone: routine.timezone })} · ${routine.timezone}`;
  const weekdays = trigger.daysOfWeek?.map(day => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][day]).join(", ");
  const date = trigger.dayOfMonth == null ? "" : ` · day ${trigger.dayOfMonth}${trigger.month == null ? "" : ` of month ${trigger.month}`}`;
  return `${trigger.cadence}${weekdays ? ` (${weekdays})` : ""}${date} at ${String(trigger.hour).padStart(2, "0")}:${String(trigger.minute).padStart(2, "0")} · ${routine.timezone}`;
}

/** Desktop display only: pending and unknown occurrences never project as success. */
export function projectPraxaRoutine(routine: Routine, occurrences: readonly RoutineOccurrence[] = []) {
  const runs = occurrences.map(occurrence => ({ id: occurrence.id,
    status: occurrence.state === "completed" ? "ok" : ["pending", "admitted"].includes(occurrence.state) ? "running" : "error",
    startedAt: Date.parse(occurrence.occurredAt), event: occurrence.source,
    detail: occurrence.reason ?? occurrence.state.replaceAll("_", " "),
    cloudState: occurrence.state, ...(occurrence.submissionId ? { submissionId: occurrence.submissionId } : {}),
  }));
  return { id: routine.id, name: routine.title || routine.purpose.split("\n")[0] || "Routine",
    prompt: routine.purpose, trigger: routine.trigger, triggerDescription: describePraxaRoutine(routine),
    isEnabled: routine.status === "active", runs, createdAt: Date.parse(routine.createdAt),
    lastRunAt: routine.lastCompletedOccurrence == null ? null : Date.parse(routine.lastCompletedOccurrence),
    nextRunAt: routine.nextOccurrence == null ? null : Date.parse(routine.nextOccurrence),
    cloud: { conversationId: routine.conversationId, grantId: routine.grantId, timezone: routine.timezone,
      selectedAccountIds: routine.selectedAccountIds, attachmentIds: routine.attachmentIds, dataScope: routine.dataScope,
      notificationPolicy: routine.notificationPolicy, budget: routine.budget, expiresAt: routine.expiresAt,
      expectedRevision: routine.revision, status: routine.status },
  };
}
