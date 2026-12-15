import { createContext, cloneElement, isValidElement, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FocusEvent as ReactFocusEvent, type HTMLAttributes, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactElement, type ReactNode, type Ref, type RefObject } from "react";
import { createPortal } from "react-dom";

import "./sand-floating-primitives.css";
import { DuotoneTooltipSurface, resolveDuotoneTooltipContent } from "./duotone-tooltip";
import { DismissableLayerOwnerContext, DISMISSABLE_LAYER_OWNER_ATTRIBUTE } from "./overlay-primitives";
import { SettingsIcon } from "./settings-icon";
import { useOverlayPresenceOpen, useUiPresence } from "./ui-presence";

/** Keep settings controls and their body portals on the same visual theme. */
export const SandFloatingThemeContext = createContext<"cursor-settings" | null>(null);
/** Keep controls inside a native/custom dialog's existing focus boundary. */
export const SandFloatingPortalContext = createContext<RefObject<HTMLElement | null> | null>(null);

// Immutable Mac renderer: index-UbX-y3il.js, SHA-256
// ef4e9831b65d39633f09c9ad0c083b98b7ebf52e3bb558182aee5bde31f876fa.
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=345879 (LegacyMenu.Root)
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=401471 (Tooltip.Root/Popup)
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=424809 (LegacyMenu.Content)
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=580465 (Select popup markers)
// Windows renderer: recovered/frontend/app/assets/index-UbX-y3il.js, SHA-256
// 80464803b50f478598080bdc1b91da3996c6b74168e2351ea26f620f2ec62ba5.

export type SandFloatingSide = "top" | "right" | "bottom" | "left";
export type SandFloatingAlign = "start" | "center" | "end";
export type SandFloatingPlacement = `${SandFloatingSide}` | `${SandFloatingSide}-${SandFloatingAlign}`;

export interface FloatingRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface FloatingViewport {
  readonly width: number;
  readonly height: number;
  readonly padding?: number;
}

export interface FloatingPosition {
  readonly left: number;
  readonly top: number;
  readonly side: SandFloatingSide;
  readonly align: SandFloatingAlign;
}

function parsePlacement(placement: SandFloatingPlacement): { side: SandFloatingSide; align: SandFloatingAlign } {
  const [side, align = "center"] = placement.split("-") as [SandFloatingSide, SandFloatingAlign?];
  return { side, align };
}

export function resolveFloatingPosition(anchor: FloatingRect, floating: FloatingRect, placement: SandFloatingPlacement, offset: number, viewport: FloatingViewport, flip = true): FloatingPosition {
  const parsed = parsePlacement(placement);
  const padding = viewport.padding ?? 8;
  const alignOffset = parsed.align === "start" ? 0 : parsed.align === "end" ? (parsed.side === "top" || parsed.side === "bottom" ? anchor.width - floating.width : anchor.height - floating.height) : (parsed.side === "top" || parsed.side === "bottom" ? (anchor.width - floating.width) / 2 : (anchor.height - floating.height) / 2);
  const raw = (side: SandFloatingSide): { left: number; top: number } => {
    if (side === "top") return { left: anchor.x + alignOffset, top: anchor.y - floating.height - offset };
    if (side === "right") return { left: anchor.x + anchor.width + offset, top: anchor.y + alignOffset };
    if (side === "left") return { left: anchor.x - floating.width - offset, top: anchor.y + alignOffset };
    return { left: anchor.x + alignOffset, top: anchor.y + anchor.height + offset };
  };
  const fits = (side: SandFloatingSide, point: { left: number; top: number }): boolean => {
    if (side === "top") return point.top >= padding;
    if (side === "bottom") return point.top + floating.height <= viewport.height - padding;
    if (side === "left") return point.left >= padding;
    return point.left + floating.width <= viewport.width - padding;
  };
  let side = parsed.side;
  let point = raw(side);
  if (flip && !fits(side, point)) {
    const opposite: Record<SandFloatingSide, SandFloatingSide> = { top: "bottom", bottom: "top", left: "right", right: "left" };
    const candidate = opposite[side];
    const candidatePoint = raw(candidate);
    if (fits(candidate, candidatePoint)) {
      side = candidate;
      point = candidatePoint;
    }
  }
  return {
    left: Math.max(padding, Math.min(point.left, viewport.width - floating.width - padding)),
    top: Math.max(padding, Math.min(point.top, viewport.height - floating.height - padding)),
    side,
    align: parsed.align,
  };
}

interface FloatingContextValue {
  readonly anchorRef: RefObject<HTMLElement | null>;
  readonly surfaceRef: RefObject<HTMLDivElement | null>;
  readonly setAnchor: (node: HTMLElement | null) => void;
  readonly open: boolean;
  readonly setOpen: (open: boolean) => void;
  readonly close: () => void;
  readonly placement: SandFloatingPlacement;
  readonly offset: number;
  readonly collisionPadding?: number;
  readonly closeOnOutsidePress: boolean;
  readonly closeOnEscape: boolean;
  readonly returnFocus: boolean;
}

const FloatingContext = createContext<FloatingContextValue | null>(null);

function useFloatingContext(name: string): FloatingContextValue {
  const value = useContextValue(FloatingContext);
  if (value == null) throw new Error(`${name} must be used within its floating root`);
  return value;
}

function useContextValue<T>(context: React.Context<T>): T {
  return useContext(context);
}

function mergeRefs<T>(...refs: readonly (Ref<T> | undefined)[]): (node: T | null) => void {
  return (node) => { for (const ref of refs) { if (typeof ref === "function") ref(node); else if (ref) ref.current = node; } };
}

