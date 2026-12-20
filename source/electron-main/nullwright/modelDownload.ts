import { createReadStream } from "node:fs";
import { open, rm, stat } from "node:fs/promises";
import { createHash } from "node:crypto";

type Download = {
  path: string; url: string; size: number; sha256: string; signal: AbortSignal;
  token?: string | undefined; progress?: (bytes: number) => void; verifying?: () => void;
};

/** The two trusted origins return signed storage URLs. Never forward Hub credentials across the redirect. */
async function request(asset: Download, offset: number, signal: AbortSignal) {
  const range = offset ? { Range: "bytes=" + offset + "-" } : {};
  const hub = new URL(asset.url).origin === "https://huggingface.co";
  const response = await fetch(asset.url, { headers: { ...range, ...(hub && asset.token && { Authorization: "Bearer " + asset.token }) },
    signal, redirect: "manual" });
  if (![301, 302, 303, 307, 308].includes(response.status)) return response;
  const location = URL.parse(response.headers.get("location") ?? "", asset.url);
  await response.body?.cancel();
  if (!location || location.protocol !== "https:" || location.port || location.username || location.password ||
      !(hub ? location.hostname === "huggingface.co" || location.hostname.endsWith(".hf.co") || location.hostname.endsWith(".huggingface.co")
        : location.hostname === "release-assets.githubusercontent.com"))
    throw new Error("Unexpected download location.");
  return fetch(location, { headers: range, signal, redirect: "error" });
}

/** Retry dropped connections from the last written byte. The size and checksum are pinned before any request. */
export async function downloadVerified(asset: Download) {
  const { path, size, signal } = asset;
  let offset = (await stat(path).catch(() => undefined))?.size ?? 0;
  if (offset > size) { await rm(path); offset = 0; }
  const handle = await open(path, "a", 0o600);
  // A long transfer can make useful progress across many reconnects. Bound retries both
  // for a stalled connection and for the whole file, even if a server keeps restarting at zero.
  let last = 0, failures = 0, remaining = 4 + Math.ceil(size / 2 ** 20);
  try {
    while (offset < size) {
      signal.throwIfAborted();
      const before = offset;
      const stalled = new AbortController();
      const timer = setTimeout(() => stalled.abort(), 60000);
      try {
        const response = await request(asset, offset, AbortSignal.any([signal, stalled.signal]));
        if (!response.ok || !response.body) throw new Error("Download failed (HTTP " + response.status + "). Check access and try again.");
        if (response.status === 206 && response.headers.get("content-range") !== "bytes " + offset + "-" + (size - 1) + "/" + size) {
          await response.body.cancel();
          throw new Error("Could not safely resume this download.");
        }
        if (response.status === 200 && offset) { await handle.truncate(0); offset = 0; }
        for await (const chunk of response.body) {
          timer.refresh();
          if (offset + chunk.length > size) throw new Error("Download exceeds the published size.");
          await handle.writeFile(chunk);
          offset += chunk.length;
          if (Date.now() - last >= 300) { asset.progress?.(offset); last = Date.now(); }
        }
        if (offset !== size) throw new TypeError("Incomplete download.");
      } catch (error) {
        if (signal.aborted || (!(error instanceof TypeError) && !stalled.signal.aborted)) throw error;
        failures = offset > before ? 0 : failures + 1;
        if (failures >= 4 || --remaining === 0) throw new Error("Connection interrupted. Install again to resume.");
      } finally { clearTimeout(timer); }
    }
  } finally { await handle.close(); }

  asset.verifying?.();
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path, { signal })) hash.update(chunk);
  if (hash.digest("hex") !== asset.sha256) {
    await rm(path, { force: true });
    throw new Error("The download did not match the published checksum. Install again to retry.");
  }
}
