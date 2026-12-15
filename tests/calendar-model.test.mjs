import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
const temporary = await mkdtemp(path.join(os.tmpdir(), 'praxa-calendar-model-'));
const output = path.join(temporary, 'model.mjs');
await build({ stdin: { contents: `export * from './frontend/src/production/codex-workspace/calendar-model'; export { calendarDayInsights, calendarOpenTimeDraft } from './frontend/src/production/codex-workspace/calendar-insights';`, resolveDir: process.cwd(), loader: 'ts' }, outfile: output, bundle: true, format: 'esm', platform: 'node', target: 'node22' });
const { calendarDayKey, movePeriod, monthDays, weekDays, expandEvents, occurrencesForDay, layoutTimedEvents, exportCalendarIcs, importCalendarIcs, zonedInputToIso, zonedInputParts, shiftDayKey, calendarDayInsights, calendarOpenTimeDraft } = await import(pathToFileURL(output));
test.after(() => rm(temporary, { recursive: true, force: true }));
const event = (overrides = {}) => ({ id: 'event-1', calendarId: 'home', title: 'Meeting', start: '2026-03-01T14:00:00Z', end: '2026-03-01T15:00:00Z', allDay: false, timeZone: 'America/New_York', location: '', notes: '', url: '', kind: 'meeting', recurrence: 'weekly', repeatUntil: null, alertMinutes: null, availability: 'busy', attendees: [], updatedAt: '2026-03-01T12:00:00Z', ...overrides });
const expand = (item, start, end) => expandEvents([item], new Date(start), new Date(end));

test('calendar day insights use genuine occurrences, busy intervals and local day boundaries', t => {
  const priorZone = process.env.TZ;
  process.env.TZ = 'America/New_York';
  t.after(() => { if (priorZone == null) delete process.env.TZ; else process.env.TZ = priorZone; });
  const date = new Date(2026, 9, 7, 12);
  const at = (day, hour, minute = 0) => new Date(2026, 9, day, hour, minute).toISOString();
  const items = [
    event({ id: 'overnight', recurrence: 'none', start: at(6, 23), end: at(7, 8) }),
    event({ id: 'a', recurrence: 'none', start: at(7, 9), end: at(7, 11) }),
    event({ id: 'b', recurrence: 'none', start: at(7, 10), end: at(7, 12) }),
    event({ id: 'touching', recurrence: 'none', start: at(7, 12), end: at(7, 13) }),
    event({ id: 'free', recurrence: 'none', availability: 'free', start: at(7, 13), end: at(7, 16) }),
    event({ id: 'later', recurrence: 'none', start: at(7, 16), end: at(7, 17) }),
  ];
  const occurrences = expandEvents(items, new Date(2026, 9, 7), new Date(2026, 9, 8));
  const insights = calendarDayInsights(occurrences, date, new Date(2026, 9, 7, 10, 30));
  assert.equal(insights.isToday, true);
  assert.deepEqual(insights.ongoing.map(item => item.id), ['a', 'b']);
  assert.equal(insights.next.id, 'touching');
  assert.deepEqual(insights.overlappingBusy.map(block => block.events.map(item => item.id)), [['a', 'b']], 'Touching intervals and free events cannot become conflicts');
  assert.deepEqual(insights.overlappingBusy.map(block => [block.startMs, block.endMs]), [[Date.parse(at(7, 10)), Date.parse(at(7, 11))]], 'The real overlap is 10–11, not the whole 9–12 busy group');
  const chain = expandEvents([
    event({ id: 'a', recurrence: 'none', start: at(7, 9), end: at(7, 10) }),
    event({ id: 'b', recurrence: 'none', start: at(7, 9, 30), end: at(7, 11) }),
    event({ id: 'c', recurrence: 'none', start: at(7, 10, 30), end: at(7, 12) }),
    event({ id: 'd', recurrence: 'none', start: at(7, 9, 45), end: at(7, 10, 45) }),
  ], new Date(2026, 9, 7), new Date(2026, 9, 8));
  assert.deepEqual(calendarDayInsights(chain, date, new Date(2026, 9, 7, 8)).overlappingBusy.map(block => [block.startMs, block.endMs, block.events.map(item => item.id)]), [
    [Date.parse(at(7, 9, 30)), Date.parse(at(7, 9, 45)), ['a', 'b']],
    [Date.parse(at(7, 9, 45)), Date.parse(at(7, 10)), ['a', 'b', 'd']],
    [Date.parse(at(7, 10)), Date.parse(at(7, 10, 30)), ['b', 'd']],
    [Date.parse(at(7, 10, 30)), Date.parse(at(7, 10, 45)), ['b', 'd', 'c']],
    [Date.parse(at(7, 10, 45)), Date.parse(at(7, 11)), ['b', 'c']],
  ], 'A transitive busy group reports only the participants active in each real interval');
  const midnight = expandEvents([
    event({ id: 'overnight', recurrence: 'none', start: at(6, 23), end: at(7, 1) }),
    event({ id: 'early', recurrence: 'none', start: at(7, 0), end: at(7, 2) }),
  ], new Date(2026, 9, 7), new Date(2026, 9, 8));
  assert.deepEqual(calendarDayInsights(midnight, date, new Date(2026, 9, 6)).overlappingBusy.map(block => [block.startMs, block.endMs]), [[Date.parse(at(7, 0)), Date.parse(at(7, 1))]], 'An overnight conflict is clipped to the selected local day');
  assert.deepEqual(insights.gaps.map(gap => [gap.startMs, gap.endMs]), [[Date.parse(at(7, 13)), Date.parse(at(7, 16))], [Date.parse(at(7, 17)), Date.parse(at(8, 0))]], 'An availability-free event cannot hide an open calendar interval, and elapsed gaps stay excluded');
  assert.equal(insights.events.filter(item => item.id === 'overnight').length, 1);
  const past = calendarDayInsights(occurrences, date, new Date(2026, 9, 8));
  assert.equal(past.next, null); assert.deepEqual(past.gaps, []); assert.deepEqual(past.ongoing, []);
  const allDay = expandEvents([event({ id: 'all-day', allDay: true, recurrence: 'none', start: at(7, 0), end: at(8, 0) })], new Date(2026, 9, 7), new Date(2026, 9, 8));
  assert.deepEqual(calendarDayInsights([...occurrences, ...allDay], date, new Date(2026, 9, 7, 10)).gaps, [], 'A busy all-day occurrence prevents open-time claims');
  for (const [month, day, hours] of [[2, 8, 23], [10, 1, 25]]) {
    const selected = new Date(2026, month, day, 12);
    const boundary = calendarDayInsights([], selected, new Date(2026, 0, 1));
    assert.equal(boundary.dayEndMs - boundary.dayStartMs, hours * 60 * 60_000, 'Local calendar boundaries preserve daylight-saving day length');
  }
});

