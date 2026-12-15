import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { chmod, mkdir, open, unlink } from "node:fs/promises";
import path from "node:path";

export interface WorkspacePublicationJournal {
  has(key: string): Promise<boolean>;
  add(key: string): Promise<void>;
  delete(key: string): Promise<void>;
}

/** A pending marker is written before creation. It contains no page or account text. */
export function createWorkspacePublicationJournal(dataDir: string): WorkspacePublicationJournal {
  if (typeof dataDir !== "string" || !path.isAbsolute(dataDir)) throw new Error("A trusted local data directory is required for shared pages.");
  const directory = path.join(dataDir, "spaces-publication-attempts");
  const filename = (key: string) => path.join(directory, `${createHash("sha256").update(key).digest("hex")}.pending`);
  return {
    async has(key) {
      let file;
      try { file = await open(filename(key), constants.O_RDONLY | constants.O_NOFOLLOW); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
      try {
        if (!(await file.stat()).isFile()) throw new Error("The pending publication record cannot be read safely.");
        return true;
      } finally { await file.close(); }
    },
    async add(key) {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await chmod(directory, 0o700);
      let file;
      let created = false;
      try {
        file = await open(filename(key), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
        created = true;
        await file.writeFile("pending\n", "utf8");
        await file.sync();
        await file.close();
        file = undefined;
      } catch (error) {
        await file?.close().catch(() => undefined);
        // No provider request has been sent if this local preparation fails.
        if (created) await unlink(filename(key)).catch(() => undefined);
        if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error("The previous document creation is unconfirmed. Refresh later to locate its page marker; it will not be created again.");
        throw error;
      }
    },
    async delete(key) {
      try { await unlink(filename(key)); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    },
  };
}
