import { useCallback, useState } from "react";
import { SandMenuContent, SandMenuItem, SandMenuRoot, SandMenuTrigger } from "../../recovered/ui/sand-floating-primitives";
import { CodexIcon } from "./CodexIcon";
import { WORKSPACE_PDF_ZOOM_OPTIONS, workspacePdfZoomValue, type WorkspacePdfZoom } from "./workspace-pdf-preview-model";

export interface WorkspacePdfZoomControlProps {
  readonly zoom: WorkspacePdfZoom;
  readonly percent: number;
  readonly disabled?: boolean;
  onChange(zoom: WorkspacePdfZoom): void;
}

/** Native Jki: percentage menu, separate checked fit mode, end alignment/4px. */
export function WorkspacePdfZoomControl({ zoom, percent, disabled = false, onChange }: WorkspacePdfZoomControlProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(0);
  const selectedIndex = zoom.kind === "page-width" ? WORKSPACE_PDF_ZOOM_OPTIONS.length : Math.max(0, WORKSPACE_PDF_ZOOM_OPTIONS.findIndex(value => value === percent));
  const updateOpen = useCallback((next: boolean) => { setOpen(next); }, []);
  const select = (next: WorkspacePdfZoom) => { onChange(next); setOpen(false); };
  return <span className="cw-file-pdf__zoom">
    <SandMenuRoot open={open && !disabled} onOpenChange={updateOpen} activeIndex={activeIndex} onActiveIndexChange={setActiveIndex} focusItemOnOpen placement="bottom-end" offset={4}>
      <SandMenuTrigger><button aria-label={"PDF zoom, " + percent + "%" + (zoom.kind === "page-width" ? ", fit to width" : "")} title="Zoom" className="cw-file-pdf__zoom-trigger" disabled={disabled} type="button" onClick={() => setActiveIndex(selectedIndex)} onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setActiveIndex(event.key === "ArrowDown" ? 0 : WORKSPACE_PDF_ZOOM_OPTIONS.length); updateOpen(true); }
      }}><span>{percent}%</span><CodexIcon name="chevron-down-compact" size={16} /></button></SandMenuTrigger>
      <SandMenuContent ariaLabel="PDF zoom" className="cw-file-pdf__zoom-menu">
        {WORKSPACE_PDF_ZOOM_OPTIONS.map((value, index) => {
          const selected = zoom.kind === "percentage" && value === percent;
          return <SandMenuItem key={value} index={index} role="menuitemradio" selected={selected} onSelect={() => select({ kind: "percentage", value: workspacePdfZoomValue(value / 100) })}><span>{value}%</span><CodexIcon name="check-compact" size={16} className={selected ? undefined : "cw-file-pdf__zoom-check--hidden"} /></SandMenuItem>;
        })}
        <div className="cw-file-pdf__zoom-separator" role="separator" />
        <SandMenuItem index={WORKSPACE_PDF_ZOOM_OPTIONS.length} role="menuitemradio" selected={zoom.kind === "page-width"} onSelect={() => select({ kind: "page-width" })}><span>Zoom to fit</span><CodexIcon name="check-compact" size={16} className={zoom.kind === "page-width" ? undefined : "cw-file-pdf__zoom-check--hidden"} /></SandMenuItem>
      </SandMenuContent>
    </SandMenuRoot>
  </span>;
}
