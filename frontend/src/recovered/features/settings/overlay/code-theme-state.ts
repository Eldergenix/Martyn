import { useSyncExternalStore } from "react";
import { normalizeCodeThemeId } from "./code-themes";

export function currentCodeThemeId(): string { return typeof document === "undefined" ? "default" : normalizeCodeThemeId(document.documentElement.dataset.praxaCodeTheme); }

/** Observe the runtime's preference projection so open code and editors update immediately. */
export function subscribeCodeTheme(onChange: () => void): () => void {
  if (typeof document === "undefined" || typeof MutationObserver === "undefined") return () => {};
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-praxa-code-theme"] });
  return () => observer.disconnect();
}
export function useCodeThemeId(): string { return useSyncExternalStore(subscribeCodeTheme, currentCodeThemeId, () => "default"); }
