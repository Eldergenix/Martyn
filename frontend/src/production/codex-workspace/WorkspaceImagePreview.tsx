import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { CodexIcon } from "./CodexIcon";
import { WorkspaceImageZoomControl } from "./WorkspaceImageZoomControl";
import { validWorkspaceImageSize, workspaceImageFitPercent, workspaceImagePinchPercent, workspaceImageWheelPercent, workspaceImageZoomPercent, WORKSPACE_IMAGE_INLINE_INSET, type WorkspaceImageSize } from "./workspace-image-preview-model";

interface ImagePoint { readonly clientX: number; readonly clientY: number }
interface ImageAnchor extends ImagePoint { readonly x: number; readonly y: number }
interface ImageDrag extends ImagePoint { readonly pointerId: number; readonly scrollLeft: number; readonly scrollTop: number }
interface ImagePinch { readonly distance: number; readonly percent: number }

function touchPair(touches: TouchList): { distance: number; point: ImagePoint } | null {
  if (touches.length !== 2) return null;
  const first = touches.item(0), second = touches.item(1);
  if (!first || !second) return null;
  const distance = Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY);
  return distance > 0 && Number.isFinite(distance) ? { distance, point: { clientX: (first.clientX + second.clientX) / 2, clientY: (first.clientY + second.clientY) / 2 } } : null;
}

