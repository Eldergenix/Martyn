import { createHash, randomUUID } from "node:crypto";
import * as nodeFs from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { basename, join, relative, resolve, sep } from "node:path";

interface RuntimePaths { readonly executable: string; readonly appDirectory?: string }

function enclosingMacApp(executable: string): string {
  const path = resolve(executable), marker = `.app${sep}Contents${sep}MacOS${sep}`;
  const index = path.lastIndexOf(marker);
  if (index < 0 || path.slice(index + marker.length).includes(sep)) throw new Error("The background runtime is not a macOS application executable.");
  return path.slice(0, index + 4);
}
function within(path: string, directory: string): boolean {
  const remainder = relative(resolve(directory), resolve(path));
  return remainder === "" || (!remainder.startsWith(`..${sep}`) && remainder !== ".." && !remainder.startsWith(sep));
}

/** launchd cannot spawn an executable in TCC-protected Downloads. Stage code only. */
export async function stageBackgroundAutomationRuntime(options: RuntimePaths & {
  readonly serviceName: string;
  readonly forbiddenPaths: readonly string[];
  readonly platform?: NodeJS.Platform;
  readonly homeDir?: string;
}): Promise<RuntimePaths> {
  const platform = options.platform ?? process.platform, home = options.homeDir ?? homedir();
  if (platform !== "darwin" || !["Downloads", "Documents", "Desktop"].some(directory => within(options.executable, join(home, directory)))) {
    return { executable: options.executable, ...(options.appDirectory == null ? {} : { appDirectory: options.appDirectory }) };
  }
  // Electron's patched fs treats .asar files as virtual directories. Runtime
  // staging must copy the signed bundle's archive bytes without traversing them.
  const { cp, mkdir, readFile, rename, rm, stat, writeFile } = process.versions.electron == null
    ? nodeFs
    : (createRequire(typeof __filename === "string" ? __filename : import.meta.url)("original-fs") as { promises: typeof nodeFs }).promises;
  const runtimeApp = enclosingMacApp(options.executable);
  const mainPath = options.appDirectory == null ? join(runtimeApp, "Contents", "Resources", "app.asar") : join(options.appDirectory, "dist", "electron-main", "main.cjs");
  const main = await readFile(mainPath);
  const executableStat = await stat(options.executable);
  const version = createHash("sha256").update(main).update(options.executable).update(String(executableStat.size)).update(String(executableStat.mtimeMs)).digest("hex").slice(0, 24);
  const serviceRoot = join(home, "Library", "Application Support", "Praxa", "BackgroundRuntime", options.serviceName);
  const generation = join(serviceRoot, version), temporary = `${generation}.${process.pid}.${randomUUID()}.tmp`;
  const paths = (root: string): RuntimePaths => ({ executable: join(root, basename(runtimeApp), "Contents", "MacOS", basename(options.executable)), ...(options.appDirectory == null ? {} : { appDirectory: join(root, "app") }) });
  try {
    await stat(join(generation, "code-ready.json"));
    const ready = paths(generation);
    await stat(ready.executable);
    if (ready.appDirectory != null) await stat(join(ready.appDirectory, "dist", "electron-main", "main.cjs"));
    return ready;
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  const forbidden = options.forbiddenPaths.map(path => resolve(path));
  const filter = (source: string): boolean => {
    if (forbidden.some(path => within(source, path))) throw new Error("Background runtime staging cannot copy account profiles or credential files.");
    return true;
  };
  await mkdir(serviceRoot, { recursive: true, mode: 0o700 });
  await mkdir(temporary, { mode: 0o700 });
  try {
    await cp(runtimeApp, join(temporary, basename(runtimeApp)), { recursive: true, filter, verbatimSymlinks: true, preserveTimestamps: true });
    if (options.appDirectory != null) await cp(options.appDirectory, join(temporary, "app"), { recursive: true, filter, verbatimSymlinks: true, preserveTimestamps: true });
    // Only code enters this directory. The service continues reading its original
    // encrypted account vault, settings, gateway token and key-file path.
    await writeFile(join(temporary, "code-ready.json"), JSON.stringify({ schemaVersion: 1, version }), { mode: 0o600 });
    await rename(temporary, generation);
    return paths(generation);
  } catch (error) { await rm(temporary, { recursive: true, force: true }); throw error; }
}