test('calendar open-time drafts recheck current gaps and retain minute-safe bounds', t => {
  const priorZone = process.env.TZ;
  process.env.TZ = 'America/New_York';
  t.after(() => { if (priorZone == null) delete process.env.TZ; else process.env.TZ = priorZone; });
  const date = new Date(2026, 9, 7, 12);
  const at = (hour, minute = 0, second = 0) => new Date(2026, 9, 7, hour, minute, second);
  const items = [event({ recurrence: 'none', start: at(15).toISOString(), end: at(16).toISOString() })];
  const dayStart = new Date(2026, 9, 7), dayEnd = new Date(2026, 9, 8);
  const occurrence = values => expandEvents(values, dayStart, dayEnd);
  const current = (now, values = items) => calendarDayInsights(occurrence(values), date, now);
  const selected = { startMs: at(13).getTime(), endMs: at(15).getTime() };
  assert.deepEqual(calendarOpenTimeDraft(current(at(13, 7, 20)), selected), { startMs: at(13, 8).getTime(), endMs: at(14, 8).getTime() }, 'Now rounds up and a long gap prefills only one hour');
  assert.deepEqual(calendarOpenTimeDraft(current(at(13)), { ...selected, endMs: at(13, 45).getTime() }), { startMs: at(13).getTime(), endMs: at(13, 45).getTime() }, 'Short gaps cannot be extended to the default one-hour duration');
  assert.deepEqual(calendarOpenTimeDraft(current(at(13), [...items, event({ id: 'new-busy', recurrence: 'none', start: at(13, 45).toISOString(), end: at(15).toISOString() })]), selected), { startMs: at(13).getTime(), endMs: at(13, 45).getTime() }, 'New busy events shorten a previously displayed gap');
  assert.equal(calendarOpenTimeDraft(current(at(13, 5), [...items, event({ id: 'new-busy', recurrence: 'none', start: at(13).toISOString(), end: at(13, 10).toISOString() })]), selected), null, 'An occupied start cannot silently jump to a later gap');
  assert.deepEqual(calendarOpenTimeDraft(current(at(14, 30)), selected), { startMs: at(14, 30).getTime(), endMs: at(15).getTime() });
  assert.equal(calendarOpenTimeDraft(current(at(14, 30, 1)), selected), null, 'Less than 30 whole editable minutes is no longer an actionable gap');
  assert.equal(calendarOpenTimeDraft(current(dayEnd), selected), null, 'Elapsed dates cannot open a current draft');
  assert.equal(calendarOpenTimeDraft(current(at(13), [...items, event({ id: 'all-day', allDay: true, recurrence: 'none', start: dayStart.toISOString(), end: dayEnd.toISOString() })]), selected), null, 'Busy all-day events suppress draft availability');
  assert.equal(calendarOpenTimeDraft(current(at(13)), { startMs: NaN, endMs: at(15).getTime() }), null);
  const late = { startMs: at(23, 30).getTime(), endMs: dayEnd.getTime() };
  assert.deepEqual(calendarOpenTimeDraft(current(at(23, 30)), late), late, 'The final 30-minute draft stops at local midnight');
});

