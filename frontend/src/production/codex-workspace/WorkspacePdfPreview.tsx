import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import { createPortal } from "react-dom";
import { createPdfDocumentStore, loadShippedPdfRuntime, type PdfDocumentSnapshot } from "../../recovered/features/conversation/workspace/pdf-viewer";
import { CodexIcon } from "./CodexIcon";
import { workspaceFileError } from "./workspace-files";
import { WorkspacePdfZoomControl } from "./WorkspacePdfZoomControl";
import { createWorkspacePdfLinkService } from "./workspace-pdf-links";
import { WORKSPACE_PDF_POINT_UNIT, validWorkspacePdfSize, workspacePdfDisplaySize, workspacePdfPageWidth, workspacePdfRasterScale, workspacePdfScale, workspacePdfWheelZoom, workspacePdfZoomPercent, type WorkspacePdfSize, type WorkspacePdfZoom } from "./workspace-pdf-preview-model";

type ReadyPdf = Extract<PdfDocumentSnapshot, { status: "ready" }>;
type PdfPage = Awaited<ReturnType<ReadyPdf["doc"]["getPage"]>>;
interface PdfAnchor { doc: ReadyPdf["doc"]; page: number; x: number; y: number; offsetX: number; offsetY: number }

function pdfViewportIsLaidOut(viewport: HTMLElement | null): viewport is HTMLElement {
  if (!viewport?.isConnected || viewport.closest("[hidden]") || viewport.clientWidth <= 0) return false;
  const bounds = viewport.getBoundingClientRect();
  return bounds.width > 0 && bounds.height > 0;
}

function PdfState({ loading = false, message, onRetry }: { loading?: boolean; message: string; onRetry?: () => void }) {
  return <div className="cw-files-state" role={loading ? "status" : "alert"}><span className="cw-files-state__icon" data-loading={loading || undefined}><CodexIcon name={loading ? "loading" : "info-circle"} size={20} /></span><p>{message}</p>{onRetry ? <button type="button" onClick={onRetry}>Try again</button> : null}</div>;
}

/** FilePreview supplies already-authorized bytes; this leaf owns only rendering. */
export function WorkspacePdfPreview({ bytes, name, headerSlot, initialPage, onPageChange, onOpenExternal, onRetry }: { bytes: Uint8Array; name: string; headerSlot: HTMLElement | null; initialPage?: number; onPageChange?(pageNumber: number): void; onOpenExternal?(url: string): void | Promise<void>; onRetry(): void }) {
  // Capture the saved page for these bytes, even while the parser is loading.
  const owner = useMemo(() => ({ bytes, name, initialPage }), [bytes, name]);
  const currentOwner = useRef(owner); currentOwner.current = owner;
  const [result, setResult] = useState<{ owner: typeof owner; snapshot: PdfDocumentSnapshot } | null>(null);
  const snapshot = result?.owner === owner ? result.snapshot : null;
  useEffect(() => {
    let active = true;
    const store = createPdfDocumentStore(bytes.slice());
    const publish = () => { if (active && currentOwner.current === owner) setResult({ owner, snapshot: store.getSnapshot() }); };
    const unsubscribe = store.subscribe(publish);
    publish();
    return () => { active = false; unsubscribe(); store.dispose(); };
  }, [owner]);
  if (snapshot == null || snapshot.status === "loading") return <PdfState loading message="Loading PDF…" />;
  if (snapshot.status === "error" || !validWorkspacePdfSize(snapshot.baseSize)) return <PdfState message="Couldn’t render this PDF." onRetry={onRetry} />;
  return <PdfDocumentContent document={snapshot} name={name} headerSlot={headerSlot} initialPage={owner.initialPage} onPageChange={onPageChange} onOpenExternal={onOpenExternal} />;
}

