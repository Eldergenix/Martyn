import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import "./conversation-surface.css";

const TOP_FADE_HEIGHT = 40;
const BOTTOM_FADE_HEIGHT = 32;
const COMPOSER_SCROLL_CLEARANCE = 16;
export const CONVERSATION_SCROLL_CLEARANCE = { top: TOP_FADE_HEIGHT, bottom: COMPOSER_SCROLL_CLEARANCE } as const;

export interface ConversationViewportInsets {
  readonly top: number;
  readonly bottom: number;
}

/** Keep transcript content beneath the chrome while leaving both ends reachable. */
export function ConversationSurface({ browserMode, presentation = "default", header, composer, children }: {
  readonly browserMode: boolean;
  readonly presentation?: "default" | "messages";
  readonly header: ReactNode;
  readonly composer: ReactNode;
  readonly children: (insets?: ConversationViewportInsets) => ReactNode;
}) {
  const headerRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  const [insets, setInsets] = useState<ConversationViewportInsets>({ top: 0, bottom: 106 });
  useLayoutEffect(() => {
    if (browserMode) return;
    const measure = () => {
      const top = headerRef.current?.offsetHeight ?? 0;
      const bottom = composerRef.current?.offsetHeight ?? 0;
      setInsets((current) => current.top === top && current.bottom === bottom ? current : { top, bottom });
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (headerRef.current) observer.observe(headerRef.current);
    if (composerRef.current) observer.observe(composerRef.current);
    return () => observer.disconnect();
  }, [browserMode, presentation]);

  return <div className={`cw-conversation-surface${browserMode ? " cw-chat-browser-mode" : ""}${presentation === "messages" ? " cw-agent-messages" : ""}`} data-floating={!browserMode || undefined} style={{
    "--conversation-header-inset": `${insets.top}px`,
    "--conversation-composer-inset": `${insets.bottom}px`,
    "--conversation-top-fade-height": `${TOP_FADE_HEIGHT}px`,
    "--conversation-bottom-fade-height": `${BOTTOM_FADE_HEIGHT}px`,
  } as CSSProperties}>
    <main className={`sand-chat-stage${browserMode ? " cw-chat-browser-stage" : ""}`}>
      <div className="cw-chat-top-chrome" ref={headerRef}>{header}</div>
      {children(browserMode ? undefined : {
        top: insets.top + CONVERSATION_SCROLL_CLEARANCE.top,
        bottom: insets.bottom + CONVERSATION_SCROLL_CLEARANCE.bottom,
      })}
    </main>
    <div className="sand-chat-input-dock" ref={composerRef}>{composer}</div>
  </div>;
}
