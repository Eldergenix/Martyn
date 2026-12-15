import { useEffect, useId, useState, type ReactNode } from "react";
import { DUOTONE_COMPACT_LIMIT } from "./duotone-tooltip";
import { SandAnchoredTooltip } from "./sand-floating-primitives";

const TITLE_ATTRIBUTE = "data-tooltip-title";
/** Marks an aria-label the delegate injected, so it follows later title rewrites. */
const LABELLED_ATTRIBUTE = "data-tooltip-labelled";
const SELECTOR = `[title], [${TITLE_ATTRIBUTE}]`;
const MANAGED_SELECTOR = "[data-base-ui-tooltip-trigger]";
const SKIP_SELECTOR = `${MANAGED_SELECTOR}, [data-tooltip="off"], iframe, [hidden], [inert]`;
const MAC_GLYPHS: Record<string, string> = { meta: "⌘", cmd: "⌘", command: "⌘", shift: "⇧", alt: "⌥", option: "⌥", control: "⌃", ctrl: "⌃", enter: "↩", return: "↩", escape: "⎋", esc: "⎋", backspace: "⌫", delete: "⌦", tab: "⇥", arrowup: "↑", arrowdown: "↓", arrowleft: "←", arrowright: "→", space: "␣" };
const OTHER_LABELS: Record<string, string> = { meta: "Win", cmd: "Ctrl", command: "Ctrl", control: "Ctrl", ctrl: "Ctrl", alt: "Alt", shift: "Shift", enter: "Enter", escape: "Esc", esc: "Esc", backspace: "Backspace", delete: "Del", tab: "Tab", arrowup: "↑", arrowdown: "↓", arrowleft: "←", arrowright: "→", space: "Space" };

/** `aria-keyshortcuts` ("Meta+Shift+B Control+K") rendered the way the platform prints it. */
export function formatKeyShortcuts(value: string, platform: string): string {
  const mac = platform === "darwin";
  return value.trim().split(/\s+/u).map(combo => combo.split("+").map(part => {
    const key = part.trim().toLowerCase();
    const named = mac ? MAC_GLYPHS[key] : OTHER_LABELS[key];
    return named ?? (part.length === 1 ? part.toUpperCase() : part);
  }).join(mac ? "" : "+")).join(" ");
}

export interface TitleTooltipContent { readonly title: string; readonly aside?: string; readonly description?: string }

function accessibleName(element: HTMLElement): string {
  const label = element.getAttribute("aria-label")?.trim();
  if (label) return label;
  const text = element.textContent?.replace(/\s+/gu, " ").trim() ?? "";
  return text.length > 80 ? `${text.slice(0, 79).trimEnd()}…` : text;
}

function platformOf(element: HTMLElement): string {
  const declared = element.closest<HTMLElement>("[data-platform]")?.dataset.platform;
  if (declared) return declared;
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad/u.test(navigator.platform) ? "darwin" : "other";
}

/** Move a native title aside (suppressing the browser tooltip) and describe the element. */
export function readTitleTooltip(element: HTMLElement, platform = platformOf(element)): TitleTooltipContent | null {
  if (element.closest(SKIP_SELECTOR) != null) return null;
  const native = element.getAttribute("title");
  if (native != null) {
    element.removeAttribute("title");
    element.setAttribute(TITLE_ATTRIBUTE, native);
    const textless = (element.textContent ?? "").trim().length === 0;
    if (element.hasAttribute(LABELLED_ATTRIBUTE) || (!element.hasAttribute("aria-label") && textless)) {
      element.setAttribute("aria-label", native);
      element.setAttribute(LABELLED_ATTRIBUTE, "");
    }
  }
  const stored = element.getAttribute(TITLE_ATTRIBUTE)?.trim();
  if (!stored) return null;
  const shortcuts = element.getAttribute("aria-keyshortcuts")?.trim();
  const aside = element.getAttribute("data-tooltip-aside")?.trim() || (shortcuts ? formatKeyShortcuts(shortcuts, platform) : undefined);
  const explicit = element.getAttribute("data-tooltip-description")?.trim();
  if (explicit) return { title: stored, ...(aside ? { aside } : {}), description: explicit };
  if (stored.length <= DUOTONE_COMPACT_LIMIT && !/[\r\n]/u.test(stored)) return { title: stored, ...(aside ? { aside } : {}) };
  return { title: accessibleName(element) || stored.split(/\r?\n/u, 1)[0]!, ...(aside ? { aside } : {}), description: stored };
}

interface ActiveTooltip { readonly element: HTMLElement; readonly content: TitleTooltipContent }