function cloneWithRef(element: ReactElement, ref: (node: HTMLElement | null) => void, props: Record<string, unknown>): ReactElement {
  return cloneElement(element, { ...props, ref: mergeRefs(ref, (element.props as { ref?: Ref<HTMLElement> }).ref) } as never);
}

function useDismissal(context: FloatingContextValue): void {
  const { closeOnEscape, closeOnOutsidePress, open, returnFocus } = context;
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const currentContext = useRef(context);
  currentContext.current = context;
  useEffect(() => {
    if (!open || typeof document === "undefined") return;
    restoreFocusRef.current = context.anchorRef.current ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const onKeyDown = (event: KeyboardEvent) => {
      // Let the browser continue Tab from the trigger without a later focus reset.
      if (event.key === "Tab") restoreFocusRef.current = null;
      const focusedSurface = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-sand-floating-surface="true"]') : null;
      if (event.key === "Escape" && closeOnEscape && !event.defaultPrevented && (focusedSurface == null || focusedSurface === context.surfaceRef.current)) {
        event.preventDefault();
        currentContext.current.close();
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!closeOnOutsidePress || !(event.target instanceof Node)) return;
      const target = event.target;
      const anchor = context.anchorRef.current;
      const popups = [...document.querySelectorAll<HTMLElement>('[data-sand-floating-surface="true"]')];
      if (anchor?.contains(target) || popups.some((popup) => popup.contains(target))) return;
      restoreFocusRef.current = null;
      currentContext.current.close();
    };
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
      const restore = restoreFocusRef.current;
      restoreFocusRef.current = null;
      if (returnFocus && restore?.isConnected) restore.focus({ preventScroll: true });
    };
  }, [closeOnEscape, closeOnOutsidePress, context.anchorRef, open, returnFocus]);
}

function FloatingSurface({
  children,
  id,
  ariaLabel,
  className,
  dataComponent,
  role,
  style,
  trapFocus = false,
  portalContainerRef,
}: {
  readonly children: ReactNode;
  readonly id?: string;
  readonly ariaLabel?: string;
  readonly className?: string;
  readonly dataComponent?: string;
  readonly role?: string;
  readonly style?: CSSProperties;
  readonly trapFocus?: boolean;
  readonly portalContainerRef?: RefObject<HTMLElement | null>;
}): ReactNode {
  const context = useFloatingContext("FloatingSurface");
  const owner = useContext(DismissableLayerOwnerContext);
  const theme = useContext(SandFloatingThemeContext);
  const inheritedPortal = useContext(SandFloatingPortalContext);
  const surfaceRef = context.surfaceRef;
  const presence = useUiPresence(context.open);
  const portalContainer = portalContainerRef?.current ?? inheritedPortal?.current ?? context.anchorRef.current?.closest<HTMLElement>("dialog, [role='dialog']") ?? (typeof document === "undefined" ? null : document.body);
  // A native popover keeps the popup inside its dialog's focus ownership while
  // escaping that panel's overflow and backdrop-filter containing block.
  const useTopLayer = portalContainer != null && typeof document !== "undefined" && portalContainer !== document.body && typeof HTMLElement !== "undefined" && typeof HTMLElement.prototype.showPopover === "function";
  const [position, setPosition] = useState<FloatingPosition | null>(null);
  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    if (!presence.present || !useTopLayer || surface == null) return;
    if (!surface.matches(":popover-open")) surface.showPopover();
    return () => { if (surface.isConnected && surface.matches(":popover-open")) surface.hidePopover(); };
  }, [portalContainer, presence.present, useTopLayer]);
  const update = useCallback(() => {
    const anchor = context.anchorRef.current;
    const surface = surfaceRef.current;
    if (anchor == null || surface == null || typeof window === "undefined") return;
    const anchorRect = anchor.getBoundingClientRect();
    surface.style.setProperty("--anchor-width", `${anchorRect.width}px`);
    const surfaceRect = surface.getBoundingClientRect();
    setPosition(resolveFloatingPosition(
      { x: anchorRect.left, y: anchorRect.top, width: anchorRect.width, height: anchorRect.height },
      { x: 0, y: 0, width: surfaceRect.width, height: surfaceRect.height },
      context.placement,
      context.offset,
      { width: window.innerWidth, height: window.innerHeight, padding: context.collisionPadding ?? 8 },
      true,
    ));
    // Parent menu/select layout effects can focus an option in this commit.
    surface.style.visibility = "visible";
  }, [context.anchorRef, context.collisionPadding, context.offset, context.placement]);
  useLayoutEffect(() => {
    if (!context.open) return;
    update();
    // Account usage arrives after opening; keep growing popups inside the viewport.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    if (surfaceRef.current != null) observer?.observe(surfaceRef.current);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => { observer?.disconnect(); window.removeEventListener("resize", update); window.removeEventListener("scroll", update, true); };
  }, [context.open, update]);
  useEffect(() => { if (!context.open || !trapFocus || surfaceRef.current == null) return; surfaceRef.current.focus({ preventScroll: true }); }, [context.open, trapFocus]);
  if (!presence.present) return null;
  const surface = <div
    id={id}
    aria-label={ariaLabel}
    aria-hidden={!context.open || undefined}
    className={className}
    data-component={dataComponent}
    data-sand-floating-surface={context.open ? "true" : "closing"}
    data-sand-floating-theme={theme ?? undefined}
    data-sand-presence={presence.state}
    data-sand-reduced-motion={presence.reducedMotion || undefined}
    data-side={position?.side}
    data-align={position?.align}
    {...(owner == null || !context.open ? {} : { [DISMISSABLE_LAYER_OWNER_ATTRIBUTE]: owner })}
    ref={surfaceRef}
    role={role}
    inert={!context.open}
    popover={useTopLayer ? "manual" : undefined}
    style={{
      inset: "auto",
      left: position?.left ?? context.collisionPadding ?? 8,
      margin: 0,
      maxWidth: "calc(100vw - 16px)",
      position: "fixed",
      top: position?.top ?? context.collisionPadding ?? 8,
      visibility: position == null ? "hidden" : undefined,
      zIndex: 4000,
      ...style,
    }}
    tabIndex={trapFocus ? -1 : undefined}
  >{children}</div>;
  if (typeof document === "undefined" || document.body == null) return surface;
  return createPortal(surface, portalContainer ?? document.body);
}

