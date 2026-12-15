import { addDays, occurrencesForDay, type CalendarOccurrence } from "./calendar-model";

export interface CalendarBusyBlock {
  readonly startMs: number;
  readonly endMs: number;
  readonly events: readonly CalendarOccurrence[];
}

export interface CalendarOpenGap {
  readonly startMs: number;
  readonly endMs: number;
}

export interface CalendarDayInsights {
  readonly dayStartMs: number;
  readonly dayEndMs: number;
  readonly fromMs: number;
  readonly isToday: boolean;
  readonly isPast: boolean;
  readonly events: readonly CalendarOccurrence[];
  readonly ongoing: readonly CalendarOccurrence[];
  readonly next: CalendarOccurrence | null;
  readonly allDayBusy: readonly CalendarOccurrence[];
  readonly overlappingBusy: readonly CalendarBusyBlock[];
  readonly gaps: readonly CalendarOpenGap[];
}

/** Deterministic guidance over the same local-day occurrences shown by Calendar. */
export function calendarDayInsights(occurrences: readonly CalendarOccurrence[], date: Date, now: Date): CalendarDayInsights {
  const dayStartMs = addDays(date, 0).getTime();
  const dayEndMs = addDays(date, 1).getTime();
  const nowMs = now.getTime();
  const isToday = nowMs >= dayStartMs && nowMs < dayEndMs;
  const isPast = nowMs >= dayEndMs;
  const fromMs = isPast ? dayEndMs : isToday ? nowMs : dayStartMs;
  const events = occurrencesForDay([...occurrences], date).sort((left, right) => Number(right.allDay) - Number(left.allDay)
    || Date.parse(left.occurrenceStart) - Date.parse(right.occurrenceStart) || left.occurrenceKey.localeCompare(right.occurrenceKey));
  const timed = events.filter(event => !event.allDay);
  const ongoing = isToday ? timed.filter(event => Date.parse(event.occurrenceStart) <= nowMs && Date.parse(event.occurrenceEnd) > nowMs) : [];
  const next = isPast ? null : timed.find(event => isToday ? Date.parse(event.occurrenceStart) > nowMs : Date.parse(event.occurrenceEnd) > dayStartMs) ?? null;
  const allDayBusy = events.filter(event => event.allDay && event.availability === "busy");
  const blocks: { startMs: number; endMs: number }[] = [];
  const boundaries: { timeMs: number; index: number; starting: boolean; event: CalendarOccurrence }[] = [];
  for (const event of timed.filter(event => event.availability === "busy")) {
    const startMs = Math.max(dayStartMs, Date.parse(event.occurrenceStart));
    const endMs = Math.min(dayEndMs, Date.parse(event.occurrenceEnd));
    if (!(endMs > startMs)) continue;
    const index = boundaries.length;
    boundaries.push({ timeMs: startMs, index, starting: true, event }, { timeMs: endMs, index, starting: false, event });
    const block = blocks.at(-1);
    if (block && startMs <= block.endMs) block.endMs = Math.max(block.endMs, endMs);
    else blocks.push({ startMs, endMs });
  }
  // Keep union intervals for gaps, but report only the actual simultaneous
  // participants and time of a conflict. Connected busy groups can span events
  // that never overlap one another.
  boundaries.sort((left, right) => left.timeMs - right.timeMs || Number(left.starting) - Number(right.starting) || left.index - right.index);
  const overlappingBusy: CalendarBusyBlock[] = [];
  const active = new Map<number, CalendarOccurrence>();
  for (let index = 0; index < boundaries.length;) {
    const startMs = boundaries[index].timeMs;
    do {
      const boundary = boundaries[index++];
      if (boundary.starting) active.set(boundary.index, boundary.event);
      else active.delete(boundary.index);
    } while (index < boundaries.length && boundaries[index].timeMs === startMs);
    // Half-open intervals: endings leave before events starting at this instant.
    const endMs = boundaries[index]?.timeMs;
    if (active.size > 1 && endMs != null && endMs > startMs) {
      overlappingBusy.push({ startMs, endMs, events: [...active].sort(([left], [right]) => left - right).map(([, event]) => event) });
    }
  }
  const gaps: CalendarOpenGap[] = [];
  if (!isPast && allDayBusy.length === 0) {
    let cursor = fromMs;
    for (const block of blocks) {
      if (block.endMs <= cursor) continue;
      if (block.startMs - cursor >= 30 * 60_000) gaps.push({ startMs: cursor, endMs: block.startMs });
      cursor = Math.max(cursor, block.endMs);
    }
    if (dayEndMs - cursor >= 30 * 60_000) gaps.push({ startMs: cursor, endMs: dayEndMs });
  }
  return { dayStartMs, dayEndMs, fromMs, isToday, isPast, events, ongoing, next, allDayBusy, overlappingBusy, gaps };
}

/** Prefill a reviewable draft within a selected gap using freshly calculated guidance. */
export function calendarOpenTimeDraft(insights: CalendarDayInsights, selected: CalendarOpenGap): CalendarOpenGap | null {
  const minute = 60_000;
  if (insights.isPast || insights.allDayBusy.length > 0 || !Number.isFinite(selected.startMs)
    || !Number.isFinite(selected.endMs) || selected.endMs <= selected.startMs) return null;
  // The editor displays whole minutes. Rounding up keeps a "Now" draft out of
  // elapsed time; rounding the limit down keeps it outside the next busy event.
  const startMs = Math.ceil(Math.max(selected.startMs, insights.fromMs) / minute) * minute;
  const current = insights.gaps.find(gap => gap.startMs <= startMs && gap.endMs > startMs);
  if (!current) return null;
  const limitMs = Math.floor(Math.min(selected.endMs, current.endMs) / minute) * minute;
  if (limitMs - startMs < 30 * minute) return null;
  return { startMs, endMs: Math.min(startMs + 60 * minute, limitMs) };
}
