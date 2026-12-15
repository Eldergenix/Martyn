import { useEffect, useState } from "react";
import type { Grant, RoutineTrigger as NativeTrigger } from "@praxa/agent-sdk";
import { RoutineTriggerSchema } from "@praxa/agent-sdk/contracts";
import type { CloudRoutineClient, CloudRoutineFields, CloudRoutineSources } from "../../recovered/features/automations/routines/cloud";
import type { RoutineTrigger } from "../../recovered/features/automations/routines/controller";
import { SandSelect } from "../../recovered/ui/sand-floating-primitives";
import { PraxaPlatformRoutineFields } from './PraxaPlatformRoutineFields';

export const CLOUD_SCHEDULER_NOTE = "Praxa cloud runs saved routines while desktop and mobile are closed. Each routine keeps its permission, expiry, and run limits. Actions requiring approval wait for review; completed responses appear in the selected chat.";

function dataScopes(grant: Grant): string[] {
  return Array.isArray(grant.dataScope.dataScope) ? grant.dataScope.dataScope.filter((value): value is string => typeof value === "string") : [];
}
function localDate(value: string) {
  const date = new Date(value); if (!Number.isFinite(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
function isoDate(value: string) {
  const parsed = new Date(value); return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : "";
}

export function PraxaRoutineFields({ client, agentId, saved, trigger, cloud, pending, onTrigger, onCloud, onReady }: {
  client: CloudRoutineClient; agentId: string; saved?: CloudRoutineFields;
  trigger: RoutineTrigger; cloud?: CloudRoutineFields; pending: boolean;
  onTrigger(value: RoutineTrigger): void; onCloud(value: CloudRoutineFields | undefined): void; onReady(ready: boolean): void;
}) {
  const [sources, setSources] = useState<CloudRoutineSources | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [consent, setConsent] = useState(false);
  const [maxOperations, setMaxOperations] = useState(100);
  const [permission, setPermission] = useState(saved?.grantId ?? "new");
  const [expiresAt, setExpiresAt] = useState(saved?.expiresAt ?? new Date(Date.now() + 30 * 86_400_000).toISOString());
  const [timezone, setTimezone] = useState(saved?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
  useEffect(() => {
    let active = true;
    setSources(null); setError(null); setConsent(false); onCloud(undefined); onReady(false);
    void client.call("getPraxaRoutineConfiguration", { id: agentId }).then(value => {
      if (!active) return;
      const sources = value as CloudRoutineSources;
      if (sources?.managedBy !== "praxa-cloud" || !sources.conversationId || !Array.isArray(sources.grants) || !Array.isArray(sources.subscriptions)) throw new Error("The cloud routine sources are unavailable.");
      setSources(sources);
      if (!saved) {
        setPermission("new"); setExpiresAt(new Date(Date.now() + 30 * 86_400_000).toISOString()); setTimezone(sources.timezone);
        onTrigger({ kind: "schedule", cadence: "daily", daysOfWeek: [1, 2, 3, 4, 5], hour: 9, minute: 0, usefulForMinutes: 60 });
      }
    }).catch(cause => { if (active) setError(cause instanceof Error ? cause.message : String(cause)); });
    return () => { active = false; };
  }, [client, agentId, reload]);
  useEffect(() => {
    if (!sources || sources.harness === 'platform') return;
    const grant = sources.grants.find(grant => grant.id === permission);
    const expiry = Date.parse(expiresAt);
    let validZone = true; try { new Intl.DateTimeFormat("en", { timeZone: timezone }); } catch { validZone = false; }
    const valid = Number.isFinite(expiry) && expiry > Date.now() && validZone && RoutineTriggerSchema.safeParse(trigger).success
      && (grant ? expiry <= Date.parse(grant.expiresAt) : permission === "new" && consent && trigger.kind === "schedule"
        && !trigger.monitor && Number.isInteger(maxOperations) && maxOperations > 0 && maxOperations <= 10_000 && expiry <= Date.now() + 365 * 86_400_000);
    const selectedSubscription = trigger.kind === "event" ? sources.subscriptions.find(item => item.id === trigger.subscriptionId) : undefined;
    const value: CloudRoutineFields = { ...saved, conversationId: sources.conversationId, timezone, expiresAt,
      ...(grant ? { grantId: grant.id, dataScope: saved?.grantId === grant.id ? saved.dataScope ?? dataScopes(grant) : dataScopes(grant),
        selectedAccountIds: selectedSubscription ? [...new Set([selectedSubscription.accountId, ...(saved?.notificationPolicy?.email ? [saved.notificationPolicy.email.selectedAccountId] : [])])]
          : saved?.selectedAccountIds ?? [] }
        : { grantId: undefined, dataScope: ["routine.context"], selectedAccountIds: saved?.selectedAccountIds ?? [], ...(consent ? { consent: { readContext: true, maxOperations } } : {}) }),
      notificationPolicy: saved?.notificationPolicy ?? { delivery: "push", categories: ["completion", "approval", "reminder", "change", "failure"], urgency: "normal" },
      budget: saved?.budget ?? { maxRunsPerDay: 1, maxConcurrentRuns: 1 } };
    onCloud(value); onReady(valid && (trigger.kind !== "event" || Boolean(selectedSubscription) || saved != null));
  }, [sources, permission, expiresAt, timezone, consent, maxOperations, trigger, saved]);
  if (sources?.harness === 'platform') return <PraxaPlatformRoutineFields key={sources.conversationId} sources={sources} saved={saved}
    trigger={trigger} pending={pending} onTrigger={onTrigger} onCloud={onCloud} onReady={onReady} />;
  const native = trigger as unknown as NativeTrigger;
  const mode = native.kind === "schedule" ? "schedule" : native.kind === "event" && native.subscriptionId ? "event" : "saved";
  const schedule = native.kind === "schedule" ? native : null;
  const frequency = schedule?.cadence === "daily" && schedule.daysOfWeek?.join(",") === "1,2,3,4,5" ? "weekdays" : schedule?.cadence;
  const field = (patch: Partial<NonNullable<typeof schedule>>) => { if (schedule) onTrigger({ ...schedule, ...patch }); };
  const chooseEvent = (id: string) => {
    const subscription = sources?.subscriptions.find(item => item.id === id); if (!subscription) return;
    setPermission(subscription.grantId);
    const grant = sources?.grants.find(grant => grant.id === subscription.grantId); if (grant) setExpiresAt(grant.expiresAt);
    onTrigger({ kind: "event", source: subscription.source, eventType: subscription.eventType,
      subscriptionId: subscription.id, filters: native.kind === "event" && native.subscriptionId === id ? native.filters : [],
      usefulForMinutes: native.kind === "event" && native.subscriptionId === id ? native.usefulForMinutes : 60 });
  };
  return <div className="cw-schedule-settings">
    {error ? <p className="cw-data-error" role="alert">{error}<button type="button" onClick={() => setReload(value => value + 1)}>Reload</button></p> : null}
    {!sources && !error ? <p role="status">Loading shared routine permissions…</p> : null}
    <label className="cw-schedule-setting"><span>Trigger</span><SandSelect ariaLabel="Cloud task trigger" disabled={pending || !sources} value={mode} onValueChange={value => {
      if (value === mode) return;
      if (value === "schedule") onTrigger({ kind: "schedule", cadence: "daily", hour: 9, minute: 0, usefulForMinutes: 60 });
      else if (value === "event" && sources?.subscriptions[0]) chooseEvent(sources.subscriptions[0].id);
    }} options={[
      { value: "schedule", label: "Schedule" }, { value: "event", label: "Connected email/calendar event", disabled: !sources?.subscriptions.length },
      ...(mode === "saved" ? [{ value: "saved", label: "Saved mobile trigger" }] : []),
    ]} /></label>
    {schedule ? <>
      <label className="cw-schedule-setting"><span>Frequency</span><SandSelect ariaLabel="Cloud frequency" disabled={pending} value={frequency} onValueChange={cadence => {
        if (cadence === frequency) return;
        onTrigger({ kind: "schedule", cadence: cadence === "weekdays" ? "daily" : cadence,
          hour: schedule.hour, minute: schedule.minute, usefulForMinutes: schedule.usefulForMinutes, ...(schedule.monitor ? { monitor: schedule.monitor } : {}),
          ...(cadence === "weekdays" ? { daysOfWeek: [1, 2, 3, 4, 5] } : cadence === "weekly" ? { daysOfWeek: [1] } : {}),
          ...(cadence === "once" ? { at: new Date(Date.now() + 3600_000).toISOString() } : {}),
          ...(["monthly", "annually"].includes(cadence) ? { dayOfMonth: 1 } : {}), ...(cadence === "annually" ? { month: 1 } : {}) });
      }} options={["once", "daily", "weekdays", "weekly", "monthly", "annually"].map(value => ({ value, label: value[0].toUpperCase() + value.slice(1) }))} /></label>
      {schedule.cadence === "once" ? <label className="cw-schedule-setting"><span>When</span><input aria-label="One-time date" disabled={pending} type="datetime-local" value={localDate(schedule.at ?? "")} onChange={event => field({ at: isoDate(event.currentTarget.value) })} /></label> : <label className="cw-schedule-setting"><span>Time</span><input aria-label="Cloud schedule time" disabled={pending} type="time" value={`${String(schedule.hour).padStart(2, "0")}:${String(schedule.minute).padStart(2, "0")}`} onChange={event => { const [hour, minute] = event.currentTarget.value.split(":").map(Number); if (Number.isInteger(hour) && Number.isInteger(minute)) field({ hour, minute }); }} /></label>}
      {schedule.cadence === "weekly" ? <label className="cw-schedule-setting"><span>Days</span><div>{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day, index) => <label key={day}><input disabled={pending} type="checkbox" checked={schedule.daysOfWeek?.includes(index) ?? false} onChange={event => field({ daysOfWeek: event.currentTarget.checked ? [...schedule.daysOfWeek ?? [], index].sort() : schedule.daysOfWeek?.filter(day => day !== index) ?? [] })} />{day}</label>)}</div></label> : null}
      {["monthly", "annually"].includes(schedule.cadence) ? <label className="cw-schedule-setting"><span>Day of month</span><input aria-label="Cloud day of month" type="number" min={1} max={31} disabled={pending} value={schedule.dayOfMonth ?? 1} onChange={event => field({ dayOfMonth: event.currentTarget.valueAsNumber })} /></label> : null}
      {schedule.cadence === "annually" ? <label className="cw-schedule-setting"><span>Month</span><input aria-label="Cloud month" type="number" min={1} max={12} disabled={pending} value={schedule.month ?? 1} onChange={event => field({ month: event.currentTarget.valueAsNumber })} /></label> : null}
      {schedule.monitor ? <p className="cw-data-help">Saved public-page monitor: {schedule.monitor.url}. Its exact condition and permission are retained.</p> : null}
    </> : mode === "event" ? <label className="cw-schedule-setting"><span>Event source</span><SandSelect ariaLabel="Connected event subscription" value={native.kind === "event" ? native.subscriptionId : ""} disabled={pending || !sources} onValueChange={value => { if (native.kind !== "event" || value !== native.subscriptionId) chooseEvent(value); }} options={[
      { value: "", label: "Select an active subscription" }, ...(sources?.subscriptions.map(item => ({ value: item.id, label: item.label })) ?? []),
    ]} /></label> : <p className="cw-data-help">The saved mobile trigger remains unchanged when editing its name or instruction.</p>}
    <p className="cw-data-help">Connected event sources must first be enrolled with their exact permission in the mobile app. This view uses the same active subscriptions.</p>
    <label className="cw-schedule-setting"><span>Time zone</span><input aria-label="Routine time zone" disabled={pending} value={timezone} onChange={event => setTimezone(event.currentTarget.value)} /></label>
    <label className="cw-schedule-setting"><span>Standing permission</span><SandSelect ariaLabel="Standing routine permission" disabled={pending || !sources} value={permission} onValueChange={value => {
      if (value === permission) return;
      setPermission(value); setConsent(false);
      const grant = sources?.grants.find(grant => grant.id === value); if (grant) setExpiresAt(grant.expiresAt);
    }} options={[
      { value: "new", label: "Grant routine context read", disabled: mode !== "schedule" || Boolean(schedule?.monitor) },
      ...(sources?.grants.map(grant => ({ value: grant.id, label: `${grant.actions.join(", ")} · ends ${new Date(grant.expiresAt).toLocaleDateString()}` })) ?? []),
    ]} /></label>
    <label className="cw-schedule-setting"><span>Routine ends</span><input aria-label="Routine permission expiry" type="datetime-local" disabled={pending} value={localDate(expiresAt)} onChange={event => setExpiresAt(isoDate(event.currentTarget.value))} /></label>
    {permission === "new" ? <>
      <label className="cw-schedule-setting"><span>Maximum context reads</span><input aria-label="Maximum routine context reads" type="number" min={1} max={10000} value={maxOperations} disabled={pending} onChange={event => setMaxOperations(event.currentTarget.valueAsNumber)} /></label>
      <label className="cw-data-help"><input type="checkbox" checked={consent} disabled={pending || !sources} onChange={event => setConsent(event.currentTarget.checked)} /> Allow this chat to read its saved routine context up to {maxOperations} times until {localDate(expiresAt).replace("T", " ")}. Other actions retain their own permissions.</label>
    </> : sources?.grants.find(grant => grant.id === permission) ? <p className="cw-data-help">Allowed data: {dataScopes(sources.grants.find(grant => grant.id === permission)!).join(", ")}. Permission ends {new Date(sources.grants.find(grant => grant.id === permission)!.expiresAt).toLocaleString()}.</p> : <p className="cw-data-help">The saved grant is no longer available. Select current permission before saving.</p>}
    <p className="cw-data-help">Notifications: {cloud?.notificationPolicy?.delivery ?? saved?.notificationPolicy?.delivery ?? "push"}. Run limits: {cloud?.budget?.maxRunsPerDay ?? saved?.budget?.maxRunsPerDay ?? 1} per day, {cloud?.budget?.maxConcurrentRuns ?? saved?.budget?.maxConcurrentRuns ?? 1} concurrent. These settings are shared with mobile.</p>
  </div>;
}
