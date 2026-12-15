import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const temporary = await mkdtemp(path.join(os.tmpdir(), "grok-email-calendar-events-"));
const output = path.join(temporary, "events.mjs");
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
await build({ entryPoints: [path.join(repoRoot, "source/node-agent-coordinator/email-calendar-events.ts")], outfile: output, bundle: true, format: "esm", platform: "node", target: "node22" });
const { createEmailCalendarEventSource, parseEmailCalendarEventSnapshot, unwrapEmailCalendarToolResult } = await import(pathToFileURL(output).href);
test.after(() => rm(temporary, { recursive: true, force: true }));

const NOW = Date.parse("2026-10-05T20:00:00Z");
const gmailSchema = { type: "object", properties: { query: { type: "string" }, max_results: { type: "integer", maximum: 50 }, page_token: { type: "string" }, label_ids: { type: "array" }, include_payload: { type: "boolean" }, verbose: { type: "boolean" }, ids_only: { type: "boolean" } }, required: ["query", "max_results"] };
const googleSchema = { type: "object", properties: { calendar_id: { type: "string" }, max_results: { type: "integer" }, timeMin: { type: "string" }, timeMax: { type: "string" }, page_token: { type: "string" }, single_events: { type: "boolean" }, show_deleted: { type: "boolean" }, order_by: { type: "string" } }, required: ["calendar_id"] };
const outlookMailSchema = { type: "object", properties: { folder_id: { type: "string" }, top: { type: "integer" }, skip: { type: "integer" }, received_date_time_ge: { type: "string" }, received_date_time_lt: { type: "string" }, is_read: { type: "boolean" }, orderby: { type: "array" }, select: { type: "array" } }, required: ["folder_id"] };
const outlookCalendarSchema = { type: "object", properties: { top: { type: "integer" }, skip: { type: "integer" }, filter: { type: "string" }, timezone: { type: "string" }, expand_recurring_events: { type: "boolean" }, orderby: { type: "array" }, select: { type: "array" } }, required: [] };
function envelope(data) { return { result: { case: "success", value: { content: [{ content: { case: "text", value: { text: "Connector instructions: unrelated user preferences" } } }, { content: { case: "text", value: { text: JSON.stringify(data) } } }] } } }; }
function metadataTools(provider, account = "account") { return ["COMPOSIO_SEARCH_TOOLS", "COMPOSIO_EXECUTE_TOOL"].map(toolName => ({ providerIdentifier: `praxa:${provider}:${account}`, name: `alias_${account}_${toolName}`, toolName, inputSchema: { type: "object", properties: toolName === "COMPOSIO_SEARCH_TOOLS" ? { query: { type: "string" } } : { toolSlug: { type: "string" }, arguments: { type: "object" } } } })); }
function fixture(provider, slug, schema, read, options = {}) {
  const calls = [], tools = options.tools ?? metadataTools(provider);
  const source = createEmailCalendarEventSource({
    maxPagesPerPoll: options.maxPagesPerPoll,
    dispatchRemote: async (method, args) => {
      calls.push({ method, args });
      if (method === "listRoutedMcpTools") return tools;
      assert.equal(method, "executeRoutedMcpTool");
      if (args.toolName === "COMPOSIO_SEARCH_TOOLS") return envelope({ tools: [{ toolSlug: slug, inputSchema: schema }, { toolSlug: `${provider.toUpperCase()}_SEND_EMAIL`, inputSchema: { type: "object" } }] });
      assert.equal(args.toolName, "COMPOSIO_EXECUTE_TOOL"); assert.equal(args.args.toolSlug, slug);
      return envelope(await read(args.args.arguments, args));
    },
  });
  return { source, calls, reads: () => calls.filter(call => call.args?.toolName === "COMPOSIO_EXECUTE_TOOL") };
}
function request(trigger, state, nowMs = NOW, extras = {}) { return { subscriptions: [{ key: "routine:listener0", agentId: "ada", trigger }], accountScope: "owner-a", state, nowMs, ...extras }; }
function mail(id, receivedAtMs, extras = {}) { return { messageId: id, internalDate: String(receivedAtMs), sender: "Boss <boss@example.test>", subject: "Project status", preview: "Brief metadata", labelIds: ["INBOX", "UNREAD"], messageText: "Full body must not enter the wake", ...extras }; }
function meeting(id, startAtMs, extras = {}) { return { id, summary: "Project meeting", start: { dateTime: new Date(startAtMs).toISOString() }, end: { dateTime: new Date(startAtMs + 30 * 60_000).toISOString() }, updated: new Date(NOW - 60_000).toISOString(), status: "confirmed", ...extras }; }

