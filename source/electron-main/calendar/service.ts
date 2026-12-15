import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, mkdir, open, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { eventDayKey, expandEvents, wall, wallDate } from '../../shared/calendar-recurrence.js';
import { calendarTimestamp, isCalendarDate } from '../../shared/calendar.js';
import type { CalendarAction, CalendarAgentContext, CalendarBridge, CalendarCollection, CalendarEvent, CalendarSnapshot } from '../../shared/calendar.js';

const MAX_EVENTS = 20_000, MAX_BYTES = 32 * 1024 * 1024;
interface CalendarData extends CalendarSnapshot { version: 1; operations: Record<string, string> }
interface Fence { key: string; generation: number; filename: string }
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid Calendar request.');
  return value as Record<string, unknown>;
};
const text = (value: unknown, max: number, empty = false): string => {
  if (typeof value !== 'string' || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) throw new Error('Invalid or oversized Calendar text.');
  if (!empty && !value.trim()) throw new Error('Enter the required Calendar text.');
  return value.trim();
};
const id = (value: unknown) => { const result = text(value, 200); if (!/^[\w.:-]+$/.test(result)) throw new Error('Invalid Calendar identifier.'); return result; };
const date = (value: unknown): string => calendarTimestamp(text(value, 40));
const choice = <T extends string>(value: unknown, allowed: readonly T[]): T => {
  if (typeof value !== 'string' || !allowed.includes(value as T)) throw new Error('Invalid Calendar option.');
  return value as T;
};
function collection(value: unknown): CalendarCollection {
  const v = object(value), color = text(v.color, 7);
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) throw new Error('Choose a valid calendar color.');
  return { id: id(v.id), name: text(v.name, 120), color };
}
function event(value: unknown): CalendarEvent {
  const v = object(value), start = date(v.start), end = date(v.end);
  if (Date.parse(end) <= Date.parse(start)) throw new Error('The event must end after it starts.');
  const timeZone = text(v.timeZone, 100);
  try { new Intl.DateTimeFormat('en-US', { timeZone }).format(); } catch { throw new Error('Choose a valid event time zone.'); }
  if (typeof v.allDay !== 'boolean') throw new Error('Invalid all-day setting.');
  if (v.allDay && [start, end].some(value => {
    const parts = wall(new Date(value), timeZone);
    return parts.hour !== 0 || parts.minute !== 0 || parts.second !== 0 || new Date(value).getUTCMilliseconds() !== 0;
  })) throw new Error('All-day events must start and end at midnight in their event time zone; the end date is exclusive.');
  const repeatUntil = v.repeatUntil == null ? null : isCalendarDate(v.repeatUntil) ? v.repeatUntil : date(v.repeatUntil);
  if (repeatUntil != null && (repeatUntil.length === 10 ? repeatUntil < eventDayKey(new Date(start), timeZone) : Date.parse(repeatUntil) < Date.parse(start))) throw new Error('Repeat end must be on or after the first event.');
  const alertMinutes = v.alertMinutes ?? null;
  if (alertMinutes !== null && (typeof alertMinutes !== 'number' || !Number.isSafeInteger(alertMinutes) || alertMinutes < 0 || alertMinutes > 525_600)) throw new Error('Choose a valid reminder offset.');
  if (!Array.isArray(v.attendees) || v.attendees.length > 100) throw new Error('Too many attendees.');
  const attendees = [...new Set(v.attendees.map(item => text(item, 320)))];
  const excludedDates = v.excludedDates ?? [];
  if (!Array.isArray(excludedDates) || excludedDates.length > 2_000 || excludedDates.some(d => !isCalendarDate(d))) throw new Error('Invalid excluded dates.');
  const url = text(v.url, 2_000, true);
  const sourceValue = v.source === undefined ? undefined : object(v.source);
  const source = sourceValue ? { provider: text(sourceValue.provider, 100), id: text(sourceValue.id, 500), ...(sourceValue.occurrenceStart !== undefined ? { occurrenceStart: date(sourceValue.occurrenceStart) } : {}) } : undefined;
  if (url) { let parsed: URL; try { parsed = new URL(url); } catch { throw new Error('Enter a valid event URL.'); } if (!['https:', 'http:'].includes(parsed.protocol)) throw new Error('Event links must use http or https.'); }
  return { id: id(v.id), calendarId: id(v.calendarId), title: text(v.title, 500), start, end, allDay: v.allDay,
    location: text(v.location, 2_000, true), notes: text(v.notes, 20_000, true), url,
    kind: choice(v.kind, ['event','meeting','reservation','booking','appointment','reminder']), timeZone,
    recurrence: choice(v.recurrence, ['none','daily','weekly','monthly','yearly']), repeatUntil, alertMinutes,
    availability: choice(v.availability, ['busy','free']), attendees, excludedDates, ...(source ? { source } : {}), ...(v.lastModifiedByAgentId !== undefined ? { lastModifiedByAgentId: id(v.lastModifiedByAgentId) } : {}), updatedAt: date(v.updatedAt) };
}
/** Moving only the start retains duration, including all-day calendar dates across DST. */
function changedEvent(existing: CalendarEvent, changes: Record<string, unknown>, updatedAt: string): CalendarEvent {
  const merged = { ...existing, ...changes, id: existing.id, updatedAt };
  if (changes.start !== undefined && changes.end === undefined) {
    const start = date(changes.start);
    if (merged.allDay) {
      const a = wall(new Date(existing.start), existing.timeZone), b = wall(new Date(existing.end), existing.timeZone);
      const days = (Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86_400_000;
      const next = wall(new Date(start), merged.timeZone as string);
      const endDay = new Date(Date.UTC(next.year, next.month - 1, next.day + days));
      const end = wallDate({ year: endDay.getUTCFullYear(), month: endDay.getUTCMonth() + 1, day: endDay.getUTCDate(), hour: 0, minute: 0, second: 0 }, merged.timeZone as string);
      if (!end) throw new Error('The new all-day end date does not exist in this time zone.');
      merged.end = end.toISOString();
    } else merged.end = new Date(Date.parse(start) + Date.parse(existing.end) - Date.parse(existing.start)).toISOString();
  }
  return event(merged);
}
function validate(value: unknown): CalendarData {
  const v = object(value);
  if (v.version !== 1 || !Array.isArray(v.calendars) || !Array.isArray(v.events) || v.calendars.length < 1 || v.calendars.length > 100 || v.events.length > MAX_EVENTS) throw new Error('Invalid or oversized Calendar storage.');
  const calendars = v.calendars.map(collection), events = v.events.map(event);
  const calendarIds = new Set(calendars.map(c => c.id));
  if (calendarIds.size !== calendars.length || new Set(events.map(e => e.id)).size !== events.length || events.some(e => !calendarIds.has(e.calendarId))) throw new Error('Invalid Calendar item ownership.');
  const sources = new Map<string, string>();
  for (const item of events) if (item.source) {
    const key = JSON.stringify([item.source.provider, item.source.id, item.source.occurrenceStart ?? null]);
    const existing = sources.get(key);
    if (existing) throw new Error(`This source is already saved as Calendar event ${existing}. Read and update that event instead of creating a duplicate.`);
    sources.set(key, item.id);
  }
  const operations = object(v.operations ?? {});
  if (Object.keys(operations).length > 2_000 || Object.entries(operations).some(([key, value]) => !/^[a-f0-9]{64}$/.test(key) || typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value))) throw new Error('Invalid Calendar operation history.');
  return { version: 1, calendars, events, operations: operations as Record<string,string> };
}
const snapshot = (data: CalendarData): CalendarSnapshot => ({ calendars: data.calendars, events: data.events });
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export interface CalendarDependencies {
  dataDir: string;
  getAccountKey(): string | null;
  assertAgentAccess(agentId: string): Promise<void>;
  now?: () => number;
  notify?(event: CalendarEvent): void;
}
export interface CalendarService extends CalendarBridge {
  dispatchForAgent(action: CalendarAction, args: unknown, context: CalendarAgentContext): Promise<CalendarSnapshot>;
  reset(): void;
  start(): void;
  tick(): Promise<void>;
  dispose(): void;
}
/** Serialized atomic writes keep page edits and agent tools on the same account journal. */
export function createCalendarService(deps: CalendarDependencies): CalendarService {
  const directory = path.join(deps.dataDir, 'calendar'), now = deps.now ?? Date.now;
  let pending: Promise<unknown> = Promise.resolve(), generation = 0, observedAccount: string | null = null, disposed = false;
  function capture(): Fence {
    const key = deps.getAccountKey();
    if (key !== observedAccount) { observedAccount = key; generation++; }
    if (!key) throw new Error('Sign in to use Calendar.');
    return { key, generation, filename: path.join(directory, `${digest(key)}.json`) };
  }
  function current(fence: Fence) { if (disposed || fence.generation !== generation || deps.getAccountKey() !== fence.key) throw new Error('Your account changed. Open Calendar again.'); }
  async function load(fence: Fence): Promise<CalendarData> {
    let file;
    try { file = await open(fence.filename, constants.O_RDONLY | constants.O_NOFOLLOW); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, calendars: [{ id: 'personal', name: 'Personal', color: '#ba67dd' }, { id: 'work', name: 'Work', color: '#f2a63d' }], events: [], operations: {} }; throw error; }
    try { const info = await file.stat(); current(fence); if (!info.isFile() || info.size > MAX_BYTES) throw new Error('Calendar storage is too large.'); const raw = await file.readFile('utf8'); current(fence); if (Buffer.byteLength(raw) > MAX_BYTES) throw new Error('Calendar storage is too large.'); return validate(JSON.parse(raw)); }
    finally { await file.close(); }
  }
  async function save(fence: Fence, data: CalendarData) {
    const raw = JSON.stringify(validate(data));
    if (Buffer.byteLength(raw) > MAX_BYTES) throw new Error('Calendar storage limit reached.');
    await mkdir(directory, { recursive: true, mode: 0o700 }); await chmod(directory, 0o700); current(fence);
    const temporary = path.join(directory, `.${randomUUID()}.tmp`); let file;
    try { file = await open(temporary, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600); await file.writeFile(raw, 'utf8'); await file.sync(); await file.close(); file = undefined; current(fence); await rename(temporary, fence.filename); current(fence); }
    catch (error) { await file?.close().catch(() => undefined); await unlink(temporary).catch(() => undefined); throw error; }
  }
  async function dispatch(action: CalendarAction, raw: unknown = {}, actor?: CalendarAgentContext): Promise<CalendarSnapshot> {
    const fence = capture(), args = object(raw ?? {});
    if (actor) { if (actor.accountScope !== fence.key) throw new Error('The bot belongs to another account.'); id(actor.agentId); text(actor.toolCallId, 500); text(actor.turnId, 500); await deps.assertAgentAccess(actor.agentId); current(fence); }
    const result = pending.then(async () => {
      current(fence); const data = await load(fence); current(fence);
      if (action === 'snapshot') return structuredClone(snapshot(data));
      const operationKey = actor ? digest([actor.accountScope, actor.agentId, actor.turnId, actor.toolCallId]) : null;
      const fingerprint = digest([action, args]);
      if (operationKey && data.operations[operationKey]) { if (data.operations[operationKey] !== fingerprint) throw new Error('This Calendar tool call was already used for another change.'); return structuredClone(snapshot(data)); }
      const updatedAt = new Date(now()).toISOString();
      if ((action === 'updateEvent' || action === 'deleteEvent' || action === 'updateOccurrence' || action === 'deleteOccurrence') && args.expectedUpdatedAt !== undefined) {
        const existing = data.events.find(e => e.id === args.id);
        if (existing && existing.updatedAt !== args.expectedUpdatedAt) throw new Error('This event changed while you were editing. Close and reopen it to review the latest version.');
      }
      switch (action) {
        case 'importEvents': {
          if (!Array.isArray(args.events) || args.events.length < 1 || args.events.length > 2_000 || data.events.length + args.events.length > MAX_EVENTS) throw new Error('Import between 1 and 2,000 events within the calendar limit.');
          const imported = args.events.map(value => event({ ...object(value), id: randomUUID(), updatedAt, lastModifiedByAgentId: actor?.agentId }));
          data.events.push(...imported); break;
        }
        case 'createEvent': {
          if (data.events.length >= MAX_EVENTS) throw new Error('Calendar event limit reached.');
          data.events.push(event({ calendarId: data.calendars[0]!.id, allDay: false, location: '', notes: '', url: '', kind: 'event', timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', recurrence: 'none', repeatUntil: null, alertMinutes: null, availability: 'busy', attendees: [], ...args, id: randomUUID(), updatedAt, lastModifiedByAgentId: actor?.agentId })); break;
        }
        case 'updateEvent': { const index = data.events.findIndex(e => e.id === id(args.id)); if (index < 0) throw new Error('Event not found.'); data.events[index] = changedEvent(data.events[index]!, { ...args, lastModifiedByAgentId: actor?.agentId }, new Date(Math.max(now(), Date.parse(data.events[index]!.updatedAt) + 1)).toISOString()); break; }
        case 'updateOccurrence':
        case 'deleteOccurrence': {
          const index = data.events.findIndex(e => e.id === id(args.id));
          if (index < 0) throw new Error('Event not found.');
          const existing = data.events[index]!;
          if (existing.recurrence === 'none') throw new Error('Use the event command for an event that does not repeat.');
          if (args.expectedUpdatedAt === undefined) throw new Error('Read the current event and supply expectedUpdatedAt before changing an occurrence.');
          const occurrenceStart = date(args.occurrenceStart), start = new Date(occurrenceStart);
          const occurrence = expandEvents([existing], start, new Date(start.getTime() + 1)).find(item => item.occurrenceStart === occurrenceStart);
          if (!occurrence) throw new Error('Occurrence not found. Read the current occurrences before editing.');
          const revision = new Date(Math.max(now(), Date.parse(existing.updatedAt) + 1)).toISOString();
          let replacement: CalendarEvent | undefined;
          if (action === 'updateOccurrence') {
            if (data.events.length >= MAX_EVENTS) throw new Error('Calendar event limit reached.');
            const changes = object(args.changes);
            const editable = new Set(['calendarId','title','start','end','allDay','location','notes','url','kind','timeZone','recurrence','repeatUntil','alertMinutes','availability','attendees','excludedDates','source']);
            if (Object.keys(changes).some(key => !editable.has(key))) throw new Error('Invalid occurrence change field.');
            const source = changes.source === undefined ? existing.source : object(changes.source);
            replacement = changedEvent({ ...existing, id: randomUUID(), start: occurrence.occurrenceStart, end: occurrence.occurrenceEnd, recurrence: 'none', repeatUntil: null, excludedDates: [] }, { ...changes, lastModifiedByAgentId: actor?.agentId, ...(source ? { source: { ...source, occurrenceStart } } : {}), recurrence: 'none', repeatUntil: null, excludedDates: [] }, revision);
          }
          data.events[index] = event({ ...existing, excludedDates: [...new Set([...(existing.excludedDates ?? []), eventDayKey(start, existing.timeZone)])], updatedAt: revision, lastModifiedByAgentId: actor?.agentId });
          if (replacement) data.events.push(replacement);
          break;
        }
        case 'deleteEvent': { const index = data.events.findIndex(e => e.id === id(args.id)); if (index < 0) throw new Error('Event not found.'); data.events.splice(index, 1); break; }
        case 'createCalendar': { if (data.calendars.length >= 100) throw new Error('Calendar limit reached.'); data.calendars.push(collection({ color: '#4b9dee', ...args, id: randomUUID() })); break; }
        case 'updateCalendar': { const index = data.calendars.findIndex(c => c.id === id(args.id)); if (index < 0) throw new Error('Calendar not found.'); data.calendars[index] = collection({ ...data.calendars[index], ...args, id: data.calendars[index]!.id }); break; }
        case 'deleteCalendar': { const calendarId = id(args.id); if (!data.calendars.some(c => c.id === calendarId)) throw new Error('Calendar not found.'); if (data.calendars.length === 1) throw new Error('Keep at least one calendar.'); data.calendars = data.calendars.filter(c => c.id !== calendarId); data.events = data.events.filter(e => e.calendarId !== calendarId); break; }
        default: throw new Error('Unknown Calendar action.');
      }
      if (operationKey) { data.operations[operationKey] = fingerprint; const keys = Object.keys(data.operations); for (const key of keys.slice(0, Math.max(0, keys.length - 2_000))) delete data.operations[key]; }
      current(fence); await save(fence, data); return structuredClone(snapshot(data));
    });
    pending = result.catch(() => undefined); return result;
  }
  let timer: ReturnType<typeof setInterval> | undefined, ticking = false, lastTick = now() - 30_000;
  const delivered = new Set<string>();
  async function tick() {
    if (ticking || disposed || !deps.getAccountKey() || !deps.notify) return;
    ticking = true;
    try {
      const fence = capture(), time = now(), from = Math.max(lastTick, time - 60_000);
      const state = await dispatch('snapshot', {}); current(fence); lastTick = time;
      for (const item of state.events) {
        if (item.alertMinutes === null) continue;
        const offset = item.alertMinutes * 60_000;
        for (const occurrence of expandEvents([item], new Date(from + offset), new Date(time + offset + 1))) {
          const due = Date.parse(occurrence.occurrenceStart) - offset;
          const key = `${item.id}:${item.updatedAt}:${occurrence.occurrenceStart}:${item.alertMinutes}`;
          if (due > from && due <= time && !delivered.has(key)) {
            current(fence); deps.notify({ ...item, start: occurrence.occurrenceStart, end: occurrence.occurrenceEnd }); delivered.add(key);
          }
        }
      }
      while (delivered.size > 10_000) delivered.delete(delivered.values().next().value!);
    } finally { ticking = false; }
  }
  return { dispatch, dispatchForAgent: dispatch, tick,
    reset() { generation++; observedAccount = deps.getAccountKey(); delivered.clear(); lastTick = now() - 30_000; },
    start() { if (!timer && !disposed) { timer = setInterval(() => { void tick().catch(error => console.warn('[calendar] Reminder check failed:', error instanceof Error ? error.message : String(error))); }, 30_000); timer.unref?.(); } },
    dispose() { disposed = true; generation++; if (timer) clearInterval(timer); timer = undefined; delivered.clear(); },
  };
}
