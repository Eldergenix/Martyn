import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CodexIcon } from "./CodexIcon";
import { RightWorkspaceGlyph } from "./right-workspace-glyphs";
import { ThemeTabs } from "../../recovered/ui/theme-tabs";
import "./right-workspace-panel.css";

export type RightWorkspaceTabKind = "browser" | "computer" | "chat" | "files" | "artifacts" | "page" | "markdown" | "subagents" | "insights";
export type RightWorkspaceWidthMode = "regular" | "unified" | "full";
export type RightWorkspacePaneSide = "left" | "right";

export interface RightWorkspaceTab {
  id: string;
  label: string;
  kind: RightWorkspaceTabKind;
  icon?: ReactNode;
  status?: "loading" | "ready" | "error" | "unread";
  canClose?: boolean;
  canRename?: boolean;
  canMove?: boolean;
  renameValue?: string | null;
  renamePlaceholder?: string;
}

export interface RightWorkspacePanelProps {
  tabs: readonly RightWorkspaceTab[];
  activeId: string | null;
  width: number;
  onSelect(id: string): void;
  onCloseTab(id: string): void;
  onCloseTabs?(ids: readonly string[]): void;
  onReorderTabs?(ids: readonly string[]): void;
  onRenameTab?(id: string, title: string | null): void;
  onMoveTab?(id: string, side: RightWorkspacePaneSide): void;
  onAdd(kind: RightWorkspaceTabKind): void;
  onClosePanel(): void;
  onResize(width: number): void;
  renderTab(tab: RightWorkspaceTab): ReactNode;
  minWidth?: number;
  maxWidth?: number;
  widthMode?: RightWorkspaceWidthMode;
  onWidthModeChange?(mode: RightWorkspaceWidthMode): void;
  availableKinds?: readonly RightWorkspaceTabKind[];
  addRequestKey?: number;
  focusRequest?: { readonly tabId: string; readonly source?: HTMLElement | null } | null;
  isHidden?: boolean;
  headerHost?: HTMLElement | null;
  paneSide?: RightWorkspacePaneSide;
  className?: string;
}

// Codex iMt/uMt/dMt: 320px content minimum; regular chat reserve352, unified320.
export function getDefaultRightWorkspaceWidth(mainContentWidth: number, shellHeight: number) {
  return Math.max(320, Math.min(shellHeight * 1.6, mainContentWidth - 500), Math.min(640, mainContentWidth - 352));
}

export function getRightWorkspaceMaximumWidth(mainContentWidth: number, mode: RightWorkspaceWidthMode = "unified") {
  return Math.max(320, mainContentWidth - (mode === "full" ? 0 : mode === "unified" ? 320 : 352));
}

const TAB_OPTIONS: readonly { kind: RightWorkspaceTabKind; label: string }[] = [
  { kind: "insights", label: "Insights" },
  { kind: "files", label: "Files" },
  { kind: "chat", label: "Side chat" },
  { kind: "subagents", label: "Subagents" },
  { kind: "browser", label: "Browser" },
  { kind: "computer", label: "Desktop" },
  { kind: "page", label: "New page" },
  { kind: "artifacts", label: "Artifacts" },
  { kind: "markdown", label: "Markdown" },
];

// Codex ngs/Oc: the empty pane lists its tools in native non-Git order.
const LAUNCHER_ORDER: readonly RightWorkspaceTabKind[] = ["files", "chat", "browser", "computer", "page", "insights", "artifacts", "markdown", "subagents"];

// ngs/g_s uses these exact native launcher glyphs. Product-only tab kinds and
// caller-provided icons retain their existing visual owner.
function PanelTabKindIcon({ kind, size = 16 }: { kind: RightWorkspaceTabKind; size?: number }) {
  switch (kind) {
    case "files": case "chat": case "computer": case "page": return <RightWorkspaceGlyph name={kind} size={size} />;
    case "browser": return <CodexIcon name="globe" size={size} />;
    case "insights": return <CodexIcon name="info-circle" size={size} />;
    case "subagents": return <CodexIcon name="agents" size={size} />;
    case "artifacts": return <CodexIcon name="space" size={size} />;
    case "markdown": return <RightWorkspaceGlyph name="page" size={size} />;
  }
}

function clamp(value: number, minimum: number, maximum: number) {
  return Math.max(minimum, Math.min(value, maximum));
}

// nXr/fXr retain the measured strip until the pointer leaves its close targets.
interface PointerCloseLock {
  width: number;
  count: number;
  leadingSpace: number;
  scrollWidth: number;
  scrollOffset: number;
  extraWidth: number;
  isOverflowing: boolean;
  pendingClose: { id: string; wasLast: boolean } | null;
}