function PdfDocumentContent({ document: state, name, headerSlot, initialPage, onPageChange, onOpenExternal }: { document: ReadyPdf; name: string; headerSlot: HTMLElement | null; initialPage?: number; onPageChange?(pageNumber: number): void; onOpenExternal?(url: string): void | Promise<void> }) {
  const { doc, baseSize } = state;
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState<WorkspacePdfZoom>({ kind: "page-width" });
  // Native initialPage is captured once; subsequent writes only record navigation.
  const initialNavigation = useRef({ pending: true, page: Number.isSafeInteger(initialPage) ? initialPage ?? 1 : 1 });
  const [currentPage, setCurrentPage] = useState(Math.min(Math.max(doc.numPages, 1), Math.max(1, initialNavigation.current.page)));
  const currentPageRef = useRef(initialNavigation.current.page);
  const navigationVersion = useRef(0);
  const navigationRevision = useCallback(() => navigationVersion.current, []);
  const pageChange = useRef(onPageChange); pageChange.current = onPageChange;
  const pageOwner = useMemo(() => ({ active: false }), [doc]);
  useLayoutEffect(() => { pageOwner.active = true; return () => { pageOwner.active = false; }; }, [pageOwner]);
  const publishCurrentPage = useCallback((pageNumber: number) => {
    if (!pageOwner.active || currentPageRef.current === pageNumber) return;
    navigationVersion.current += 1;
    currentPageRef.current = pageNumber; setCurrentPage(pageNumber);
    pageChange.current?.(pageNumber);
  }, [pageOwner]);
  const [docked, setDocked] = useState(false);
  const anchor = useRef<PdfAnchor | null>(null);
  const pendingPage = useRef<number | null>(null);
  const scrollTimer = useRef<number | null>(null);
  const wheelTimer = useRef<number | null>(null);
  const rawWheelZoom = useRef<number | null>(null);
  const restorePage = useRef<() => void>(() => {});
  const widthForPage = workspacePdfPageWidth(width);
  const latest = useRef({ zoom, widthForPage, width }); latest.current = { zoom, widthForPage, width };
  const setViewportRef = useCallback((element: HTMLDivElement | null) => { viewportRef.current = element; setViewport(element); }, []);
  const pages = () => [...(viewportRef.current?.querySelectorAll<HTMLDivElement>("[data-pdf-page]") ?? [])];
  const captureAnchor = useCallback((point?: { clientX: number; clientY: number }) => {
    const root = viewportRef.current;
    if (!root) return;
    const rect = root.getBoundingClientRect();
    const x = point?.clientX ?? rect.left + rect.width / 2, y = point?.clientY ?? rect.top + rect.height / 2;
    let page: HTMLDivElement | null = null, distance = Infinity;
    for (const candidate of root.querySelectorAll<HTMLDivElement>("[data-pdf-page]")) {
      const bounds = candidate.getBoundingClientRect();
      const next = y < bounds.top ? bounds.top - y : y > bounds.bottom ? y - bounds.bottom : 0;
      if (bounds.width > 0 && bounds.height > 0 && next < distance) { page = candidate; distance = next; }
    }
    if (!page) return;
    const bounds = page.getBoundingClientRect();
    anchor.current = { doc, page: Number(page.dataset.pdfPage), x: Math.max(0, Math.min(1, (x - bounds.left) / bounds.width)), y: Math.max(0, Math.min(1, (y - bounds.top) / bounds.height)), offsetX: x - rect.left, offsetY: y - rect.top };
  }, [doc]);
  const restoreAnchor = useCallback(() => {
    const saved = anchor.current, root = viewportRef.current;
    if (!saved || saved.doc !== doc || !root) return;
    const page = root.querySelector<HTMLDivElement>('[data-pdf-page="' + saved.page + '"][data-viewport-ready]');
    if (!page) return;
    const rect = root.getBoundingClientRect(), bounds = page.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return;
    root.scrollLeft += bounds.left + bounds.width * saved.x - rect.left - saved.offsetX;
    root.scrollTop += bounds.top + bounds.height * saved.y - rect.top - saved.offsetY;
    anchor.current = null;
  }, [doc]);
  const changeZoom = useCallback((next: WorkspacePdfZoom) => {
    captureAnchor(); rawWheelZoom.current = null;
    if (wheelTimer.current != null) { window.clearTimeout(wheelTimer.current); wheelTimer.current = null; }
    setZoom(next);
  }, [captureAnchor]);
  useLayoutEffect(restoreAnchor, [zoom, widthForPage, docked, restoreAnchor]);
  useEffect(() => {
    if (!viewport) return;
    let active = true;
    const measure = (next: number) => {
      if (!active || viewportRef.current !== viewport || next <= 0) return;
      captureAnchor(); setWidth(previous => previous === next ? previous : next);
      if (latest.current.width === next) restorePage.current();
    };
    measure(viewport.clientWidth);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(([entry]) => measure(entry?.contentRect.width ?? viewport.clientWidth));
    observer?.observe(viewport);
    const onResize = () => measure(viewport.clientWidth);
    window.addEventListener("resize", onResize);
    return () => { active = false; observer?.disconnect(); window.removeEventListener("resize", onResize); };
  }, [viewport, captureAnchor]);
  useEffect(() => {
    if (!viewport) return;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      if (event.deltaY === 0) return;
      captureAnchor(event);
      const model = latest.current;
      const before = rawWheelZoom.current ?? workspacePdfScale(baseSize, model.widthForPage, model.zoom) / WORKSPACE_PDF_POINT_UNIT;
      const next = workspacePdfWheelZoom(before, event.deltaY);
      rawWheelZoom.current = next.raw; setZoom(next.zoom);
      if (wheelTimer.current != null) window.clearTimeout(wheelTimer.current);
      wheelTimer.current = window.setTimeout(() => { rawWheelZoom.current = null; wheelTimer.current = null; }, 200);
    };
    viewport.addEventListener("wheel", wheel, { passive: false });
    return () => {
      viewport.removeEventListener("wheel", wheel);
      if (wheelTimer.current != null) window.clearTimeout(wheelTimer.current);
      wheelTimer.current = null; rawWheelZoom.current = null;
    };
  }, [viewport, baseSize, captureAnchor]);
  const visiblePage = useCallback((ratios?: ReadonlyMap<Element, number>) => {
    const root = viewportRef.current;
    if (!pdfViewportIsLaidOut(root)) return null;
    const items = [...root.querySelectorAll<HTMLDivElement>("[data-pdf-page]")];
    let best: number | null = null, amount = 0, distance = Infinity;
    const top = root.getBoundingClientRect().top;
    for (const element of items) {
      const bounds = element.getBoundingClientRect();
      if (bounds.width <= 0 || bounds.height <= 0) continue;
      const ratio = ratios?.get(element) ?? 0;
      const next = Math.abs(bounds.top - top);
      if (ratio > amount || amount === 0 && next < distance) { best = Number(element.dataset.pdfPage); amount = ratio; distance = next; }
    }
    return best;
  }, []);
  useEffect(() => {
    if (!viewport) return;
    let active = true, frame: number | null = null;
    const ratios = new Map<Element, number>();
    const update = () => {
      if (!active || viewportRef.current !== viewport || initialNavigation.current.pending) return;
      const next = visiblePage(ratios);
      if (next == null) return;
      if (pendingPage.current != null && pendingPage.current !== next) return;
      pendingPage.current = null; publishCurrentPage(next);
    };
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(entries => {
      if (!active) return;
      for (const entry of entries) ratios.set(entry.target, entry.intersectionRatio);
      update();
    }, { root: viewport, threshold: [0, .25, .5, .75, 1] });
    for (const element of pages()) observer?.observe(element);
    const onScroll = () => {
      if (!pdfViewportIsLaidOut(viewport)) return;
      navigationVersion.current += 1;
      initialNavigation.current.pending = false;
      if (scrollTimer.current != null) window.clearTimeout(scrollTimer.current);
      if (pendingPage.current != null) scrollTimer.current = window.setTimeout(() => { scrollTimer.current = null; pendingPage.current = null; update(); }, 100);
      if (frame == null) frame = window.requestAnimationFrame(() => { frame = null; update(); });
    };
    viewport.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      active = false; observer?.disconnect(); viewport.removeEventListener("scroll", onScroll);
      if (frame != null) window.cancelAnimationFrame(frame);
      if (scrollTimer.current != null) window.clearTimeout(scrollTimer.current);
      scrollTimer.current = null; pendingPage.current = null; anchor.current = null;
    };
  }, [doc, viewport, visiblePage, publishCurrentPage]);
  const goToPage = useCallback((number: number, restoring = false) => {
    const page = Math.min(Math.max(doc.numPages, 1), Math.max(1, number));
    const root = viewportRef.current;
    const element = root?.querySelector<HTMLDivElement>('[data-pdf-page="' + page + '"]');
    if (!element || !root?.isConnected || root.closest("[hidden]") || !pageOwner.active) return;
    navigationVersion.current += 1;
    initialNavigation.current.pending = false;
    anchor.current = null; pendingPage.current = page; publishCurrentPage(page);
    element.scrollIntoView(restoring ? { block: "start" } : { behavior: "smooth", block: "start", inline: "nearest" });
    if (scrollTimer.current != null) window.clearTimeout(scrollTimer.current);
    scrollTimer.current = window.setTimeout(() => { scrollTimer.current = null; pendingPage.current = null; const next = visiblePage(); if (next != null) publishCurrentPage(next); }, 100);
  }, [doc, pageOwner, publishCurrentPage, visiblePage]);
  const followPdfDestination = useCallback((page: number) => goToPage(page, true), [goToPage]);
  const restoreInitialPage = useCallback(() => {
    const saved = initialNavigation.current, root = viewportRef.current;
    if (!saved.pending || !pageOwner.active || latest.current.width <= 0 || !pdfViewportIsLaidOut(root)) return;
    const page = Math.min(Math.max(doc.numPages, 1), Math.max(1, saved.page));
    const element = root.querySelector<HTMLDivElement>('[data-pdf-page="' + page + '"][data-viewport-ready]');
    const bounds = element?.getBoundingClientRect();
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) return;
    if (page > 1) goToPage(page, true);
    else { saved.pending = false; anchor.current = null; publishCurrentPage(page); }
  }, [doc, goToPage, pageOwner, publishCurrentPage]);
  restorePage.current = restoreInitialPage;
  useLayoutEffect(restoreInitialPage, [width, restoreInitialPage]);
  const onPageViewportReady = useCallback(() => { restoreInitialPage(); restoreAnchor(); }, [restoreInitialPage, restoreAnchor]);
  const inset = doc.numPages > 1 ? docked ? 166 : 24 : 0;
  const zoomControl = <WorkspacePdfZoomControl zoom={zoom} percent={workspacePdfZoomPercent(baseSize, widthForPage, zoom)} disabled={width <= 0} onChange={changeZoom} />;
  return <div className="cw-file-pdf">
    {headerSlot ? createPortal(zoomControl, headerSlot) : null}
    <PdfThumbnailRail document={state} currentPage={currentPage} docked={docked} onDockedChange={next => { captureAnchor(); setDocked(next); }} onPageSelect={goToPage} />
    <div className="cw-file-pdf__layout" style={{ paddingInlineStart: inset }}>
      <div className="cw-file-pdf__viewport" ref={setViewportRef} tabIndex={0} aria-label={name + ", PDF pages"}>
        <div className="cw-file-pdf__pages">{Array.from({ length: doc.numPages }, (_, index) => <PdfPageSurface key={index + 1} doc={doc} pageNumber={index + 1} baseSize={baseSize} width={widthForPage} zoom={zoom} name={name} root={viewport} currentPage={currentPage} available={width > 0} onViewportReady={onPageViewportReady} onNavigatePage={followPdfDestination} navigationRevision={navigationRevision} onOpenExternal={onOpenExternal} />)}</div>
      </div>
    </div>
    <span className="cw-files-sr-status" role="status">{"Page " + currentPage + " of " + doc.numPages}</span>
  </div>;
}

