import { useCallback, useEffect, useRef, useState } from "react";
import type { CalendarBridge, CalendarSnapshot } from "../../../../source/shared/calendar";

function sameSnapshot(a: CalendarSnapshot | null, b: CalendarSnapshot) {
  return a !== null && a.calendars.length === b.calendars.length && a.events.length === b.events.length
    && a.calendars.every((item, index) => { const next = b.calendars[index]; return item.id === next.id && item.name === next.name && item.color === next.color; })
    && a.events.every((item, index) => item.id === b.events[index].id && item.updatedAt === b.events[index].updatedAt);
}

/** The desktop store is authoritative for both agents and this page. */
export function useCalendar(bridge?: CalendarBridge) {
  const [snapshot, setSnapshot] = useState<CalendarSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const active = useRef(true), generation = useRef(0), writing = useRef(false), reading = useRef(false);
  const refresh = useCallback(async () => {
    if (!bridge || writing.current || reading.current) return;
    const version = generation.current;
    reading.current = true;
    try {
      const next = await bridge.dispatch("snapshot", {});
      if (active.current && version === generation.current) { setSnapshot(current => sameSnapshot(current, next) ? current : next); setError(null); }
    } catch (cause) {
      if (active.current && version === generation.current) setError(cause instanceof Error ? cause.message : String(cause));
    } finally { reading.current = false; }
  }, [bridge]);
  useEffect(() => {
    active.current = true;
    setSnapshot(null); setError(null); setBusy(false);
    void refresh();
    const interval = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 3000);
    const focus = () => { void refresh(); };
    window.addEventListener("focus", focus);
    return () => { active.current = false; generation.current++; clearInterval(interval); window.removeEventListener("focus", focus); };
  }, [refresh]);
  const mutate = useCallback(async (action: Parameters<CalendarBridge["dispatch"]>[0], args: Record<string, unknown>) => {
    if (!bridge) throw new Error("Calendar requires the current Praxa desktop runtime.");
    if (writing.current) throw new Error("Wait for the current calendar change to finish.");
    writing.current = true; const version = ++generation.current; setBusy(true); setError(null);
    try {
      const next = await bridge.dispatch(action, args);
      if (active.current && version === generation.current) setSnapshot(next);
      return next;
    } catch (cause) {
      if (active.current && version === generation.current) setError(cause instanceof Error ? cause.message : String(cause));
      throw cause;
    } finally { writing.current = false; if (active.current && version === generation.current) setBusy(false); }
  }, [bridge]);
  return { snapshot, busy, error, refresh, mutate };
}
