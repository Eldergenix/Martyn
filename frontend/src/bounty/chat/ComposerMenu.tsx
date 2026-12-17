import { useLayoutEffect, useRef, type ReactNode } from "react";
import { moveMenuFocus } from "../models/usePickerMenu";

// Keep the menu inside the visible chat pane, even when the composer scrolls,
// wraps onto several lines or sits alongside an open artifact viewer.
export function ComposerMenu({ kind, children, close, back }: {
  kind: "plus" | "permission"; children: ReactNode; close: () => void; back: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const menu = ref.current!;
    const pane = menu.closest<HTMLElement>(".conversation")!;
    const button = pane.querySelector<HTMLButtonElement>(".gptAdd")!;
    const composer = button.closest<HTMLElement>("form")!;
    menu.showPopover();
    function position() {
      const area = pane.getBoundingClientRect();
      const anchor = button.getBoundingClientRect();
      const top = Math.max(0, area.top) + 10, bottom = Math.min(area.bottom, innerHeight) - 10;
      const width = Math.min(kind === "plus" ? 272 : 326, area.width - 20);
      menu.style.width = width + "px";
      const left = Math.max(area.left + 10, Math.min(anchor.left, area.right - width - 10));
      const gap = 14; // 8px composer inset plus 6px clearance
      const above = anchor.top - gap - top, below = bottom - anchor.bottom - gap;
      const preferred = menu.scrollHeight + 2;
      const up = preferred <= above || above >= below;
      const height = Math.min(preferred, Math.max(above, below), bottom - top);
      menu.style.maxHeight = height + "px";
      menu.style.left = left + "px";
      menu.style.top = Math.max(top, Math.min(bottom - height, up ? anchor.top - gap - height : anchor.bottom + gap)) + "px";
    }
    position();
    menu.focus({ preventScroll: true });
    const observer = new ResizeObserver(position);
    for (const target of [pane, composer, button]) observer.observe(target);
    pane.addEventListener("scroll", position);
    window.addEventListener("resize", position);
    return () => {
      observer.disconnect();
      pane.removeEventListener("scroll", position);
      window.removeEventListener("resize", position);
      if (menu.matches(":popover-open")) menu.hidePopover();
    };
  }, [kind]);

  return <div className="mpMenu composerMenu" id="composer-actions" role="menu" ref={ref} tabIndex={-1}
    popover="manual" aria-label={kind === "plus" ? "Add context" : "Permission mode"}
    onKeyDown={event => {
      const target = event.target as HTMLElement;
      if (["ArrowUp","ArrowDown","Home","End"].includes(event.key)) moveMenuFocus(event.currentTarget, event.key, target);
      else if (event.key === "ArrowRight" && target.matches("[aria-haspopup]")) target.click();
      else if (event.key === "ArrowLeft" && kind === "permission") back();
      else if (event.key === "Escape" || event.key === "Tab") close();
      else return;
      event.preventDefault();
      event.stopPropagation();
    }}>
    {children}
  </div>;
}