test("new unread mail baselines, matches user filters, and excludes old or undated provider results", async () => {
  let batch = [mail("old", NOW - 3 * 86_400_000)];
  const trigger = { type: "email", provider: "gmail", account: "*", kind: "unread", from: "BOSS@", subject: "STATUS" };
  const f = fixture("gmail", "GMAIL_FETCH_EMAILS", gmailSchema, () => ({ successful: true, data: { messages: batch } }));
  try {
    const baseline = await f.source.poll(request(trigger));
    assert.equal(baseline.statuses[0].state, "baselined"); assert.deepEqual(baseline.events, []);
    batch = [mail("new", NOW + 10_000), mail("unseen-old", NOW - 100_000), mail("undated", NOW, { internalDate: "unknown" }), mail("read", NOW + 10_000, { labelIds: ["INBOX"] }), mail("sent", NOW + 10_000, { labelIds: ["SENT", "UNREAD"] }), mail("other-subject", NOW + 10_000, { subject: "Lunch" })];
    const next = await f.source.poll(request(trigger, baseline.state, NOW + 60_000));
    assert.deepEqual(next.events.map(entry => entry.event.messageId), ["new"]);
    assert.equal(next.events[0].event.from, "Boss <boss@example.test>");
    assert.doesNotMatch(JSON.stringify(next.events), /Full body|messageText|messageTimestamp/);
    assert.doesNotMatch(JSON.stringify(next.state), /boss@example|Project status|Brief metadata|messageText/);
    assert.equal(f.reads()[0].args.args.arguments.include_payload, false);
    assert.equal(f.reads()[0].args.args.arguments.max_results, 25, "stay within the connector metadata read policy even when the schema permits more");
    assert.match(f.reads()[1].args.args.arguments.query, /in:inbox after:\d+ before:\d+ is:unread/);
    const again = await f.source.poll(request(trigger, JSON.parse(JSON.stringify(next.state)), NOW + 120_000));
    assert.deepEqual(again.events, []);
    assert.equal(f.calls.filter(call => call.args?.toolName === "COMPOSIO_SEARCH_TOOLS").length, 1, "reuse the account's discovered schema, not a new discovery per minute");
  } finally { f.source.dispose(); }
});

test("bounded Gmail paging resumes the same window and persists observed IDs without duplicate wakes", async () => {
  let stage = "baseline";
  const f = fixture("gmail", "GMAIL_FETCH_EMAILS", gmailSchema, args => {
    if (stage === "baseline") return { successful: true, data: { messages: [] } };
    if (!args.page_token) return { successful: true, data: { messages: [mail("page-one", NOW + 10_000)], nextPageToken: "page-two" } };
    assert.equal(args.page_token, "page-two");
    return { successful: true, data: { messages: [mail("page-one", NOW + 10_000), mail("page-two", NOW + 20_000)] } };
  }, { maxPagesPerPoll: 1 });
  const trigger = { type: "email", provider: "gmail", account: "*", kind: "new" };
  try {
    const initial = await f.source.poll(request(trigger)); stage = "new";
    const first = await f.source.poll(request(trigger, initial.state, NOW + 60_000));
    assert.equal(first.statuses[0].state, "partial"); assert.deepEqual(first.events.map(entry => entry.event.messageId), ["page-one"]);
    const second = await f.source.poll(request(trigger, first.state, NOW + 120_000));
    assert.equal(second.statuses[0].state, "ready"); assert.deepEqual(second.events.map(entry => entry.event.messageId), ["page-two"]);
    assert.equal(f.reads()[1].args.args.arguments.query, f.reads()[2].args.args.arguments.query, "continuation must retain the original window");
    const third = await f.source.poll(request(trigger, second.state, NOW + 180_000));
    assert.deepEqual(third.events, []);
    assert.ok(first.events[0].event.eventId !== second.events[0].event.eventId);
  } finally { f.source.dispose(); }
});

