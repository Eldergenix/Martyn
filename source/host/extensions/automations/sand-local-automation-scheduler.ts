import { createHash } from "node:crypto";
import type { Clock } from "../../../internal/scheduling.js";
import { automationAnchor, computeNextRunAt, normalizeSchedule, parseEveryIntervalMs } from "../../../shared/automation-schedule.js";
import { triggerCronSchedules } from "../../../shared/automations.js";
import type { ScheduledCloudAutomation } from "./sand-automation-cloud-sync.js";

/** A sleeping app resumes with one recent occurrence, never a queue of missed runs. */
export const LOCAL_SCHEDULE_GRACE_MS = 2 * 60_000;

export interface LocalScheduledAutomation {
  readonly agentId: string;
  readonly automation: ScheduledCloudAutomation & {
    readonly createdAt: number;
    readonly lastRunAt?: number | null;
    readonly runs?: readonly { readonly id: string; readonly status: string }[];
  };
}

export interface LocalScheduledWake extends LocalScheduledAutomation {
  readonly runId: string;
  readonly scheduledForMs: number;
}

interface ScheduleState {
  readonly fingerprint: string;
  readonly schedules: readonly string[];
  anchor: number;
  nextBySchedule: (number | null)[];
}

function futureOccurrence(schedule: string, afterMs: number, anchor: number, timeZone?: string): number | null {
  const interval = parseEveryIntervalMs(schedule);
  if (interval == null) return computeNextRunAt(schedule, afterMs, timeZone);
  // Retain the routine's interval phase without iterating over missed occurrences.
  return anchor + (Math.max(0, Math.floor((afterMs - anchor) / interval)) + 1) * interval;
}

export function localScheduledRunId(agentId: string, automationId: string, scheduledForMs: number): string {
  return `local-schedule-${createHash("sha256").update(`${agentId}\0${automationId}\0${scheduledForMs}`).digest("hex").slice(0, 32)}`;
}

/**
 * The host owns due-time calculation; the coordinator chooses the provider for the wake.
 * A claim callback must persist a run before returning true if the consumer needs durable
 * admission. Claimed occurrences are not retried automatically after an unknown outcome.
 */
export class SandLocalAutomationScheduler {
  private readonly states = new Map<string, ScheduleState>();
  private polling: Promise<readonly LocalScheduledWake[]> | undefined;
  private suspended = false;

  constructor(private readonly deps: {
    readonly clock: Pick<Clock, "now">;
    readonly isReady: () => boolean | Promise<boolean>;
    readonly listAutomations: () => Promise<readonly LocalScheduledAutomation[]>;
    readonly getTimeZone?: () => string | undefined;
    readonly shouldScheduleLocally?: (entry: LocalScheduledAutomation) => boolean;
    readonly claim?: (wake: LocalScheduledWake) => boolean | Promise<boolean>;
  }) {}

  suspend(): void { this.suspended = true; }
  resume(): void { this.suspended = false; }
  forgetAgent(agentId: string): void {
    for (const key of this.states.keys()) if (key.startsWith(`${agentId}\0`)) this.states.delete(key);
  }

  pollDue(): Promise<readonly LocalScheduledWake[]> {
    // Two gateways polling concurrently must not receive the same occurrence.
    if (this.polling != null) return this.polling.then(() => []);
    this.polling = this.collectDue().finally(() => { this.polling = undefined; });
    return this.polling;
  }

  private async collectDue(): Promise<readonly LocalScheduledWake[]> {
    if (this.suspended || !await this.deps.isReady()) return [];
    const entries = await this.deps.listAutomations();
    if (this.suspended) return [];
    const now = this.deps.clock.now(), timeZone = this.deps.getTimeZone?.();
    const presentKeys = new Set<string>();
    const due: LocalScheduledWake[] = [];
    for (const entry of entries) {
      const { agentId, automation } = entry;
      const key = `${agentId}\0${automation.id}`;
      presentKeys.add(key);
      const schedules = triggerCronSchedules(automation.trigger).map(normalizeSchedule);
      if (!automation.isEnabled || !schedules.length || !(this.deps.shouldScheduleLocally?.(entry) ?? true)) {
        this.states.delete(key);
        continue;
      }
      const anchor = automationAnchor(automation);
      if (!Number.isFinite(anchor)) { this.states.delete(key); continue; }
      const fingerprint = JSON.stringify([schedules, timeZone ?? null]);
      let state = this.states.get(key);
      if (state == null || state.fingerprint !== fingerprint || anchor < state.anchor) {
        state = { fingerprint, schedules, anchor, nextBySchedule: schedules.map(schedule => futureOccurrence(schedule, Math.max(now, anchor), anchor, timeZone)) };
        this.states.set(key, state);
        continue;
      }
      if (anchor > state.anchor) {
        state.anchor = anchor;
        state.nextBySchedule = schedules.map(schedule => futureOccurrence(schedule, Math.max(now, anchor), anchor, timeZone));
        continue;
      }
      let latestRecent: number | undefined;
      for (let index = 0; index < schedules.length; index += 1) {
        const next = state.nextBySchedule[index];
        if (next == null || next > now) continue;
        const schedule = schedules[index]!;
        // Search only the bounded freshness window for calendar schedules. Interval
        // schedules compute their latest due occurrence directly, even after days asleep.
        const interval = parseEveryIntervalMs(schedule);
        let latest: number | undefined;
        if (interval != null) latest = next + Math.floor((now - next) / interval) * interval;
        else {
          let cursor = computeNextRunAt(schedule, Math.max(next - 1, now - LOCAL_SCHEDULE_GRACE_MS - 1), timeZone);
          while (cursor != null && cursor <= now) {
            latest = cursor;
            cursor = computeNextRunAt(schedule, cursor, timeZone);
          }
        }
        // Consume before any async claim, so a failure never blindly replays work.
        state.nextBySchedule[index] = futureOccurrence(schedule, now, state.anchor, timeZone);
        if (latest != null && now - latest <= LOCAL_SCHEDULE_GRACE_MS && (latestRecent == null || latest > latestRecent)) latestRecent = latest;
      }
      if (latestRecent == null || automation.runs?.some(run => run.status === "running")) continue;
      const wake = { ...entry, scheduledForMs: latestRecent, runId: localScheduledRunId(agentId, automation.id, latestRecent) };
      if (automation.runs?.some(run => run.id === wake.runId)) continue;
      if (this.deps.claim != null && !await this.deps.claim(wake)) continue;
      if (!this.suspended) due.push(wake);
    }
    for (const key of this.states.keys()) if (!presentKeys.has(key)) this.states.delete(key);
    return due;
  }
}
