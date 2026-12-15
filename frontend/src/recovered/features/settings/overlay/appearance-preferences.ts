import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { DesktopBridge } from "../../../contracts/desktop-bridge";
import { codeThemeCss, normalizeCodeThemeId } from "./code-themes";

export const APPEARANCE_PREFERENCE_KEY = "sand.settings.appearance.v1";
export type AppearanceMode = "light" | "dark";
export type AppearanceFontStyle = "regular" | "medium" | "italic";
export interface AppearanceTheme {
  accent: string | null;
  background: string | null;
  foreground: string | null;
  sidebar: string | null;
  surface: string | null;
  secondaryForeground: string | null;
  icons: string | null;
  primary: string | null;
  secondary: string | null;
  glassTint: string | null;
  contrast: number;
  translucentSidebar: boolean;
  uiFont: string;
  contentFont: string;
  codeFont: string;
  codeTheme: string;
  uiFontStyle: AppearanceFontStyle;
  contentFontStyle: AppearanceFontStyle;
  codeFontStyle: AppearanceFontStyle;
}
export interface AppearancePreferences {
  schemaVersion: 1;
  light: AppearanceTheme;
  dark: AppearanceTheme;
  uiFontSize: number;
  contentFontSize: number;
  codeFontSize: number;
  pointerCursors: boolean;
  reduceMotion: "system" | "on" | "off";
  fontSmoothing: boolean;
}
const defaultTheme = (): AppearanceTheme => ({ accent: null, background: null, foreground: null, sidebar: null, surface: null, secondaryForeground: null, icons: null, primary: null, secondary: null, glassTint: null, contrast: 0, translucentSidebar: true, uiFont: "", contentFont: "", codeFont: "", codeTheme: "default", uiFontStyle: "regular", contentFontStyle: "regular", codeFontStyle: "regular" });
export const defaultAppearancePreferences = (): AppearancePreferences => ({ schemaVersion: 1, light: defaultTheme(), dark: defaultTheme(), uiFontSize: 13, contentFontSize: 17, codeFontSize: 12, pointerCursors: true, reduceMotion: "system", fontSmoothing: true });
const record = (value: unknown): Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const bounded = (value: unknown, fallback: number, min: number, max: number): number => typeof value === "number" && Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value))) : fallback;
const color = (value: unknown): string | null => typeof value === "string" && /^#[\da-f]{6}$/i.test(value) ? value : null;
const font = (value: unknown): string => typeof value === "string" && /^[\w\s,'".\-]{0,160}$/.test(value) ? value.trim() : "";
const fontStyle = (value: unknown): AppearanceFontStyle => value === "medium" || value === "italic" ? value : "regular";
const normalizeTheme = (value: unknown): AppearanceTheme => {
  const input = record(value);
  return { accent: color(input.accent), background: color(input.background), foreground: color(input.foreground), sidebar: color(input.sidebar), surface: color(input.surface), secondaryForeground: color(input.secondaryForeground), icons: color(input.icons), primary: color(input.primary), secondary: color(input.secondary), glassTint: color(input.glassTint), contrast: bounded(input.contrast, 0, 0, 100), translucentSidebar: input.translucentSidebar !== false, uiFont: font(input.uiFont), contentFont: font(input.contentFont), codeFont: font(input.codeFont), codeTheme: normalizeCodeThemeId(input.codeTheme), uiFontStyle: fontStyle(input.uiFontStyle), contentFontStyle: fontStyle(input.contentFontStyle), codeFontStyle: fontStyle(input.codeFontStyle) };
};
export function normalizeAppearancePreferences(value: unknown): AppearancePreferences {
  const input = record(value);
  return { schemaVersion: 1, light: normalizeTheme(input.light), dark: normalizeTheme(input.dark), uiFontSize: bounded(input.uiFontSize, 13, 10, 22), contentFontSize: bounded(input.contentFontSize, 17, 12, 28), codeFontSize: bounded(input.codeFontSize, 12, 10, 24), pointerCursors: input.pointerCursors !== false, reduceMotion: input.reduceMotion === "on" || input.reduceMotion === "off" ? input.reduceMotion : "system", fontSmoothing: input.fontSmoothing !== false };
}
export function parseAppearanceImport(text: string): AppearancePreferences {
  if (text.length > 32_768) throw new Error("Theme data is too large.");
  const input = record(JSON.parse(text));
  if (input.schemaVersion !== 1 || input.light == null || input.dark == null) throw new Error("Use a Praxa appearance theme copied from these settings.");
  for (const mode of ["light", "dark"] as const) {
    const theme = record(input[mode]);
    for (const key of ["accent", "background", "foreground", "sidebar", "surface", "secondaryForeground", "icons", "primary", "secondary", "glassTint"]) if (theme[key] != null && color(theme[key]) == null) throw new Error(`Invalid ${mode} ${key}. Use a six-digit hex color.`);
    if (theme.codeTheme != null && normalizeCodeThemeId(theme.codeTheme) !== theme.codeTheme) throw new Error(`Invalid ${mode} code theme. Choose one of the available coding themes.`);
    for (const key of ["uiFont", "contentFont", "codeFont"]) if (typeof theme[key] === "string" && font(theme[key]) !== theme[key].trim()) throw new Error(`Invalid ${mode} font value.`);
  }
  return normalizeAppearancePreferences(input);
}

interface AppearanceSnapshot { preferences: AppearancePreferences; loaded: boolean; pending: boolean; error: string | null }
type Persistence = DesktopBridge["agent"]["clientPersistence"];
function createAppearanceStore(persistence: Persistence | null) {
  let snapshot: AppearanceSnapshot = { preferences: defaultAppearancePreferences(), loaded: false, pending: false, error: null };
  let loadPromise: Promise<void> | null = null;
  const listeners = new Set<() => void>();
  const publish = (next: AppearanceSnapshot) => { snapshot = next; listeners.forEach((listener) => listener()); };
  const load = (): Promise<void> => loadPromise ??= (async () => {
    try {
      const raw = await persistence?.read(APPEARANCE_PREFERENCE_KEY);
      publish({ ...snapshot, preferences: raw ? normalizeAppearancePreferences(JSON.parse(raw)) : defaultAppearancePreferences(), loaded: true, error: null });
    } catch (reason) { publish({ ...snapshot, loaded: false, error: `Could not load appearance: ${reason instanceof Error ? reason.message : String(reason)}` }); }
  })();
  return {
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getSnapshot: () => snapshot,
    load,
    retry: () => { loadPromise = null; return load(); },
    save: async (value: AppearancePreferences) => {
      await load();
      if (!snapshot.loaded) throw new Error(snapshot.error ?? "Appearance preferences have not loaded.");
      if (snapshot.pending) throw new Error("Wait for the current appearance change to finish.");
      const previous = snapshot.preferences;
      const preferences = normalizeAppearancePreferences(value);
      publish({ ...snapshot, preferences, pending: true, error: null });
      try {
        if (persistence == null) throw new Error("Appearance settings require the desktop app.");
        await persistence.write(APPEARANCE_PREFERENCE_KEY, JSON.stringify(preferences));
        publish({ ...snapshot, pending: false });
      } catch (reason) {
        const error = `Could not save appearance: ${reason instanceof Error ? reason.message : String(reason)}`;
        publish({ ...snapshot, preferences: previous, pending: false, error });
        throw new Error(error);
      }
    }
  };
}
const stores = new WeakMap<Persistence, ReturnType<typeof createAppearanceStore>>();
const browserStore = createAppearanceStore(null);
function appearanceStore(bridge: DesktopBridge | null | undefined) {
  const persistence = bridge?.agent.clientPersistence;
  if (persistence == null) return browserStore;
  let store = stores.get(persistence);
  if (!store) { store = createAppearanceStore(persistence); stores.set(persistence, store); }
  return store;
}
export function useAppearanceSettings(bridge: DesktopBridge | null | undefined) {
  const store = useMemo(() => appearanceStore(bridge), [bridge]);
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  useEffect(() => { void store.load(); }, [store]);
  return { ...snapshot, save: store.save, retry: store.retry };
}

// Extra specificity keeps these user choices above the shared native palette,
// regardless of whether the preload or renderer installs its stylesheet last.
const CSS_ROOT = "html[data-theme][data-praxa-appearance][data-praxa-appearance]";
const UI_SCOPE = `${CSS_ROOT} :is(.cw-shell,.sand-settings-dialog,.ui-menu,.cw-data-dialog,.codex-skill-dialog,.cw-project-picker-menu,.cw-data-menu-panel)`;
const mix = (value: string, amount: number, other = "transparent") => `color-mix(in srgb,${value} ${amount}%,${other})`;
const material = (value: string, opacity: string) => `color-mix(in srgb,${value} ${opacity},transparent)`;
/** Choose the more legible of black and white for an arbitrary opaque fill. */
function onColor(value: string): string {
  const channels = [1, 3, 5].map(offset => parseInt(value.slice(offset, offset + 2), 16) / 255).map(channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4);
  const luminance = channels[0]! * .2126 + channels[1]! * .7152 + channels[2]! * .0722;
  return (luminance + .05) / .05 >= 1.05 / (luminance + .05) ? "#000000" : "#ffffff";
}
/** Null choices leave the existing palette, glass blur, lens and reflections intact. */
export function appearanceCss(preferences: AppearancePreferences, mode: AppearanceMode): string {
  const theme = preferences[mode];
  const declarations: string[] = [];
  const set = (name: string, value: string) => declarations.push(`${name}:${value}!important;`);
  const aliases = (names: readonly string[], value: string) => names.forEach(name => set(name, value));
  if (theme.background) {
    // Colors feed the shared material tokens; they do not replace their alpha.
    aliases(["--cursor-chrome", "--cursor-bg-chrome", "--codex-background"], theme.background);
    set("--glass-root-background", mix(theme.background, mode === "light" ? 16 : 42));
    set("--codex-shell", "var(--glass-root-background)");
  }
  const surface = theme.surface || theme.background;
  if (surface) {
    set("--praxa-tab-surface", surface);
    aliases(["--cursor-editor", "--cursor-bg-editor", "--cursor-bg-elevated", "--cursor-bg-input", "--cursor-bg-card", "--sand-bg-base", "--sand-bg-elevated", "--sand-fill-elevated", "--codex-surface", "--codex-form-card", "--codex-secondary-surface", "--glass-input-background", "--codex-composer-surface", "--cursor-text-code-block-background"], surface);
    set("--glass-surface-background", mix(surface, 92));
    set("--glass-toolbar-background", mix(surface, 84));
    set("--glass-composer-background", mix(surface, 75));
    set("--praxa-modal-material", mix(surface, 87.2));
    set("--codex-form-surface", "var(--glass-surface-background)");
  }
  const sidebar = theme.sidebar || theme.background;
  if (sidebar) {
    aliases(["--cursor-sidebar", "--cursor-bg-sidebar", "--sand-bg-subtle", "--glass-sidebar-tint"], sidebar);
    set("--glass-sidebar-background", "var(--glass-sidebar-tint)");
  }
  if (theme.foreground) {
    aliases(["--cursor-base", "--cursor-foreground", "--cursor-text-primary", "--sand-text-primary", "--codex-text", "--cursor-editor-foreground", "--cursor-terminal-foreground"], theme.foreground);
    if (!theme.icons) {
      set("--cursor-icon-primary", theme.foreground);
      for (const [tier, opacity] of [["secondary", 66], ["tertiary", 52], ["quaternary", 28]] as const) set(`--cursor-icon-${tier}`, mix(theme.foreground, opacity));
    }
  }
  if (theme.foreground || theme.secondaryForeground || theme.contrast) {
    const text = theme.foreground || "var(--cursor-base)";
    const secondaryText = theme.secondaryForeground || mix(text, 74 + theme.contrast * .26);
    const tertiaryText = theme.secondaryForeground ? mix(theme.secondaryForeground, 82 + theme.contrast * .18) : mix(text, 60 + theme.contrast * .4);
    aliases(["--cursor-text-secondary", "--sand-text-secondary", "--codex-muted", "--codex-secondary"], secondaryText);
    aliases(["--cursor-text-tertiary", "--sand-text-tertiary", "--codex-tertiary", "--codex-text-tertiary"], tertiaryText);
    set("--cursor-text-quaternary", theme.secondaryForeground ? mix(theme.secondaryForeground, 50 + theme.contrast * .5) : mix(text, 36 + theme.contrast * .64));
    set("--cursor-input-placeholder-foreground", "var(--cursor-text-quaternary)");
  }
  if (theme.icons) {
    set("--cursor-icon-primary", theme.icons);
    for (const [tier, opacity] of [["secondary", 66], ["tertiary", 52], ["quaternary", 28]] as const) set(`--cursor-icon-${tier}`, mix(theme.icons, opacity));
  }
  if (theme.accent) {
    aliases(["--cursor-accent", "--cursor-focus", "--cursor-bg-accent", "--cursor-text-accent", "--cursor-text-link", "--cursor-text-link-active", "--cursor-icon-accent-primary", "--sand-fill-accent", "--sand-text-accent", "--sand-fg-accent", "--color-text-info", "--sand-border-accent", "--codex-focus"], theme.accent);
    set("--praxa-accent-foreground", onColor(theme.accent));
    set("--cursor-icon-accent-secondary", mix(theme.accent, 70));
    aliases(["--cursor-bg-accent-hover", "--sand-fill-accent-hover"], mix(theme.accent, 90, "var(--cursor-base)"));
    for (const [tier, opacity] of [["secondary", 24], ["tertiary", 12], ["quaternary", 8], ["quinary", 4]] as const) set(`--cursor-bg-accent-${tier}`, mix(theme.accent, opacity));
    set("--sand-fill-accent-subtle", mix(theme.accent, 12));
    aliases(["--sand-fill-accent-disabled", "--sand-fill-accent-subtle-hover", "--sand-border-accent-subtle", "--sand-text-accent-disabled"], mix(theme.accent, 32));
    set("--sand-fill-accent-subtle-disabled", mix(theme.accent, 8));
    aliases(["--cursor-stroke-focused", "--sand-border-focus"], mix(theme.accent, 56));
    for (const [tier, opacity] of [["", 56], ["-secondary", 32], ["-tertiary", 20]] as const) set(`--cursor-stroke-accent${tier}`, mix(theme.accent, opacity));
  }
  const primary = theme.primary || theme.accent;
  if (primary) {
    aliases(["--cursor-button-background", "--cursor-button-primary-background", "--sand-fill-primary"], primary);
    aliases(["--cursor-action-label", "--cursor-text-on-primary", "--cursor-button-foreground", "--cursor-button-primary-foreground", "--sand-text-on-primary", "--sand-text-on-color"], onColor(primary));
    const hover = mix(primary, 90, onColor(primary));
    aliases(["--cursor-button-hover-background", "--cursor-button-primary-hover-background", "--cursor-button-primary-active-background", "--sand-fill-primary-hover"], hover);
    set("--sand-fill-primary-disabled", mix(primary, 45));
  }
  if (theme.secondary) {
    aliases(["--cursor-button-secondary-background", "--sand-fill-secondary", "--sand-fill-secondary-solid"], theme.secondary);
    set("--cursor-button-secondary-foreground", onColor(theme.secondary));
    aliases(["--cursor-button-secondary-hover-background", "--sand-fill-secondary-hover"], mix(theme.secondary, 90, onColor(theme.secondary)));
    set("--sand-fill-secondary-disabled", mix(theme.secondary, 45));
  }
  if (theme.glassTint) {
    const tint = theme.glassTint;
    set("--praxa-tab-surface", mix(tint, 18, "var(--cursor-bg-chrome)"));
    set("--glass-root-background", mix(tint, mode === "light" ? 16 : 42));
    set("--codex-shell", "var(--glass-root-background)");
    set("--glass-sidebar-tint", mix(tint, 20, "var(--cursor-bg-sidebar)"));
    set("--glass-sidebar-background", "var(--glass-sidebar-tint)");
    set("--glass-main-background", material(mix(tint, 10, "var(--cursor-bg-chrome)"), "var(--glass-page-opacity)"));
    const tintedSurface = mix(tint, 18, "var(--cursor-bg-elevated)");
    set("--glass-conversation-background", mix(tintedSurface, 38));
    set("--glass-surface-background", mix(tintedSurface, 92));
    set("--glass-toolbar-background", mix(tintedSurface, 84));
    set("--glass-input-background", tintedSurface);
    set("--glass-composer-background", mix(tintedSurface, 75));
    set("--praxa-modal-material", mix(tintedSurface, 87.2));
    set("--codex-form-surface", "var(--glass-surface-background)");
  }
  if (!theme.translucentSidebar) {
    set("--glass-sidebar-background", "var(--glass-sidebar-tint)");
    set("--glass-context-sidebar-opacity", "100%");
  }
  if (theme.uiFont) aliases(["--cursor-font-family-sans", "--codex-font-sans", "--font-ui-family"], `${theme.uiFont},-apple-system,BlinkMacSystemFont,sans-serif`);
  if (theme.codeFont) aliases(["--cursor-font-family-mono", "--cursor-font-family-monospace", "--font-code-family"], `${theme.codeFont},ui-monospace,monospace`);
  if (theme.contrast) {
    set("--cursor-stroke-secondary", mix("var(--cursor-base)", 12 + theme.contrast * .3));
    set("--cursor-stroke-tertiary", mix("var(--cursor-base)", 8 + theme.contrast * .3));
  }
  if (preferences.uiFontSize !== 13) {
    for (const [name, delta, lineDelta] of [["xs", -2, 1], ["sm", -1, 3], ["base", 0, 5], ["lg", 2, 11]] as const) {
      set(`--cursor-font-size-${name}`, `${preferences.uiFontSize + delta}px`);
      set(`--cursor-line-height-${name}`, `${preferences.uiFontSize + lineDelta}px`);
    }
    set("--font-ui-size", `${preferences.uiFontSize}px`);
  }
  if (preferences.contentFontSize !== 17) set("--codex-chat-font-size", `${preferences.contentFontSize}px`);
  if (preferences.codeFontSize !== 12) aliases(["--font-code-size", "--codex-chat-code-font-size"], `${preferences.codeFontSize}px`);
  let css = `${CSS_ROOT}{${declarations.join("")}}`;
  if (theme.accent) css += `${CSS_ROOT} .sand-virtual-transcript{--dot-user-fill:${theme.accent}!important}`;
  if (!theme.translucentSidebar) css += `${CSS_ROOT} :is(.cw-sidebar,.sand-settings-nav){backdrop-filter:none!important;-webkit-backdrop-filter:none!important}`;
  if ((sidebar || theme.glassTint) && theme.translucentSidebar) css += `${CSS_ROOT}[data-native-vibrancy="true"]{--glass-sidebar-background:${mix("var(--glass-sidebar-tint)", mode === "light" ? 37.8 : 32.4)}!important}`;
  if (surface || theme.background || sidebar || theme.glassTint) {
    // Respect the existing opaque accessibility fallback without changing blur ownership.
    const opaque = "--glass-page-opacity:100%!important;--glass-context-sidebar-opacity:100%!important;--glass-root-background:var(--cursor-bg-editor)!important;--glass-sidebar-background:var(--glass-sidebar-tint)!important;--glass-main-background:var(--cursor-bg-chrome)!important;--glass-conversation-background:var(--cursor-bg-elevated)!important;--glass-surface-background:var(--cursor-bg-elevated)!important;--glass-toolbar-background:var(--cursor-bg-elevated)!important;--glass-input-background:var(--cursor-bg-elevated)!important;--glass-composer-background:var(--cursor-bg-elevated)!important;--praxa-modal-material:var(--cursor-bg-elevated)!important;";
    css += `${CSS_ROOT}:is([data-reduced-transparency="true"],[data-high-contrast="true"]){${opaque}}@media(prefers-reduced-transparency:reduce){${CSS_ROOT}{${opaque}}}`;
  }
  // Chat composers own their Praxa Control material and foreground in composer-ui.css.
  if (primary) {
    const primarySelector = `${CSS_ROOT} :is(.sand-update-pill,.sand-settings-primary,.codex-plugin-primary-action,.cw-workspace-desktop__button--primary,.cw-sent-message-editor__action--send)`;
    css += `${primarySelector}{background:var(--cursor-button-primary-background)!important;color:var(--cursor-button-primary-foreground)!important}${primarySelector}:is(:hover,:focus-visible,:active):not(:disabled){background:var(--cursor-button-primary-hover-background)!important;color:var(--cursor-button-primary-foreground)!important}`;
  }
  if (theme.secondary) {
    const selector = `${CSS_ROOT} :is(.sand-kit-button[data-sentiment="neutral"][data-variant="secondary"],.cw-button,.cw-data-button):not(.cw-data-button--primary):not([data-sentiment="accent"]):not([data-sentiment="danger"])`;
    css += `${selector}{background:var(--cursor-button-secondary-background)!important;color:var(--cursor-button-secondary-foreground)!important}${selector}:is(:hover,:focus-visible,:active):not(:disabled){background:var(--cursor-button-secondary-hover-background)!important;color:var(--cursor-button-secondary-foreground)!important}`;
  }
  if (theme.accent) {
    css += `${CSS_ROOT} :is(button,[role="button"],[role="tab"],[role^="menuitem"],input,textarea,select):focus-visible{outline-color:var(--cursor-stroke-focused)!important}${CSS_ROOT} .sand-inserted-chip[data-sentiment="accent"]{color:var(--cursor-text-accent)!important;background:var(--cursor-bg-accent-tertiary)!important}`;
    css += `${CSS_ROOT} .sand-kit-button[data-sentiment="accent"][data-variant="primary"]{background:var(--cursor-bg-accent)!important;color:var(--praxa-accent-foreground)!important}${CSS_ROOT} .sand-kit-button[data-sentiment="accent"][data-variant="secondary"]{background:var(--cursor-bg-accent-secondary)!important;color:var(--cursor-text-accent)!important}`;
  }
  const contentSelector = `${CSS_ROOT} .cw-shell .sand-virtual-transcript`;
  const proseSelector = `${contentSelector} :is(.sand-message,.sand-assistant-prose-bubble,.sand-message-prose),${CSS_ROOT} .cw-file-markdown`;
  const contentFont = theme.contentFont || theme.uiFont;
  if (theme.uiFont) css += `${CSS_ROOT} :is(.calendar-page,.calendar-sidebar,.cw-calendar-editor){font-family:var(--cursor-font-family-sans)!important}${UI_SCOPE} :is(button,input,textarea,select){font-family:var(--cursor-font-family-sans)!important}`;
  if (contentFont) css += `${contentSelector}{--dot-message-font:${contentFont},sans-serif!important}${proseSelector}{font-family:${contentFont},sans-serif!important}`;
  if (preferences.uiFontSize !== 13) css += `${CSS_ROOT} .cw-sidebar{--cw-sidebar-font-size:${preferences.uiFontSize + 1}px!important;--cw-sidebar-line-height:${preferences.uiFontSize + 7}px!important}${CSS_ROOT} .sand-settings-dialog{font-size:var(--cursor-font-size-base)!important;line-height:var(--cursor-line-height-base)!important}${CSS_ROOT} .sand-settings-dialog :is(button,input,textarea,select,.sand-settings-description,.sand-settings-copy,.sand-settings-nav__heading){font-size:var(--cursor-font-size-base)!important;line-height:var(--cursor-line-height-base)!important}${CSS_ROOT} .cw-chat-composer .sand-prompt-field{font-size:${preferences.uiFontSize + 1}px!important;line-height:${preferences.uiFontSize + 7}px!important}`;
  if (preferences.contentFontSize !== 17) css += `${proseSelector}{font-size:${preferences.contentFontSize}px!important;line-height:${Math.round(preferences.contentFontSize * 1.3)}px!important;--conversation-font-size:${preferences.contentFontSize}px!important;--conversation-line-height:${Math.round(preferences.contentFontSize * 1.3)}px!important}`;
  if (preferences.codeFontSize !== 12 || theme.codeFont || theme.codeFontStyle !== "regular") css += `${CSS_ROOT} :is(pre,code,.cm-editor,.cm-content,.sand-code-block,.cw-file-code,.praxa-provider-settings__path,.cw-canonical-vault__setup-key):not(.settings-code-theme-preview):not(.settings-code-theme-preview *){font-size:${preferences.codeFontSize}px!important;line-height:1.6!important;font-family:var(--cursor-font-family-mono)!important;font-weight:${theme.codeFontStyle === "medium" ? 500 : 400}!important;font-style:${theme.codeFontStyle === "italic" ? "italic" : "normal"}!important}`;
  if (theme.uiFontStyle !== "regular") css += `${UI_SCOPE},${UI_SCOPE} :is(button,input,textarea,select,label,legend,p,h1,h2,h3,h4,h5,h6,span,a,li,summary):not(.ui-icon):not(.sand-virtual-transcript *):not(.sand-prompt-field *):not(pre *):not(code *):not(.settings-code-theme-preview *){font-weight:${theme.uiFontStyle === "medium" ? 500 : 400}!important;font-style:${theme.uiFontStyle === "italic" ? "italic" : "normal"}!important}`;
  if (theme.contentFontStyle !== "regular") css += `${proseSelector}{font-weight:${theme.contentFontStyle === "medium" ? 500 : 400}!important;font-style:${theme.contentFontStyle === "italic" ? "italic" : "normal"}!important}`;
  css += codeThemeCss(theme.codeTheme, mode).replace(":root", CSS_ROOT);
  if (!preferences.pointerCursors) css += `${CSS_ROOT} :is(button,[role=button],a,summary,select){cursor:default!important}`;
  css += `${CSS_ROOT},${CSS_ROOT} .sand-shell{-webkit-font-smoothing:${preferences.fontSmoothing ? "subpixel-antialiased" : "antialiased"}!important}`;
  if (theme.uiFontStyle !== "regular") css += `${CSS_ROOT}{--praxa-tab-font-weight:${theme.uiFontStyle === "medium" ? 500 : 400}!important}`;
  if (preferences.reduceMotion !== "system") css += `${CSS_ROOT}{--praxa-tabs-motion:${preferences.reduceMotion === "on" ? 0 : 1}!important}`;
  const motionCss = `${CSS_ROOT} *,${CSS_ROOT} *::before,${CSS_ROOT} *::after{animation-duration:.001ms!important;animation-iteration-count:1!important;transition-duration:.001ms!important;scroll-behavior:auto!important}`;
  if (preferences.reduceMotion === "on") css += motionCss;
  else if (preferences.reduceMotion === "system") css += `@media(prefers-reduced-motion:reduce){${motionCss}}`;
  else css += `@media(prefers-reduced-motion:reduce){${contentSelector} .sand-message-row[data-message-enter="true"]{animation:sand-imessage-enter .26s cubic-bezier(.2,.8,.2,1) backwards}${contentSelector} :is(.sand-message-typing__dot,.sand-typing-indicator>span){animation:sand-imessage-typing 1.15s ease-in-out infinite}${contentSelector} :is(.sand-message-typing__dot,.sand-typing-indicator>span):nth-child(2){animation-delay:.15s}${contentSelector} :is(.sand-message-typing__dot,.sand-typing-indicator>span):nth-child(3){animation-delay:.3s}${contentSelector} .sand-message-receipt>span{animation:sand-imessage-receipt .16s ease-out}}`;
  return css;
}
export function useAppearancePreferences(bridge: DesktopBridge | null | undefined, resolvedTheme: AppearanceMode): void {
  const { preferences } = useAppearanceSettings(bridge);
  useEffect(() => {
    if (typeof document === "undefined") return;
    const style = document.createElement("style");
    style.id = "praxa-appearance-preferences";
    style.textContent = appearanceCss(preferences, resolvedTheme);
    document.documentElement.dataset.praxaAppearance = "true";
    document.documentElement.dataset.praxaReduceMotion = preferences.reduceMotion;
    document.documentElement.dataset.praxaCodeTheme = preferences[resolvedTheme].codeTheme;
    document.head.appendChild(style);
    return () => { style.remove(); delete document.documentElement.dataset.praxaAppearance; delete document.documentElement.dataset.praxaReduceMotion; delete document.documentElement.dataset.praxaCodeTheme; };
  }, [preferences, resolvedTheme]);
}
