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
  async set(change: unknown): Promise<ChatSettings> {
    const next = { ...this.value, ...valid(change) };
    this.value = next;
    const body = JSON.stringify({ version: 1, ...next }, null, 2);
    const path = join(this.folder, fileName);
    this.writing = this.writing.catch(() => undefined).then(async () => {
      await mkdir(this.folder, { recursive: true });
      await writeFile(path + ".tmp", body, { mode: 0o600 });
      await rename(path + ".tmp", path);
    });
    await this.writing;
    return this.get();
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
  try { text = readFileSync(path, "utf8"); } catch { return { ...defaultChatSettings }; }
  try {
    const { version: _version, ...rest } = JSON.parse(text) as Record<string, unknown>;
    return { ...defaultChatSettings, ...valid(rest) };
  } catch { return { ...defaultChatSettings, privateMode: true, previewRequests: true }; }
}
