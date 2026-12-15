import type { CalendarCollection, CalendarEvent, CalendarEventInput } from '../../../../source/shared/calendar';

import { eventDayKey, wall, wallDate, shiftedWall } from '../../../../source/shared/calendar-recurrence';
import type { CalendarOccurrence } from '../../../../source/shared/calendar-recurrence';
export { expandEvents, eventDayKey, zonedInputParts, zonedInputToIso, shiftDayKey } from '../../../../source/shared/calendar-recurrence';
export type { CalendarOccurrence } from '../../../../source/shared/calendar-recurrence';
export type CalendarView = 'day' | 'week' | 'month' | 'year';
const pad = (n: number) => String(n).padStart(2, '0');
export const calendarDayKey = (date: Date): string => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
export const addDays = (date: Date, n: number): Date => new Date(date.getFullYear(), date.getMonth(), date.getDate() + n);
export const weekDays = (date: Date): Date[] => Array.from({ length: 7 }, (_, n) => addDays(date, n - date.getDay()));
export function monthDays(date: Date): Date[] {
  const first = new Date(date.getFullYear(), date.getMonth(), 1);
  return Array.from({ length: 42 }, (_, n) => addDays(first, n - first.getDay()));
}
export function movePeriod(date: Date, view: CalendarView, delta: number): Date {
  if (view === 'day' || view === 'week') return addDays(date, delta * (view === 'week' ? 7 : 1));
  const month = date.getMonth() + delta * (view === 'year' ? 12 : 1);
  const last = new Date(date.getFullYear(), month + 1, 0).getDate();
  return new Date(date.getFullYear(), month, Math.min(date.getDate(), last));
}

export function occurrencesForDay(occurrences: CalendarOccurrence[], date: Date): CalendarOccurrence[] {
  const from = addDays(date, 0).getTime();
  const to = addDays(date, 1).getTime();
  const key = calendarDayKey(date);
  return occurrences.filter(event => event.allDay
    ? eventDayKey(new Date(event.occurrenceStart), event.timeZone) <= key && eventDayKey(new Date(event.occurrenceEnd), event.timeZone) > key
    : new Date(event.occurrenceStart).getTime() < to && new Date(event.occurrenceEnd).getTime() > from);
}
export type TimedEventLayout = { event: CalendarOccurrence; startMinute: number; endMinute: number; column: number; columns: number };
export function layoutTimedEvents(occurrences: CalendarOccurrence[], date: Date): TimedEventLayout[] {
  const from = addDays(date, 0);
  const to = addDays(date, 1);
  const minutes = (value: Date) => value.getHours() * 60 + value.getMinutes();
  const entries = occurrencesForDay(occurrences, date).filter(event => !event.allDay).map(event => {
    const start = new Date(event.occurrenceStart), end = new Date(event.occurrenceEnd);
    return { event, startMinute: start <= from ? 0 : minutes(start), endMinute: end >= to ? 1440 : minutes(end), column: 0, columns: 1 };
  }).sort((a, b) => a.startMinute - b.startMinute || b.endMinute - a.endMinute);
  let group: TimedEventLayout[] = [], groupEnd = -1, ends: number[] = [];
  const finish = () => { for (const entry of group) entry.columns = ends.length; };
  for (const entry of entries) {
    if (entry.startMinute >= groupEnd) { finish(); group = []; ends = []; groupEnd = -1; }
    let column = ends.findIndex(end => end <= entry.startMinute);
    if (column === -1) column = ends.length;
    ends[column] = Math.max(entry.startMinute + 1, entry.endMinute);
    entry.column = column; group.push(entry); groupEnd = Math.max(groupEnd, entry.endMinute);
  }
  finish();
  return entries;
}