function usePageVisibility(element: RefObject<HTMLDivElement | null>, root: HTMLElement | null, fallback: boolean, enabled = true) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!enabled) { setVisible(false); return; }
    if (typeof IntersectionObserver === "undefined") { setVisible(fallback); return; }
    const target = element.current;
    if (!root || !target) return;
    let active = true;
    const observer = new IntersectionObserver(entries => { if (active) setVisible(entries.some(entry => entry.isIntersecting)); }, { root, rootMargin: "400px 0px" });
    observer.observe(target);
    return () => { active = false; observer.disconnect(); };
  }, [element, root, fallback, enabled]);
  return enabled && visible;
}

function usePdfPage(doc: ReadyPdf["doc"], pageNumber: number, enabled: boolean) {
  const owner = useMemo(() => ({ doc, pageNumber }), [doc, pageNumber]);
  const current = useRef(owner); current.current = owner;
  const [result, setResult] = useState<{ owner: typeof owner; page?: PdfPage; size?: WorkspacePdfSize; error?: string } | null>(null);
  useEffect(() => {
    if (!enabled || result?.owner === owner) return;
    let active = true;
    void doc.getPage(pageNumber).then(page => {
      if (!active || current.current !== owner) return;
      const size = page.getViewport({ scale: 1 });
      if (!validWorkspacePdfSize(size)) throw new Error("This page’s dimensions are unavailable.");
      setResult({ owner, page, size });
    }).catch(cause => { if (active && current.current === owner) setResult({ owner, error: workspaceFileError(cause) }); });
    return () => { active = false; };
  }, [doc, pageNumber, owner, enabled, result?.owner]);
  return result?.owner === owner ? result : null;
}

