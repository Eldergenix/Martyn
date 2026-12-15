import { useEffect, useSyncExternalStore } from "react";
import type { AgentDesktopBridge } from "../../../contracts/desktop-bridge";

export const COMPOSER_PREFERENCES_KEY = "sand.settings.composer.v1";
export type ComposerEnterBehavior = "enter" | "multiline" | "modifier";
export interface ComposerPreferences {
  readonly enterBehavior: ComposerEnterBehavior;
  readonly plainText: boolean;
  readonly spellcheck: boolean;
}
export const DEFAULT_COMPOSER_PREFERENCES: ComposerPreferences = Object.freeze({ enterBehavior: "enter", plainText: false, spellcheck: false });
export type ComposerPreferencesPersistence = Pick<AgentDesktopBridge["clientPersistence"], "read" | "write">;

export function parseComposerPreferences(raw: string | null): ComposerPreferences {
  if (raw == null) return DEFAULT_COMPOSER_PREFERENCES;
  try {
    const value: unknown = JSON.parse(raw);
    if (value == null || typeof value !== "object" || Array.isArray(value)) return DEFAULT_COMPOSER_PREFERENCES;
    const record = value as Record<string, unknown>;
    if (record.schemaVersion !== 1) return DEFAULT_COMPOSER_PREFERENCES;
    return {
      enterBehavior: record.enterBehavior === "multiline" || record.enterBehavior === "modifier" ? record.enterBehavior : "enter",
      plainText: record.plainText === true,
      spellcheck: record.spellcheck === true,
    };
  } catch { return DEFAULT_COMPOSER_PREFERENCES; }
}

export interface ComposerKeyEvent {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly isComposing?: boolean;
}

/** Shift/Option+Enter always keeps composing; only the platform's command key sends. */
export function shouldSubmitComposer(event: ComposerKeyEvent, behavior: ComposerEnterBehavior, text: string, isMac: boolean): boolean {
  if (event.key !== "Enter" || event.isComposing || event.shiftKey || event.altKey) return false;
  const modifier = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (modifier) return true;
  if (event.metaKey || event.ctrlKey) return false;
  return behavior === "enter" || behavior === "multiline" && !text.includes("\n");
}

/** Strip presentation marks without discarding attached context nodes or hidden link destinations. */
export function plainTextComposerDocument(document: Record<string, unknown>): Record<string, unknown> {
  const linkHref = (node: Record<string, unknown> | undefined): string | null => {
    const marks = node?.marks;
    if (!Array.isArray(marks)) return null;
    for (const mark of marks) if (mark?.type === "link" && typeof mark.attrs?.href === "string") return mark.attrs.href;
    return null;
  };
  const convert = (node: Record<string, unknown>, next?: Record<string, unknown>): Record<string, unknown> => {
    const result = { ...node };
    if (node.type === "text") {
      const href = linkHref(node);
      const text = typeof node.text === "string" ? node.text : "";
      if (href != null && ![href, `https://${href}`, `http://${href}`, `mailto:${href}`].includes(text.trim()) && linkHref(next) !== href) result.text = `${text} (${href})`;
      delete result.marks;
    }
    if (Array.isArray(node.content)) result.content = node.content.map((child, index, children) => convert(child, children[index + 1]));
    return result;
  };
  return convert(document);
}

interface ComposerPreferencesSnapshot {
  readonly preferences: ComposerPreferences;
  readonly ready: boolean;
  readonly pending: boolean;
  readonly error: string | null;
}
let snapshot: ComposerPreferencesSnapshot = { preferences: DEFAULT_COMPOSER_PREFERENCES, ready: false, pending: false, error: null };
let owner: ComposerPreferencesPersistence | null = null;
let generation = 0;
let initialization: Promise<void> | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const getSnapshot = () => snapshot;
const getPreferences = () => snapshot.preferences;
function publish(next: ComposerPreferencesSnapshot) { snapshot = next; listeners.forEach(listener => listener()); }

export function initializeComposerPreferences(persistence: ComposerPreferencesPersistence, force = false): Promise<void> {
  if (!force && owner === persistence && initialization != null) return initialization;
  owner = persistence;
  const current = ++generation;
  publish({ preferences: DEFAULT_COMPOSER_PREFERENCES, ready: false, pending: false, error: null });
  initialization = persistence.read(COMPOSER_PREFERENCES_KEY).then(raw => {
    if (generation === current) publish({ preferences: parseComposerPreferences(raw), ready: true, pending: false, error: null });
  }).catch(error => {
    if (generation === current) publish({ ...snapshot, ready: true, error: `Could not load composer preferences: ${error instanceof Error ? error.message : String(error)}` });
  });
  return initialization;
}

export async function saveComposerPreferences(persistence: ComposerPreferencesPersistence, change: Partial<ComposerPreferences>): Promise<void> {
  await initializeComposerPreferences(persistence);
  if (snapshot.pending) return;
  const current = generation;
  const preferences = { ...snapshot.preferences, ...change };
  publish({ ...snapshot, pending: true, error: null });
  try {
    await persistence.write(COMPOSER_PREFERENCES_KEY, JSON.stringify({ schemaVersion: 1, ...preferences }));
    if (current === generation) publish({ preferences, ready: true, pending: false, error: null });
  } catch (error) {
    if (current === generation) publish({ ...snapshot, pending: false, error: `Could not save composer preferences: ${error instanceof Error ? error.message : String(error)}` });
  }
}

/** Mount once with the desktop bridge so saved shortcuts also apply before opening Settings. */
export function useInitializeComposerPreferences(persistence: ComposerPreferencesPersistence): void {
  useEffect(() => { void initializeComposerPreferences(persistence); }, [persistence]);
}

export function useComposerPreferences(): ComposerPreferences {
  return useSyncExternalStore(subscribe, getPreferences, () => DEFAULT_COMPOSER_PREFERENCES);
}

export function useComposerPreferencesController(persistence: ComposerPreferencesPersistence) {
  useInitializeComposerPreferences(persistence);
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return { ...state, update: (change: Partial<ComposerPreferences>) => saveComposerPreferences(persistence, change), retry: () => initializeComposerPreferences(persistence, true) };
}
