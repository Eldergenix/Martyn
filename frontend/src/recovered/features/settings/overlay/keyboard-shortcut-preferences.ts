import { useEffect, useSyncExternalStore } from "react";
import type { AgentDesktopBridge } from "../../../contracts/desktop-bridge";
import { createRootShellShortcutActions, isMacShortcutPlatform, shortcutEventKey, type GlobalShortcutAction, type GlobalShortcutId, type KeyboardShortcutEvent } from "../../window-chrome/global-keyboard-shortcuts";

export const KEYBOARD_SHORTCUT_PREFERENCES_KEY = "sand.settings.keyboard-shortcuts.v1";
export type KeyboardShortcutPreferences = Readonly<Partial<Record<GlobalShortcutId, string | null>>>;
export type KeyboardShortcutPersistence = Pick<AgentDesktopBridge["clientPersistence"], "read" | "write">;
const noop = () => {};
export const DEFAULT_KEYBOARD_SHORTCUT_ACTIONS = createRootShellShortcutActions({ toggleCommandPalette: noop, openSearch: noop, newAgent: noop, openSettings: noop, openTools: noop, focusPrompt: noop, findInChat: noop, previousAgent: noop, nextAgent: noop, navigateBack: noop, navigateForward: noop, focusAgent: noop, toggleSidebar: noop });
const EMPTY_PREFERENCES: KeyboardShortcutPreferences = Object.freeze({});
const actionIds = new Set(DEFAULT_KEYBOARD_SHORTCUT_ACTIONS.map(action => action.id));
const keyPattern = /^(?:[a-z0-9]|up|down|left|right|enter|tab|space|escape|backspace|delete|home|end|pageup|pagedown|bracketleft|bracketright|comma|period|slash|backslash|semicolon|quote|backquote|equal|minus|f(?:[1-9]|1[0-9]|2[0-4]))$/;

export function normalizeKeyboardShortcut(value: string): string | null {
  const parts = value.toLowerCase().trim().split("+").map(part => part.trim());
  const key = parts.pop();
  if (key == null || !keyPattern.test(key) || new Set(parts).size !== parts.length || parts.some(part => !["mod", "alt", "shift"].includes(part))) return null;
  if (!parts.includes("mod") && !(parts.includes("alt") && ["up", "down", "left", "right"].includes(key))) return null;
  return [...["mod", "alt", "shift"].filter(part => parts.includes(part)), key].join("+");
}

export function shortcutLabel(hotkey: string, isMac = isMacShortcutPlatform()): string {
  if (!hotkey) return "Unassigned";
  const labels: Record<string, string> = { mod: isMac ? "⌘" : "Ctrl", alt: isMac ? "⌥" : "Alt", shift: "Shift", up: "↑", down: "↓", left: "←", right: "→", bracketleft: "[", bracketright: "]", comma: ",", period: ".", slash: "/", backslash: "\\", semicolon: ";", quote: "'", backquote: "`", equal: "=", minus: "−", enter: "Enter", tab: "Tab", space: "Space", escape: "Esc", backspace: "Backspace", delete: "Delete", pageup: "Page Up", pagedown: "Page Down" };
  return hotkey.split(",").map(chord => chord.trim().split("+").map(key => labels[key] ?? key.toUpperCase()).join(" + ")).join(" or ");
}

export function recordedKeyboardShortcut(event: Pick<KeyboardShortcutEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "isComposing">, isMac = isMacShortcutPlatform()): string | null {
  if (event.isComposing || (isMac ? event.ctrlKey : event.metaKey)) return null;
  return normalizeKeyboardShortcut([...((isMac ? event.metaKey : event.ctrlKey) ? ["mod"] : []), ...(event.altKey ? ["alt"] : []), ...(event.shiftKey ? ["shift"] : []), shortcutEventKey(event)].join("+"));
}

