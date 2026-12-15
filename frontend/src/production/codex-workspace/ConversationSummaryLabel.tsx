import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useReducedMotion } from "../../recovered/shared/motion-preference";
import "./conversation-summary-label.css";

export interface ConversationSummaryLabelProps {
  readonly children: ReactNode;
  readonly className?: string;
}

interface LabelOverflow {
  readonly contentWidth: number;
  readonly distance: number;
  readonly speed: number;
}

type MarqueeStyle = CSSProperties & {
  "--cw-summary-label-duration": string;
  "--cw-summary-label-distance": string;
  "--cw-summary-label-timing": string;
};

// Installed Codex 26.930.61225: Dso → iso/aso/oso, default stop-at-end.
function scrollStyle({ distance, speed }: LabelOverflow): MarqueeStyle {
  const delay = .35;
  const scrolling = distance / speed;
  const duration = delay + scrolling;
  const point = (progress: number, time: number) => `${progress.toFixed(4)} ${(time / duration * 100).toFixed(4)}%`;
  const points = Array.from({ length: 33 }, (_, index) => {
    const t = index / 32;
    const inverse = 1 - t;
    const first = 3 * inverse ** 2 * t;
    const second = 3 * inverse * t ** 2;
    const end = t ** 3;
    return point(first * .6 + second + end, delay + scrolling * (first * .49 + second * .7 + end));
  });
  return {
    "--cw-summary-label-duration": `${duration.toFixed(3)}s`,
    "--cw-summary-label-distance": `${distance}px`,
    "--cw-summary-label-timing": `linear(${[point(0, 0), ...points].join(", ")})`,
  };
}

/** The summary row retains its click, accessible name, title and keyboard focus. */
export function ConversationSummaryLabel({ children, className }: ConversationSummaryLabelProps) {
  const viewportRef = useRef<HTMLSpanElement>(null);
  const trackRef = useRef<HTMLSpanElement>(null);
  const contentRef = useRef<HTMLSpanElement>(null);
  const [overflow, setOverflow] = useState<LabelOverflow | null>(null);
  const reduceMotion = useReducedMotion();

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const track = trackRef.current;
    const content = contentRef.current;
    if (viewport == null || track == null || content == null) return;
    const view = viewport.ownerDocument.defaultView;
    if (view == null) return;
    const measure = () => {
      if (viewport.checkVisibility?.({ contentVisibilityAuto: true }) === false) return;
      const measuredContentWidth = content.getBoundingClientRect().width;
      const contentWidth = measuredContentWidth > 0 ? measuredContentWidth : content.scrollWidth;
      const measuredViewportWidth = viewport.getBoundingClientRect().width;
      const viewportWidth = measuredViewportWidth > 0 ? measuredViewportWidth : viewport.clientWidth;
      const distance = contentWidth - viewportWidth;
      if (viewportWidth <= 0 || distance < 1) {
        setOverflow(previous => previous == null ? previous : null);
        return;
      }
      const computed = view.getComputedStyle(content);
      const measuredFontSize = Number.parseFloat(computed.fontSize);
      const fontSize = Number.isFinite(measuredFontSize) ? measuredFontSize : 13;
      const measuredSpeed = Number.parseFloat(computed.getPropertyValue("--cw-summary-label-speed"));
      const speed = fontSize * (Number.isFinite(measuredSpeed) && measuredSpeed > 0 ? measuredSpeed : 2);
      setOverflow(previous => previous?.contentWidth === contentWidth && previous.distance === distance && previous.speed === speed
        ? previous : { contentWidth, distance, speed });
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(viewport);
    observer?.observe(track);
    observer?.observe(content);
    if (observer == null) view.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      if (observer == null) view.removeEventListener("resize", measure);
    };
  }, [children]);

  const animationStyle = useMemo(() => overflow != null && !reduceMotion ? scrollStyle(overflow) : undefined, [overflow, reduceMotion]);
  return <span className={["cw-conversation-summary-label", className].filter(Boolean).join(" ")} data-slot="thread-summary-panel-item-label">
    <span className="cw-conversation-summary-label__viewport" ref={viewportRef} draggable={false}
      data-marquee-text="true" data-marquee-overflowing={overflow != null || undefined} data-marquee-animatable={animationStyle != null || undefined}>
      <span className="cw-conversation-summary-label__clip" style={animationStyle}>
        <span className="cw-conversation-summary-label__track" ref={trackRef}>
          <span className="cw-conversation-summary-label__content" ref={contentRef} data-marquee-content="true">{children}</span>
        </span>
      </span>
    </span>
  </span>;
}
