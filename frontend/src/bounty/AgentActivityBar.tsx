import { useEffect, useRef, useState } from "react";
import { ChevronDown, Eye, MousePointer2, Square } from "lucide-react";
import type { AgentActivity } from "../../../source/shared/agentControl";
import type { NullwrightBridge } from "../../../source/shared/nullwright";
import { useI18n } from "./i18n";
import "./agent-activity.css";

/** Shows which reply is viewing or controlling the desktop, its steps, and a Stop button. */
export function AgentActivityBar({ bridge }: { bridge: NullwrightBridge }) {
  const { t, plural, locale } = useI18n();
  const [activity, setActivity] = useState<AgentActivity>();
  const [open, setOpen] = useState(false);
  const [stopping, setStopping] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => bridge.onAgentActivity(next => {
    setActivity(next);
    if (!next) { setOpen(false); setStopping(false); }
  }), [bridge]);
  useEffect(() => { list.current?.lastElementChild?.scrollIntoView({ block: "nearest" }); }, [activity?.steps.length, open]);
  if (!activity) return null;
  const control = activity.level === "control";
  const last = activity.steps.at(-1);
  return <div className="agentActivity" data-level={activity.level} role="status" aria-live="polite">
    <div className="agentActivityRow">
      <span className="agentPulse" aria-hidden="true">{control ? <MousePointer2/> : <Eye/>}</span>
      <div className="grow">
        <strong>{t(control ? "activity.controlling" : "activity.viewing")}</strong>
        <small>{last?.summary ?? t("activity.waiting")}</small>
      </div>
      {activity.steps.length > 0 && <button type="button" className="subtle" aria-expanded={open} onClick={() => setOpen(!open)}>
        {plural("activity.steps", activity.steps.length)}<ChevronDown className={open ? "flip" : undefined}/>
      </button>}
      <button type="button" className="stop" disabled={stopping} onClick={() => {
        setStopping(true);
        void bridge.stopAgentControl().catch(() => setStopping(false));
      }}><Square fill="currentColor"/>{t("activity.stop")}</button>
    </div>
    {open && <ol ref={list} className="agentSteps">
      {activity.steps.map((step, index) => <li key={step.at + ":" + index}>
        <time>{new Date(step.at).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit", second: "2-digit" })}</time>
        <span>{step.summary}</span>
      </li>)}
    </ol>}
  </div>;
}
