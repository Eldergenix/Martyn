import { createHash, randomUUID } from "node:crypto";
import type { CalendarEvent, CalendarSnapshot } from "../shared/calendar.js";
import { expandEvents } from "../shared/calendar-recurrence.js";
import type { CalendarTrigger, EmailTrigger } from "../shared/automations.js";

type JsonRecord = Record<string, unknown>;
type Trigger = EmailTrigger | CalendarTrigger;
interface RoutedTool { name: string; providerIdentifier: string; toolName: string; inputSchema: JsonRecord }
interface ReadAction { tool: RoutedTool; slug: string; schema: JsonRecord; meta: boolean }
interface SeenItem { fingerprint: string; observedAtMs: number }
interface PageWindow { fromMs: number; toMs: number; pageToken?: string; offset?: number }
interface BindingState {
  initializedAtMs: number;
  watermarkMs: number;
  seen: Record<string, SeenItem>;
  resume?: PageWindow;
}
export interface EmailCalendarEventSnapshot {
  schemaVersion: 1;
  owner: string;
  bindings: Record<string, BindingState>;
}
export interface EmailCalendarSubscription { key: string; agentId: string; trigger: Trigger }
export interface EmailCalendarPollOptions {
  subscriptions: readonly EmailCalendarSubscription[];
  state?: unknown;
  accountScope: string;
  nowMs?: number;
  signal?: AbortSignal;
}
export interface EmailCalendarPollResult {
  state: EmailCalendarEventSnapshot;
  events: Array<{ key: string; agentId: string; event: JsonRecord }>;
  statuses: Array<{ key: string; account?: string; state: "ready" | "baselined" | "partial" | "unavailable"; detail?: string }>;
}
export interface EmailCalendarEventSourceOptions {
  dispatchRemote(method: string, args: unknown): Promise<unknown>;
  now?: () => number;
  maxPagesPerPoll?: number;
}

// The connector backend caps metadata email and calendar reads at 25 even
// when the provider schema permits a larger page. Continue with pagination.
const PAGE_SIZE = 25;
const DAY_MS = 86_400_000;
const SCHEMA_TTL_MS = 15 * 60_000;
const ALLOWED_ACTIONS = {
  "email:gmail": ["GMAIL_FETCH_EMAILS"],
  "email:outlook": ["OUTLOOK_LIST_MESSAGES"],
  "calendar:googlecalendar": ["GOOGLECALENDAR_FIND_EVENT", "GOOGLECALENDAR_EVENTS_LIST"],
  "calendar:outlook": ["OUTLOOK_LIST_EVENTS"],
} as const;
function object(value: unknown): JsonRecord | undefined { return value != null && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : undefined; }
function hash(value: string): string { return createHash("sha256").update(value).digest("hex"); }
function line(value: unknown, maximum = 500): string { return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, maximum) : ""; }
function finite(value: unknown): value is number { return typeof value === "number" && Number.isFinite(value) && value >= 0; }
function timestamp(value: unknown): number | undefined {
  if (typeof value === "number" || typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value)) {
    const raw = Number(value), ms = raw < 100_000_000_000 ? raw * 1000 : raw;
    return finite(ms) ? ms : undefined;
  }
  if (typeof value !== "string" || !/\d{4}-\d{2}-\d{2}T/.test(value)) return undefined;
  const parsed = Date.parse(value);
  return finite(parsed) ? parsed : undefined;
}
function contains(value: string, filter: string | undefined): boolean { return !filter || value.toLowerCase().includes(filter.toLowerCase()); }
function safeUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 2000) return undefined;
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password ? url.toString() : undefined; } catch { return undefined; }
}

