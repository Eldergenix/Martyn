import { execFile } from "node:child_process";
import { mkdir, stat } from "node:fs/promises";
import { release } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

export async function buildDictation(dist, architecture = process.arch) {
  // SpeechAnalyzer first shipped in macOS 26 (Darwin 25).
  if (process.platform !== "darwin" || Number.parseInt(release()) < 25) return;
  const source = fileURLToPath(new URL("../native/nullwright/Dictation.swift", import.meta.url));
  const executable = join(dist, "electron-main", "nullwright-dictation");
  const built = await stat(executable).catch(() => null);
  if (built && built.mtimeMs >= (await stat(source)).mtimeMs) return;
  await mkdir(dirname(executable), { recursive: true });
  const arch = architecture === "arm64" ? "arm64" : "x86_64";
  await promisify(execFile)("/usr/bin/xcrun", ["swiftc", "-parse-as-library", "-target",
    arch + "-apple-macosx26.0", source, "-o", executable]);
}
