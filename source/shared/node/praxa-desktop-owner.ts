import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { SandSettingsStore } from "./settings/sand-settings-store.js";

/** Capture legacy ownership before sign-in can replace the settings account scope. */
export function preserveLegacyDesktopOwner(settings: SandSettingsStore): void {
  const dataDir = dirname(settings.settingsPath);
  const target = join(dataDir, "praxa-legacy-desktop-owner.json");
  if (existsSync(target) || !["local-docker-vm.json", "inference-router-transcript.json"].some(name => existsSync(join(dataDir, name)))) return;
  writeFileSync(target, JSON.stringify({ version: 1, accountScope: settings.getMcpCustomInstructionsAccountScope() ?? null }),
    { encoding: "utf8", flag: "wx", mode: 0o600 });
}

export function assertLegacyDesktopOwner(dataDir: string, accountScope: string): void {
  const raw = JSON.parse(readFileSync(join(dataDir, "praxa-legacy-desktop-owner.json"), "utf8")) as Record<string, unknown>;
  if (raw.version !== 1 || !accountScope || raw.accountScope !== accountScope) {
    throw new Error("Existing desktop data belongs to another account or has no verified owner. It has been retained locally.");
  }
}
