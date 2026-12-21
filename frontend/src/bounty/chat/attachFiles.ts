import { attachment } from "../../../../source/shared/agentAttachment";
import { turnLimit } from "../../../../source/shared/nullwright";
import type { PDFDocumentProxy } from "pdfjs-dist";

// Reserve room for the task. Extract only selectable text, with page provenance.
export async function pdfExcerpt(doc: PDFDocumentProxy, budget: number) {
  const truncated = "\n[PDF excerpt truncated]";
  let text = "";
  for (let page = 1; page <= doc.numPages; page++) {
    if (page > 100) {
      if (!text) break;
      return text + truncated;
    }
    const entry = await doc.getPage(page);
    try {
      const { items } = await entry.getTextContent();
      let part = "";
      for (const item of items) {
        if (!("str" in item)) continue;
        part += item.str + (item.hasEOL ? "\n" : " ");
        if (text.length + part.length > budget) break;
      }
      if (part.trim()) text += (text ? "\n\n" : "") + "[Page " + page + "]\n" + part.trim();
      if (text.length > budget) return text.slice(0, budget) + truncated;
    } finally { entry.cleanup(); }
  }
  if (!text) throw new Error("No selectable text found in the first 100 PDF pages.");
  return text;
}

async function readPdf(file: File, budget: number) {
  const [pdf, { default: workerSource }, data] = await Promise.all([
    import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url"), file.arrayBuffer(),
  ]);
  const port = new Worker(workerSource, { type: "module" });
  const worker = pdf.PDFWorker.create({ port });
  const task = pdf.getDocument({
    data: new Uint8Array(data), worker, isEvalSupported: false, useWorkerFetch: false,
    enableXfa: false, useWasm: false, disableAutoFetch: true, maxImageSize: 32_000_000,
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const failure = new Promise<never>((_, reject) => {
      port.onerror = () => reject(new Error("Could not start the local PDF reader."));
      timer = setTimeout(() => reject(new Error("PDF took too long to read. Try a smaller file.")), 20000);
    });
    return await Promise.race([task.promise.then(doc => pdfExcerpt(doc, budget)), failure]);
  } catch (error) {
    if (error instanceof Error && error.name === "PasswordException") throw new Error("Choose an unlocked PDF.");
    throw error;
  } finally {
    clearTimeout(timer);
    void task.destroy().catch(() => {});
    worker.destroy();
    port.terminate();
  }
}

export async function attachFiles(files: File[]) {
  if (files.some(file => !/\.(md|txt|markdown|pdf)$/i.test(file.name))) throw new Error("Choose Markdown, text or PDF files.");
  const isPdf = (file: File) => /\.pdf$/i.test(file.name);
  if (files.length > 12 || files.reduce((n, file) => n + file.size, 0) > 25 * 1024 * 1024)
    throw new Error("Choose up to 12 files totaling at most 25 MB.");
  if (files.filter(file => !isPdf(file)).reduce((n, file) => n + file.size, 0) > 48000)
    throw new Error("Attach at most 48 KB of Markdown or text.");
  const parts = [];
  const budget = Math.floor((turnLimit - 2400) / files.length);
  for (const file of files) {
    const content = isPdf(file) ? await readPdf(file, budget) : await file.text();
    parts.push(attachment(file.name, content));
  }
  return parts;
}
