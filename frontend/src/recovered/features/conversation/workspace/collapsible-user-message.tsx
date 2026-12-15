import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { CodexIcon } from "../../../../production/codex-workspace/CodexIcon";
import "./user-message.css";

const COLLAPSED_LINES = 20;
const LINKS = "a[href], area[href]";
const INTERACTIVE_CONTENT = `${LINKS}, button, input, select, textarea, summary, audio[controls], video[controls], iframe, [contenteditable]:not([contenteditable="false"]), [tabindex]:not([tabindex="-1"])`;

function visibleWithin(element: Element, viewport: Element): boolean {
  const rect = element.getBoundingClientRect(), bounds = viewport.getBoundingClientRect();
  return element.matches(LINKS)
    ? Math.min(rect.right, bounds.right) > Math.max(rect.left, bounds.left) && Math.min(rect.bottom, bounds.bottom) > Math.max(rect.top, bounds.top)
    : rect.top >= bounds.top && rect.right <= bounds.right && rect.bottom <= bounds.bottom && rect.left >= bounds.left;
}

/** Codex keeps twenty lines, reserving the final line for an ellipsis. Code
 * blocks crossing the cut remain intact, and clipped actions leave tab order. */
export function CollapsibleUserMessage({ children, expanded, onExpandedChange }: {
  children: ReactNode;
  expanded: boolean;
  onExpandedChange(expanded: boolean): void;
}) {
  const contentId = useId();
  const viewportRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [measurement, setMeasurement] = useState({ collapsible: false, cut: 0 });
  const collapsed = measurement.collapsible && !expanded;

  useLayoutEffect(() => {
    const viewport = viewportRef.current, content = contentRef.current;
    if (!viewport || !content) return;
    const measure = () => {
      const computed = getComputedStyle(viewport);
      const parsedFontSize = Number.parseFloat(computed.fontSize), parsedLineHeight = Number.parseFloat(computed.lineHeight);
      const fontSize = Number.isFinite(parsedFontSize) && parsedFontSize > 0 ? parsedFontSize : 13;
      const lineHeight = Number.isFinite(parsedLineHeight) && parsedLineHeight > 0 ? parsedLineHeight : fontSize * 1.5;
      const bounds = viewport.getBoundingClientRect();
      const measuredScale = viewport.offsetHeight === 0 ? 1 : bounds.height / viewport.offsetHeight;
      const scale = Number.isFinite(measuredScale) && measuredScale > 0 ? measuredScale : 1;
      let cut = Math.ceil(lineHeight * (COLLAPSED_LINES - 1));
      for (const block of content.querySelectorAll('[data-markdown-copy="code-block"]')) {
        const blockBounds = block.getBoundingClientRect();
        const top = (blockBounds.top - bounds.top) / scale, bottom = (blockBounds.bottom - bounds.top) / scale;
        if (top < cut && bottom > cut) cut = Math.ceil(bottom);
      }
      const collapsible = content.clientWidth > 0 && content.scrollHeight > Math.ceil(lineHeight * COLLAPSED_LINES) + 1;
      setMeasurement(previous => previous.collapsible === collapsible && previous.cut === cut ? previous : { collapsible, cut });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    const mutation = new MutationObserver(measure);
    mutation.observe(content, { childList: true, subtree: true });
    return () => { observer.disconnect(); mutation.disconnect(); };
  }, [children]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current, content = contentRef.current;
    if (!collapsed || !viewport || !content) return;
    const originals = new Map<Element, { inert: boolean; hidden: string | null }>();
    let active = true;
    const setVisibility = (element: Element, visible: boolean) => {
      const original = originals.get(element);
      if (!active || original == null) return;
      element.toggleAttribute("inert", original.inert || !visible);
      if (!visible) element.setAttribute("aria-hidden", "true");
      else if (original.hidden == null) element.removeAttribute("aria-hidden");
      else element.setAttribute("aria-hidden", original.hidden);
    };
    const intersection = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(entries => {
      for (const entry of entries) setVisibility(entry.target, entry.isIntersecting && (entry.target.matches(LINKS) ? entry.intersectionRatio > 0 : entry.intersectionRatio >= 1));
    }, { root: viewport, rootMargin: "0px", threshold: [Number.EPSILON, 1] });
    const update = () => {
      if (!active) return;
      for (const [element, original] of originals) {
        if (content.contains(element)) continue;
        intersection?.unobserve(element);
        element.toggleAttribute("inert", original.inert);
        if (original.hidden == null) element.removeAttribute("aria-hidden");
        else element.setAttribute("aria-hidden", original.hidden);
        originals.delete(element);
      }
      for (const element of content.querySelectorAll(INTERACTIVE_CONTENT)) {
        if (originals.has(element)) {
          if (intersection == null) setVisibility(element, visibleWithin(element, viewport));
          continue;
        }
        if (element.hasAttribute("inert")) continue;
        originals.set(element, { inert: false, hidden: element.getAttribute("aria-hidden") });
        setVisibility(element, intersection == null && visibleWithin(element, viewport));
        intersection?.observe(element);
      }
    };
    update();
    const resize = intersection == null ? new ResizeObserver(update) : null;
    resize?.observe(viewport);
    resize?.observe(content);
    if (intersection == null) viewport.addEventListener("scroll", update, true);
    const mutation = new MutationObserver(update);
    mutation.observe(content, { childList: true, subtree: true });
    return () => {
      active = false;
      intersection?.disconnect(); resize?.disconnect(); mutation.disconnect();
      viewport.removeEventListener("scroll", update, true);
      for (const [element, original] of originals) {
        element.toggleAttribute("inert", original.inert);
        if (original.hidden == null) element.removeAttribute("aria-hidden");
        else element.setAttribute("aria-hidden", original.hidden);
      }
    };
  }, [collapsed, measurement.cut, children]);

  return <div className="sand-user-message-content">
    <div className="sand-user-message-content__text">
      <div className="sand-user-message-content__viewport" data-collapsed={collapsed || undefined} id={contentId} ref={viewportRef} style={collapsed ? { maxHeight: measurement.cut } : undefined}>
        <div className="sand-user-message-content__body" ref={contentRef}>{children}</div>
      </div>
      {collapsed ? <span aria-hidden="true" className="sand-user-message-content__ellipsis">…</span> : null}
    </div>
    {measurement.collapsible ? <button aria-controls={contentId} aria-expanded={expanded} className="sand-user-message-content__toggle" data-thread-find-skip="true" onClick={() => onExpandedChange(!expanded)} type="button">{expanded ? "Show less" : "Show more"}<CodexIcon name="chevron-down" size={14} style={expanded ? { transform: "rotate(180deg)" } : undefined} /></button> : null}
  </div>;
}
