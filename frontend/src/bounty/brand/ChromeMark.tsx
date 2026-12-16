import { useEffect, useRef, useState } from "react";
import { mountChromeMark } from "./chromeRenderer";
import { markExtent, markPath } from "./nullwrightMark";
import "./chrome-mark.css";

const bleed = 1.0666667;
const half = markExtent / 2;

/** The Nullwright mark in polished metal. Shows the flat mark without WebGL. */
export function ChromeMark({ className }: { className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [live, setLive] = useState(false);
  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    const stop = mountChromeMark(target, markPath, { extent: markExtent, bleed });
    setLive(!!stop);
    return () => { stop?.(); setLive(false); };
  }, []);
  return <div className={`nwChromeMark${className ? ` ${className}` : ""}`} data-live={live} aria-hidden="true">
    <svg viewBox={`${-half} ${-half} ${markExtent} ${markExtent}`}><path d={markPath}/></svg>
    <canvas ref={canvas}/>
  </div>;
}
