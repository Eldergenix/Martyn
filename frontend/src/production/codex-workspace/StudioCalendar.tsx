import { useId, useMemo, useState } from "react";
import type { StudioAsset, StudioConnection, StudioDraft } from "../../../../source/shared/content-studio";
import { ThemeTab, ThemeTabs } from "../../recovered/ui/theme-tabs";
import { SandSelect } from "../../recovered/ui/sand-floating-primitives";
import { CursorIcon } from "./CursorIcon";
import { addCalendarDays, calendarDayKey as dayKey, localCalendarDay as localDay, moveCalendarMonth, parseCalendarDay, startCalendarWeek } from "./studio-calendar-dates";
import "./studio-calendar.css";

export interface StudioCalendarProps {
  drafts: readonly StudioDraft[];
  assets: readonly StudioAsset[];
  connections: readonly StudioConnection[];
  disabled?: boolean;
  onOpenDraft(draft: StudioDraft): void;
  onNewDraft(date?: Date): void;
}

type CalendarView = "month" | "week" | "agenda";
type StatusFilter = "all" | "attention" | StudioDraft["status"];
const STATUS_LABELS: Record<StudioDraft["status"], string> = {
  draft: "Draft", approved: "Approved", scheduled: "Scheduled", publishing: "Publishing",
  published: "Published", failed: "Failed", outcome_unknown: "Needs attention",
};
const VIEWS: { id: CalendarView; label: string }[] = [
  { id: "month", label: "Month" }, { id: "week", label: "Week" }, { id: "agenda", label: "Agenda" },
];

