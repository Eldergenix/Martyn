import { useEffect, useState } from 'react';
import { RoutineTriggerSchema } from '@praxa/agent-sdk/contracts';
import type { CloudRoutineFields, CloudRoutineSources } from '../../recovered/features/automations/routines/cloud';
import type { RoutineTrigger } from '../../recovered/features/automations/routines/controller';
import { SandSelect } from '../../recovered/ui/sand-floating-primitives';

function localDate(value: string) {
  const date = new Date(value); if (!Number.isFinite(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
function isoDate(value: string) { const date = new Date(value); return Number.isFinite(date.getTime()) ? date.toISOString() : ''; }

/** Direct settings consent authors a real platform order with bounded read authority. */
export function PraxaPlatformRoutineFields({ sources, saved, trigger, pending, onTrigger, onCloud, onReady }: {
  sources: CloudRoutineSources; saved?: CloudRoutineFields; trigger: RoutineTrigger; pending: boolean;
  onTrigger(value: RoutineTrigger): void; onCloud(value: CloudRoutineFields | undefined): void; onReady(value: boolean): void;
}) {
  const [expiresAt, setExpiresAt] = useState(saved?.expiresAt || new Date(Date.now() + 30 * 86_400_000).toISOString());
  const [timezone, setTimezone] = useState(saved?.timezone || sources.timezone);
  const [accountId, setAccountId] = useState(saved?.selectedAccountIds?.[0] ?? '');
  const [maxOperations, setMaxOperations] = useState(saved?.maxOperations ?? 100);
  const [maxRunsPerDay, setMaxRunsPerDay] = useState(saved?.budget?.maxRunsPerDay ?? 1);
  const [consent, setConsent] = useState(false);
  const nativeCron = trigger.type === 'cron';
  useEffect(() => {
    let validZone = true; try { new Intl.DateTimeFormat('en-US', { timeZone: timezone }); } catch { validZone = false; }
    const expiry = Date.parse(expiresAt), accountCurrent = !accountId || sources.accounts?.some(account => account.id === accountId);
    const validTrigger = nativeCron ? typeof trigger.schedule === 'string' && Boolean(trigger.schedule.trim())
      : trigger.kind === 'schedule' && !trigger.monitor && RoutineTriggerSchema.safeParse(trigger).success;
    const valid = consent && validZone && validTrigger && accountCurrent && Number.isFinite(expiry) && expiry > Date.now()
      && expiry <= Date.now() + 366 * 86_400_000 && Number.isInteger(maxOperations) && maxOperations > 0 && maxOperations <= 10_000
      && Number.isInteger(maxRunsPerDay) && maxRunsPerDay > 0 && maxRunsPerDay <= 1_440;
    onCloud({ ...saved, harness: 'platform', conversationId: sources.conversationId, timezone, expiresAt,
      selectedAccountIds: accountId ? [accountId] : [], dataScope: accountId ? ['routine.context', 'connected_account.read'] : ['routine.context'],
      budget: { maxRunsPerDay, maxConcurrentRuns: 1 }, maxOperations,
      ...(consent ? { consent: { readContext: true, maxOperations } } : { consent: undefined }),
      notificationPolicy: { delivery: 'in_app', categories: ['completion', 'approval', 'failure'], urgency: 'normal' } });
    onReady(Boolean(valid));
  }, [sources, saved, trigger, nativeCron, expiresAt, timezone, accountId, maxOperations, maxRunsPerDay, consent]);
  const schedule = trigger.kind === 'schedule' ? trigger : undefined;
  const frequency = nativeCron ? 'cron' : schedule?.cadence === 'daily' && (schedule.daysOfWeek as number[] | undefined)?.join(',') === '1,2,3,4,5' ? 'weekdays' : String(schedule?.cadence ?? 'daily');
  const update = (patch: RoutineTrigger) => { if (schedule) onTrigger({ ...schedule, ...patch }); };
  return <div className="cw-schedule-settings">
    <label className="cw-schedule-setting"><span>Frequency</span><SandSelect ariaLabel="Cloud frequency" disabled={pending} value={frequency} onValueChange={cadence => {
      if (cadence === frequency) return;
      if (cadence === 'cron') onTrigger({ type: 'cron', schedule: '0 9 * * *', timeZone: timezone });
      else onTrigger({ kind: 'schedule', cadence: cadence === 'weekdays' ? 'daily' : cadence, hour: Number(schedule?.hour ?? 9), minute: Number(schedule?.minute ?? 0), usefulForMinutes: 60,
        ...(cadence === 'weekdays' ? { daysOfWeek: [1, 2, 3, 4, 5] } : cadence === 'weekly' ? { daysOfWeek: [1] } : {}),
        ...(cadence === 'once' ? { at: new Date(Date.now() + 3_600_000).toISOString() } : {}),
        ...(['monthly', 'annually'].includes(cadence) ? { dayOfMonth: 1 } : {}), ...(cadence === 'annually' ? { month: 1 } : {}) });
    }} options={['once', 'daily', 'weekdays', 'weekly', 'monthly', 'annually', 'cron'].map(value => ({ value, label: value === 'cron' ? 'Custom schedule' : value[0]!.toUpperCase() + value.slice(1) }))} /></label>
    {nativeCron ? <label className="cw-schedule-setting"><span>Schedule</span><input aria-label="Custom cron schedule" value={String(trigger.schedule ?? '')} disabled={pending} onChange={event => onTrigger({ type: 'cron', schedule: event.currentTarget.value, timeZone: timezone })} /></label>
      : schedule?.cadence === 'once' ? <label className="cw-schedule-setting"><span>When</span><input aria-label="One-time date" type="datetime-local" disabled={pending} value={localDate(String(schedule.at ?? ''))} onChange={event => update({ at: isoDate(event.currentTarget.value) })} /></label>
      : <label className="cw-schedule-setting"><span>Time</span><input aria-label="Cloud schedule time" type="time" disabled={pending} value={`${String(schedule?.hour ?? 9).padStart(2, '0')}:${String(schedule?.minute ?? 0).padStart(2, '0')}`} onChange={event => { const [hour, minute] = event.currentTarget.value.split(':').map(Number); update({ hour, minute }); }} /></label>}
    {schedule?.cadence === 'weekly' ? <label className="cw-schedule-setting"><span>Days</span><div>{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((label, day) => <label key={label}><input type="checkbox" disabled={pending} checked={(schedule.daysOfWeek as number[] | undefined)?.includes(day) ?? false} onChange={event => { const days = schedule.daysOfWeek as number[] | undefined ?? []; update({ daysOfWeek: event.currentTarget.checked ? [...new Set([...days, day])].sort() : days.filter(value => value !== day) }); }} />{label}</label>)}</div></label> : null}
    {['monthly', 'annually'].includes(String(schedule?.cadence)) ? <label className="cw-schedule-setting"><span>Day of month</span><input aria-label="Cloud day of month" type="number" min={1} max={31} disabled={pending} value={Number(schedule?.dayOfMonth ?? 1)} onChange={event => update({ dayOfMonth: event.currentTarget.valueAsNumber })} /></label> : null}
    {schedule?.cadence === 'annually' ? <label className="cw-schedule-setting"><span>Month</span><input aria-label="Cloud month" type="number" min={1} max={12} disabled={pending} value={Number(schedule.month ?? 1)} onChange={event => update({ month: event.currentTarget.valueAsNumber })} /></label> : null}
    <label className="cw-schedule-setting"><span>Time zone</span><input aria-label="Routine time zone" disabled={pending} value={timezone} onChange={event => setTimezone(event.currentTarget.value)} /></label>
    <label className="cw-schedule-setting"><span>Connected account</span><SandSelect ariaLabel="Routine connected account" value={accountId} disabled={pending} onValueChange={value => { if (value !== accountId) { setAccountId(value); setConsent(false); } }} options={[
      { value: '', label: 'Chat context only' },
      ...(sources.accounts?.map(account => ({ value: account.id, label: account.label })) ?? []),
      ...(accountId && !sources.accounts?.some(account => account.id === accountId) ? [{ value: accountId, label: 'Saved account unavailable', disabled: true }] : []),
    ]} /></label>
    {sources.accountsUnavailable ? <p className="cw-data-help" role="status">Connected accounts are currently unavailable. This routine can use chat context.</p> : null}
    <label className="cw-schedule-setting"><span>Permission ends</span><input aria-label="Routine permission expiry" type="datetime-local" disabled={pending} value={localDate(expiresAt)} onChange={event => setExpiresAt(isoDate(event.currentTarget.value))} /></label>
    <label className="cw-schedule-setting"><span>Maximum runs</span><input aria-label="Maximum routine runs" type="number" min={1} max={10000} disabled={pending} value={maxOperations} onChange={event => setMaxOperations(event.currentTarget.valueAsNumber)} /></label>
    <label className="cw-schedule-setting"><span>Runs per day</span><input aria-label="Maximum routine runs per day" type="number" min={1} max={1440} disabled={pending} value={maxRunsPerDay} onChange={event => setMaxRunsPerDay(event.currentTarget.valueAsNumber)} /></label>
    <label className="cw-data-help"><input type="checkbox" checked={consent} disabled={pending} onChange={event => setConsent(event.currentTarget.checked)} /> Allow this saved instruction to read this chat{accountId ? ' and the selected connected account' : ''} for up to {maxOperations} runs until {localDate(expiresAt).replace('T', ' ')}.</label>
    <p className="cw-data-help">Results and requests for review appear in this chat. Permission permits reads; connected account changes require their own approval. Runs continue while the app is closed.</p>
  </div>;
}
