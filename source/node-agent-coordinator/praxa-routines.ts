import { createHash, randomUUID } from "node:crypto";
import type { Grant, Page, PraxaClient, RequestOptions, ResourceQuery, Routine, RoutineOccurrence } from "@praxa/agent-sdk";
import { RoutineCreateSchema, RoutineTriggerSchema } from "@praxa/agent-sdk/contracts";
import type { PraxaCatalogAddress } from "./praxa-catalog.js";
import { projectPraxaRoutine } from "./praxa-routine-projection.js";

type RecordValue = Record<string, unknown>;
const METHODS = new Set(["getAgentAutomations", "listAllAutomations", "listAllAutomationDefinitions",
  "createAgentAutomation", "updateAgentAutomation", "setAgentAutomationEnabled", "deleteAgentAutomation",
  "runAgentAutomationNow", "getPraxaRoutineConfiguration", "getBackgroundAutomationStatus", "setBackgroundAutomationEnabled"]);
const object = (value: unknown): RecordValue => value != null && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : {};
const text = (value: unknown, label: string) => {
  if (typeof value !== "string" || !value.trim() || value.length > 256) throw new Error(`${label} is required.`);
  return value;
};
const operationKey = (kind: string, value: unknown) => `desktop:routine:${kind}:${createHash("sha256").update(JSON.stringify(value)).digest("hex")}`;
const currentGrant = (grant: Grant, conversationId: string) => !grant.revokedAt && !grant.taskId && !grant.participantId
  && Date.parse(grant.expiresAt) > Date.now() && (!grant.conversationId || grant.conversationId === conversationId)
  && grant.capabilities.includes("routines") && grant.actions.some(action => ["routines.read", "routines.monitor"].includes(action));

