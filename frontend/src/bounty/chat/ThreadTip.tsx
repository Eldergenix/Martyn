import { useEffect, useRef, type ReactNode } from "react";
import "./threads.css";

export function ThreadTip({ label, detail, titleOnly, children }: { label: string; detail?: string | undefined; titleOnly?: boolean; children: ReactNode }) {
  const trigger = useRef<HTMLSpanElement>(null);
  const popup = useRef<HTMLSpanElement>(null);
  const timer = useRef<number | undefined>(undefined);

  function hide() {
    clearTimeout(timer.current);
    if (popup.current?.matches(":popover-open")) popup.current.hidePopover();
  }
  function show() {
    hide();
    timer.current = window.setTimeout(() => {
      const tip = popup.current, anchor = trigger.current;
      if (!tip || !anchor || !label || !anchor.offsetWidth || anchor.querySelector('[aria-expanded="true"]')) return;
      if (titleOnly && anchor.firstElementChild && anchor.firstElementChild.scrollWidth <= anchor.clientWidth) return;
      const rect = anchor.getBoundingClientRect();
      tip.showPopover();
      tip.style.left = Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, rect.left + (rect.width - tip.offsetWidth) / 2)) + "px";
      tip.style.top = (rect.top > tip.offsetHeight + 12 ? rect.top - tip.offsetHeight - 6 : rect.bottom + 6) + "px";
    }, 500);
  }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") hide(); };
    function listen() {
      const open = tip.matches(":popover-open");
      if (open) {
        document.addEventListener("scroll", hide, true);
        document.addEventListener("keydown", onKey);
        window.addEventListener("resize", hide);
      } else cleanup();
    }
    function cleanup() {
      document.removeEventListener("scroll", hide, true);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", hide);
    }
    const tip = popup.current!;
    tip.addEventListener("toggle", listen);
    return () => {
      tip.removeEventListener("toggle", listen);
      clearTimeout(timer.current);
      cleanup();
    };
  }, []);
  return <span className={titleOnly ? "threadTip threadTitle" : "threadTip"} ref={trigger} onMouseEnter={show} onMouseLeave={hide} onPointerDown={hide}
    onFocus={event => { if (event.target.matches(":focus-visible")) show(); }} onBlur={hide}>
    {children}
    <span ref={popup} role="tooltip" popover="manual" className="threadHint">{label}{detail && <small>{detail}</small>}</span>
  </span>;
}