function FloatingBackdrop({ onPointerDown, portalContainerRef }: { readonly onPointerDown: () => void; readonly portalContainerRef?: RefObject<HTMLElement | null> }): ReactNode {
  const context = useFloatingContext("FloatingBackdrop");
  const owner = useContext(DismissableLayerOwnerContext);
  const inheritedPortal = useContext(SandFloatingPortalContext);
  const backdropRef = useRef<HTMLDivElement>(null);
  const portalContainer = portalContainerRef?.current ?? inheritedPortal?.current ?? context.anchorRef.current?.closest<HTMLElement>("dialog, [role='dialog']") ?? (typeof document === "undefined" ? null : document.body);
  const useTopLayer = portalContainer != null && typeof document !== "undefined" && portalContainer !== document.body && typeof HTMLElement !== "undefined" && typeof HTMLElement.prototype.showPopover === "function";
  useLayoutEffect(() => {
    const backdrop = backdropRef.current;
    if (!context.open || !useTopLayer || backdrop == null) return;
    if (!backdrop.matches(":popover-open")) backdrop.showPopover();
    return () => { if (backdrop.isConnected && backdrop.matches(":popover-open")) backdrop.hidePopover(); };
  }, [context.open, portalContainer, useTopLayer]);
  if (!context.open) return null;
  const backdrop = <div aria-hidden="true" className="ui-menu__backdrop" data-component="select-backdrop" {...(owner == null ? {} : { [DISMISSABLE_LAYER_OWNER_ATTRIBUTE]: owner })} onPointerDown={onPointerDown} popover={useTopLayer ? "manual" : undefined} ref={backdropRef} style={useTopLayer ? { border: 0, height: "100vh", inset: 0, margin: 0, maxHeight: "none", maxWidth: "none", padding: 0, width: "100vw" } : undefined} />;
  if (typeof document === "undefined" || document.body == null) return backdrop;
  return createPortal(backdrop, portalContainer ?? document.body);
}

interface FloatingRootProps {
  readonly children: ReactNode;
  readonly open?: boolean;
  readonly defaultOpen?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  readonly placement?: SandFloatingPlacement;
  readonly offset?: number;
  readonly collisionPadding?: number;
  readonly closeOnOutsidePress?: boolean;
  readonly closeOnEscape?: boolean;
  readonly returnFocus?: boolean;
}

function FloatingRoot({ children, open: controlledOpen, defaultOpen = false, onOpenChange, placement = "bottom-start", offset = 4, collisionPadding = 8, closeOnOutsidePress = true, closeOnEscape = true, returnFocus = true }: FloatingRootProps): ReactNode {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const parentOpen = useOverlayPresenceOpen();
  const open = (controlledOpen ?? uncontrolledOpen) && parentOpen;
  const anchorRef = useRef<HTMLElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const setOpen = useCallback((next: boolean) => { if (controlledOpen == null) setUncontrolledOpen(next); onOpenChange?.(next); }, [controlledOpen, onOpenChange]);
  const context = useMemo<FloatingContextValue>(() => ({ anchorRef, close: () => setOpen(false), closeOnEscape, closeOnOutsidePress, collisionPadding, open, offset, placement, returnFocus, setAnchor: (node) => { anchorRef.current = node; }, setOpen, surfaceRef }), [closeOnEscape, closeOnOutsidePress, collisionPadding, offset, open, placement, returnFocus, setOpen]);
  useDismissal(context);
  return <FloatingContext.Provider value={context}>{children}</FloatingContext.Provider>;
}

export interface SandPopoverProps extends FloatingRootProps {
  readonly children: ReactNode;
  readonly content: ReactNode;
  readonly ariaLabel?: string;
  readonly role?: "dialog" | "region";
  readonly contentStyle?: CSSProperties;
  readonly contentClassName?: string;
}

export function SandPopover({ children, content, ariaLabel, role = "dialog", contentStyle, contentClassName, ...rootProps }: SandPopoverProps): ReactNode {
  return <FloatingRoot {...rootProps}><SandFloatingTrigger popupRole="dialog">{children}</SandFloatingTrigger><FloatingSurface ariaLabel={ariaLabel} className={contentClassName == null ? undefined : `ui-menu__content ${contentClassName}`} role={role} style={contentStyle}>{content}</FloatingSurface></FloatingRoot>;
}

function SandFloatingTrigger({ children, popupRole, tooltip = false }: { readonly children: ReactNode; readonly popupRole?: "dialog" | "listbox"; readonly tooltip?: boolean }): ReactNode {
  const context = useFloatingContext("SandFloatingTrigger");
  if (!isValidElement(children)) return children;
  if (tooltip) return cloneWithRef(children, context.setAnchor, {});
  return cloneWithRef(children, context.setAnchor, { "aria-expanded": context.open, "aria-haspopup": popupRole, onClick: (event: ReactMouseEvent) => { (children.props as { onClick?: (event: ReactMouseEvent) => void }).onClick?.(event); if (!event.defaultPrevented) context.setOpen(!context.open); } });
}