/** The file owner supplies authorized media; this leaf only displays its image. */
export function WorkspaceImagePreview({ source, name, headerSlot, manualZoomPercent, onManualZoomChange, onError }: { source: string; name: string; headerSlot: HTMLElement | null; manualZoomPercent?: number | null; onManualZoomChange?(percent: number | null): void; onError(): void }) {
  const [localManualPercent, setLocalManualPercent] = useState<number | null>(null);
  const manualPercent = manualZoomPercent === undefined ? localManualPercent : manualZoomPercent == null ? null : workspaceImageZoomPercent(manualZoomPercent);
  const control = useRef({ controlled: manualZoomPercent !== undefined, onManualZoomChange });
  control.current = { controlled: manualZoomPercent !== undefined, onManualZoomChange };
  const [naturalSize, setNaturalSize] = useState<WorkspaceImageSize | null>(null);
  const [viewportSize, setViewportSize] = useState<WorkspaceImageSize>({ width: 0, height: 0 });
  const [dragging, setDragging] = useState(false);
  const viewportRef = useRef<HTMLDivElement>(null), imageRef = useRef<HTMLImageElement>(null);
  const anchor = useRef<ImageAnchor | null>(null), drag = useRef<ImageDrag | null>(null), pinch = useRef<ImagePinch | null>(null), pointerPoint = useRef<ImagePoint | null>(null);
  const initializedView = useRef(false);
  const fittedPercent = workspaceImageFitPercent(naturalSize, viewportSize);
  const percent = fittedPercent == null ? null : manualPercent ?? fittedPercent;
  const latest = useRef({ manualPercent, fittedPercent, percent }); latest.current = { manualPercent, fittedPercent, percent };

  const finishDrag = useCallback((pointerId?: number) => {
    const current = drag.current;
    if (current == null || pointerId != null && current.pointerId !== pointerId) return;
    drag.current = null; setDragging(false);
    const image = imageRef.current;
    if (image?.hasPointerCapture?.(current.pointerId)) image.releasePointerCapture(current.pointerId);
  }, []);

  const changePercent = useCallback((value: number | null, point?: ImagePoint) => {
    const viewport = viewportRef.current, image = imageRef.current;
    if (latest.current.percent == null || !viewport?.isConnected || !image?.isConnected) return;
    if (control.current.controlled && control.current.onManualZoomChange == null) return;
    const next = value == null ? null : workspaceImageZoomPercent(value);
    if (next === latest.current.manualPercent) return;
    finishDrag();
    if (next == null) {
      anchor.current = null;
      if (viewport) { viewport.scrollLeft = 0; viewport.scrollTop = 0; }
    } else if (viewport && image) {
      const host = viewport.getBoundingClientRect(), bounds = image.getBoundingClientRect();
      const center = point ?? { clientX: host.left + host.width / 2, clientY: host.top + host.height / 2 };
      anchor.current = { clientX: center.clientX, clientY: center.clientY, x: Math.min(1, Math.max(0, bounds.width > 0 ? (center.clientX - bounds.left) / bounds.width : .5)), y: Math.min(1, Math.max(0, bounds.height > 0 ? (center.clientY - bounds.top) / bounds.height : .5)) };
    }
    latest.current = { ...latest.current, manualPercent: next, percent: next ?? latest.current.fittedPercent };
    if (!control.current.controlled) setLocalManualPercent(next);
    control.current.onManualZoomChange?.(next);
  }, [finishDrag]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    let active = true;
    const update = () => {
      if (!active || viewportRef.current !== viewport || !viewport.isConnected) return;
      const size = { width: viewport.clientWidth, height: viewport.clientHeight };
      setViewportSize(current => current.width === size.width && current.height === size.height ? current : size);
    };
    update();
    if (typeof ResizeObserver === "undefined") return () => { active = false; };
    const observer = new ResizeObserver(update);
    observer.observe(viewport);
    return () => { active = false; observer.disconnect(); };
  }, []);

  useLayoutEffect(() => {
    const viewport = viewportRef.current, image = imageRef.current, current = anchor.current;
    anchor.current = null;
    if (!viewport || !image || fittedPercent == null) return;
    if (manualPercent == null) { viewport.scrollLeft = 0; viewport.scrollTop = 0; }
    else if (current) {
      const bounds = image.getBoundingClientRect();
      viewport.scrollLeft += bounds.left + bounds.width * current.x - current.clientX;
      viewport.scrollTop += bounds.top + bounds.height * current.y - current.clientY;
    } else if (!initializedView.current) {
      // Native restored manual zoom centers once after real dimensions are available.
      const bounds = image.getBoundingClientRect();
      viewport.scrollLeft = Math.max(0, (bounds.width + WORKSPACE_IMAGE_INLINE_INSET - viewport.clientWidth) / 2);
      viewport.scrollTop = Math.max(0, (bounds.height - viewport.clientHeight) / 2);
    }
    initializedView.current = true;
  }, [manualPercent, fittedPercent]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    let active = true;
    const wheel = (event: WheelEvent) => {
      if (!active || viewportRef.current !== viewport || !viewport.isConnected || !event.ctrlKey || latest.current.percent == null) return;
      event.preventDefault(); event.stopPropagation();
      const point = event.clientX === 0 && event.clientY === 0 ? pointerPoint.current ?? undefined : event;
      changePercent(workspaceImageWheelPercent(latest.current.percent, event.deltaY), point);
    };
    const start = (event: TouchEvent) => {
      const pair = touchPair(event.touches);
      if (!active || viewportRef.current !== viewport || !viewport.isConnected || !pair || latest.current.percent == null) { pinch.current = null; return; }
      event.preventDefault();
      pinch.current = { distance: pair.distance, percent: latest.current.percent };
    };
    const move = (event: TouchEvent) => {
      const pair = touchPair(event.touches), current = pinch.current;
      if (!active || viewportRef.current !== viewport || !viewport.isConnected || !pair || !current) return;
      event.preventDefault(); event.stopPropagation();
      changePercent(workspaceImagePinchPercent(current.percent, current.distance, pair.distance), pair.point);
    };
    const end = () => { pinch.current = null; };
    viewport.addEventListener("wheel", wheel, { passive: false });
    viewport.addEventListener("touchstart", start, { passive: false });
    viewport.addEventListener("touchmove", move, { passive: false });
    viewport.addEventListener("touchend", end); viewport.addEventListener("touchcancel", end);
    return () => {
      active = false; pinch.current = null; drag.current = null;
      viewport.removeEventListener("wheel", wheel); viewport.removeEventListener("touchstart", start);
      viewport.removeEventListener("touchmove", move); viewport.removeEventListener("touchend", end); viewport.removeEventListener("touchcancel", end);
    };
  }, [changePercent]);

  const width = naturalSize != null && percent != null ? naturalSize.width * percent / 100 : null;
  const height = naturalSize != null && percent != null ? naturalSize.height * percent / 100 : null;
  const canPan = manualPercent != null && width != null && height != null && (width + WORKSPACE_IMAGE_INLINE_INSET > viewportSize.width || height > viewportSize.height);
  const pointerDown = (event: PointerEvent<HTMLImageElement>) => {
    if (!canPan || event.button !== 0 || event.isPrimary === false || event.pointerType === "touch" || drag.current != null) return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    event.preventDefault();
    drag.current = { pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY, scrollLeft: viewport.scrollLeft, scrollTop: viewport.scrollTop };
    setDragging(true);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const pointerMove = (event: PointerEvent<HTMLImageElement>) => {
    const current = drag.current, viewport = viewportRef.current;
    if (!current || current.pointerId !== event.pointerId || !viewport) return;
    event.preventDefault();
    viewport.scrollLeft = current.scrollLeft - (event.clientX - current.clientX);
    viewport.scrollTop = current.scrollTop - (event.clientY - current.clientY);
  };
  return <div className="cw-file-image">
    {headerSlot && percent != null ? createPortal(<WorkspaceImageZoomControl manualPercent={manualPercent} percent={Math.round(percent)} onChange={changePercent} />, headerSlot) : null}
    <div className="cw-file-image__frame">
      <div className="cw-file-image__viewport" ref={viewportRef} data-overflow={canPan || undefined} aria-busy={naturalSize == null || undefined} tabIndex={0} aria-label={`${name}, image preview`} onPointerMoveCapture={event => { pointerPoint.current = { clientX: event.clientX, clientY: event.clientY }; }} onKeyDown={event => {
        if (event.target !== event.currentTarget || event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || percent == null || fittedPercent == null) return;
        // Keep the existing local image shortcuts inside native manual bounds.
        const steps = [...new Set([10, 25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, fittedPercent])].sort((a, b) => a - b);
        if (event.key === "+" || event.key === "=" || event.key === "-") {
          event.preventDefault();
          const next = event.key === "-" ? steps.filter(value => value < percent).at(-1) ?? steps[0]! : steps.find(value => value > percent) ?? steps.at(-1)!;
          changePercent(next === fittedPercent ? null : next);
        } else if (event.key === "0") { event.preventDefault(); changePercent(null); }
      }}>
        <div className="cw-file-image__canvas" data-fit={manualPercent == null || undefined} style={manualPercent == null || width == null || height == null ? undefined : { width: width + WORKSPACE_IMAGE_INLINE_INSET, height }}>
          <img ref={imageRef} alt={name} draggable={false} src={source} data-loading={naturalSize == null || undefined} data-pan={canPan ? dragging ? "dragging" : "available" : undefined} style={width == null || height == null ? undefined : { width, height }} onLoad={event => {
            const image = event.currentTarget, size = { width: image.naturalWidth, height: image.naturalHeight };
            if (image === imageRef.current && image.isConnected && validWorkspaceImageSize(size)) setNaturalSize(size);
          }} onError={event => { if (event.currentTarget === imageRef.current && event.currentTarget.isConnected) onError(); }} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={event => finishDrag(event.pointerId)} onPointerCancel={event => finishDrag(event.pointerId)} onLostPointerCapture={event => finishDrag(event.pointerId)} />
        </div>
        {naturalSize == null ? <div className="cw-file-image__loading" role="status"><CodexIcon name="loading" size={20} className="cw-files-spinning" /><span>Loading image…</span></div> : null}
      </div>
    </div>
  </div>;
}
