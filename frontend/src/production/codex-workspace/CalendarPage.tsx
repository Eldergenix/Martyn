import { useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent } from "react";
import { createPortal } from "react-dom";
import type { CalendarBridge, CalendarCollection, CalendarEvent } from "../../../../source/shared/calendar";
import { CursorIcon } from "./CursorIcon";
import { CalendarEventEditor } from "./CalendarEventEditor";
import { addDays, calendarDayKey, expandEvents, exportCalendarIcs, importCalendarIcs, layoutTimedEvents, eventDayKey, zonedInputToIso, shiftDayKey, monthDays, movePeriod, occurrencesForDay, weekDays, type CalendarOccurrence } from "./calendar-model";
import { useCalendar } from "./use-calendar";
import { calendarDayInsights, calendarOpenTimeDraft, type CalendarOpenGap } from "./calendar-insights";
import { PageInsights } from "./PageInsights";
import { ThemeTab, ThemeTabs } from "../../recovered/ui/theme-tabs";
import "./calendar.css";

type View = "day" | "week" | "month" | "year";
const VIEWS: View[] = ["day", "week", "month", "year"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const COLORS = ["#ff453a", "#ff9f0a", "#ffd60a", "#30d158", "#32ade6", "#0a84ff", "#bf5af2"];
const dayLabel = (date: Date) => date.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const eventStartDate = (event: CalendarEvent) => event.allDay ? new Date(`${eventDayKey(new Date(event.start), event.timeZone)}T12:00:00`) : new Date(event.start);
const sameDay = (a: Date, b: Date) => calendarDayKey(a) === calendarDayKey(b);
const eventStyle = (color: string): CSSProperties => ({ "--event-color": color } as CSSProperties);

function insightTime(instant: number, date: Date): string {
  const value = new Date(instant);
  return value.toLocaleString(undefined, { ...(sameDay(value, date) ? {} : { month: "short", day: "numeric", ...(value.getFullYear() === date.getFullYear() ? {} : { year: "numeric" }) }), hour: "numeric", minute: "2-digit", timeZoneName: "short" });
}

function occurrenceTime(event: CalendarOccurrence, date: Date, includeAllDayDates = false): string {
  if (!event.allDay) return `${insightTime(Date.parse(event.occurrenceStart), date)} – ${insightTime(Date.parse(event.occurrenceEnd), date)}`;
  if (!includeAllDayDates) return "All day";
  const first = eventDayKey(new Date(event.occurrenceStart), event.timeZone);
  const last = shiftDayKey(eventDayKey(new Date(event.occurrenceEnd), event.timeZone), -1);
  const label = (key: string) => new Date(`${key}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  return first === last ? `All day · ${label(first)}` : `All day · ${label(first)} – ${label(last)}`;
}

function gapDuration(startMs: number, endMs: number): string {
  const minutes = Math.floor((endMs - startMs) / 60_000);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} hr${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
}

function MiniMonth({ date, selected, onSelect, onMonth, year = false, marked = new Set<string>() }: { date: Date; selected: Date; onSelect(date: Date): void; onMonth?(delta: number): void; year?: boolean; marked?: Set<string> }) {
  const today = new Date();
  return <section className={`calendar-mini ${year ? "calendar-mini--year" : ""}`} aria-label={date.toLocaleDateString(undefined, { month: "long", year: "numeric" })}>
    <header>{onMonth && <button aria-label="Previous mini calendar month" onClick={() => onMonth(-1)}><CursorIcon name="chevron-left" size={14} /></button>}<strong>{date.toLocaleDateString(undefined, { month: "long", ...(year ? {} : { year: "numeric" }) })}</strong>{onMonth && <button aria-label="Next mini calendar month" onClick={() => onMonth(1)}><CursorIcon name="chevron-right" size={14} /></button>}</header>
    <div className="calendar-mini-grid">{WEEKDAYS.map((day, index) => <span className="calendar-mini-weekday" key={index}>{day[0]}</span>)}{monthDays(date).map(day => <button key={calendarDayKey(day)} className={[day.getMonth() !== date.getMonth() ? "outside" : "", sameDay(day, today) ? "today" : "", sameDay(day, selected) ? "selected" : "", marked.has(calendarDayKey(day)) ? "has-events" : ""].join(" ")} aria-label={dayLabel(day)} aria-current={sameDay(day, today) ? "date" : undefined} onClick={() => onSelect(day)}>{day.getDate()}</button>)}</div>
  </section>;
}

export function CalendarPage({ bridge, sidebarContainer, onOpenExternal }: { bridge?: CalendarBridge; sidebarContainer?: HTMLElement | null; onOpenExternal?(url: string): Promise<void> }) {
  const { snapshot, busy, error, refresh, mutate } = useCalendar(bridge);
  const [view, setView] = useState<View>("month"), [date, setDate] = useState(() => new Date()), [miniDate, setMiniDate] = useState(() => new Date());
  const [hidden, setHidden] = useState<Set<string>>(new Set()), [selectedCalendar, setSelectedCalendar] = useState("");
  const [query, setQuery] = useState(""), [searchOpen, setSearchOpen] = useState(false), [localSidebar, setLocalSidebar] = useState(true);
  const [editor, setEditor] = useState<{ event: CalendarEvent | null; date: Date; endDate?: Date; calendarId?: string; allDay?: boolean; occurrence?: { start: string; end: string } } | null>(null);
  const [collection, setCollection] = useState<CalendarCollection | "new" | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null), [localError, setLocalError] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const search = useRef<HTMLInputElement>(null), fileInput = useRef<HTMLInputElement>(null), timeline = useRef<HTMLDivElement>(null), root = useRef<HTMLElement>(null);
  const calendarReveal = useRef<{ dayKey: string; occurrenceKey: string } | null>(null);
  const calendars = snapshot?.calendars ?? [], events = snapshot?.events ?? [];
  const defaultId = calendars.some(c => c.id === selectedCalendar) ? selectedCalendar : calendars[0]?.id ?? "";
  const selectDate = (next: Date) => { setDate(next); setMiniDate(next); };
  const openNew = (day = date, hour = 9, minute = 0) => { if (!snapshot || !defaultId || busy) return; const next = new Date(day); next.setHours(hour, minute, 0, 0); setLocalError(null); setEditor({ event: null, date: next }); };
  const openEvent = (event: CalendarEvent, occurrence?: CalendarOccurrence) => { setLocalError(null); setEditor({ event, date: new Date(occurrence?.occurrenceStart ?? event.start), ...(occurrence && event.recurrence !== "none" ? { occurrence: { start: occurrence.occurrenceStart, end: occurrence.occurrenceEnd } } : {}) }); };
  const safeAction = async (action: () => Promise<unknown>) => { try { setLocalError(null); await action(); } catch (cause) { setLocalError(cause instanceof Error ? cause.message : String(cause)); } };
  const range = useMemo(() => view === "year" ? [new Date(date.getFullYear(), 0, 1), new Date(date.getFullYear() + 1, 0, 1)] : view === "month" ? [monthDays(date)[0], addDays(monthDays(date)[41], 1)] : view === "week" ? [weekDays(date)[0], addDays(weekDays(date)[6], 1)] : [new Date(date.getFullYear(), date.getMonth(), date.getDate()), addDays(date, 1)], [view, date]);
  const visibleEvents = useMemo(() => events.filter(event => !hidden.has(event.calendarId)), [events, hidden]);
  const projection = useMemo(() => { try { return { items: expandEvents(visibleEvents, range[0], range[1]), error: null }; } catch (cause) { return { items: [] as CalendarOccurrence[], error: cause instanceof Error ? cause.message : String(cause) }; } }, [visibleEvents, range]);
  const occurrences = projection.items;
  const matches = useMemo(() => query.trim() ? visibleEvents.filter(event => [event.title, event.location, event.notes, event.kind, ...event.attendees].join(" ").toLowerCase().includes(query.trim().toLowerCase())).sort((a,b) => a.start.localeCompare(b.start)) : [], [query, visibleEvents]);
  const colorFor = (event: CalendarEvent) => calendars.find(c => c.id === event.calendarId)?.color ?? "#0a84ff";
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 60_000); return () => clearInterval(timer); }, []);
  useEffect(() => { if (timeline.current) timeline.current.scrollTop = 8 * 52; }, [view]);
  useEffect(() => { if (searchOpen) search.current?.focus(); }, [searchOpen]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (editor || collection || (event.target instanceof HTMLElement && event.target.closest("input,textarea,select,[contenteditable=true]"))) return;
      if ((event.metaKey || event.ctrlKey) && VIEWS[Number(event.key) - 1]) { event.preventDefault(); setView(VIEWS[Number(event.key) - 1]); }
      else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "n") { event.preventDefault(); openNew(); }
      else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") { event.preventDefault(); setSearchOpen(true); }
      else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "t") { event.preventDefault(); selectDate(new Date()); }
      else if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); selectDate(movePeriod(date, view, event.key === "ArrowLeft" ? -1 : 1)); }
      else if (event.key === "Escape") { setQuery(""); setSearchOpen(false); }
    };
    root.current?.addEventListener("keydown", key);
    const element = root.current;
    return () => element?.removeEventListener("keydown", key);
  });
  const dragStart = (event: DragEvent, occurrence: CalendarOccurrence) => { event.dataTransfer.setData("application/x-praxa-calendar", JSON.stringify({ id: occurrence.id, start: occurrence.occurrenceStart, end: occurrence.occurrenceEnd, expectedUpdatedAt: occurrence.updatedAt })); event.dataTransfer.effectAllowed = "move"; };
  const dropEvent = (event: DragEvent, day: Date, minutes?: number) => {
    event.preventDefault();
    const raw = event.dataTransfer.getData("application/x-praxa-calendar"); if (!raw || busy) return;
    void safeAction(async () => {
      const value = JSON.parse(raw), saved = events.find(item => item.id === value.id); if (!saved) return;
      if (value.expectedUpdatedAt !== saved.updatedAt) throw new Error("This event changed while you were moving it. Try again with the updated event.");
      const old = new Date(value.start), oldEndInstant = new Date(value.end), next = new Date(day);
      if (!Number.isFinite(old.getTime()) || !Number.isFinite(oldEndInstant.getTime()) || oldEndInstant <= old) throw new Error("Invalid event start.");
      let start: string, end: string;
      if (saved.allDay) {
        const oldStart = eventDayKey(new Date(saved.start), saved.timeZone), oldEnd = eventDayKey(new Date(saved.end), saved.timeZone);
        const durationDays = Math.round((Date.parse(oldEnd) - Date.parse(oldStart)) / 86400000);
        start = zonedInputToIso(calendarDayKey(day), "00:00", saved.timeZone)!;
        end = zonedInputToIso(shiftDayKey(calendarDayKey(day), durationDays), "00:00", saved.timeZone)!;
        if (!start || !end) throw new Error("The destination falls in a daylight-saving gap.");
      } else {
        next.setHours(minutes == null ? old.getHours() : Math.floor(minutes / 60), minutes == null ? old.getMinutes() : minutes % 60, 0, 0);
        start = next.toISOString(); end = new Date(next.getTime() + oldEndInstant.getTime() - old.getTime()).toISOString();
      }
      if (saved.recurrence !== "none") await mutate("updateOccurrence", { id: saved.id, expectedUpdatedAt: saved.updatedAt, occurrenceStart: value.start, changes: { start, end } });
      else await mutate("updateEvent", { id: saved.id, expectedUpdatedAt: saved.updatedAt, start, end });
    });
  };
  const chip = (event: CalendarOccurrence, timed = false, style?: CSSProperties) => <button key={event.occurrenceKey} type="button" data-occurrence-key={event.occurrenceKey} draggable={!busy} onDragStart={e => dragStart(e, event)} onClick={e => { e.stopPropagation(); if (view === "day") setDetailId(event.occurrenceKey); else openEvent(events.find(item => item.id === event.id) ?? event, event); }} onDoubleClick={e => { e.stopPropagation(); openEvent(events.find(item => item.id === event.id) ?? event, event); }} title={`${event.title}\n${event.allDay ? "All day" : `${timeLabel(event.occurrenceStart)} – ${timeLabel(event.occurrenceEnd)}`}${event.location ? `\n${event.location}` : ""}`} className={`calendar-event ${event.allDay ? "calendar-event--all-day" : ""} ${timed ? "calendar-event--timed" : ""}`} style={{ ...eventStyle(colorFor(event)), ...style }}><span className="calendar-event-title">{event.title}</span>{timed && <small>{timeLabel(event.occurrenceStart)}{event.location ? ` · ${event.location}` : ""}</small>}{!timed && !event.allDay && <time>{timeLabel(event.occurrenceStart).replace(":00", "")}</time>}{event.recurrence !== "none" && timed && <span className="calendar-repeat" aria-label="Repeating">↻</span>}</button>;
  const importFile = async (file?: File) => {
    if (!file) return;
    await safeAction(async () => { if (file.size > 2_000_000) throw new Error("Choose a calendar file smaller than 2 MB."); const imported = importCalendarIcs(await file.text(), defaultId); await mutate("importEvents", { events: imported }); setNotice(`Imported ${imported.length} ${imported.length === 1 ? "event" : "events"}.`); });
    if (fileInput.current) fileInput.current.value = "";
  };
  const exportFile = () => { const blob = new Blob([exportCalendarIcs(events.filter(event => event.calendarId === defaultId), calendars)], { type: "text/calendar;charset=utf-8" }); const url = URL.createObjectURL(blob), anchor = document.createElement("a"); anchor.href = url; anchor.download = `${calendars.find(c => c.id === defaultId)?.name ?? "Calendar"}.ics`; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); };
  const sidebar = <div className="calendar-sidebar">
    <div className="calendar-sidebar-group"><span>On My Praxa</span><button aria-label="New calendar" title="New calendar" disabled={busy || !snapshot} onClick={() => setCollection("new")}><CursorIcon name="plus" size={14} /></button></div>
    <div className="calendar-collections">{calendars.map(item => <div key={item.id} className="calendar-collection" data-calendar-id={item.id} data-selected={defaultId === item.id} style={eventStyle(item.color)}><input type="checkbox" checked={!hidden.has(item.id)} aria-label={`Show ${item.name}`} onChange={() => setHidden(current => { const next = new Set(current); next.has(item.id) ? next.delete(item.id) : next.add(item.id); return next; })} /><button onClick={() => setSelectedCalendar(item.id)} onDoubleClick={() => setCollection(item)}>{item.name}</button><button className="calendar-collection-edit" aria-label={`Edit ${item.name} calendar`} onClick={() => setCollection(item)}>···</button></div>)}</div>
    <div className="calendar-sidebar-bottom"><MiniMonth date={miniDate} selected={date} onSelect={selectDate} onMonth={delta => setMiniDate(movePeriod(miniDate, "month", delta))} /><div className="calendar-file-actions"><button disabled={!snapshot || busy || !defaultId} onClick={() => fileInput.current?.click()}>Import…</button><button disabled={!snapshot || !defaultId} onClick={exportFile}>Export…</button></div><p>Saved in Praxa · Available to your agents</p></div>
  </div>;
  const days = view === "day" ? [date] : weekDays(date);
  const dayEvents = occurrencesForDay(occurrences, date);
  const detail = dayEvents.find(event => event.occurrenceKey === detailId) ?? dayEvents[0];
  useEffect(() => {
    const reveal = calendarReveal.current;
    if (!reveal || view !== "day" || reveal.dayKey !== calendarDayKey(date) || reveal.occurrenceKey !== detailId) return;
    calendarReveal.current = null;
    const occurrence = occurrencesForDay(occurrences, date).find(event => event.occurrenceKey === reveal.occurrenceKey);
    if (!occurrence) return;
    const startMinute = occurrence.allDay ? 0 : layoutTimedEvents([occurrence], date)[0]?.startMinute ?? 0;
    if (timeline.current) timeline.current.scrollTop = startMinute / 60 * 52;
    const target = Array.from(root.current?.querySelectorAll<HTMLButtonElement>(".calendar-event") ?? [])
      .find(element => element.dataset.occurrenceKey === reveal.occurrenceKey);
    target?.focus({ preventScroll: true });
  }, [view, date, detailId, occurrences]);
  const insights = useMemo(() => calendarDayInsights(occurrences, date, now), [occurrences, date, now]);
  const matchingIds = useMemo(() => new Set(matches.map(event => event.id)), [matches]);
  const insightEvents = insights.events.filter(event => !query.trim() || matchingIds.has(event.id));
  const insightDetail = insightEvents.find(event => event.occurrenceKey === detailId)
    ?? insightEvents.find(event => event.occurrenceKey === detail?.occurrenceKey) ?? insightEvents[0];
  const visibleCalendars = calendars.filter(item => !hidden.has(item.id));
  const displayZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const insightRow = (event: CalendarOccurrence) => <button className="cw-page-insights__row" type="button" key={event.occurrenceKey}
    aria-pressed={insightDetail?.occurrenceKey === event.occurrenceKey} data-selected={insightDetail?.occurrenceKey === event.occurrenceKey || undefined}
    onClick={() => setDetailId(event.occurrenceKey)} title={`${event.title}\n${occurrenceTime(event, date)}`}>
    <span className="cw-page-insights__row-title"><span aria-hidden="true" style={{ color: colorFor(event) }}>●</span> {event.title}</span>
    <span className="cw-page-insights__row-detail">{occurrenceTime(event, date)}{event.location ? ` · ${event.location}` : ""}</span>
  </button>;
  const insightError = localError ?? error ?? projection.error;
  const showOnCalendar = (event: CalendarOccurrence) => {
    calendarReveal.current = { dayKey: calendarDayKey(date), occurrenceKey: event.occurrenceKey };
    setDetailId(event.occurrenceKey);
    setView("day");
    // Keep the day being inspected, including the later day of an overnight event.
    selectDate(new Date(date));
  };
  const gapLabel = (gap: CalendarOpenGap) => `${gap.startMs === insights.fromMs && insights.isToday ? "Now" : insightTime(gap.startMs, date)} – ${gap.endMs === insights.dayEndMs ? "Midnight, end of day" : insightTime(gap.endMs, date)}`;
  const openGap = (gap: CalendarOpenGap) => {
    if (!snapshot || busy || insightError != null || query.trim()) return;
    const calendarId = visibleCalendars.find(item => item.id === defaultId)?.id ?? visibleCalendars[0]?.id;
    if (!calendarId) return;
    const currentTime = new Date();
    const draft = calendarOpenTimeDraft(calendarDayInsights(occurrences, date, currentTime), gap);
    setNow(currentTime);
    if (!draft) { setNotice("This open time has changed. Choose another gap from the updated schedule."); return; }
    setLocalError(null);
    setEditor({ event: null, date: new Date(draft.startMs), endDate: new Date(draft.endMs), calendarId });
  };
  const insightsContent = <>
    <section className="cw-page-insights__section"><h2 className="cw-page-insights__heading">{dayLabel(date)}</h2>
      <p className="cw-page-insights__caption">{displayZone}{snapshot ? ` · ${visibleCalendars.length} visible ${visibleCalendars.length === 1 ? "calendar" : "calendars"}` : ""}</p>
      <p className="cw-page-insights__caption">Calculated from {error != null && snapshot ? "the last received" : "visible"} calendar events.</p>
    </section>
    {!bridge ? null
      : !snapshot && error == null ? <p className="cw-page-insights__empty" role="status" aria-busy="true">Loading calendar schedule…</p>
        : <>
          {insightError != null ? <div className="cw-page-insights__actions"><button type="button" disabled={busy} onClick={() => { setLocalError(null); void refresh(); }}>Retry</button></div> : null}
          {snapshot && projection.error == null ? <>
            {calendars.length === 0 ? <section className="cw-page-insights__section"><p className="cw-page-insights__empty">No calendars yet.</p><div className="cw-page-insights__actions"><button type="button" disabled={busy} onClick={() => setCollection("new")}>Create a calendar</button></div></section>
              : visibleCalendars.length === 0 ? <section className="cw-page-insights__section"><p className="cw-page-insights__empty">All calendars are hidden.</p><div className="cw-page-insights__actions"><button type="button" onClick={() => setHidden(new Set())}>Show all calendars</button></div></section>
                : <>
                  {insightError == null && !query.trim() && !insights.isPast ? <>
                    {insights.ongoing.length > 0 ? <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">Scheduled now</h3><div className="cw-page-insights__list">{insights.ongoing.map(insightRow)}</div></section> : null}
                    {insights.next ? <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">{insights.isToday ? "Next on calendar" : "First timed event"}</h3>{insightRow(insights.next)}</section>
                      : insights.isToday && insights.events.length > 0 ? <p className="cw-page-insights__caption">No more timed events scheduled today.</p> : null}
                    {insights.allDayBusy.length > 0 ? <p className="cw-page-insights__caption">{insights.allDayBusy.length} all-day {insights.allDayBusy.length === 1 ? "event marks" : "events mark"} this date busy.</p>
                      : <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">{insights.isToday ? "Open time remaining" : "Open time"}</h3><p className="cw-page-insights__caption">At least 30 minutes without a visible busy event, through midnight. Choose a gap to draft an event of up to one hour.</p>
                        {insights.gaps.length > 0 ? <ul className="cw-page-insights__list">{insights.gaps.map(gap => <li key={`${gap.startMs}:${gap.endMs}`}><button className="cw-page-insights__row" type="button" disabled={busy || calendarOpenTimeDraft(insights, gap) == null} aria-label={`Create event in open time: ${gapLabel(gap)}`} onClick={() => openGap(gap)}><span className="cw-page-insights__row-title">{gapLabel(gap)}</span><span className="cw-page-insights__row-detail">{gapDuration(gap.startMs, gap.endMs)} · Create event</span></button></li>)}</ul> : <p className="cw-page-insights__empty">No gaps of 30 minutes remain in this day.</p>}
                      </section>}
                  </> : null}
                  {insightError == null && !query.trim() && insights.overlappingBusy.length > 0 ? <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">Overlapping busy events</h3><div className="cw-page-insights__list">{insights.overlappingBusy.map(block => <div key={JSON.stringify([block.startMs, block.endMs, block.events.map(event => event.occurrenceKey)])}><p className="cw-page-insights__caption">{insightTime(block.startMs, date)} – {insightTime(block.endMs, date)} · {block.events.length} events</p>{block.events.map(insightRow)}</div>)}</div></section> : null}
                  <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">{query.trim() ? "Matching events on this day" : "Events on this day"} · {insightEvents.length}</h3>
                    {insightEvents.length > 0 ? <div className="cw-page-insights__list">{insightEvents.map(insightRow)}</div> : <><p className="cw-page-insights__empty">{query.trim() ? "No events on this date match your search." : "No visible events on this date."}</p><div className="cw-page-insights__actions"><button type="button" disabled={!query.trim() && (busy || !defaultId)} onClick={() => query.trim() ? setQuery("") : openNew()}>{query.trim() ? "Clear search" : "Create event"}</button></div></>}
                  </section>
                  {insightDetail ? <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">{insightDetail.title}</h3>
                    <dl className="cw-page-insights__detail-list"><dt>When</dt><dd>{occurrenceTime(insightDetail, date, true)}</dd><dt>Calendar</dt><dd>{calendars.find(item => item.id === insightDetail.calendarId)?.name ?? "Calendar"}</dd><dt>Type</dt><dd>{insightDetail.kind}</dd><dt>Availability</dt><dd>{insightDetail.availability === "busy" ? "Busy" : "Free"}</dd>
                      {insightDetail.timeZone !== displayZone ? <><dt>Event time zone</dt><dd>{insightDetail.timeZone}</dd></> : null}
                      {insightDetail.recurrence !== "none" ? <><dt>Repeats</dt><dd>{insightDetail.recurrence}</dd></> : null}
                      {insightDetail.alertMinutes != null ? <><dt>Alert</dt><dd>{insightDetail.alertMinutes === 0 ? "At event start" : `${insightDetail.alertMinutes} minutes before start`}</dd></> : null}
                      {insightDetail.location ? <><dt>Location</dt><dd>{insightDetail.location}</dd></> : null}
                      {insightDetail.attendees.length > 0 ? <><dt>Attendees</dt><dd>{insightDetail.attendees.join(", ")}</dd></> : null}
                    </dl>{insightDetail.notes ? <p className="cw-page-insights__notes calendar-detail-notes">{insightDetail.notes}</p> : null}
                    <div className="cw-page-insights__actions"><button type="button" onClick={() => showOnCalendar(insightDetail)}>Show on calendar</button><button type="button" disabled={busy} onClick={() => openEvent(events.find(event => event.id === insightDetail.id) ?? insightDetail, insightDetail)}>Open event</button>
                      {insightDetail.url ? <button type="button" disabled={!onOpenExternal} onClick={() => void safeAction(async () => { await onOpenExternal?.(insightDetail.url); })}>Open event link <CursorIcon name="arrow-up-right" size={13} /></button> : null}
                    </div>
                  </section> : null}
                </>}
          </> : null}
        </>}
  </>;
  return <main className="calendar-page" ref={root} tabIndex={-1} aria-label="Calendar">
    <PageInsights pageId="calendar" title="Schedule" subtitle={date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}
      status={!bridge || insightError != null ? "error" : snapshot ? "ready" : "loading"}
      error={insightError ?? (!bridge ? "Open Calendar in the updated Praxa desktop runtime to load and save events." : null)}>{insightsContent}</PageInsights>
    {sidebarContainer ? createPortal(sidebar, sidebarContainer) : localSidebar && <aside className="calendar-local-sidebar">{sidebar}</aside>}
    <section className="calendar-main">
      <div className="calendar-toolbar"><div className="calendar-toolbar-left">{!sidebarContainer && <button aria-label="Toggle calendars" aria-expanded={localSidebar} onClick={() => setLocalSidebar(!localSidebar)}><CursorIcon name="sidebar" size={18} /></button>}<button title="Create event (⌘N)" aria-label="Create event" disabled={busy || !snapshot || !defaultId} onClick={() => openNew()}><CursorIcon name="plus" size={21} /></button></div><ThemeTabs className="calendar-view-switch" density="compact" role="group" aria-label="Calendar view">{VIEWS.map(item => <ThemeTab key={item} role="button" aria-pressed={view === item} onClick={() => setView(item)}>{item[0].toUpperCase() + item.slice(1)}</ThemeTab>)}</ThemeTabs><div className="calendar-toolbar-right">{searchOpen ? <div className="calendar-search"><CursorIcon name="search" size={14} /><input ref={search} type="search" aria-label="Search calendar events" placeholder="Search" value={query} onChange={e => setQuery(e.target.value)} /><button aria-label="Close search" onClick={() => { setQuery(""); setSearchOpen(false); }}>×</button></div> : <button aria-label="Search calendar events" title="Search (⌘F)" onClick={() => setSearchOpen(true)}><CursorIcon name="search" size={19} /></button>}</div></div>
      <header className="calendar-period"><div><h1>{view === "year" ? date.getFullYear() : <><strong>{date.toLocaleDateString(undefined, { month: "long", ...(view === "day" ? { day: "numeric" } : {}) })}{view === "day" ? "," : ""}</strong> {date.getFullYear()}</>}</h1>{view === "day" && <p>{date.toLocaleDateString(undefined, { weekday: "long" })}</p>}</div><div className="calendar-period-nav"><button aria-label={`Previous ${view}`} onClick={() => selectDate(movePeriod(date, view, -1))}><CursorIcon name="chevron-left" size={17} /></button><button onClick={() => selectDate(new Date())} title="Today (⌘T)">Today</button><button aria-label={`Next ${view}`} onClick={() => selectDate(movePeriod(date, view, 1))}><CursorIcon name="chevron-right" size={17} /></button></div></header>
      {(error || localError || projection.error || !bridge) && <div className="calendar-message calendar-message--error" role="alert">{localError || error || projection.error || "Open Calendar in the updated Praxa desktop runtime to load and save events."}<button onClick={() => { setLocalError(null); void refresh(); }}>Retry</button></div>}
      {notice && <div className="calendar-message" role="status">{notice}<button aria-label="Dismiss notification" onClick={() => setNotice(null)}>×</button></div>}
      {!snapshot && bridge && !error && <div className="calendar-loading" role="status">Loading calendars…</div>}
      {query.trim() ? <div className="calendar-search-results"><h2>{matches.length} {matches.length === 1 ? "result" : "results"}</h2>{matches.map(event => <button key={event.id} onClick={() => { selectDate(eventStartDate(event)); openEvent(event); }}><span className="calendar-result-dot" style={{ background: colorFor(event) }} /><span><strong>{event.title}</strong><small>{dayLabel(eventStartDate(event))} · {event.allDay ? "All day" : timeLabel(event.start)}{event.recurrence !== "none" ? ` · Repeats ${event.recurrence}` : ""}</small>{event.location && <small>{event.location}</small>}</span></button>)}{!matches.length && <p>No matching events.</p>}</div>
      : view === "month" ? <div className="calendar-month"><div className="calendar-weekdays">{WEEKDAYS.map((day, i) => <span key={day} className={i === 0 || i === 6 ? "weekend" : ""}>{day}</span>)}</div><div className="calendar-month-grid">{monthDays(date).map(day => { const items = occurrencesForDay(occurrences, day).sort((a,b) => Number(b.allDay) - Number(a.allDay)); return <div key={calendarDayKey(day)} className={`calendar-day ${[0,6].includes(day.getDay()) ? "weekend" : ""} ${day.getMonth() !== date.getMonth() ? "outside" : ""} ${sameDay(day, date) ? "selected" : ""}`} onClick={() => selectDate(day)} onDoubleClick={() => openNew(day)} onDragOver={e => { if (e.dataTransfer.types.includes("application/x-praxa-calendar")) e.preventDefault(); }} onDrop={e => dropEvent(e, day)}><button className={`calendar-date-number ${sameDay(day, now) ? "today" : ""}`} aria-label={dayLabel(day)} aria-current={sameDay(day, now) ? "date" : undefined} onDoubleClick={e => { e.stopPropagation(); selectDate(day); setView("day"); }}>{day.getDate() === 1 ? day.toLocaleDateString(undefined, { month: "short", day: "numeric" }) : day.getDate()}</button><div className="calendar-day-events">{items.map(item => chip(item))}</div></div>; })}</div></div>
      : view === "year" ? <div className="calendar-year">{Array.from({ length: 12 }, (_, index) => { const month = new Date(date.getFullYear(), index, 1); const marked = new Set(monthDays(month).filter(day => occurrencesForDay(occurrences, day).length).map(calendarDayKey)); return <MiniMonth key={index} date={month} selected={date} year marked={marked} onSelect={next => { selectDate(next); setView("month"); }} />; })}</div>
      : <div className={`calendar-time-view ${view === "day" ? "calendar-time-view--day" : ""}`}><div className="calendar-time-header" style={{ "--day-count": days.length } as CSSProperties}><span className="calendar-zone" title={Intl.DateTimeFormat().resolvedOptions().timeZone}>{new Intl.DateTimeFormat(undefined, { timeZoneName: "short" }).formatToParts(now).find(p => p.type === "timeZoneName")?.value}</span>{days.map(day => <button key={calendarDayKey(day)} className={[0,6].includes(day.getDay()) ? "weekend" : ""} onClick={() => { selectDate(day); setView("day"); }}>{WEEKDAYS[day.getDay()]} <span className={sameDay(day, now) ? "today" : ""}>{day.getDate()}</span></button>)}</div><div className="calendar-all-day" style={{ "--day-count": days.length } as CSSProperties}><span>all-day</span>{days.map(day => <div key={calendarDayKey(day)} onDoubleClick={() => { const next = new Date(day); next.setHours(0,0,0,0); if (snapshot && defaultId && !busy) setEditor({ event: null, date: next, allDay: true }); }}>{occurrencesForDay(occurrences, day).filter(event => event.allDay).map(item => chip(item))}</div>)}</div><div className="calendar-time-scroll" ref={timeline}><div className="calendar-time-grid" style={{ "--day-count": days.length } as CSSProperties}><div className="calendar-hour-labels">{Array.from({ length:24 }, (_, hour) => <span key={hour} style={{ top: hour * 52 }}>{hour === 0 ? "12 AM" : hour === 12 ? "Noon" : `${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"}`}</span>)}</div>{days.map(day => { const timed = occurrencesForDay(occurrences, day).filter(item => !item.allDay); const positioned = layoutTimedEvents(timed, day); return <div key={calendarDayKey(day)} className={`calendar-time-column ${[0,6].includes(day.getDay()) ? "weekend" : ""}`} onDoubleClick={e => { if ((e.target as HTMLElement).closest(".calendar-event")) return; const mins = Math.min(1425, Math.max(0, Math.floor((e.clientY - e.currentTarget.getBoundingClientRect().top) / 52 * 4) * 15)); openNew(day, Math.floor(mins / 60), mins % 60); }} onDragOver={e => { if (e.dataTransfer.types.includes("application/x-praxa-calendar")) e.preventDefault(); }} onDrop={e => dropEvent(e, day, Math.min(1425, Math.max(0, Math.floor((e.clientY - e.currentTarget.getBoundingClientRect().top) / 52 * 4) * 15)))}>{positioned.map(({ event, startMinute, endMinute, column, columns }) => chip(event, true, { top: startMinute / 60 * 52, height: Math.max(18, (endMinute - startMinute) / 60 * 52), left: `calc(${column / columns * 100}% + 2px)`, width: `calc(${100 / columns}% - 4px)` }))}{sameDay(day, now) && <div className="calendar-now-line" style={{ top: (now.getHours() + now.getMinutes() / 60) * 52 }}><span /></div>}</div>; })}</div></div>{view === "day" && <aside className="calendar-day-detail"><MiniMonth date={date} selected={date} onSelect={selectDate} />{dayEvents.length > 1 && <nav className="calendar-day-agenda" aria-label="Events on this day">{dayEvents.map(item => <button key={item.occurrenceKey} aria-pressed={detail?.occurrenceKey === item.occurrenceKey} onClick={() => setDetailId(item.occurrenceKey)}><span style={{ background: colorFor(item) }} />{item.title}<time>{item.allDay ? "all-day" : timeLabel(item.occurrenceStart)}</time></button>)}</nav>}{detail ? <div className="calendar-detail-content"><section><header><h2>{detail.title}</h2><span style={{ color: colorFor(detail) }}>● {calendars.find(item => item.id === detail.calendarId)?.name}</span></header>{detail.location && <p>{detail.location}</p>}</section><section><strong>{dayLabel(date)}</strong><p>{detail.allDay ? "All-day" : `${timeLabel(detail.occurrenceStart)} – ${timeLabel(detail.occurrenceEnd)}`}</p>{detail.recurrence !== "none" && <p>Repeats {detail.recurrence}</p>}{detail.alertMinutes !== null && <p>{detail.alertMinutes === 0 ? "Alert at time of event" : `Alert ${detail.alertMinutes} minutes before start`}</p>}</section>{detail.attendees.length > 0 && <section>{detail.attendees.join(", ")}</section>}{detail.notes && <section className="calendar-detail-notes">{detail.notes}</section>}{detail.url && <section><button aria-label="Open event link" className="calendar-detail-link" disabled={!onOpenExternal} onClick={() => void safeAction(async () => { await onOpenExternal?.(detail.url); })}>Open ↗</button></section>}<button aria-label="Edit event" className="calendar-detail-edit" onClick={() => openEvent(events.find(event => event.id === detail.id) ?? detail, detail)}>Edit</button></div> : <p className="calendar-day-empty">No events</p>}</aside>}</div>}
    </section>
    <input ref={fileInput} hidden type="file" accept=".ics,text/calendar" onChange={e => void importFile(e.target.files?.[0])} />
    {editor && <CalendarEventEditor key={`${editor.event?.id ?? "new"}:${editor.occurrence?.start ?? editor.date.toISOString()}:${editor.endDate?.toISOString() ?? ""}`} occurrence={editor.occurrence} initialAllDay={editor.allDay} event={editor.event} initialDate={editor.date} initialEndDate={editor.endDate} calendars={calendars} defaultCalendarId={editor.calendarId ?? defaultId} busy={busy} error={localError} onClose={() => { if (!busy) setEditor(null); }} onOpenExternal={onOpenExternal} onSave={async (input, scope) => { try { setLocalError(null); if (editor.event && editor.occurrence && scope === "occurrence") await mutate("updateOccurrence", { id: editor.event.id, expectedUpdatedAt: editor.event.updatedAt, occurrenceStart: editor.occurrence.start, changes: input }); else await mutate(editor.event ? "updateEvent" : "createEvent", { ...input, ...(editor.event ? { id: editor.event.id, expectedUpdatedAt: editor.event.updatedAt } : {}) }); setEditor(null); } catch (cause) { setLocalError(cause instanceof Error ? cause.message : String(cause)); throw cause; } }} onDelete={editor.event ? async scope => { try { await mutate(editor.occurrence && scope === "occurrence" ? "deleteOccurrence" : "deleteEvent", { id: editor.event!.id, expectedUpdatedAt: editor.event!.updatedAt, ...(editor.occurrence && scope === "occurrence" ? { occurrenceStart: editor.occurrence.start } : {}) }); setEditor(null); } catch (cause) { setLocalError(cause instanceof Error ? cause.message : String(cause)); throw cause; } } : undefined} />}
    {collection && <CalendarCollectionEditor collection={collection} busy={busy} error={localError} onClose={() => setCollection(null)} onSave={async (name, color) => { await safeAction(async () => { await mutate(collection === "new" ? "createCalendar" : "updateCalendar", { name, color, ...(collection === "new" ? {} : { id: collection.id }) }); setCollection(null); }); }} onDelete={collection === "new" ? undefined : async () => { await safeAction(async () => { await mutate("deleteCalendar", { id: collection.id }); setCollection(null); }); }} />}
  </main>;
}

function CalendarCollectionEditor({ collection, busy, error, onSave, onDelete, onClose }: { collection: CalendarCollection | "new"; busy: boolean; error: string | null; onSave(name:string, color:string): Promise<void>; onDelete?:()=>Promise<void>; onClose():void }) {
  const [name, setName] = useState(collection === "new" ? "" : collection.name), [color, setColor] = useState(collection === "new" ? COLORS[5] : collection.color), [deleting, setDeleting] = useState(false);
  const dialog = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const trap = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const focusable = Array.from(dialog.current?.querySelectorAll<HTMLElement>("button:not(:disabled),input:not(:disabled)") ?? []);
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    const element = dialog.current; element?.addEventListener("keydown", trap);
    return () => { element?.removeEventListener("keydown", trap); previous?.focus(); };
  }, []);
  return <div className="calendar-dialog-backdrop" onClick={e => { if (e.target === e.currentTarget && !busy) onClose(); }}><form ref={dialog} className="calendar-collection-dialog" role="dialog" aria-modal="true" aria-labelledby="calendar-collection-title" onKeyDown={e => { if (e.key === "Escape" && !busy) { e.stopPropagation(); onClose(); } }} onSubmit={e => { e.preventDefault(); void onSave(name.trim(), color); }}><h2 id="calendar-collection-title">{collection === "new" ? "New Calendar" : "Calendar Info"}</h2><label>Name<input autoFocus required maxLength={100} value={name} onChange={e => setName(e.target.value)} /></label><fieldset><legend>Color</legend>{COLORS.map(value => <button type="button" key={value} aria-label={value} aria-pressed={color === value} style={{ background: value }} onClick={() => setColor(value)}>{color === value ? "✓" : ""}</button>)}<input type="color" aria-label="Custom calendar color" value={color} onChange={e => setColor(e.target.value)} /></fieldset>{error && <p role="alert">{error}</p>}{deleting && <p>Delete this calendar and all its events? This cannot be undone.</p>}<footer>{onDelete && <button aria-label="Delete calendar and all its events" type="button" disabled={busy} className="calendar-delete" onClick={() => deleting ? void onDelete() : setDeleting(true)}>{deleting ? "Delete" : "Delete…"}</button>}<button type="button" disabled={busy} onClick={onClose}>Cancel</button><button disabled={busy || !name.trim()} type="submit">{busy ? "Saving…" : "Done"}</button></footer></form></div>;
}
