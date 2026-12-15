import { ThemeTab, ThemeTabs } from "../../../ui/theme-tabs";
import { useMemo, useState } from "react";
import type { ProfileActivity } from "../../../contracts/desktop-bridge";

export const formatProfileCount = (value: number | undefined | null) => value == null ? "Unavailable" : Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(value);
const fullCount = (value: number) => Intl.NumberFormat().format(value);
const dateLabel = (value: string) => new Date(`${value}T12:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const duration = (ms: number | undefined) => ms == null ? "Unavailable" : ms >= 3_600_000 ? `${(ms / 3_600_000).toFixed(1)}h` : ms >= 60_000 ? `${Math.round(ms / 60_000)}m` : `${Math.round(ms / 1_000)}s`;

export function ProfileStats({ activity, preview = false }: { activity: ProfileActivity | null; preview?: boolean }) {
  const stats = [
    { name: "Lifetime tokens", value: formatProfileCount(activity?.lifetimeTokens), title: activity ? `${fullCount(activity.lifetimeTokens)} tokens in recorded provider receipts` : "Token history is unavailable" },
    { name: "Peak tokens", value: formatProfileCount(activity?.peakTokens), title: "Highest daily token total in recorded provider receipts" },
    ...preview ? [] : [{ name: "Longest task", value: duration(activity?.longestTaskMs), title: "Elapsed time from task admission to completion, including wait time" }],
    { name: "Current streak", value: activity ? `${activity.currentStreak}d` : "Unavailable", title: "Consecutive days with recorded model token usage" },
    { name: "Longest streak", value: activity ? `${activity.longestStreak}d` : "Unavailable", title: "Longest consecutive run of days with recorded model token usage" },
  ];
  return <dl className="praxa-profile__stats" style={preview ? { gridTemplateColumns: "repeat(4, minmax(0, 1fr))" } : undefined}>{stats.map(stat => <div key={stat.name} title={stat.title}><dt>{stat.name}</dt><dd data-unavailable={stat.value === "Unavailable" || undefined}>{stat.value}</dd></div>)}</dl>;
}

export function ProfileTokenActivity({ activity }: { activity: ProfileActivity }) {
  const [mode, setMode] = useState<"daily" | "weekly" | "cumulative">("daily");
  const [selected, setSelected] = useState<string | null>(null);
  const days = activity.dailyTokens;
  const total = days.reduce((sum, day) => sum + day.tokens, 0);
  const peak = Math.max(1, ...days.map(day => day.tokens));
  const weeks = useMemo(() => {
    const grouped = new Map<string, number>();
    for (const day of days) {
      const date = new Date(`${day.date}T12:00:00Z`);
      date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
      const key = date.toISOString().slice(0, 10);
      grouped.set(key, (grouped.get(key) ?? 0) + day.tokens);
    }
    return [...grouped].map(([date, tokens]) => ({ date, tokens }));
  }, [days]);
  const cumulative = useMemo(() => {
    let value = Math.max(0, activity.lifetimeTokens - total);
    return days.map(day => ({ date: day.date, tokens: value += day.tokens }));
  }, [activity.lifetimeTokens, days, total]);
  const points = mode === "weekly" ? weeks : cumulative;
  const ceiling = Math.max(1, ...points.map(point => point.tokens));
  const plot = points.map((point, index) => `${points.length < 2 ? 0 : index / (points.length - 1) * 660},${128 - point.tokens / ceiling * 124}`).join(" ");
  const offset = days[0] ? (new Date(`${days[0].date}T12:00:00Z`).getUTCDay() + 6) % 7 : 0;
  return <section className="praxa-profile__section" aria-labelledby="profile-token-activity">
    <div className="praxa-profile__section-heading"><h3 id="profile-token-activity">Token activity</h3><ThemeTabs className="praxa-profile__activity-controls" aria-label="Token activity view" density="compact" role="group">{(["daily", "weekly", "cumulative"] as const).map(value => <ThemeTab key={value} type="button" role="button" selected={mode === value} aria-pressed={mode === value} onClick={() => { setMode(value); setSelected(null); }}>{value[0].toUpperCase() + value.slice(1)}</ThemeTab>)}</ThemeTabs></div>
    <div className="praxa-profile__activity">
      <div className="praxa-profile__activity-summary"><strong>{formatProfileCount(mode === "cumulative" ? activity.lifetimeTokens : total)}</strong><span>{mode === "cumulative" ? "recorded tokens to date" : "tokens in this period"}</span></div>
      {mode === "daily" ? <div className="praxa-profile__heatmap-scroll"><div className="praxa-profile__heatmap" aria-label="Daily token activity">{Array.from({ length: offset }, (_, index) => <span key={`offset-${index}`} aria-hidden="true" />)}{days.map(day => {
        const caption = `${dateLabel(day.date)}: ${fullCount(day.tokens)} tokens`;
        const level = day.tokens === 0 ? 0 : Math.max(1, Math.ceil(day.tokens / peak * 4));
        return <button type="button" key={day.date} title={caption} aria-label={caption} aria-pressed={selected === caption} data-level={level} onClick={() => setSelected(caption)} onFocus={() => setSelected(caption)} />;
      })}</div></div> : <svg className="praxa-profile__chart" viewBox="0 0 660 140" role="img" aria-label={mode === "weekly" ? "Weekly token totals" : "Cumulative recorded token totals"} preserveAspectRatio="none"><title>{mode === "weekly" ? "Weekly token totals" : "Cumulative recorded token totals"}</title><line className="praxa-profile__chart-grid" x1="0" x2="660" y1="128" y2="128" /><line className="praxa-profile__chart-grid" x1="0" x2="660" y1="64" y2="64" />{mode === "weekly" ? points.map((point, index) => {
        const width = 660 / Math.max(1, points.length);
        const caption = `Week of ${dateLabel(point.date)}: ${fullCount(point.tokens)} tokens`;
        return <rect key={point.date} className="praxa-profile__chart-bar" x={index * width + 1} y={128 - point.tokens / ceiling * 124} width={Math.max(1, width - 3)} height={Math.max(1, point.tokens / ceiling * 124)} tabIndex={0} aria-label={caption} onFocus={() => setSelected(caption)} onMouseEnter={() => setSelected(caption)}><title>{caption}</title></rect>;
      }) : <><polyline className="praxa-profile__chart-line" points={plot} />{points.map((point, index) => {
        const caption = `${dateLabel(point.date)}: ${fullCount(point.tokens)} recorded tokens to date`;
        return <circle key={point.date} cx={points.length < 2 ? 0 : index / (points.length - 1) * 660} cy={128 - point.tokens / ceiling * 124} r="3" fill="transparent" tabIndex={index === points.length - 1 ? 0 : undefined} aria-label={caption} onFocus={() => setSelected(caption)} onMouseEnter={() => setSelected(caption)}><title>{caption}</title></circle>;
      })}</>}</svg>}
      <div className="praxa-profile__activity-caption"><span>{days[0] ? dateLabel(days[0].date) : "No dates recorded"}</span><span>{days.length ? dateLabel(days[days.length - 1].date) : ""}</span></div>
      <p className="praxa-profile__activity-selection" role="status" aria-live="polite">{selected ?? `Activity shown in ${activity.timezone}.`}</p>
    </div>
    <p className="praxa-profile__coverage">Totals cover recorded provider receipts{activity.recordedSince ? ` since ${new Date(activity.recordedSince).toLocaleDateString()}` : ""}. Unrecorded historical calls are excluded.{activity.pendingCalls > 0 ? ` ${fullCount(activity.pendingCalls)} calls are awaiting a receipt.` : ""}</p>
  </section>;
}

export function ProfileInsights({ activity }: { activity: ProfileActivity | null }) {
  const insights = [
    ["Total chats", formatProfileCount(activity?.totalChats)],
    ["Skills explored", formatProfileCount(activity?.insights.skillsExplored)],
    ["Total skills used", formatProfileCount(activity?.insights.totalSkillsUsed)],
    ["Fast Mode", activity == null ? "Unavailable" : activity.insights.fastModeFraction == null ? "Not recorded" : Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 0 }).format(activity.insights.fastModeFraction)],
    ["Most used reasoning", activity == null ? "Unavailable" : activity.insights.mostUsedReasoning ?? "Not recorded"],
  ];
  return <section className="praxa-profile__section" aria-labelledby="profile-insights"><h3 id="profile-insights">Insights</h3><dl className="praxa-profile__insights">{insights.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl><div className="praxa-profile__plugins"><h4>Top plugins</h4>{activity?.insights.topPlugins.length ? <ol>{activity.insights.topPlugins.map(plugin => <li key={plugin.id}><span>{plugin.name}</span><span>{fullCount(plugin.uses)} {plugin.uses === 1 ? "use" : "uses"}</span></li>)}</ol> : <p className="praxa-profile__muted">{activity == null ? "Plugin activity is unavailable for this account." : "No plugin usage recorded."}</p>}</div></section>;
}
