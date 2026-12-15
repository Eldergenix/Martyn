import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
let media: MediaQueryList | null = null;
let observer: MutationObserver | null = null;

/** Explicit desktop preferences take precedence over the system preference. */
export function isMotionReduced(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  const preference = document.documentElement.dataset.praxaReduceMotion;
  if (preference === "on") return true;
  if (preference === "off") return false;
  return (media ?? window.matchMedia?.("(prefers-reduced-motion: reduce)"))?.matches ?? false;
}

function notifyMotionChange() { for (const listener of listeners) listener(); }

export function subscribeToMotionPreference(listener: () => void): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") return () => {};
  if (listeners.size === 0) {
    media = window.matchMedia?.("(prefers-reduced-motion: reduce)") ?? null;
    media?.addEventListener("change", notifyMotionChange);
    if (typeof MutationObserver !== "undefined") {
      observer = new MutationObserver(notifyMotionChange);
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-praxa-reduce-motion"] });
    }
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    media?.removeEventListener("change", notifyMotionChange);
    media = null;
    observer?.disconnect();
    observer = null;
  };
}

export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeToMotionPreference, isMotionReduced, () => false);
}