function usePageRaster(page: PdfPage | undefined, size: WorkspacePdfSize, scale: number, enabled: boolean, canvasRef: RefObject<HTMLCanvasElement | null>, textRef?: RefObject<HTMLDivElement | null>) {
  const owner = useMemo(() => ({ page, scale, enabled }), [page, scale, enabled]);
  const current = useRef(owner); current.current = owner;
  const [result, setResult] = useState<{ owner: typeof owner; status: "ready" | "error"; error?: string } | null>(null);
  useEffect(() => {
    const visibleCanvas = canvasRef.current;
    if (!enabled || !page || !visibleCanvas) {
      if (visibleCanvas) { visibleCanvas.width = 0; visibleCanvas.height = 0; }
      textRef?.current?.replaceChildren();
      return;
    }
    let active = true, task: ReturnType<PdfPage["render"]> | null = null, textLayer: { cancel(): void } | null = null;
    const canvas = document.createElement("canvas"), context = canvas.getContext("2d");
    textRef?.current?.replaceChildren();
    const owns = () => active && current.current === owner && canvasRef.current === visibleCanvas;
    if (!context) { setResult({ owner, status: "error", error: "Canvas rendering is unavailable." }); return; }
    void (async () => {
      const raster = page.getViewport({ scale: workspacePdfRasterScale(size, scale, window.devicePixelRatio || 1) });
      canvas.width = Math.ceil(raster.width); canvas.height = Math.ceil(raster.height);
      task = page.render({ canvas, canvasContext: context, viewport: raster });
      await task.promise;
      if (!owns()) return;
      const displayContext = visibleCanvas.getContext("2d");
      if (!displayContext) throw new Error("Canvas rendering is unavailable.");
      visibleCanvas.width = canvas.width; visibleCanvas.height = canvas.height;
      displayContext.drawImage(canvas, 0, 0);
      setResult({ owner, status: "ready" });
      if (!textRef?.current) return;
      const runtime = await loadShippedPdfRuntime();
      if (!owns() || !textRef.current) return;
      // Detached layers cannot mutate the next render owner while a late task settles.
      const layerElement = document.createElement("div");
      layerElement.className = "cw-file-pdf__text textLayer";
      layerElement.style.setProperty("--scale-factor", String(scale));
      layerElement.style.setProperty("--total-scale-factor", String(scale));
      const layer = new runtime.TextLayer({ textContentSource: page.streamTextContent(), container: layerElement, viewport: page.getViewport({ scale }) });
      textLayer = layer; await layer.render();
      if (owns() && textRef.current) textRef.current.replaceChildren(layerElement);
    })().catch(cause => { if (owns()) setResult({ owner, status: "error", error: workspaceFileError(cause) }); });
    return () => { active = false; task?.cancel(); textLayer?.cancel(); };
  }, [page, size, scale, enabled, owner, canvasRef, textRef]);
  return result?.owner === owner ? result : null;
}

