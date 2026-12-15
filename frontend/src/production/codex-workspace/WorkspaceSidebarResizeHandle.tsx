import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

// f$r uses a 340px combined left panel. The 52px rail leaves 288px of content;
// retain the existing local preference bounds while sharing Gz/UAr interaction.
export const WORKSPACE_SIDEBAR_WIDTH = { default: 288, minimum: 238, maximum: 468, keyboardStep: 10 } as const;

export function WorkspaceSidebarResizeHandle({ width, onResize, onResizeEnd }: {
  width: number;
  onResize(width: number): void;
  onResizeEnd(): void;
}) {
  const widthRef = useRef(width);
  const callbacksRef = useRef({ onResize, onResizeEnd });
  const cleanupRef = useRef<(() => void) | null>(null);
  const [isResizing, setIsResizing] = useState(false);
  widthRef.current = width;
  callbacksRef.current = { onResize, onResizeEnd };

  const resize = (next: number) => {
    widthRef.current = Math.max(WORKSPACE_SIDEBAR_WIDTH.minimum, Math.min(WORKSPACE_SIDEBAR_WIDTH.maximum, next));
    callbacksRef.current.onResize(widthRef.current);
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !event.isPrimary || cleanupRef.current != null) return;
    event.preventDefault();
    const target = event.currentTarget;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startWidth = widthRef.current;
    // Gz works in unzoomed layout coordinates. Measure the rendered scale, as
    // the right panel does, so viewport zoom already reflected in clientX is
    // not applied a second time.
    const renderedScale = target.getBoundingClientRect().width / target.offsetWidth;
    const scale = Number.isFinite(renderedScale) && renderedScale > 0 ? renderedScale : 1;
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    let didMove = false;
    target.setPointerCapture(pointerId);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    setIsResizing(true);

    const onMove = (moveEvent: globalThis.PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      moveEvent.preventDefault();
      if (moveEvent.clientX !== startX) didMove = true;
      if (didMove) resize(startWidth + (moveEvent.clientX - startX) / scale);
    };
    const onUp = (upEvent: globalThis.PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      if (didMove) resize(startWidth + (upEvent.clientX - startX) / scale);
      cleanup();
    };
    const onCancel = (cancelEvent: globalThis.PointerEvent) => {
      if (cancelEvent.pointerId === pointerId) cleanup();
    };
    const onKeyDown = (keyEvent: globalThis.KeyboardEvent) => {
      if (keyEvent.key !== "Escape") return;
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      cleanup();
    };
    function cleanup() {
      if (cleanupRef.current !== cleanup) return;
      cleanupRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("blur", cleanup);
      window.removeEventListener("keydown", onKeyDown, true);
      target.removeEventListener("lostpointercapture", onCancel);
      if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
      setIsResizing(false);
      if (didMove) callbacksRef.current.onResizeEnd();
    }
    cleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("blur", cleanup);
    window.addEventListener("keydown", onKeyDown, true);
    target.addEventListener("lostpointercapture", onCancel);
  };
  useEffect(() => () => cleanupRef.current?.(), []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing || cleanupRef.current != null) return;
    const next = event.key === "Home" ? WORKSPACE_SIDEBAR_WIDTH.minimum
      : event.key === "End" ? WORKSPACE_SIDEBAR_WIDTH.maximum
      : event.key === "ArrowLeft" ? widthRef.current - WORKSPACE_SIDEBAR_WIDTH.keyboardStep
      : event.key === "ArrowRight" ? widthRef.current + WORKSPACE_SIDEBAR_WIDTH.keyboardStep
      : null;
    if (next == null) return;
    event.preventDefault();
    event.stopPropagation();
    resize(next);
    callbacksRef.current.onResizeEnd();
  };

  return <div className="cw-sidebar-resize-handle" role="separator" aria-label="Resize sidebar" aria-controls="cw-context-sidebar" aria-orientation="vertical" aria-valuemin={WORKSPACE_SIDEBAR_WIDTH.minimum} aria-valuemax={WORKSPACE_SIDEBAR_WIDTH.maximum} aria-valuenow={width} tabIndex={0} data-resizing={isResizing || undefined} onPointerDown={onPointerDown} onKeyDown={onKeyDown} onDoubleClick={(event) => {
    event.preventDefault();
    cleanupRef.current?.();
    resize(WORKSPACE_SIDEBAR_WIDTH.default);
    callbacksRef.current.onResizeEnd();
  }}><span aria-hidden="true" /></div>;
}
