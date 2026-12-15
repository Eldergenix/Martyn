import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
const temporary = await mkdtemp(path.join(os.tmpdir(), 'praxa-calendar-queries-'));
const output = path.join(temporary, 'queries.mjs');
await build({ entryPoints: ['source/shared/calendar-queries.ts'], outfile: output, bundle: true, format: 'esm', platform: 'node', target: 'node22' });
const { queryCalendarAvailability, findCalendarConflicts } = await import(pathToFileURL(output));
test.after(() => rm(temporary, { recursive: true, force: true }));
const event = (overrides = {}) => ({ id: 'event-1', calendarId: 'home', title: 'Meeting', start: '2026-03-01T14:00:00Z', end: '2026-03-01T15:00:00Z', allDay: false, timeZone: 'America/New_York', location: '', notes: '', url: '', kind: 'meeting', recurrence: 'none', repeatUntil: null, alertMinutes: null, availability: 'busy', attendees: [], updatedAt: '2026-03-01T12:00:00Z', ...overrides });
const iso = hour => `2026-03-01T${String(hour).padStart(2, '0')}:00:00.000Z`;

test('availability clips and merges busy intervals and filters free gaps by actual duration', () => {
  const items = [event({ id: 'a', start: iso(8), end: iso(10) }), event({ id: 'b', start: iso(9), end: iso(11) }), event({ id: 'c', start: iso(11), end: iso(12) }), event({ id: 'd', start: iso(14), end: iso(17) }), event({ id: 'free', start: iso(12), end: iso(14), availability: 'free' })];
  assert.deepEqual(queryCalendarAvailability(items, { start: iso(9), end: iso(16), durationMinutes: 90 }), {
    busy: [{ start: iso(9), end: iso(12), eventIds: ['a', 'b', 'c'] }, { start: iso(14), end: iso(16), eventIds: ['d'] }],
    free: [{ start: iso(12), end: iso(14) }],
  });
  assert.equal(queryCalendarAvailability(items, { start: iso(9), end: iso(16), durationMinutes: 121 }).free.length, 0);
  assert.deepEqual(findCalendarConflicts(items, { start: iso(12), end: iso(14) }), []);
  assert.deepEqual(findCalendarConflicts(items, { start: iso(14), end: iso(16), excludeEventIds: ['d'] }), []);
});

test('availability computes recurring meetings through DST and skips deleted instances', () => {
  const items = [event({ recurrence: 'weekly', excludedDates: ['2026-03-15'] })];
  const query = day => queryCalendarAvailability(items, { start: `${day}T12:00:00Z`, end: `${day}T15:00:00Z` });
  assert.deepEqual(query('2026-03-08').busy, [{ start: '2026-03-08T13:00:00.000Z', end: '2026-03-08T14:00:00.000Z', eventIds: ['event-1'] }]);
  assert.deepEqual(query('2026-03-15').busy, []);
});

test('all-day dates follow requested display zone and DST, with exact exclusive boundaries', () => {
  const items = [event({ allDay: true, start: '2026-03-08T05:00:00Z', end: '2026-03-09T04:00:00Z' })];
  assert.deepEqual(queryCalendarAvailability(items, { start: '2026-03-08T00:00:00Z', end: '2026-03-10T00:00:00Z', timeZone: 'America/Los_Angeles' }), {
    busy: [{ start: '2026-03-08T08:00:00.000Z', end: '2026-03-09T07:00:00.000Z', eventIds: ['event-1'] }],
    free: [{ start: '2026-03-08T00:00:00.000Z', end: '2026-03-08T08:00:00.000Z' }, { start: '2026-03-09T07:00:00.000Z', end: '2026-03-10T00:00:00.000Z' }],
  });
  const far = [event({ allDay: true, timeZone: 'Pacific/Kiritimati', start: '2026-03-07T10:00:00Z', end: '2026-03-08T10:00:00Z' })];
  assert.equal(findCalendarConflicts(far, { start: '2026-03-09T10:00:00Z', end: '2026-03-09T11:00:00Z', timeZone: 'Etc/GMT+12' }).length, 1);
});

test('all-day dates that lose midnight to DST start at the first real minute', () => {
  const items = [event({ allDay: true, timeZone: 'UTC', start: '2026-09-06T00:00:00Z', end: '2026-09-07T00:00:00Z' })];
  assert.deepEqual(findCalendarConflicts(items, { start: '2026-09-06T00:00:00Z', end: '2026-09-08T00:00:00Z', timeZone: 'America/Santiago' }), [{ start: '2026-09-06T04:00:00.000Z', end: '2026-09-07T03:00:00.000Z', eventIds: ['event-1'] }]);
});

test('availability rejects ambiguous timestamps and unbounded or invalid queries', () => {
  const query = { start: iso(9), end: iso(16) };
  assert.throws(() => queryCalendarAvailability([], { ...query, start: '2026-03-01T09:00:00' }), /timezone offset/);
  assert.throws(() => queryCalendarAvailability([], { ...query, end: iso(9) }), /positive/);
  assert.throws(() => queryCalendarAvailability([], { ...query, end: '2028-01-01T00:00:00Z' }), /366 days/);
  assert.throws(() => queryCalendarAvailability([], { ...query, timeZone: 'Mars/Olympus' }), /IANA/);
  for (const durationMinutes of [0, -1, NaN, Infinity]) assert.throws(() => queryCalendarAvailability([], { ...query, durationMinutes }), /positive finite/);
});
