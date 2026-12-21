import { useId, useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { Check, ChevronRight } from "lucide-react";
import "./menus.css";

type Props = {
  label: string;
  icon: ReactNode;
  children: ReactNode;
  className?: string;
  align?: "start" | "end";
  active?: boolean;
};
const openChild = ":scope > [role=menu]:popover-open";
const enabled = ":scope > button:enabled";
const visible = ":popover-open";

function keydown(e: KeyboardEvent<HTMLDivElement>) {
  if (e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing) return;
  const panel = e.currentTarget;
  const target = e.target as HTMLElement;
  const items = Array.from(panel.querySelectorAll<HTMLButtonElement>(enabled));
  const index = items.findIndex(item => item === target);
  const rtl = getComputedStyle(panel).direction === "rtl";
  const nested = panel.dataset.align === "side";
  if (e.key === "Tab") { panel.closest<HTMLElement>(".pj-menu-root")?.hidePopover(); return; }
  if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End") {
    const step = e.key === "ArrowDown" ? 1 : -1;
    const start = index < 0 && step < 0 ? 0 : index;
    const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : (start + step + items.length) % items.length;
    panel.querySelector<HTMLElement>(openChild)?.hidePopover();
    items[next]?.focus();
  } else if (e.key === "Escape" || (nested && e.key === (rtl ? "ArrowRight" : "ArrowLeft"))) {
    panel.hidePopover();
    (panel.previousElementSibling as HTMLElement)?.focus({ preventScroll: true });
  } else if (e.key === (rtl ? "ArrowLeft" : "ArrowRight") && target.hasAttribute("popovertarget")) {
    const sub = target.nextElementSibling as HTMLElement;
    if (!sub.matches(visible)) target.click();
    sub.querySelector<HTMLButtonElement>(enabled)?.focus();
  } else {
    const quick = items.find(item => item.dataset.shortcut === e.key.toLowerCase());
    if (quick) quick.click();
    else if (e.key.length === 1 && e.key !== " ")
      [...items.slice(index + 1), ...items.slice(0, index + 1)].find(item => item.textContent?.trim().toLowerCase().startsWith(e.key.toLowerCase()))?.focus();
    else return;
  }
  e.stopPropagation();
  e.preventDefault();
}

// Native popovers keep nested menus in the same dismiss stack, including inside a modal.
export function ProjectMenu({ label, icon, children, className = "icon", align = "end", active }: Props) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  return <>
    <button type="button" className={className + " pj-menu-trigger"} aria-label={label} title={label}
      aria-haspopup="menu" popoverTarget={id} data-indicator={active || undefined}
      onKeyDown={e => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        if (!panel.current?.matches(visible)) e.currentTarget.click();
        const items = panel.current?.querySelectorAll<HTMLButtonElement>(enabled);
        items?.[e.key === "ArrowDown" ? 0 : items.length - 1]?.focus();
      }}>
      {icon}
    </button>
    <div className="pj-command-menu pj-menu-root" popover="auto" ref={panel} id={id} role="menu" tabIndex={-1}
      data-align={align} aria-label={label} onKeyDown={keydown} onToggle={e => {
        const menu = e.currentTarget;
        if (e.newState === "open") {
          if (!menu.contains(document.activeElement)) menu.focus({ preventScroll: true });
        } else menu.removeAttribute("style");
      }} onPointerMove={e => {
        const row = (e.target as Element).closest("button");
        if (!row?.matches("[role^=menuitem]") || row.closest("[role=menu]") !== e.currentTarget) return;
        if (!row.hasAttribute("popovertarget")) e.currentTarget.querySelector<HTMLElement>(openChild)?.hidePopover();
        if (row !== document.activeElement) row.focus({ preventScroll: true });
      }} onClickCapture={e => {
        const row = (e.target as Element).closest("button");
        if (row?.matches(":enabled:not([popovertarget]):not([data-keep-open])")) e.currentTarget.hidePopover();
      }}>{children}</div>
  </>;
}

export function projectContextMenu(e: MouseEvent) {
  if ((e.target as Element).closest("[popover],dialog,input,textarea")) return;
  const trigger = e.currentTarget.querySelector<HTMLButtonElement>(".pj-menu-trigger");
  const menu = trigger?.nextElementSibling as HTMLElement | undefined;
  if (!menu || !trigger) return;
  e.preventDefault();
  if (!menu.matches(visible)) trigger.click();
  if (!e.clientX && !e.clientY) return;
  menu.style.setProperty("position-area", "none");
  menu.style.left = Math.max(6, Math.min(e.clientX, innerWidth - menu.offsetWidth - 8)) + "px";
  menu.style.top = Math.max(6, Math.min(e.clientY, innerHeight - menu.offsetHeight - 12)) + "px";
}

export function Submenu({ label, value, children }: { label: string; value: string; children: ReactNode }) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  return <>
    <button role="menuitem" type="button" aria-haspopup="menu" popoverTarget={id}
      onPointerEnter={e => {
        if (e.pointerType === "mouse" && !ref.current?.matches(visible)) e.currentTarget.click();
      }} onClick={e => {
        if (ref.current?.matches(visible)) e.preventDefault();
        if (e.detail === 0 && !e.currentTarget.matches(":hover")) {
          requestAnimationFrame(() => ref.current?.querySelector<HTMLButtonElement>(enabled)?.focus());
        }
      }}>{label}<span className="pj-menu-hint">{value}</span><ChevronRight/></button>
    <div className="pj-command-menu" popover="auto" ref={ref} id={id} role="menu" data-align="side"
      aria-label={label} onKeyDown={keydown}>{children}</div>
  </>;
}

export function MenuAction({ children, shortcut, danger, disabled, onClick }: {
  children: ReactNode; shortcut?: string; danger?: boolean; disabled?: boolean; onClick(): void;
}) {
  return <button type="button" role="menuitem" data-shortcut={shortcut} disabled={disabled} data-danger={danger} onClick={onClick}>
    {children}{shortcut && <kbd>{shortcut === "backspace" ? "⌫" : shortcut.toUpperCase()}</kbd>}
  </button>;
}

export function MenuChoice({ label, checked, hint, onClick, disabled }: {
  label: string; checked: boolean; hint?: number; onClick(): void; disabled?: boolean;
}) {
  return <button type="button" role="menuitemradio" aria-checked={checked} onClick={onClick} disabled={disabled}>
    <span className="pj-choice-label" title={label}>{label}</span><span className="pj-menu-hint">{hint}</span>{checked && <Check/>}
  </button>;
}
