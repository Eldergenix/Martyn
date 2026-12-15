import { useCallback, useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref, type RefObject } from "react";
import { CodexIcon } from "../../../../production/codex-workspace/CodexIcon";
import { useReducedMotion } from "../../../shared/motion-preference";
import "./activity-disclosure.css";

interface ActivityDisclosurePreference {
  readonly liveCollapsed: boolean;
  readonly settledExpanded: boolean;
}
const DEFAULT_DISCLOSURE_PREFERENCE: ActivityDisclosurePreference = { liveCollapsed: false, settledExpanded: false };

/** Native tool disclosures keep independent live and settled choices per reader. */
export function useActivityDisclosurePreferences(ownerKey: string) {
  const currentOwner = useRef({ key: ownerKey });
  if (currentOwner.current.key !== ownerKey) currentOwner.current = { key: ownerKey };
  const owner = currentOwner.current;
  const [saved, setSaved] = useState<{ owner: typeof owner; preferences: ReadonlyMap<string, ActivityDisclosurePreference> }>(() => ({ owner, preferences: new Map() }));
  useLayoutEffect(() => { setSaved(current => current.owner === owner ? current : { owner, preferences: new Map() }); }, [owner]);
  const preference = (id: string) => saved.owner === owner ? saved.preferences.get(id) ?? DEFAULT_DISCLOSURE_PREFERENCE : DEFAULT_DISCLOSURE_PREFERENCE;
  const change = useCallback((id: string, mode: "live" | "settled" | "open") => {
    if (currentOwner.current !== owner) return;
    setSaved(current => {
      if (currentOwner.current !== owner) return current;
      const preferences = new Map(current.owner === owner ? current.preferences : []);
      const previous = preferences.get(id) ?? DEFAULT_DISCLOSURE_PREFERENCE;
      preferences.set(id, mode === "open" ? { liveCollapsed: false, settledExpanded: true }
        : mode === "live" ? { ...previous, liveCollapsed: !previous.liveCollapsed }
        : { ...previous, settledExpanded: !previous.settledExpanded });
      return { owner, preferences };
    });
  }, [owner]);
  const toggle = useCallback((id: string, live = false) => change(id, live ? "live" : "settled"), [change]);
  const open = useCallback((id: string) => change(id, "open"), [change]);
  return { liveCollapsed: (id: string) => preference(id).liveCollapsed, settledExpanded: (id: string) => preference(id).settledExpanded, toggle, open, revision: saved };
}

/** Each mounted reader owns its controls, even when both readers show one entry. */
export function useActivityDisclosure(idPrefix: string) {
  const instanceId = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const detailNode = useRef<HTMLDivElement | null>(null);
  const focusedDetail = useRef<{ previous: HTMLDivElement; focused: Element } | null>(null);
  const pendingFocus = useRef<{ previous: HTMLDivElement; focused: Element | null } | null>(null);
  const rememberFocus = useCallback(() => {
    const previous = detailNode.current;
    const focused = previous?.ownerDocument.activeElement;
    if (previous && focused && previous.contains(focused)) focusedDetail.current = { previous, focused };
  }, []);
  const forgetFocus = useCallback(() => {
    // An ordinary blur relinquishes ownership. Removing the focused child can
    // precede this retained container's ref detachment in React's mutation pass.
    if (focusedDetail.current?.focused.isConnected) focusedDetail.current = null;
  }, []);
  const detailsRef = useCallback((node: HTMLDivElement | null) => {
    const previous = detailNode.current;
    const owner = previous?.ownerDocument;
    if (node == null && previous && owner?.hasFocus()) {
      const focused = owner.activeElement;
      const remembered = focusedDetail.current;
      const removedFocus = remembered?.previous === previous && !remembered.focused.isConnected
        && (focused === owner.body || focused === owner.documentElement || focused === remembered.focused);
      if (previous.contains(focused) || removedFocus) {
        if (toggleRef.current?.isConnected) toggleRef.current.focus({ preventScroll: true });
        else pendingFocus.current = { previous, focused: removedFocus ? remembered.focused : focused };
      }
    }
    previous?.removeEventListener("focusin", rememberFocus, true);
    previous?.removeEventListener("focusout", forgetFocus, true);
    focusedDetail.current = null;
    detailNode.current = node;
    node?.addEventListener("focusin", rememberFocus, true);
    node?.addEventListener("focusout", forgetFocus, true);
    if (node) rememberFocus();
  }, [forgetFocus, rememberFocus]);
  useLayoutEffect(() => {
    const pending = pendingFocus.current;
    pendingFocus.current = null;
    if (pending == null || !toggleRef.current?.isConnected) return;
    const owner = pending.previous.ownerDocument;
    const focused = owner.activeElement;
    if (owner.hasFocus() && (focused === pending.focused || pending.previous.contains(focused) || focused === owner.body || focused === owner.documentElement)) {
      toggleRef.current.focus({ preventScroll: true });
    }
  });
  return { detailsId: `${idPrefix}-${instanceId}`, toggleRef, detailsRef };
}

