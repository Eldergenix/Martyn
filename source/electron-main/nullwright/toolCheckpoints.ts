import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** One finished tool round: the model's tool calls and every tool result it got back. */
export type SavedRound = { assistant: Record<string, unknown>; tools: Record<string, unknown>[] };

/** Saves a reply's finished tool rounds so a failed or stopped reply can continue without running them again. */
export type ToolCheckpoint = {
  load(): Promise<SavedRound[]>;
  save(rounds: SavedRound[]): Promise<void>;
  clear(): Promise<void>;
};

const version = 1;
/** Saved tool results go stale. A day later the reply starts over. */
export const checkpointLifetime = 24 * 60 * 60 * 1000;
/** Larger checkpoints are not written, and an older one is removed so it isn't resumed; the reply still runs. */
const maxBytes = 8_000_000;
/** Saved rounds across every resume of one reply. */
export const maxRounds = 400;
const digest = (text: string) => createHash("sha256").update(text).digest("hex");

function rounds(value: unknown): SavedRound[] | undefined {
  if (!Array.isArray(value) || value.length > maxRounds) return;
  const out: SavedRound[] = [];
  for (const round of value) {
    const assistant = round?.assistant, tools = round?.tools;
    if (!assistant || typeof assistant !== "object" || assistant.role !== "assistant" || !Array.isArray(assistant.tool_calls) ||
        !Array.isArray(tools) || tools.length !== assistant.tool_calls.length) return;
    const ids = assistant.tool_calls.map((call: { id?: unknown }) => call?.id);
    if (!tools.every((tool, i) => tool?.role === "tool" && tool.tool_call_id === ids[i] && typeof tool.content === "string")) return;
    out.push({ assistant, tools });
  }
  return out;
}

/**
 * Tool checkpoints on disk, one file per reply. A file names its reply by a hash of the request ID
 * and only applies to the same model and the same latest message. Files are readable only by the
 * user, because tool results can hold scan output.
 */
export class ToolCheckpoints {
  constructor(private readonly folder: string, private readonly now: () => number = Date.now) {}

  private file(requestId: string) { return join(this.folder, digest(requestId) + ".json"); }

  private async read(requestId: string, model: string, prompt?: string) {
    let data: Record<string, unknown>;
    try { data = JSON.parse(await readFile(this.file(requestId), "utf8")); }
    catch { return; }
    const savedAt = data.savedAt;
    if (data.version !== version || data.model !== model || typeof savedAt !== "number" ||
        this.now() - savedAt > checkpointLifetime || (prompt !== undefined && data.prompt !== digest(prompt))) return;
    return rounds(data.rounds);
  }

  /** How many tool rounds a failed or stopped reply can resume from for this model. 0 when none apply. */
  async count(requestId: string, model: string) {
    if (typeof requestId !== "string" || typeof model !== "string") return 0;
    return (await this.read(requestId, model))?.length ?? 0;
  }

  for(requestId: string, model: string, prompt: string): ToolCheckpoint {
    const file = this.file(requestId);
    return {
      load: async () => await this.read(requestId, model, prompt) ?? [],
      save: async saved => {
        const text = JSON.stringify({ version, model, prompt: digest(prompt), savedAt: this.now(), rounds: saved });
        if (text.length > maxBytes || saved.length > maxRounds) {
          await rm(file, { force: true });
          throw new Error("This reply's tool rounds are too large to save.");
        }
        await mkdir(this.folder, { recursive: true, mode: 0o700 });
        await writeFile(file + ".tmp", text, { mode: 0o600 });
        await rename(file + ".tmp", file);
      },
      clear: () => rm(file, { force: true }),
    };
  }

  /** Deletes checkpoints older than a day. Returns how many were removed. */
  async prune() {
    let names: string[];
    try { names = await readdir(this.folder); } catch { return 0; }
    let removed = 0;
    for (const name of names) {
      if (!/^[0-9a-f]{64}\.json(\.tmp)?$/.test(name)) continue;
      const path = join(this.folder, name);
      const info = await stat(path).catch(() => undefined);
      if (info && this.now() - info.mtimeMs > checkpointLifetime) { await rm(path, { force: true }); removed++; }
    }
    return removed;
  }
}