export interface SandTooltipProps {
  readonly children: ReactElement;
  /** Legacy: a short label renders compact; long or multi-line text becomes the card under the trigger's name. */
  readonly content?: ReactNode;
  /** Duotone band title (with `description`) or compact card label (without). */
  readonly title?: ReactNode;
  /** Secondary text in the band, e.g. a keyboard shortcut. */
  readonly aside?: ReactNode;
  /** Card body; its presence selects the rich variant. */
  readonly description?: ReactNode;
  readonly placement?: SandFloatingPlacement;
  readonly offset?: number;
  readonly openDelay?: number;
  readonly closeDelay?: number;
  readonly disabled?: boolean;
  readonly defaultOpen?: boolean;
  readonly open?: boolean;
  readonly ariaLabel?: string;
  readonly width?: number | string;
  readonly minWidth?: number | string;
  readonly maxWidth?: number | string;
  readonly sameAxisOnly?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
}

export function SandTooltip({ children, content, title, aside, description, placement = "top", offset = 2, openDelay = 200, closeDelay = 0, disabled = false, defaultOpen = false, open: controlledOpen, ariaLabel, width, minWidth, maxWidth, onOpenChange }: SandTooltipProps): ReactNode {
  const tooltipId = useId();
  const [hoverOpen, setHoverOpen] = useState(defaultOpen);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const open = !disabled && (controlledOpen ?? hoverOpen);
  const setOpen = (next: boolean) => { if (controlledOpen == null) setHoverOpen(next); onOpenChange?.(next); };
  const cancelTimer = () => { if (timerRef.current != null) clearTimeout(timerRef.current); timerRef.current = null; };
  const dismiss = () => { cancelTimer(); setOpen(false); };
  const schedule = (next: boolean, delay: number) => {
    cancelTimer();
    if (delay <= 0) { setOpen(next); return; }
    const trigger = triggerRef.current;
    const timer = setTimeout(() => {
      if (timerRef.current !== timer) return;
      timerRef.current = null;
      if (trigger !== triggerRef.current || !trigger?.isConnected || trigger.closest("[hidden], [inert]")) return;
      setOpen(next);
    }, delay);
    timerRef.current = timer;
  };
  useEffect(() => () => cancelTimer(), []);
  useEffect(() => { if (disabled) dismiss(); }, [disabled]);
  useEffect(() => {
    const view = triggerRef.current?.ownerDocument.defaultView;
    view?.addEventListener("blur", dismiss);
    return () => view?.removeEventListener("blur", dismiss);
  }, [open, controlledOpen, onOpenChange]);
  const props = children.props as HTMLAttributes<HTMLElement>;
  const accessibleName = typeof props["aria-label"] === "string" ? props["aria-label"] : typeof props.title === "string" ? props.title : undefined;
  const surface = resolveDuotoneTooltipContent({ content, title, aside, description, accessibleName });
  const trigger = cloneWithRef(children, node => { triggerRef.current = node; }, {
    "aria-describedby": [props["aria-describedby"], open ? tooltipId : null].filter(Boolean).join(" ") || undefined,
    "data-base-ui-tooltip-trigger": disabled ? undefined : "",
    "data-tooltip-state": open ? "open" : "closed",
    onFocus: (event: ReactFocusEvent<HTMLElement>) => {
      props.onFocus?.(event);
      let visible = true;
      try { visible = event.currentTarget.matches(":focus-visible"); } catch { /* Older selectors still permit keyboard details. */ }
      if (!disabled && !event.defaultPrevented && visible) schedule(true, 0);
    },
    onBlur: (event: ReactFocusEvent<HTMLElement>) => { props.onBlur?.(event); dismiss(); },
    onMouseEnter: (event: ReactMouseEvent<HTMLElement>) => { props.onMouseEnter?.(event); if (!disabled && !event.defaultPrevented) schedule(true, openDelay); },
    onMouseLeave: (event: ReactMouseEvent<HTMLElement>) => { props.onMouseLeave?.(event); schedule(false, closeDelay); },
    onClick: (event: ReactMouseEvent<HTMLElement>) => { props.onClick?.(event); dismiss(); },
    onContextMenu: (event: ReactMouseEvent<HTMLElement>) => { props.onContextMenu?.(event); dismiss(); },
    onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => { props.onKeyDown?.(event); if (event.key === "Escape") dismiss(); },
  });
  return <FloatingRoot open={open} onOpenChange={setOpen} placement={placement} offset={offset} closeOnOutsidePress={false} closeOnEscape={false} returnFocus={false}>
    <SandFloatingTrigger tooltip>{trigger}</SandFloatingTrigger>
    <FloatingSurface id={tooltipId} ariaLabel={ariaLabel} className="ui-menu__tooltip" dataComponent="tooltip-popup" role="tooltip" style={{ width, minWidth, maxWidth }}><DuotoneTooltipSurface title={surface.title} aside={surface.aside} description={surface.description} /></FloatingSurface>
  </FloatingRoot>;
}

export interface SandMenuRootProps extends FloatingRootProps {
  readonly children: ReactNode;
  readonly activeIndex?: number | null;
  readonly onActiveIndexChange?: (index: number | null) => void;
  readonly closeOnSelect?: boolean;
  readonly focusItemOnOpen?: boolean;
  readonly virtualFocus?: boolean;
  readonly flip?: boolean;
}

