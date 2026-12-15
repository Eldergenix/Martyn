import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { StudioAsset } from "../../../../source/shared/content-studio";
import { ThemeTab, ThemeTabs } from "../../recovered/ui/theme-tabs";
import { SandFloatingPortalContext, SandSelect } from "../../recovered/ui/sand-floating-primitives";
import { CursorIcon } from "./CursorIcon";
import { StudioAssetPreview } from "./StudioMedia";
import "./studio-reference-workspace.css";

export function StudioPickerDialog({ title, description, className = "", children, onClose }: { title: string; description: string; className?: string; children: ReactNode; onClose(): void }) {
  const titleId = useId(), descriptionId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusFirst = () => (panel.current?.querySelector<HTMLElement>("input[type=search]:not(:disabled), textarea:not(:disabled)") ?? panel.current)?.focus();
    if (!panel.current?.contains(document.activeElement)) focusFirst();
    const keepFocus = (event: FocusEvent) => { if (event.target instanceof Node && panel.current && !panel.current.contains(event.target)) focusFirst(); };
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.target instanceof Element && event.target.closest('[data-sand-floating-surface="true"]')) return;
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close.current(); return; }
      if (event.key !== "Tab" || !panel.current) return;
      const fields = [...panel.current.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), textarea:not(:disabled), a[href], select:not(:disabled), [tabindex='0']")];
      const first = fields[0], last = fields.at(-1);
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("focusin", keepFocus);
    document.addEventListener("keydown", onKey, true);
    return () => { document.removeEventListener("focusin", keepFocus); document.removeEventListener("keydown", onKey, true); if (previous?.isConnected) previous.focus(); };
  }, []);
  return createPortal(<div className="cw-studio-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}><div className={`cw-studio-dialog cw-studio-input-picker ${className}`} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={descriptionId} tabIndex={-1} ref={panel}><header><div><h2 id={titleId}>{title}</h2><p id={descriptionId}>{description}</p></div><button type="button" className="cw-data-icon-button" aria-label={`Close ${title.toLowerCase()}`} onClick={onClose}><CursorIcon name="close" size={16} /></button></header><SandFloatingPortalContext.Provider value={panel}>{children}</SandFloatingPortalContext.Provider></div></div>, document.querySelector(".cw-shell") ?? document.body);
}

interface StudioReferencePickerProps {
  title: string;
  assets: readonly StudioAsset[];
  kind: "image" | "video";
  selectedIds: readonly string[];
  max: number;
  multiple: boolean;
  disabled: boolean;
  uploadDisabled: boolean;
  onSelect(id: string): void;
  onReorder?(ids: string[]): void;
  onUpload(): void;
  onClose(): void;
}

