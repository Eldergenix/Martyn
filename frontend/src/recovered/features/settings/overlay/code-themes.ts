import { bundledThemes } from "shiki/themes";
import type { BundledTheme, ThemeRegistration } from "shiki/types";
import { CODE_THEME_PALETTES, type CodeThemePalette } from "./code-theme-palettes";

export interface CodeThemeOption { readonly value: string; readonly label: string; readonly mode?: "light" | "dark" }

/** Community palettes use the original TextMate themes, including language-specific rules. */
export const CODE_THEME_OPTIONS: readonly CodeThemeOption[] = [
  { value: "default", label: "Praxa (Default)" },
  { value: "linear-light", label: "Linear Light", mode: "light" },
  { value: "linear-dark", label: "Linear Dark", mode: "dark" },
  { value: "linear-colorblind", label: "Linear Colorblind", mode: "dark" },
  { value: "linear-midnight", label: "Linear Midnight", mode: "dark" },
  { value: "andromeda", label: "Andromeda", mode: "dark" },
  { value: "atom-one-dark", label: "Atom One Dark", mode: "dark" },
  { value: "ayu-dark", label: "Ayu Dark", mode: "dark" },
  { value: "ayu-mirage", label: "Ayu Mirage", mode: "dark" },
  { value: "catppuccin-frappe", label: "Catppuccin Frappé", mode: "dark" },
  { value: "catppuccin-macchiato", label: "Catppuccin Macchiato", mode: "dark" },
  { value: "catppuccin-mocha", label: "Catppuccin Mocha", mode: "dark" },
  { value: "cobalt2", label: "Cobalt2", mode: "dark" },
  { value: "darcula", label: "Darcula", mode: "dark" },
  { value: "dracula", label: "Dracula", mode: "dark" },
  { value: "edge-dark", label: "Edge Dark", mode: "dark" },
  { value: "everforest-dark", label: "Everforest Dark", mode: "dark" },
  { value: "github-dark", label: "GitHub Dark", mode: "dark" },
  { value: "github-dark-dimmed", label: "GitHub Dark Dimmed", mode: "dark" },
  { value: "gruvbox-dark", label: "Gruvbox Dark", mode: "dark" },
  { value: "halcyon", label: "Halcyon", mode: "dark" },
  { value: "houston", label: "Houston", mode: "dark" },
  { value: "iceberg-dark", label: "Iceberg Dark", mode: "dark" },
  { value: "modern-dark", label: "Modern Dark", mode: "dark" },
  { value: "night-owl", label: "Night Owl", mode: "dark" },
  { value: "nord", label: "Nord", mode: "dark" },
  { value: "one-dark-pro", label: "One Dark Pro", mode: "dark" },
  { value: "one-monokai", label: "One Monokai", mode: "dark" },
  { value: "palenight", label: "Palenight", mode: "dark" },
  { value: "rose-pine", label: "Rosé Pine", mode: "dark" },
  { value: "rose-pine-moon", label: "Rosé Pine Moon", mode: "dark" },
  { value: "shades-of-purple", label: "Shades of Purple", mode: "dark" },
  { value: "solarized-dark", label: "Solarized Dark", mode: "dark" },
  { value: "sonokai", label: "Sonokai", mode: "dark" },
  { value: "synthwave-84", label: "Synthwave '84", mode: "dark" },
  { value: "tokyo-night", label: "Tokyo Night", mode: "dark" },
  { value: "vitesse-dark", label: "Vitesse Dark", mode: "dark" },
  { value: "ayu-light", label: "Ayu Light", mode: "light" },
  { value: "catppuccin-latte", label: "Catppuccin Latte", mode: "light" },
  { value: "everforest-light", label: "Everforest Light", mode: "light" },
  { value: "github-light", label: "GitHub Light", mode: "light" },
  { value: "gruvbox-light", label: "Gruvbox Light", mode: "light" },
  { value: "night-owl-light", label: "Night Owl Light", mode: "light" },
  { value: "one-light", label: "Atom One Light", mode: "light" },
  { value: "rose-pine-dawn", label: "Rosé Pine Dawn", mode: "light" },
  { value: "solarized-light", label: "Solarized Light", mode: "light" },
  { value: "vitesse-light", label: "Vitesse Light", mode: "light" },
];
const themeIds = new Set(CODE_THEME_OPTIONS.map(theme => theme.value));
export function normalizeCodeThemeId(value: unknown): string { return typeof value === "string" && themeIds.has(value) ? value : "default"; }

