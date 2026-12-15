import { useId, useRef, useState, type KeyboardEvent } from "react";
import type { StudioModel } from "../../../../source/shared/content-studio";
import { ThemeTab, ThemeTabs } from "../../recovered/ui/theme-tabs";
import { CursorIcon } from "./CursorIcon";
import { StudioPickerDialog } from "./StudioReferencePicker";
import { composeVisualDirection, DIRECTION_CATEGORIES, DIRECTION_OPTIONS, readVisualDirection, selectionForFamily, type DirectionCategory, type DirectionOption, type DirectionSelection } from "./studio-visual-direction";
import "./studio-visual-direction.css";

export interface StudioVisualDirectionProps {
  family: StudioModel["family"];
  prompt: string;
  limit: number;
  disabled: boolean;
  onApply(nextPrompt: string): void;
}

function DirectionVisual({ option }: { option: DirectionOption }) {
  if (option.colors) return <span className="cw-studio-direction-palette">{option.colors.map(color => <span key={color} style={{ backgroundColor: color }} />)}</span>;
  return <svg className={`cw-studio-direction-diagram cw-studio-direction-diagram--${option.id}`} viewBox="0 0 180 82" fill="none" aria-hidden="true">
    <path className="cw-studio-direction-grid-line" d="M12 59H168M50 13V70M130 13V70" />
    <path className="cw-studio-direction-scene" d="M13 58L37 37L55 53L69 39L100 59M116 58L139 29L169 60" />
    <g className="cw-studio-direction-subject"><circle cx="90" cy="31" r="8" /><path d="M78 61V49C78 42 102 42 102 49V61M85 63V72M95 63V72" /></g>
    {option.category === "framing" && <rect className="cw-studio-direction-frame" x={option.id === "wide" ? 14 : option.id === "close" ? 67 : 51} y={option.id === "close" ? 14 : 11} width={option.id === "wide" ? 152 : option.id === "close" ? 46 : 78} height={option.id === "close" ? 43 : 61} rx="2" />}
    {option.id === "low" && <path className="cw-studio-direction-mark" d="M61 69L88 46M80 47L88 46L86 55" />}
    {option.id === "static" && <path className="cw-studio-direction-mark" d="M27 22V15H38M142 15H153V22M27 64V71H38M142 71H153V64" />}
    {option.id === "dolly" && <path className="cw-studio-direction-mark" d="M25 67L65 46M55 45L65 46L60 55M155 67L115 46M120 55L115 46L125 45" />}
    {option.id === "tracking" && <path className="cw-studio-direction-mark" d="M35 70H146M138 63L146 70L138 77" />}
    {option.id === "orbit" && <path className="cw-studio-direction-mark" d="M51 53C25 72 155 78 137 53M129 55L137 53L140 62" />}
    {option.id === "handheld" && <path className="cw-studio-direction-mark" d="M22 43L30 31L38 45L46 33M135 43L143 31L151 45L159 33" />}
    {option.category === "lighting" && <g className="cw-studio-direction-light"><path d={option.id === "rim" ? "M141 10L98 59L109 58L152 14Z" : option.id === "golden" ? "M20 45L94 64L117 46L20 34Z" : option.id === "window" ? "M19 16L106 51L100 70L19 48Z" : "M44 8L70 66L120 66L77 8Z"} /><path className="cw-studio-direction-mark" d={option.id === "rim" ? "M142 14L150 19" : option.id === "golden" ? "M18 33V46" : option.id === "window" ? "M19 14V50M13 26H25M13 38H25" : "M40 8H80"} /></g>}
    {option.category === "focus" && <g className="cw-studio-direction-mark"><path d="M72 28V20H81M99 20H108V28M72 54V62H81M99 62H108V54" />{option.id === "deep" && <path d="M25 32V25H33M148 25H155V32M25 53V60H33M148 60H155V53" />}{option.id === "rack" && <path d="M34 23H57M50 17L57 23L50 29" />}</g>}
  </svg>;
}

