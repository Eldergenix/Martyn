import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { before, after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
let moduleDir, createCalendarService, createRoutedCalendar;
before(async () => {
  moduleDir = await mkdtemp(path.join(os.tmpdir(), 'praxa-calendar-modules-'));
  for (const [name, file] of [['service','source/electron-main/calendar/service.ts'], ['routed','source/node-agent-coordinator/routed-calendar.ts']]) {
    await build({ entryPoints: [path.resolve(file)], outfile: path.join(moduleDir, `${name}.mjs`), bundle:true, format:'esm', platform:'node', target:'node22' });
  }
  ({ createCalendarService } = await import(pathToFileURL(path.join(moduleDir, 'service.mjs')).href));
  ({ createRoutedCalendar } = await import(pathToFileURL(path.join(moduleDir, 'routed.mjs')).href));
});
after(async () => { await rm(moduleDir, {recursive:true,force:true}); });
async function fixture(t) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(),'praxa-calendar-fixture-'));
  const state = { account:'account-a', time:Date.parse('2026-10-06T14:00:00Z'), notifications:[] };
  const deps = { dataDir, getAccountKey:()=>state.account, now:()=>state.time, assertAgentAccess: async agentId => { if (agentId !== 'agent-a') throw new Error('Access denied'); }, notify:event=>state.notifications.push(event) };
  const service = createCalendarService(deps);
  t.after(async()=>{ service.dispose(); await rm(dataDir,{recursive:true,force:true}); });
  const input = { title:'Design review', start:'2026-10-06T15:00:00Z', end:'2026-10-06T16:00:00Z', timeZone:'America/New_York' };
  const context = { agentId:'agent-a',accountScope:'account-a',turnId:'turn-a',toolCallId:'call-a' };
  return { service,state,deps,dataDir,input,context };
}
test('UI and agent edits share durable account storage, retain partial fields, reject stale changes',async t=>{
  const f=await fixture(t);
  const first=await f.service.dispatchForAgent('createEvent',f.input,f.context), item=first.events[0];
  const next=await f.service.dispatch('updateEvent',{id:item.id,expectedUpdatedAt:item.updatedAt,location:'Room 4'});
  assert.notEqual(next.events[0].updatedAt,item.updatedAt);
  assert.equal(next.events[0].title,'Design review'); assert.equal(next.events[0].location,'Room 4');
  await assert.rejects(f.service.dispatch('updateEvent',{id:item.id,expectedUpdatedAt:item.updatedAt,title:'Stale'}),/changed while/);
  const reopened=createCalendarService(f.deps); t.after(()=>reopened.dispose());
  assert.deepEqual(await reopened.dispatch('snapshot'),next);
  f.state.account='account-b'; f.service.reset(); assert.equal((await f.service.dispatch('snapshot')).events.length,0);
  await assert.rejects(f.service.dispatchForAgent('snapshot',{},f.context),/another account/);
  f.state.account='account-a'; f.service.reset(); assert.equal((await f.service.dispatch('snapshot')).events.length,1);
  const files=await readdir(path.join(f.dataDir,'calendar')); assert.equal(files.length,1);
  assert.equal(JSON.parse(await readFile(path.join(f.dataDir,'calendar',files[0]),'utf8')).version,1);
});
test('atomic import, event validation, guarded calendar deletion and tool idempotency',async t=>{
  const f=await fixture(t);
  const first=await f.service.dispatchForAgent('createEvent',f.input,f.context);
  assert.equal((await f.service.dispatchForAgent('createEvent',f.input,f.context)).events.length,1);
  await assert.rejects(f.service.dispatchForAgent('createEvent',{...f.input,title:'Different'},f.context),/already used/);
  await assert.rejects(f.service.dispatch('createEvent',{...f.input,end:f.input.start}),/end after/);
  await assert.rejects(f.service.dispatch('createEvent',{...f.input,start:'2026-02-30T15:00:00Z'}),/valid ISO date/);
  await assert.rejects(f.service.dispatch('createEvent',{...f.input,excludedDates:['2026-02-30']}),/excluded dates/);
  await f.service.dispatch('updateEvent',{id:first.events[0].id,recurrence:'daily',repeatUntil:'2026-10-07'});
  await assert.rejects(f.service.dispatch('createEvent',{...f.input,calendarId:'missing'}),/ownership/);
  await assert.rejects(f.service.dispatch('importEvents',{events:[{...first.events[0],title:'valid'}, {...first.events[0],end:first.events[0].start}]}),/end after/);
  assert.equal((await f.service.dispatch('snapshot')).events.length,1);
  await f.service.dispatch('deleteCalendar',{id:'personal'});
  assert.equal((await f.service.dispatch('snapshot')).events.length,0);
  await assert.rejects(f.service.dispatch('deleteCalendar',{id:'work'}),/at least one/);
});
test('concurrent edits serialize and reminders follow recurrence and deduplicate',async t=>{
  const f=await fixture(t);
  await Promise.all(Array.from({length:8},(_,i)=>f.service.dispatch('createEvent',{...f.input,title:`Event ${i}`})));
  assert.equal((await f.service.dispatch('snapshot')).events.length,8);
  await f.service.dispatch('createEvent',{...f.input,title:'Reminder',start:'2026-10-05T14:00:00Z',end:'2026-10-05T15:00:00Z',recurrence:'daily',alertMinutes:0});
  await f.service.tick(); await f.service.tick(); assert.equal(f.state.notifications.length,1);
  assert.equal(f.state.notifications[0].start,'2026-10-06T14:00:00.000Z');
});
test('routed tools invoke the main service and distinguish local bookings from external action',async t=>{
  const f=await fixture(t), calls=[];
  const routed=createRoutedCalendar({...f.context,signal:new AbortController().signal,assertCurrent(){},dispatchRemote:async(method,request)=>{calls.push(method);return f.service.dispatchForAgent(request.action,request.args,request.context);}});
  const create=routed.tools.find(tool=>tool.name==='praxa_calendar_create_event');
  await routed.execute(create,{...f.input,kind:'booking',recurrence:'daily',excludedDates:['2026-10-08']},'tool-create');
  const list=routed.tools.find(tool=>tool.name==='praxa_calendar_list');
  const result=await routed.execute(list,{query:'design'},'tool-list');
  assert.equal(result.events.length,1); assert.equal(result.events[0].kind,'booking'); assert.deepEqual(calls,['executeCalendar','executeCalendar']);
  const range = await routed.execute(list,{query:'booking',timeMin:'2026-10-07T00:00:00Z',timeMax:'2026-10-09T00:00:00Z'},'tool-range');
  assert.equal(range.events.length,1); assert.deepEqual(range.occurrences.map(event=>event.occurrenceStart),['2026-10-07T15:00:00.000Z']);
  await assert.rejects(routed.execute(list,{timeMin:'2026-10-07T00:00:00Z'},'tool-partial-range'),/both timeMin and timeMax/);
  await assert.rejects(routed.execute(list,{timeMin:'2026-10-07T00:00:00Z',timeMax:'2028-10-07T00:00:00Z'},'tool-long-range'),/at most one year/);
  assert.match(routed.instructions,/not an actual external reservation/);
});

