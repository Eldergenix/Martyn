import type { WorkspaceFileEntry } from "./workspace-files";
import { WORKSPACE_IMAGE_MAX_PERCENT, WORKSPACE_IMAGE_MIN_PERCENT } from "./workspace-image-preview-model";

/** Native file tabs retain image fit/percentage and the last PDF page. */
export interface WorkspaceFilePreviewTabState {
  readonly owner: object;
  readonly manualZoomPercent: number | null;
  readonly pdfPageNumber: number;
}

interface FilePreviewTab {
  readonly file?: WorkspaceFileEntry;
  readonly filePreviewState?: WorkspaceFilePreviewTabState;
}

export function createWorkspaceFilePreviewTabState(): WorkspaceFilePreviewTabState {
  return { owner: {}, manualZoomPercent: null, pdfPageNumber: 1 };
}

/** An existing tab without preview state can adopt its own retained instance. */
export function workspaceFilePreviewStateOwner(tab: FilePreviewTab): object {
  return tab.filePreviewState?.owner ?? tab;
}

/** A removed tab or replaced file cannot receive an earlier viewer's choice. */
export function withWorkspaceFilePreviewImageZoom<T extends FilePreviewTab>(tab: T, expectedOwner: object, expectedFile: WorkspaceFileEntry, percent: number | null): T {
  if (workspaceFilePreviewStateOwner(tab) !== expectedOwner || tab.file !== expectedFile
    || percent !== null && (!Number.isFinite(percent) || percent < WORKSPACE_IMAGE_MIN_PERCENT || percent > WORKSPACE_IMAGE_MAX_PERCENT)
    || (tab.filePreviewState?.manualZoomPercent ?? null) === percent) return tab;
  return { ...tab, filePreviewState: { ...tab.filePreviewState, owner: expectedOwner, manualZoomPercent: percent, pdfPageNumber: tab.filePreviewState?.pdfPageNumber ?? 1 } };
}

/** A PDF page write shares the tab incarnation and leaves image zoom intact. */
export function withWorkspaceFilePreviewPdfPage<T extends FilePreviewTab>(tab: T, expectedOwner: object, expectedFile: WorkspaceFileEntry, pageNumber: number): T {
  if (workspaceFilePreviewStateOwner(tab) !== expectedOwner || tab.file !== expectedFile
    || !Number.isSafeInteger(pageNumber) || pageNumber < 1
    || (tab.filePreviewState?.pdfPageNumber ?? 1) === pageNumber) return tab;
  return { ...tab, filePreviewState: { ...tab.filePreviewState, owner: expectedOwner, manualZoomPercent: tab.filePreviewState?.manualZoomPercent ?? null, pdfPageNumber: pageNumber } };
}
