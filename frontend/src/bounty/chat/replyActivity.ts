import { useSyncExternalStore } from "react";
import { applyActivity, settleActivity, type ActivityEvent, type ActivityItem } from "../../../../source/shared/activity";

// A running reply's activity, kept apart from saved turns until the reply ends. Updates are batched to one render a frame.
const lists = new Map<string, ActivityItem[]>();
const listeners = new Set<() => void>();
let frame: number | undefined;
const empty: ActivityItem[] = [];

function notify() {
  if (frame !== undefined) return;
  frame = requestAnimationFrame(() => { frame = undefined; listeners.forEach(update => update()); });
}
function subscribe(update: () => void) {
  listeners.add(update);
  return () => { listeners.delete(update); };
}

export function useReplyActivity(id: string) {
  return useSyncExternalStore(subscribe, () => lists.get(id) ?? empty);
}

/** Collects a reply's activity events. `take` returns what the turn keeps and forgets the live list. */
export function recordActivity(id: string) {
  lists.set(id, []);
  return {
    receive(event: ActivityEvent) {
      const current = lists.get(id);
      if (!current) return;
      lists.set(id, applyActivity(current, event));
      notify();
    },
    take(failed = false) {
      const items = lists.get(id) ?? [];
      lists.delete(id);
      notify();
      return items.length ? settleActivity(items, failed) : undefined;
    },
  };
}
