import type { RoutineTrigger, RoutineCreate, RoutineUpdate, InstallationRegistration, InstallationUpdate, NotificationPreferences, BrowserHumanInputRequest } from "@praxa/sdk";
import type { PraxaClient } from "@praxa/agent-sdk";

type CreateRoutine = Parameters<PraxaClient["routines"]["create"]>[0];
type UpdateRoutine = Parameters<PraxaClient["routines"]["update"]>[1];
type RegisterInstallation = Parameters<PraxaClient["installations"]["register"]>[0];
type UpdateInstallation = Parameters<PraxaClient["installations"]["update"]>[1];

export function platformComputerInput(input: Parameters<PraxaClient["computer"]["input"]>[1]): BrowserHumanInputRequest {
  const event = input.event;
  return { leaseId: input.leaseId, event: event.type === "click" ? { type: event.type, x: event.x, y: event.y,
    ...(event.button === undefined ? {} : { button: event.button }) } : event };
}

/** Legacy Zod inputs permit explicit undefined; project those fields to omitted JSON keys. */
function trigger(input: CreateRoutine["trigger"]): RoutineTrigger {
  if (input.kind === "follow_up") return { kind: input.kind, submissionId: input.submissionId,
    deadlineAt: input.deadlineAt, usefulForMinutes: input.usefulForMinutes, ...(input.taskId === undefined ? {} : { taskId: input.taskId }) };
  if (input.kind === "event") return { kind: input.kind, source: input.source, eventType: input.eventType,
    filters: input.filters, usefulForMinutes: input.usefulForMinutes, ...(input.subscriptionId === undefined ? {} : { subscriptionId: input.subscriptionId }) };
  return { kind: input.kind, cadence: input.cadence, hour: input.hour, minute: input.minute, usefulForMinutes: input.usefulForMinutes,
    ...(input.at === undefined ? {} : { at: input.at }), ...(input.daysOfWeek === undefined ? {} : { daysOfWeek: input.daysOfWeek }),
    ...(input.dayOfMonth === undefined ? {} : { dayOfMonth: input.dayOfMonth }), ...(input.month === undefined ? {} : { month: input.month }),
    ...(input.monitor === undefined ? {} : { monitor: input.monitor }) };
}
function policy(input: CreateRoutine["notificationPolicy"]) {
  return { delivery: input.delivery, categories: input.categories, urgency: input.urgency,
    ...(input.email === undefined ? {} : { email: input.email }) };
}
export function platformRoutineCreate(input: CreateRoutine): RoutineCreate {
  const { status, trigger: originalTrigger, notificationPolicy, ...required } = input;
  return { ...required, trigger: trigger(originalTrigger), notificationPolicy: policy(notificationPolicy),
    ...(status === undefined ? {} : { status }) };
}
export function platformRoutineUpdate(input: UpdateRoutine): RoutineUpdate {
  return { expectedRevision: input.expectedRevision,
    ...(input.title === undefined ? {} : { title: input.title }), ...(input.purpose === undefined ? {} : { purpose: input.purpose }),
    ...(input.trigger === undefined ? {} : { trigger: trigger(input.trigger) }), ...(input.timezone === undefined ? {} : { timezone: input.timezone }),
    ...(input.grantId === undefined ? {} : { grantId: input.grantId }), ...(input.selectedAccountIds === undefined ? {} : { selectedAccountIds: input.selectedAccountIds }),
    ...(input.attachmentIds === undefined ? {} : { attachmentIds: input.attachmentIds }), ...(input.dataScope === undefined ? {} : { dataScope: input.dataScope }),
    ...(input.notificationPolicy === undefined ? {} : { notificationPolicy: policy(input.notificationPolicy) }),
    ...(input.budget === undefined ? {} : { budget: input.budget }), ...(input.expiresAt === undefined ? {} : { expiresAt: input.expiresAt }) };
}
function preferences(input: NonNullable<RegisterInstallation["notificationPreferences"]>): NotificationPreferences {
  const categories = input.categories;
  return { enabled: input.enabled, categories: {
    ...(categories.approval === undefined ? {} : { approval: categories.approval }), ...(categories.change === undefined ? {} : { change: categories.change }),
    ...(categories.completion === undefined ? {} : { completion: categories.completion }), ...(categories.failure === undefined ? {} : { failure: categories.failure }),
    ...(categories.reminder === undefined ? {} : { reminder: categories.reminder }),
  }, ...(input.quietHours === undefined ? {} : { quietHours: input.quietHours }) };
}
function permissions(input: RegisterInstallation["permissions"]): InstallationRegistration["permissions"] {
  return { ...(input.calendar === undefined ? {} : { calendar: input.calendar }), ...(input.contacts === undefined ? {} : { contacts: input.contacts }),
    ...(input.location === undefined ? {} : { location: input.location }), ...(input.reminders === undefined ? {} : { reminders: input.reminders }) };
}
export function platformInstallationRegistration(input: RegisterInstallation): InstallationRegistration {
  const { authEpoch, notificationPreferences, permissions: originalPermissions, ...required } = input;
  return { ...required, permissions: permissions(originalPermissions), ...(authEpoch === undefined ? {} : { authEpoch }),
    ...(notificationPreferences === undefined ? {} : { notificationPreferences: preferences(notificationPreferences) }) };
}
export function platformInstallationUpdate(input: UpdateInstallation): InstallationUpdate {
  return { authEpoch: input.authEpoch, ...(input.capabilities === undefined ? {} : { capabilities: input.capabilities }),
    ...(input.permissions === undefined ? {} : { permissions: permissions(input.permissions) }), ...(input.timezone === undefined ? {} : { timezone: input.timezone }),
    ...(input.locale === undefined ? {} : { locale: input.locale }),
    ...(input.notificationPreferences === undefined ? {} : { notificationPreferences: preferences(input.notificationPreferences) }) };
}
