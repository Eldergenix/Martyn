import { useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { CodexIcon } from "../../../../../production/codex-workspace/CodexIcon";
import "./message-action-ui.css";

export function MessageActionIcon({ name }: { name: "reaction" | "more" | "reply" | "copy" | "edit" | "thread" }) {
  if (name === "copy") return <CodexIcon className="sand-message-action-icon" name="message-copy" size={16} />;
  if (name === "edit") return <CodexIcon className="sand-message-action-icon" name="message-edit" size={16} />;
  if (name === "more") return <CodexIcon className="sand-message-action-icon" name="ellipsis-horizontal" size={16} />;
  return <svg aria-hidden="true" className="sand-message-action-icon" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    {name === "reaction" ? <><circle cx="12" cy="12" r="9" /><path d="M8 14a4.5 4.5 0 0 0 8 0M8.5 9h.01M15.5 9h.01" /></> : null}
    {name === "reply" ? <path d="m9 5-6 6 6 6M3 11h10a7 7 0 0 1 7 7v1" /> : null}
    {name === "thread" ? <><path d="M14 15H7l-4 4V5a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v6" /><path d="M10 11h9a2 2 0 0 1 2 2v8l-3-3h-8a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2Z" /></> : null}
  </svg>;
}

function popoverFocusableElements(popup: HTMLDivElement, role: "menu" | "dialog"): HTMLElement[] {
  const selector = role === "menu" ? 'button[role="menuitem"]' : 'button, a[href], input, textarea, select, [tabindex]';
  return [...popup.querySelectorAll<HTMLElement>(selector)].filter(element =>
    !element.matches(':disabled, [aria-disabled="true"]') &&
    element.closest('[hidden], [aria-hidden="true"], [inert]') == null &&
    element.closest('[role="menu"], [role="dialog"]') === popup &&
    (role === "menu" || element.tabIndex >= 0));
}

/** Place menus outside the transcript's clipping/scrolling context. */
export function MessageActionPopover({ anchorRef, onClose, label, role = "menu", children }: {
  anchorRef: RefObject<HTMLElement | null>;
  onClose: (restoreFocus: boolean) => void;
  label: string;
  role?: "menu" | "dialog";
  children: ReactNode;
}) {
  const popupRef = useRef<HTMLDivElement>(null);
  const keyboardRef = useRef<((event: KeyboardEvent | ReactKeyboardEvent<HTMLDivElement>) => void) | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const popup = popupRef.current;
    const anchor = anchorRef.current;
    if (popup == null || anchor == null) return;
    let dismissed = false;
    let search = { text: "", at: 0 };
    let pointer: { x: number; y: number } | null = null;
    const close = (restoreFocus: boolean) => {
      if (dismissed) return;
      dismissed = true;
      closeRef.current(restoreFocus);
    };
    const contains = (target: EventTarget | null) => target instanceof Node && (popup.contains(target) || anchor.contains(target));
    const ownsEvent = (event: Event) => contains(event.target) || event.composedPath().some(target => target === popup || target === anchor);
    const focus = (element: HTMLElement) => {
      if (role === "menu") {
        for (const item of popup.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]')) item.tabIndex = item === element ? 0 : -1;
      }
      element.focus({ preventScroll: true });
    };
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const size = popup.getBoundingClientRect();
      const edge = 8;
      const above = rect.top - size.height - 6;
      setPosition({
        left: Math.max(edge, Math.min(rect.right - size.width, window.innerWidth - size.width - edge)),
        top: Math.max(edge, Math.min(above >= edge ? above : rect.bottom + 6, window.innerHeight - size.height - edge)),
      });
    };
    const outside = (event: PointerEvent) => {
      if (!event.defaultPrevented && !ownsEvent(event)) close(false);
    };
    const focused = (event: FocusEvent) => {
      if (!ownsEvent(event)) close(false);
    };
    // Actual mCn -> It/tl -> cQe/Ext: vertical, non-looping menu items,
    // typeahead and pointer ownership; the emoji picker retains ordinary controls.
    const keyboard = (event: KeyboardEvent | ReactKeyboardEvent<HTMLDivElement>) => {
      const nativeEvent = "nativeEvent" in event ? event.nativeEvent : event;
      if (dismissed || event.defaultPrevented || nativeEvent.isComposing || nativeEvent.keyCode === 229 || event.ctrlKey || event.metaKey || event.altKey) return;
      if (!contains(document.activeElement)) return;
      const target = event.target;
      if (target instanceof Element && popup.contains(target) && target.closest('[role="menu"], [role="dialog"]') !== popup) return;
      if (event.shiftKey && event.key !== "Tab" && event.key.length !== 1) return;
      if (event.key === "Escape") {
        event.preventDefault(); event.stopPropagation(); close(true); return;
      }
      const elements = popoverFocusableElements(popup, role);
      const current = elements.indexOf(document.activeElement as HTMLElement);
      if (event.key === "Tab") {
        // Native focus guards keep each open surface's tab order inside it.
        // A reaction dialog can tab through its buttons; a menu has one tab stop.
        if (role === "menu" || current < 0 || (event.shiftKey ? current === 0 : current === elements.length - 1)) {
          event.preventDefault(); event.stopPropagation();
          focus(elements[role === "menu" && current >= 0 ? current : event.shiftKey ? elements.length - 1 : 0] ?? popup);
        }
        return;
      }
      if (role !== "menu" || !elements.length || (target instanceof Element && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]') != null)) return;
      if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
        event.preventDefault(); event.stopPropagation();
        search = { text: "", at: 0 };
        const next = event.key === "Home" ? 0 : event.key === "End" ? elements.length - 1 : current < 0 ? (event.key === "ArrowUp" ? elements.length - 1 : 0) : Math.max(0, Math.min(elements.length - 1, current + (event.key === "ArrowUp" ? -1 : 1)));
        const nextElement = elements[next];
        if (nextElement != null) focus(nextElement);
      } else if (event.key.length === 1 && event.key !== " ") {
        const now = Date.now();
        const key = event.key.toLocaleLowerCase();
        const previous = now - search.at < 750 ? search.text : "";
        const text = previous === key ? key : previous + key;
        search = { text, at: now };
        const start = text.length > 1 ? Math.max(0, current) : current + 1;
        const match = [...elements.slice(start), ...elements.slice(0, start)].find(element =>
          (element.getAttribute("aria-label") ?? element.textContent ?? "").trim().toLocaleLowerCase().startsWith(text));
        if (match != null) { event.preventDefault(); event.stopPropagation(); focus(match); }
        else search = { text: "", at: now };
      }
    };
    const hover = (event: PointerEvent) => {
      if (dismissed || event.defaultPrevented || role !== "menu" || event.pointerType !== "mouse") return;
      if (pointer?.x === event.clientX && pointer.y === event.clientY) return;
      pointer = { x: event.clientX, y: event.clientY };
      search = { text: "", at: 0 };
      const target = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('button[role="menuitem"]') : null;
      if (target != null && popoverFocusableElements(popup, role).includes(target)) focus(target);
    };
    keyboardRef.current = keyboard;
    place();
    const resize = new ResizeObserver(place);
    resize.observe(popup);
    resize.observe(anchor);
    window.addEventListener("resize", place);
    document.addEventListener("scroll", place, true);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", focused);
    anchor.addEventListener("keydown", keyboard);
    popup.addEventListener("pointermove", hover);
    return () => {
      dismissed = true;
      if (keyboardRef.current === keyboard) keyboardRef.current = null;
      resize.disconnect();
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", place, true);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", focused);
      anchor.removeEventListener("keydown", keyboard);
      popup.removeEventListener("pointermove", hover);
    };
  }, [anchorRef, role]);
  const positioned = position != null;
  useLayoutEffect(() => {
    const popup = popupRef.current;
    if (!positioned || popup == null) return;
    const elements = popoverFocusableElements(popup, role);
    if (role === "menu") {
      for (const item of popup.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]')) item.tabIndex = item === elements[0] ? 0 : -1;
    }
    (elements[0] ?? popup).focus({ preventScroll: true });
  }, [positioned, role]);
  return createPortal(<div aria-label={label} aria-orientation={role === "menu" ? "vertical" : undefined} className="sand-message-action-popover" onContextMenu={event => event.stopPropagation()} onKeyDown={event => keyboardRef.current?.(event)} ref={popupRef} role={role} tabIndex={-1} style={{ left: position?.left ?? 0, top: position?.top ?? 0, visibility: position == null ? "hidden" : undefined }}>{children}</div>, document.body);
}
