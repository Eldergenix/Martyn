import { useSyncExternalStore } from "react";

export const WORKSPACE_SOURCE_WRAP_KEY = "sand.workspace.source.wrap.v1";

let wrapped: boolean | undefined;
const listeners = new Set<() => void>();

function getSnapshot(): boolean {
  if (wrapped == null) {
    try { wrapped = typeof window !== "undefined" && window.localStorage.getItem(WORKSPACE_SOURCE_WRAP_KEY) === "true"; }
    catch { wrapped = false; }
  }
  return wrapped;
}

function publish(value: boolean): void {
  if (getSnapshot() === value) return;
  wrapped = value;
  listeners.forEach(listener => listener());
}

function onStorage(event: StorageEvent): void {
  if (event.key !== WORKSPACE_SOURCE_WRAP_KEY && event.key !== null) return;
  try { if (event.storageArea != null && event.storageArea !== window.localStorage) return; }
  catch { return; }
  publish(event.newValue === "true");
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0 && typeof window !== "undefined") window.addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}

type WrapChange = boolean | ((current: boolean) => boolean);

function setWrapped(change: WrapChange): void {
  const value = typeof change === "function" ? change(getSnapshot()) : change;
  // This device preference contains only formatting, never a file or account identity.
  try { if (typeof window !== "undefined") window.localStorage.setItem(WORKSPACE_SOURCE_WRAP_KEY, String(value)); }
  catch { /* Wrapping remains available for this session when optional storage fails. */ }
  publish(value);
}

/** Shared across file tabs while their source/read owners remain independently keyed. */
export function useWorkspaceSourceWrapPreference(): readonly [boolean, (change: WrapChange) => void] {
  const value = useSyncExternalStore(subscribe, getSnapshot, () => false);
  return [value, setWrapped];
}
