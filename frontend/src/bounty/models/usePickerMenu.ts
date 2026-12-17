import { useEffect, useEffectEvent, useRef, useState, type CSSProperties } from "react";

// The new-chat picker opens below the whole composer. Other menus choose the roomier side.
export function menuPosition(anchor: HTMLElement, align: "start" | "end" | "submenu"): CSSProperties {
  const { innerHeight, innerWidth } = anchor.ownerDocument.defaultView ?? window;
  const nested = align === "submenu";
  const r = anchor.getBoundingClientRect();
  const composer = align === "end" ? anchor.closest('.conversation.fresh [data-slot="chat-input"]') : null;
  const bottom = composer?.getBoundingClientRect().bottom ?? r.bottom;
  const below = innerHeight - bottom;
  // A tall, expanded draft can leave too little room even for the fixed footer.
  const above = (!composer || below < 140) && r.top > below;
  const width = Math.min(innerWidth - 20, nested ? 296 : 278);
  const x = nested ? (r.right + width + 20 <= innerWidth ? r.right + 9 : r.left - width - 9)
    : align === "start" ? r.left : r.right - width;
  const space = above ? r.top : below;
  return { width, left: Math.max(10, Math.min(innerWidth - width - 10, x)),
    maxHeight: nested ? Math.min(432, innerHeight - 20) : space - 16,
    ...(nested
      ? above ? { bottom: Math.max(10, Math.min(innerHeight - r.bottom - 7, innerHeight - 442)) }
        : { top: Math.max(10, Math.min(r.top - 7, innerHeight - 442)) }
      : above ? { bottom: innerHeight - r.top + 6 } : { top: bottom + 6 }) };
}

export function usePickerMenu(align: "start" | "end", reset?: () => void) {
  const [anchor, setAnchor] = useState<CSSProperties>();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const onDismiss = useEffectEvent(() => reset?.());

  function show() {
    const button = trigger.current;
    if (!button || button.closest("[inert]") || !button.offsetWidth) return false;
    setAnchor(menuPosition(button, align));
    return true;
  }

  function close() {
    reset?.();
    setAnchor(undefined);
    trigger.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (!anchor) return;
    const doc = trigger.current?.ownerDocument ?? document;
    const view = doc.defaultView ?? window;
    const dismiss = (e: Event) => {
      const path = e.composedPath();
      if (path.some(node => node === panel.current || node === trigger.current)) return;
      setAnchor(undefined);
      onDismiss();
    };
    view.addEventListener("pointerdown", dismiss, true);
    view.addEventListener("focusin", dismiss);
    view.addEventListener("resize", dismiss);
    doc.addEventListener("scroll", dismiss, true);
    return () => {
      view.removeEventListener("pointerdown", dismiss, true);
      view.removeEventListener("focusin", dismiss);
      view.removeEventListener("resize", dismiss);
      doc.removeEventListener("scroll", dismiss, true);
    };
  }, [anchor]);

  return { anchor, trigger, panel, show, close, host: trigger.current?.closest(".nw") };
}

export function moveMenuFocus(menu: Element, key: string, node: HTMLElement) {
  const buttons = Array.from(menu.querySelectorAll<HTMLButtonElement>("button:enabled:not(.rankBadge)"));
  const index = buttons.findIndex(b => b === node);
  const direction = key === "ArrowDown" ? 1 : -1;
  const start = index >= 0 ? index : direction > 0 ? -1 : 0;
  const next = key === "Home" ? 0 : key === "End" ? buttons.length - 1 :
    (start + direction + buttons.length) % buttons.length;
  buttons[next]?.focus();
}