function postDate(draft: StudioDraft): number | null {
  const timestamp = draft.publication?.publishedAt ?? draft.scheduledAt;
  return timestamp != null && Number.isFinite(timestamp) && !Number.isNaN(new Date(timestamp).getTime()) ? timestamp : null;
}
function captionFor(draft: StudioDraft): string { return draft.caption.trim() || "Untitled post"; }
function clockLabel(timestamp: number): string { return new Date(timestamp).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }); }
function fullDateLabel(date: Date): string { return date.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" }); }
function needsAttention(draft: StudioDraft): boolean { return draft.status === "failed" || draft.status === "outcome_unknown"; }
function imageUrl(asset: StudioAsset | undefined): string | undefined {
  if (asset?.kind !== "image") return undefined;
  try {
    const url = new URL(asset.url);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}
function queueHint(draft: StudioDraft): string {
  if (draft.status === "outcome_unknown") return "Review the publishing outcome before trying again.";
  if (draft.status === "failed") return "Open this post to review the publishing error.";
  if (draft.status === "approved") return "Approved, with no scheduled date.";
  if (draft.status === "published") return "Published date unavailable.";
  if (draft.status === "publishing") return "Publishing; a date is not available yet.";
  if (draft.status === "scheduled") return "Scheduled date unavailable. Open to review.";
  return "Review the content, choose an account, then schedule.";
}

function PostRow({ draft, asset, connection, disabled, onOpen, dated }: {
  draft: StudioDraft; asset: StudioAsset | undefined; connection: StudioConnection | undefined;
  disabled: boolean; onOpen(draft: StudioDraft): void; dated: boolean;
}) {
  const date = postDate(draft);
  const preview = imageUrl(asset);
  const accountLabel = connection?.label || (draft.connectionId ? "Account unavailable" : "Choose an account");
  return <button type="button" className="cw-studio-calendar-post-row" disabled={disabled} onClick={() => onOpen(draft)}>
    <span className="cw-studio-calendar-thumbnail" aria-hidden="true">
      <CursorIcon name={asset?.kind === "video" ? "play" : asset?.kind === "image" ? "image" : "file-text"} size={18} />
      {preview && <img src={preview} alt="" loading="lazy" referrerPolicy="no-referrer" onError={event => { event.currentTarget.style.display = "none"; }} />}
    </span>
    <span className="cw-studio-calendar-post-copy">
      <span className="cw-studio-calendar-post-meta">
        <span className="cw-studio-status" data-status={draft.status}>{STATUS_LABELS[draft.status]}</span>
        {dated && date != null && <time dateTime={new Date(date).toISOString()}>{clockLabel(date)}</time>}
      </span>
      <strong>{captionFor(draft)}</strong>
      <small>{accountLabel}{asset ? ` · ${asset.kind === "video" ? "Video" : asset.kind === "image" ? "Image" : "Audio"}${draft.assetIds.length > 1 ? ` +${draft.assetIds.length - 1}` : ""}` : draft.assetIds.length ? " · Media unavailable" : " · Text post"}</small>
      {!dated && <span className="cw-studio-calendar-post-hint">{queueHint(draft)}</span>}
    </span>
    <CursorIcon name="chevron-right" size={13} />
  </button>;
}

/** Dated posts use the device's local time zone. Opening a date only prepares a draft. */
export function StudioCalendar({ drafts, assets, connections, disabled = false, onOpenDraft, onNewDraft }: StudioCalendarProps) {
  const [selectedDate, setSelectedDate] = useState(() => localDay(new Date()));
  const [view, setView] = useState<CalendarView>("month");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [accountFilter, setAccountFilter] = useState("all");
  const periodHeadingId = useId();
  const dayHeadingId = useId();
  const queueHeadingId = useId();
  const today = new Date();
  const todayKey = dayKey(today);
  const selectedKey = dayKey(selectedDate);
  const visibleMonth = new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1, 12);
  const monthLabel = selectedDate.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const weekStart = startCalendarWeek(selectedDate);
  const weekEnd = addCalendarDays(weekStart, 6);
  const periodLabel = view === "week"
    ? `${weekStart.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(weekStart.getFullYear() !== weekEnd.getFullYear() ? { year: "numeric" as const } : {}) })} – ${weekEnd.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`
    : monthLabel;
  const periodStart = view === "week" ? weekStart : visibleMonth;
  const periodEnd = view === "week" ? addCalendarDays(weekStart, 7) : new Date(selectedDate.getFullYear(), selectedDate.getMonth() + 1, 1, 12);
  const inPeriod = (timestamp: number) => { const date = localDay(new Date(timestamp)); return date >= periodStart && date < periodEnd; };
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone.replaceAll("_", " ");
  const assetById = useMemo(() => new Map(assets.map(asset => [asset.id, asset])), [assets]);
  const connectionById = useMemo(() => new Map(connections.map(connection => [connection.id, connection])), [connections]);
  const accountOptions = useMemo(() => {
    const options = connections.map(connection => ({ id: connection.id, label: `${connection.label} · ${connection.platform === "x" ? "X" : "Instagram"}` }));
    for (const id of new Set(drafts.map(draft => draft.connectionId))) {
      if (!connectionById.has(id)) options.push({ id, label: id ? `Unavailable account (${id.slice(-6)})` : "No account selected" });
    }
    return options;
  }, [connections, drafts, connectionById]);
  const search = query.trim().toLocaleLowerCase();
  const hasFilters = Boolean(search || statusFilter !== "all" || accountFilter !== "all");
  const visibleDrafts = useMemo(() => drafts.filter(draft => {
    const connection = connectionById.get(draft.connectionId);
    const matchesStatus = statusFilter === "all" || (statusFilter === "attention" ? needsAttention(draft) : draft.status === statusFilter);
    const matchesAccount = accountFilter === "all" || `connection:${draft.connectionId}` === accountFilter;
    const searchable = [draft.caption, connection?.label, connection?.platform, ...draft.assetIds.map(id => assetById.get(id)?.name)].filter(Boolean).join(" ").toLocaleLowerCase();
    return matchesStatus && matchesAccount && (!search || searchable.includes(search));
  }), [drafts, statusFilter, accountFilter, search, connectionById, assetById]);
  const { byDay, unscheduled } = useMemo(() => {
    const grouped = new Map<string, StudioDraft[]>();
    const waiting: StudioDraft[] = [];
    for (const draft of visibleDrafts) {
      const timestamp = postDate(draft);
      if (timestamp == null) { waiting.push(draft); continue; }
      const key = dayKey(new Date(timestamp));
      const group = grouped.get(key) ?? [];
      group.push(draft); grouped.set(key, group);
    }
    for (const group of grouped.values()) group.sort((a, b) => (postDate(a) ?? 0) - (postDate(b) ?? 0));
    waiting.sort((a, b) => Number(needsAttention(b)) - Number(needsAttention(a)) || b.updatedAt - a.updatedAt);
    return { byDay: grouped, unscheduled: waiting };
  }, [visibleDrafts]);
  const totalInPeriod = drafts.filter(draft => { const date = postDate(draft); return date != null && inPeriod(date); }).length;
  const visibleInPeriod = visibleDrafts.filter(draft => { const date = postDate(draft); return date != null && inPeriod(date); }).length;
  const totalUnscheduled = drafts.filter(draft => postDate(draft) == null).length;
  const firstWeekday = (visibleMonth.getDay() + 6) % 7;
  const daysInMonth = new Date(selectedDate.getFullYear(), selectedDate.getMonth() + 1, 0, 12).getDate();
  const weekCount = Math.ceil((firstWeekday + daysInMonth) / 7);
  const monthDays = Array.from({ length: weekCount * 7 }, (_, index) => addCalendarDays(visibleMonth, index - firstWeekday));
  const weekDays = Array.from({ length: 7 }, (_, index) => addCalendarDays(weekStart, index));
  const agendaDays = Array.from({ length: daysInMonth }, (_, index) => addCalendarDays(visibleMonth, index)).filter(date => byDay.has(dayKey(date)));
  const selectedPosts = byDay.get(selectedKey) ?? [];
  const clearFilters = () => { setQuery(""); setStatusFilter("all"); setAccountFilter("all"); };
  const selectDay = (date: Date) => setSelectedDate(localDay(date));
  const movePeriod = (offset: number) => selectDay(view === "week" ? addCalendarDays(selectedDate, offset * 7) : moveCalendarMonth(selectedDate, offset));
  const renderPost = (draft: StudioDraft, dated: boolean) => <PostRow key={draft.id} draft={draft} asset={draft.assetIds.map(id => assetById.get(id)).find(Boolean)} connection={connectionById.get(draft.connectionId)} disabled={disabled} onOpen={onOpenDraft} dated={dated} />;
  const renderEvent = (draft: StudioDraft, detailed = false) => {
    const timestamp = postDate(draft);
    const account = connectionById.get(draft.connectionId);
    return <button type="button" className={`cw-studio-calendar-event${detailed ? " cw-studio-calendar-event--detailed" : ""}`} key={draft.id} disabled={disabled} data-status={draft.status} title={`${STATUS_LABELS[draft.status]} · ${timestamp == null ? "" : `${clockLabel(timestamp)} · `}${captionFor(draft)}`} onClick={() => onOpenDraft(draft)}>
      <span className="cw-studio-calendar-event-label"><span className="cw-studio-calendar-dot" aria-hidden="true" />{detailed && timestamp != null ? <time dateTime={new Date(timestamp).toISOString()}>{clockLabel(timestamp)}</time> : <span>{captionFor(draft)}</span>}</span>
      {detailed && <><strong>{captionFor(draft)}</strong><small>{account?.label || (draft.connectionId ? "Account unavailable" : "No account")}</small><small className="cw-studio-calendar-event-status">{STATUS_LABELS[draft.status]}</small></>}
      {!detailed && <span className="cw-studio-calendar-sr-only">, {STATUS_LABELS[draft.status]}</span>}
    </button>;
  };
  const renderEmpty = (date?: Date) => <div className="cw-studio-calendar-empty">
    <CursorIcon name={hasFilters ? "search" : "calendar"} size={21} />
    <strong>{hasFilters ? "No matching posts" : date ? "No posts planned" : "Your month is open"}</strong>
    <p>{hasFilters ? "Try another account, status, or search, or clear your filters." : "Start a draft, then review its content and choose a time to schedule it."}</p>
    {hasFilters ? <button type="button" className="cw-studio-text-button" onClick={clearFilters}>Clear</button> : <button type="button" className="cw-studio-text-button" disabled={disabled} onClick={() => onNewDraft(new Date(date ?? selectedDate))}>Create<CursorIcon name="plus" size={13} /></button>}
  </div>;

  return <section className="cw-studio-calendar" aria-label="Post calendar">
    <header className="cw-studio-calendar-toolbar">
      <div className="cw-studio-calendar-month-control">
        <h2 id={periodHeadingId} aria-live="polite">{periodLabel}</h2>
        <div className="cw-studio-calendar-navigation">
          <button type="button" className="cw-data-icon-button" aria-label={`Previous ${view === "week" ? "week" : "month"}`} onClick={() => movePeriod(-1)}><CursorIcon name="chevron-left" size={14} /></button>
          <button type="button" className="cw-data-icon-button" aria-label={`Next ${view === "week" ? "week" : "month"}`} onClick={() => movePeriod(1)}><CursorIcon name="chevron-right" size={14} /></button>
          <button type="button" className="cw-data-button" onClick={() => selectDay(today)}>Today</button>
          <label className="cw-studio-calendar-date-jump"><span className="cw-studio-calendar-sr-only">Jump to date</span><input type="date" value={selectedKey} aria-label="Jump to date" onChange={event => { const date = parseCalendarDay(event.target.value); if (date) selectDay(date); }} /></label>
        </div>
      </div>
      <div className="cw-studio-calendar-toolbar-actions">
        <ThemeTabs className="cw-studio-calendar-views" role="group" aria-label="Calendar view" density="compact">{VIEWS.map(item => <ThemeTab role="button" type="button" key={item.id} selected={view === item.id} aria-pressed={view === item.id} onClick={() => setView(item.id)}>{item.label}</ThemeTab>)}</ThemeTabs>
        <button type="button" className="cw-data-button cw-data-button--primary" disabled={disabled} onClick={() => onNewDraft(new Date(selectedDate))}><CursorIcon name="plus" size={14} />New</button>
      </div>
    </header>
    <div className="cw-studio-calendar-filters">
      <label className="cw-studio-calendar-search"><CursorIcon name="search" size={14} /><span className="cw-studio-calendar-sr-only">Search posts</span><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search captions, media, accounts…" /></label>
      <label><span className="cw-studio-calendar-sr-only">Post status</span><SandSelect ariaLabel="Post status" value={statusFilter} onValueChange={value => setStatusFilter(value as StatusFilter)} options={[{ value: "all", label: "All statuses" }, { value: "attention", label: "Needs attention" }, ...Object.entries(STATUS_LABELS).map(([status, label]) => ({ value: status, label: status === "outcome_unknown" ? "Unconfirmed outcome" : label }))]} /></label>
      <label><span className="cw-studio-calendar-sr-only">Connected account</span><SandSelect ariaLabel="Connected account" value={accountFilter} onValueChange={setAccountFilter} options={[{ value: "all", label: "All accounts" }, ...accountOptions.map(account => ({ value: `connection:${account.id}`, label: account.label }))]} /></label>
      {hasFilters && <button type="button" className="cw-studio-text-button" onClick={clearFilters}>Clear</button>}
    </div>
    <div className="cw-studio-calendar-context"><span aria-live="polite">{hasFilters ? `${visibleInPeriod} of ${totalInPeriod}` : totalInPeriod} {totalInPeriod === 1 ? "post" : "posts"} this {view === "week" ? "week" : "month"}{hasFilters ? " · filters applied" : ""}</span><span>Times in {timeZone}</span></div>
    <div className="cw-studio-calendar-layout" data-view={view}>
      <div className="cw-studio-calendar-grid-wrap">
        {view === "month" && <table className="cw-studio-calendar-grid" aria-labelledby={periodHeadingId}>
          <thead><tr>{monthDays.slice(0, 7).map(date => <th key={date.getDay()} scope="col" title={date.toLocaleDateString(undefined, { weekday: "long" })}>{date.toLocaleDateString(undefined, { weekday: "short" })}</th>)}</tr></thead>
          <tbody>{Array.from({ length: weekCount }, (_, week) => <tr key={week}>{monthDays.slice(week * 7, week * 7 + 7).map(date => {
            const key = dayKey(date); const posts = byDay.get(key) ?? []; const dateLabel = fullDateLabel(date);
            return <td key={key} data-outside={date.getMonth() !== visibleMonth.getMonth() || undefined} data-selected={key === selectedKey || undefined}>
              <button type="button" className="cw-studio-calendar-day" aria-label={`${dateLabel}, ${posts.length} ${posts.length === 1 ? "post" : "posts"}`} aria-pressed={key === selectedKey} aria-current={key === todayKey ? "date" : undefined} onClick={() => selectDay(date)}><span>{date.getDate()}</span>{posts.length > 0 && <small aria-hidden="true">{posts.length}</small>}</button>
              <div className="cw-studio-calendar-cell-posts">{posts.slice(0, 2).map(draft => renderEvent(draft))}{posts.length > 2 && <button type="button" className="cw-studio-calendar-more" onClick={() => selectDay(date)}>+{posts.length - 2} more<span className="cw-studio-calendar-sr-only"> on {dateLabel}</span></button>}</div>
            </td>;
          })}</tr>)}</tbody>
        </table>}
        {view === "week" && <div className="cw-studio-calendar-week-scroll"><div className="cw-studio-calendar-week" aria-labelledby={periodHeadingId}>{weekDays.map(date => {
          const key = dayKey(date); const posts = byDay.get(key) ?? [];
          return <section className="cw-studio-calendar-week-day" key={key} data-selected={key === selectedKey || undefined}>
            <button type="button" className="cw-studio-calendar-week-heading" aria-label={`${fullDateLabel(date)}, ${posts.length} posts`} aria-current={key === todayKey ? "date" : undefined} aria-pressed={key === selectedKey} onClick={() => selectDay(date)}><span>{date.toLocaleDateString(undefined, { weekday: "short" })}</span><strong>{date.getDate()}</strong><small>{posts.length ? `${posts.length} ${posts.length === 1 ? "post" : "posts"}` : "No posts"}</small></button>
            <div className="cw-studio-calendar-week-posts">{posts.map(draft => renderEvent(draft, true))}</div>
            <button type="button" className="cw-studio-calendar-plan-day" disabled={disabled} aria-label={`Create a draft for ${fullDateLabel(date)}`} onClick={() => onNewDraft(new Date(date))}><CursorIcon name="plus" size={12} /><span>Plan</span></button>
          </section>;
        })}</div></div>}
        {view === "agenda" && <div className="cw-studio-calendar-month-agenda" aria-labelledby={periodHeadingId}>{agendaDays.length ? agendaDays.map(date => {
          const key = dayKey(date); const posts = byDay.get(key) ?? [];
          return <section className="cw-studio-calendar-agenda-day" key={key} aria-label={fullDateLabel(date)}>
            <div className="cw-studio-calendar-agenda-date"><button type="button" aria-label={`Show ${fullDateLabel(date)} in month view`} aria-current={key === todayKey ? "date" : undefined} onClick={() => { selectDay(date); setView("month"); }}><span>{date.toLocaleDateString(undefined, { weekday: "short" })}</span><strong>{date.getDate()}</strong></button><small>{posts.length} {posts.length === 1 ? "post" : "posts"}</small></div>
            <div className="cw-studio-calendar-post-list">{posts.map(draft => renderPost(draft, true))}</div>
            <button type="button" className="cw-data-icon-button" disabled={disabled} aria-label={`Create a draft for ${fullDateLabel(date)}`} onClick={() => onNewDraft(new Date(date))}><CursorIcon name="plus" size={14} /></button>
          </section>;
        }) : renderEmpty()}</div>}
        <p className="cw-studio-calendar-help">{view === "agenda" ? "Dated posts are grouped by day. Posts without dates stay in the review queue." : "Select a day to see its posts. Planning a draft does not schedule or publish it."}</p>
      </div>
      <aside className="cw-studio-calendar-agenda" data-queue-only={view === "agenda" || undefined}>
        {view !== "agenda" && <section aria-labelledby={dayHeadingId}>
          <div className="cw-studio-calendar-section-heading"><h3 id={dayHeadingId}>{selectedDate.toLocaleDateString(undefined, { month: "long", day: "numeric" })}</h3><span>{selectedPosts.length}</span><button type="button" className="cw-data-icon-button" disabled={disabled} aria-label={`Create a draft for ${fullDateLabel(selectedDate)}`} onClick={() => onNewDraft(new Date(selectedDate))}><CursorIcon name="plus" size={13} /></button></div>
          {selectedPosts.length ? <div className="cw-studio-calendar-post-list">{selectedPosts.map(draft => renderPost(draft, true))}</div> : renderEmpty(selectedDate)}
        </section>}
        <section className="cw-studio-calendar-queue" aria-labelledby={queueHeadingId}>
          <div className="cw-studio-calendar-section-heading"><h3 id={queueHeadingId}>Review queue</h3><span>{hasFilters ? `${unscheduled.length} / ${totalUnscheduled}` : unscheduled.length}</span></div>
          <p className="cw-studio-calendar-help">Posts without a scheduled or published date, across all dates. Issues appear first.</p>
          {unscheduled.length ? <div className="cw-studio-calendar-post-list">{unscheduled.map(draft => renderPost(draft, false))}</div> : <div className="cw-studio-calendar-queue-empty"><p>{hasFilters && totalUnscheduled ? "No unscheduled posts match these filters." : "No posts waiting to be scheduled."}</p>{hasFilters && totalUnscheduled > 0 && <button type="button" className="cw-studio-text-button" onClick={clearFilters}>Clear</button>}</div>}
        </section>
      </aside>
    </div>
  </section>;
}
