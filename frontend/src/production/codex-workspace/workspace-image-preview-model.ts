export interface WorkspaceImageSize { readonly width: number; readonly height: number }

export const WORKSPACE_IMAGE_ZOOM_OPTIONS = [25, 50, 100, 150, 200] as const;
export const WORKSPACE_IMAGE_MIN_PERCENT = 10;
export const WORKSPACE_IMAGE_MAX_PERCENT = 400;
export const WORKSPACE_IMAGE_INLINE_INSET = 16;

export function validWorkspaceImageSize(size: WorkspaceImageSize): boolean {
  return Number.isFinite(size.width) && Number.isFinite(size.height) && size.width > 0 && size.height > 0;
}

/** Native lo/fo fits both dimensions without enlarging the original image. */
export function workspaceImageFitPercent(size: WorkspaceImageSize | null, viewport: WorkspaceImageSize): number | null {
  if (size == null || !validWorkspaceImageSize(size) || !validWorkspaceImageSize(viewport)) return null;
  const scale = Math.min(1, Math.max(viewport.width - WORKSPACE_IMAGE_INLINE_INSET, 1) / size.width, viewport.height / size.height);
  return scale * 100;
}

/** Native artifact-preview-zoom clamps manual percentages to 10–400%. */
export function workspaceImageZoomPercent(value: number): number {
  return Number.isNaN(value) ? 100 : Math.min(WORKSPACE_IMAGE_MAX_PERCENT, Math.max(WORKSPACE_IMAGE_MIN_PERCENT, value));
}

export function workspaceImageWheelPercent(current: number, delta: number): number {
  return workspaceImageZoomPercent(Math.round(current * Math.exp(-(Number.isFinite(delta) ? delta : 0) * .01)));
}

export function workspaceImagePinchPercent(initial: number, distance: number, nextDistance: number): number {
  return distance > 0 && Number.isFinite(distance) && Number.isFinite(nextDistance)
    ? workspaceImageZoomPercent(Math.round(nextDistance / distance * initial))
    : workspaceImageZoomPercent(initial);
}