function describe(element: HTMLElement, id: string, on: boolean): void {
  const tokens = (element.getAttribute("aria-describedby") ?? "").split(/\s+/u).filter(token => token && token !== id);
  if (on) tokens.push(id);
  if (tokens.length === 0) element.removeAttribute("aria-describedby");
  else element.setAttribute("aria-describedby", tokens.join(" "));
}

/** One document-level owner turns every native `title` into the duotone tooltip. */
export function TitleTooltipDelegate({ openDelay = 200 }: { readonly openDelay?: number } = {}): ReactNode {
  const id = useId();
  const [active, setActive] = useState<ActiveTooltip | null>(null);
  useEffect(() => {
    if (typeof document === "undefined") return;
    let pending: { element: HTMLElement; timer: number } | null = null;
    let current: HTMLElement | null = null;
    const cancel = () => { if (pending != null) window.clearTimeout(pending.timer); pending = null; };
    const close = () => {
      cancel();
      if (current != null) describe(current, id, false);
      current = null;
      setActive(null);
    };
    const open = (element: HTMLElement) => {
      const content = readTitleTooltip(element);
      if (content == null || !element.isConnected) return;
      if (current != null && current !== element) describe(current, id, false);
      current = element;
      describe(element, id, true);
      setActive({ element, content });
    };
    // A React-managed trigger (or anything inside it) owns its own tooltip.
    const target = (event: Event): HTMLElement | null => event.target instanceof Element && event.target.closest(SKIP_SELECTOR) == null ? event.target.closest<HTMLElement>(SELECTOR) : null;
    const onPointerOver = (event: Event) => {
      // Entering a React-managed trigger hands over to its own tooltip, even inside an open titled ancestor.
      if (event.target instanceof Element && event.target.closest(MANAGED_SELECTOR) != null) { if (current != null || pending != null) close(); return; }
      const element = target(event);
      if (element == null || element === current || element === pending?.element) return;
      cancel();
      if (current != null) close();
      if (openDelay <= 0) { open(element); return; }
      pending = { element, timer: window.setTimeout(() => { pending = null; open(element); }, openDelay) };
    };
    const onPointerOut = (event: Event) => {
      const element = target(event);
      if (element == null) return;
      const related = (event as PointerEvent).relatedTarget;
      if (related instanceof Node && element.contains(related)) return;
      if (pending?.element === element) cancel();
      if (current === element) close();
    };
    const onFocusIn = (event: Event) => {
      const element = target(event);
      if (element == null) return;
      let visible = true;
      try { visible = element.matches(":focus-visible"); } catch { /* Older selector engines keep keyboard details. */ }
      if (!visible) return;
      cancel();
      open(element);
    };
    const onFocusOut = (event: Event) => { const element = target(event); if (element != null && current === element) close(); };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    const onInteract = () => close();
    // Only the scroll container that holds the tooltip's element closes it; a streaming thread's auto-scroll must not blind the rest of the app.
    const onScroll = (event: Event) => {
      const container = event.target instanceof Node ? event.target : null;
      const touches = (element: HTMLElement) => container == null || container === document || container.contains(element);
      if (pending != null && touches(pending.element)) cancel();
      if (current != null && touches(current)) close();
    };
    // React re-sets `title` on a converted element when its label changes: adopt the new label (open or closed) and refresh an open tooltip.
    const observer = typeof MutationObserver === "undefined" ? null : new MutationObserver(records => {
      for (const record of records) {
        const element = record.target;
        if (record.type !== "attributes" || !(element instanceof HTMLElement) || !element.hasAttribute("title") || !element.hasAttribute(TITLE_ATTRIBUTE)) continue;
        const content = readTitleTooltip(element);
        if (element !== current) continue;
        if (content == null) close(); else setActive({ element, content });
      }
      if (current != null && !current.isConnected) close();
    });
    observer?.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["title"] });
    document.addEventListener("pointerover", onPointerOver, true);
    document.addEventListener("pointerout", onPointerOut, true);
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("focusout", onFocusOut, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onInteract, true);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("blur", onInteract);
    return () => {
      close();
      observer?.disconnect();
      document.removeEventListener("pointerover", onPointerOver, true);
      document.removeEventListener("pointerout", onPointerOut, true);
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("focusout", onFocusOut, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onInteract, true);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("blur", onInteract);
    };
  }, [id, openDelay]);
  if (active == null) return null;
  return <SandAnchoredTooltip anchor={active.element} open id={id} title={active.content.title} aside={active.content.aside} description={active.content.description} />;
}