function usePdfLinks(doc: ReadyPdf["doc"], page: PdfPage | undefined, enabled: boolean, hostRef: RefObject<HTMLDivElement | null>, onNavigatePage: (page: number) => void, navigationRevision: () => number, onOpenExternal?: (url: string) => void | Promise<void>) {
  const externalAvailable = onOpenExternal != null;
  // Native PDF.js link geometry uses page coordinates and inherited CSS scale;
  // zoom changes need neither another annotation fetch nor another action owner.
  const owner = useMemo(() => ({ doc, page, enabled, externalAvailable }), [doc, page, enabled, externalAvailable]);
  const current = useRef(owner); current.current = owner;
  const actions = useRef({ onNavigatePage, navigationRevision, onOpenExternal }); actions.current = { onNavigatePage, navigationRevision, onOpenExternal };
  const [failure, setFailure] = useState<{ owner: typeof owner; error: string } | null>(null);
  useEffect(() => {
    const host = hostRef.current;
    host?.replaceChildren();
    if (!enabled || !page?.getAnnotations || !host) return;
    let active = true;
    const owns = () => active && current.current === owner && hostRef.current === host;
    const canAct = () => owns() && host.isConnected && !host.closest("[hidden], [inert]");
    const fail = (cause: unknown) => { if (owns()) setFailure({ owner, error: workspaceFileError(cause) }); };
    void (async () => {
      const [runtime, annotations] = await Promise.all([loadShippedPdfRuntime(), page.getAnnotations!()]);
      if (!owns() || !runtime.AnnotationLayer) return;
      const links = annotations.filter(annotation => annotation.annotationType === 2 && (typeof annotation.url === "string" || typeof annotation.dest === "string" || Array.isArray(annotation.dest)));
      if (links.length === 0) return;
      const container = document.createElement("div");
      container.className = "cw-file-pdf__links annotationLayer";
      const linkService = createWorkspacePdfLinkService({ document: doc, isCurrent: canAct,
        navigationRevision: () => actions.current.navigationRevision(),
        canOpenExternal: () => actions.current.onOpenExternal != null,
        onNavigatePage: number => actions.current.onNavigatePage(number),
        onOpenExternal: url => actions.current.onOpenExternal?.(url), onError: fail,
      });
      const viewport = page.getViewport({ scale: 1 });
      const layer = new runtime.AnnotationLayer({ div: container, page, viewport, linkService });
      await layer.render({ annotations: links, div: container, page, viewport, linkService, renderForms: false, enableScripting: false });
      // A late annotation task can populate only its detached container.
      if (owns()) host.replaceChildren(container);
    })().catch(fail);
    return () => { active = false; host.replaceChildren(); };
  }, [doc, page, enabled, externalAvailable, owner, hostRef]);
  return failure?.owner === owner ? failure.error : null;
}