/** These keys belong to native window controls, text editing, or composer submission. */
export function reservedKeyboardShortcut(hotkey: string): string | null {
  const parts = hotkey.split("+");
  const key = parts.at(-1);
  if (["enter", "escape", "tab", "space", "backspace", "delete", "home", "end", "pageup", "pagedown"].includes(key ?? "")) return "message editing and navigation";
  if (["f11", "f12"].includes(key ?? "")) return "native window controls";
  if (parts.includes("mod") && !parts.includes("alt") && ["r", "q", "w", "h", "m", "equal", "minus", "0"].includes(key ?? "")) {
    if (hotkey === "mod+shift+m") return null; // Existing Plugins action.
    return "native window controls";
  }
  if (["mod+alt+i", "mod+shift+i", "mod+alt+h"].includes(hotkey)) return "native window controls";
  if (parts.includes("mod") && !parts.includes("alt") && ["a", "c", "v", "x", "z", "y", "u"].includes(key ?? "")) return "text editing";
  // Mod+B and Mod+I are established app defaults; keep those actions available.
  if (parts.includes("mod") && ["up", "down", "left", "right"].includes(key ?? "")) return "text navigation";
  return null;
}

export function applyKeyboardShortcutPreferences(actions: readonly GlobalShortcutAction[], preferences: KeyboardShortcutPreferences): readonly GlobalShortcutAction[] {
  return actions.map(action => Object.hasOwn(preferences, action.id) ? { ...action, hotkey: preferences[action.id] ?? "" } : action);
}

export function keyboardShortcutConflict(id: GlobalShortcutId, hotkey: string | null | undefined, preferences: KeyboardShortcutPreferences): string | null {
  const action = DEFAULT_KEYBOARD_SHORTCUT_ACTIONS.find(item => item.id === id);
  if (action == null) return "This action is unavailable.";
  if (hotkey === null) return null;
  const effective = hotkey === undefined ? action.hotkey : normalizeKeyboardShortcut(hotkey);
  if (effective == null) return "Use Command/Ctrl with a key, or Option/Alt with an arrow key.";
  for (const chord of effective.split(",").map(value => value.trim())) {
    const reserved = reservedKeyboardShortcut(chord);
    if (reserved != null) return `${shortcutLabel(chord)} is reserved for ${reserved}.`;
    const conflict = applyKeyboardShortcutPreferences(DEFAULT_KEYBOARD_SHORTCUT_ACTIONS, preferences).find(item => item.id !== id && item.hotkey.split(",").some(value => value.trim() === chord));
    if (conflict != null) return `${shortcutLabel(chord)} is already assigned to ${conflict.description ?? conflict.label}. Change or unassign that shortcut first.`;
  }
  return null;
}

export function parseKeyboardShortcutPreferences(raw: string | null): KeyboardShortcutPreferences {
  try {
    const value: unknown = JSON.parse(raw ?? "null");
    if (value == null || typeof value !== "object" || Array.isArray(value)) return EMPTY_PREFERENCES;
    const record = value as Record<string, unknown>;
    if (record.schemaVersion !== 1 || record.overrides == null || typeof record.overrides !== "object" || Array.isArray(record.overrides)) return EMPTY_PREFERENCES;
    const result: Partial<Record<GlobalShortcutId, string | null>> = {};
    for (const [id, rawChord] of Object.entries(record.overrides)) {
      if (!actionIds.has(id as GlobalShortcutId)) continue;
      if (rawChord === null) result[id as GlobalShortcutId] = null;
      else if (typeof rawChord === "string") {
        const chord = normalizeKeyboardShortcut(rawChord);
        if (chord != null && reservedKeyboardShortcut(chord) == null) result[id as GlobalShortcutId] = chord;
      }
    }
    // A manually modified/corrupt file must never create two dispatch targets.
    for (const id of Object.keys(result) as GlobalShortcutId[]) if (keyboardShortcutConflict(id, result[id], result) != null) result[id] = null;
    return result;
  } catch { return EMPTY_PREFERENCES; }
}