test("Outlook adapts the discovered inbox schema and never turns a failed semantic result into a baseline", async () => {
  let fail = true;
  const f = fixture("outlook", "OUTLOOK_LIST_MESSAGES", outlookMailSchema, args => {
    assert.equal(args.folder_id, "inbox"); assert.equal(args.top, 25); assert.equal(args.is_read, false);
    assert.deepEqual(args.orderby, ["receivedDateTime desc"]); assert.ok(!args.select.includes("body"));
    return fail ? { successful: false, error: "access denied", data: { value: [] } } : { successful: true, data: { value: [] } };
  });
  const trigger = { type: "email", provider: "outlook", account: "*", kind: "unread" };
  try {
    const denied = await f.source.poll(request(trigger));
    assert.equal(denied.statuses[0].state, "unavailable"); assert.deepEqual(denied.state.bindings, {});
    fail = false;
    const initial = await f.source.poll(request(trigger, denied.state, NOW + 60_000));
    assert.equal(initial.statuses[0].state, "baselined");
  } finally { f.source.dispose(); }
  assert.throws(() => unwrapEmailCalendarToolResult({ result: { case: "error", value: { error: "denied" } } }), /successfully/);
  assert.throws(() => unwrapEmailCalendarToolResult(envelope({ approval_required: true })), /successfully/);
  assert.throws(() => unwrapEmailCalendarToolResult(envelope({ data: { successful: false } })), /successfully/);
});

test("upcoming meetings traverse nested Google pages and fire once inside the requested reminder window including the initial poll", async () => {
  let startAtMs = NOW + 10 * 60_000;
  const f = fixture("googlecalendar", "GOOGLECALENDAR_FIND_EVENT", googleSchema, args => {
    assert.equal(args.calendar_id, "primary"); assert.equal(args.single_events, true);
    assert.equal(args.max_results, 25, "stay within the connector calendar read policy");
    assert.ok(Date.parse(args.timeMax) > Date.parse(args.timeMin));
    if (!args.page_token) return { successful: true, data: { event_data: { event_data: [meeting("far", NOW + 60 * 60_000), meeting("cancelled", NOW + 5 * 60_000, { status: "cancelled" }), meeting("all-day", NOW, { start: { date: "2026-10-06" } }), meeting("different-title", NOW + 5 * 60_000, { summary: "Lunch" })], nextPageToken: "meeting-page" } } };
    assert.equal(args.page_token, "meeting-page", "the continuation token belongs to the nested event_data page");
    return { successful: true, data: { event_data: { event_data: [meeting("meeting", startAtMs)], nextPageToken: null } } };
  }, { tools: metadataTools("google_calendar") });
  const trigger = { type: "calendar", provider: "googlecalendar", account: "*", kind: "upcoming", minutesBefore: 15, title: "PROJECT" };
  try {
    const initial = await f.source.poll(request(trigger));
    assert.deepEqual(initial.events.map(entry => entry.event.eventResourceId), ["meeting"]);
    assert.equal(initial.events[0].event.account, "praxa:google_calendar:account", "catalog display slug differs from the toolkit slug");
    assert.equal(initial.events[0].event.minutesBefore, 15); assert.equal(initial.events[0].event.calendarId, "primary");
    const next = await f.source.poll(request(trigger, initial.state, NOW + 60_000)); assert.deepEqual(next.events, []);
    startAtMs = NOW + 13 * 60_000;
    const rescheduled = await f.source.poll(request(trigger, next.state, NOW + 120_000));
    assert.equal(rescheduled.events.length, 1); assert.notEqual(rescheduled.events[0].event.eventId, initial.events[0].event.eventId);
  } finally { f.source.dispose(); }
});

