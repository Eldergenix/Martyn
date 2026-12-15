import { useCallback, useState } from "react";
import { SandMenuContent, SandMenuItem, SandMenuRoot, SandMenuTrigger } from "../../recovered/ui/sand-floating-primitives";
import { CodexIcon } from "./CodexIcon";
import { WORKSPACE_IMAGE_ZOOM_OPTIONS } from "./workspace-image-preview-model";

export interface WorkspaceImageZoomControlProps {
  readonly manualPercent: number | null;
  readonly percent: number;
  onChange(percent: number | null): void;
}

/** Native image lo uses the same compact, end-aligned percentage menu as PDF. */
export function WorkspaceImageZoomControl({ manualPercent, percent, onChange }: WorkspaceImageZoomControlProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(0);
  const selectedIndex = manualPercent == null ? WORKSPACE_IMAGE_ZOOM_OPTIONS.length : Math.max(0, WORKSPACE_IMAGE_ZOOM_OPTIONS.findIndex(value => value === manualPercent));
  const updateOpen = useCallback((next: boolean) => setOpen(next), []);
  const select = (next: number | null) => { onChange(next); setOpen(false); };
  return <span className="cw-file-image__zoom">
    <SandMenuRoot open={open} onOpenChange={updateOpen} activeIndex={activeIndex} onActiveIndexChange={setActiveIndex} focusItemOnOpen placement="bottom-end" offset={4}>
      <SandMenuTrigger><button aria-label={`Image zoom, ${percent}%${manualPercent == null ? ", fit to preview" : ""}`} title="Zoom" className="cw-file-image__zoom-trigger" type="button" onClick={() => setActiveIndex(selectedIndex)} onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setActiveIndex(event.key === "ArrowDown" ? 0 : WORKSPACE_IMAGE_ZOOM_OPTIONS.length); updateOpen(true); }
      }}><span className="cw-file-image__zoom-value">{WORKSPACE_IMAGE_ZOOM_OPTIONS.map(value => <span className="cw-file-image__zoom-sizer" aria-hidden="true" key={value}>{value}%</span>)}<span>{percent}%</span></span><CodexIcon name="chevron-down-compact" size={16} /></button></SandMenuTrigger>
      <SandMenuContent ariaLabel="Image zoom" className="cw-file-image__zoom-menu">
        {WORKSPACE_IMAGE_ZOOM_OPTIONS.map((value, index) => {
          const selected = manualPercent === value;
          return <SandMenuItem key={value} index={index} role="menuitemradio" selected={selected} onSelect={() => select(value)}><span>{value}%</span><CodexIcon name="check-compact" size={16} className={selected ? undefined : "cw-file-image__zoom-check--hidden"} /></SandMenuItem>;
        })}
        <div className="cw-file-image__zoom-separator" role="separator" />
        <SandMenuItem index={WORKSPACE_IMAGE_ZOOM_OPTIONS.length} role="menuitemradio" selected={manualPercent == null} onSelect={() => select(null)}><span>Zoom to fit</span><CodexIcon name="check-compact" size={16} className={manualPercent == null ? undefined : "cw-file-image__zoom-check--hidden"} /></SandMenuItem>
      </SandMenuContent>
    </SandMenuRoot>
  </span>;
}
