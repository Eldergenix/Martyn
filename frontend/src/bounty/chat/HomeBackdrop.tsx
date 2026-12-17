import { useEffect, useRef, useState } from "react";

// Keep the Nex /app field outside the keyed Conversation. Sending the first
// message replaces that component, but the existing canvas must fade in place.
export function HomeBackdrop({ fresh }: { fresh: boolean }) {
  const [retained, setRetained] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const mounted = fresh || retained;
  useEffect(() => {
    if (fresh) {
      setRetained(true);
      return;
    }
    if (!retained) return;
    const timer = window.setTimeout(() => setRetained(false), 500);
    return () => window.clearTimeout(timer);
  }, [fresh, retained]);

  useEffect(() => {
    const target = canvas.current;
    const host = target?.closest("main");
    if (!mounted || !target || !host) return;
    let disposed = false;
    let cleanup: (() => void) | undefined;
    let restore: (() => void) | undefined;
    void import("./ambient-code/lifecycle").then(({ mountAmbientCode }) => {
      if (disposed) return;
      restore = () => {
        cleanup?.();
        cleanup = mountAmbientCode(target, host);
      };
      target.addEventListener("webglcontextrestored", restore);
      restore();
    }).catch(() => { /* The composer remains usable without WebGL. */ });
    return () => {
      disposed = true;
      if (restore) target.removeEventListener("webglcontextrestored", restore);
      cleanup?.();
    };
  }, [mounted]);

  return mounted ? <div className="homeBackdrop" aria-hidden="true" data-leaving={!fresh}>
    <canvas ref={canvas}/>
  </div> : null;
}