function DirectionDialog({ family, prompt, limit, disabled, onApply, onClose }: StudioVisualDirectionProps & { onClose(): void }) {
  const [selection, setSelection] = useState<DirectionSelection>(() => selectionForFamily(readVisualDirection(prompt).selection, family));
  const [category, setCategory] = useState<DirectionCategory>("framing");
  const [query, setQuery] = useState("");
  const id = useId();
  const tabRefs = useRef<Partial<Record<DirectionCategory, HTMLButtonElement | null>>>({});
  const availableCategories = DIRECTION_CATEGORIES.filter(item => item.id !== "movement" || family === "video");
  const currentCategory = availableCategories.find(item => item.id === category) ?? availableCategories[0];
  const visibleSelection = selectionForFamily(selection, family);
  const result = composeVisualDirection(prompt, visibleSelection, limit);
  const selectedOptions = DIRECTION_OPTIONS.filter(option => visibleSelection[option.category] === option.id);
  const visibleOptions = DIRECTION_OPTIONS.filter(option => (!option.videoOnly || family === "video") && (query.trim() ? `${option.label} ${option.description} ${option.category}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()) : option.category === currentCategory.id));
  const changed = result.prompt !== prompt;
  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = event.key === "ArrowRight" ? (index + 1) % availableCategories.length : event.key === "ArrowLeft" ? (index + availableCategories.length - 1) % availableCategories.length : event.key === "Home" ? 0 : event.key === "End" ? availableCategories.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    setCategory(availableCategories[next].id);
    setQuery("");
    tabRefs.current[availableCategories[next].id]?.focus();
  };
  return <StudioPickerDialog title={family === "video" ? "Direct this shot" : "Visual direction"} description="Adds guidance to your prompt. Choose a direction, then review the words before applying." className="cw-studio-direction-dialog" onClose={onClose}>
    <div className="cw-studio-direction-toolbar"><label className="cw-studio-search"><CursorIcon name="search" size={14} /><input type="search" aria-label="Search visual directions" placeholder="Search framing, light, film…" value={query} onChange={event => setQuery(event.target.value)} /></label><button type="button" className="cw-data-button" disabled={disabled || !selectedOptions.length} onClick={() => setSelection({})}>Clear</button></div>
    <ThemeTabs className="cw-studio-direction-tabs" role="tablist" aria-label="Direction categories" keyboardNavigation={false}>{availableCategories.map((item, index) => <ThemeTab key={item.id} ref={node => { tabRefs.current[item.id] = node; }} id={`${id}-${item.id}`} type="button" role="tab" selected={!query && currentCategory.id === item.id} aria-selected={!query && currentCategory.id === item.id} aria-controls={`${id}-options`} tabIndex={currentCategory.id === item.id ? 0 : -1} onKeyDown={event => onTabKey(event, index)} onClick={() => { setCategory(item.id); setQuery(""); }}>{item.id === "look" ? "Look" : item.label}{visibleSelection[item.id] && <CursorIcon name="check" size={11} />}</ThemeTab>)}</ThemeTabs>
    <div className="cw-studio-direction-body">
      <div className="cw-studio-direction-options" id={`${id}-options`} role={query ? "region" : "tabpanel"} aria-labelledby={query ? undefined : `${id}-${currentCategory.id}`} aria-label={query ? "Matching visual directions" : undefined}>
        <div className="cw-studio-direction-section-heading"><p>{query ? `${visibleOptions.length} matching directions` : currentCategory.description}</p><small>One choice per category</small></div>
        <div className="cw-studio-direction-grid">{visibleOptions.map(option => <button type="button" key={option.id} className="cw-studio-direction-card" disabled={disabled} aria-pressed={visibleSelection[option.category] === option.id} onClick={() => setSelection(previous => ({ ...previous, [option.category]: previous[option.category] === option.id ? undefined : option.id }))}>
          <span className="cw-studio-direction-visual"><DirectionVisual option={option} />{visibleSelection[option.category] === option.id && <span className="cw-studio-direction-selected"><CursorIcon name="check" size={12} /></span>}</span><strong>{option.label}</strong><span>{option.description}</span>
        </button>)}</div>
        {!visibleOptions.length && <div className="cw-studio-direction-empty"><CursorIcon name="search" size={23} /><strong>No matching directions</strong><span>Try “warm”, “close-up”, or “focus”.</span><button type="button" className="cw-data-button" onClick={() => setQuery("")}>Clear</button></div>}
      </div>
      <aside className="cw-studio-direction-review" aria-label="Review direction">
        <div className="cw-studio-direction-review-heading"><h3>Your direction</h3><span>{selectedOptions.length} selected</span></div>
        {selectedOptions.length ? <div className="cw-studio-direction-chips">{selectedOptions.map(option => <button type="button" key={option.id} disabled={disabled} aria-label={`Remove ${option.label}`} onClick={() => setSelection(previous => ({ ...previous, [option.category]: undefined }))}>{option.label}<CursorIcon name="close" size={11} /></button>)}</div> : <p className="cw-studio-direction-review-empty">Choose any combination. Leaving a category open gives the model room to interpret your scene.</p>}
        <label className="cw-studio-direction-text-preview"><span>Guidance added to your prompt</span><textarea readOnly rows={8} aria-label="Exact visual direction guidance" value={result.direction ? `Visual direction:\n${result.direction}` : ""} placeholder="Your direction will appear here." /></label>
        <div className="cw-studio-direction-budget" data-over-budget={!result.withinLimit}><span>Full prompt</span><strong>{result.length.toLocaleString()} / {limit.toLocaleString()}</strong></div>
        <progress className="cw-studio-direction-progress" max={Math.max(limit, 1)} value={Math.min(result.length, Math.max(limit, 1))} aria-label="Prompt character usage" />
        {!result.withinLimit ? <p className="cw-studio-direction-warning" role="alert">{Math.abs(result.remaining).toLocaleString()} characters over this model’s limit. Remove choices or shorten your prompt; your text will not be cut.</p> : <p className="cw-studio-direction-note">Your scene stays intact. You can edit these words in the prompt after applying.</p>}
      </aside>
    </div>
    <footer><span className="cw-studio-help">{disabled ? "Finish the current request before editing its direction." : "Applying direction does not generate media."}</span><div><button type="button" className="cw-data-button" onClick={onClose}>Cancel</button><button type="button" className="cw-data-button cw-data-button--primary" disabled={disabled || !changed || !result.withinLimit} onClick={() => { if (!disabled && changed && result.withinLimit) { onApply(result.prompt); onClose(); } }}>Apply<CursorIcon name="arrow-right" size={13} /></button></div></footer>
  </StudioPickerDialog>;
}

export function StudioVisualDirection(props: StudioVisualDirectionProps) {
  const [open, setOpen] = useState(false);
  const selectedCount = Object.keys(selectionForFamily(readVisualDirection(props.prompt).selection, props.family)).length;
  return <><button type="button" className="cw-studio-text-button cw-studio-direction-trigger" disabled={props.disabled} aria-haspopup="dialog" onClick={() => setOpen(true)}><CursorIcon name="settings" size={12} />{props.family === "video" ? "Direction" : "Direction"}{selectedCount > 0 && <span>{selectedCount}</span>}</button>{open && <DirectionDialog {...props} onClose={() => setOpen(false)} />}</>;
}
