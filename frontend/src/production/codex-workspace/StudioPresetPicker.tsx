import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { StudioPreset, StudioPresetPage } from "../../../../source/shared/content-studio";
import { CursorIcon } from "./CursorIcon";
import { studioPublicUrl } from "./StudioMedia";

export function StudioPresetThumbnail({ preset }: { preset?: StudioPreset | null }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const url = preset?.imageUrl ? studioPublicUrl(preset.imageUrl) : undefined;
  if (!url || failedUrl === url) return <span className="cw-studio-look-fallback"><CursorIcon name="image" size={24} /></span>;
  return <img src={url} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailedUrl(url)} />;
}

interface StudioPresetPickerProps {
  kind: "marketing" | "video-edit";
  page: StudioPresetPage | null;
  selectedId?: string;
  loading: boolean;
  error: string | null;
  disabled: boolean;
  onSelect(id: string | undefined): void;
  onLoadMore(): void;
  onRetry(): void;
  onClose(): void;
}

export function StudioPresetPicker({ kind, page, selectedId, loading, error, disabled, onSelect, onLoadMore, onRetry, onClose }: StudioPresetPickerProps) {
  const [query, setQuery] = useState("");
  const titleId = useId();
  const descriptionId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const items = page?.items ?? [];
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const visible = items.filter(item => `${item.name} ${item.description ?? ""}`.toLocaleLowerCase().includes(normalizedQuery));
  const selected = items.find(item => item.id === selectedId);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    search.current?.focus();
    const keepFocus = (event: FocusEvent) => {
      if (event.target instanceof Node && panel.current && !panel.current.contains(event.target)) search.current?.focus();
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close.current(); return; }
      if (event.key !== "Tab" || !panel.current) return;
      const fields = [...panel.current.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), a[href]")];
      const first = fields[0], last = fields.at(-1);
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("focusin", keepFocus);
    document.addEventListener("keydown", handleKey, true);
    return () => {
      document.removeEventListener("focusin", keepFocus);
      document.removeEventListener("keydown", handleKey, true);
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  const choose = (id: string | undefined) => { onSelect(id); onClose(); };
  return createPortal(<div className="cw-studio-dialog-backdrop cw-studio-look-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="cw-studio-dialog cw-studio-look-picker" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={descriptionId} ref={panel} tabIndex={-1}>
      <header><div><span className="cw-studio-eyebrow">Higgsfield styles</span><h2 id={titleId}>{kind === "video-edit" ? "Choose a visual style" : "Choose a campaign look"}</h2><p id={descriptionId}>Choose a look to return to your creation with it selected.</p></div><button type="button" className="cw-data-icon-button" aria-label="Close preset picker" onClick={onClose}><CursorIcon name="close" size={17} /></button></header>
      <div className="cw-studio-look-toolbar"><label className="cw-studio-search"><CursorIcon name="search" size={15} /><input ref={search} type="search" aria-label="Find a preset" placeholder="Search looks and styles…" value={query} onChange={event => setQuery(event.target.value)} /></label><span role="status" aria-live="polite">{normalizedQuery ? `${visible.length} matching ${visible.length === 1 ? "look" : "looks"}` : `${items.length}${page && page.total > items.length ? ` of ${page.total}` : ""} ${items.length === 1 ? "look" : "looks"}`}</span></div>
      <div className="cw-studio-look-content" aria-busy={loading}>
        {error && <div className="cw-studio-look-error" role="alert"><CursorIcon name="info" size={16} /><p>{error}</p><button type="button" className="cw-data-button" disabled={loading || disabled} onClick={onRetry}>Retry</button></div>}
        {visible.length > 0 ? <ul className="cw-studio-look-grid" aria-label="Available Higgsfield presets">{visible.map(item => <li key={item.id}><button type="button" className="cw-studio-look-card" disabled={disabled} aria-label={item.name} aria-pressed={selectedId === item.id} title={item.description ?? item.name} onClick={() => choose(item.id)}><span className="cw-studio-look-image"><StudioPresetThumbnail preset={item} />{selectedId === item.id && <span className="cw-studio-look-selected"><CursorIcon name="check" size={12} />Selected</span>}</span><span className="cw-studio-look-copy"><strong>{item.name}</strong>{item.description && <span>{item.description}</span>}</span></button></li>)}</ul> : <div className="cw-studio-look-empty" role="status"><CursorIcon name={normalizedQuery ? "search" : "image"} size={30} /><h3>{loading ? "Loading Higgsfield looks…" : normalizedQuery ? "No matching looks" : error ? "The catalog could not be loaded" : "No looks available"}</h3><p>{normalizedQuery ? page?.cursor ? "Search covers the looks loaded so far. Try another phrase or load more below." : "Try a different name or a shorter search." : loading ? "Finding the latest styles for your creation." : error ? "Your current selection is unchanged. Try loading the catalog again." : "Check back for styles in the Higgsfield catalog."}</p>{normalizedQuery && <button type="button" className="cw-data-button" onClick={() => setQuery("")}>Clear</button>}</div>}
        {(page?.cursor || loading && items.length > 0) && <div className="cw-studio-look-more"><p className="cw-studio-help">{page?.total && page.total > items.length ? `${items.length} of ${page.total} looks loaded.` : "Explore more looks from the catalog."}{normalizedQuery ? " Search applies to loaded looks." : ""}</p><button type="button" className="cw-data-button" disabled={loading || disabled} onClick={onLoadMore}>{loading ? "Loading…" : "More"}</button></div>}
      </div>
      <footer><div className="cw-studio-look-current"><CursorIcon name={selectedId ? "check" : "image"} size={14} /><span>{selected?.name ?? (selectedId ? "A preset is selected" : "No look selected")}</span></div><div>{selectedId && <button type="button" className="cw-studio-text-button" disabled={disabled} onClick={() => choose(undefined)}>Clear</button>}<button type="button" className="cw-data-button" onClick={onClose}>Back</button></div></footer>
    </div>
  </div>, document.querySelector(".cw-shell") ?? document.body);
}
