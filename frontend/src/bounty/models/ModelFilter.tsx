import { useId, useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import type { Provider } from "../../../../source/shared/nullwright";
import { ProviderLogo } from "../ProviderLogo";
import { moveMenuFocus, usePickerMenu } from "./usePickerMenu";

type Option<T> = { value: T; label: string; provider?: Provider };
type Props<T> = {
  title: string;
  placeholder: string;
  options: Option<T>[];
  value: T;
  onChange: (value: T) => void;
};

export function ModelFilter<T extends number | string>({ title, placeholder, options, value, onChange }: Props<T>) {
  const id = useId();
  const { trigger, panel, host, anchor, show, close } = usePickerMenu("start");
  const selected = options.find(option => option.value === value);
  const typed = useRef({ text: "", time: 0 });

  useLayoutEffect(() => {
    if (!anchor) return;
    typed.current.text = "";
    panel.current?.querySelector<HTMLButtonElement>('[aria-checked="true"], button:only-of-type')?.focus();
  }, [anchor, panel]);

  function navigate(e: KeyboardEvent<HTMLDivElement>) {
    if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Tab") return close();
    if (e.key === "Escape") close();
    else if (["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) {
      moveMenuFocus(e.currentTarget, e.key, e.target as HTMLElement);
    } else if (e.key.length === 1 && e.key !== " ") {
      const now = performance.now();
      const text = (now - typed.current.time < 650 ? typed.current.text : "") + e.key.toLowerCase();
      typed.current = { text, time: now };
      const match = options.findIndex(item => item.label.toLowerCase().startsWith(text));
      panel.current?.querySelectorAll("button")[match]?.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }

  return <div className="picker">
    <button className="subtle mpTrigger" type="button" ref={trigger} aria-expanded={!!anchor}
      aria-label={title + ", " + (selected?.label ?? placeholder)} aria-haspopup="menu" aria-controls={anchor ? id : undefined}
      onClick={() => anchor ? close() : show()} onKeyDown={e => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); show(); }
      }}>
      {selected?.provider && <ProviderLogo provider={selected.provider} size={15}/>}
      <span className="mpName">{value ? selected?.label : placeholder}</span><ChevronDown/>
    </button>
    {anchor && host && createPortal(<div className="mpMenu" id={id} ref={panel} style={anchor}
      role="menu" aria-label={title} onKeyDown={navigate}>
      <h3>{title}</h3>
      {options.map(option => <button type="button" tabIndex={-1} key={option.value}
        role="menuitemradio" aria-checked={option.value === value} onClick={() => { close(); onChange(option.value); }}>
        {option.provider && <ProviderLogo provider={option.provider} size={15}/>}
        <span className="mpName">{option.label}</span><span className="spacer"/>
        {option.value === value && <Check className="mpCheck"/>}
      </button>)}
    </div>, host)}
  </div>;
}
