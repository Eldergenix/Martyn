import { execFile } from "node:child_process";
import { existsSync } from "node:fs";

// Use only an installed system reader, never an executable from the project or
// PATH. Pass the bytes authorized by read_file, not a path to reopen.
export function readPdf(bytes: Buffer, signal?: AbortSignal) {
  const reader = process.platform !== "win32" &&
    ["/usr/bin/pdftotext", "/opt/homebrew/bin/pdftotext", "/usr/local/bin/pdftotext"].find(path => existsSync(path));
  if (!reader) throw new Error("No system PDF text reader. Attach the PDF in the composer to extract its text locally.");
  signal?.throwIfAborted();
  return new Promise<string>((resolve, reject) => {
    const child = execFile(reader, ["-q", "-enc", "UTF-8", "-", "-"],
      { signal, cwd: "/", timeout: 15000, maxBuffer: 2 * 1024 * 1024, env: { LANG: "C" } },
      (error, output) => {
        if (error) return reject(new Error("Could not extract PDF text within 15 seconds and 2 MB. Attach an unlocked PDF excerpt instead."));
        if (!output.trim()) return reject(new Error("No selectable text found in this PDF."));
        const pages = output.split("\f");
        if (!pages.at(-1)?.trim()) pages.pop();
        resolve(pages.map((page, i) => "[Page " + (i + 1) + "]\n" + page.trim()).join("\n"));
      });
    // A rejected or cancelled document may close the pipe before the write finishes.
    child.stdin?.on("error", () => {}).end(bytes);
  });
}