const escapeIcs = (value: string) => value.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,');
const unescapeIcs = (value: string) => value.replace(/\\([nN,;\\])/g, (_, char: string) => char.toLowerCase() === 'n' ? '\n' : char);
const utcIcs = (value: string) => new Date(value).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
const wallIcs = (value: string, zone: string) => { const v = wall(new Date(value), zone); return `${v.year}${pad(v.month)}${pad(v.day)}T${pad(v.hour)}${pad(v.minute)}${pad(v.second)}`; };
function foldIcs(line: string): string {
  let result = '', width = 0;
  for (const char of line) {
    const bytes = new TextEncoder().encode(char).length;
    if (width + bytes > 75) { result += '\r\n '; width = 1; }
    result += char; width += bytes;
  }
  return result;
}
export function exportCalendarIcs(events: CalendarEvent[], _calendars?: CalendarCollection[]): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Praxa//Calendar//EN', 'CALSCALE:GREGORIAN'];
  for (const event of events) {
    lines.push('BEGIN:VEVENT', `UID:${escapeIcs(event.id)}@praxa`, `DTSTAMP:${utcIcs(event.updatedAt || new Date().toISOString())}`, `SUMMARY:${escapeIcs(event.title)}`);
    if (event.allDay) lines.push(`DTSTART;VALUE=DATE:${eventDayKey(new Date(event.start), event.timeZone).replace(/-/g, '')}`, `DTEND;VALUE=DATE:${eventDayKey(new Date(event.end), event.timeZone).replace(/-/g, '')}`);
    else lines.push(`DTSTART;TZID=${event.timeZone}:${wallIcs(event.start, event.timeZone)}`, `DTEND;TZID=${event.timeZone}:${wallIcs(event.end, event.timeZone)}`);
    lines.push(`X-PRAXA-TIMEZONE:${event.timeZone}`, `X-PRAXA-KIND:${event.kind}`, `TRANSP:${event.availability === 'free' ? 'TRANSPARENT' : 'OPAQUE'}`);
    if (event.source) {
      lines.push(`X-PRAXA-SOURCE-PROVIDER:${escapeIcs(event.source.provider)}`, `X-PRAXA-SOURCE-ID:${escapeIcs(event.source.id)}`);
      if (event.source.occurrenceStart) lines.push(`X-PRAXA-SOURCE-OCCURRENCE:${event.source.occurrenceStart}`);
    }
    if (event.location) lines.push(`LOCATION:${escapeIcs(event.location)}`);
    if (event.notes) lines.push(`DESCRIPTION:${escapeIcs(event.notes)}`);
    if (event.url) lines.push(`URL:${event.url.replace(/[\r\n]/g, '')}`);
    if (event.recurrence !== 'none') {
      let rule = `RRULE:FREQ=${event.recurrence.toUpperCase()}`;
      if (event.repeatUntil) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(event.repeatUntil)) {
          const [year, month, day] = event.repeatUntil.split('-').map(Number);
          const until = wallDate({ year, month, day, hour: 23, minute: 59, second: 59 }, event.timeZone);
          rule += `;UNTIL=${event.allDay ? event.repeatUntil.replace(/-/g, '') : utcIcs(until!.toISOString())}`;
        } else rule += `;UNTIL=${utcIcs(event.repeatUntil)}`;
      }
      lines.push(rule);
    }
    for (const key of event.excludedDates || []) {
      if (event.allDay) lines.push(`EXDATE;VALUE=DATE:${key.replace(/-/g, '')}`);
      else lines.push(`EXDATE;TZID=${event.timeZone}:${key.replace(/-/g, '')}T${wallIcs(event.start, event.timeZone).split('T')[1]}`);
    }
    for (const attendee of event.attendees) lines.push(`ATTENDEE:mailto:${attendee.replace(/[\r\n]/g, '')}`);
    if (event.alertMinutes != null) lines.push('BEGIN:VALARM', `TRIGGER:-PT${event.alertMinutes}M`, 'ACTION:DISPLAY', `DESCRIPTION:${escapeIcs(event.title)}`, 'END:VALARM');
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldIcs).join('\r\n') + '\r\n';
}