/** Snapshot contains identifiers/fingerprints only; provider text is carried in the pending event queue. */
export function parseEmailCalendarEventSnapshot(value: unknown, accountScope: string): EmailCalendarEventSnapshot {
  const owner = hash(accountScope), result: EmailCalendarEventSnapshot = { schemaVersion: 1, owner, bindings: {} };
  const raw = object(value), bindings = object(raw?.bindings);
  if (raw?.schemaVersion !== 1 || raw.owner !== owner || bindings == null) return result;
  for (const [key, candidate] of Object.entries(bindings).slice(0, 512)) {
    const item = object(candidate), seen = object(item?.seen);
    if (!/^[a-f0-9]{64}$/.test(key) || item == null || !finite(item.initializedAtMs) || !finite(item.watermarkMs) || seen == null) continue;
    const clean: BindingState = { initializedAtMs: item.initializedAtMs, watermarkMs: item.watermarkMs, seen: {} };
    for (const [id, rawSeen] of Object.entries(seen).slice(-4000)) {
      const entry = object(rawSeen);
      if (/^[a-f0-9]{64}$/.test(id) && entry != null && typeof entry.fingerprint === "string" && /^[a-f0-9]{64}$/.test(entry.fingerprint) && finite(entry.observedAtMs)) clean.seen[id] = { fingerprint: entry.fingerprint, observedAtMs: entry.observedAtMs };
    }
    const resume = object(item.resume);
    if (resume != null && finite(resume.fromMs) && finite(resume.toMs) && resume.toMs >= resume.fromMs) {
      const pageToken = line(resume.pageToken, 4096), offset = resume.offset;
      if (pageToken || finite(offset) && Number.isInteger(offset) && offset <= 100_000) clean.resume = { fromMs: resume.fromMs, toMs: resume.toMs, ...(pageToken ? { pageToken } : {}), ...(finite(offset) ? { offset } : {}) };
    }
    result.bindings[key] = clean;
  }
  return result;
}

/** Both generated MCP content blocks and ordinary JSON responses must report semantic success. */
export function unwrapEmailCalendarToolResult(value: unknown): JsonRecord {
  let current = value;
  for (let depth = 0; depth < 10; depth++) {
    const raw = object(current);
    if (raw == null || raw.isError === true || raw.successful === false || raw.ok === false || raw.outcomeUnknown === true || raw.approval_required === true || raw.error != null && raw.error !== "") throw new Error("The connected read did not complete successfully.");
    const result = object(raw.result);
    if (result?.case === "error") throw new Error("The connected read did not complete successfully.");
    if (result?.case === "success") { current = result.value; continue; }
    if (Array.isArray(raw.content)) {
      let parsed: unknown;
      for (const entry of raw.content) {
        const block = object(entry), content = object(block?.content);
        const text = block?.type === "text" ? block.text : content?.case === "text" ? object(content.value)?.text : undefined;
        if (typeof text !== "string") continue;
        try { const candidate = JSON.parse(text); if (object(candidate)) parsed = candidate; } catch { /* Connector instructions are separate from the JSON action result. */ }
      }
      if (parsed == null) throw new Error("The connected read returned no JSON result.");
      current = parsed; continue;
    }
    if (object(raw.data)) { current = raw.data; continue; }
    if (result && result.case == null) { current = result; continue; }
    return raw;
  }
  throw new Error("The connected read returned an invalid result envelope.");
}