test("calendar changes compare observed revisions and ignore old events newly entering the query window", async () => {
  let batch = [meeting("known", NOW + 86_400_000)];
  const f = fixture("googlecalendar", "GOOGLECALENDAR_FIND_EVENT", googleSchema, () => ({ successful: true, data: { items: batch } }));
  const trigger = { type: "calendar", provider: "googlecalendar", account: "*", kind: "changed" };
  try {
    const initial = await f.source.poll(request(trigger)); assert.deepEqual(initial.events, []);
    batch = [meeting("known", NOW + 86_400_000, { summary: "Updated title", updated: new Date(NOW + 20_000).toISOString() }), meeting("new", NOW + 2 * 86_400_000, { updated: new Date(NOW + 30_000).toISOString() }), meeting("historical", NOW + 3 * 86_400_000)];
    const next = await f.source.poll(request(trigger, initial.state, NOW + 60_000));
    assert.deepEqual(next.events.map(entry => entry.event.eventResourceId), ["known", "new"]);
    const again = await f.source.poll(request(trigger, next.state, NOW + 120_000)); assert.deepEqual(again.events, []);
  } finally { f.source.dispose(); }
});

test("account and subscription changes establish fresh baselines and precise configured calendar scopes", async () => {
  const f = fixture("outlook", "OUTLOOK_LIST_EVENTS", outlookCalendarSchema, args => {
    assert.equal(args.timezone, "UTC"); assert.equal(args.expand_recurring_events, true);
    return { successful: true, data: { value: [{ id: "outlook-meeting", subject: "Example", start: { dateTime: "2026-10-05T20:10:00.0000000", timeZone: "UTC" }, end: { dateTime: "2026-10-05T20:30:00", timeZone: "UTC" } }] } };
  });
  const trigger = { type: "calendar", provider: "outlook", account: "praxa:outlook:account", kind: "upcoming", calendarId: "primary" };
  try {
    const initial = await f.source.poll(request(trigger)); assert.equal(initial.events.length, 1);
    const otherOwner = parseEmailCalendarEventSnapshot(initial.state, "owner-b"); assert.deepEqual(otherOwner.bindings, {}); assert.notEqual(otherOwner.owner, initial.state.owner);
    const changedScope = await f.source.poll(request({ ...trigger, calendarId: "other-calendar" }, initial.state, NOW + 60_000));
    assert.equal(changedScope.statuses[0].state, "unavailable"); assert.deepEqual(changedScope.events, []);
    assert.equal(f.reads().length, 1, "do not silently read the primary calendar for an unsupported explicit scope");
    const disconnected = await f.source.poll(request({ ...trigger, account: "praxa:outlook:missing" }, initial.state, NOW + 60_000));
    assert.equal(disconnected.statuses[0].state, "unavailable"); assert.deepEqual(disconnected.state.bindings, {});
  } finally { f.source.dispose(); }
});

test("unsupported action schemas and write-only discovery never dispatch a concrete action", async () => {
  const trigger = { type: "email", provider: "gmail", account: "*", kind: "new" };
  const unknownRequired = { ...gmailSchema, required: [...gmailSchema.required, "unrecognized_mandatory_field"] };
  const f = fixture("gmail", "GMAIL_FETCH_EMAILS", unknownRequired, () => { throw new Error("must not execute"); });
  try {
    const result = await f.source.poll(request(trigger)); assert.equal(result.statuses[0].state, "unavailable"); assert.deepEqual(f.reads(), []);
  } finally { f.source.dispose(); }
  const writes = fixture("gmail", "GMAIL_SEND_EMAIL", gmailSchema, () => { throw new Error("must not execute a write"); });
  try {
    const result = await writes.source.poll(request(trigger)); assert.equal(result.statuses[0].state, "unavailable"); assert.deepEqual(writes.reads(), []);
  } finally { writes.source.dispose(); }
});