interface Snapshot { readonly preferences: KeyboardShortcutPreferences; readonly ready: boolean; readonly pending: boolean; readonly error: string | null }
let snapshot: Snapshot = { preferences: EMPTY_PREFERENCES, ready: false, pending: false, error: null };
let owner: KeyboardShortcutPersistence | null = null;
let generation = 0;
let initialization: Promise<void> | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const getSnapshot = () => snapshot;
const getPreferences = () => snapshot.preferences;
const publish = (next: Snapshot) => { snapshot = next; listeners.forEach(listener => listener()); };

export function initializeKeyboardShortcutPreferences(persistence: KeyboardShortcutPersistence, force = false): Promise<void> {
  if (!force && persistence === owner && initialization != null) return initialization;
  owner = persistence;
  const current = ++generation;
  publish({ preferences: EMPTY_PREFERENCES, ready: false, pending: false, error: null });
  initialization = persistence.read(KEYBOARD_SHORTCUT_PREFERENCES_KEY).then(raw => {
    if (generation === current) publish({ preferences: parseKeyboardShortcutPreferences(raw), ready: true, pending: false, error: null });
  }).catch(error => {
    if (generation === current) publish({ ...snapshot, error: `Could not load shortcuts: ${error instanceof Error ? error.message : String(error)}` });
  });
  return initialization;
}

async function writePreferences(persistence: KeyboardShortcutPersistence, preferences: KeyboardShortcutPreferences): Promise<boolean> {
  const current = generation;
  publish({ ...snapshot, pending: true, error: null });
  try {
    await persistence.write(KEYBOARD_SHORTCUT_PREFERENCES_KEY, JSON.stringify({ schemaVersion: 1, overrides: preferences }));
    if (current !== generation) return false;
    publish({ preferences, ready: true, pending: false, error: null });
    return true;
  } catch (error) {
    if (current === generation) publish({ ...snapshot, pending: false, error: `Could not save shortcuts: ${error instanceof Error ? error.message : String(error)}` });
    return false;
  }
}

/** undefined restores the default; null explicitly unassigns the action. */
export async function saveKeyboardShortcutPreference(persistence: KeyboardShortcutPersistence, id: GlobalShortcutId, hotkey: string | null | undefined): Promise<boolean> {
  await initializeKeyboardShortcutPreferences(persistence);
  if (!snapshot.ready || snapshot.pending) return false;
  const error = keyboardShortcutConflict(id, hotkey, snapshot.preferences);
  if (error != null) { publish({ ...snapshot, error }); return false; }
  const preferences = { ...snapshot.preferences };
  if (hotkey === undefined) delete preferences[id]; else preferences[id] = hotkey === null ? null : normalizeKeyboardShortcut(hotkey);
  return writePreferences(persistence, preferences);
}

export async function resetKeyboardShortcutPreferences(persistence: KeyboardShortcutPersistence): Promise<boolean> {
  await initializeKeyboardShortcutPreferences(persistence);
  if (!snapshot.ready || snapshot.pending) return false;
  return writePreferences(persistence, EMPTY_PREFERENCES);
}

export function useInitializeKeyboardShortcutPreferences(persistence: KeyboardShortcutPersistence): void {
  useEffect(() => { void initializeKeyboardShortcutPreferences(persistence); }, [persistence]);
}
export function useKeyboardShortcutPreferences(): KeyboardShortcutPreferences {
  return useSyncExternalStore(subscribe, getPreferences, () => EMPTY_PREFERENCES);
}
export function useKeyboardShortcutPreferencesController(persistence: KeyboardShortcutPersistence) {
  useInitializeKeyboardShortcutPreferences(persistence);
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return { ...state, save: (id: GlobalShortcutId, hotkey: string | null | undefined) => saveKeyboardShortcutPreference(persistence, id, hotkey), reset: () => resetKeyboardShortcutPreferences(persistence), retry: () => initializeKeyboardShortcutPreferences(persistence, true) };
}