export function StudioReferencePicker({ title, assets, kind, selectedIds, max, multiple, disabled, uploadDisabled, onSelect, onReorder, onUpload, onClose }: StudioReferencePickerProps) {
  const [query, setQuery] = useState("");
  const [origin, setOrigin] = useState<"all" | "generated" | "uploads">("all");
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [sort, setSort] = useState<"newest" | "oldest" | "name">("newest");
  const [announcement, setAnnouncement] = useState("");
  const compatible = assets.filter(asset => asset.kind === kind);
  const available = new Map(compatible.map(asset => [asset.id, asset]));
  const selectedSet = new Set(selectedIds);
  const missingCount = selectedIds.filter(id => !available.has(id)).length;
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const filtered = Boolean(normalizedQuery || origin !== "all" || selectedOnly);
  const visible = compatible.filter(asset => (
    (!normalizedQuery || asset.name.toLocaleLowerCase().includes(normalizedQuery)) &&
    (origin === "all" || (origin === "generated" ? Boolean(asset.jobId) : !asset.jobId)) &&
    (!selectedOnly || selectedSet.has(asset.id))
  )).sort((left, right) => sort === "name" ? left.name.localeCompare(right.name) || left.id.localeCompare(right.id) : (sort === "newest" ? right.createdAt - left.createdAt : left.createdAt - right.createdAt) || left.name.localeCompare(right.name));
  const resetFilters = () => { setQuery(""); setOrigin("all"); setSelectedOnly(false); };
  const moveSelection = (index: number, offset: -1 | 1) => {
    if (disabled || !multiple || !onReorder || index + offset < 0 || index + offset >= selectedIds.length) return;
    const next = [...selectedIds];
    [next[index], next[index + offset]] = [next[index + offset]!, next[index]!];
    onReorder(next);
    setAnnouncement(`${available.get(selectedIds[index]!)?.name ?? "Unavailable reference"} moved to position ${index + offset + 1}.`);
  };
  const removeSelection = (id: string) => {
    if (disabled || !multiple) return;
    onSelect(id);
    setAnnouncement(`${available.get(id)?.name ?? "Unavailable reference"} removed from the selection.`);
  };

  return <StudioPickerDialog title={title} className="cw-studio-reference-workspace" description={multiple ? `Choose up to ${max} ${kind === "image" ? "images" : "videos"}. Arrange selected references in the order you want them sent to the model.` : `Choose a ${kind} from this campaign’s library. Selecting a new one replaces the current reference.`} onClose={onClose}>
    <div className="cw-studio-input-picker-toolbar"><label className="cw-studio-search"><CursorIcon name="search" size={14} /><input type="search" aria-label={`Search ${kind} library`} placeholder={`Search ${kind === "image" ? "images" : "videos"}…`} value={query} onChange={event => setQuery(event.target.value)} /></label><button type="button" className="cw-data-button" disabled={disabled || uploadDisabled} onClick={() => { onUpload(); onClose(); }}><CursorIcon name="plus" size={13} />Upload</button></div>
    <div className="cw-studio-reference-filters">
      <ThemeTabs className="cw-studio-segmented" aria-label="Reference source" role="group" density="compact">{([{ id: "all", label: "All" }, { id: "generated", label: "Generated" }, { id: "uploads", label: "Uploads" }] as const).map(option => <ThemeTab role="button" key={option.id} type="button" selected={origin === option.id} aria-pressed={origin === option.id} onClick={() => setOrigin(option.id)}>{option.label}</ThemeTab>)}</ThemeTabs>
      <label className="cw-studio-reference-selection-filter"><input type="checkbox" checked={selectedOnly} onChange={event => setSelectedOnly(event.target.checked)} />Selected only</label>
      <label className="cw-studio-reference-sort"><span>Sort</span><SandSelect ariaLabel="Sort reference library" value={sort} onValueChange={setSort} options={[{ value: "newest", label: "Newest first" }, { value: "oldest", label: "Oldest first" }, { value: "name", label: "Name A–Z" }]} /></label>
    </div>
    {multiple && selectedIds.length > 0 && <section className="cw-studio-reference-selection" aria-label="Selected references">
      <div className="cw-studio-reference-selection-heading"><div><strong>Selected order</strong><small>{selectedIds.length} of {max}{missingCount ? ` · ${missingCount} unavailable` : selectedIds.length >= max ? " · Limit reached" : ""}</small></div>{onReorder && <button type="button" className="cw-studio-text-button" disabled={disabled} onClick={() => { if (disabled) return; onReorder([]); setAnnouncement("All references removed from the selection."); }}>Clear</button>}</div>
      <ol className="cw-studio-reference-order" aria-label="Reference order" tabIndex={0}>{selectedIds.map((id, index) => { const asset = available.get(id); const label = asset?.name ?? "Unavailable reference"; return <li key={id}>
        <div className="cw-studio-reference-order-media"><span className="cw-studio-reference-order-thumb">{asset ? <StudioAssetPreview asset={asset} /> : <CursorIcon name="file" size={20} />}</span><span className="cw-studio-reference-order-copy"><small>Reference {index + 1}</small><strong title={label}>{label}</strong><span>{asset ? asset.jobId ? "Generated" : "Uploaded or linked" : "Remove to free this slot"}</span></span></div>
        <div className="cw-studio-reference-order-actions">{onReorder && <span><button type="button" className="cw-data-icon-button" aria-label={`Move reference ${index + 1}, ${label}, earlier`} title="Move earlier" disabled={disabled || index === 0} onClick={() => moveSelection(index, -1)}><CursorIcon name="chevron-left" size={12} /></button><button type="button" className="cw-data-icon-button" aria-label={`Move reference ${index + 1}, ${label}, later`} title="Move later" disabled={disabled || index === selectedIds.length - 1} onClick={() => moveSelection(index, 1)}><CursorIcon name="chevron-right" size={12} /></button></span>}<button type="button" className="cw-studio-text-button" disabled={disabled} aria-label={`Remove reference ${index + 1}, ${label}`} onClick={() => removeSelection(id)}><CursorIcon name="close" size={10} />Remove</button></div>
      </li>; })}</ol>
    </section>}
    <div className="cw-studio-input-picker-body">
      <div className="cw-studio-reference-results-heading"><span>{selectedOnly ? "Selected media" : origin === "generated" ? "Generated in this campaign" : origin === "uploads" ? "Uploads & linked media" : "Campaign library"}</span><small>{visible.length} {visible.length === 1 ? "result" : "results"}{filtered ? ` / ${compatible.length} available` : ""}</small></div>
      {visible.length ? <div className="cw-studio-reference-picker-grid">{visible.map(asset => { const selected = selectedSet.has(asset.id); return <button key={asset.id} type="button" className="cw-studio-reference-picker-card" aria-pressed={selected} disabled={disabled || multiple && !selected && selectedIds.length >= max} onClick={() => { onSelect(asset.id); if (!multiple) onClose(); }}><span className="cw-studio-reference-picker-preview"><StudioAssetPreview asset={asset} />{selected && <span className="cw-studio-reference-picker-check"><CursorIcon name="check" size={13} />{multiple ? selectedIds.indexOf(asset.id) + 1 : null}</span>}</span><strong>{asset.name}</strong><small>{asset.jobId ? "Generated" : "Uploaded or linked"} · {new Date(asset.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</small></button>; })}</div> : <div className="cw-studio-input-picker-empty"><CursorIcon name={filtered ? "search" : kind === "video" ? "play" : "image"} size={27} /><h3>{selectedOnly && !selectedIds.length ? "Nothing selected yet" : filtered ? "No matching media" : `Add your first ${kind}`}</h3><p>{selectedOnly && !selectedIds.length ? "Browse the library and select the media you want to use." : selectedOnly && missingCount ? multiple ? "The selected references are no longer available in this campaign. Remove them above and choose replacements." : "The current reference is no longer available. Show all media to choose a replacement." : filtered ? "Try another source, clear your search, or show all media." : "Upload a file to use it here and keep it in this campaign’s library."}</p>{filtered && <button type="button" className="cw-data-button" onClick={resetFilters}>All</button>}</div>}
    </div>
    <span className="cw-studio-reference-announcement" role="status" aria-live="polite">{announcement}</span>
    <footer><span className="cw-studio-help">{multiple ? `${selectedIds.length} / ${max} selected${selectedIds.length >= max ? " · Remove one to add another" : ""}` : missingCount ? "Current reference unavailable · Choose a replacement" : selectedIds.length ? "1 selected · Choose another to replace it" : `Choose 1 ${kind}`}</span><button type="button" className="cw-data-button" onClick={onClose}>Done</button></footer>
  </StudioPickerDialog>;
}
