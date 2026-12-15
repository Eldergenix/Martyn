import { calendarTimestamp, type CalendarEvent } from './calendar.js';
import { eventDayKey, expandEvents, shiftDayKey, zonedInputToIso, type CalendarOccurrence } from './calendar-recurrence.js';

export interface CalendarAvailabilityQuery {
  start: string;
  end: string;
  /** Display zone for floating all-day dates. Timed events retain their actual instants. Defaults to UTC. */
  timeZone?: string;
  /** Return only free intervals long enough for this many minutes. */
  durationMinutes?: number;
  /** Exclude the event being rescheduled, or other explicitly ignored event IDs. */
  excludeEventIds?: string[];
}
export interface CalendarInterval { start: string; end: string }
export interface CalendarBusyInterval extends CalendarInterval { eventIds: string[] }
export interface CalendarAvailability { busy: CalendarBusyInterval[]; free: CalendarInterval[] }
const DAY = 86_400_000;

function dayBoundary(day: string, timeZone: string): number {
  // Some zones advance clocks at midnight. A floating date starts at its first
  // real minute; an entirely skipped date has the same boundary as the next day.
  for (let minute = 0; minute <= 1440; minute++) {
    const date = minute === 1440 ? shiftDayKey(day, 1) : day;
    const time = `${String(Math.floor(minute / 60) % 24).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
    const value = zonedInputToIso(date, time, timeZone);
    if (value) return Date.parse(value);
  }
  throw new Error(`Cannot resolve all-day date ${day} in ${timeZone}.`);
}

export interface CalendarDisplayOccurrence extends CalendarOccurrence {
  /** Actual display instants. All-day dates float into the requested display zone. */
  displayStart: string;
  displayEnd: string;
}

/** Return overlapping visible occurrences while retaining canonical instants for safe edits. */
export function queryCalendarOccurrences(events: CalendarEvent[], query: Pick<CalendarAvailabilityQuery, 'start' | 'end' | 'timeZone'>): CalendarDisplayOccurrence[] {
  const from = Date.parse(calendarTimestamp(query.start));
  const to = Date.parse(calendarTimestamp(query.end));
  if (to <= from || to - from > 366 * DAY) throw new Error('Calendar range must be positive and at most 366 days.');
  const zone = query.timeZone ?? 'UTC';
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); }
  catch { throw new Error('Calendar timeZone must be a valid IANA timezone.'); }
  const boundaries = new Map<string, number>();
  const boundary = (day: string) => {
    let value = boundaries.get(day);
    if (value === undefined) { value = dayBoundary(day, zone); boundaries.set(day, value); }
    return value;
  };
  // Floating dates can move by up to 26 hours between IANA zones.
  return expandEvents(events, new Date(from - 2 * DAY), new Date(to + 2 * DAY)).flatMap(event => {
    const start = event.allDay ? boundary(eventDayKey(new Date(event.occurrenceStart), event.timeZone)) : Date.parse(event.occurrenceStart);
    const end = event.allDay ? boundary(eventDayKey(new Date(event.occurrenceEnd), event.timeZone)) : Date.parse(event.occurrenceEnd);
    return start < to && end > from && end > start ? [{ ...event, displayStart: new Date(start).toISOString(), displayEnd: new Date(end).toISOString() }] : [];
  }).sort((a, b) => a.displayStart.localeCompare(b.displayStart) || a.id.localeCompare(b.id) || a.occurrenceStart.localeCompare(b.occurrenceStart));
}

/** Exact half-open busy/free intervals, including recurrence and floating all-day dates. */
export function queryCalendarAvailability(events: CalendarEvent[], query: CalendarAvailabilityQuery): CalendarAvailability {
  const from = Date.parse(calendarTimestamp(query.start));
  const to = Date.parse(calendarTimestamp(query.end));
  if (to <= from || to - from > 366 * DAY) throw new Error('Availability range must be positive and at most 366 days.');
  const minutes = query.durationMinutes ?? 0;
  if (!Number.isFinite(minutes) || minutes < 0 || (query.durationMinutes !== undefined && minutes === 0)) throw new Error('durationMinutes must be a positive finite number.');
  const excluded = new Set(query.excludeEventIds ?? []);
  const relevant = events.filter(event => event.availability !== 'free' && !excluded.has(event.id));
  const intervals = queryCalendarOccurrences(relevant, query).map(event => ({
    start: Math.max(from, Date.parse(event.displayStart)),
    end: Math.min(to, Date.parse(event.displayEnd)),
    id: event.id,
  })).sort((a, b) => a.start - b.start || a.end - b.end || a.id.localeCompare(b.id));
  const merged: Array<{ start: number; end: number; eventIds: Set<string> }> = [];
  for (const interval of intervals) {
    const previous = merged.at(-1);
    if (previous && interval.start <= previous.end) {
      previous.end = Math.max(previous.end, interval.end);
      previous.eventIds.add(interval.id);
    } else merged.push({ start: interval.start, end: interval.end, eventIds: new Set([interval.id]) });
  }
  const iso = (time: number) => new Date(time).toISOString();
  const free: CalendarInterval[] = [];
  const appendFree = (start: number, end: number) => {
    if (end > start && end - start >= minutes * 60_000) free.push({ start: iso(start), end: iso(end) });
  };
  let cursor = from;
  for (const interval of merged) { appendFree(cursor, interval.start); cursor = interval.end; }
  appendFree(cursor, to);
  return { busy: merged.map(interval => ({ start: iso(interval.start), end: iso(interval.end), eventIds: [...interval.eventIds].sort() })), free };
}

/** Busy intervals that conflict with a proposed event; touching endpoints do not conflict. */
export function findCalendarConflicts(events: CalendarEvent[], candidate: Omit<CalendarAvailabilityQuery, 'durationMinutes'>): CalendarBusyInterval[] {
  return queryCalendarAvailability(events, candidate).busy;
}