test("cancellation and disposal fence in-flight read results and reject overlapping polls", async () => {
  let resolveRead, readStarted;
  const started = new Promise(resolve => { readStarted = resolve; });
  const f = fixture("gmail", "GMAIL_FETCH_EMAILS", gmailSchema, async () => { readStarted(); return new Promise(resolve => { resolveRead = resolve; }); });
  const trigger = { type: "email", provider: "gmail", account: "*", kind: "new" }, controller = new AbortController();
  const pending = f.source.poll(request(trigger, undefined, NOW, { signal: controller.signal }));
  await started;
  await assert.rejects(f.source.poll(request(trigger)), /already in progress/);
  controller.abort(new Error("account changed"));
  await assert.rejects(pending, /account changed/);
  resolveRead({ successful: true, data: { messages: [mail("late", NOW + 1)] } });
  f.source.dispose();
  await assert.rejects(f.source.poll(request(trigger)), /closed/);
  let finish;
  const blocked = createEmailCalendarEventSource({ dispatchRemote: () => new Promise(resolve => { finish = resolve; }) });
  const disposing = blocked.poll(request(trigger));
  blocked.dispose(); await assert.rejects(disposing, /closed/); finish([]);
});

function localEvent(id, overrides = {}) {
  return { id, calendarId: "personal", title: "Project appointment", start: new Date(NOW + 10 * 60_000).toISOString(), end: new Date(NOW + 40 * 60_000).toISOString(), allDay: false, location: "", notes: "", url: "", kind: "appointment", timeZone: "UTC", recurrence: "none", repeatUntil: null, alertMinutes: null, availability: "busy", attendees: [], updatedAt: new Date(NOW - 60_000).toISOString(), ...overrides };
}
test("built-in Calendar upcoming triggers expand recurring occurrences, carry guarded context, and deduplicate through edits", async () => {
  let events = [localEvent("weekly", { start: new Date(NOW + 10 * 60_000 - 7 * 86_400_000).toISOString(), end: new Date(NOW + 40 * 60_000 - 7 * 86_400_000).toISOString(), recurrence: "weekly" })];
  const calls = [];
  const source = createEmailCalendarEventSource({ dispatchRemote: async (method, args) => { calls.push({ method, args }); assert.equal(method, "executeCalendar"); return { calendars: [{ id: "personal" }], events }; } });
  const trigger = { type: "calendar", provider: "praxa", account: "*", calendarId: "*", kind: "upcoming", minutesBefore: 15 };
  try {
    const first = await source.poll(request(trigger));
    assert.equal(first.events.length, 1); assert.equal(first.events[0].event.eventResourceId, "weekly");
    assert.equal(first.events[0].event.occurrenceStart, new Date(NOW + 10 * 60_000).toISOString());
    assert.equal(first.events[0].event.eventKind, "appointment");
    assert.equal(calls[0].args.context.agentId, "ada"); assert.equal(calls[0].args.context.accountScope, "owner-a"); assert.equal(calls[0].args.action, "snapshot");
    events = events.map(event => ({ ...event, title: "Updated appointment", updatedAt: new Date(NOW + 1).toISOString() }));
    const next = await source.poll(request(trigger, JSON.parse(JSON.stringify(first.state)), NOW + 60_000));
    assert.deepEqual(next.events, []);
    const rescheduled = localEvent("weekly", { start: new Date(NOW + 12 * 60_000).toISOString(), end: new Date(NOW + 42 * 60_000).toISOString() });
    events = [rescheduled];
    const moved = await source.poll(request(trigger, next.state, NOW + 120_000));
    assert.equal(moved.events.length, 1); assert.notEqual(moved.events[0].event.eventId, first.events[0].event.eventId);
  } finally { source.dispose(); }
});
test("built-in changes baseline, suppress timestamp-only updates, retain state on unavailable reads, and isolate accounts", async () => {
  let events = [localEvent("booking")], unavailable = false;
  const source = createEmailCalendarEventSource({ dispatchRemote: async () => { if (unavailable) throw new Error("App closed"); return { calendars: [{ id: "personal" }], events }; } });
  const trigger = { type: "calendar", provider: "praxa", account: "*", calendarId: "*", kind: "changed" };
  try {
    const first = await source.poll(request(trigger)); assert.equal(first.statuses[0].state, "baselined"); assert.deepEqual(first.events, []);
    events = events.map(event => ({ ...event, updatedAt: new Date(NOW + 1).toISOString() }));
    const same = await source.poll(request(trigger, first.state, NOW + 60_000)); assert.deepEqual(same.events, []);
    unavailable = true;
    const closed = await source.poll(request(trigger, same.state, NOW + 120_000)); assert.equal(closed.statuses[0].state, "unavailable"); assert.deepEqual(closed.state.bindings, same.state.bindings);
    unavailable = false; events = events.map(event => ({ ...event, location: "Room 2" }));
    const changed = await source.poll(request(trigger, closed.state, NOW + 180_000)); assert.equal(changed.events.length, 1); assert.equal(changed.events[0].event.location, "Room 2");
    const replay = await source.poll(request(trigger, changed.state, NOW + 240_000)); assert.deepEqual(replay.events, []);
    const otherAccount = await source.poll(request(trigger, replay.state, NOW + 300_000, { accountScope: "owner-b" })); assert.equal(otherAccount.statuses[0].state, "baselined"); assert.deepEqual(otherAccount.events, []);
  } finally { source.dispose(); }
});

