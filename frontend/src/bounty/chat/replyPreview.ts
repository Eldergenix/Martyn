import { useSyncExternalStore } from "react";

// Keep partial text separate from persisted turns and previous-message context.
// Limit preview updates to subscribers for this response, including its findings.
const snapshots = new Map<string, string>();
const listeners = new Set<() => void>();
function subscribe(update: () => void) {
  listeners.add(update);
  return () => { listeners.delete(update); };
}

export function replySnapshot(id: string) { return snapshots.get(id) ?? ""; }

export function useReplyPreview(id: string) {
  return useSyncExternalStore(subscribe, () => replySnapshot(id));
}

export async function previewReply(id: string, request: (write: (delta: string) => void) => Promise<string>) {
  let text = "", timer: number | undefined;
  function flush() {
    timer = undefined;
    snapshots.set(id, text);
    listeners.forEach(update => update());
  }
  try {
    return await request(delta => {
      text += delta;
      if (timer === undefined) timer = window.setTimeout(flush, 50);
    });
  } finally {
    window.clearTimeout(timer);
    snapshots.delete(id);
    listeners.forEach(update => update());
  }
}
