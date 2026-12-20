import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";

/** File-backed writer locks are released by the OS even after a crash. Each resource
 * has its own lock, so a long model call never holds the queue or memory database. */
export function agentLock(home: string, name: string, message: string) {
  const dir = join(home, ".ide-agent", "locks");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dir, createHash("sha256").update(name).digest("hex") + ".sqlite"));
  try { db.exec("BEGIN IMMEDIATE"); }
  catch (error) {
    db.close();
    if ((error as { errcode?: number }).errcode === 5) throw new Error(message);
    throw error;
  }
  return () => db.close();
}
