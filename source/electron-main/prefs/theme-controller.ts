import { release } from "node:os";
import type { SandThemePreference } from "../../shared/desktop.js";

export type SandResolvedTheme = "light" | "dark";
export interface SandThemeState {
  readonly preference: SandThemePreference;
  readonly resolved: SandResolvedTheme;
  readonly nativeVibrancy?: boolean;
  readonly reducedTransparency?: boolean;
  readonly highContrast?: boolean;
}
export interface SandThemeSettingsStore {
  getThemePreference(): SandThemePreference;
  setThemePreference(preference: SandThemePreference): void;
}
export interface NativeThemePort {
  themeSource: SandThemePreference;
  readonly shouldUseDarkColors: boolean;
  readonly prefersReducedTransparency?: boolean;
  readonly shouldUseHighContrastColors?: boolean;
  on(event: "updated", listener: () => void): void;
  removeListener(event: "updated", listener: () => void): void;
}

export const WINDOW_BACKGROUND_BY_THEME: Readonly<Record<SandResolvedTheme, string>> = {
  light: "#FCFCFC",
  dark: "#0B0B0B",
};

export function windowBackgroundColorForResolvedTheme(theme: SandResolvedTheme): string {
  return WINDOW_BACKGROUND_BY_THEME[theme];
}

export function supportsNativeWindowMaterials(
  platform: NodeJS.Platform = process.platform,
  systemVersion: string = release(),
): boolean {
  if (platform === "darwin") return true;
  if (platform !== "win32") return false;
  // Electron's Mica API requires Windows 11 22H2 or later.
  const [major, minor, build] = systemVersion.split(".").map(Number);
  return major != null && (major > 10 || (major === 10 && (minor ?? 0) === 0 && (build ?? 0) >= 22_621));
}

export class SandThemeController {
  readonly #settingsStore: SandThemeSettingsStore;
  readonly #broadcastState: (state: SandThemeState) => void;
  readonly #nativeTheme: NativeThemePort;
  readonly #supportsNativeMaterials: boolean;
  readonly #listeners = new Set<(state: SandThemeState) => void>();
  #disposed = false;

  constructor(settingsStore: SandThemeSettingsStore, broadcastState: (state: SandThemeState) => void, nativeTheme: NativeThemePort, platform: NodeJS.Platform = process.platform) {
    this.#settingsStore = settingsStore;
    this.#broadcastState = broadcastState;
    this.#nativeTheme = nativeTheme;
    this.#supportsNativeMaterials = supportsNativeWindowMaterials(platform);
    this.#nativeTheme.themeSource = this.#settingsStore.getThemePreference();
    this.#nativeTheme.on("updated", this.#handleNativeThemeUpdated);
  }

  getState(): SandThemeState {
    const reducedTransparency = this.#nativeTheme.prefersReducedTransparency === true;
    const highContrast = this.#nativeTheme.shouldUseHighContrastColors === true;
    return {
      preference: this.#settingsStore.getThemePreference(),
      resolved: this.#resolveTheme(),
      nativeVibrancy: this.#supportsNativeMaterials && !reducedTransparency && !highContrast,
      reducedTransparency,
      highContrast,
    };
  }

  subscribe(listener: (state: SandThemeState) => void): () => void {
    this.#listeners.add(listener);
    return () => { this.#listeners.delete(listener); };
  }

  setPreference(preference: SandThemePreference): SandThemeState {
    this.#settingsStore.setThemePreference(preference);
    this.#nativeTheme.themeSource = preference;
    const state = this.getState();
    this.#publishState(state);
    return state;
  }

  getWindowBackgroundColor(): string {
    return windowBackgroundColorForResolvedTheme(this.#resolveTheme());
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#nativeTheme.removeListener("updated", this.#handleNativeThemeUpdated);
    this.#listeners.clear();
  }

  readonly #handleNativeThemeUpdated = (): void => {
    this.#publishState(this.getState());
  };
  #publishState(state: SandThemeState): void {
    if (this.#disposed) return;
    for (const listener of this.#listeners) listener(state);
    this.#broadcastState(state);
  }
  #resolveTheme(): SandResolvedTheme { return this.#nativeTheme.shouldUseDarkColors ? "dark" : "light"; }
}