export function codeThemePalette(themeId: string, mode: "light" | "dark"): CodeThemePalette {
  return CODE_THEME_PALETTES[normalizeCodeThemeId(themeId)] ?? CODE_THEME_PALETTES[mode === "light" ? "praxa-light" : "praxa-dark"]!;
}

/** Empty default CSS leaves the existing code colors and materials unchanged. */
export function codeThemeCss(themeId: string, mode: "light" | "dark"): string {
  if (normalizeCodeThemeId(themeId) === "default") return "";
  const palette = codeThemePalette(themeId, mode);
  const roles: Readonly<Record<string, string>> = {
    background: palette.background, foreground: palette.foreground, comment: palette.comment,
    keyword: palette.keyword, constant: palette.literal, number: palette.literal, string: palette.string,
    "string-expression": palette.string, function: palette.variable, parameter: palette.foreground,
    punctuation: palette.foreground, link: palette.name, error: palette.error,
  };
  const declarations = Object.entries(palette).map(([role, color]) => `  --praxa-code-${role}: ${color};`);
  for (const [role, color] of Object.entries(roles)) declarations.push(`  --cursor-syntax-${role}: ${color};`);
  return `:root {\n${declarations.join("\n")}\n}`;
}

const bundledAliases: Readonly<Record<string, BundledTheme>> = { "gruvbox-dark": "gruvbox-dark-medium", "gruvbox-light": "gruvbox-light-medium", palenight: "material-theme-palenight" };
const localThemes: Readonly<Record<string, () => Promise<{ default: ThemeRegistration }>>> = {
  andromeda: () => import("./code-theme-data/andromeda"),
  "atom-one-dark": () => import("./code-theme-data/atom-one-dark"),
  cobalt2: () => import("./code-theme-data/cobalt2"),
  darcula: () => import("./code-theme-data/darcula"),
  "edge-dark": () => import("./code-theme-data/edge-dark"),
  halcyon: () => import("./code-theme-data/halcyon"),
  "iceberg-dark": () => import("./code-theme-data/iceberg-dark"),
  "modern-dark": () => import("./code-theme-data/modern-dark"),
  "one-monokai": () => import("./code-theme-data/one-monokai"),
  "shades-of-purple": () => import("./code-theme-data/shades-of-purple"),
  sonokai: () => import("./code-theme-data/sonokai"),
};
const themeLoads = new Map<string, Promise<ThemeRegistration>>();

function linearTheme(id: string): ThemeRegistration {
  const palette = codeThemePalette(id, id === "linear-light" ? "light" : "dark");
  return {
    name: `praxa-${id}`, type: id === "linear-light" ? "light" : "dark", fg: palette.foreground, bg: palette.background,
    // Recreated from the signed-in Linear preview; Linear does not publish these theme sources.
    settings: [
      { scope: ["comment", "punctuation.definition.comment"], settings: { foreground: palette.comment } },
      { scope: ["keyword", "storage", "constant.language"], settings: { foreground: palette.keyword } },
      { scope: ["string", "constant.numeric"], settings: { foreground: palette.string } },
      { scope: ["invalid", "markup.deleted"], settings: { foreground: palette.error } },
    ],
  };
}

/** Loads only the selected palette; no remote asset or generated HTML is used. */
export async function loadCodeTheme(themeId: string): Promise<ThemeRegistration | null> {
  const id = normalizeCodeThemeId(themeId);
  if (id === "default") return null;
  let loading = themeLoads.get(id);
  if (loading == null) {
    loading = (async () => {
      if (id.startsWith("linear-")) return linearTheme(id);
      const local = localThemes[id];
      if (local) return { ...(await local()).default, name: `praxa-${id}` };
      const bundled = bundledThemes[(bundledAliases[id] ?? id) as BundledTheme];
      if (bundled == null) throw new Error(`Missing code theme: ${id}`);
      const result = await bundled();
      return { ...result.default, name: `praxa-${id}` };
    })().catch(error => { themeLoads.delete(id); throw error; });
    themeLoads.set(id, loading);
  }
  return loading;
}
