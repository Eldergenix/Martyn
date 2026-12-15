import type { CalendarEvent } from './calendar.js';
export type CalendarOccurrence = CalendarEvent & { occurrenceStart: string; occurrenceEnd: string; occurrenceKey: string };
const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');
export type Wall = { year: number; month: number; day: number; hour: number; minute: number; second: number };
const formatters = new Map<string, Intl.DateTimeFormat>();
export function wall(date: Date, zone: string): Wall {
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    formatters.set(zone, formatter);
  }
  const parts = Object.fromEntries(formatter.formatToParts(date).filter(p => p.type !== 'literal').map(p => [p.type, Number(p.value)]));
  return parts as Wall;
}
const wallEpoch = (value: Wall): number => Date.UTC(value.year, value.month - 1, value.day, value.hour, value.minute, value.second);
const wallKey = (value: Wall): string => `${value.year}-${pad(value.month)}-${pad(value.day)}`;
export const eventDayKey = (date: Date, timeZone: string): string => wallKey(wall(date, timeZone));
/** Resolve a wall-clock time; skip DST gaps and choose the first instance of a repeated time. */
export function wallDate(value: Wall, zone: string): Date | null {
  const nominal = wallEpoch(value);
  const offsets = new Set([-2, -1, 0, 1, 2].map(days => {
    const probe = nominal + days * DAY;
    return wallEpoch(wall(new Date(probe), zone)) - probe;
  }));
  const candidates = [...offsets].map(offset => nominal - offset).filter(time => wallEpoch(wall(new Date(time), zone)) === nominal);
  return candidates.length ? new Date(Math.min(...candidates)) : null;
}
export function shiftedWall(base: Wall, recurrence: CalendarEvent['recurrence'], index: number): Wall | null {
  const date = new Date(wallEpoch(base));
  if (recurrence === 'daily' || recurrence === 'weekly') date.setUTCDate(date.getUTCDate() + index * (recurrence === 'weekly' ? 7 : 1));
  else {
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() + index * (recurrence === 'yearly' ? 12 : 1));
    const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    if (base.day > last) return null;
    date.setUTCDate(base.day);
  }
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), hour: base.hour, minute: base.minute, second: base.second };
}

/** Expands only the requested window, seeking directly to the relevant recurrence period. */
export function expandEvents(events: CalendarEvent[], rangeStart: Date, rangeEnd: Date): CalendarOccurrence[] {
  const from = rangeStart.getTime();
  const to = rangeEnd.getTime();
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return [];
  if (to - from > DAY * 366 * 20) throw new Error('Calendar range must be at most 20 years.');
  const results: CalendarOccurrence[] = [];
  for (const event of events) {
    const start = new Date(event.start);
    const end = new Date(event.end);
    const duration = end.getTime() - start.getTime();
    if (!Number.isFinite(duration) || duration <= 0) continue;
    const zone = event.timeZone || 'UTC';
    const base = wall(start, zone);
    const endWall = wall(end, zone);
    const wallDuration = wallEpoch(endWall) - wallEpoch(base);
    const excluded = new Set(event.excludedDates || []);
    const untilDay = event.repeatUntil?.match(/^\d{4}-\d{2}-\d{2}$/) ? event.repeatUntil : null;
    const until = event.repeatUntil && !untilDay ? new Date(event.repeatUntil).getTime() : Infinity;
    const append = (occStart: Date, occEnd: Date) => {
      const key = eventDayKey(occStart, zone);
      // All-day dates are floating in the display; allow the local/event-zone offset at range edges.
      const buffer = event.allDay ? DAY : 0;
      if (occStart.getTime() >= to + buffer || occEnd.getTime() <= from - buffer || excluded.has(key)) return;
      if ((untilDay && key > untilDay) || occStart.getTime() > until) return;
      results.push({ ...event, occurrenceStart: occStart.toISOString(), occurrenceEnd: occEnd.toISOString(), occurrenceKey: `${event.id}:${occStart.toISOString()}` });
    };
    if (event.recurrence === 'none') { append(start, end); continue; }
    const search = wall(new Date(from - Math.max(duration, wallDuration) - DAY * 2), zone);
    const periodDiff = event.recurrence === 'daily' || event.recurrence === 'weekly'
      ? Math.floor((wallEpoch(search) - wallEpoch(base)) / (DAY * (event.recurrence === 'weekly' ? 7 : 1)))
      : Math.floor(((search.year - base.year) * 12 + search.month - base.month) / (event.recurrence === 'yearly' ? 12 : 1));
    // The horizon is independent of the series age. Invalid month days still advance the index.
    const horizon = wall(new Date(to + DAY * 2), zone);
    const lastIndex = event.recurrence === 'daily' || event.recurrence === 'weekly'
      ? Math.ceil((wallEpoch(horizon) - wallEpoch(base)) / (DAY * (event.recurrence === 'weekly' ? 7 : 1)))
      : Math.ceil(((horizon.year - base.year) * 12 + horizon.month - base.month) / (event.recurrence === 'yearly' ? 12 : 1));
    const firstIndex = Math.max(0, periodDiff - 1);
    if (lastIndex - firstIndex > 100_000) throw new Error('Event duration creates too many overlapping occurrences.');
    for (let index = firstIndex; index <= lastIndex; index++) {
      const nextWall = shiftedWall(base, event.recurrence, index);
      if (!nextWall) continue;
      if (untilDay && wallKey(nextWall) > untilDay) break;
      const occStart = index === 0 ? start : wallDate(nextWall, zone);
      if (!occStart) continue;
      if (occStart.getTime() > until) break;
      let occEnd = new Date(occStart.getTime() + duration);
      if (event.allDay) {
        const ending = new Date(wallEpoch(nextWall) + wallDuration);
        const resolved = wallDate({ year: ending.getUTCFullYear(), month: ending.getUTCMonth() + 1, day: ending.getUTCDate(), hour: ending.getUTCHours(), minute: ending.getUTCMinutes(), second: ending.getUTCSeconds() }, zone);
        if (resolved) occEnd = resolved;
      }
      append(occStart, occEnd);
    }
  }
  return results.sort((a, b) => a.occurrenceStart.localeCompare(b.occurrenceStart) || a.title.localeCompare(b.title));
}

export function zonedInputParts(iso: string, timeZone: string): { date: string; time: string } {
  const value = wall(new Date(iso), timeZone);
  return { date: wallKey(value), time: `${pad(value.hour)}:${pad(value.minute)}` };
}
export function zonedInputToIso(date: string, time: string, timeZone: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const [year = 0, month = 0, day = 0] = date.split('-').map(Number);
  const [hour = -1, minute = -1] = time.split(':').map(Number);
  if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate() || hour > 23 || minute > 59) return null;
  return wallDate({ year, month, day, hour, minute, second: 0 }, timeZone)?.toISOString() || null;
}
export function shiftDayKey(key: string, days: number): string {
  const [year = 0, month = 0, day = 0] = key.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}
