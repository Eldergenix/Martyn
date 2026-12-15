import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { CalendarCollection, CalendarEvent } from "../../../../source/shared/calendar";
import { SandSelect } from "../../recovered/ui/sand-floating-primitives";
import { shiftDayKey, zonedInputParts, zonedInputToIso } from "./calendar-model";
import "./calendar-editor.css";

export interface CalendarEventEditorProps {
  event: CalendarEvent | null;
  occurrence?: { start: string; end: string };
  initialDate: Date;
  /** Optional end for a new timed draft; existing events retain their own end. */
  initialEndDate?: Date;
  initialAllDay?: boolean;
  calendars: CalendarCollection[];
  defaultCalendarId?: string;
  busy: boolean;
  error: string | null;
  onSave(input: Omit<CalendarEvent, "id" | "updatedAt">, scope?: "occurrence" | "series"): Promise<void>;
  onDelete?: (scope?: "occurrence" | "series") => Promise<void>;
  onClose(): void;
  onOpenExternal?: (url: string) => Promise<void>;
}

function inputInstant(date: string, time: string, timeZone: string): string {
  const instant = zonedInputToIso(date, time, timeZone);
  if (!instant) throw new Error("Enter a valid date and time. Times skipped by a daylight-saving change cannot be used.");
  return instant;
}

function initialValues(event: CalendarEvent | null, initialDate: Date, initialAllDay: boolean, initialEndDate?: Date) {
  const timeZone = event?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const startInstant = event ? new Date(event.start) : new Date(initialDate);
  const draftEnd = !event && !initialAllDay && initialEndDate
    && Number.isFinite(initialEndDate.getTime()) && initialEndDate.getTime() > startInstant.getTime()
    ? initialEndDate : null;
  const endInstant = event ? new Date(event.end) : draftEnd ? new Date(draftEnd) : new Date(startInstant.getTime() + 3600000);
  const startIso = startInstant.toISOString();
  const endIso = endInstant.toISOString();
  const start = zonedInputParts(startIso, timeZone);
  const end = zonedInputParts(endIso, timeZone);
  return { timeZone, startDate: start.date, startTime: start.time, endDate: event?.allDay ? shiftDayKey(end.date, -1) : !event && initialAllDay ? start.date : end.date, endTime: end.time,
    draftBounds: draftEnd ? { start: startIso, end: endIso } : null };
}

