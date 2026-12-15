export const SPACES_PREVIEW_PARTITION_PREFIX = "praxa-spaces-preview-";
export const SPACES_PREVIEW_MAX_HTML = 262_144;
// This policy belongs only to the isolated, disposable preview guest. The
// desktop renderer keeps its original CSP and never evaluates document code.
export const SPACES_PREVIEW_DOCUMENT_PREFIX = '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; font-src data:; connect-src \'none\'; frame-src \'none\'; object-src \'none\'; base-uri \'none\'; form-action \'none\'"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>';
export function spacesPreviewDocument(html: string): string {
  if (html.length > SPACES_PREVIEW_MAX_HTML) throw new Error("This site is too large to preview.");
  return `${SPACES_PREVIEW_DOCUMENT_PREFIX}${html}</body></html>`;
}
