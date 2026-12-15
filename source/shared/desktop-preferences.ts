export interface DesktopPreferences {
  readonly launchAtLogin: boolean;
  readonly preventSleepWhileRunning: boolean;
  readonly notifyOnCompletion: boolean;
  readonly notifyOnAttention: boolean;
  readonly notificationSound: boolean;
}

export type DesktopPreferencesPatch = Partial<DesktopPreferences>;

export interface DesktopPreferencesState {
  readonly preferences: DesktopPreferences;
  readonly capabilities: {
    readonly launchAtLogin: boolean;
    readonly preventSleepWhileRunning: boolean;
    readonly notifications: boolean;
  };
  readonly runtime: { readonly sleepPrevented: boolean };
  readonly errors: readonly string[];
}

export const DEFAULT_DESKTOP_PREFERENCES: DesktopPreferences = {
  launchAtLogin: false,
  preventSleepWhileRunning: false,
  notifyOnCompletion: true,
  notifyOnAttention: true,
  notificationSound: false,
};

export const DESKTOP_PREFERENCES_CHANNELS = {
  get: "praxa:desktop-preferences:get",
  update: "praxa:desktop-preferences:update",
  changed: "praxa:desktop-preferences:changed",
} as const;

export function normalizeDesktopPreferences(value: unknown): DesktopPreferences {
  const preferences = { ...DEFAULT_DESKTOP_PREFERENCES };
  if (typeof value !== "object" || value == null || Array.isArray(value)) return preferences;
  for (const key of Object.keys(preferences) as (keyof DesktopPreferences)[]) {
    const entry = (value as Record<string, unknown>)[key];
    if (typeof entry === "boolean") preferences[key] = entry;
  }
  return preferences;
}

export function parseDesktopPreferencesPatch(value: unknown): DesktopPreferencesPatch {
  if (typeof value !== "object" || value == null || Array.isArray(value)) throw new TypeError("Desktop preferences must be an object.");
  const patch: Record<string, boolean> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!Object.hasOwn(DEFAULT_DESKTOP_PREFERENCES, key) || typeof entry !== "boolean") throw new TypeError(`Invalid desktop preference: ${key}.`);
    patch[key] = entry;
  }
  return patch;
}
