// Copies this platform's agent-desktop executable (and its helper) from the
// npm package into the app, after checking each file against its published
// SHA-256. Agents use it for computer use; see desktopControl.ts.
import { createHash } from "node:crypto";
import { chmod, copyFile, mkdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);

export async function copyAgentDesktop(dist, arch = process.arch) {
  let root;
  try { root = dirname(require.resolve("agent-desktop/package.json")); }
  catch { console.warn("agent-desktop is not installed; desktop tools are off."); return; }
  const { resolve, helperNames } = require(join(root, "lib/platform.js"));
  const entry = resolve(process.platform, arch);
  if (!entry) { console.warn("agent-desktop does not support this platform; desktop tools are off."); return; }
  const suffix = `-${process.platform}-${arch}`;
  const files = [[entry.binaryName, entry.entries[0]], ...helperNames(entry).map(name => [name + suffix, name])];
  const target = join(dist, "electron-main", "agent-desktop");
  await mkdir(target, { recursive: true });
  for (const [source, name] of files) {
    const from = join(root, "bin", source);
    if (!existsSync(from)) throw new Error(`agent-desktop is missing ${source}.`);
    const expected = (await readFile(from + ".sha256", "utf8")).trim().split(/\s+/)[0];
    const actual = createHash("sha256").update(await readFile(from)).digest("hex");
    if (actual !== expected) throw new Error(`agent-desktop ${source} does not match its published checksum.`);
    await copyFile(from, join(target, name));
    await chmod(join(target, name), 0o755);
  }
}
