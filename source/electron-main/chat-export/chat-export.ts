import { open, rename, rm } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { randomUUID } from "node:crypto";

const MAX_EXPORT_BYTES = 128 * 1024 * 1024;
export interface ChatExportSavePorts {
  getAccountKey(): string | null;
  choosePath(options: { title: string; defaultPath: string; filters: { name: string; extensions: string[] }[] }): Promise<{ canceled: boolean; filePath?: string }>;
}

/** The destination always comes from the native Save dialog, never the renderer. */
export function createChatExportService(ports: ChatExportSavePorts) {
  let saving = false;
  return {
    async dispatch(action: string, value?: unknown): Promise<{ saved: boolean; filename?: string }> {
      if (action !== "save" || value == null || typeof value !== "object") throw new Error("Invalid chat export request.");
      const request = value as Record<string, unknown>;
      if ((request.format !== "markdown" && request.format !== "json") || typeof request.filename !== "string" || typeof request.content !== "string") throw new Error("Choose Markdown or JSON for the export.");
      const extension = request.format === "markdown" ? ".md" : ".json";
      if (request.filename !== basename(request.filename) || /[\\/\u0000-\u001f]/.test(request.filename) || extname(request.filename) !== extension) throw new Error("Invalid chat export filename.");
      if (request.content.length > MAX_EXPORT_BYTES) throw new Error("The export exceeds 128 MB. No file was saved.");
      const bytes = Buffer.from(request.content, "utf8");
      if (bytes.length === 0 || bytes.length > MAX_EXPORT_BYTES) throw new Error("The export must be between 1 byte and 128 MB. No file was saved.");
      if (saving) throw new Error("Finish the current Save dialog first.");
      saving = true;
      const accountKey = ports.getAccountKey();
      let temporary: string | null = null;
      try {
        const selected = await ports.choosePath({ title: "Export chat", defaultPath: request.filename, filters: [{ name: request.format === "markdown" ? "Markdown" : "JSON", extensions: [extension.slice(1)] }] });
        if (selected.canceled || !selected.filePath) return { saved: false };
        if (ports.getAccountKey() !== accountKey) throw new Error("The account changed during export. No file was saved.");
        // Write beside the destination before replacing it so errors never leave a partial export.
        temporary = join(dirname(selected.filePath), `.praxa-export-${randomUUID()}.tmp`);
        const file = await open(temporary, "wx", 0o600);
        try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
        if (ports.getAccountKey() !== accountKey) throw new Error("The account changed during export. No file was saved.");
        await rename(temporary, selected.filePath);
        temporary = null;
        return { saved: true, filename: basename(selected.filePath) };
      } finally {
        saving = false;
        if (temporary != null) await rm(temporary, { force: true }).catch(() => {});
      }
    },
  };
}
