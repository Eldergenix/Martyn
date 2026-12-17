import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdtemp, rm, rmdir } from "node:fs/promises";
import { join } from "node:path";
import type { DownloadItem, Session } from "electron";

const repo = "Eldergenix/Martyn";
const latest = "https://api.github.com/repos/" + repo + "/releases/latest";
const versionPattern = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;
type Installer = { version: string; url: string; name: string; size: number; digest: string };

export function installerFor(platform: string, arch: string, appImage: boolean) {
  if (platform === "darwin" && (arch === "arm64" || arch === "x64")) return "Martyn-macOS-" + arch + ".dmg";
  if (arch !== "x64") return;
  if (platform === "win32") return "Martyn-Windows-x64.exe";
  if (platform === "linux") return "Martyn-Linux-x64." + (appImage ? "AppImage" : "deb");
}

export function selectInstaller(release: unknown, current: string, name: string): Installer | undefined {
  if (!release || typeof release !== "object" || !versionPattern.test(current)) return;
  const { tag_name: tag, draft, prerelease, assets } = release as Record<string, unknown>;
  if (draft !== false || prerelease !== false || typeof tag !== "string" || !tag.startsWith("v") || !Array.isArray(assets)) return;
  const version = tag.slice(1);
  if (!versionPattern.test(version)) return;
  const before = current.split(".").map(Number);
  const difference = version.split(".").map((v, i) => Number(v) - before[i]!).find(n => n !== 0);
  if (!difference || difference < 0) return;
  // Derive the exact repository and path locally. No renderer-supplied URL or filename.
  const url = "https://github.com/" + repo + "/releases/download/" + tag + "/" + name;
  const asset = assets.find(a => a?.name === name && a.state === "uploaded" && a.browser_download_url === url);
  if (!asset || !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > 1024 ** 3 ||
      typeof asset.digest !== "string" || !/^sha256:[a-f0-9]{64}$/.test(asset.digest)) return;
  return { version, name, url, size: asset.size, digest: asset.digest };
}

async function verify(path: string, update: Installer) {
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of createReadStream(path)) {
    size += chunk.length;
    hash.update(chunk);
  }
  return size === update.size && "sha256:" + hash.digest("hex") === update.digest;
}

type Options = {
  current: string; name: string; downloads: string; session: Session;
  progress: (percent: number) => void;
  present: (file: string) => Promise<void>;
};

export function desktopUpdates(options: Options) {
  let lastCheck = 0;
  let checking: Promise<string | undefined> | undefined;
  let available: Installer | undefined;
  let saved: { digest: string; path: string } | undefined;
  let active: Promise<void> | undefined;

  async function lookup() {
    const response = await fetch(latest, { redirect: "error", signal: AbortSignal.timeout(12000),
      headers: { Accept: "application/vnd.github+json", "User-Agent": "Martyn-Desktop" } });
    if (!response.ok) throw new Error("Release check unavailable");
    available = selectInstaller(await response.json(), options.current, options.name);
    return available?.version;
  }

  // The dedicated session owns only this user-initiated installer transfer.
  // Reject unsolicited or late downloads, including a redirect to another site.
  let pending: { url: string; fail: () => void; start: (item: DownloadItem) => void } | undefined;
  options.session.on("will-download", (event, item) => {
    const chain = item.getURLChain();
    if (!pending || chain[0] !== pending.url || !chain.every(url => {
      const origin = URL.parse(url)?.origin;
      return origin === "https://github.com" || origin === "https://release-assets.githubusercontent.com";
    })) {
      event.preventDefault();
      pending?.fail();
      pending = undefined;
      return;
    }
    const { start } = pending;
    pending = undefined;
    start(item);
  });

  async function transfer(update: Installer) {
    const dir = await mkdtemp(join(options.downloads, "Martyn-" + update.version + "-"));
    const path = join(dir, update.name);
    try {
      await new Promise<void>((resolve, reject) => {
        let item: DownloadItem | undefined;
        function timeout() {
          pending = undefined;
          item?.cancel();
          reject(new Error("Update timed out"));
        }
        let timer = setTimeout(timeout, 30_000);
        pending = { url: update.url, fail: () => {
          clearTimeout(timer);
          reject(new Error("Unexpected download location"));
        }, start: download => {
          clearTimeout(timer);
          timer = setTimeout(timeout, 15 * 60_000);
          item = download;
          download.setSavePath(path);
          download.on("updated", (_, state) => {
            const bytes = download.getReceivedBytes();
            if (state === "interrupted" || bytes > update.size) { download.cancel(); return; }
            options.progress(Math.min(99, Math.floor(bytes / update.size * 100)));
          });
          download.once("done", (_, state) => {
            clearTimeout(timer);
            if (state === "completed") resolve();
            else reject(new Error("Update interrupted"));
          });
        } };
        try { options.session.downloadURL(update.url); }
        catch (err) { clearTimeout(timer); pending = undefined; reject(err); }
      });
      if (!await verify(path, update)) throw new Error("Installer verification failed");
      return path;
    } catch (err) {
      await rm(path, { force: true }).catch(() => {});
      await rmdir(dir).catch(() => {});
      throw err;
    }
  }

  async function install(version: string) {
    const update = available;
    if (!update || update.version !== version) throw new Error("Update no longer available");
    if (!saved || saved.digest !== update.digest || !await verify(saved.path, update).catch(() => false)) {
      saved = { digest: update.digest, path: await transfer(update) };
    }
    options.progress(100);
    await options.present(saved.path);
  }

  return {
    check() {
      if (checking) return checking;
      if (active || Date.now() - lastCheck < 5 * 60_000) return available?.version;
      lastCheck = Date.now();
      checking = lookup().catch(() => available?.version).finally(() => { checking = undefined; });
      return checking;
    },
    install(version: string) {
      active ??= install(version).finally(() => { active = undefined; });
      return active;
    },
  };
}
