import { createHash, randomBytes } from "node:crypto";
import { mkdir, open, readdir, readFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";

import { canonicalLocalBridgeEnvelope, parseLocalBridgeEnvelope, parseLocalBridgeOperationResult,
  type LocalBridgeEnvelope, type LocalBridgeOperationResult } from "@praxa/sdk/contracts";

export interface LocalBridgeJournalEntry {
  version: 1;
  envelope: LocalBridgeEnvelope;
  intentHash: string;
  outcome: LocalBridgeOperationResult;
  updatedAt: string;
  delivered: boolean;
}

export function localBridgeIntentHash(envelope: LocalBridgeEnvelope): string {
  return createHash("sha256").update(canonicalLocalBridgeEnvelope(envelope)).digest("hex");
}

/** Persist the admission before running an effect. A recovered admission is never replayed. */
export class LocalBridgeJournal {
  private readonly entries = new Map<string, LocalBridgeJournalEntry>();
  private constructor(private readonly directory: string) {}

  static async open(stateDir: string): Promise<LocalBridgeJournal> {
    const journal = new LocalBridgeJournal(join(stateDir, "operations"));
    await mkdir(journal.directory, { recursive: true, mode: 0o700 });
    for (const filename of await readdir(journal.directory)) {
      if (!/^[a-f0-9]{64}\.json$/u.test(filename)) continue;
      // Corruption is a startup failure, never permission to repeat an unknown effect.
      const value = JSON.parse(await readFile(join(journal.directory, filename), "utf8")) as LocalBridgeJournalEntry;
      const envelope = parseLocalBridgeEnvelope(value.envelope);
      const outcome = parseLocalBridgeOperationResult(value.outcome);
      if (value.version !== 1 || value.intentHash !== localBridgeIntentHash(envelope) ||
        outcome.operationId !== envelope.operationId || filename !== journal.filename(envelope.operationId) ||
        typeof value.delivered !== "boolean") throw new Error("Local Bridge journal is invalid");
      const entry = { ...value, envelope, outcome };
      journal.entries.set(envelope.operationId, entry);
      if (["queued", "dispatched", "running"].includes(outcome.status)) {
        await journal.settle(envelope.operationId, { operationId: envelope.operationId, status: "outcome_unknown",
          error: { code: "INTERRUPTED", message: "The computer disconnected before the local operation outcome was recorded. Reconcile before attempting another operation." } });
      }
    }
    return journal;
  }

  get(operationId: string): LocalBridgeJournalEntry | undefined { return this.entries.get(operationId); }
  pendingResults(): LocalBridgeJournalEntry[] {
    return [...this.entries.values()].filter(entry => !entry.delivered && entry.outcome.status !== "running");
  }
  async begin(envelope: LocalBridgeEnvelope): Promise<LocalBridgeJournalEntry> {
    const existing = this.get(envelope.operationId);
    const intentHash = localBridgeIntentHash(envelope);
    if (existing) {
      if (existing.intentHash !== intentHash) throw new Error("Local Bridge operation ID conflicts with a different intent");
      return existing;
    }
    const entry: LocalBridgeJournalEntry = { version: 1, envelope, intentHash,
      outcome: { operationId: envelope.operationId, status: "running" }, updatedAt: new Date().toISOString(), delivered: false };
    await this.persist(entry);
    this.entries.set(envelope.operationId, entry);
    return entry;
  }
  async settle(operationId: string, outcome: LocalBridgeOperationResult): Promise<LocalBridgeJournalEntry> {
    const previous = this.get(operationId);
    if (!previous || outcome.operationId !== operationId) throw new Error("Local Bridge operation admission is missing");
    const parsed = parseLocalBridgeOperationResult(outcome);
    const entry = { ...previous, outcome: parsed, updatedAt: new Date().toISOString(), delivered: false };
    await this.persist(entry);
    this.entries.set(operationId, entry);
    return entry;
  }
  async markDelivered(operationId: string): Promise<void> {
    const previous = this.get(operationId);
    if (!previous) return;
    const entry = { ...previous, delivered: true };
    await this.persist(entry);
    this.entries.set(operationId, entry);
  }
  private filename(operationId: string): string { return `${createHash("sha256").update(operationId).digest("hex")}.json`; }
  private async persist(entry: LocalBridgeJournalEntry): Promise<void> {
    const target = join(this.directory, this.filename(entry.envelope.operationId));
    const temporary = `${target}.${randomBytes(8).toString("hex")}.part`;
    const handle = await open(temporary, "wx", 0o600);
    try { await handle.writeFile(JSON.stringify(entry)); await handle.sync(); }
    catch (error) { await handle.close().catch(() => {}); await unlink(temporary).catch(() => {}); throw error; }
    await handle.close();
    try {
      await rename(temporary, target);
      // fsync the directory ensures the admission rename reaches disk before effects.
      const directory = await open(this.directory, "r");
      try { await directory.sync(); } finally { await directory.close(); }
    } catch (error) {
      await unlink(temporary).catch(() => {});
      // Windows does not support fsync on directories. The file itself is synced.
      if (process.platform !== "win32" || !["EISDIR", "EPERM", "EINVAL", "EACCES"].includes(String((error as NodeJS.ErrnoException).code))) throw error;
    }
  }
}