export function CalendarEventEditor({ event, occurrence, initialDate, initialEndDate, initialAllDay = false, calendars, defaultCalendarId, busy, error, onSave, onDelete, onClose, onOpenExternal }: CalendarEventEditorProps) {
  const canEditOccurrence = Boolean(event && event.recurrence !== "none" && occurrence);
  const [scope, setScope] = useState<"occurrence" | "series">(canEditOccurrence ? "occurrence" : "series");
  const editingOccurrence = canEditOccurrence && scope === "occurrence";
  const baseEvent = event && editingOccurrence && occurrence ? { ...event, start: occurrence.start, end: occurrence.end } : event;
  const initial = initialValues(baseEvent, initialDate, initialAllDay, initialEndDate);
  const [title, setTitle] = useState(event?.title ?? "");
  const [calendarId, setCalendarId] = useState(event?.calendarId ?? defaultCalendarId ?? calendars[0]?.id ?? "");
  const [location, setLocation] = useState(event?.location ?? "");
  const [allDay, setAllDay] = useState(event?.allDay ?? initialAllDay);
  const [startDate, setStartDate] = useState(initial.startDate);
  const [startTime, setStartTime] = useState(initial.startTime);
  const [endDate, setEndDate] = useState(initial.endDate);
  const [endTime, setEndTime] = useState(initial.endTime);
  const [timeZone, setTimeZone] = useState(initial.timeZone);
  const [kind, setKind] = useState<CalendarEvent["kind"]>(event?.kind ?? "event");
  const [recurrence, setRecurrence] = useState<CalendarEvent["recurrence"]>(event?.recurrence ?? "none");
  const [initialRepeatUntil] = useState(() => !event?.repeatUntil ? "" : event.repeatUntil.length === 10 ? event.repeatUntil : zonedInputParts(event.repeatUntil, initial.timeZone).date);
  const [repeatUntil, setRepeatUntil] = useState(initialRepeatUntil);
  const [alertMinutes, setAlertMinutes] = useState(event?.alertMinutes == null ? "none" : String(event.alertMinutes));
  const [availability, setAvailability] = useState<CalendarEvent["availability"]>(event?.availability ?? "busy");
  const [attendees, setAttendees] = useState((event?.attendees ?? []).join(", "));
  const [notes, setNotes] = useState(event?.notes ?? "");
  const [url, setUrl] = useState(event?.url ?? "");
  const [localError, setLocalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [confirmation, setConfirmation] = useState<"delete" | "discard" | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const stateRef = useRef({ dirty, busy: busy || submitting, confirmation, onClose });
  stateRef.current = { dirty, busy: busy || submitting, confirmation, onClose };
  const id = useId();
  const disabled = busy || submitting;
  const selectedCalendar = calendars.find(calendar => calendar.id === calendarId);
  const requestClose = () => { if (!disabled) { if (dirty) setConfirmation("discard"); else onClose(); } };

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    titleRef.current?.focus();
    const handleKey = (key: KeyboardEvent) => {
      if (key.defaultPrevented || (key.target instanceof Element && key.target.closest('[data-sand-floating-surface="true"]'))) return;
      const state = stateRef.current;
      if (key.key === "Escape") {
        key.preventDefault(); key.stopPropagation();
        if (state.busy) return;
        if (state.confirmation) setConfirmation(null);
        else if (state.dirty) setConfirmation("discard");
        else state.onClose();
      }
      if ((key.metaKey || key.ctrlKey) && key.key === "Enter") { key.preventDefault(); if (!state.busy && !state.confirmation) formRef.current?.requestSubmit(); }
      if (key.key !== "Tab") return;
      const targets = [...(dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]') ?? [])].filter(node => node.getClientRects().length);
      const first = targets[0]; const last = targets[targets.length - 1];
      if (!first) { key.preventDefault(); dialogRef.current?.focus(); }
      else if (key.shiftKey && (document.activeElement === first || !dialogRef.current?.contains(document.activeElement))) { key.preventDefault(); last.focus(); }
      else if (!key.shiftKey && (document.activeElement === last || !dialogRef.current?.contains(document.activeElement))) { key.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", handleKey, true);
    return () => { document.removeEventListener("keydown", handleKey, true); previous?.focus(); };
  }, []);

  const save = async (submission: FormEvent) => {
    submission.preventDefault();
    if (disabled || confirmation) return;
    setLocalError(null);
    try {
      if (!title.trim()) throw new Error("Give this event a title.");
      if (!calendars.some(calendar => calendar.id === calendarId)) throw new Error("Choose a calendar for this event.");
      try { new Intl.DateTimeFormat("en", { timeZone: timeZone.trim() }).format(); } catch { throw new Error("Enter a valid time zone, such as America/New_York."); }
      if (allDay && endDate < startDate) throw new Error("The end date cannot be before the start date.");
      // Explicit bounded drafts retain the supplied instant during a DST fold,
      // just as unchanged existing events retain their own exact timestamps.
      const timeBasis = baseEvent ?? initial.draftBounds;
      const sameTimeBasis = timeBasis != null && allDay === (baseEvent?.allDay ?? false) && timeZone.trim() === initial.timeZone;
      const start = sameTimeBasis && startDate === initial.startDate && (allDay || startTime === initial.startTime) ? timeBasis!.start : inputInstant(startDate, allDay ? "00:00" : startTime, timeZone.trim());
      const end = sameTimeBasis && endDate === initial.endDate && (allDay || endTime === initial.endTime) ? timeBasis!.end : inputInstant(allDay ? shiftDayKey(endDate, 1) : endDate, allDay ? "00:00" : endTime, timeZone.trim());
      if (Date.parse(end) <= Date.parse(start)) throw new Error("The end must be after the start.");
      if (!editingOccurrence && recurrence !== "none" && repeatUntil && repeatUntil < startDate) throw new Error("The repeat end date cannot be before the event starts.");
      if (url.trim()) { let parsed: URL; try { parsed = new URL(url.trim()); } catch { throw new Error("Enter a full URL, including https://."); } if (!["https:", "http:"].includes(parsed.protocol)) throw new Error("Use an http:// or https:// URL."); }
      const alert = alertMinutes === "none" ? null : Number(alertMinutes);
      if (alert !== null && (!Number.isInteger(alert) || alert < 0)) throw new Error("Enter a valid alert time.");
      setSubmitting(true);
      await onSave({ calendarId, title: title.trim(), start, end, allDay, location: location.trim(), notes, url: url.trim(), kind, timeZone: timeZone.trim(), recurrence: editingOccurrence ? "none" : recurrence, repeatUntil: editingOccurrence || recurrence === "none" ? null : repeatUntil === initialRepeatUntil && event?.repeatUntil ? event.repeatUntil : repeatUntil || null, alertMinutes: alert, availability, attendees: [...new Set(attendees.split(/[,;\n]/).map(value => value.trim()).filter(Boolean))], ...(editingOccurrence ? { excludedDates: [] } : event?.excludedDates ? { excludedDates: event.excludedDates } : {}) }, event?.recurrence !== "none" && event ? scope : undefined);
    } catch (failure) { setLocalError(failure instanceof Error ? failure.message : "The event could not be saved. Your changes are still here."); }
    finally { setSubmitting(false); }
  };

  const remove = async () => {
    if (!onDelete || disabled) return;
    setLocalError(null); setSubmitting(true);
    try { await onDelete(event?.recurrence !== "none" && event ? scope : undefined); }
    catch (failure) { setLocalError(failure instanceof Error ? failure.message : "The event could not be deleted."); }
    finally { setSubmitting(false); }
  };
  const changeScope = (value: "occurrence" | "series") => {
    const selected = event && value === "occurrence" && occurrence ? { ...event, start: occurrence.start, end: occurrence.end } : event;
    const dates = initialValues(selected, initialDate, initialAllDay, initialEndDate);
    setScope(value);
    setStartDate(dates.startDate); setStartTime(dates.startTime);
    setEndDate(dates.endDate); setEndTime(dates.endTime);
    setAllDay(selected?.allDay ?? initialAllDay); setTimeZone(dates.timeZone);
    setLocalError(null);
  };
  const moveStart = (date: string, time: string) => {
    if (allDay) {
      const days = (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86400000;
      if (Number.isFinite(days) && endDate) setEndDate(shiftDayKey(endDate, days));
    } else {
      try {
        const previous = zonedInputToIso(startDate, startTime, timeZone.trim());
        const finish = zonedInputToIso(endDate, endTime, timeZone.trim());
        const next = zonedInputToIso(date, time, timeZone.trim());
        if (previous && finish && next && Date.parse(finish) > Date.parse(previous)) {
          const movedEnd = zonedInputParts(new Date(Date.parse(next) + Date.parse(finish) - Date.parse(previous)).toISOString(), timeZone.trim());
          setEndDate(movedEnd.date); setEndTime(movedEnd.time);
        }
      } catch { /* Keep the user's input; save reports invalid dates or time zones. */ }
    }
    setStartDate(date); setStartTime(time);
  };
  const toggleAllDay = (value: boolean) => {
    setAllDay(value);
    // All-day ends are inclusive in the editor; timed midnight ends are exclusive.
    if (endTime === "00:00" && endDate && (value ? endDate > startDate : true)) setEndDate(shiftDayKey(endDate, value ? -1 : 1));
    else if (!value && startDate === endDate && endTime <= startTime) { setStartTime("09:00"); setEndTime("10:00"); }
  };
  const alertOptions = [{ value: "none", label: "None" }, { value: "0", label: "At time of event" }, { value: "5", label: "5 minutes before" }, { value: "15", label: "15 minutes before" }, { value: "30", label: "30 minutes before" }, { value: "60", label: "1 hour before" }, { value: "120", label: "2 hours before" }, { value: "1440", label: "1 day before" }, { value: "2880", label: "2 days before" }, { value: "10080", label: "1 week before" }];
  if (!alertOptions.some(option => option.value === alertMinutes)) alertOptions.push({ value: alertMinutes, label: `${alertMinutes} minutes before` });

  return <div className="cw-calendar-editor-backdrop" onMouseDown={mouse => { if (mouse.target === mouse.currentTarget) requestClose(); }}>
    <div ref={dialogRef} className="cw-calendar-editor" role="dialog" aria-modal="true" aria-labelledby={`${id}-heading`} aria-describedby={event?.recurrence !== "none" && event ? `${id}-series` : undefined} tabIndex={-1}>
      <form ref={formRef} onSubmit={save} onChange={() => setDirty(true)}>
        <header className="cw-calendar-editor-header"><h2 id={`${id}-heading`}>{event ? "Event Details" : "New Event"}</h2><button type="button" className="cw-calendar-editor-close" aria-label="Close event editor" disabled={disabled} onClick={requestClose}>×</button></header>
        <fieldset disabled={disabled || confirmation !== null} className="cw-calendar-editor-fields">
          <div className="cw-calendar-editor-title-row"><input ref={titleRef} className="cw-calendar-editor-title" aria-label="Event title" placeholder="New Event" value={title} maxLength={500} onChange={change => setTitle(change.target.value)} required /><span className="cw-calendar-editor-color" style={{ background: selectedCalendar?.color ?? "#fa453d" }} aria-hidden="true" /></div>
          <input className="cw-calendar-editor-location" aria-label="Location or video call" placeholder="Add Location or Video Call" value={location} maxLength={2000} onChange={change => setLocation(change.target.value)} />
          {event && event.recurrence !== "none" && <div className="cw-calendar-editor-series">
            {canEditOccurrence && <label className="cw-calendar-editor-row"><span>edit</span><SandSelect<"occurrence" | "series"> ariaLabel="Edit repeating event" value={scope} disabled={disabled || confirmation !== null} portalContainerRef={dialogRef} onValueChange={value => { if (value !== scope) { changeScope(value); setDirty(true); } }} options={[{ value: "occurrence", label: "This event" }, { value: "series", label: "Entire series" }]} /></label>}
            <p id={`${id}-series`}>{editingOccurrence ? "Changes apply only to this event." : "Changes apply to every event in this series."}</p>
          </div>}
          <div className="cw-calendar-editor-group">
            <label className="cw-calendar-editor-row"><span>calendar</span><SandSelect ariaLabel="Calendar" value={calendarId} disabled={disabled || confirmation !== null} portalContainerRef={dialogRef} onValueChange={value => { if (value !== calendarId) { setCalendarId(value); setDirty(true); } }} required options={calendars.map(calendar => ({ value: calendar.id, label: calendar.name }))} /></label>
            <label className="cw-calendar-editor-row"><span>type</span><SandSelect<CalendarEvent["kind"]> ariaLabel="Type" value={kind} disabled={disabled || confirmation !== null} portalContainerRef={dialogRef} onValueChange={value => { if (value !== kind) { setKind(value); setDirty(true); } }} options={(["event", "meeting", "reservation", "booking", "appointment", "reminder"] as const).map(value => ({ value, label: value[0].toUpperCase() + value.slice(1) }))} /></label>
          </div>
          <div className="cw-calendar-editor-group">
            <label className="cw-calendar-editor-row cw-calendar-editor-all-day"><span>all-day</span><input type="checkbox" checked={allDay} onChange={change => toggleAllDay(change.target.checked)} /></label>
            <div className="cw-calendar-editor-row"><label htmlFor={`${id}-start-date`}>starts</label><div className="cw-calendar-editor-date-inputs"><input id={`${id}-start-date`} type="date" aria-label="Start date" value={startDate} onChange={change => moveStart(change.target.value, startTime)} required />{!allDay && <input type="time" aria-label="Start time" value={startTime} onChange={change => moveStart(startDate, change.target.value)} required />}</div></div>
            <div className="cw-calendar-editor-row"><label htmlFor={`${id}-end-date`}>ends</label><div className="cw-calendar-editor-date-inputs"><input id={`${id}-end-date`} type="date" aria-label={allDay ? "Last day of event (inclusive)" : "End date"} value={endDate} min={startDate} onChange={change => setEndDate(change.target.value)} required />{!allDay && <input type="time" aria-label="End time" value={endTime} onChange={change => setEndTime(change.target.value)} required />}</div></div>
            <label className="cw-calendar-editor-row"><span>time zone</span><input aria-describedby={`${id}-timezone-hint`} value={timeZone} placeholder="America/New_York" spellCheck={false} onChange={change => setTimeZone(change.target.value)} required /></label>
            <p id={`${id}-timezone-hint`} className="cw-calendar-editor-help">Dates and times are entered in this time zone.</p>
          </div>
          <div className="cw-calendar-editor-group">
            {!editingOccurrence && <label className="cw-calendar-editor-row"><span>repeat</span><SandSelect<CalendarEvent["recurrence"]> ariaLabel="Repeat" value={recurrence} disabled={disabled || confirmation !== null} portalContainerRef={dialogRef} onValueChange={value => { if (value !== recurrence) { setRecurrence(value); setDirty(true); } }} options={[{ value: "none", label: "Never" }, { value: "daily", label: "Every Day" }, { value: "weekly", label: "Every Week" }, { value: "monthly", label: "Every Month" }, { value: "yearly", label: "Every Year" }]} /></label>}
            {!editingOccurrence && recurrence !== "none" && <label className="cw-calendar-editor-row"><span>end repeat</span><input type="date" aria-label="Repeat through date (leave empty for never)" value={repeatUntil} min={startDate} onChange={change => setRepeatUntil(change.target.value)} title="Leave empty to repeat indefinitely" /></label>}
            <label className="cw-calendar-editor-row"><span>alert</span><SandSelect ariaLabel="Alert" value={alertMinutes} disabled={disabled || confirmation !== null} portalContainerRef={dialogRef} onValueChange={value => { if (value !== alertMinutes) { setAlertMinutes(value); setDirty(true); } }} options={alertOptions} /></label>
            {alertMinutes !== "none" && <p className="cw-calendar-editor-help">Alerts appear while Praxa is open and signed in.</p>}
            <label className="cw-calendar-editor-row"><span>show as</span><SandSelect<CalendarEvent["availability"]> ariaLabel="Show as" value={availability} disabled={disabled || confirmation !== null} portalContainerRef={dialogRef} onValueChange={value => { if (value !== availability) { setAvailability(value); setDirty(true); } }} options={[{ value: "busy", label: "Busy" }, { value: "free", label: "Free" }]} /></label>
          </div>
          <div className="cw-calendar-editor-group"><label className="cw-calendar-editor-row"><span>invitees</span><textarea value={attendees} placeholder="Add names or email addresses" rows={2} onChange={change => setAttendees(change.target.value)} /></label><p className="cw-calendar-editor-help">Separate contacts with commas. Invitations are not sent.</p></div>
          <div className="cw-calendar-editor-group cw-calendar-editor-notes"><label className="cw-calendar-editor-row"><span>notes</span><textarea value={notes} placeholder="Add Notes" rows={3} maxLength={20000} onChange={change => setNotes(change.target.value)} /></label><label className="cw-calendar-editor-row"><span>URL</span><input type="url" value={url} placeholder="Add URL" maxLength={2000} onChange={change => setUrl(change.target.value)} /></label>{url.trim() && onOpenExternal && /^https?:\/\//i.test(url.trim()) && <button className="cw-calendar-editor-open-link" aria-label="Open event link" type="button" onClick={() => { void onOpenExternal(url.trim()).catch(failure => setLocalError(failure instanceof Error ? failure.message : "The link could not be opened.")); }}>Open ↗</button>}</div>
        </fieldset>
        {(localError || error) && <p className="cw-calendar-editor-error" role="alert">{localError || error}</p>}
        {confirmation && <div className="cw-calendar-editor-confirmation" role="alert"><strong>{confirmation === "discard" ? "Discard your changes?" : event && event.recurrence !== "none" && !editingOccurrence ? "Delete this entire series?" : "Delete this event?"}</strong><p>{confirmation === "discard" ? "Your unsaved changes will be lost." : editingOccurrence ? "Only this occurrence will be removed. The rest of the series will stay." : event && event.recurrence !== "none" ? "All occurrences of this event will be removed." : "This event will be removed from your calendar."}</p><div><button type="button" disabled={disabled} onClick={() => setConfirmation(null)}>{confirmation === "discard" ? "Keep" : "Cancel"}</button><button type="button" className="cw-calendar-editor-danger" disabled={disabled} onClick={() => { if (confirmation === "discard") onClose(); else void remove(); }}>{disabled ? "Deleting…" : confirmation === "discard" ? "Discard" : "Delete"}</button></div></div>}
        {!confirmation && <footer className="cw-calendar-editor-footer">{event && onDelete && <button type="button" className="cw-calendar-editor-delete" aria-label={event.recurrence !== "none" && !editingOccurrence ? "Delete event series" : "Delete event"} disabled={disabled} onClick={() => setConfirmation("delete")}>Delete</button>}<span /><button type="button" disabled={disabled} onClick={requestClose}>Cancel</button><button type="submit" className="cw-calendar-editor-save" disabled={disabled || !calendars.length}>{disabled ? "Saving…" : event ? "Done" : "Add"}</button></footer>}
      </form>
    </div>
  </div>;
}