interface MenuContextValue extends FloatingContextValue {
  readonly activeIndex: number | null;
  readonly closeOnSelect: boolean;
  readonly focusItemOnOpen: boolean;
  readonly virtualFocus: boolean;
  readonly setActiveIndex: (index: number | null) => void;
  readonly registerItem: (index: number, node: HTMLElement | null) => void;
  readonly openWithFocus: (edge: "first" | "last") => void;
}

const MenuContext = createContext<MenuContextValue | null>(null);
function useMenuContext(name: string): MenuContextValue { const value = useContextValue(MenuContext); if (value == null) throw new Error(`${name} must be used within LegacyMenu`); return value; }

function navigableMenuItems(surface: HTMLElement | null): HTMLElement[] {
  return [...(surface?.querySelectorAll<HTMLElement>('[data-component="menu-row"]') ?? [])].filter((item) => !item.matches(":disabled") && (item.getAttribute("aria-disabled") !== "true" || item.dataset.focusableWhenDisabled === "true"));
}

function menuItemIndex(item: HTMLElement, fallback: number): number {
  return item.dataset.menuIndex == null ? fallback : Number(item.dataset.menuIndex);
}

export function SandMenuRoot({ children, activeIndex: controlledActiveIndex, onActiveIndexChange, closeOnSelect = true, focusItemOnOpen = false, virtualFocus = false, ...rootProps }: SandMenuRootProps): ReactNode {
  const [activeIndex, setUncontrolledActiveIndex] = useState<number | null>(null);
  const itemRefs = useRef(new Map<number, HTMLElement>());
  const pendingFocusEdge = useRef<"first" | "last" | null>(null);
  const floating = useFloatingContextValue(rootProps);
  const currentActiveIndex = controlledActiveIndex ?? activeIndex;
  const setActiveIndex = (next: number | null) => { if (controlledActiveIndex == null) setUncontrolledActiveIndex(next); onActiveIndexChange?.(next); };
  const menu = useMemo<MenuContextValue>(() => ({ ...floating, activeIndex: currentActiveIndex, closeOnSelect, focusItemOnOpen, openWithFocus: (edge) => {
    if (floating.open) {
      const items = navigableMenuItems(floating.surfaceRef.current);
      const item = edge === "last" ? items.at(-1) : items[0];
      if (item) { setActiveIndex(menuItemIndex(item, items.indexOf(item))); if (!virtualFocus) item.focus({ preventScroll: true }); }
    } else { pendingFocusEdge.current = edge; floating.setOpen(true); }
  }, registerItem: (index, node) => { if (node == null) itemRefs.current.delete(index); else itemRefs.current.set(index, node); }, setActiveIndex, virtualFocus }), [closeOnSelect, currentActiveIndex, floating, focusItemOnOpen, virtualFocus]);
  useLayoutEffect(() => {
    if (!floating.open) { pendingFocusEdge.current = null; return; }
    const edge = pendingFocusEdge.current;
    if (edge != null) {
      pendingFocusEdge.current = null;
      const items = navigableMenuItems(floating.surfaceRef.current);
      const item = edge === "last" ? items.at(-1) : items[0];
      if (item) { setActiveIndex(menuItemIndex(item, items.indexOf(item))); if (!virtualFocus) item.focus({ preventScroll: true }); }
      return;
    }
    if (focusItemOnOpen && !virtualFocus) {
      const items = navigableMenuItems(floating.surfaceRef.current);
      const activeItem = currentActiveIndex == null ? null : itemRefs.current.get(currentActiveIndex);
      const item = activeItem && items.includes(activeItem) ? activeItem : items[0];
      if (item) { if (item !== activeItem) setActiveIndex(menuItemIndex(item, items.indexOf(item))); item.focus({ preventScroll: true }); }
    }
  }, [currentActiveIndex, floating.open, focusItemOnOpen, virtualFocus]);
  useDismissal(floating);
  return <MenuContext.Provider value={menu}><FloatingContext.Provider value={floating}>{children}</FloatingContext.Provider></MenuContext.Provider>;
}

function useFloatingContextValue(rootProps: Omit<FloatingRootProps, "children">): FloatingContextValue {
  const [open, setOpen] = useState(rootProps.open ?? rootProps.defaultOpen ?? false);
  const anchorRef = useRef<HTMLElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const controlled = rootProps.open !== undefined;
  const parentOpen = useOverlayPresenceOpen();
  const currentOpen = (controlled ? rootProps.open === true : open) && parentOpen;
  const set = useCallback((next: boolean) => { if (!controlled) setOpen(next); rootProps.onOpenChange?.(next); }, [controlled, rootProps.onOpenChange]);
  return useMemo(() => ({ anchorRef, close: () => set(false), closeOnEscape: rootProps.closeOnEscape ?? true, closeOnOutsidePress: rootProps.closeOnOutsidePress ?? true, collisionPadding: rootProps.collisionPadding ?? 8, open: currentOpen, offset: rootProps.offset ?? 4, placement: rootProps.placement ?? "bottom-start", returnFocus: rootProps.returnFocus ?? true, setAnchor: (node) => { anchorRef.current = node; }, setOpen: set, surfaceRef }), [currentOpen, rootProps.closeOnEscape, rootProps.closeOnOutsidePress, rootProps.collisionPadding, rootProps.offset, rootProps.placement, rootProps.returnFocus, set]);
}

