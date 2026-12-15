import type { PdfDestination, PdfDocumentSnapshot, PdfLinkService, PdfPageReference } from "../../recovered/features/conversation/workspace/pdf-viewer";

type PdfDocument = Extract<PdfDocumentSnapshot, { status: "ready" }>["doc"];

function pageReference(value: unknown): value is PdfPageReference {
  if (typeof value !== "object" || value == null || !("num" in value) || !("gen" in value)) return false;
  return Number.isSafeInteger(value.num) && Number(value.num) > 0 && Number.isSafeInteger(value.gen) && Number(value.gen) >= 0;
}

function externalPdfUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) ? url.href : null;
  } catch { return null; }
}

/** PDF.js owns link geometry; the preview retains navigation and desktop actions. */
export function createWorkspacePdfLinkService({ document: doc, isCurrent, navigationRevision, canOpenExternal, onNavigatePage, onOpenExternal, onError }: {
  document: PdfDocument;
  isCurrent(): boolean;
  navigationRevision(): number;
  canOpenExternal(): boolean;
  onNavigatePage(page: number): void;
  onOpenExternal(url: string): void | Promise<void>;
  onError(cause: unknown): void;
}): PdfLinkService {
  let request = 0, linksEnabled = true;
  const validPage = (page: number) => Number.isSafeInteger(page) && page >= 1 && page <= doc.numPages;
  const navigate = (page: number) => { if (isCurrent() && validPage(page)) onNavigatePage(page); };
  const goToPage = (page: number | string) => { request += 1; navigate(Number(page)); };
  return {
    pagesCount: doc.numPages, isInPresentationMode: false,
    get page() { return 1; }, set page(page) { goToPage(page); },
    get rotation() { return 0; }, set rotation(_rotation) {},
    get externalLinksEnabled() { return linksEnabled && canOpenExternal(); },
    set externalLinksEnabled(enabled) { linksEnabled = enabled; },
    get externalLinkEnabled() { return linksEnabled && canOpenExternal(); },
    set externalLinkEnabled(enabled) { linksEnabled = enabled; },
    async goToDestination(destination) {
      const operation = ++request, revision = navigationRevision();
      if (!isCurrent()) return;
      try {
        const explicit = typeof destination === "string" ? await doc.getDestination?.(destination) : destination;
        if (!isCurrent() || request !== operation || revision !== navigationRevision() || !Array.isArray(explicit)) return;
        const reference: unknown = explicit[0];
        let page: number | null = null;
        if (Number.isSafeInteger(reference) && Number(reference) >= 0) page = Number(reference) + 1;
        else if (pageReference(reference)) {
          page = doc.cachedPageNumber?.(reference) ?? null;
          if (page == null && doc.getPageIndex) page = await doc.getPageIndex(reference) + 1;
        }
        if (request === operation && revision === navigationRevision() && page != null) navigate(page);
      } catch (cause) { if (isCurrent() && request === operation && revision === navigationRevision()) onError(cause); }
    },
    goToPage, goToXY: goToPage,
    addLinkAttributes(anchor, value) {
      const url = externalPdfUrl(value);
      if (url == null || !linksEnabled || !canOpenExternal()) {
        anchor.removeAttribute("href"); anchor.setAttribute("aria-disabled", "true"); anchor.tabIndex = -1;
        anchor.onclick = event => event.preventDefault(); anchor.onauxclick = event => event.preventDefault();
        return;
      }
      anchor.href = url; anchor.title = url; anchor.target = "_blank"; anchor.rel = "noopener noreferrer nofollow";
      const open = (event: MouseEvent) => {
        event.preventDefault();
        if (!isCurrent() || !linksEnabled || !canOpenExternal()) return;
        try { void Promise.resolve(onOpenExternal(url)).catch(cause => { if (isCurrent()) onError(cause); }); }
        catch (cause) { if (isCurrent()) onError(cause); }
      };
      anchor.onclick = open;
      anchor.onauxclick = event => { if (event.button === 1) open(event); };
    },
    getDestinationHash(destination: PdfDestination) { return typeof destination === "string" && destination.length > 0 ? "#" + encodeURIComponent(destination) : "#"; },
    getAnchorUrl(anchor) { return anchor; },
    setHash(_hash) {}, executeNamedAction(_action) {}, executeSetOCGState(_state) {},
  };
}
