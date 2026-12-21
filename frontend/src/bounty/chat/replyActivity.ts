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

export function useInteraction(id: string) {
  return useSyncExternalStore(subscribe, () => lists.get(id)?.find(item => item.request)?.request);
}

export function useReplyActivity(id: string) {
  return useSyncExternalStore(subscribe, () => lists.get(id) ?? empty);
}

/**
 * Starts recording a reply's activity. A resumed reply starts from what its earlier run showed; those steps are renamed,
 * because the new run numbers its own from the start again.
 */
export function recordActivity(id: string, earlier: readonly ActivityItem[] = []) {
  const renamed = (value: string) => "r" + value;
  lists.set(id, earlier.filter(item => item.type !== "tasks" && !item.request).map(item => ({ ...item, id: renamed(item.id), ...(item.parent && { parent: renamed(item.parent) }) })));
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
