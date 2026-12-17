import { ChevronRight, Radar } from "lucide-react";
import { kindName, type WakeMessage } from "../../../../source/shared/monitors";

/** A monitor's wake-up, shown as a card instead of the raw message the model receives. */
export function MonitorAlert({ alert }: { alert: WakeMessage }) {
  const lines = alert.summary.split("\n");
  return <div className="monitorAlert" role="note" aria-label={"Monitor alert: " + alert.label + " changed"}>
    <header><Radar aria-hidden="true"/><strong>{alert.label}</strong><span>changed</span></header>
    <p className="monitorAlertTarget" title={alert.target}>{kindName[alert.kind]} · {alert.target}</p>
    <p className="monitorAlertAction">{alert.instruction}</p>
    <details>
      <summary><ChevronRight aria-hidden="true"/>What changed</summary>
      <pre>{lines.map((line, index) => <span key={index}
        className={line.startsWith("+ ") ? "added" : line.startsWith("- ") ? "removed" : undefined}>{line + "\n"}</span>)}</pre>
    </details>
  </div>;
}