function toolsFrom(value: unknown): RoutedTool[] {
  if (!Array.isArray(value)) throw new Error("Connected-app tool discovery is unavailable.");
  return value.flatMap((entry) => {
    const raw = object(entry), schema = object(raw?.inputSchema);
    return typeof raw?.name === "string" && typeof raw.providerIdentifier === "string" && typeof raw.toolName === "string" && schema != null
      ? [{ name: raw.name, providerIdentifier: raw.providerIdentifier, toolName: raw.toolName, inputSchema: schema }] : [];
  });
}
function properties(schema: JsonRecord): JsonRecord { return object(schema.properties) ?? {}; }
function set(args: JsonRecord, props: JsonRecord, names: readonly string[], value: unknown): string | undefined {
  const name = names.find((name) => Object.hasOwn(props, name));
  if (name != null) args[name] = value;
  return name;
}
function pageLimit(props: JsonRecord, name: string): number {
  const property = object(props[name]), maximum = property?.maximum, minimum = property?.minimum;
  const limit = typeof maximum === "number" ? Math.min(PAGE_SIZE, maximum) : PAGE_SIZE;
  if (!Number.isInteger(limit) || limit < 1 || typeof minimum === "number" && minimum > limit) throw new Error("The connected read schema cannot accept a bounded page.");
  return limit;
}
function buildReadArguments(action: ReadAction, trigger: Trigger, window: PageWindow): { args: JsonRecord; limit: number; pageTokenField?: string; offsetField?: string } {
  const props = properties(action.schema), args: JsonRecord = {};
  set(args, props, ["user_id"], "me");
  const limitName = ["max_results", "maxResults", "top", "$top"].find((name) => Object.hasOwn(props, name));
  if (!limitName) throw new Error("The connected read schema has no bounded page size.");
  const limit = pageLimit(props, limitName); args[limitName] = limit;
  const pageTokenField = ["page_token", "pageToken"].find((name) => Object.hasOwn(props, name));
  const offsetField = ["skip", "$skip"].find((name) => Object.hasOwn(props, name));
  if (window.pageToken != null) { if (!pageTokenField) throw new Error("The connected read cannot resume this page."); args[pageTokenField] = window.pageToken; }
  if (window.offset != null && offsetField) args[offsetField] = window.offset;
  if (trigger.type === "email" && trigger.provider === "gmail") {
    if (!set(args, props, ["query"], `in:inbox after:${Math.floor(window.fromMs / 1000)} before:${Math.ceil(window.toMs / 1000)}${trigger.kind === "unread" ? " is:unread" : ""}`)) throw new Error("Gmail polling requires the discovered query field.");
    set(args, props, ["label_ids"], ["INBOX"]);
    set(args, props, ["include_payload"], false); set(args, props, ["verbose"], false); set(args, props, ["ids_only"], false); set(args, props, ["include_spam_trash"], false);
  } else if (trigger.type === "email") {
    if (!set(args, props, ["folder", "folder_id"], "inbox")) throw new Error("Outlook polling requires an explicit inbox field.");
    set(args, props, ["received_date_time_ge", "received_date_time_gt"], new Date(window.fromMs).toISOString());
    set(args, props, ["received_date_time_lt", "received_date_time_le"], new Date(window.toMs).toISOString());
    if (trigger.kind === "unread") set(args, props, ["is_read"], false);
    set(args, props, ["orderby"], ["receivedDateTime desc"]);
    set(args, props, ["select"], ["id", "conversationId", "from", "sender", "subject", "bodyPreview", "receivedDateTime", "isRead"]);
  } else if (trigger.provider === "googlecalendar") {
    const calendarId = trigger.calendarId ?? "primary";
    if (!set(args, props, ["calendar_id", "calendarId"], calendarId)) throw new Error("Calendar polling requires an explicit calendar field.");
    if (!set(args, props, ["timeMin", "time_min"], new Date(window.fromMs).toISOString()) || !set(args, props, ["timeMax", "time_max"], new Date(window.toMs).toISOString())) throw new Error("Calendar polling requires discovered time range fields.");
    set(args, props, ["single_events", "singleEvents"], true);
    set(args, props, ["show_deleted", "showDeleted"], trigger.kind === "changed");
    if (trigger.kind === "upcoming") set(args, props, ["order_by", "orderBy"], "startTime");
  } else {
    const calendarId = trigger.calendarId ?? "primary";
    if (!set(args, props, ["calendar_id", "calendarId"], calendarId) && calendarId !== "primary") throw new Error("This Outlook read supports only the primary calendar.");
    // Filter on the API's original timestamps; timezone UTC makes returned offsetless Graph timestamps unambiguous.
    if (!set(args, props, ["filter"], `start/dateTime ge '${new Date(window.fromMs).toISOString()}' and start/dateTime le '${new Date(window.toMs).toISOString()}'`)) throw new Error("Outlook calendar polling requires a discovered time filter.");
    set(args, props, ["timezone"], "UTC"); set(args, props, ["expand_recurring_events"], true);
    set(args, props, ["orderby"], ["start/dateTime"]);
    set(args, props, ["select"], ["id", "subject", "start", "end", "lastModifiedDateTime", "createdDateTime", "isCancelled", "location", "webLink"]);
  }
  for (const required of Array.isArray(action.schema.required) ? action.schema.required : []) {
    if (typeof required !== "string" || !Object.hasOwn(args, required)) throw new Error("The connected read requires unsupported arguments.");
  }
  return { args, limit, ...(pageTokenField ? { pageTokenField } : {}), ...(offsetField ? { offsetField } : {}) };
}