export function SandMenuTrigger({ children }: { readonly children: ReactElement }): ReactNode {
  const context = useMenuContext("SandMenuTrigger");
  const props = children.props as HTMLAttributes<HTMLElement>;
  return cloneWithRef(children, context.setAnchor, { "aria-expanded": context.open, "aria-haspopup": "menu", onClick: (event: ReactMouseEvent<HTMLElement>) => {
    props.onClick?.(event);
    if (!event.defaultPrevented) { if (!context.open && event.detail === 0) context.openWithFocus("first"); else context.setOpen(!context.open); }
  }, onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => {
    props.onKeyDown?.(event);
    if (!event.defaultPrevented && props.role !== "menuitem" && (event.key === "ArrowDown" || event.key === "ArrowUp")) { event.preventDefault(); context.openWithFocus(event.key === "ArrowUp" ? "last" : "first"); }
  } });
}

export function SandMenuContent({ children, ariaLabel = "Menu", className, style }: { readonly children: ReactNode; readonly ariaLabel?: string; readonly className?: string; readonly style?: CSSProperties }): ReactNode {
  const context = useMenuContext("SandMenuContent");
  const typeahead = useRef({ text: "", time: 0 });
  useEffect(() => { if (!context.open) typeahead.current = { text: "", time: 0 }; }, [context.open]);
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return;
    if (event.key === "Tab") { context.anchorRef.current?.focus({ preventScroll: true }); context.close(); return; }
    const items = navigableMenuItems(event.currentTarget);
    if (items.length === 0) return;
    const current = document.activeElement instanceof HTMLElement ? items.indexOf(document.activeElement) : -1;
    let next = -1;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") { const direction = event.key === "ArrowDown" ? 1 : -1; next = current < 0 ? direction === 1 ? 0 : items.length - 1 : (current + direction + items.length) % items.length; }
    else if (event.key === "Home" || event.key === "End") next = event.key === "Home" ? 0 : items.length - 1;
    else if (event.key === "Escape") { event.preventDefault(); context.close(); context.anchorRef.current?.focus({ preventScroll: true }); return; }
    else if (event.key.length === 1 && !event.altKey && !event.ctrlKey && !event.metaKey) {
      const time = Date.now();
      const previous = time - typeahead.current.time < 750 ? typeahead.current.text : "";
      const text = previous + event.key.toLocaleLowerCase();
      typeahead.current = { text, time };
      const search = [...text].every(character => character === text[0]) ? text[0] : text;
      const start = search.length > 1 ? 0 : 1;
      for (let offset = start; offset < items.length + start; offset += 1) {
        const index = (Math.max(current, 0) + offset) % items.length;
        if ((items[index]?.textContent ?? "").trim().toLocaleLowerCase().startsWith(search)) { next = index; break; }
      }
    } else return;
    event.preventDefault(); event.stopPropagation();
    const item = items[next];
    if (item) { context.setActiveIndex(menuItemIndex(item, next)); if (!context.virtualFocus) { item.focus({ preventScroll: true }); item.scrollIntoView({ block: "nearest" }); } }
  };
  return <FloatingSurface ariaLabel={ariaLabel} className={`ui-menu__content${className == null ? "" : ` ${className}`}`} dataComponent="menu-popup" role="menu" style={style}><div className="ui-menu__list" data-component="menu-list" onKeyDown={onKeyDown}>{children}</div></FloatingSurface>;
}

export function SandMenuItem({ children, index = 0, disabled = false, focusableWhenDisabled = false, selected = false, onSelect, role = "menuitem", className }: { readonly children: ReactNode; readonly index?: number; readonly disabled?: boolean; readonly focusableWhenDisabled?: boolean; readonly selected?: boolean; readonly onSelect?: () => void; readonly role?: "menuitem" | "menuitemcheckbox" | "menuitemradio"; readonly className?: string }): ReactNode {
  const context = useMenuContext("SandMenuItem");
  const ref = useCallback((node: HTMLElement | null) => context.registerItem(index, node), [context, index]);
  return <div
    aria-checked={role === "menuitemcheckbox" || role === "menuitemradio" ? selected : undefined}
    aria-disabled={disabled || undefined}
    className={`ui-menu__row${className == null ? "" : ` ${className}`}`}
    data-component="menu-row"
    data-disabled={disabled || undefined}
    data-focusable-when-disabled={disabled && focusableWhenDisabled || undefined}
    data-focused={context.activeIndex === index || undefined}
    data-menu-index={index}
    data-selected={selected || undefined}
    onClick={() => { if (!disabled) { onSelect?.(); if (context.closeOnSelect) context.close(); } }}
    onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); if (!disabled) { onSelect?.(); if (context.closeOnSelect) context.close(); } } }}
    ref={ref}
    role={role}
    style={selected ? { background: "var(--cursor-bg-selected)" } : undefined}
    tabIndex={disabled && !focusableWhenDisabled || context.virtualFocus ? -1 : context.activeIndex === index ? 0 : -1}
  >{children}</div>;
}

export interface SandContextMenuProps {
  readonly children: ReactElement;
  readonly content: ReactNode;
  readonly ariaLabel?: string;
  readonly open?: { readonly x: number; readonly y: number } | null;
  readonly onOpenChange?: (open: { readonly x: number; readonly y: number } | null) => void;
  readonly closeOnSelect?: boolean;
  readonly virtualFocus?: boolean;
}

