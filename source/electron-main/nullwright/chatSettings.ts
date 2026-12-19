import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { defaultChatSettings, localEfforts, type ChatSettings } from "../../shared/chatSettings.js";

const fileName = "chat-settings.json";

/**
 * Private mode, request preview and local reasoning effort, kept in the profile. A missing file means the defaults.
 * A damaged one turns Private mode and request preview on, so an unreadable file never lets a prompt leave quietly.
 */
export class ChatSettingsStore {
  private value: ChatSettings;
  private writing: Promise<unknown> = Promise.resolve();
  constructor(private readonly folder: string) { this.value = load(join(folder, fileName)); }
  get(): ChatSettings { return { ...this.value }; }
  /** Changes take effect only once saved, one at a time, so a failed write never leaves Martyn on settings the window doesn't show. */
  async set(change: unknown): Promise<ChatSettings> {
    const patch = valid(change);
    const path = join(this.folder, fileName);
    const saving = this.writing.catch(() => undefined).then(async () => {
      const next = { ...this.value, ...patch };
      await mkdir(this.folder, { recursive: true });
      await writeFile(path + ".tmp", JSON.stringify({ version: 1, ...next }, null, 2), { mode: 0o600 });
      await rename(path + ".tmp", path);
      this.value = next;
      return this.get();
    });
    this.writing = saving;
    return saving;
  }
}

function valid(change: unknown): Partial<ChatSettings> {
  if (!change || typeof change !== "object") throw new Error("Invalid setting.");
  const raw = change as Record<string, unknown>, out: Partial<ChatSettings> = {};
  for (const key of Object.keys(raw)) {
    if (key === "privateMode" || key === "previewRequests") {
      if (typeof raw[key] !== "boolean") throw new Error("Invalid setting.");
      out[key] = raw[key];
    } else if (key === "localEffort") {
      if (!localEfforts.includes(raw[key] as never)) throw new Error("Invalid setting.");
      out.localEffort = raw[key] as ChatSettings["localEffort"];
    } else throw new Error("Invalid setting.");
  }
  return out;
}

function load(path: string): ChatSettings {
  let text: string;
  try { text = readFileSync(path, "utf8"); }
  catch (err) {
    // Only a missing file means the defaults. One that can't be read gets the same protection as a damaged one.
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { ...defaultChatSettings };
    return { ...defaultChatSettings, privateMode: true, previewRequests: true };
  }
  try {
    const { version: _version, ...rest } = JSON.parse(text) as Record<string, unknown>;
    return { ...defaultChatSettings, ...valid(rest) };
  } catch { return { ...defaultChatSettings, privateMode: true, previewRequests: true }; }
}