test('single-occurrence changes are atomic, preserve later dates, reject stale writes and replay safely', async t => {
  const f = await fixture(t);
  const initial = await f.service.dispatch('createEvent', { ...f.input, recurrence: 'weekly', alertMinutes: 10 });
  const series = initial.events[0], occurrenceStart = '2026-10-13T15:00:00Z';
  const args = { id: series.id, expectedUpdatedAt: series.updatedAt, occurrenceStart, changes: { start: '2026-10-14T17:00:00Z', title: 'Moved review' } };
  await assert.rejects(f.service.dispatch('updateOccurrence', { ...args, changes: { start: '2026-10-14T17:00:00Z', calendarId: 'missing' } }), /ownership/);
  assert.deepEqual(await f.service.dispatch('snapshot'), initial);
  await assert.rejects(f.service.dispatch('deleteOccurrence', { ...args, occurrenceStart: '2026-10-13T15:01:00Z' }), /Occurrence not found/);
  const moved = await f.service.dispatchForAgent('updateOccurrence', args, f.context);
  const original = moved.events.find(item => item.id === series.id), replacement = moved.events.find(item => item.id !== series.id);
  assert.deepEqual(original.excludedDates, ['2026-10-13']);
  assert.equal(original.start, series.start); assert.equal(original.recurrence, 'weekly');
  assert.equal(replacement.title, 'Moved review'); assert.equal(replacement.recurrence, 'none');
  assert.equal(replacement.start, '2026-10-14T17:00:00.000Z'); assert.equal(replacement.end, '2026-10-14T18:00:00.000Z');
  assert.equal(replacement.alertMinutes, 10);
  assert.deepEqual(await f.service.dispatchForAgent('updateOccurrence', args, f.context), moved);
  await assert.rejects(f.service.dispatch('deleteOccurrence', { id: series.id, expectedUpdatedAt: series.updatedAt, occurrenceStart: '2026-10-20T15:00:00Z' }), /changed while/);
  const deletion = { id: series.id, expectedUpdatedAt: original.updatedAt, occurrenceStart: '2026-10-20T15:00:00Z' };
  const deleteContext = { ...f.context, toolCallId: 'delete-instance' };
  const deleted = await f.service.dispatchForAgent('deleteOccurrence', deletion, deleteContext);
  assert.deepEqual(deleted.events.find(item => item.id === series.id).excludedDates, ['2026-10-13', '2026-10-20']);
  assert.deepEqual(await f.service.dispatchForAgent('deleteOccurrence', deletion, deleteContext), deleted);
  const routed = createRoutedCalendar({ ...f.context, signal: new AbortController().signal, assertCurrent() {}, dispatchRemote: async (_, request) => f.service.dispatchForAgent(request.action, request.args, request.context) });
  const remaining = await routed.execute(routed.tools.find(item => item.name === 'praxa_calendar_list'), { timeMin: '2026-10-20T00:00:00Z', timeMax: '2026-10-28T00:00:00Z' }, 'remaining');
  assert.deepEqual(remaining.occurrences.map(item => item.occurrenceStart), ['2026-10-27T15:00:00.000Z']);
});
test('sparse agent updates preserve nullable values and explicitly clear them; occurrence tools route correctly', async t => {
  const f = await fixture(t);
  const routed = createRoutedCalendar({ ...f.context, signal: new AbortController().signal, assertCurrent() {}, dispatchRemote: async (_, request) => f.service.dispatchForAgent(request.action, request.args, request.context) });
  const tool = name => routed.tools.find(item => item.name === name);
  const first = await routed.execute(tool('praxa_calendar_create_event'), { ...f.input, recurrence: 'daily', repeatUntil: '2026-10-30', alertMinutes: 15 }, 'create');
  const item = first.events[0];
  const strictNulls = Object.fromEntries(Object.keys(tool('praxa_calendar_update_event').inputSchema.properties).map(key => [key, null]));
  const changed = await routed.execute(tool('praxa_calendar_update_event'), { ...strictNulls, id: item.id, expectedUpdatedAt: item.updatedAt, location: 'Studio' }, 'edit');
  assert.equal(changed.events[0].repeatUntil, '2026-10-30'); assert.equal(changed.events[0].alertMinutes, 15);
  const cleared = await routed.execute(tool('praxa_calendar_update_event'), { id: item.id, expectedUpdatedAt: changed.events[0].updatedAt, clearAlert: true, clearRepeatUntil: true }, 'clear');
  assert.equal(cleared.events[0].alertMinutes, null); assert.equal(cleared.events[0].repeatUntil, null);
  const moved = await routed.execute(tool('praxa_calendar_update_occurrence'), { id: item.id, expectedUpdatedAt: cleared.events[0].updatedAt, occurrenceStart: '2026-10-07T15:00:00Z', changes: { notes: 'One date only', start: '2026-10-07T17:00:00Z' } }, 'one');
  assert.equal(moved.events.length, 2); assert.equal(moved.events.find(event => event.id !== item.id).end, '2026-10-07T18:00:00.000Z');
  await routed.execute(tool('praxa_calendar_delete_occurrence'), { id: item.id, expectedUpdatedAt: moved.events.find(event => event.id === item.id).updatedAt, occurrenceStart: '2026-10-08T15:00:00Z' }, 'delete-one');
});
test('all-day boundaries and start-only moves preserve calendar-day duration across DST', async t => {
  const f = await fixture(t);
  await assert.rejects(f.service.dispatch('createEvent', { ...f.input, allDay: true }), /midnight/);
  const first = await f.service.dispatch('createEvent', { ...f.input, allDay: true, start: '2026-10-31T00:00:00-04:00', end: '2026-11-01T00:00:00-04:00' });
  const moved = await f.service.dispatch('updateEvent', { id: first.events[0].id, start: '2026-11-01T00:00:00-04:00' });
  assert.equal(moved.events[0].end, '2026-11-02T05:00:00.000Z');
});
test('agent availability reports recurring busy intervals and ignores free events', async t => {
  const f = await fixture(t);
  await f.service.dispatch('createEvent', { ...f.input, recurrence: 'daily' });
  await f.service.dispatch('createEvent', { ...f.input, title: 'Flexible task', start: '2026-10-07T17:00:00Z', end: '2026-10-07T18:00:00Z', availability: 'free' });
  const routed = createRoutedCalendar({ ...f.context, signal: new AbortController().signal, assertCurrent() {}, dispatchRemote: async (_, request) => f.service.dispatchForAgent(request.action, request.args, request.context) });
  const result = await routed.execute(routed.tools.find(item => item.name === 'praxa_calendar_availability'), { timeMin: '2026-10-07T14:00:00Z', timeMax: '2026-10-07T18:00:00Z', timeZone: 'America/New_York', durationMinutes: 90 }, 'available');
  assert.deepEqual(result.busy.map(({start,end})=>({start,end})), [{ start: '2026-10-07T15:00:00.000Z', end: '2026-10-07T16:00:00.000Z' }]);
  assert.deepEqual(result.free, [{ start: '2026-10-07T16:00:00.000Z', end: '2026-10-07T18:00:00.000Z' }]);
});

