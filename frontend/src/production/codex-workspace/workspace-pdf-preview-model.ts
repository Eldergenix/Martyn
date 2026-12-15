export interface WorkspacePdfSize { readonly width: number; readonly height: number }
export type WorkspacePdfZoom = { readonly kind: "page-width" } | { readonly kind: "percentage"; readonly value: number };

export const WORKSPACE_PDF_ZOOM_OPTIONS = [25, 50, 100, 150, 200] as const;
export const WORKSPACE_PDF_POINT_UNIT = 96 / 72;
const ZOOM_STEPS = [.3, .4, .5, .67, .75, .9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6, 7, 8];

export function validWorkspacePdfSize(size: WorkspacePdfSize): boolean {
  return Number.isFinite(size.width) && Number.isFinite(size.height) && size.width > 0 && size.height > 0;
}

/** Native qt/Yt uses PDF points, 24px insets, and a separate fit-width mode. */
export function workspacePdfPageWidth(viewportWidth: number): number {
  return Math.max(0, Math.floor(viewportWidth) - 48);
}

export function workspacePdfZoomValue(value: number): number {
  return Number.isFinite(value) ? Math.min(8, Math.max(.3, value)) : 1;
}

export function workspacePdfScale(size: WorkspacePdfSize, width: number, zoom: WorkspacePdfZoom): number {
  const factor = zoom.kind === "percentage" ? workspacePdfZoomValue(zoom.value)
    : !validWorkspacePdfSize(size) || width <= 0 ? 1 : Math.min(1, width / (size.width * WORKSPACE_PDF_POINT_UNIT));
  return WORKSPACE_PDF_POINT_UNIT * factor;
}

export function workspacePdfDisplaySize(size: WorkspacePdfSize, width: number, zoom: WorkspacePdfZoom): WorkspacePdfSize {
  const scale = workspacePdfScale(size, width, zoom);
  return { width: Math.round(size.width * scale), height: Math.round(size.height * scale) };
}

export function workspacePdfZoomPercent(size: WorkspacePdfSize, width: number, zoom: WorkspacePdfZoom): number {
  return Math.round(workspacePdfScale(size, width, zoom) / WORKSPACE_PDF_POINT_UNIT * 100);
}

/** Native pinch wheel clamps each delta, then snaps within 2% of its zoom ramp. */
export function workspacePdfWheelZoom(value: number, delta: number): { raw: number; zoom: WorkspacePdfZoom } {
  const raw = workspacePdfZoomValue(value * Math.exp(-Math.max(-20, Math.min(20, delta)) * .005));
  const snapped = ZOOM_STEPS.find(step => Math.abs(raw - step) <= step * .02) ?? raw;
  return { raw, zoom: { kind: "percentage", value: snapped } };
}

export function workspacePdfRasterScale(size: WorkspacePdfSize, scale: number, devicePixelRatio: number): number {
  return Math.min(scale * Math.min(devicePixelRatio || 1, 2), Math.sqrt((1 << 24) / (size.width * size.height)), 32767 / size.width, 32767 / size.height);
}