/** A manual disclosure keeps the clicked header still in its own reader. */
export function useActivityDisclosureAnchor(viewportRef: RefObject<HTMLElement | null>) {
  const anchorRef = useRef<{ align(): void; stop(): void } | null>(null);
  useLayoutEffect(() => {
    anchorRef.current?.align();
  });
  useLayoutEffect(() => () => anchorRef.current?.stop(), []);
  return useCallback((trigger: HTMLButtonElement) => {
    anchorRef.current?.stop();
    const viewport = viewportRef.current;
    const view = viewport?.ownerDocument.defaultView;
    if (viewport == null || view == null || !viewport.isConnected || !trigger.isConnected || !viewport.contains(trigger)) return;
    const top = trigger.getBoundingClientRect().top;
    let frame: number | undefined;
    let timeout: number | undefined;
    let observer: ResizeObserver | undefined;
    const cancelEvents = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
    const stop = () => {
      if (frame != null) view.cancelAnimationFrame(frame);
      frame = undefined;
      view.clearTimeout(timeout);
      observer?.disconnect();
      for (const event of cancelEvents) viewport.removeEventListener(event, stop);
      if (anchorRef.current === anchor) anchorRef.current = null;
    };
    const align = () => {
      if (anchorRef.current !== anchor) return;
      if (viewportRef.current !== viewport || !viewport.isConnected || !trigger.isConnected || !viewport.contains(trigger)) { stop(); return; }
      viewport.scrollTop += trigger.getBoundingClientRect().top - top;
    };
    const schedule = () => {
      if (frame == null) frame = view.requestAnimationFrame(() => { frame = undefined; align(); });
    };
    const anchor = { align, stop };
    anchorRef.current = anchor;
    const item = trigger.closest(".sand-transcript-item, .sand-outline-item");
    const Observer = view.ResizeObserver ?? (typeof ResizeObserver === "undefined" ? undefined : ResizeObserver);
    if (item != null && Observer != null) {
      observer = new Observer(() => {
        if (anchorRef.current !== anchor) return;
        if (frame != null) view.cancelAnimationFrame(frame);
        frame = undefined;
        align();
        if (anchorRef.current === anchor) schedule();
      });
      observer.observe(item);
    }
    // Keep the header anchored through the 300 ms body transition, until a new
    // user interaction takes control of scrolling or the mounted reader changes.
    timeout = view.setTimeout(stop, 350);
    for (const event of cancelEvents) viewport.addEventListener(event, stop, { passive: true });
    schedule();
  }, [viewportRef]);
}

/** Codex's activity header keeps text selectable above its disclosure hit area. */
export function ActivityDisclosureHeader({ accessory, children, className = "", detailsId, expanded, hasDetails, label, onToggle, toggleRef }: {
  /** Status and secondary actions remain outside the clipped summary. */
  accessory?: ReactNode;
  children: ReactNode;
  className?: string;
  detailsId: string;
  expanded: boolean;
  hasDetails: boolean;
  label: string;
  onToggle(trigger: HTMLButtonElement): void;
  toggleRef: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <div className={`sand-activity-disclosure ${className}`} data-disclosure={hasDetails || undefined} data-expanded={hasDetails && expanded || undefined}>
      {hasDetails ? <button aria-label={label} aria-controls={expanded ? detailsId : undefined} aria-expanded={expanded} className="sand-activity-disclosure__toggle" onClick={event => onToggle(event.currentTarget)} ref={toggleRef} type="button" /> : null}
      <span className="sand-activity-disclosure__summary">{children}</span>
      {accessory == null ? null : <span className="sand-activity-disclosure__accessory">{accessory}</span>}
      {hasDetails ? <span aria-hidden="true" className="sand-activity-disclosure__chevron"><CodexIcon name="chevron-right" size={14} /></span> : null}
    </div>
  );
}

/** Native activity bodies retarget a measured height, including streamed changes. */
export function ActivityDisclosureBody({ children, detailsId, detailsRef, visible = true, retainWhenHidden = true }: {
  children: ReactNode;
  detailsId: string;
  detailsRef: Ref<HTMLDivElement>;
  visible?: boolean;
  retainWhenHidden?: boolean;
}) {
  const reducedMotion = useReducedMotion();
  const [height, setHeight] = useState<number | null>(null);
  const measuredNode = useRef<HTMLDivElement | null>(null);
  const observerRef = useRef<ResizeObserver | null>(null);
  const measureRef = useCallback((node: HTMLDivElement | null) => {
    observerRef.current?.disconnect();
    observerRef.current = null;
    measuredNode.current = node;
    if (node == null) return;
    const update = (next: number) => {
      if (Number.isFinite(next) && next >= 0) setHeight(current => current === next ? current : next);
    };
    update(node.scrollHeight);
    const Observer = node.ownerDocument.defaultView?.ResizeObserver ?? (typeof ResizeObserver === "undefined" ? undefined : ResizeObserver);
    if (Observer == null) return;
    const observer = new Observer(entries => {
      if (observerRef.current !== observer) return;
      for (const entry of entries) {
        if (entry.target !== measuredNode.current) continue;
        const size = Array.isArray(entry.borderBoxSize) ? entry.borderBoxSize[0] : entry.borderBoxSize as unknown as ResizeObserverSize;
        update(size?.blockSize ?? entry.contentRect.height);
      }
    });
    observerRef.current = observer;
    observer.observe(node);
  }, []);
  return <div aria-hidden={!visible} className="sand-activity-disclosure__visibility" data-reduced-motion={reducedMotion || undefined} data-visible={visible || undefined} inert={!visible} ref={visible ? detailsRef : undefined} style={{ height: visible ? height ?? "auto" : 0, opacity: visible ? 1 : 0, pointerEvents: visible ? "auto" : "none" }}>
    <div className="sand-outline-item__detail sand-activity-disclosure__body" id={detailsId} ref={visible || retainWhenHidden ? measureRef : undefined}>{visible || retainWhenHidden ? children : null}</div>
  </div>;
}