/** Praxa owns admission and scheduling. No routine executes in this desktop process. */
export function createPraxaRoutines(options: {
  client: PraxaClient;
  resolveConversation: (id: string, signal?: AbortSignal) => Promise<PraxaCatalogAddress>;
  getRoster: () => readonly unknown[];
  assertCurrent: () => void;
  postEvent: (family: string, payload: unknown) => void;
}) {
  const client = options.client;
  let closed = false;
  const running = new Set<string>();
  const runAttempts = new Map<string, { key: string; revision: number; occurrenceId?: string }>();
  const watched = new Map<string, string>();
  const guard = (signal: AbortSignal) => { signal.throwIfAborted(); options.assertCurrent(); if (closed) throw new Error("The Praxa routines workspace was closed."); };
  const request = (signal: AbortSignal): RequestOptions => ({ signal });
  async function all<T>(fetchPage: (query: ResourceQuery, options: RequestOptions) => Promise<Page<T>>, signal: AbortSignal) {
    const rows: T[] = []; let cursor: string | undefined; const seen = new Set<string>();
    for (let index = 0; index < 100; index++) {
      guard(signal); const page = await fetchPage({ limit: 100, ...(cursor ? { cursor } : {}) }, request(signal)); guard(signal);
      rows.push(...page.items);
      if (!page.nextCursor) return rows;
      if (seen.has(page.nextCursor)) throw new Error("The cloud routine catalog returned a repeated cursor.");
      seen.add(page.nextCursor); cursor = page.nextCursor;
    }
    throw new Error("This account has more cloud records than this view can load. No partial list was applied.");
  }
  const routines = (signal: AbortSignal) => all(client.routines.list, signal);
  async function occurrenceHistory(routineId: string, signal: AbortSignal) {
    const items: RoutineOccurrence[] = [], ids = new Set<string>(), cursors = new Set<string>();
    let cursor: string | undefined;
    for (let index = 0; index < 100; index++) {
      guard(signal);
      const page = await client.routines.occurrences(routineId, { limit: 100, ...(cursor ? { cursor } : {}) }, request(signal)); guard(signal);
      for (const occurrence of page.items) {
        if (occurrence.routineId !== routineId || ids.has(occurrence.id)) throw new Error("Cloud run-history ownership or page ordering changed. No new run was admitted.");
        ids.add(occurrence.id); items.push(occurrence);
      }
      if (!page.nextCursor) return { items, complete: page.complete === true || page.complete === undefined && page.items.length < 100 };
      if (page.complete === true || cursors.has(page.nextCursor)) throw new Error("The cloud run-history continuation is invalid. No new run was admitted.");
      cursors.add(page.nextCursor); cursor = page.nextCursor;
    }
    throw new Error("This cloud history exceeds the supported reconciliation window. No new run was admitted.");
  }
  function desktopId(conversationId: string) {
    const rows = options.getRoster().map(object);
    return String(rows.find(row => row.conversationId === conversationId && row.entityKind === "agent")?.id
      ?? rows.find(row => row.conversationId === conversationId)?.id ?? conversationId);
  }
  async function owned(args: RecordValue, signal: AbortSignal) {
    const address = await options.resolveConversation(text(args.id, "A saved chat"), signal);
    const routine = await client.routines.get(text(args.automationId, "A saved routine"), request(signal)); guard(signal);
    if (routine.conversationId !== address.conversationId) throw new Error("This routine belongs to a different chat.");
    return { address, routine };
  }
  async function detail(routine: Routine, signal: AbortSignal) {
    const history = await client.routines.occurrences(routine.id, { limit: 100 }, request(signal)); guard(signal);
    const attempt = runAttempts.get(routine.id);
    if (attempt?.occurrenceId && history.items.some(row => row.id === attempt.occurrenceId && !["pending", "admitted", "outcome_unknown"].includes(row.state))) runAttempts.delete(routine.id);
    return projectPraxaRoutine(routine, history.items);
  }
  async function readChat(id: string, signal: AbortSignal) {
    const address = await options.resolveConversation(id, signal);
    watched.set(id, address.conversationId);
    const saved = (await routines(signal)).filter(routine => routine.conversationId === address.conversationId);
    return Promise.all(saved.map(routine => detail(routine, signal)));
  }
  async function publish(id: string, signal: AbortSignal) {
    const saved = await readChat(id, signal); guard(signal);
    options.postEvent("automations", { agentId: id, automations: saved }); return saved;
  }
  async function configuration(id: string, signal: AbortSignal) {
    const address = await options.resolveConversation(id, signal);
    const [grants, subscriptions, accounts] = await Promise.all([
      all(client.grants.list, signal), client.connectors.subscriptions.list({ limit: 100 }, request(signal)), all(client.accounts.list, signal),
    ]); guard(signal);
    const permitted = grants.filter(grant => currentGrant(grant, address.conversationId));
    const events = [];
    for (const subscription of subscriptions.items) {
      if (subscription.status !== "active" || subscription.conversationId !== address.conversationId || !permitted.some(grant => grant.id === subscription.grantId)) continue;
      const account = accounts.find(row => row.id === subscription.accountId && row.revision === subscription.accountRevision && row.status === "connected");
      if (!account) continue;
      let cursor: string | undefined;
      for (let pageIndex = 0; pageIndex < 20; pageIndex++) {
        const page = await client.connectors.triggerTypes({ accountId: account.id, accountRevision: account.revision, ...(cursor ? { cursor } : {}) }, request(signal)); guard(signal);
        const type = page.items.find(type => type.slug === subscription.triggerSlug && type.version === subscription.triggerVersion);
        if (type) {
          events.push({ id: subscription.id, grantId: subscription.grantId, accountId: account.id,
            label: `${type.name} · ${account.label ?? account.toolkit}`, source: type.eventSource, eventType: type.slug }); break;
        }
        if (!page.nextCursor || page.nextCursor === cursor) break; cursor = page.nextCursor;
      }
    }
    return { managedBy: "praxa-cloud", conversationId: address.conversationId,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, grants: permitted, subscriptions: events };
  }
  async function input(args: RecordValue, address: PraxaCatalogAddress, signal: AbortSignal, previous?: Routine) {
    const spec = object(args.spec), cloud = object(spec.cloud);
    if (cloud.conversationId !== address.conversationId) throw new Error("Review cloud routine permission for this exact chat before saving.");
    const trigger = RoutineTriggerSchema.parse(spec.trigger);
    let grantId = typeof cloud.grantId === "string" ? cloud.grantId : undefined;
    const intentId = text(cloud.intentId, "A stable routine save identity");
    const consent = object(cloud.consent);
    if (!grantId && consent.readContext === true) {
      if (trigger.kind !== "schedule" || trigger.monitor) throw new Error("New desktop consent permits a scheduled routine context read. Event subscriptions and public-page monitors need their exact existing grant.");
      const expiry = Date.parse(String(cloud.expiresAt));
      const operations = consent.maxOperations;
      if (!Number.isFinite(expiry) || expiry <= Date.now() || expiry > Date.now() + 365 * 86_400_000
        || !Number.isSafeInteger(operations) || Number(operations) < 1 || Number(operations) > 10_000) throw new Error("Review a future permission expiry and bounded operation limit.");
      const grant = await client.grants.create({ conversationId: address.conversationId, capabilities: ["routines"],
        actions: ["routines.read"], selectedAccountIds: [], dataScope: { dataScope: ["routine.context"] },
        expiresAt: new Date(expiry).toISOString(), maxOperations: Number(operations),
        idempotencyKey: operationKey("grant", { intentId, conversationId: address.conversationId, expiresAt: cloud.expiresAt, operations }) }, request(signal)); guard(signal);
      grantId = grant.id;
    }
    const fields = RoutineCreateSchema.parse({ title: spec.name, purpose: spec.prompt, trigger,
      conversationId: address.conversationId, grantId, timezone: cloud.timezone,
      selectedAccountIds: cloud.selectedAccountIds ?? previous?.selectedAccountIds ?? [],
      attachmentIds: cloud.attachmentIds ?? previous?.attachmentIds ?? [], dataScope: cloud.dataScope ?? previous?.dataScope ?? ["routine.context"],
      notificationPolicy: cloud.notificationPolicy ?? previous?.notificationPolicy ?? { delivery: "in_app", categories: ["completion", "approval", "reminder", "change", "failure"], urgency: "normal" },
      budget: cloud.budget ?? previous?.budget ?? { maxRunsPerDay: 1, maxConcurrentRuns: 1 },
      expiresAt: cloud.expiresAt, idempotencyKey: operationKey("save", { intentId, conversationId: address.conversationId }) });
    const grant = await client.grants.get(fields.grantId, request(signal)); guard(signal);
    const scopes = Array.isArray(grant.dataScope.dataScope) ? grant.dataScope.dataScope : [];
    const action = trigger.kind === "schedule" && trigger.monitor ? "routines.monitor" : "routines.read";
    if (!currentGrant(grant, address.conversationId) || !grant.actions.includes(action) || Date.parse(fields.expiresAt) > Date.parse(grant.expiresAt)
      || fields.dataScope.some(scope => !scopes.includes(scope))
      || fields.selectedAccountIds.some(id => !grant.selectedAccountIds.includes(id))) {
      throw new Error("Select current standing permission for this exact conversation, data scope, accounts, and expiry.");
    }
    // All external action authority stays with the selected server grant, checked again by the API.
    return { fields, spec, cloud };
  }
  async function status(signal: AbortSignal) {
    const saved = await routines(signal), active = saved.filter(routine => routine.status === "active");
    // The existing Scheduled status refresh also observes completion; it never admits work.
    for (const [id, conversationId] of watched) {
      const projected = await Promise.all(saved.filter(routine => routine.conversationId === conversationId).map(routine => detail(routine, signal)));
      guard(signal); options.postEvent("automations", { agentId: id, automations: projected });
    }
    const expired = active.filter(routine => Date.parse(routine.expiresAt) <= Date.now());
    return { enabled: active.length > 0, state: expired.length ? "blocked" : "waiting", managedBy: "praxa-cloud",
      activeRoutineCount: active.length, detail: expired.length
        ? `${expired.length} saved ${expired.length === 1 ? "routine has" : "routines have"} expired permission. Review the current grant before resuming cloud work. Other routines remain governed by their own permission.` : active.length
        ? `${active.length} active ${active.length === 1 ? "routine is" : "routines are"} saved in Praxa cloud. Scheduling runs independently of this desktop. Pause individual routines in Scheduled. This is saved configuration, not a scheduler heartbeat.`
        : "Praxa cloud manages scheduling while the app is closed. Create or resume a routine to enable future work; each routine retains its own grant and expiry." };
  }
  async function dispatch(method: string, raw: unknown, signal: AbortSignal): Promise<{ handled: boolean; value?: unknown }> {
    if (!METHODS.has(method)) return { handled: false };
    guard(signal); const args = object(raw);
    if (method === "getBackgroundAutomationStatus") return { handled: true, value: await status(signal) };
    if (method === "setBackgroundAutomationEnabled") throw new Error("Praxa cloud scheduling is controlled per routine. Pause or resume individual routines in Scheduled.");
    if (method === "getPraxaRoutineConfiguration") return { handled: true, value: await configuration(text(args.id, "A saved chat"), signal) };
    if (method === "getAgentAutomations") return { handled: true, value: await readChat(text(args.id, "A saved chat"), signal) };
    if (method === "listAllAutomations" || method === "listAllAutomationDefinitions") {
      const saved = await routines(signal);
      return { handled: true, value: saved.map(routine => ({ agentId: desktopId(routine.conversationId), automation: projectPraxaRoutine(routine) })) };
    }
    const lock = String(args.automationId ?? `${args.id}:create`);
    if (running.has(lock)) throw new Error("A cloud routine change is already pending. Wait for its saved result.");
    running.add(lock);
    try {
      if (method === "createAgentAutomation") {
        const address = await options.resolveConversation(text(args.id, "A saved chat"), signal);
        const { fields, spec } = await input(args, address, signal);
        const created = await client.routines.create(fields, request(signal)); guard(signal);
        if (spec.isEnabled === false) await client.routines.pause(created.id, { expectedRevision: created.revision, idempotencyKey: operationKey("pause-created", created.id) }, request(signal));
        const saved = await publish(String(args.id), signal);
        return { handled: true, value: saved.slice().sort((left, right) => Number(right.id === created.id) - Number(left.id === created.id)) };
      }
      const { address, routine } = await owned(args, signal);
      if (method === "updateAgentAutomation") {
        if (object(object(args.spec).cloud).expectedRevision !== routine.revision) throw new Error("This routine changed on another device. Reload its current saved version before editing.");
        const { fields, spec } = await input(args, address, signal, routine);
        const { conversationId: _conversation, idempotencyKey: _key, ...changes } = fields;
        const saved = await client.routines.update(routine.id, { ...changes, expectedRevision: routine.revision }, request(signal)); guard(signal);
        if (typeof spec.isEnabled === "boolean" && spec.isEnabled !== (saved.status === "active")) {
          await client.routines[spec.isEnabled ? "resume" : "pause"](routine.id, { expectedRevision: saved.revision,
            idempotencyKey: operationKey("enabled", { id: routine.id, revision: saved.revision, enabled: spec.isEnabled }) }, request(signal));
        }
      } else {
        const decision = { expectedRevision: routine.revision, idempotencyKey: operationKey(method, { id: routine.id, revision: routine.revision }) };
        if (method === "setAgentAutomationEnabled") {
          if (typeof args.isEnabled !== "boolean") throw new Error("Specify whether this routine is active.");
          await client.routines[args.isEnabled ? "resume" : "pause"](routine.id, { ...decision,
            idempotencyKey: operationKey("enabled", { id: routine.id, revision: routine.revision, enabled: args.isEnabled }) }, request(signal));
        } else if (method === "deleteAgentAutomation") await client.routines.remove(routine.id, decision, request(signal));
        else if (method === "runAgentAutomationNow") {
          const history = await occurrenceHistory(routine.id, signal);
          let attempt = runAttempts.get(routine.id);
          if (attempt?.occurrenceId && history.items.some(row => row.id === attempt!.occurrenceId && !["pending", "admitted", "outcome_unknown"].includes(row.state))) {
            runAttempts.delete(routine.id); attempt = undefined;
          }
          const unresolved = history.items.find(row => ["pending", "admitted", "outcome_unknown"].includes(row.state));
          if (!attempt && unresolved) throw new Error(`Cloud run ${unresolved.id} is still ${unresolved.state.replaceAll("_", " ")}. Inspect its saved history before requesting another run; reconnecting does not authorize a duplicate.`);
          if (!attempt && !history.complete) throw new Error("The cloud API returned incomplete run history without a continuation cursor. A new manual run was not admitted because older unresolved work cannot be ruled out.");
          if (attempt && attempt.revision !== routine.revision) throw new Error("This routine changed while its manual run was submitted. Inspect the saved occurrence before requesting another run.");
          if (!attempt) { attempt = { key: operationKey("run", randomUUID()), revision: routine.revision }; runAttempts.set(routine.id, attempt); }
          const occurrence: RoutineOccurrence = await client.routines.run(routine.id, { ...decision, idempotencyKey: attempt.key }, request(signal)); guard(signal);
          attempt.occurrenceId = occurrence.id;
          if (!["pending", "admitted"].includes(occurrence.state)) runAttempts.delete(routine.id);
          if (occurrence.state === "outcome_unknown") runAttempts.set(routine.id, attempt);
          if (["failed", "blocked", "outcome_unknown", "skipped"].includes(occurrence.state)) throw new Error(`Cloud run ${occurrence.id} is ${occurrence.state.replaceAll("_", " ")}. Inspect its saved history before requesting another run. ${occurrence.reason ?? ""}`);
          await publish(String(args.id), signal); return { handled: true, value: undefined };
        }
      }
      guard(signal); return { handled: true, value: await publish(String(args.id), signal) };
    } finally { running.delete(lock); }
  }
  return { dispatch, dispose() { closed = true; running.clear(); runAttempts.clear(); watched.clear(); } };
}
