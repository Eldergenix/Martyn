import { useCallback, useSyncExternalStore } from "react";
import { catalogs } from "./catalogs";
import { en, type MessageKey } from "./messages/en";
import { direction, localeCodes, matchLocale, type Locale } from "./locales";

export { locales, type Locale } from "./locales";
export type { MessageKey } from "./messages/en";

export type Preference = Locale | "system";
/** Messages with `.one` and `.other` forms. */
export type PluralBase = "history.messages" | "activity.steps";
type Vars = Record<string, string | number>;

const storageKey = "nullwright:locale:v1";
const listeners = new Set<() => void>();

function readPreference(): Preference {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved && (localeCodes as readonly string[]).includes(saved)) return saved as Locale;
  } catch { /* storage unavailable: follow the system language */ }
  return "system";
}

export function systemLocale(): Locale {
  return matchLocale(typeof navigator === "undefined" ? [] : navigator.languages?.length ? navigator.languages : [navigator.language]);
}

let preference: Preference = typeof localStorage === "undefined" ? "system" : readPreference();
let active: Locale = preference === "system" ? systemLocale() : preference;

function apply() {
  if (typeof document === "undefined") return;
  document.documentElement.lang = active;
  document.documentElement.dir = direction(active);
}

function update() {
  const next = preference === "system" ? systemLocale() : preference;
  if (next === active) return;
  active = next;
  apply();
  for (const listener of listeners) listener();
}

export function setPreference(next: Preference) {
  preference = next;
  try {
    if (next === "system") localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, next);
  } catch { /* the choice still applies to this session */ }
  update();
  for (const listener of listeners) listener();
}

if (typeof window !== "undefined") {
  apply();
  window.addEventListener("languagechange", update);
}

/** Translate `key` for `locale`, falling back to English and interpolating `{name}` tokens. */
export function translate(locale: Locale, key: MessageKey, vars?: Vars): string {
  const text = catalogs[locale]?.[key] ?? en[key];
  return vars ? text.replace(/\{(\w+)\}/g, (match, name: string) => name in vars ? String(vars[name]) : match) : text;
}

/** Choose the `.one` or `.other` form of a counted message for `locale`. */
export function plural(locale: Locale, base: PluralBase, count: number): string {
  const form = new Intl.PluralRules(locale).select(count) === "one" ? "one" : "other";
  return translate(locale, `${base}.${form}`, { count: count.toLocaleString(locale) });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useI18n() {
  const locale = useSyncExternalStore(subscribe, () => active);
  const choice = useSyncExternalStore(subscribe, () => preference);
  const t = useCallback((key: MessageKey, vars?: Vars) => translate(locale, key, vars), [locale]);
  const count = useCallback((base: PluralBase, n: number) => plural(locale, base, n), [locale]);
  return { locale, preference: choice, setPreference, t, plural: count };
}
