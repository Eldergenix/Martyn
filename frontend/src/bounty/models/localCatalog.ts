import { glimmerRepo } from "../../../../source/shared/gguf";
import { useSyncExternalStore } from "react";
import { catalogEntry, localCatalog, type LocalCatalogEntry } from "../../../../source/shared/localModels";
import type { Model } from "../../../../source/shared/nullwright";

// Catalog models the user added to the picker before installing them. Installed ones appear on their own.
const storageKey = "nullwright:local-catalog";
const notify = "nullwright-local-catalog";

function read(value: string | null): string[] {
  try {
    const ids = JSON.parse(value ?? "[]");
    return Array.isArray(ids) ? ids.filter((id): id is string => localCatalog.some(entry => entry.id === id)) : [];
  } catch { return []; }
}
function subscribe(listener: () => void) {
  window.addEventListener(notify, listener);
  window.addEventListener("storage", listener);
  return () => { window.removeEventListener(notify, listener); window.removeEventListener("storage", listener); };
}

export function useAddedLocal(): string[] {
  const value = useSyncExternalStore(subscribe, () => localStorage.getItem(storageKey));
  return read(value);
}

/** Adds a catalog model to the picker, or takes it off. Returns false when the preference couldn't be saved. */
export function toggleLocal(id: string): boolean {
  const ids = read(localStorage.getItem(storageKey));
  try {
    localStorage.setItem(storageKey, JSON.stringify(ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id]));
  } catch { return false; }
  window.dispatchEvent(new Event(notify));
  return true;
}

/** Whether one of the installed local models is this catalog model. */
export const installedAs = (entry: LocalCatalogEntry, installed: Model[]) =>
  installed.find(model => model.provider === "local" && model.modelId !== glimmerRepo && catalogEntry(model.modelId ?? model.label)?.id === entry.id);
