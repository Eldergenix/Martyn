import { createHash, randomUUID } from 'node:crypto';
import type { PraxaClient, NativeRoutine, NativeRoutineSave, NativeRoutineTrigger, NativeRoutineRun,
  ResourcePage, ResourceQuery, ProductRequestOptions } from '@praxa/sdk';
import type { PraxaCatalogAddress } from './praxa-catalog.js';

type RecordValue = Record<string, unknown>;
const methods = new Set(['getAgentAutomations', 'listAllAutomations', 'listAllAutomationDefinitions',
  'createAgentAutomation', 'updateAgentAutomation', 'setAgentAutomationEnabled', 'deleteAgentAutomation',
  'runAgentAutomationNow', 'getPraxaRoutineConfiguration', 'getBackgroundAutomationStatus', 'setBackgroundAutomationEnabled']);
const object = (value: unknown): RecordValue => value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : {};
const text = (value: unknown, label: string) => { if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is required.`); return value; };
const operationKey = (kind: string, value: unknown) => `desktop:routine:${kind}:${createHash('sha256').update(JSON.stringify(value)).digest('hex')}`;

/** Keep the existing Scheduled UI while authoring the platform's real standing orders. */
export function platformRoutineTrigger(raw: unknown, timeZone: string): NativeRoutineTrigger {
  const trigger = object(raw);
  if (trigger.type === 'cron') return { type: 'cron', schedule: text(trigger.schedule, 'A cron schedule'), timeZone };
  if (trigger.type === 'once') return { type: 'once', at: text(trigger.at, 'A scheduled time'), timeZone };
  if (trigger.kind !== 'schedule' || trigger.monitor) throw new Error('The default harness supports schedules and one-time tasks. This trigger needs its original harness.');
  if (trigger.cadence === 'once') return { type: 'once', at: text(trigger.at, 'A scheduled time'), timeZone };
  const hour = Number(trigger.hour), minute = Number(trigger.minute);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isInteger(minute) || minute < 0 || minute > 59) throw new Error('Choose a valid scheduled time.');
  const days = Array.isArray(trigger.daysOfWeek) ? trigger.daysOfWeek : [];
  if (days.some(day => !Number.isInteger(day) || Number(day) < 0 || Number(day) > 6)) throw new Error('Choose valid days for this schedule.');
  const day = Number(trigger.dayOfMonth ?? 1), month = Number(trigger.month ?? 1);
  if (!Number.isInteger(day) || day < 1 || day > 31 || !Number.isInteger(month) || month < 1 || month > 12) throw new Error('Choose a valid scheduled date.');
  const prefix = `${minute} ${hour}`;
  const schedule = trigger.cadence === 'daily' ? `${prefix} * * ${days.length ? days.join(',') : '*'}`
    : trigger.cadence === 'weekly' && days.length ? `${prefix} * * ${days.join(',')}`
    : trigger.cadence === 'monthly' ? `${prefix} ${day} * *`
    : trigger.cadence === 'annually' ? `${prefix} ${day} ${month} *` : undefined;
  if (!schedule) throw new Error('Choose a supported frequency and at least one weekly day.');
  return { type: 'cron', schedule, timeZone };
}

export function projectPlatformRoutine(routine: NativeRoutine, runs: readonly NativeRoutineRun[] = []) {
  const trigger = routine.trigger;
  let displayed: RecordValue = trigger;
  if (trigger.type === 'once') displayed = { kind: 'schedule', cadence: 'once', at: trigger.at, hour: 0, minute: 0, usefulForMinutes: 60 };
  else {
    const parts = trigger.schedule.split(' ');
    if (parts.length === 5 && /^\d+$/.test(parts[0]!) && /^\d+$/.test(parts[1]!)) {
      const [minute, hour, day, month, weekdays] = parts;
      if (day === '*' && month === '*' && (weekdays === '*' || /^\d(?:,\d)*$/.test(weekdays!))) {
        displayed = { kind: 'schedule', cadence: weekdays === '*' || weekdays === '1,2,3,4,5' ? 'daily' : 'weekly',
          minute: Number(minute), hour: Number(hour), usefulForMinutes: 60,
          ...(weekdays === '*' ? {} : { daysOfWeek: weekdays!.split(',').map(value => Number(value) % 7) }) };
      } else if (/^\d+$/.test(day!) && weekdays === '*' && (month === '*' || /^\d+$/.test(month!))) {
        displayed = { kind: 'schedule', cadence: month === '*' ? 'monthly' : 'annually', minute: Number(minute), hour: Number(hour),
          dayOfMonth: Number(day), ...(month === '*' ? {} : { month: Number(month) }), usefulForMinutes: 60 };
      }
    }
  }
  return { id: routine.id, name: routine.name, prompt: routine.prompt, trigger: displayed,
    triggerDescription: trigger.type === 'once' ? `${new Date(trigger.at).toLocaleString('en-US', { timeZone: trigger.timeZone })} · ${trigger.timeZone}`
      : `${trigger.schedule} · ${trigger.timeZone}`, isEnabled: routine.isEnabled,
    createdAt: Date.parse(routine.createdAt), lastRunAt: routine.lastRunAt == null ? null : Date.parse(routine.lastRunAt),
    nextRunAt: routine.nextRunAt == null ? null : Date.parse(routine.nextRunAt),
    runs: runs.map(run => ({ id: run.id, status: run.state === 'completed' ? 'ok' : ['pending', 'admitted'].includes(run.state) ? 'running' : 'error',
      startedAt: Date.parse(run.occurredAt), event: 'schedule', detail: run.reason ?? run.state.replaceAll('_', ' '),
      cloudState: run.state, ...(run.submissionId ? { submissionId: run.submissionId } : {}) })),
    cloud: { harness: 'platform', conversationId: routine.conversationId, grantId: routine.grantId,
      timezone: trigger.timeZone, expiresAt: routine.consent?.expiresAt ?? '',
      selectedAccountIds: routine.selectedAccountId ? [routine.selectedAccountId] : [],
      dataScope: routine.consent?.dataScope ?? ['routine.context'], maxOperations: routine.consent?.maxOperations ?? 100,
      budget: { maxRunsPerDay: routine.consent?.maxRunsPerDay ?? 1, maxConcurrentRuns: routine.consent?.maxConcurrentRuns ?? 1 },
      expectedRevision: routine.revision, status: routine.isEnabled ? 'active' : 'paused' },
  };
}

export function createPraxaPlatformRoutines(options: {
  client: PraxaClient;
  resolveConversation: (id: string, signal?: AbortSignal) => Promise<PraxaCatalogAddress>;
  isPlatform: (id: string, options?: ProductRequestOptions) => Promise<boolean>;
  getRoster: () => readonly unknown[]; assertCurrent: () => void;
  postEvent: (family: string, payload: unknown) => void;
}) {
  const client = options.client; let closed = false;
  const pending = new Set<string>(), watched = new Map<string, string>();
  // Retry ambiguous manual admission only under its original durable idempotency key.
  const runAttempts = new Map<string, { key: string; revision: number; runId?: string }>();
  const guard = (signal: AbortSignal) => { signal.throwIfAborted(); options.assertCurrent(); if (closed) throw new Error('This routine workspace was closed.'); };
  async function all<T>(fetch: (query: ResourceQuery, request: ProductRequestOptions) => Promise<ResourcePage<T>>, signal: AbortSignal) {
    const rows: T[] = [], seen = new Set<string>(); let cursor: string | undefined;
    for (let index = 0; index < 100; index++) {
      guard(signal); const page = await fetch({ limit: 100, ...(cursor ? { cursor } : {}) }, { signal }); guard(signal);
      rows.push(...page.items); if (!page.nextCursor) return rows;
      if (seen.has(page.nextCursor)) throw new Error('The platform routine catalog returned a repeated cursor.');
      seen.add(page.nextCursor); cursor = page.nextCursor;
    }
    throw new Error('The complete platform routine list could not be loaded.');
  }
  const saved = (signal: AbortSignal) => all(client.nativeRoutines.list, signal);
  const history = (id: string, signal: AbortSignal) => all((query, request) => client.nativeRoutines.history(id, query, request), signal);
  function desktopId(conversationId: string) {
    const rows = options.getRoster().map(object);
    return String(rows.find(row => row.conversationId === conversationId && row.entityKind === 'agent')?.id
      ?? rows.find(row => row.conversationId === conversationId)?.id ?? conversationId);
  }
  async function readChat(id: string, conversationId: string, signal: AbortSignal) {
    watched.set(id, conversationId);
    const rows = await all((query, request) => client.nativeRoutines.list({ ...query, conversationId }, request), signal);
    return Promise.all(rows.map(async row => projectPlatformRoutine(row, await history(row.id, signal))));
  }
  async function publish(id: string, conversationId: string, signal: AbortSignal) {
    const rows = await readChat(id, conversationId, signal); guard(signal);
    options.postEvent('automations', { agentId: id, automations: rows }); return rows;
  }
  function input(args: RecordValue, conversationId: string): NativeRoutineSave {
    const spec = object(args.spec), cloud = object(spec.cloud), consent = object(cloud.consent), budget = object(cloud.budget);
    if (cloud.conversationId !== conversationId || consent.readContext !== true) throw new Error('Review standing permission for this exact chat before saving the routine.');
    const accounts = Array.isArray(cloud.selectedAccountIds) ? cloud.selectedAccountIds : [];
    if (accounts.length > 1 || accounts.some(id => typeof id !== 'string' || !id)) throw new Error('Select one connected account for this standing order.');
    const selectedAccountId = accounts[0] as string | undefined;
    const timezone = text(cloud.timezone, 'A time zone');
    return { conversationId, name: text(spec.name, 'A routine name'), prompt: text(spec.prompt, 'Routine instructions'),
      trigger: platformRoutineTrigger(spec.trigger, timezone), isEnabled: spec.isEnabled !== false,
      ...(selectedAccountId ? { selectedAccountId } : {}),
      consent: { readContext: true, expiresAt: text(cloud.expiresAt, 'A future permission expiry'),
        maxOperations: Number(consent.maxOperations), maxRunsPerDay: Number(budget.maxRunsPerDay ?? 1),
        maxConcurrentRuns: Number(budget.maxConcurrentRuns ?? 1),
        dataScope: selectedAccountId ? ['routine.context', 'connected_account.read'] : ['routine.context'] },
      idempotencyKey: operationKey('save', { intentId: text(cloud.intentId, 'A routine save identity'), conversationId }) };
  }
  async function dispatch(method: string, raw: unknown, signal: AbortSignal): Promise<{ handled: boolean; value?: unknown }> {
    if (!methods.has(method)) return { handled: false }; guard(signal); const args = object(raw);
    if (method === 'listAllAutomations' || method === 'listAllAutomationDefinitions') {
      return { handled: true, value: (await saved(signal)).map(row => ({ agentId: desktopId(row.conversationId), automation: projectPlatformRoutine(row) })) };
    }
    if (method === 'getBackgroundAutomationStatus') {
      const rows = await saved(signal), active = rows.filter(row => row.isEnabled);
      for (const [id, conversationId] of watched) await publish(id, conversationId, signal);
      const expired = active.filter(row => row.consent && Date.parse(row.consent.expiresAt) <= Date.now());
      return { handled: true, value: { enabled: active.length > 0, state: expired.length ? 'blocked' : 'waiting', managedBy: 'praxa-cloud',
        activeRoutineCount: active.length, detail: `${active.length} active ${active.length === 1 ? 'routine is' : 'routines are'} saved in Praxa cloud. Scheduling runs independently of this desktop; each standing order retains its own permission and run limits.` } };
    }
    if (method === 'setBackgroundAutomationEnabled') return { handled: false };
    const desktop = text(args.id, 'A saved chat'), address = await options.resolveConversation(desktop, signal);
    if (!await options.isPlatform(address.conversationId, { signal })) return { handled: false }; guard(signal);
    if (method === 'getAgentAutomations') return { handled: true, value: await readChat(desktop, address.conversationId, signal) };
    if (method === 'getPraxaRoutineConfiguration') {
      let accounts: Awaited<ReturnType<PraxaClient['connectors']['list']>> = [];
      let accountsUnavailable = false;
      try { accounts = await client.connectors.list({ signal }); }
      catch (error) {
        guard(signal);
        const status = error && typeof error === 'object' && 'status' in error ? error.status : undefined;
        if (status === 401 || status === 403) throw error;
        accountsUnavailable = true;
      }
      guard(signal);
      return { handled: true, value: { managedBy: 'praxa-cloud', harness: 'platform', conversationId: address.conversationId,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, grants: [], subscriptions: [],
        accountsUnavailable,
        accounts: accounts.filter(account => account.state === 'active').map(account => ({ id: account.id, label: account.label || account.id })) } };
    }
    const lock = String(args.automationId ?? `${desktop}:create`);
    if (pending.has(lock)) throw new Error('A routine change is already pending. Wait for its saved result.'); pending.add(lock);
    try {
      if (method === 'createAgentAutomation') {
        const created = await client.nativeRoutines.create(input(args, address.conversationId), { signal }); guard(signal);
        const rows = await publish(desktop, address.conversationId, signal);
        return { handled: true, value: rows.slice().sort((left, right) => Number(right.id === created.id) - Number(left.id === created.id)) };
      }
      const id = text(args.automationId, 'A saved routine'), routine = await client.nativeRoutines.get(id, { signal }); guard(signal);
      if (routine.conversationId !== address.conversationId) throw new Error('This routine belongs to a different chat.');
      const decision = { expectedRevision: routine.revision, idempotencyKey: operationKey(method, { id, revision: routine.revision }) };
      if (method === 'updateAgentAutomation') {
        if (object(object(args.spec).cloud).expectedRevision !== routine.revision) throw new Error('This routine changed on another device. Reload it before editing.');
        await client.nativeRoutines.update(id, { ...input(args, address.conversationId), expectedRevision: routine.revision }, { signal });
      } else if (method === 'setAgentAutomationEnabled') {
        if (typeof args.isEnabled !== 'boolean') throw new Error('Specify whether this routine is enabled.');
        await client.nativeRoutines[args.isEnabled ? 'resume' : 'pause'](id, { ...decision,
          idempotencyKey: operationKey('enabled', { id, revision: routine.revision, enabled: args.isEnabled }) }, { signal });
      } else if (method === 'deleteAgentAutomation') await client.nativeRoutines.remove(id, decision, { signal });
      else if (method === 'runAgentAutomationNow') {
        const runs = await history(id, signal); let attempt = runAttempts.get(id);
        if (attempt?.runId && runs.some(run => run.id === attempt!.runId && !['pending', 'admitted', 'outcome_unknown'].includes(run.state))) { runAttempts.delete(id); attempt = undefined; }
        if (!attempt && runs.some(run => ['pending', 'admitted', 'outcome_unknown'].includes(run.state))) throw new Error('A saved cloud run is unresolved. Inspect its history before requesting another run.');
        if (attempt && attempt.revision !== routine.revision) throw new Error('The routine changed while a manual run was submitted. Inspect the saved run before trying again.');
        if (!attempt) { attempt = { key: operationKey('run', randomUUID()), revision: routine.revision }; runAttempts.set(id, attempt); }
        const run = await client.nativeRoutines.run(id, { ...decision, idempotencyKey: attempt.key }, { signal }); guard(signal);
        attempt.runId = run.id;
        if (!['pending', 'admitted', 'outcome_unknown'].includes(run.state)) runAttempts.delete(id);
        if (['failed', 'denied', 'outcome_unknown', 'cancelled'].includes(run.state)) throw new Error(`Cloud run ${run.id} is ${run.state.replaceAll('_', ' ')}. ${run.reason ?? ''}`);
        await publish(desktop, address.conversationId, signal); return { handled: true, value: undefined };
      }
      guard(signal); return { handled: true, value: await publish(desktop, address.conversationId, signal) };
    } finally { pending.delete(lock); }
  }
  return { dispatch, dispose() { closed = true; pending.clear(); watched.clear(); runAttempts.clear(); } };
}