type IcsProperty = { name: string; params: Record<string, string>; value: string };
function parseIcsDate(property: IcsProperty, fallbackZone: string): { iso: string; zone: string; allDay: boolean } {
  const value = property.value;
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value);
  if (!match) throw new Error(`Unsupported calendar date: ${value}`);
  const zone = match[7] ? 'UTC' : property.params.TZID || fallbackZone;
  const parts = { year: +match[1], month: +match[2], day: +match[3], hour: +(match[4] || 0), minute: +(match[5] || 0), second: +(match[6] || 0) };
  if (parts.month < 1 || parts.month > 12 || parts.day < 1 || parts.day > new Date(Date.UTC(parts.year, parts.month, 0)).getUTCDate() || parts.hour > 23 || parts.minute > 59 || parts.second > 59) throw new Error(`Invalid calendar date: ${value}`);
  const date = wallDate(parts, zone);
  if (!date) throw new Error(`Invalid calendar date: ${value}`);
  return { iso: date.toISOString(), zone, allDay: !match[4] };
}
/** Imports simple daily/weekly/monthly/yearly series; unsupported rules fail before anything is saved. */
export function importCalendarIcs(text: string, calendarId: string): CalendarEventInput[] {
  if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error('This file is not an iCalendar calendar.');
  if (text.length > 10_000_000) throw new Error('Calendar file is too large.');
  const blocks: IcsProperty[][] = [];
  let current: IcsProperty[] | null = null;
  let inAlarm = false;
  for (const line of text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
    if (line.toUpperCase() === 'BEGIN:VEVENT') { if (current) throw new Error('The calendar contains nested events.'); current = []; inAlarm = false; continue; }
    if (line.toUpperCase() === 'END:VEVENT') { if (current) blocks.push(current); current = null; continue; }
    if (!current) continue;
    if (line.toUpperCase() === 'BEGIN:VALARM') { inAlarm = true; continue; }
    if (line.toUpperCase() === 'END:VALARM') { inAlarm = false; continue; }
    const split = line.indexOf(':');
    if (split < 0) continue;
    const [name, ...parameters] = line.slice(0, split).split(';');
    if (inAlarm && name.toUpperCase() !== 'TRIGGER') continue;
    const params = Object.fromEntries(parameters.map(parameter => { const index = parameter.indexOf('='); return [parameter.slice(0, index).toUpperCase(), parameter.slice(index + 1).replace(/^"|"$/g, '')]; }));
    current.push({ name: name.toUpperCase(), params, value: line.slice(split + 1) });
  }
  if (current) throw new Error('The calendar file contains an unfinished event.');
  return blocks.map(properties => {
    const get = (name: string) => properties.find(property => property.name === name);
    const value = (name: string) => unescapeIcs(get(name)?.value || '');
    if (value('STATUS').toUpperCase() === 'CANCELLED') throw new Error('Cancelled events cannot be imported as active events.');
    if (properties.filter(property => property.name === 'TRIGGER').length > 1) throw new Error('Events with multiple alerts are not supported.');
    if (get('RECURRENCE-ID') || get('RDATE')) throw new Error('Calendar files with recurrence overrides or additional recurrence dates are not supported.');
    const startProperty = get('DTSTART');
    if (!startProperty) throw new Error('An event is missing its start date.');
    const fallbackZone = value('X-PRAXA-TIMEZONE') || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const start = parseIcsDate(startProperty, fallbackZone);
    let end = get('DTEND') ? parseIcsDate(get('DTEND')!, start.zone).iso : '';
    if (!end) {
      if (get('DURATION')) {
        const duration = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value('DURATION'));
        if (!duration) throw new Error('Unsupported event duration.');
        const days = +(duration[1] || 0) * 7 + +(duration[2] || 0);
        const seconds = +(duration[3] || 0) * 3600 + +(duration[4] || 0) * 60 + +(duration[5] || 0);
        if (start.allDay && seconds) throw new Error('All-day events need a duration in whole days.');
        const nominalEnd = days ? wallDate(shiftedWall(wall(new Date(start.iso), start.zone), 'daily', days)!, start.zone) : new Date(start.iso);
        if (!nominalEnd) throw new Error('Event duration ends at a nonexistent local time.');
        end = new Date(nominalEnd.getTime() + seconds * 1000).toISOString();
      } else if (start.allDay) {
        const next = shiftedWall(wall(new Date(start.iso), start.zone), 'daily', 1)!;
        end = wallDate(next, start.zone)!.toISOString();
      } else end = new Date(new Date(start.iso).getTime() + 3600000).toISOString();
    }
    if (new Date(end) <= new Date(start.iso)) throw new Error('An event ends before it starts.');
    let recurrence: CalendarEvent['recurrence'] = 'none', repeatUntil: string | null = null;
    const rule = get('RRULE');
    if (rule) {
      const fields = Object.fromEntries(rule.value.toUpperCase().split(';').map(field => field.split('=')));
      if (Object.keys(fields).some(key => !['FREQ', 'UNTIL', 'INTERVAL'].includes(key)) || (fields.INTERVAL && fields.INTERVAL !== '1') || !['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(fields.FREQ)) throw new Error(`Unsupported recurrence rule: ${rule.value}`);
      recurrence = fields.FREQ.toLowerCase() as CalendarEvent['recurrence'];
      if (fields.UNTIL) repeatUntil = /^\d{8}$/.test(fields.UNTIL) ? `${fields.UNTIL.slice(0, 4)}-${fields.UNTIL.slice(4, 6)}-${fields.UNTIL.slice(6, 8)}` : parseIcsDate({ name: 'UNTIL', params: {}, value: fields.UNTIL }, start.zone).iso;
    }
    const excludedDates = properties.filter(property => property.name === 'EXDATE').flatMap(property => property.value.split(',').map(raw => eventDayKey(new Date(parseIcsDate({ ...property, value: raw }, start.zone).iso), start.zone)));
    const trigger = get('TRIGGER');
    let alertMinutes: number | null = null;
    if (trigger) {
      const match = /^-?P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(trigger.value);
      if (!match || (trigger.params.RELATED && trigger.params.RELATED !== 'START')) throw new Error('Unsupported event alert.');
      if (!trigger.value.startsWith('-') && /[1-9]/.test(trigger.value)) throw new Error('Alerts after an event starts are not supported.');
      alertMinutes = +(match[1] || 0) * 1440 + +(match[2] || 0) * 60 + +(match[3] || 0) + +(match[4] || 0) / 60;
    }
    const kind = value('X-PRAXA-KIND');
    const sourceProvider = value('X-PRAXA-SOURCE-PROVIDER'), sourceId = value('X-PRAXA-SOURCE-ID');
    if (Boolean(sourceProvider) !== Boolean(sourceId)) throw new Error('The calendar contains an incomplete source reference.');
    const source = sourceProvider ? { provider: sourceProvider, id: sourceId, ...(value('X-PRAXA-SOURCE-OCCURRENCE') ? { occurrenceStart: value('X-PRAXA-SOURCE-OCCURRENCE') } : {}) } : value('UID') ? { provider: 'ical', id: value('UID') } : undefined;
    return { calendarId, title: value('SUMMARY') || 'Untitled event', start: start.iso, end, allDay: start.allDay, timeZone: start.zone, location: value('LOCATION'), notes: value('DESCRIPTION'), url: value('URL'), kind: (['event', 'meeting', 'reservation', 'booking', 'appointment', 'reminder'].includes(kind) ? kind : 'event') as CalendarEvent['kind'], recurrence, repeatUntil, alertMinutes, availability: value('TRANSP') === 'TRANSPARENT' ? 'free' : 'busy', attendees: properties.filter(property => property.name === 'ATTENDEE').map(property => property.value.replace(/^mailto:/i, '')), excludedDates, ...(source ? { source } : {}) };
  });
}
