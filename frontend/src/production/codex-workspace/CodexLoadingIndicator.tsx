import { useLayoutEffect, useRef } from "react";
import { CodexIcon } from "./CodexIcon";
import "./codex-loading-indicator.css";

/** Native page loader: a delayed, synchronized spin with reduced-motion support. */
export function CodexLoadingIndicator({ size = 28, delayed = true }: { readonly size?: number; readonly delayed?: boolean }) {
  const glyph = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    for (const animation of glyph.current?.getAnimations?.() ?? []) animation.startTime = 0;
  }, []);
  return <span aria-hidden="true" className="cw-loading-indicator" data-delayed={delayed || undefined}>
    <CodexIcon name="loading" size={size} ref={glyph} />
  </span>;
}