function emailItem(raw: JsonRecord, provider: string): JsonRecord | undefined {
  const id = line(raw.messageId ?? raw.id, 500), receivedAtMs = timestamp(raw.messageTimestamp ?? raw.internalDate ?? raw.receivedDateTime);
  if (!id || receivedAtMs == null) return undefined;
  const labels = Array.isArray(raw.labelIds) ? raw.labelIds : [];
  if (labels.some((label) => ["SENT", "DRAFT", "SPAM", "TRASH"].includes(String(label)))) return undefined;
  const from = provider === "gmail" ? line(raw.sender ?? raw.from) : line(object(object(raw.from ?? raw.sender)?.emailAddress)?.address);
  const preview = line(typeof raw.preview === "string" ? raw.preview : object(raw.preview)?.body ?? raw.snippet ?? raw.bodyPreview, 1000);
  const isUnread = provider === "gmail" ? labels.includes("UNREAD") : raw.isRead === false;
  return { id, receivedAtMs, from, subject: line(raw.subject), ...(preview ? { preview } : {}), isUnread };
}
function calendarTime(raw: unknown, provider: string): number | undefined {
  const value = object(raw), dateTime = value?.dateTime;
  if (typeof dateTime !== "string") return undefined; // All-day events do not have a precise reminder time.
  if (provider === "outlook" && !/[zZ]$|[+-]\d{2}:\d{2}$/.test(dateTime)) {
    if (value?.timeZone !== "UTC" && value?.timeZone !== "Etc/UTC") return undefined;
    return timestamp(`${dateTime}Z`);
  }
  if (!/[zZ]$|[+-]\d{2}:\d{2}$/.test(dateTime)) return undefined;
  return timestamp(dateTime);
}
function calendarItem(raw: JsonRecord, provider: string): JsonRecord | undefined {
  const id = line(raw.id ?? raw.event_id, 500);
  if (!id) return undefined;
  const startAtMs = calendarTime(raw.start, provider), endAtMs = calendarTime(raw.end, provider);
  const updatedAtMs = timestamp(raw.updated ?? raw.lastModifiedDateTime), createdAtMs = timestamp(raw.created ?? raw.createdDateTime);
  const status = raw.isCancelled === true || raw.status === "cancelled" || raw.status === "canceled" ? "cancelled" : line(raw.status ?? "confirmed", 50);
  const location = line(typeof raw.location === "string" ? raw.location : object(raw.location)?.displayName), url = safeUrl(raw.htmlLink ?? raw.webLink);
  return { id, title: line(raw.summary ?? raw.subject), status, ...(startAtMs == null ? {} : { startAtMs }), ...(endAtMs == null ? {} : { endAtMs }), ...(updatedAtMs == null ? {} : { updatedAtMs }), ...(createdAtMs == null ? {} : { createdAtMs }), ...(location ? { location } : {}), ...(url ? { url } : {}) };
}
function pageItems(data: JsonRecord, trigger: Trigger): unknown[] {
  const list = trigger.type === "email" ? data.messages ?? data.value : data.items ?? data.events ?? data.value;
  if (!Array.isArray(list) || list.length > 1000) throw new Error("The connected read did not return a bounded event list.");
  return list;
}
function pageData(data: JsonRecord, trigger: Trigger): JsonRecord {
  // FIND_EVENT puts the list and continuation token in a second event_data
  // object. Keep that page together so a successful empty first page cannot
  // hide later events, and still reject an unsuccessful nested result.
  if (trigger.type === "calendar" && trigger.provider === "googlecalendar" && object(data.event_data)) {
    const page = unwrapEmailCalendarToolResult(data.event_data);
    return { ...page, items: page.event_data };
  }
  return data;
}
function remember(state: BindingState, id: string, fingerprint: string, nowMs: number): void { state.seen[id] = { fingerprint, observedAtMs: nowMs }; }
function trimSeen(state: BindingState, nowMs: number): void {
  state.seen = Object.fromEntries(Object.entries(state.seen).filter(([, entry]) => entry.observedAtMs >= nowMs - 45 * DAY_MS).sort((a, b) => b[1].observedAtMs - a[1].observedAtMs).slice(0, 4000));
}
async function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal == null) return promise;
  signal.throwIfAborted();
  let abort: (() => void) | undefined;
  try { return await Promise.race([promise, new Promise<never>((_resolve, reject) => { abort = () => reject(signal.reason ?? new Error("Event polling was cancelled.")); signal.addEventListener("abort", abort, { once: true }); })]); }
  finally { if (abort != null) signal.removeEventListener("abort", abort); }
}