test('month and year navigation clamps month endings; grids start Sunday', () => {
  assert.equal(calendarDayKey(movePeriod(new Date(2028, 0, 31), 'month', 1)), '2028-02-29');
  assert.equal(calendarDayKey(movePeriod(new Date(2028, 1, 29), 'year', 1)), '2029-02-28');
  const grid = monthDays(new Date(2026, 9, 6));
  assert.equal(grid.length, 42); assert.equal(grid[0].getDay(), 0);
  assert.equal(calendarDayKey(grid[0]), '2026-09-27');
  assert.equal(calendarDayKey(weekDays(new Date(2026, 9, 6))[0]), '2026-10-04');
});
test('recurrence preserves wall time across DST and skips excluded event-zone dates', () => {
  const results = expand(event({ excludedDates: ['2026-03-15'] }), '2026-03-01', '2026-03-23');
  assert.deepEqual(results.map(item => item.occurrenceStart), ['2026-03-01T14:00:00.000Z', '2026-03-08T13:00:00.000Z', '2026-03-22T13:00:00.000Z']);
  const fall = expand(event({ start: '2026-10-25T13:00:00Z', end: '2026-10-25T14:00:00Z' }), '2026-10-25', '2026-11-09');
  assert.deepEqual(fall.map(item => item.occurrenceStart), ['2026-10-25T13:00:00.000Z', '2026-11-01T14:00:00.000Z', '2026-11-08T14:00:00.000Z']);
});
test('monthly and yearly series skip nonexistent dates and seek into old series', () => {
  const monthly = expand(event({ start: '2026-01-31T14:00:00Z', end: '2026-01-31T15:00:00Z', recurrence: 'monthly' }), '2026-01-01', '2026-05-01');
  assert.deepEqual(monthly.map(item => item.occurrenceStart.slice(0, 10)), ['2026-01-31', '2026-03-31']);
  const yearly = expand(event({ start: '2024-02-29T14:00:00Z', end: '2024-02-29T15:00:00Z', recurrence: 'yearly' }), '2025-01-01', '2029-01-01');
  assert.deepEqual(yearly.map(item => item.occurrenceStart.slice(0, 10)), ['2028-02-29']);
  const old = expand(event({ start: '1900-01-01T14:00:00Z', end: '1900-01-01T15:00:00Z', recurrence: 'daily' }), '2026-10-01', '2026-10-03');
  assert.equal(old.length, 2);
});
test('all-day recurrence has exclusive calendar end and remains on its date in another display zone', () => {
  const item = event({ start: '2026-03-07T05:00:00Z', end: '2026-03-08T05:00:00Z', allDay: true, recurrence: 'daily', repeatUntil: '2026-03-09', excludedDates: ['2026-03-09'] });
  const results = expand(item, '2026-03-07', '2026-03-11');
  assert.equal(results.length, 2);
  assert.equal(results[1].occurrenceEnd, '2026-03-09T04:00:00.000Z');
  assert.deepEqual(occurrencesForDay(results, new Date(2026, 2, 8)).map(item => item.occurrenceStart), ['2026-03-08T05:00:00.000Z']);
  assert.equal(occurrencesForDay(results, new Date(2026, 2, 9)).length, 0);
});
test('editor conversion rejects DST gaps and invalid dates, preserving event timezone', () => {
  assert.equal(zonedInputToIso('2026-03-08', '02:30', 'America/New_York'), null);
  assert.equal(zonedInputToIso('2026-02-30', '09:00', 'America/New_York'), null);
  assert.equal(zonedInputToIso('2026-11-01', '01:30', 'America/New_York'), '2026-11-01T05:30:00.000Z');
  assert.deepEqual(zonedInputParts('2026-03-08T13:00:00Z', 'America/New_York'), { date: '2026-03-08', time: '09:00' });
  assert.equal(shiftDayKey('2026-12-31', 1), '2027-01-01');
});
test('overlapping events share columns; touching events reuse a column', () => {
  const date = new Date(2026, 9, 6), local = hour => new Date(2026, 9, 6, hour).toISOString();
  const items = [event({ id: 'a', recurrence: 'none', start: local(9), end: local(11) }), event({ id: 'b', recurrence: 'none', start: local(10), end: local(12) }), event({ id: 'c', recurrence: 'none', start: local(12), end: local(13) })];
  const layout = layoutTimedEvents(expandEvents(items, date, new Date(2026, 9, 7)), date);
  assert.deepEqual(layout.map(({ column, columns }) => [column, columns]), [[0, 2], [1, 2], [0, 1]]);
});
test('iCalendar roundtrip preserves escaping, timezone recurrence, exclusions, and alerts', () => {
  const original = event({ title: 'Planning, design; café \\ notes', notes: 'First line\nSecond; comma, slash\\', excludedDates: ['2026-03-15'], repeatUntil: '2026-03-31', alertMinutes: 15, attendees: ['one@example.com'], location: 'Office; Floor 2' });
  const text = exportCalendarIcs([original]);
  const [result] = importCalendarIcs(text, 'imported');
  for (const key of ['title', 'notes', 'location', 'recurrence', 'timeZone', 'alertMinutes']) assert.equal(result[key], original[key]);
  assert.deepEqual(result.excludedDates, original.excludedDates);
  assert.deepEqual(result.attendees, original.attendees);
  assert.equal(result.calendarId, 'imported');
  assert.deepEqual(expand({ ...result, id: 'imported' }, '2026-03-01', '2026-04-02').map(item => item.occurrenceStart), expand(original, '2026-03-01', '2026-04-02').map(item => item.occurrenceStart));
  const [withoutNotes] = importCalendarIcs(exportCalendarIcs([event({ alertMinutes: 5 })]), 'home');
  assert.equal(withoutNotes.notes, '');
});
test('iCalendar unfolds Unicode safely and rejects unsupported recurrence rather than losing it', () => {
  const title = '日本語の予定'.repeat(30);
  const text = exportCalendarIcs([event({ title })]);
  assert.equal(importCalendarIcs(text, 'home')[0].title, title);
  assert.ok(text.split('\r\n').every(line => Buffer.byteLength(line, 'utf8') <= 75));
  assert.throws(() => importCalendarIcs(text.replace('RRULE:FREQ=WEEKLY', 'RRULE:FREQ=WEEKLY;BYDAY=MO,FR'), 'home'), /Unsupported recurrence/);
  assert.throws(() => importCalendarIcs('BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART;VALUE=DATE:20260230\nEND:VEVENT\nEND:VCALENDAR', 'home'), /Invalid calendar date/);
});