export function SandContextMenu({ children, content, ariaLabel = "Menu", open, onOpenChange, closeOnSelect = true, virtualFocus = false }: SandContextMenuProps): ReactNode {
  const [point, setPoint] = useState(open ?? null);
  const currentPoint = open === undefined ? point : open;
  const lastPoint = useRef(currentPoint);
  if (currentPoint != null) lastPoint.current = currentPoint;
  const parentOpen = useOverlayPresenceOpen();
  const set = (next: { readonly x: number; readonly y: number } | null) => { if (open === undefined) setPoint(next); onOpenChange?.(next); };
  const anchorRef = useRef<HTMLElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const context = useMemo<FloatingContextValue>(() => ({ anchorRef, close: () => set(null), closeOnEscape: true, closeOnOutsidePress: true, open: currentPoint != null && parentOpen, offset: 0, placement: "bottom-start", returnFocus: true, setAnchor: (node) => { anchorRef.current = node; }, setOpen: (next) => { if (!next) set(null); }, surfaceRef }), [currentPoint, onOpenChange, parentOpen]);
  useDismissal(context);
  const trigger = cloneWithRef(children, (node) => { anchorRef.current = node; }, {
    onContextMenu: (event: ReactMouseEvent) => { (children.props as { onContextMenu?: (event: ReactMouseEvent) => void }).onContextMenu?.(event); if (!event.defaultPrevented) { event.preventDefault(); set({ x: event.clientX, y: event.clientY }); } },
    onKeyDown: (event: ReactKeyboardEvent) => { (children.props as { onKeyDown?: (event: ReactKeyboardEvent) => void }).onKeyDown?.(event); if (!event.defaultPrevented && event.shiftKey && event.key === "F10") { event.preventDefault(); const rect = (event.currentTarget as HTMLElement).getBoundingClientRect(); set({ x: rect.left, y: rect.bottom }); } },
  } as never);
  return <FloatingContext.Provider value={context}><div data-context-menu-trigger="true">{trigger}</div><FloatingSurface ariaLabel={ariaLabel} className="ui-menu__content" dataComponent="menu-popup" role="menu" style={{ left: lastPoint.current?.x ?? 8, top: lastPoint.current?.y ?? 8 }}>{content}</FloatingSurface></FloatingContext.Provider>;
}

export interface SandSelectOption<T extends string | number = string> {
  readonly value: T;
  readonly label: ReactNode;
  readonly labelMeta?: ReactNode;
  readonly disabled?: boolean;
  readonly leading?: ReactNode;
  readonly trailing?: ReactNode;
}

export interface SandSelectProps<T extends string | number = string> {
  readonly id?: string;
  readonly triggerRef?: Ref<HTMLButtonElement>;
  readonly value?: T;
  readonly defaultValue?: T;
  readonly onValueChange?: (value: T) => void;
  readonly options: readonly SandSelectOption<T>[];
  readonly placeholder?: ReactNode;
  readonly open?: boolean;
  readonly defaultOpen?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  readonly placement?: SandFloatingPlacement;
  readonly offset?: number;
  readonly menuSize?: "sm" | "md";
  readonly contentWidth?: number | string;
  readonly matchAnchorWidth?: boolean;
  readonly disabled?: boolean;
  readonly required?: boolean;
  readonly name?: string;
  readonly form?: string;
  readonly ariaLabel?: string;
  readonly ariaDescribedBy?: string;
  readonly className?: string;
  /** Keep the popup inside its native modal dialog's interactive top layer. */
  readonly portalContainerRef?: RefObject<HTMLElement | null>;
}