/** Read-only source; the coordinator owns cadence, account lifecycle, and atomic state plus pending-wake persistence. */
export function createEmailCalendarEventSource(options: EmailCalendarEventSourceOptions) {
  const actions = new Map<string, { action: ReadAction; fetchedAtMs: number }>();
  const lifetime = new AbortController();
  let currentOwner = "", currentAccountScope = "", closed = false, polling = false;
  async function execute(tool: RoutedTool, args: JsonRecord, agentId: string, signal?: AbortSignal): Promise<JsonRecord> {
    signal?.throwIfAborted();
    return unwrapEmailCalendarToolResult(await abortable(options.dispatchRemote("executeRoutedMcpTool", {
      providerIdentifier: tool.providerIdentifier, name: tool.name, toolName: tool.toolName, args, toolCallId: `local-events:${randomUUID()}`, agentId, accountScope: currentAccountScope,
    }), signal));
  }
  async function readAction(tools: readonly RoutedTool[], account: string, trigger: Trigger, agentId: string, owner: string, nowMs: number, signal?: AbortSignal): Promise<ReadAction> {
    const allowed = ALLOWED_ACTIONS[`${trigger.type}:${trigger.provider}` as keyof typeof ALLOWED_ACTIONS];
    if (allowed == null) throw new Error("Unsupported email or calendar provider.");
    const accountTools = tools.filter((tool) => tool.providerIdentifier === account);
    const direct = accountTools.find((tool) => (allowed as readonly string[]).includes(tool.toolName));
    if (direct) return { tool: direct, slug: direct.toolName, schema: direct.inputSchema, meta: false };
    const search = accountTools.find((tool) => tool.toolName === "COMPOSIO_SEARCH_TOOLS"), exec = accountTools.find((tool) => tool.toolName === "COMPOSIO_EXECUTE_TOOL");
    if (!search || !exec || !Object.hasOwn(properties(search.inputSchema), "query")) throw new Error("The connected account has no supported read tools.");
    const cacheKey = hash(`${owner}\0${account}\0${trigger.type}`), cached = actions.get(cacheKey);
    if (cached && cached.fetchedAtMs <= nowMs && nowMs - cached.fetchedAtMs < SCHEMA_TTL_MS && cached.action.tool.name === exec.name) return { ...cached.action, tool: exec };
    const query = trigger.type === "email" ? trigger.provider === "gmail" ? "fetch emails" : "list messages" : trigger.provider === "googlecalendar" ? "find event" : "list events";
    const data = await execute(search, { query }, agentId, signal);
    const definitions = Array.isArray(data.tools) ? data.tools.map(object).filter((value): value is JsonRecord => value != null) : [];
    const found = allowed.map((slug) => definitions.find((item) => item.toolSlug === slug && object(item.inputSchema))).find(Boolean);
    if (!found) throw new Error("Discovery returned no supported read action for this trigger.");
    const action: ReadAction = { tool: exec, slug: found.toolSlug as string, schema: object(found.inputSchema)!, meta: true };
    actions.set(cacheKey, { action, fetchedAtMs: nowMs }); return action;
  }
  return {
    async poll(request: EmailCalendarPollOptions): Promise<EmailCalendarPollResult> {
      if (closed || polling) throw new Error(closed ? "Event polling is closed." : "Event polling is already in progress.");
      if (!request.accountScope || request.accountScope.length > 500 || request.subscriptions.length > 128) throw new Error("Invalid account or event subscriptions.");
      polling = true; currentAccountScope = request.accountScope;
      try {
        request = { ...request, signal: request.signal == null ? lifetime.signal : AbortSignal.any([request.signal, lifetime.signal]) };
        request.signal?.throwIfAborted();
        const nowMs = request.nowMs ?? options.now?.() ?? Date.now();
        if (!finite(nowMs)) throw new Error("Invalid event polling time.");
        const state = parseEmailCalendarEventSnapshot(request.state, request.accountScope);
        if (currentOwner !== state.owner) { actions.clear(); currentOwner = state.owner; }
        const result: EmailCalendarPollResult = { state, events: [], statuses: [] }, liveBindings = new Set<string>();
        if (!request.subscriptions.length) { state.bindings = {}; return result; }
        const inventories = new Map<string, RoutedTool[] | null>();
        for (const subscription of request.subscriptions) {
          request.signal?.throwIfAborted();
          const { trigger, key, agentId } = subscription;
          if (trigger.type === "calendar" && trigger.provider === "praxa") {
            const account = "*", bindingKey = hash(`${state.owner}\0${key}\0${agentId}\0praxa\0${JSON.stringify(trigger)}`);
            liveBindings.add(bindingKey);
            const previous = state.bindings[bindingKey], baseline = previous == null;
            // Work on a copy: failed/aborted reads cannot advance the persisted observation cursor.
            const binding: BindingState = previous ? { ...previous, seen: { ...previous.seen } } : { initializedAtMs: nowMs, watermarkMs: nowMs, seen: {} };
            try {
              if (trigger.account !== "*" || !Number.isInteger(trigger.minutesBefore ?? 15) || (trigger.minutesBefore ?? 15) < 1 || (trigger.minutesBefore ?? 15) > 10080) throw new Error("Invalid built-in Calendar trigger.");
              const snapshot = await abortable(options.dispatchRemote("executeCalendar", {
                action: "snapshot", args: {}, context: { agentId, accountScope: request.accountScope, toolCallId: `calendar-poll:${bindingKey}:${nowMs}`, turnId: `calendar-poll:${bindingKey}` },
              }), request.signal) as CalendarSnapshot;
              if (!Array.isArray(snapshot?.events) || !Array.isArray(snapshot?.calendars) || snapshot.events.length > 4000) throw new Error("Calendar snapshot exceeds the bounded monitor capacity.");
              const calendarId = trigger.calendarId ?? "*";
              const events = snapshot.events.filter(event => calendarId === "*" || event.calendarId === calendarId);
              if (calendarId !== "*" && !snapshot.calendars.some(calendar => calendar.id === calendarId)) throw new Error("The selected Calendar no longer exists.");
              const selected: Array<CalendarEvent & { occurrenceStart?: string; occurrenceEnd?: string }> = trigger.kind === "upcoming"
                ? expandEvents(events, new Date(nowMs), new Date(nowMs + (trigger.minutesBefore ?? 15) * 60_000 + 1)) : events;
              if (selected.length > 4000) throw new Error("Calendar occurrences exceed the bounded monitor capacity.");
              const pending: EmailCalendarPollResult["events"] = [];
              const currentIds = new Set<string>();
              for (const event of selected) {
                const start = event.occurrenceStart ?? event.start, end = event.occurrenceEnd ?? event.end;
                const startAtMs = Date.parse(start), endAtMs = Date.parse(end);
                // Recurrence expansion includes all-day boundary buffers; never mark a future reminder seen early.
                if (trigger.kind === "upcoming" && (startAtMs < nowMs || startAtMs - nowMs > (trigger.minutesBefore ?? 15) * 60_000 || !contains(event.title, trigger.title))) continue;
                const id = hash(trigger.kind === "upcoming" ? `${event.id}\0${start}\0${trigger.minutesBefore ?? 15}` : event.id);
                currentIds.add(id);
                // Versions are optimistic concurrency tokens, not meaningful event changes.
                const { updatedAt: _updatedAt, lastModifiedByAgentId: _lastModifiedByAgentId, ...content } = event;
                const fingerprint = hash(JSON.stringify(content)), prior = binding.seen[id];
                const due = trigger.kind === "upcoming"
                  ? !prior && startAtMs >= nowMs && startAtMs - nowMs <= (trigger.minutesBefore ?? 15) * 60_000
                  : !baseline && event.lastModifiedByAgentId !== agentId && (!prior || prior.fingerprint !== fingerprint);
                if (due && contains(event.title, trigger.title)) pending.push({ key, agentId, event: {
                  source: "calendar", provider: "praxa", account, kind: trigger.kind, eventId: hash(`${bindingKey}\0${id}\0${trigger.kind === "upcoming" ? "due" : `${fingerprint}\0${event.updatedAt}`}`),
                  calendarId: event.calendarId, eventResourceId: event.id, title: line(event.title), eventKind: event.kind,
                  startAtMs, endAtMs, updatedAtMs: Date.parse(event.updatedAt), timestampMs: nowMs, allDay: event.allDay, timeZone: event.timeZone,
                  ...(trigger.kind === "upcoming" ? { occurrenceStart: start, minutesBefore: trigger.minutesBefore ?? 15 } : {}),
                  ...(event.source ? { calendarSource: event.source } : {}),
                  ...(event.location ? { location: line(event.location) } : {}), ...(safeUrl(event.url) ? { url: safeUrl(event.url) } : {}),
                } });
                remember(binding, id, fingerprint, nowMs);
              }
              // Changed snapshots are complete; keep only live IDs. Upcoming reminders retain stable IDs through edits/restarts.
              if (trigger.kind === "changed") binding.seen = Object.fromEntries(Object.entries(binding.seen).filter(([id]) => currentIds.has(id)));
              else trimSeen(binding, nowMs);
              binding.watermarkMs = nowMs; state.bindings[bindingKey] = binding; result.events.push(...pending);
              result.statuses.push({ key, account, state: baseline && trigger.kind === "changed" ? "baselined" : "ready" });
            } catch {
              request.signal?.throwIfAborted();
              result.statuses.push({ key, account, state: "unavailable", detail: "Built-in Calendar monitoring requires Praxa to remain open, the bot's signed-in account, enabled local tools, and an existing calendar within the monitor's 4,000-event limit." });
            }
            continue;
          }
          if (!inventories.has(agentId)) {
            try { inventories.set(agentId, toolsFrom(await abortable(options.dispatchRemote("listRoutedMcpTools", { agentId, accountScope: request.accountScope }), request.signal))); }
            catch { request.signal?.throwIfAborted(); inventories.set(agentId, null); }
          }
          const tools = inventories.get(agentId);
          if (!tools) { result.statuses.push({ key, state: "unavailable", detail: "Connected apps are unavailable for this agent; review its account setup." }); continue; }
          const slugs = trigger.provider === "googlecalendar" ? ["googlecalendar", "google_calendar"] : [trigger.provider];
          const accounts = [...new Set(tools.filter((tool) => slugs.some((slug) => tool.providerIdentifier.toLowerCase().startsWith(`praxa:${slug}:`)) && (trigger.account === "*" || tool.providerIdentifier.toLowerCase() === trigger.account.toLowerCase())).map((tool) => tool.providerIdentifier))];
          if (!accounts.length) { result.statuses.push({ key, state: "unavailable", detail: "Connect the selected email or calendar account in Settings." }); continue; }
          for (const account of accounts) {
            const bindingKey = hash(`${state.owner}\0${key}\0${agentId}\0${account}\0${JSON.stringify(trigger)}`);
            liveBindings.add(bindingKey);
            const previous = state.bindings[bindingKey], baseline = previous == null;
            const binding: BindingState = previous ?? { initializedAtMs: nowMs, watermarkMs: nowMs, seen: {} };
            let complete = false, observedPage = false, partialDetail: string | undefined;
            try {
              const action = await readAction(tools, account, trigger, agentId, state.owner, nowMs, request.signal);
              const window: PageWindow = binding.resume ? { ...binding.resume } : trigger.type === "email"
                ? { fromMs: Math.max(binding.initializedAtMs, binding.watermarkMs - 120_000), toMs: nowMs + 1000 }
                : { fromMs: trigger.kind === "upcoming" ? nowMs : nowMs - DAY_MS, toMs: nowMs + (trigger.kind === "upcoming" ? (trigger.minutesBefore ?? 15) * 60_000 + 60_000 : 30 * DAY_MS) };
              const maximumPages = Math.max(1, Math.min(4, options.maxPagesPerPoll ?? 3));
              for (let page = 0; page < maximumPages; page++) {
                const read = buildReadArguments(action, trigger, window);
                const data = pageData(await execute(action.tool, action.meta ? { toolSlug: action.slug, arguments: read.args } : read.args, agentId, request.signal), trigger);
                const items = pageItems(data, trigger);
                observedPage = true;
                for (const value of items) {
                  const raw = object(value), item = raw == null ? undefined : trigger.type === "email" ? emailItem(raw, trigger.provider) : calendarItem(raw, trigger.provider);
                  if (!item) continue;
                  const id = hash(String(item.id)), fingerprint = hash(JSON.stringify(item)), prior = binding.seen[id];
                  if (trigger.type === "email") {
                    if (!baseline && !prior && Number(item.receivedAtMs) >= binding.initializedAtMs && Number(item.receivedAtMs) <= nowMs + 60_000 && (trigger.kind !== "unread" || item.isUnread === true) && contains(String(item.from), trigger.from) && contains(String(item.subject), trigger.subject)) {
                      result.events.push({ key, agentId, event: { source: "email", provider: trigger.provider, account, kind: trigger.kind, eventId: hash(`${bindingKey}\0${id}`), messageId: item.id, from: item.from, subject: item.subject, ...(item.preview ? { preview: item.preview } : {}), receivedAtMs: item.receivedAtMs, timestampMs: nowMs } });
                    }
                  } else if (trigger.kind === "upcoming") {
                    const reminderId = hash(`${id}\0${item.startAtMs}\0${trigger.minutesBefore ?? 15}`);
                    if (item.status !== "cancelled" && finite(item.startAtMs) && item.startAtMs >= nowMs && item.startAtMs - nowMs <= (trigger.minutesBefore ?? 15) * 60_000 && !binding.seen[reminderId] && contains(String(item.title), trigger.title)) {
                      const { id: resourceId, ...metadata } = item;
                      result.events.push({ key, agentId, event: { source: "calendar", provider: trigger.provider, account, kind: trigger.kind, eventId: hash(`${bindingKey}\0${reminderId}`), calendarId: trigger.calendarId ?? "primary", minutesBefore: trigger.minutesBefore ?? 15, eventResourceId: resourceId, ...metadata, timestampMs: nowMs } });
                      remember(binding, reminderId, fingerprint, nowMs);
                    }
                  } else if (!baseline && (prior && prior.fingerprint !== fingerprint || !prior && Number(item.updatedAtMs ?? item.createdAtMs) >= binding.initializedAtMs) && contains(String(item.title), trigger.title)) {
                    const { id: resourceId, ...metadata } = item;
                    result.events.push({ key, agentId, event: { source: "calendar", provider: trigger.provider, account, kind: trigger.kind, eventId: hash(`${bindingKey}\0${id}\0${fingerprint}`), calendarId: trigger.calendarId ?? "primary", eventResourceId: resourceId, ...metadata, timestampMs: nowMs } });
                  }
                  remember(binding, id, fingerprint, nowMs);
                }
                const token = line(data.nextPageToken ?? data.next_page_token, 4096);
                const nextLink = typeof data["@odata.nextLink"] === "string";
                if (token && read.pageTokenField) { window.pageToken = token; }
                else if ((nextLink || items.length >= read.limit) && read.offsetField) { window.offset = (window.offset ?? 0) + read.limit; }
                else if (token || nextLink || trigger.provider === "outlook" && items.length >= read.limit) { partialDetail = "The provider returned a partial page without supported pagination; the polling window is retained."; break; }
                else { complete = true; break; }
              }
              if (!complete && !partialDetail) binding.resume = window;
              else if (complete) { delete binding.resume; binding.watermarkMs = nowMs; }
              trimSeen(binding, nowMs); state.bindings[bindingKey] = binding;
              result.statuses.push({ key, account, state: !complete ? "partial" : baseline && !(trigger.type === "calendar" && trigger.kind === "upcoming") ? "baselined" : "ready", ...(partialDetail ? { detail: partialDetail } : {}) });
            } catch {
              request.signal?.throwIfAborted();
              // Successful pages already produced pending events. Keep their observed IDs while preserving the watermark.
              if (observedPage || previous) state.bindings[bindingKey] = binding;
              actions.delete(hash(`${state.owner}\0${account}\0${trigger.type}`));
              result.statuses.push({ key, account, state: "unavailable", detail: "The connected read is unavailable or its schema changed. No write action was attempted." });
            }
          }
        }
        // Removed/edited subscriptions lose their baseline; enabling them again starts a fresh observation window.
        state.bindings = Object.fromEntries(Object.entries(state.bindings).filter(([key]) => liveBindings.has(key)));
        request.signal?.throwIfAborted();
        return result;
      } finally { polling = false; }
    },
    dispose(): void { closed = true; lifetime.abort(new Error("Event polling is closed.")); actions.clear(); },
  };
}
