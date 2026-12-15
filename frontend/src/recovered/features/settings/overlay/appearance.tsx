import { ThemeTab, ThemeTabs } from "../../../ui/theme-tabs";
import { useEffect, useState, type ReactNode } from "react";
import type { DesktopBridge, ThemePreference } from "../../../contracts/desktop-bridge";
import { SandSwitch } from "../../../ui/sand-form-primitives";
import { SandSelect } from "../../../ui/sand-floating-primitives";
import { ThemePreferencePicker } from "./panels";
import { defaultAppearancePreferences, parseAppearanceImport, useAppearanceSettings, type AppearanceFontStyle, type AppearanceMode, type AppearancePreferences, type AppearanceTheme } from "./appearance-preferences";
import { ThemeColorPicker } from "./theme-color-picker";
import { CODE_THEME_OPTIONS } from "./code-themes";
import { CodeThemePreview } from "./code-theme-preview";
import "./appearance.css";

const DEFAULT_ACCENT = "#599ce7";
const COLOR_KEYS = ["accent", "background", "sidebar", "surface", "foreground", "secondaryForeground", "icons", "primary", "secondary", "glassTint"] as const;
const INTERFACE_PRESETS = [
  { value: "light", label: "Light", mode: "light", background: "#F7F7F8", foreground: "#282A30", accent: "#5E6AD2" },
  { value: "pure-light", label: "Pure Light", mode: "light", background: "#FFFFFF", foreground: "#222326", accent: "#5E6AD2" },
  { value: "dark", label: "Dark", mode: "dark", background: "#191A23", foreground: "#ECECF1", accent: "#8A8FDD" },
  { value: "magic-blue", label: "Magic Blue", mode: "dark", background: "#0B0E14", foreground: "#E2E4E7", accent: "#4A96E2" },
  { value: "classic-dark", label: "Classic Dark", mode: "dark", background: "#202124", foreground: "#E8EAED", accent: "#8A8FDD" },
] as const;
function interfacePreset(current: AppearanceTheme): string {
  if (COLOR_KEYS.every(key => current[key] == null) && current.contrast === 0) return "default";
  return INTERFACE_PRESETS.find(preset => current.background?.toUpperCase() === preset.background && current.foreground?.toUpperCase() === preset.foreground && current.accent?.toUpperCase() === preset.accent && COLOR_KEYS.filter(key => !["background", "foreground", "accent"].includes(key)).every(key => current[key] == null) && current.contrast === 0)?.value ?? "custom";
}