function PdfPageSurface({ doc, pageNumber, baseSize, width, zoom, name, root, currentPage, available, onViewportReady, onNavigatePage, navigationRevision, onOpenExternal }: { doc: ReadyPdf["doc"]; pageNumber: number; baseSize: WorkspacePdfSize; width: number; zoom: WorkspacePdfZoom; name: string; root: HTMLElement | null; currentPage: number; available: boolean; onViewportReady(): void; onNavigatePage(page: number): void; navigationRevision(): number; onOpenExternal?(url: string): void | Promise<void> }) {
  const pageRef = useRef<HTMLDivElement | null>(null), canvasRef = useRef<HTMLCanvasElement | null>(null), textRef = useRef<HTMLDivElement | null>(null), linksRef = useRef<HTMLDivElement | null>(null);
  const visible = usePageVisibility(pageRef, root, Math.abs(currentPage - pageNumber) <= 1);
  const metadata = usePdfPage(doc, pageNumber, visible || Math.abs(currentPage - pageNumber) <= 1);
  const size = metadata?.size ?? baseSize;
  const display = workspacePdfDisplaySize(size, width, zoom), scale = display.width / size.width;
  const raster = usePageRaster(metadata?.page, size, scale, visible && available, canvasRef, textRef);
  const linksError = usePdfLinks(doc, metadata?.page, visible && available, linksRef, onNavigatePage, navigationRevision, onOpenExternal);
  const linksStyle = { ...display, "--scale-factor": scale, "--user-unit": metadata?.page?.userUnit ?? 1, "--total-scale-factor": "calc(var(--scale-factor) * var(--user-unit))" } as CSSProperties;
  const error = metadata?.error ?? raster?.error;
  const rendering = visible && available && !error && (metadata?.page == null || raster?.status !== "ready");
  useLayoutEffect(() => { if (metadata?.page) onViewportReady(); }, [metadata?.page, display.width, display.height, onViewportReady]);
  return <div className="cw-file-pdf__page" ref={pageRef} role="group" data-pdf-page={pageNumber} data-viewport-ready={metadata?.page ? "" : undefined} style={display} aria-busy={rendering || undefined}>
    <canvas aria-label={name + ", page " + pageNumber} ref={canvasRef} style={display} />
    <div className="cw-file-pdf__text-host" ref={textRef} style={display} />
    <div className="cw-file-pdf__links-host" ref={linksRef} style={linksStyle} onAuxClick={event => { if (event.button === 1) event.preventDefault(); }} />
    {rendering ? <div className="cw-file-pdf__render-status" role="status"><CodexIcon name="loading" size={16} className="cw-files-spinning" />{"Rendering page " + pageNumber + "…"}</div> : null}
    {!rendering && !error && linksError ? <div className="cw-file-pdf__render-status" role="alert">{"Couldn’t load links for page " + pageNumber + ": " + linksError}</div> : null}
    {error ? <div className="cw-file-pdf__page-error" role="alert">{"Couldn’t render page " + pageNumber + ": " + error}</div> : null}
  </div>;
}