// Q$r toolbar assets: arrow-up-right-arrow-down-left-sm-light-16 and its inverse.
function PanelFullScreenIcon({ expanded }: { expanded: boolean }) {
  return <svg aria-hidden="true" focusable="false" width="16" height="16" viewBox="0 0 16 16" fill="currentColor">{expanded ? <>
    <path d="M6.16622 8.80776C6.73222 8.80776 7.19146 9.26719 7.19161 9.83315V12.6662C7.19161 12.9561 6.95617 13.1915 6.66622 13.1915C6.37644 13.1913 6.14083 12.956 6.14083 12.6662V10.5939L3.37228 13.3703C3.16754 13.5755 2.83441 13.5759 2.62911 13.3712C2.42414 13.1665 2.4237 12.8343 2.62813 12.629L5.39278 9.85756H3.33321C3.04354 9.85737 2.808 9.62283 2.80782 9.33315C2.80798 9.04345 3.04353 8.80796 3.33321 8.80776H6.16622Z" />
    <path d="M12.6281 2.62905C12.8326 2.42395 13.1649 2.42297 13.3703 2.6271C13.5757 2.83159 13.5766 3.16477 13.3723 3.37026L10.6125 6.14174H12.6662C12.9561 6.14174 13.1914 6.37636 13.1916 6.66616C13.1916 6.95608 12.9562 7.19155 12.6662 7.19155H9.83321C9.26719 7.19148 8.80785 6.73219 8.80782 6.16616V3.33315C8.80782 3.04324 9.04332 2.80783 9.33321 2.80776C9.62316 2.80776 9.8586 3.0432 9.8586 3.33315V5.4103L12.6281 2.62905Z" />
  </> : <>
    <path d="M6.31909 8.95312C6.52412 8.74814 6.85627 8.74811 7.06128 8.95312C7.26625 9.15814 7.26625 9.4903 7.06128 9.69531L4.61108 12.1455H6.66284C6.95279 12.1455 7.18823 12.3809 7.18823 12.6709C7.18797 12.9606 6.95263 13.1963 6.66284 13.1963H3.4314C3.08669 13.1961 2.80687 12.9159 2.8064 12.5713V9.34082C2.8064 9.05093 3.04191 8.81552 3.33179 8.81543C3.62166 8.81552 3.8562 9.05093 3.8562 9.34082V11.416L6.31909 8.95312Z" />
    <path d="M12.5681 2.81055C12.9131 2.81067 13.1929 3.09062 13.1931 3.43555V6.66602C13.1931 6.95597 12.9577 7.19141 12.6677 7.19141C12.3779 7.19123 12.1433 6.95586 12.1433 6.66602V4.58984L9.68042 7.05273C9.47539 7.25774 9.14325 7.25775 8.93823 7.05273C8.7336 6.84769 8.73336 6.51544 8.93823 6.31055L11.3875 3.86133H9.33667C9.0468 3.86124 8.81128 3.62583 8.81128 3.33594C8.81128 3.04604 9.0468 2.81064 9.33667 2.81055H12.5681Z" />
  </>}</svg>;
}

// BJr/Ep: the native close glyph is scaled to 14px from its 21px canvas.
function PanelTabCloseIcon() {
  return <svg aria-hidden="true" focusable="false" width="14" height="14" viewBox="0 0 21 21" fill="currentColor"><path d="M14.6549 5.57307C14.9283 5.2997 15.3718 5.2997 15.6451 5.57307C15.9185 5.84643 15.9185 6.28993 15.6451 6.5633L11.3903 10.8182L15.6451 15.0731L15.735 15.1834C15.9141 15.4551 15.8842 15.8242 15.6451 16.0633C15.4061 16.3024 15.0369 16.3322 14.7653 16.1531L14.6549 16.0633L10.4 11.8084L6.14515 16.0633C5.87178 16.3367 5.42828 16.3367 5.15492 16.0633C4.88155 15.7899 4.88155 15.3464 5.15492 15.0731L9.4098 10.8182L5.15492 6.5633L5.06507 6.45295C4.88597 6.18128 4.91584 5.81214 5.15492 5.57307C5.39399 5.33399 5.76313 5.30413 6.0348 5.48322L6.14515 5.57307L10.4 9.82795L14.6549 5.57307Z" /></svg>;
}

