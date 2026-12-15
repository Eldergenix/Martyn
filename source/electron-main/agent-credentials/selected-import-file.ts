import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { extname } from "node:path";

export type NativeImportKind = "history" | "passwords" | "cookies";
const LIMITS = { history: 32 * 1024 * 1024, passwords: 5 * 1024 * 1024, cookies: 5 * 1024 * 1024 } as const;

/** The caller obtains this path only from a native file dialog, never from renderer arguments. */
export async function readNativeImportSelection(path: string, kind: NativeImportKind): Promise<string> {
  const extension = kind === "passwords" ? ".csv" : ".json";
  const description = kind === "passwords" ? "password CSV up to 5 MB" : kind === "cookies" ? "cookie JSON up to 5 MB" : "history JSON up to 32 MB";
  if (extname(path).toLowerCase() !== extension) throw new Error(kind === "passwords" ? "Select a password CSV export." : kind === "cookies" ? "Select a browser cookie JSON export." : "Select a Google Takeout or browser history JSON export. In Google Takeout, choose JSON as the export format.");
  try {
    const maximum = LIMITS[kind], info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink() || info.size <= 0 || info.size > maximum) throw new Error(`Select a regular ${description} file.`);
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const current = await file.stat();
      if (!current.isFile() || current.ino !== info.ino || current.dev !== info.dev || current.size !== info.size || current.mtimeMs !== info.mtimeMs || current.ctimeMs !== info.ctimeMs) throw new Error("The selected export changed. Select it again.");
      const bytes = await file.readFile();
      try {
        const after = await file.stat();
        if (bytes.length > maximum) throw new Error("The selected export exceeds the import size limit.");
        if (bytes.length !== current.size || after.size !== current.size || after.mtimeMs !== current.mtimeMs || after.ctimeMs !== current.ctimeMs) throw new Error("The selected export changed. Select it again.");
        return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } finally { bytes.fill(0); }
    } finally { await file.close(); }
  } catch (cause) {
    if (cause instanceof Error && ["The selected export changed. Select it again.", "The selected export exceeds the import size limit.", `Select a regular ${description} file.`].includes(cause.message)) throw cause;
    // Filesystem and decoding errors can include a user's path or export contents.
    throw new Error(`The selected ${kind === "passwords" ? "password CSV" : "JSON export"} could not be read. Select a regular UTF-8 ${description} file.`);
  }
}