test('source references prevent duplicate scheduled bookings and survive sparse and occurrence edits', async t => {
  const f = await fixture(t);
  const source = { provider: 'booking-provider', id: 'confirmation-123' };
  const attempts = await Promise.allSettled([
    f.service.dispatchForAgent('createEvent', { ...f.input, source, recurrence: 'weekly' }, f.context),
    f.service.dispatchForAgent('createEvent', { ...f.input, source, recurrence: 'weekly' }, { ...f.context, turnId: 'later-run' }),
  ]);
  assert.equal(attempts.filter(item => item.status === 'fulfilled').length, 1);
  assert.match(attempts.find(item => item.status === 'rejected').reason.message, /already saved as Calendar event/);
  let item = (await f.service.dispatch('snapshot')).events[0];
  assert.equal(item.lastModifiedByAgentId, 'agent-a');
  let next = await f.service.dispatch('updateEvent', { id: item.id, expectedUpdatedAt: item.updatedAt, notes: 'Updated by user', lastModifiedByAgentId: 'spoofed-agent' });
  item = next.events[0];
  assert.deepEqual(item.source, source); assert.equal(item.lastModifiedByAgentId, undefined);
  next = await f.service.dispatchForAgent('updateOccurrence', { id: item.id, expectedUpdatedAt: item.updatedAt, occurrenceStart: '2026-10-13T15:00:00Z', changes: { title: 'Changed appointment' } }, { ...f.context, toolCallId: 'move' });
  const detached = next.events.find(event => event.id !== item.id);
  assert.deepEqual(detached.source, { ...source, occurrenceStart: '2026-10-13T15:00:00.000Z' });
  assert.equal(detached.lastModifiedByAgentId, 'agent-a');
  assert.equal(next.events.find(event => event.id === item.id).lastModifiedByAgentId, 'agent-a');
  await assert.rejects(f.service.dispatch('importEvents', { events: [{ ...detached, title: 'Duplicate import' }] }), /already saved/);
  assert.equal((await f.service.dispatch('snapshot')).events.length, 2);
  const routed = createRoutedCalendar({ ...f.context, signal: new AbortController().signal, assertCurrent() {}, dispatchRemote: async (_, request) => f.service.dispatchForAgent(request.action, request.args, request.context) });
  const found = await routed.execute(routed.tools.find(tool => tool.name === 'praxa_calendar_list'), { sourceProvider: source.provider, sourceId: source.id }, 'find-source');
  assert.equal(found.events.length, 2);
});
