import { useEffect, useRef, type HTMLAttributes, type ReactNode } from "react";
import { useReducedMotion } from "../../../shared/motion-preference";
import "./agent-activity-label.css";

/** Native text animation: thinking cadence or continuous summary metadata. */
export function AgentActivityLabel({ active = true, variant = "cadenced", children, className = "", ...props }: HTMLAttributes<HTMLSpanElement> & { active?: boolean; variant?: "cadenced" | "continuous"; children: ReactNode }) {
  const element = useRef<HTMLSpanElement>(null);
  const reduced = useReducedMotion();
  useEffect(() => {
    const node = element.current;
    if (!active || reduced || variant !== "cadenced" || node == null) return;
    let end: number | undefined;
    let interval: number | undefined;
    const sweep = () => {
      window.clearTimeout(end);
      node.classList.remove("sand-agent-activity-label--sweeping");
      node.classList.add("sand-agent-activity-label--sweeping");
      end = window.setTimeout(() => { node.classList.remove("sand-agent-activity-label--sweeping"); end = undefined; }, 1000);
    };
    const first = window.setTimeout(() => { sweep(); interval = window.setInterval(sweep, 4000); }, 600);
    return () => {
      window.clearTimeout(first);
      window.clearTimeout(end);
      window.clearInterval(interval);
      node.classList.remove("sand-agent-activity-label--sweeping");
    };
  }, [active, reduced, variant]);
  const continuous = active && variant === "continuous";
  const cadenced = active && variant === "cadenced";
  return <span {...props} className={`${className}${continuous ? " sand-agent-activity-label--continuous" : cadenced ? " sand-agent-activity-label" : ""}`} data-motion-reduced={active && reduced || undefined} ref={element}>
    {children}
    {cadenced ? <span aria-hidden="true" className="sand-agent-activity-label__sweep"><span className="sand-agent-activity-label__highlight">{children}</span></span> : null}
  </span>;
}