export function SandSelect<T extends string | number = string>({ id, triggerRef: forwardedTriggerRef, value: controlledValue, defaultValue, onValueChange, options, placeholder, open, defaultOpen = false, onOpenChange, placement = "bottom-start", offset = 4, menuSize = "sm", contentWidth, matchAnchorWidth = false, disabled = false, required = false, name, form, ariaLabel = "Select an option", ariaDescribedBy, className, portalContainerRef }: SandSelectProps<T>): ReactNode {
  const listboxId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const typeahead = useRef({ text: "", time: 0 });
  const [value, setValue] = useState<T | undefined>(controlledValue ?? defaultValue);
  const [isOpen, setIsOpen] = useState(open ?? defaultOpen);
  const [invalid, setInvalid] = useState(false);
  const selected = options.find((option) => option.value === (controlledValue ?? value));
  const nativeValue = String(controlledValue ?? value ?? "");
  const errorId = `${listboxId}-required`;
  const actualOpen = open ?? isOpen;
  const updateOpen = (next: boolean) => { if (open === undefined) setIsOpen(next); onOpenChange?.(next); };
  const select = (next: T) => { if (controlledValue === undefined) setValue(next); setInvalid(false); onValueChange?.(next); updateOpen(false); };
  useEffect(() => { if (nativeValue !== "") setInvalid(false); }, [nativeValue]);
  useLayoutEffect(() => {
    if (!actualOpen) return;
    typeahead.current = { text: "", time: 0 };
    const menu = menuRef.current;
    const option = menu?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]:not([aria-disabled="true"])') ?? menu?.querySelector<HTMLElement>('[role="option"]:not([aria-disabled="true"])');
    option?.focus({ preventScroll: true });
    option?.scrollIntoView({ block: "nearest" });
  }, [actualOpen]);
  const navigateOptions = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return;
    if (event.key === "Tab") { triggerRef.current?.focus({ preventScroll: true }); updateOpen(false); return; }
    const enabled = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="option"]:not([aria-disabled="true"])') ?? [])];
    if (enabled.length === 0) return;
    const current = enabled.indexOf(document.activeElement as HTMLElement);
    let next = -1;
    if (["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
      next = event.key === "Home" ? 0 : event.key === "End" ? enabled.length - 1 : current < 0 ? event.key === "ArrowUp" ? enabled.length - 1 : 0 : (current + (event.key === "ArrowUp" ? -1 : 1) + enabled.length) % enabled.length;
    } else if (event.key.length === 1 && !event.altKey && !event.ctrlKey && !event.metaKey) {
      const time = Date.now();
      const previous = time - typeahead.current.time < 750 ? typeahead.current.text : "";
      const text = previous + event.key.toLocaleLowerCase();
      typeahead.current = { text, time };
      const search = [...text].every(character => character === text[0]) ? text[0] : text;
      const start = search.length > 1 ? 0 : 1;
      for (let offset = start; offset < enabled.length + start; offset += 1) {
        const index = (Math.max(current, 0) + offset) % enabled.length;
        const label = enabled[index]?.querySelector(".ui-select-option__label")?.textContent ?? "";
        if (label.trim().toLocaleLowerCase().startsWith(search)) { next = index; break; }
      }
    } else return;
    event.preventDefault(); event.stopPropagation();
    if (next >= 0) { enabled[next]?.focus({ preventScroll: true }); enabled[next]?.scrollIntoView({ block: "nearest" }); }
  };
  return <FloatingRoot open={actualOpen} onOpenChange={updateOpen} placement={placement} offset={offset}>
    <SandFloatingTrigger popupRole="listbox"><button aria-controls={actualOpen ? listboxId : undefined} aria-describedby={[ariaDescribedBy, invalid ? errorId : null].filter(Boolean).join(" ") || undefined} aria-expanded={actualOpen} aria-haspopup="listbox" aria-invalid={invalid || undefined} aria-label={ariaLabel} className={`ui-select-trigger${className == null ? "" : ` ${className}`}`} data-component="select-trigger" disabled={disabled} id={id} ref={mergeRefs(triggerRef, forwardedTriggerRef)} type="button" onKeyDown={(event) => { if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); updateOpen(true); } }}><span className="ui-select-trigger__value sand-settings-select__value">{selected?.label ?? placeholder}</span><SettingsIcon className="ui-select-trigger__chevron" name="chevron-down" size={10} /></button></SandFloatingTrigger>
    {required || name != null || form != null ? <select aria-hidden="true" className="ui-select-native" disabled={disabled} form={form} name={name} required={required} tabIndex={-1} value={nativeValue} onInvalid={(event) => { event.preventDefault(); setInvalid(true); triggerRef.current?.focus({ preventScroll: true }); }} onChange={(event) => { const option = options.find(item => String(item.value) === event.target.value); if (option && option.value !== (controlledValue ?? value)) select(option.value); }}>
      {options.some(option => String(option.value) === "") ? null : <option value="" />}
      {options.map(option => <option disabled={option.disabled} key={String(option.value)} value={String(option.value)}>{typeof option.label === "string" || typeof option.label === "number" ? option.label : String(option.value)}</option>)}
    </select> : null}
    {invalid ? <span className="ui-select-native" id={errorId}>Choose an option.</span> : null}
    <FloatingBackdrop onPointerDown={() => updateOpen(false)} portalContainerRef={portalContainerRef} />
    <FloatingSurface id={listboxId} className="ui-menu__content" dataComponent="select-popup" role="listbox" ariaLabel={ariaLabel} style={{ minWidth: matchAnchorWidth ? "var(--anchor-width)" : contentWidth ?? 200 }} portalContainerRef={portalContainerRef}>
      <div className="ui-menu__layout" data-component="select-positioner" data-size={menuSize} ref={menuRef} onKeyDown={navigateOptions}>
        {options.map((option, index) => <div aria-disabled={option.disabled || undefined} aria-selected={option.value === selected?.value} className="ui-menu__row" data-component="select-item" data-index={index} key={String(option.value)} onClick={() => { if (!option.disabled) select(option.value); }} onKeyDown={(event) => { if (!option.disabled && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); select(option.value); } }} role="option" tabIndex={-1}>{option.leading}<span className="ui-select-option__label">{option.label}</span>{option.labelMeta}{option.trailing}{option.value === selected?.value ? <span aria-hidden="true" data-component="select-item-indicator"><SettingsIcon name="check" size={12} /></span> : null}</div>)}
      </div>
    </FloatingSurface>
  </FloatingRoot>;
}

export interface SandAnchoredTooltipProps {
  readonly anchor: HTMLElement | null;
  readonly open: boolean;
  readonly id?: string;
  readonly placement?: SandFloatingPlacement;
  readonly offset?: number;
  readonly title: ReactNode;
  readonly aside?: ReactNode;
  readonly description?: ReactNode;
  /** Extra class on the duotone surface (e.g. the minimap preview's line clamp). */
  readonly className?: string;
}

function AnchorBinding({ anchor }: { readonly anchor: HTMLElement | null }): null {
  const context = useFloatingContext("SandAnchoredTooltip");
  useLayoutEffect(() => { context.setAnchor(anchor); }, [anchor, context]);
  return null;
}

/** A duotone tooltip for an anchor the caller already owns (native `title` delegation, rail previews). */
export function SandAnchoredTooltip({ anchor, open, id, placement = "top", offset = 4, title, aside, description, className }: SandAnchoredTooltipProps): ReactNode {
  return <FloatingRoot open={open && anchor != null} placement={placement} offset={offset} closeOnOutsidePress={false} closeOnEscape={false} returnFocus={false}>
    <AnchorBinding anchor={anchor} />
    <FloatingSurface id={id} className="ui-menu__tooltip" dataComponent="tooltip-popup" role="tooltip">
      <DuotoneTooltipSurface title={title} aside={aside} description={description} className={className} />
    </FloatingSurface>
  </FloatingRoot>;
}
