import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useReducedMotion } from "../shared/motion-preference";
import "./ui-presence.css";

export const UI_EXIT_DURATION = 120;

/** Keep a closing surface mounted while its CSS transition can reverse. */
export function useUiPresence(open: boolean) {
  const reducedMotion = useReducedMotion();
  const [retained, setRetained] = useState(open);
  useLayoutEffect(() => {
    if (open) { setRetained(true); return; }
    if (!retained) return;
    if (reducedMotion) { setRetained(false); return; }
    const timer = window.setTimeout(() => setRetained(false), UI_EXIT_DURATION);
    return () => window.clearTimeout(timer);
  }, [open, reducedMotion, retained]);
  return { present: open || retained, state: open ? "open" as const : "closed" as const, reducedMotion };
}

export const OverlayPresenceContext = createContext(true);

export function useOverlayPresenceOpen(): boolean {
  return useContext(OverlayPresenceContext);
}

/** Retain conditional dialog children at their host, including body portals. */
export function OverlayPresence({ open, children }: { readonly open: boolean; readonly children: ReactNode }): ReactNode {
  const presence = useUiPresence(open);
  const retained = useRef(children);
  useLayoutEffect(() => {
    if (open) retained.current = children;
    else if (!presence.present) retained.current = null;
  }, [children, open, presence.present]);
  if (!presence.present) return null;
  return <OverlayPresenceContext.Provider value={open}>{open ? children : retained.current}</OverlayPresenceContext.Provider>;
}
