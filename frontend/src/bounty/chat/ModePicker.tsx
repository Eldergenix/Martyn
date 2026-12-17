import { useLayoutEffect, type ComponentType } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search, Users, Workflow } from "lucide-react";
import { MarkIcon } from "../brand/MarkIcon";
import { moveMenuFocus, usePickerMenu } from "../models/usePickerMenu";

/** How the next message runs. Default is an ordinary chat reply. */
export type ChatMode = "Default" | "Council" | "Swarm" | "Research";
const modes: { value: ChatMode; icon: ComponentType<{ className?: string }>; detail: string }[] = [
  { value: "Default", icon: MarkIcon, detail: "One reply from the selected model" },
  { value: "Council", icon: Users, detail: "Compare several models, then review their answers" },
  { value: "Swarm", icon: Workflow, detail: "The orchestrator plans and sub-agents review in parallel" },
  { value: "Research", icon: Search, detail: "Review sources from the vault, Crossref or OpenAlex" },
];

export function ModePicker({ mode, choose, disabled }: { mode: ChatMode; choose(mode: ChatMode): void; disabled?: boolean }) {
  const { anchor, trigger, panel, host, show, close } = usePickerMenu("end");
  useLayoutEffect(() => {
    if (anchor) panel.current?.querySelector<HTMLElement>("[aria-checked=true]")?.focus({ preventScroll: true });
  }, [anchor, panel]);
  const current = modes.find(m => m.value === mode) ?? modes[0];
  const Icon = current.icon;
  return <div className="picker modePicker">
    <button ref={trigger} type="button" className="subtle mpTrigger" disabled={disabled} title={current.detail}
      aria-label={"Mode, " + current.value} aria-haspopup="menu" aria-expanded={!!anchor}
      onClick={() => anchor ? close() : show()}>
      <Icon className="modeIcon"/><span className="mpName">{current.value}</span><ChevronDown/>
    </button>
    {anchor && host && createPortal(<div ref={panel} className="mpMenu modeMenu" style={anchor} role="menu" aria-label="Mode" tabIndex={-1}
      onKeyDown={event => {
        if (event.key === "Escape" || event.key === "Tab") close();
        else if (["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key))
          moveMenuFocus(event.currentTarget, event.key, event.target as HTMLElement);
        else return;
        event.preventDefault();
        event.stopPropagation();
      }}>
      <div className="mpList">
        {modes.map(({ value, icon: Row, detail }) => <button key={value} type="button" className="mpModel modeRow"
          role="menuitemradio" aria-checked={value === mode} onClick={() => { close(); choose(value); }}>
          <Row/><span className="modeText"><span className="mpName">{value}</span><small>{detail}</small></span>
          <span className="spacer"/>{value === mode && <Check className="mpCheck"/>}
        </button>)}
      </div>
    </div>, host)}
  </div>;
}