/** Codex fXr/BJr tab strip and Gz panel divider, with Cursor Glass presentation. */
export function RightWorkspacePanel({ tabs, activeId, width, onSelect, onCloseTab, onCloseTabs, onReorderTabs, onRenameTab, onMoveTab, onAdd, onClosePanel, onResize, renderTab, minWidth = 320, maxWidth, widthMode = "unified", onWidthModeChange, availableKinds, addRequestKey = 0, focusRequest, isHidden = false, headerHost = null, paneSide = "right", className = "" }: RightWorkspacePanelProps) {
  const panelRef = useRef<HTMLElement>(null);
  const toolbarRef = useRef<HTMLElement>(null);
  const tabGroupRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const addWrapRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());
  const labelRefs = useRef(new Map<string, HTMLSpanElement>());
  const labelObserver = useRef<ResizeObserver | null>(null);
  const dragRef = useRef<{ pointerId: number; x: number; width: number; rawWidth: number; moved: boolean } | null>(null);
  const focusAddedTab = useRef<{ ids: Set<string>; selectedId: string | null } | null>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const renameDraft = useRef<{ id: string; value: string; initialValue: string } | null>(null);
  const draggingTab = useRef<string | null>(null);
  const previousSplitMode = useRef<Exclude<RightWorkspaceWidthMode, "full">>("unified");
  const previousAddRequest = useRef(0);
  const previousTabs = useRef(tabs);
  const previousFocusRequest = useRef<RightWorkspacePanelProps["focusRequest"]>(null);
  const menuEntryFocus = useRef<"menu" | "first" | "last">("first");
  const menuSearch = useRef({ value: "", updatedAt: 0 });
  const [parentWidth, setParentWidth] = useState(0);
  const [stripWidth, setStripWidth] = useState(0);
  const [pointerCloseLock, setPointerCloseLock] = useState<PointerCloseLock | null>(null);
  const frozenTabWidth = pointerCloseLock?.width ?? null;
  const [resizing, setResizing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [contextTabId, setContextTabId] = useState<string | null>(null);
  const [menuPoint, setMenuPoint] = useState<{ x: number; y: number } | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; edge: "before" | "after" } | null>(null);
  const [menuPosition, setMenuPosition] = useState({ left: 0, top: 0, maxHeight: 400 });
  const instanceId = useId();
  const requestedWidth = Number.isFinite(width) ? width : 600;
  const maximum = Math.max(minWidth, Number.isFinite(maxWidth) ? maxWidth! : getRightWorkspaceMaximumWidth(parentWidth || requestedWidth + 320, widthMode));
  const panelWidth = widthMode === "full" ? parentWidth || requestedWidth : clamp(requestedWidth, minWidth, maximum);
  const reserveRenameWidth = renamingId != null && stripWidth / Math.max(1, tabs.length) < 160;
  const tabWidth = frozenTabWidth ?? clamp((stripWidth - (reserveRenameWidth ? 160 : 0)) / Math.max(1, tabs.length - (reserveRenameWidth ? 1 : 0)), 90, 240);
  const stripLeadingSpace = pointerCloseLock?.leadingSpace ?? 0;
  const stripMinimumWidth = pointerCloseLock == null ? undefined : Math.max(pointerCloseLock.count * tabWidth, pointerCloseLock.scrollWidth);
  const scrollerWidth = Math.min(stripWidth, Math.max(0, tabs.length * tabWidth + stripLeadingSpace + (pointerCloseLock?.extraWidth ?? 0) - (pointerCloseLock?.scrollOffset ?? 0) + (reserveRenameWidth ? Math.max(0, 160 - tabWidth) : 0)));
  const selectedId = tabs.some((tab) => tab.id === activeId) ? activeId : tabs[0]?.id ?? null;
  const options = TAB_OPTIONS.filter((option) => availableKinds == null ? option.kind !== "subagents" && option.kind !== "insights" : availableKinds.includes(option.kind));
  const launcherOptions = [...options].sort((a, b) => LAUNCHER_ORDER.indexOf(a.kind) - LAUNCHER_ORDER.indexOf(b.kind));
  const contextTab = tabs.find((tab) => tab.id === contextTabId);
  const closeableTabs = tabs.filter((tab) => tab.canClose !== false);
  const isMac = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
  const hasTabActions = (tab: RightWorkspaceTab) => tab.canClose !== false || !!onRenameTab && tab.canRename !== false || !!onMoveTab && tab.canMove !== false;
  const tabDomId = (id: string) => `${instanceId}-tab-${encodeURIComponent(id)}`;
  const panelDomId = (id: string) => `${instanceId}-panel-${encodeURIComponent(id)}`;
  useLayoutEffect(() => {
    if (!focusRequest || focusRequest === previousFocusRequest.current || isHidden || selectedId !== focusRequest.tabId) return;
    previousFocusRequest.current = focusRequest;
    const active = document.activeElement;
    if (!document.hasFocus() || active !== focusRequest.source && active !== document.body && active !== document.documentElement) return;
    tabRefs.current.get(focusRequest.tabId)?.focus({ preventScroll: true });
  }, [focusRequest, isHidden, selectedId]);
  const measureLabel = (label: HTMLSpanElement) => {
    if (label.scrollWidth > label.clientWidth) label.dataset.overflow = "true";
    else delete label.dataset.overflow;
  };
  const bindLabel = (id: string, element: HTMLSpanElement | null) => {
    const previous = labelRefs.current.get(id);
    if (previous && previous !== element) labelObserver.current?.unobserve(previous);
    if (!element) { labelRefs.current.delete(id); return; }
    labelRefs.current.set(id, element);
    measureLabel(element);
    labelObserver.current?.observe(element);
  };

  useLayoutEffect(() => {
    const observer = new ResizeObserver((entries) => entries.forEach((entry) => measureLabel(entry.target as HTMLSpanElement)));
    labelObserver.current = observer;
    labelRefs.current.forEach((label) => { measureLabel(label); observer.observe(label); });
    return () => { observer.disconnect(); labelObserver.current = null; };
  }, [headerHost]);

  useLayoutEffect(() => {
    if (previousAddRequest.current === addRequestKey) return;
    previousAddRequest.current = addRequestKey;
    if (addRequestKey > 0) { menuEntryFocus.current = "first"; setContextTabId(null); setMenuPoint(null); setMenuOpen(true); }
  }, [addRequestKey]);

  useLayoutEffect(() => {
    if (isHidden) { setMenuOpen(false); renameDraft.current = null; setRenamingId(null); setPointerCloseLock(null); }
  }, [isHidden]);

  useLayoutEffect(() => {
    if (contextTabId != null && contextTab == null) setMenuOpen(false);
    if (renamingId != null && !tabs.some((tab) => tab.id === renamingId)) { renameDraft.current = null; setRenamingId(null); }
  }, [tabs, contextTabId, contextTab, renamingId]);

  useLayoutEffect(() => {
    if (renamingId == null) return;
    renameInputRef.current?.focus({ preventScroll: true });
    renameInputRef.current?.select();
  }, [renamingId]);

  useLayoutEffect(() => setPointerCloseLock(null), [stripWidth]);

  useLayoutEffect(() => {
    const opened = tabs.length > previousTabs.current.length;
    previousTabs.current = tabs;
    setPointerCloseLock(current => {
      if (current == null) return current;
      if (opened || tabs.length === 0) return null;
      const pending = current.pendingClose;
      if (pending == null || tabs.some(tab => tab.id === pending.id)) return current;
      const expandLast = pending.wasLast && !current.isOverflowing;
      return { ...current,
        width: expandLast ? Math.min(240, ((tabs.length + 1) * current.width + current.leadingSpace) / tabs.length) : current.width,
        count: expandLast ? tabs.length : current.count,
        leadingSpace: expandLast ? 0 : current.leadingSpace + (pending.wasLast ? current.width : 0),
        pendingClose: null,
      };
    });
  }, [tabs]);

  useLayoutEffect(() => {
    if (widthMode !== "full") previousSplitMode.current = widthMode;
  }, [widthMode]);

  useLayoutEffect(() => {
    const parent = panelRef.current?.parentElement;
    const group = tabGroupRef.current;
    const add = addWrapRef.current;
    const measure = () => {
      if (parent) setParentWidth(parent.clientWidth);
      if (group) setStripWidth(Math.max(0, group.clientWidth - (add?.clientWidth ?? 0)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (parent) observer.observe(parent);
    if (group) observer.observe(group);
    if (add) observer.observe(add);
    return () => observer.disconnect();
  }, [headerHost]);

  useLayoutEffect(() => {
    if (resizing || frozenTabWidth != null) return;
    const button = selectedId == null ? null : tabRefs.current.get(selectedId);
    button?.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (focusAddedTab.current && selectedId != null && (!focusAddedTab.current.ids.has(selectedId) || focusAddedTab.current.selectedId !== selectedId) && button) {
      focusAddedTab.current = null;
      button.focus({ preventScroll: true });
    }
  }, [selectedId, tabs.length, resizing, frozenTabWidth, menuOpen]);

  useLayoutEffect(() => {
    if (!menuOpen) return;
    menuSearch.current = { value: "", updatedAt: 0 };
    const placeMenu = () => {
      const trigger = addRef.current?.getBoundingClientRect();
      const menu = menuRef.current;
      if ((!trigger && !menuPoint) || !menu) return;
      const bottom = menuPoint?.y ?? trigger!.bottom;
      const top = menuPoint?.y ?? trigger!.top;
      const left = menuPoint?.x ?? trigger!.left;
      const spaceBelow = Math.max(0, window.innerHeight - bottom - 12);
      const spaceAbove = Math.max(0, top - 12);
      const above = spaceBelow < menu.scrollHeight && spaceAbove > spaceBelow;
      const maxHeight = Math.min(window.innerHeight - 16, above ? spaceAbove : spaceBelow);
      setMenuPosition({
        left: clamp(left, 8, Math.max(8, window.innerWidth - menu.offsetWidth - 8)),
        top: clamp(above ? top - Math.min(menu.scrollHeight, maxHeight) - 1 : bottom + 1, 8, Math.max(8, window.innerHeight - maxHeight - 8)),
        maxHeight: Math.max(0, maxHeight),
      });
    };
    placeMenu();
    const menu = menuRef.current;
    const items = menu?.querySelectorAll<HTMLButtonElement>("[role=menuitem]:not(:disabled)");
    const focus = menuEntryFocus.current === "menu" ? menu : menuEntryFocus.current === "last" ? items?.[items.length - 1] : items?.[0];
    (focus ?? menu)?.focus({ preventScroll: true });
    window.addEventListener("resize", placeMenu);
    document.addEventListener("scroll", placeMenu, true);
    return () => { window.removeEventListener("resize", placeMenu); document.removeEventListener("scroll", placeMenu, true); };
  }, [menuOpen, menuPoint, contextTabId]);

  useEffect(() => {
    if (!menuOpen) return;
    const closeOutside = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target) && !addRef.current?.contains(event.target)) setMenuOpen(false);
    };
    const focusOutside = (event: FocusEvent) => {
      const trigger = contextTabId == null ? addRef.current : tabRefs.current.get(contextTabId);
      if (event.target instanceof Node && !menuRef.current?.contains(event.target) && !trigger?.contains(event.target)) setMenuOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("focusin", focusOutside);
    return () => { document.removeEventListener("pointerdown", closeOutside); document.removeEventListener("focusin", focusOutside); };
  }, [menuOpen, contextTabId]);

  // Codex rXr retains the close target until the pointer leaves a 60px/40px
  // band for 300ms; wheel, keyboard, outside clicks, and focus loss unlock it.
  useEffect(() => {
    if (frozenTabWidth == null) return;
    const toolbar = toolbarRef.current;
    const ownerDocument = toolbar?.ownerDocument;
    const ownerWindow = ownerDocument?.defaultView;
    if (toolbar == null || ownerDocument == null || ownerWindow == null) return;
    const boundary = toolbar.closest<HTMLElement>('header[data-app-shell-header-layout]') ?? toolbar;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const clearTimer = () => { if (timer != null) clearTimeout(timer); timer = undefined; };
    const unlock = () => { clearTimer(); setPointerCloseLock(null); };
    const schedule = () => { timer ??= setTimeout(unlock, 300); };
    const checkPointer = (event: globalThis.PointerEvent) => {
      const rect = boundary.getBoundingClientRect();
      const scale = rect.height / (boundary.offsetHeight || rect.height);
      const rtl = ownerWindow.getComputedStyle(toolbar).direction === "rtl";
      if (event.clientX >= rect.left - (rtl ? 60 * scale : 0) && event.clientX < rect.right + (rtl ? 0 : 60 * scale) && event.clientY >= rect.top && event.clientY < rect.bottom + 40 * scale) clearTimer();
      else schedule();
    };
    const outside = (event: globalThis.PointerEvent) => { clearTimer(); if (!(event.target instanceof Node) || !toolbar.contains(event.target)) unlock(); };
    const leaveWindow = (event: globalThis.PointerEvent) => { if (event.relatedTarget == null) schedule(); };
    ownerDocument.addEventListener("pointermove", checkPointer, { capture: true, passive: true });
    ownerDocument.addEventListener("pointerover", checkPointer, { capture: true, passive: true });
    ownerDocument.addEventListener("pointerdown", outside, true);
    ownerDocument.addEventListener("pointerout", leaveWindow, true);
    ownerDocument.addEventListener("keydown", unlock, true);
    ownerDocument.addEventListener("wheel", unlock, { capture: true, passive: true });
    ownerDocument.addEventListener("pointercancel", unlock, true);
    ownerWindow.addEventListener("blur", unlock);
    return () => { clearTimer(); ownerDocument.removeEventListener("pointermove", checkPointer, true); ownerDocument.removeEventListener("pointerover", checkPointer, true); ownerDocument.removeEventListener("pointerdown", outside, true); ownerDocument.removeEventListener("pointerout", leaveWindow, true); ownerDocument.removeEventListener("keydown", unlock, true); ownerDocument.removeEventListener("wheel", unlock, true); ownerDocument.removeEventListener("pointercancel", unlock, true); ownerWindow.removeEventListener("blur", unlock); };
  }, [frozenTabWidth != null, headerHost]);

  const selectTab = (id: string, focus = false) => {
    focusAddedTab.current = null;
    setPointerCloseLock(null);
    onSelect(id);
    if (focus) tabRefs.current.get(id)?.focus({ preventScroll: true });
  };
  const closeTab = (id: string, keyboard = false) => {
    if (tabs.find((tab) => tab.id === id)?.canClose === false) return;
    if (!keyboard) {
      const strip = stripRef.current;
      if (strip != null) {
        const scrollOffset = Math.abs(strip.scrollLeft);
        const renderedWidth = parseFloat(getComputedStyle(strip).width);
        setPointerCloseLock(current => ({ ...(current ?? {
          width: tabWidth, count: tabs.length, leadingSpace: 0,
          scrollWidth: strip.scrollWidth, scrollOffset,
          extraWidth: Math.max(0, (Number.isFinite(renderedWidth) ? renderedWidth : strip.clientWidth) + scrollOffset - tabs.length * tabWidth),
          isOverflowing: strip.scrollWidth > strip.clientWidth,
        }), scrollOffset, pendingClose: { id, wasLast: tabs.at(-1)?.id === id } }));
      }
    }
    onCloseTab(id);
    if (keyboard) {
      const toolbar = toolbarRef.current;
      requestAnimationFrame(() => {
        if (toolbar == null || !toolbar.isConnected || toolbarRef.current !== toolbar) return;
        const available = [...toolbar.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)')].filter(tab => tab.closest('[inert]') == null);
        const selected = available.find(tab => tab.getAttribute('aria-selected') === 'true') ?? available[0];
        const fallback = addRef.current;
        (selected ?? (fallback?.isConnected && fallback.closest('[inert]') == null ? fallback : null))?.focus({ preventScroll: true });
      });
    }
  };
  const closeMenu = (restoreFocus = false) => {
    setMenuOpen(false);
    if (restoreFocus) (contextTabId == null ? addRef.current : tabRefs.current.get(contextTabId) ?? addRef.current)?.focus({ preventScroll: true });
  };
  const openKind = (kind: RightWorkspaceTabKind) => {
    focusAddedTab.current = { ids: new Set(tabs.map((tab) => tab.id)), selectedId };
    setPointerCloseLock(null);
    closeMenu(true);
    onAdd(kind);
  };
  const openNewMenu = (focus: "menu" | "first" | "last" = "first") => {
    menuEntryFocus.current = focus;
    setContextTabId(null);
    setMenuPoint(null);
    setMenuOpen(true);
    if (menuOpen && contextTabId == null) {
      const items = menuRef.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]:not(:disabled)");
      (focus === "menu" ? menuRef.current : focus === "last" ? items?.[items.length - 1] : items?.[0])?.focus({ preventScroll: true });
    }
  };
  const beginRename = (id: string) => {
    const tab = tabs.find((candidate) => candidate.id === id);
    if (!tab || tab.canRename === false || !onRenameTab) return;
    closeMenu();
    const value = tab.renameValue === undefined ? tab.label : tab.renameValue ?? "";
    renameDraft.current = { id, value, initialValue: value };
    setRenamingId(id);
  };
  const finishRename = (cancelled = false, restoreFocus = false) => {
    const draft = renameDraft.current;
    renameDraft.current = null;
    setRenamingId(null);
    if (!draft) return;
    const title = draft.value.trim();
    if (!cancelled && title !== draft.initialValue.trim()) onRenameTab?.(draft.id, title || null);
    if (restoreFocus) requestAnimationFrame(() => tabRefs.current.get(draft.id)?.focus({ preventScroll: true }));
  };
  const closeMany = (ids: readonly string[]) => {
    const closable = ids.filter((id) => tabs.some((tab) => tab.id === id && tab.canClose !== false));
    if (!closable.length) return;
    closeMenu();
    setPointerCloseLock(null);
    onCloseTabs?.(closable);
    requestAnimationFrame(() => (stripRef.current?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]') ?? addRef.current)?.focus({ preventScroll: true }));
  };
  const reorderAt = (id: string, targetId: string, edge: "before" | "after") => {
    if (!onReorderTabs || id === targetId) return;
    const ids = tabs.map((tab) => tab.id).filter((candidate) => candidate !== id);
    const index = ids.indexOf(targetId);
    if (index < 0) return;
    ids.splice(index + (edge === "after" ? 1 : 0), 0, id);
    setPointerCloseLock(null);
    onReorderTabs(ids);
  };
  const dropTab = (event: DragEvent<HTMLDivElement>, targetId: string) => {
    const id = draggingTab.current;
    if (!id || !onReorderTabs) return;
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    reorderAt(id, targetId, (event.clientX < rect.left + rect.width / 2) !== rtl ? "before" : "after");
    draggingTab.current = null;
    setDraggedId(null);
    setDropTarget(null);
  };
  const moveTabToPane = (id: string, side: RightWorkspacePaneSide) => {
    if (!onMoveTab || tabs.find((tab) => tab.id === id)?.canMove === false) return;
    closeMenu();
    setPointerCloseLock(null);
    onMoveTab(id, side);
    requestAnimationFrame(() => tabRefs.current.get(id)?.focus({ preventScroll: true }));
  };
  const navigateTabs = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented) return;
    if (!(event.target instanceof HTMLButtonElement) || event.target.getAttribute("role") !== "tab") return;
    const index = tabs.findIndex((tab) => tabRefs.current.get(tab.id) === event.target);
    if (index < 0) return;
    if (event.key === "Delete" && tabs[index].canClose !== false) {
      event.preventDefault();
      closeTab(tabs[index].id, true);
      return;
    }
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const offset = (event.key === "ArrowRight") !== rtl ? 1 : -1;
    const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (index + offset + tabs.length) % tabs.length;
    if (next !== index) selectTab(tabs[next].id, true);
  };
  const navigateMenu = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
      return;
    }
    // Native MenuContent keeps Tab within the menu; Escape restores its owner.
    if (event.key === "Tab") { event.preventDefault(); return; }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]:not(:disabled)") ?? []);
    if (!items.length) return;
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
        : index < 0 ? event.key === "ArrowUp" ? items.length - 1 : 0 : clamp(index + (event.key === "ArrowDown" ? 1 : -1), 0, items.length - 1);
      items[next]?.focus({ preventScroll: true });
      return;
    }
    if (event.key.length !== 1) return;
    const now = Date.now();
    const previous = now - menuSearch.current.updatedAt < 1000 ? menuSearch.current.value : "";
    if (event.key === " " && !previous) return;
    event.preventDefault();
    const value = `${previous}${event.key.toLocaleLowerCase()}`;
    menuSearch.current = { value, updatedAt: now };
    const query = [...value].every(character => character === value.charAt(0)) ? value.charAt(0) : value;
    // Repeated initials cycle; a longer prefix can continue matching the row
    // that already has focus. Native menu typeahead expires after one second.
    const ordered = [...items.slice(index + 1), ...items.slice(0, index + 1)];
    if (query.length > 1 && index >= 0) ordered.unshift(items[index]);
    ordered.find(item => (item.querySelector("[data-menu-label]")?.textContent ?? item.textContent ?? "").trim().toLocaleLowerCase().startsWith(query))?.focus({ preventScroll: true });
  };
  const toggleFullWidth = () => onWidthModeChange?.(widthMode === "full" ? previousSplitMode.current : "full");
  const beginResize = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || dragRef.current != null) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    setPointerCloseLock(null);
    dragRef.current = { pointerId: event.pointerId, x: event.clientX, width: panelWidth, rawWidth: panelWidth, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
    setResizing(true);
  };
  const updateResizeSize = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const zoom = panelRef.current ? panelRef.current.getBoundingClientRect().width / panelRef.current.offsetWidth : 1;
    drag.rawWidth = drag.width + (paneSide === "left" ? event.clientX - drag.x : drag.x - event.clientX) / (zoom || 1);
    drag.moved ||= drag.x !== event.clientX;
    onResize(clamp(drag.rawWidth, minWidth, maximum));
  };
  const moveResize = (event: PointerEvent<HTMLDivElement>) => updateResizeSize(event);
  const endResize = (event: PointerEvent<HTMLDivElement>, cancelled = false) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    // Gz applies the final pointer-up coordinate before its resize-end action.
    // Cancellation keeps the last live width without committing collapse/full.
    if (!cancelled && drag.moved) updateResizeSize(event);
    dragRef.current = null;
    setResizing(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (cancelled || !drag.moved) return;
    if (drag.rawWidth < minWidth / 2) onClosePanel();
    else if (drag.rawWidth > maximum && parentWidth - drag.rawWidth < minWidth / 2) onWidthModeChange?.("full");
  };
  const resizeWithKeyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = paneSide === "left" ? -10 : 10;
    const next = event.key === "Home" ? minWidth : event.key === "End" ? maximum : event.key === "ArrowLeft" ? panelWidth + step : event.key === "ArrowRight" ? panelWidth - step : null;
    if (next == null) return;
    event.preventDefault();
    event.stopPropagation();
    onResize(clamp(next, minWidth, maximum));
  };

  const toolbar = <header ref={toolbarRef} className="cw-right-workspace__toolbar" onKeyDown={navigateTabs} onPointerCancel={() => setPointerCloseLock(null)}>
    <div ref={tabGroupRef} className="cw-right-workspace__tab-group">
      <ThemeTabs ref={stripRef} className="cw-right-workspace__tab-scroller" keyboardNavigation={false} selectedSurfaceSelector=".cw-right-workspace__tab" role="tablist" aria-label="Task tabs" aria-orientation="horizontal" style={{ width: scrollerWidth, overflowAnchor: pointerCloseLock == null ? undefined : "none" }}>
        <div className="cw-right-workspace__tab-strip" style={{ minWidth: stripMinimumWidth, paddingInlineStart: stripLeadingSpace }}>
        {tabs.map((tab, index) => <div key={tab.id} className="cw-right-workspace__tab" data-selected={tab.id === selectedId || undefined} data-status={tab.status} data-closable={tab.canClose !== false || undefined} data-renaming={renamingId === tab.id || undefined} data-dragging={draggedId === tab.id || undefined} data-drop-edge={dropTarget?.id === tab.id ? dropTarget.edge : undefined} style={{ width: renamingId === tab.id ? Math.max(160, tabWidth) : tabWidth }} onContextMenu={(event) => { if (event.target instanceof HTMLInputElement || !hasTabActions(tab)) return; event.preventDefault(); event.stopPropagation(); menuEntryFocus.current = "menu"; setPointerCloseLock(null); setContextTabId(tab.id); setMenuPoint({ x: event.clientX, y: event.clientY }); setMenuOpen(true); }} onDragOver={(event) => { if (!draggingTab.current || !onReorderTabs) return; event.preventDefault(); event.dataTransfer.dropEffect = "move"; const rect = event.currentTarget.getBoundingClientRect(); const rtl = getComputedStyle(event.currentTarget).direction === "rtl"; setDropTarget({ id: tab.id, edge: (event.clientX < rect.left + rect.width / 2) !== rtl ? "before" : "after" }); }} onDragLeave={(event) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDropTarget(null); }} onDrop={(event) => dropTab(event, tab.id)}>
          <button ref={(element) => { if (element) tabRefs.current.set(tab.id, element); else tabRefs.current.delete(tab.id); }} id={tabDomId(tab.id)} className="cw-right-workspace__tab-button" type="button" role="tab" aria-selected={tab.id === selectedId} aria-controls={panelDomId(tab.id)} aria-keyshortcuts={tab.canClose !== false ? "Delete" : undefined} aria-label={tab.status && tab.status !== "ready" ? `${tab.label}, ${tab.status}` : tab.label} tabIndex={tab.id === selectedId ? 0 : -1} title={tab.label} draggable={!!onReorderTabs && renamingId !== tab.id} onDragStart={(event) => { draggingTab.current = tab.id; setDraggedId(tab.id); setPointerCloseLock(null); event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("application/x-praxa-workspace-tab", tab.id); }} onDragEnd={() => { draggingTab.current = null; setDraggedId(null); setDropTarget(null); }} onClick={(event) => { if (event.detail !== 0 && event.ctrlKey && isMac) return; selectTab(tab.id); event.currentTarget.focus({ preventScroll: true }); }} onDoubleClick={onRenameTab && tab.canRename !== false ? () => beginRename(tab.id) : undefined} onKeyDown={(event) => { if ((event.key === "ContextMenu" || event.key === "F10" && event.shiftKey) && hasTabActions(tab)) { event.preventDefault(); event.stopPropagation(); menuEntryFocus.current = "first"; const rect = event.currentTarget.getBoundingClientRect(); setContextTabId(tab.id); setMenuPoint({ x: rect.left, y: rect.bottom }); setMenuOpen(true); } }} onMouseDown={(event) => { if (event.button !== 0 || event.ctrlKey && isMac) event.preventDefault(); }} onAuxClick={(event) => { if (event.button === 1 && tab.canClose !== false) { event.preventDefault(); closeTab(tab.id); } }}>
            <span className="cw-right-workspace__tab-icon">{tab.icon ?? <PanelTabKindIcon kind={tab.kind} />}</span>
            <span ref={(element) => bindLabel(tab.id, element)} className="cw-right-workspace__tab-label" dir="auto">{tab.label}</span>
            {tab.status && tab.status !== "ready" && <span className={`cw-right-workspace__status cw-right-workspace__status--${tab.status}`} aria-hidden="true" />}
          </button>
          {renamingId === tab.id && <div className="cw-right-workspace__tab-rename" onPointerDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}><span className="cw-right-workspace__tab-icon">{tab.icon ?? <PanelTabKindIcon kind={tab.kind} />}</span><input ref={renameInputRef} type="text" aria-label="Tab title" dir="auto" defaultValue={renameDraft.current?.value ?? ""} placeholder={tab.renamePlaceholder ?? tab.label} onFocus={(event) => event.currentTarget.select()} onChange={(event) => { if (renameDraft.current) renameDraft.current.value = event.currentTarget.value; }} onBlur={() => finishRename()} onKeyDown={(event) => { if (event.nativeEvent.isComposing) return; if (event.key === "Escape" || event.key === "Enter") { event.preventDefault(); event.stopPropagation(); finishRename(event.key === "Escape", true); } }} /></div>}
          {renamingId !== tab.id && tab.canClose !== false && <button className="cw-right-workspace__tab-close" type="button" aria-label={`Close ${tab.label} tab`} title={`Close ${tab.label} tab`} tabIndex={-1} onPointerDown={(event) => event.stopPropagation()} onMouseDown={(event) => { event.preventDefault(); event.stopPropagation(); }} onClick={() => closeTab(tab.id)}><PanelTabCloseIcon /></button>}
          {index < tabs.length - 1 && tab.id !== selectedId && tabs[index + 1]?.id !== selectedId && <span className="cw-right-workspace__tab-separator" aria-hidden="true" />}
        </div>)}
        </div>
      </ThemeTabs>
      <div ref={addWrapRef} className="cw-right-workspace__add-wrap" data-empty={tabs.length === 0 || undefined}>
        <button ref={addRef} className="cw-right-workspace__toolbar-button" type="button" title="New tab" aria-label="New tab" aria-haspopup="menu" aria-expanded={menuOpen && contextTabId == null} aria-controls={menuOpen && contextTabId == null ? `${instanceId}-menu` : undefined} disabled={!options.length} onClick={(event) => { if (event.detail !== 0 && event.ctrlKey && isMac) return; if (options.some((option) => option.kind === "browser")) openKind("browser"); else if (menuOpen && contextTabId == null) closeMenu(); else openNewMenu(event.detail === 0 ? "first" : "menu"); }} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); openNewMenu("menu"); }} onKeyDown={(event) => { if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return; if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "ContextMenu" || event.key === "F10" && event.shiftKey) { event.preventDefault(); event.stopPropagation(); openNewMenu(event.key === "ArrowUp" ? "last" : "first"); } }}><CodexIcon name="plus-compact" size={16} /></button>
      </div>
    </div>
      {onWidthModeChange && <button className="cw-right-workspace__toolbar-button" type="button" title={widthMode === "full" ? "Exit full screen" : "Enter full screen"} aria-label={widthMode === "full" ? "Exit full screen" : "Enter full screen"} aria-pressed={widthMode === "full"} onClick={toggleFullWidth}><PanelFullScreenIcon expanded={widthMode === "full"} /></button>}
      <button className="cw-right-workspace__toolbar-button" type="button" title="Hide workspace panel" aria-label="Hide workspace panel" onClick={onClosePanel}><CodexIcon name="sidebar-compact" size={16} style={paneSide === "right" ? { transform: "scaleX(-1)" } : undefined} /></button>
    </header>;

  const resizeHandle = (inTitlebar = false) => widthMode !== "full" && <div className={`cw-right-workspace__resize${inTitlebar ? " cw-right-workspace__resize--titlebar" : ""}`} role={inTitlebar ? "presentation" : "separator"} aria-hidden={inTitlebar || undefined} aria-label={inTitlebar ? undefined : "Resize workspace panes"} aria-orientation={inTitlebar ? undefined : "vertical"} aria-valuemin={inTitlebar ? undefined : minWidth} aria-valuemax={inTitlebar ? undefined : maximum} aria-valuenow={inTitlebar ? undefined : Math.round(panelWidth)} tabIndex={inTitlebar ? undefined : 0} onKeyDown={resizeWithKeyboard} onPointerDown={beginResize} onPointerMove={moveResize} onPointerUp={(event) => endResize(event)} onPointerCancel={(event) => endResize(event, true)} onLostPointerCapture={(event) => endResize(event, true)} onDoubleClick={() => onResize(clamp(getDefaultRightWorkspaceWidth(parentWidth, panelRef.current?.clientHeight ?? 600), minWidth, maximum))}>
    <span className="cw-right-workspace__resize-line" />
  </div>;

  return <aside ref={panelRef} className={`cw-right-workspace ${className}`} aria-label="Workspace panel" aria-hidden={isHidden || undefined} inert={isHidden || undefined} data-pane-side={paneSide} data-width-mode={widthMode} data-resizing={resizing || undefined} data-header-portaled={headerHost != null || undefined} style={{ width: widthMode === "full" ? "100%" : panelWidth } as CSSProperties}>
    {resizeHandle()}
    {headerHost == null ? toolbar : createPortal(<div className="cw-right-workspace__titlebar" hidden={isHidden} aria-hidden={isHidden || undefined} inert={isHidden || undefined} data-pane-side={paneSide} data-width-mode={widthMode} data-resizing={resizing || undefined} style={{ width: widthMode === "full" ? "100%" : panelWidth }}>{resizeHandle(true)}{toolbar}</div>, headerHost)}
    <div className="cw-right-workspace__content">
      {tabs.map((tab) => <div key={tab.id} id={panelDomId(tab.id)} className="cw-right-workspace__view" role="tabpanel" aria-labelledby={tabDomId(tab.id)} tabIndex={-1} hidden={tab.id !== selectedId} aria-busy={tab.status === "loading" || undefined}>{renderTab(tab)}</div>)}
      {tabs.length === 0 && <div className="cw-right-workspace__launcher"><div className="cw-right-workspace__launcher-center">
        {launcherOptions.length ? <ul className="cw-right-workspace__launcher-list" aria-label="Workspace tools">{launcherOptions.map(option => <li key={option.kind}><button className="cw-right-workspace__launcher-action" type="button" aria-label={option.label} onClick={() => openKind(option.kind)}><PanelTabKindIcon kind={option.kind} /><span>{option.label}</span></button></li>)}</ul>
          : <div className="cw-right-workspace__launcher-unavailable" role="status">No tabs are available for this chat</div>}
      </div></div>}
    </div>
    {menuOpen && !isHidden && createPortal(<div ref={menuRef} id={`${instanceId}-menu`} className="cw-right-workspace-menu" role="menu" tabIndex={-1} aria-label={contextTab ? `${contextTab.label} tab actions` : "Open new tab"} style={menuPosition} onKeyDown={navigateMenu} onPointerMove={event => { if (event.pointerType !== "mouse" || !(event.target instanceof Element)) return; const item = event.target.closest<HTMLButtonElement>('[role="menuitem"]'); (item && !item.disabled && event.currentTarget.contains(item) ? item : event.currentTarget).focus({ preventScroll: true }); }} onPointerLeave={event => { if (event.pointerType === "mouse" && event.currentTarget.contains(document.activeElement)) event.currentTarget.focus({ preventScroll: true }); }}>
      {contextTab ? <>
        {onRenameTab && contextTab.canRename !== false && <button type="button" role="menuitem" tabIndex={-1} onClick={() => beginRename(contextTab.id)}><RightWorkspaceGlyph name="rename" /><span data-menu-label>Rename</span></button>}
        {onMoveTab && contextTab.canMove !== false && <>
          {(widthMode === "full" || contextTab.id !== selectedId || paneSide !== "left") && <button type="button" role="menuitem" tabIndex={-1} onClick={() => moveTabToPane(contextTab.id, "left")}><CodexIcon name="sidebar-compact" size={16} /><span data-menu-label>Move to left pane</span></button>}
          {(widthMode === "full" || contextTab.id !== selectedId || paneSide !== "right") && <button type="button" role="menuitem" tabIndex={-1} onClick={() => moveTabToPane(contextTab.id, "right")}><CodexIcon name="sidebar-compact" size={16} style={{ transform: "scaleX(-1)" }} /><span data-menu-label>Move to right pane</span></button>}
        </>}
        {contextTab.canClose !== false && <>
          {(onRenameTab && contextTab.canRename !== false || onMoveTab && contextTab.canMove !== false) && <div className="cw-right-workspace-menu__separator" role="separator" />}
          <button type="button" role="menuitem" tabIndex={-1} onClick={() => { closeMenu(); closeTab(contextTab.id, true); }}><RightWorkspaceGlyph name="close" /><span data-menu-label>Close</span><kbd>Delete</kbd></button>
          {onCloseTabs && <><button type="button" role="menuitem" tabIndex={-1} disabled={!closeableTabs.some((tab) => tab.id !== contextTab.id)} onClick={() => closeMany(closeableTabs.filter((tab) => tab.id !== contextTab.id).map((tab) => tab.id))}><RightWorkspaceGlyph name="close" /><span data-menu-label>Close other tabs</span></button><button type="button" role="menuitem" tabIndex={-1} disabled={!tabs.slice(tabs.findIndex((tab) => tab.id === contextTab.id) + 1).some((tab) => tab.canClose !== false)} onClick={() => closeMany(tabs.slice(tabs.findIndex((tab) => tab.id === contextTab.id) + 1).map((tab) => tab.id))}><RightWorkspaceGlyph name="close" /><span data-menu-label>Close tabs to the right</span></button></>}
        </>}
      </> : options.map((option) => <button type="button" role="menuitem" key={option.kind} tabIndex={-1} onClick={() => openKind(option.kind)}><PanelTabKindIcon kind={option.kind} /><span data-menu-label>{option.label}</span></button>)}
    </div>, document.body)}
  </aside>;
}