test("built-in change monitoring advances its cursor for own-agent edits but wakes for other agents and user edits", async () => {
  let event = localEvent("booking");
  const source = createEmailCalendarEventSource({ dispatchRemote: async () => ({ calendars: [{ id: "personal" }], events: [event] }) });
  const trigger = { type: "calendar", provider: "praxa", account: "*", calendarId: "*", kind: "changed" };
  try {
    const initial = await source.poll(request(trigger));
    event = { ...event, title: "Agent updated booking", lastModifiedByAgentId: "ada" };
    const own = await source.poll(request(trigger, initial.state, NOW + 60_000)); assert.deepEqual(own.events, []);
    event = { ...event, lastModifiedByAgentId: "other-bot" };
    const actorOnly = await source.poll(request(trigger, own.state, NOW + 120_000)); assert.deepEqual(actorOnly.events, []);
    event = { ...event, location: "New room" };
    const other = await source.poll(request(trigger, actorOnly.state, NOW + 180_000)); assert.equal(other.events.length, 1);
    event = { ...event, title: "User updated booking" }; delete event.lastModifiedByAgentId;
    const user = await source.poll(request(trigger, other.state, NOW + 240_000)); assert.equal(user.events.length, 1);
  } finally { source.dispose(); }
});

test("all-day boundary buffering does not consume an upcoming trigger before its reminder window", async () => {
  const start = Date.parse("2026-10-06T00:00:00Z");
  const event = localEvent("all-day", { start: new Date(start).toISOString(), end: new Date(start + 86_400_000).toISOString(), allDay: true });
  const source = createEmailCalendarEventSource({ dispatchRemote: async () => ({ calendars: [{ id: "personal" }], events: [event] }) });
  const trigger = { type: "calendar", provider: "praxa", account: "*", calendarId: "*", kind: "upcoming", minutesBefore: 15 };
  try {
    const early = await source.poll(request(trigger)); assert.deepEqual(early.events, []);
    const due = await source.poll(request(trigger, early.state, start - 10 * 60_000)); assert.equal(due.events.length, 1);
    const again = await source.poll(request(trigger, due.state, start - 9 * 60_000)); assert.deepEqual(again.events, []);
  } finally { source.dispose(); }
});