// Inventory: installed Codex general-settings-4f1402fc1fbd.js, AppearanceSettings.
export interface AppearanceSettingsPanelProps {
  bridge: DesktopBridge;
  theme: ThemePreference;
  onThemeChange(theme: ThemePreference): void | Promise<unknown>;
}
function Row({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return <div className="praxa-appearance__row"><div className="praxa-appearance__copy"><span>{title}</span>{description ? <small>{description}</small> : null}</div><div className="praxa-appearance__control">{children}</div></div>;
}
function NumberControl({ label, value, min, max, disabled, onChange }: { label: string; value: number; min: number; max: number; disabled: boolean; onChange(value: number): void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const next = Number(draft);
    if (!draft || !Number.isFinite(next)) { setDraft(String(value)); return; }
    const clamped = Math.max(min, Math.min(max, Math.round(next)));
    setDraft(String(clamped));
    if (clamped !== value) onChange(clamped);
  };
  return <span className="praxa-appearance__number"><input aria-label={label} disabled={disabled} max={max} min={min} onBlur={commit} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} step={1} type="number" value={draft}/><span>px</span></span>;
}
function ContrastControl({ value, disabled, mode, onChange }: { value: number; disabled: boolean; mode: AppearanceMode; onChange(value: number): void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => { if (draft !== value) onChange(draft); };
  return <span className="praxa-appearance__contrast"><input aria-label={`${mode} contrast`} disabled={disabled} min={0} max={100} onBlur={commit} onChange={(event) => setDraft(Number(event.target.value))} onPointerUp={commit} onKeyUp={commit} type="range" value={draft}/><output>{draft}</output></span>;
}
const FONT_OPTIONS = [{ value: "", label: "System" }, { value: "Inter", label: "Inter" }, { value: "Helvetica Neue", label: "Helvetica Neue" }, { value: "Arial", label: "Arial" }, { value: "Georgia", label: "Georgia" }, { value: "Menlo", label: "Menlo" }, { value: "Monaco", label: "Monaco" }];
function FontControl({ label, value, style, disabled, content, code, onChange, onStyleChange }: { label: string; value: string; style: AppearanceFontStyle; disabled: boolean; content?: boolean; code?: boolean; onChange(value: string): void; onStyleChange(value: AppearanceFontStyle): void }) {
  const known = FONT_OPTIONS.some((option) => option.value === value);
  const [custom, setCustom] = useState(!known);
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setDraft(value); setCustom(!FONT_OPTIONS.some((option) => option.value === value)); }, [value]);
  const commit = () => {
    if (!/^[\w\s,'".\-]{0,160}$/.test(draft)) { setError("Enter a font family name."); return; }
    setError(null);
    if (draft.trim() !== value) onChange(draft.trim());
  };
  return <div className="praxa-appearance__font">
    <div><SandSelect ariaLabel={label} className="ui-select-trigger praxa-appearance__font-family" disabled={disabled} value={custom ? "custom" : value} onValueChange={(next) => { if (next === "custom") setCustom(true); else { setCustom(false); onChange(next); } }} options={[...FONT_OPTIONS.map((option) => ({ ...option, label: option.value === "" ? content ? "Same as UI font" : code ? "System monospace" : "System" : option.label })), { value: "custom", label: "Custom font…" }]} />
    <SandSelect<AppearanceFontStyle> ariaLabel={`${label} style`} className="ui-select-trigger praxa-appearance__font-style" disabled={disabled} onValueChange={onStyleChange} value={style} options={[{ value: "regular", label: "Regular" }, { value: "medium", label: "Medium" }, { value: "italic", label: "Italic" }]} /></div>
    {custom ? <input aria-label={`Custom ${label.toLowerCase()}`} disabled={disabled} maxLength={160} onBlur={commit} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} placeholder="Installed font family" value={draft}/> : null}
    {error ? <small role="alert">{error}</small> : null}
  </div>;
}
export function AppearanceSettingsPanel({ bridge, theme, onThemeChange }: AppearanceSettingsPanelProps) {
  const { preferences, loaded, pending, error, save, retry } = useAppearanceSettings(bridge);
  const [mode, setMode] = useState<AppearanceMode>(theme === "system" ? bridge.theme.initial.resolved : theme);
  const [customSelected, setCustomSelected] = useState(false);
  const [themePending, setThemePending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const disabled = !loaded || pending || themePending;
  const current = preferences[mode];
  const persist = (next: AppearancePreferences) => { setNotice(null); setActionError(null); void save(next).catch(() => undefined); };
  const update = <K extends keyof AppearancePreferences>(key: K, value: AppearancePreferences[K]) => persist({ ...preferences, [key]: value });
  const updateTheme = <K extends keyof AppearanceTheme>(key: K, value: AppearanceTheme[K]) => { if (COLOR_KEYS.includes(key as typeof COLOR_KEYS[number]) || key === "contrast") setCustomSelected(true); update(mode, { ...current, [key]: value }); };
  const changeTheme = async (value: ThemePreference) => {
    setThemePending(true); setActionError(null);
    try { await onThemeChange(value); if (value !== "system") { setMode(value); setCustomSelected(false); } } catch (reason) { setActionError(reason instanceof Error ? reason.message : String(reason)); } finally { setThemePending(false); }
  };
  const applyPreset = async (id: string) => {
    if (id === "custom") { setCustomSelected(true); return; }
    const preset = INTERFACE_PRESETS.find(candidate => candidate.value === id);
    const targetMode = preset?.mode ?? mode;
    const nextTheme = { ...preferences[targetMode], contrast: 0 };
    for (const key of COLOR_KEYS) nextTheme[key] = null;
    if (preset) Object.assign(nextTheme, { background: preset.background, foreground: preset.foreground, accent: preset.accent });
    setThemePending(true); setNotice(null); setActionError(null);
    try {
      await save({ ...preferences, [targetMode]: nextTheme });
      setCustomSelected(false);
      setMode(targetMode);
      if (preset) await onThemeChange(targetMode);
    } catch (reason) { setActionError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setThemePending(false); }
  };
  const copyTheme = async () => {
    try { await navigator.clipboard.writeText(JSON.stringify(preferences, null, 2)); setNotice("Appearance theme copied."); setActionError(null); } catch { setActionError("Could not copy the theme. Clipboard access is unavailable."); }
  };
  const importTheme = async () => {
    try { const next = parseAppearanceImport(importText); await save(next); setImportOpen(false); setImportText(""); setNotice("Appearance theme imported."); setActionError(null); } catch (reason) { setActionError(reason instanceof Error ? reason.message : String(reason)); }
  };
  const reset = async () => {
    setActionError(null); setNotice(null);
    setThemePending(true);
    try { await save(defaultAppearancePreferences()); await onThemeChange("system"); setCustomSelected(false); setNotice("Appearance reset to defaults."); } catch (reason) { setActionError(reason instanceof Error ? reason.message : String(reason)); } finally { setThemePending(false); }
  };
  return <div className="praxa-appearance">
    {error || actionError ? <div className="praxa-appearance__error" role="alert">{actionError ?? error}{error ? <button onClick={() => void retry()} type="button">Retry</button> : null}</div> : null}
    {notice ? <p className="praxa-appearance__notice" role="status">{notice}</p> : null}
    <section aria-label="Interface and theme"><h3>Interface and theme</h3><Row title="Mode" description="Choose light, dark, or follow your system."><ThemePreferencePicker disabled={disabled} onChange={(value) => void changeTheme(value)} value={theme}/></Row>
      <div className="praxa-appearance__theme-heading"><div><span>Separate light and dark modes</span><small>Choose colors and fonts for each.</small></div><ThemeTabs className="praxa-appearance__segments" density="compact" role="group" aria-label="Theme to customize">{(["light", "dark"] as const).map((value) => <ThemeTab role="button" selected={mode === value} aria-pressed={mode === value} key={value} onClick={() => { setMode(value); setCustomSelected(false); }} type="button">{value === "light" ? "Light" : "Dark"}</ThemeTab>)}</ThemeTabs></div>
      <Row title="Interface theme" description="Start with a preset, then make it your own."><SandSelect ariaLabel="Interface theme" className="ui-select-trigger praxa-appearance__preset" disabled={disabled} value={customSelected ? "custom" : interfacePreset(current)} onValueChange={value => void applyPreset(value)} options={[{ value: "default", label: "Praxa (default)" }, ...INTERFACE_PRESETS, { value: "custom", label: "Custom" }]} /></Row>
      <div className="praxa-appearance__preview" data-mode={mode} style={{ background: current.background ?? (mode === "dark" ? "#141414" : "#F8F8F8"), color: current.foreground ?? (mode === "dark" ? "#F0F0F0" : "#141414"), fontFamily: current.uiFont || undefined }}><span className="praxa-appearance__preview-sidebar" style={{ background: current.sidebar ?? undefined, color: current.icons ?? undefined }}><i/><i/><i/></span><span><strong>Make something great</strong><small style={{ color: current.secondaryForeground ?? undefined }}>Your workspace, your style.</small><span className="praxa-appearance__preview-bubble" style={{ background: current.primary ?? current.accent ?? DEFAULT_ACCENT }}>Ready when you are.</span></span></div>
      <p className="praxa-appearance__hint">Colors apply to {mode} mode. Reset any color to use Praxa’s default.</p>
      <Row title="Accent"><ThemeColorPicker label={`${mode} accent color`} value={current.accent} fallback={DEFAULT_ACCENT} disabled={disabled} onChange={(value) => updateTheme("accent", value)}/></Row>
      <Row title="App shell"><ThemeColorPicker label={`${mode} background color`} value={current.background} fallback={mode === "dark" ? "#141414" : "#F8F8F8"} disabled={disabled} onChange={(value) => updateTheme("background", value)}/></Row>
      <Row title="Sidebar"><ThemeColorPicker label={`${mode} sidebar color`} value={current.sidebar} fallback={current.background ?? (mode === "dark" ? "#181818" : "#F3F3F3")} disabled={disabled} onChange={(value) => updateTheme("sidebar", value)}/></Row>
      <Row title="Surfaces" description="Cards, inputs, menus, and dialogs."><ThemeColorPicker label={`${mode} surface color`} value={current.surface} fallback={mode === "dark" ? "#181818" : "#FCFCFC"} disabled={disabled} onChange={(value) => updateTheme("surface", value)}/></Row>
      <Row title="Text"><ThemeColorPicker label={`${mode} foreground color`} value={current.foreground} fallback={mode === "dark" ? "#F0F0F0" : "#141414"} disabled={disabled} onChange={(value) => updateTheme("foreground", value)}/></Row>
      <Row title="Secondary text"><ThemeColorPicker label={`${mode} secondary text color`} value={current.secondaryForeground} fallback={mode === "dark" ? "#B7B7B7" : "#4F4F4F"} disabled={disabled} onChange={(value) => updateTheme("secondaryForeground", value)}/></Row>
      <Row title="Icons"><ThemeColorPicker label={`${mode} icon color`} value={current.icons} fallback={current.foreground ?? (mode === "dark" ? "#F0F0F0" : "#141414")} disabled={disabled} onChange={(value) => updateTheme("icons", value)}/></Row>
      <Row title="Primary buttons"><ThemeColorPicker label={`${mode} primary color`} value={current.primary} fallback={current.accent ?? DEFAULT_ACCENT} disabled={disabled} onChange={(value) => updateTheme("primary", value)}/></Row>
      <Row title="Secondary buttons"><ThemeColorPicker label={`${mode} secondary color`} value={current.secondary} fallback={mode === "dark" ? "#262626" : "#E5E5E5"} disabled={disabled} onChange={(value) => updateTheme("secondary", value)}/></Row>
      <Row title="Glass tint" description="Tint the glass while retaining blur and reflections."><ThemeColorPicker label={`${mode} glass tint color`} value={current.glassTint} fallback={current.background ?? (mode === "dark" ? "#141414" : "#F8F8F8")} disabled={disabled} onChange={(value) => updateTheme("glassTint", value)}/></Row>
      <Row title="Contrast" description="Increase secondary text and border contrast."><ContrastControl mode={mode} value={current.contrast} disabled={disabled} onChange={(value) => updateTheme("contrast", value)}/></Row>
      <Row title="Translucent sidebar"><SandSwitch label={`${mode} translucent sidebar`} checked={current.translucentSidebar} disabled={disabled} onCheckedChange={(value) => updateTheme("translucentSidebar", value)}/></Row>
    </section>
    <section aria-label="Code theme"><h3>Code theme</h3>
      <Row title="Code theme" description="Use the interface theme or choose a syntax color scheme."><SandSelect ariaLabel="Code theme" className="ui-select-trigger praxa-appearance__code-theme" disabled={disabled} value={current.codeTheme} onValueChange={value => updateTheme("codeTheme", value)} options={CODE_THEME_OPTIONS} /></Row>
      <CodeThemePreview themeId={current.codeTheme} mode={mode} fontFamily={current.codeFont || undefined} fontSize={preferences.codeFontSize} fontStyle={current.codeFontStyle}/>
    </section>
    <section aria-label="Fonts"><h3>Fonts</h3><p className="praxa-appearance__hint">Font choices apply to {mode} mode. Custom fonts must be installed on this computer.</p>
      <Row title="UI font"><FontControl label={`${mode} UI font`} value={current.uiFont} style={current.uiFontStyle} disabled={disabled} onChange={(value) => updateTheme("uiFont", value)} onStyleChange={(value) => updateTheme("uiFontStyle", value)}/></Row>
      <Row title="Content font"><FontControl content label={`${mode} content font`} value={current.contentFont} style={current.contentFontStyle} disabled={disabled} onChange={(value) => updateTheme("contentFont", value)} onStyleChange={(value) => updateTheme("contentFontStyle", value)}/></Row>
      <Row title="Code font"><FontControl code label={`${mode} code font`} value={current.codeFont} style={current.codeFontStyle} disabled={disabled} onChange={(value) => updateTheme("codeFont", value)} onStyleChange={(value) => updateTheme("codeFontStyle", value)}/></Row>
      <Row title="UI font size" description="Base size for the app interface."><NumberControl label="UI font size" value={preferences.uiFontSize} min={10} max={22} disabled={disabled} onChange={(value) => update("uiFontSize", value)}/></Row>
      <Row title="Content font size" description="Text in chats and document previews."><NumberControl label="Content font size" value={preferences.contentFontSize} min={12} max={28} disabled={disabled} onChange={(value) => update("contentFontSize", value)}/></Row>
      <Row title="Code font size" description="Code in chats and file previews."><NumberControl label="Code font size" value={preferences.codeFontSize} min={10} max={24} disabled={disabled} onChange={(value) => update("codeFontSize", value)}/></Row>
    </section>
    <section aria-label="Accessibility"><h3>Accessibility</h3><Row title="Use pointer cursors" description="Show a pointer over interactive elements."><SandSwitch label="Use pointer cursors" checked={preferences.pointerCursors} disabled={disabled} onCheckedChange={(value) => update("pointerCursors", value)}/></Row>
      <Row title="Reduce motion" description="Reduce animations or match your system."><SandSelect<AppearancePreferences["reduceMotion"]> ariaLabel="Reduce motion" className="ui-select-trigger" disabled={disabled} onValueChange={(next) => update("reduceMotion", next)} value={preferences.reduceMotion} options={[{ value: "system", label: "System" }, { value: "on", label: "On" }, { value: "off", label: "Off" }]} /></Row>
      {bridge.platform === "darwin" ? <Row title="Font smoothing" description="Use native macOS font anti-aliasing."><SandSwitch label="Font smoothing" checked={preferences.fontSmoothing} disabled={disabled} onCheckedChange={(value) => update("fontSmoothing", value)}/></Row> : null}
    </section>
    <section aria-label="Manage appearance"><h3>Manage appearance</h3><div className="praxa-appearance__actions"><button disabled={disabled} onClick={() => void copyTheme()} type="button">Copy</button><button disabled={disabled} onClick={() => { setImportOpen(!importOpen); setActionError(null); }} type="button">Import</button><button disabled={disabled} onClick={() => void reset()} type="button">Reset</button></div>
      {importOpen ? <div className="praxa-appearance__import"><label htmlFor="praxa-appearance-import">Paste a Praxa appearance theme</label><textarea autoFocus id="praxa-appearance-import" disabled={disabled} maxLength={32768} onChange={(event) => setImportText(event.target.value)} placeholder='{"schemaVersion":1,…}' rows={7} value={importText}/><div><button disabled={disabled} onClick={() => setImportOpen(false)} type="button">Cancel</button><button className="sand-settings-primary" disabled={disabled || !importText.trim()} onClick={() => void importTheme()} type="button">Import</button></div></div> : null}
    </section>
  </div>;
}