test('iCalendar day durations retain midnight across DST for all-day events', () => {
  const [item] = importCalendarIcs('BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART;VALUE=DATE:20260308\nX-PRAXA-TIMEZONE:America/New_York\nDURATION:P1D\nEND:VEVENT\nEND:VCALENDAR', 'home');
  assert.equal(item.start, '2026-03-08T05:00:00.000Z');
  assert.equal(item.end, '2026-03-09T04:00:00.000Z');
  const [restored] = importCalendarIcs(exportCalendarIcs([{ ...item, id: 'all-day', updatedAt: '2026-01-01T00:00:00Z' }]), 'home');
  assert.equal(restored.start, item.start);
  assert.equal(restored.end, item.end);
});

test('iCalendar import retains source identity for repeat imports and export preserves booking provenance', () => {
  const source = { provider: 'booking-provider', id: 'confirmation,one;two', occurrenceStart: '2026-03-08T13:00:00.000Z' };
  const imported = importCalendarIcs(exportCalendarIcs([event({ source })]), 'home');
  assert.deepEqual(imported[0].source, source);
  const ordinary = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:external-event-123\r\nDTSTART:20261007T140000Z\r\nDTEND:20261007T150000Z\r\nSUMMARY:Meeting\r\nEND:VEVENT\r\nEND:VCALENDAR';
  assert.deepEqual(importCalendarIcs(ordinary, 'home')[0].source, { provider: 'ical', id: 'external-event-123' });
});