function PdfThumbnail({ doc, pageNumber, baseSize, root, visible, currentPage }: { doc: ReadyPdf["doc"]; pageNumber: number; baseSize: WorkspacePdfSize; root: HTMLElement | null; visible: boolean; currentPage: number }) {
  const element = useRef<HTMLDivElement | null>(null), canvas = useRef<HTMLCanvasElement | null>(null);
  const inView = usePageVisibility(element, root, Math.abs(currentPage - pageNumber) <= 2, visible);
  const metadata = usePdfPage(doc, pageNumber, inView);
  const size = metadata?.size ?? baseSize, scale = 100 / size.width;
  const display = { width: 100, height: Math.round(size.height * scale) };
  const raster = usePageRaster(metadata?.page, size, scale, inView, canvas);
  return <div className="cw-file-pdf__thumbnail" ref={element} style={display} aria-hidden="true"><canvas ref={canvas} style={display} />{metadata?.error || raster?.error ? <CodexIcon name="info-circle" size={16} /> : null}</div>;
}

function PdfThumbnailRail({ document: state, currentPage, docked, onDockedChange, onPageSelect }: { document: ReadyPdf; currentPage: number; docked: boolean; onDockedChange(value: boolean): void; onPageSelect(value: number): void }) {
  const [expanded, setExpanded] = useState(false), [loaded, setLoaded] = useState(false);
  const [scrollRoot, setScrollRoot] = useState<HTMLDivElement | null>(null);
  const rail = useRef<HTMLDivElement | null>(null), selected = useRef<HTMLButtonElement | null>(null), frame = useRef<number | null>(null);
  const open = docked || expanded;
  const reveal = (focus = false) => {
    setLoaded(true); setExpanded(true);
    if (frame.current != null) window.cancelAnimationFrame(frame.current);
    frame.current = window.requestAnimationFrame(() => { frame.current = null; selected.current?.scrollIntoView({ block: "nearest" }); if (focus) selected.current?.focus({ preventScroll: true }); });
  };
  useEffect(() => () => { if (frame.current != null) window.cancelAnimationFrame(frame.current); }, []);
  if (state.doc.numPages <= 1) return null;
  const close = () => { if (!docked && !rail.current?.contains(document.activeElement)) setExpanded(false); };
  return <div className="cw-file-pdf__rail" ref={rail} data-open={open || undefined} onMouseEnter={() => reveal()} onMouseLeave={close} onFocusCapture={() => { if (!open) reveal(); }} onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null) && !docked) setExpanded(false); }}>
    <button className="cw-file-pdf__rail-stack" aria-expanded={open} aria-label="Show table of contents" tabIndex={open ? -1 : 0} type="button" onFocus={() => reveal(true)} onClick={() => reveal(true)}>{Array.from({ length: state.doc.numPages }, (_, index) => <span key={index + 1} aria-hidden="true" data-current={index + 1 === currentPage || undefined} />)}</button>
    <nav className="cw-file-pdf__rail-panel" aria-label="Table of contents" aria-hidden={!open} inert={!open}>
      <div className="cw-file-pdf__rail-header"><span>{state.doc.numPages + " pages"}</span><button type="button" title={docked ? "Undock table of contents" : "Dock table of contents"} aria-label={docked ? "Undock table of contents" : "Dock table of contents"} aria-pressed={docked} onClick={event => { const next = !docked; setLoaded(true); onDockedChange(next); setExpanded(!next); if (!next && event.detail > 0) { event.currentTarget.blur(); setExpanded(false); } }}><CodexIcon name="sidebar" size={16} /></button></div>
      <div className="cw-file-pdf__rail-list" ref={setScrollRoot} onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
        const button = (event.target as Element).closest<HTMLButtonElement>("[data-thumbnail-page]");
        if (!button) return;
        const number = Number(button.dataset.thumbnailPage);
        const next = event.key === "ArrowDown" ? Math.min(state.doc.numPages, number + 1) : event.key === "ArrowUp" ? Math.max(1, number - 1) : event.key === "Home" ? 1 : event.key === "End" ? state.doc.numPages : null;
        if (next != null) { event.preventDefault(); event.currentTarget.querySelector<HTMLButtonElement>('[data-thumbnail-page="' + next + '"]')?.focus(); onPageSelect(next); }
      }}>{loaded ? Array.from({ length: state.doc.numPages }, (_, index) => <button className="cw-file-pdf__thumbnail-button" key={index + 1} ref={index + 1 === currentPage ? selected : undefined} type="button" aria-label={"Page " + (index + 1)} aria-current={index + 1 === currentPage ? "page" : undefined} data-thumbnail-page={index + 1} tabIndex={index + 1 === currentPage ? 0 : -1} onClick={() => onPageSelect(index + 1)}><span>{index + 1}</span><PdfThumbnail doc={state.doc} pageNumber={index + 1} baseSize={state.baseSize} root={scrollRoot} visible={open} currentPage={currentPage} /></button>) : null}</div>
    </nav>
  </div>;
}
