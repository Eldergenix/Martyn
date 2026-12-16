import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Minus, Plus } from "lucide-react";
import type { PDFDocumentProxy, PDFDocumentLoadingTask, PDFWorker, RenderTask, TextLayer } from "pdfjs-dist";
import { useTabField, useTabStore } from "../TabState";
import workerSource from "pdfjs-dist/build/pdf.worker.min.mjs?url";

const sizeLimit = 25 * 1024 * 1024;

export function PdfReader({ file }: { file: File }) {
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [error, setError] = useState("");
  const [page, setPage] = useTabField("page", 1);
  const [zoom, setZoom] = useTabField("zoom", 1);

  useEffect(() => {
    setPdf(undefined); setError("");
    if (file.size > sizeLimit) { setError("Choose a PDF up to 25 MB."); return; }
    let active = true;
    let port: Worker | undefined;
    let worker: PDFWorker | undefined;
    let task: PDFDocumentLoadingTask | undefined;
    async function load(source: File) {
      const [runtime, bytes] = await Promise.all([import("pdfjs-dist"), source.arrayBuffer()]);
      if (!active) return;
      // A local module worker also works in the packaged file:// renderer.
      port = new Worker(workerSource, { type: "module" });
      port.onerror = () => { if (active) setError("The local PDF worker could not start."); };
      worker = runtime.PDFWorker.create({ port });
      task = runtime.getDocument({
        data: new Uint8Array(bytes), worker, isEvalSupported: false, useWorkerFetch: false,
        enableXfa: false, useWasm: false, disableAutoFetch: true, maxImageSize: 32_000_000,
      });
      const doc = await task.promise;
      if (active) setPdf(doc);
    }
    void load(file).catch(reason => {
      if (active) setError(reason?.name === "PasswordException" ? "Choose an unlocked PDF." : "Could not open this PDF.");
    });
    return () => {
      active = false;
      const release = () => { worker?.destroy(); port?.terminate(); };
      if (task) void task.destroy().then(release, release);
      else release();
    };
  }, [file]);

  return <>
    {pdf && <div className="vwTools vwPagination">
        <button className="icon" title="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft/></button>
        <span className="vwCounter" aria-live="polite">{page} / {pdf.numPages}</span>
        <button className="icon" title="Next page" disabled={page >= pdf.numPages} onClick={() => setPage(page + 1)}><ChevronRight/></button>
        <button className="icon" title="Zoom out" disabled={zoom <= .5} onClick={() => setZoom(zoom - .25)}><Minus/></button>
        <button className="vwZoom" title="Fit width" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
        <button className="icon" title="Zoom in" disabled={zoom >= 3} onClick={() => setZoom(zoom + .25)}><Plus/></button>
    </div>}
    {error ? <p role="alert" className="vwMessage">{error}</p> : pdf ? <PdfPage pdf={pdf} page={page} zoom={zoom}/> :
      <p className="vwMessage" role="status">Opening PDF…</p>}
  </>;
}

function PdfPage({ pdf, page, zoom }: { pdf: PDFDocumentProxy; page: number; zoom: number }) {
  const store = useTabStore();
  const container = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    const node = container.current!;
    const resize = new ResizeObserver(([entry]) => {
      // A hidden tab has no width. Retain its rendered page and reading position.
      if (entry && entry.contentRect.width > 0) setWidth(Math.floor(entry.contentRect.width));
    });
    resize.observe(node);
    return () => resize.disconnect();
  }, []);
  useEffect(() => {
    if (width <= 0) return;
    let active = true;
    let render: RenderTask | undefined;
    let layer: TextLayer | undefined;
    const target = sheet.current!;
    const scroller = container.current!;
    const position = "pdf:" + page;
    const save = () => { if (scroller.clientHeight) store.set(position, [scroller.scrollLeft, scroller.scrollTop]); };
    setProblem("");
    async function draw() {
      const [runtime, entry] = await Promise.all([import("pdfjs-dist"), pdf.getPage(page)]);
      if (!active) return;
      const original = entry.getViewport({ scale: 1 });
      const viewport = entry.getViewport({ scale: (width * zoom) / original.width });
      const { width: w, height: h } = viewport;
      if (![w, h].every(n => Number.isFinite(n) && n > 0 && n < 32768)) throw new Error("Invalid page size");
      // Cap backing pixels on large displays and wide zooms while preserving CSS dimensions.
      const ratio = Math.min(window.devicePixelRatio, Math.sqrt(16_000_000 / (w * h)), 8192 / Math.max(w, h));
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(w * ratio);
      canvas.height = Math.ceil(h * ratio);
      canvas.style.width = w + "px";
      canvas.style.height = h + "px";
      canvas.setAttribute("aria-hidden", "true");
      const text = document.createElement("div");
      text.className = "vwSelectable";
      text.style.setProperty("--total-scale-factor", String(viewport.scale));
      target.replaceChildren(canvas, text);
      const [left, top] = store.get(position, [0, 0]);
      scroller.scrollTo(left, top);
      scroller.addEventListener("scroll", save, { passive: true });
      render = entry.render({ canvas, viewport, transform: [ratio, 0, 0, ratio, 0, 0] });
      await render.promise;
      if (!active) return;
      layer = new runtime.TextLayer({ textContentSource: entry.streamTextContent(), container: text, viewport });
      await layer.render().catch(() => { if (active) text.remove(); });
    }
    void draw().catch(() => { if (active) setProblem("Could not render this page."); });
    return () => {
      active = false;
      scroller.removeEventListener("scroll", save);
      render?.cancel(); layer?.cancel();
      target.replaceChildren();
    };
  }, [pdf, page, width, zoom, store]);

  return <div className="scroll vwDocument" ref={container} tabIndex={0} aria-label={"Page " + page}>
    {problem && <p role="alert">{problem}</p>}
    <div className="vwSheet" ref={sheet}/>
  </div>;
}
