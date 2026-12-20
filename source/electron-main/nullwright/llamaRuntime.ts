import { execFile } from "node:child_process";
import { downloadVerified } from "./modelDownload.js";
import { lstat, mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

// Pin the whole distribution, including the libraries loaded by llama-server.
// https://github.com/ggml-org/llama.cpp/attestations/83760301
const tag = "b13489";
const folder = "llama-" + tag;
type Archive = { suffix: string; size: number; sha256: string };
const archives: Record<string, Archive> = {
  "darwin-arm64": { suffix: "macos-arm64.tar.gz", size: 17850223, sha256: "c0693550a7d4fb29dea809dbc8ff76a7b3ea582229b7c1f16d79e354eead0649" },
  "linux-arm64": { suffix: "ubuntu-arm64.tar.gz", size: 20201909, sha256: "d1112d37e5e2d39cfd388bf035539dbcb1289a05ab3c79e144a7edcadf8876df" },
  "linux-x64": { suffix: "ubuntu-x64.tar.gz", size: 24789708, sha256: "80644bc12ebec962006cc863ffa85656ea457238023c82dc5a9a810970e72584" },
  "win32-arm64": { suffix: "win-cpu-arm64.zip", size: 15528206, sha256: "13ae617297a808b94361c0878f76c542adebdfa22db366c0f30ee29c3192d215" },
  "win32-x64": { suffix: "win-cpu-x64.zip", size: 27699450, sha256: "1ab2ff207bf1edd28c5703a7a006075deb8a50667a0bc90b6472772863bfa8a2" },
};

export function runtimeSupported(platform: string, arch: string): boolean {
  return Object.hasOwn(archives, platform + "-" + arch);
}

const windows = process.platform === "win32";
export function runtimePath(root: string): string {
  return join(root, folder, windows ? "llama-server.exe" : "llama-server");
}

/** Only publish a complete, verified runtime. A stopped install leaves no partial server for discovery. */
export async function ensureRuntime(root: string, signal: AbortSignal, progress?: (bytes: number, total: number) => void): Promise<void> {
  signal.throwIfAborted();
  const archive = archives[process.platform + "-" + process.arch];
  if (!archive) throw new Error("Install llama-server on this computer to use GGUF models.");
  if (await lstat(runtimePath(root)).then(info => info.isFile(), () => false)) return;
  await mkdir(root, { recursive: true, mode: 0o700 });
  const temp = await mkdtemp(join(root, ".llama-"));
  try {
    const file = join(root, archive.sha256 + ".part");
    const url = "https://github.com/ggml-org/llama.cpp/releases/download/" + tag + "/" + folder + "-bin-" + archive.suffix;
    await downloadVerified({ ...archive, path: file, url, signal: AbortSignal.any([signal, AbortSignal.timeout(15 * 60000)]),
      progress: bytes => progress?.(bytes, archive.size) });
    // Windows ships bsdtar and a flat zip. The other archives include the versioned directory.
    const tar = windows ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "/usr/bin/tar";
    const dest = windows ? join(temp, folder) : temp;
    if (windows) await mkdir(dest);
    await promisify(execFile)(tar, ["-xf", file, "-C", dest], { signal, timeout: 60000, windowsHide: true });
    if (!(await lstat(runtimePath(temp))).isFile()) throw new Error("The llama.cpp archive is missing llama-server.");
    signal.throwIfAborted();
    await rename(join(temp, folder), join(root, folder));
    await rm(file, { force: true });
  } finally { await rm(temp, { recursive: true, force: true, maxRetries: 3 }); }
}
