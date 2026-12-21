import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { openPackageBox, maxSandboxArchive } from "./agentSandbox.js";
import { executable, packageId, packageSpec, sourceText, version, type PackageSpec } from "./extensionSources.js";
import { publicEndpoint, type McpCredential } from "./extensions.js";

const hash = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
export const argumentsList = z.array(z.string().max(2048).regex(/^[^\0]*$/)).max(64);
const manifest = z.object({ version, bins: z.array(executable).min(1).max(50) });
const installed = z.object({ spec: packageSpec, bins: manifest.shape.bins, archive: z.string().regex(/^[a-f0-9]{64}$/) });
const saved = z.object({
  source: sourceText, mcp: z.boolean(), target: z.union([installed, z.object({ endpoint: z.string().max(1024) })]),
  executable: executable.optional(), args: argumentsList.optional(), network: z.boolean().optional(),
});
export type Installed = z.infer<typeof installed>;
export type SavedExtension = z.infer<typeof saved>;

// Never transfer an approved environment key to a different package build or executable.
export function localServer(pkg: Installed, bin: string) {
  const label = packageId(pkg.spec) + " · " + bin;
  return { endpoint: "local:" + hash(JSON.stringify([label, pkg.archive])), label };
}

function names(entry: SavedExtension) {
  const { target } = entry;
  if ("endpoint" in target) return [target.endpoint];
  const { spec } = target;
  return [spec.name, spec.registry + ":" + spec.name, packageId(spec), spec.name + "@" + spec.version];
}

async function bounded(path: string, cap: number) {
  const info = await lstat(path);
  if (!info.isFile() || info.nlink !== 1 || info.size > cap || await realpath(path) !== path)
    throw new Error("Invalid extension cache entry.");
  return readFile(path);
}

/** Package bytes remain opaque on the host. Only a fresh, empty guest unpacks them. */
export class ExtensionStore {
  private readonly dir: string;
  constructor(home: string) { this.dir = join(home, ".ide-agent", "extensions"); }

  private async *entries(mcp: boolean) {
    const files = await readdir(this.dir).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== "ENOENT") throw err;
      return [];
    });
    for (const file of files) {
      if (!/^[a-f0-9]{64}\.json$/.test(file)) continue;
      const raw = await bounded(join(this.dir, file), 16384);
      const entry = saved.parse(JSON.parse(raw.toString("utf8")));
      if (entry.mcp !== mcp) continue;
      if ("endpoint" in entry.target) publicEndpoint(entry.target.endpoint);
      yield entry;
    }
  }

  async localServers() {
    const rows = new Map<string, ReturnType<typeof localServer>>();
    for await (const { target } of this.entries(true)) {
      if ("endpoint" in target) continue;
      for (const bin of target.bins) {
        const server = localServer(target, bin);
        rows.set(server.endpoint, server);
      }
    }
    return [...rows.values()];
  }

  async find(source: string, mcp: boolean) {
    const aliases: SavedExtension[] = [];
    for await (const entry of this.entries(mcp)) {
      if (entry.source === source) return entry;
      if (names(entry).includes(source)) aliases.push(entry);
    }
    if (aliases.length > 1) throw new Error("Several installations match. Specify the original source or pinned package version.");
    return aliases[0];
  }

  private async put(file: string, data: Buffer | string) {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    if (await realpath(this.dir) !== this.dir) throw new Error("The extension directory changed.");
    const temp = join(this.dir, "." + randomUUID());
    try {
      await writeFile(temp, data, { flag: "wx", mode: 0o600 });
      await rename(temp, join(this.dir, file));
    } finally { await rm(temp, { force: true }); }
  }

  async save(entry: SavedExtension) {
    const data = JSON.stringify(saved.parse(entry));
    if (Buffer.byteLength(data) > 16384) throw new Error("Extension configuration is too long.");
    await this.put(hash(JSON.stringify([entry.mcp, entry.source])) + ".json", data);
  }

  async install(spec: PackageSpec, signal: AbortSignal): Promise<Installed> {
    const npm = spec.registry === "npm";
    const box = await openPackageBox(spec.registry, true, signal);
    try {
      let metadata: Buffer;
      if (npm) {
        await box.checked(["npm", "install", "--prefix", "/work", "--omit=dev", "--ignore-scripts", "--no-audit",
          "--no-fund", "--no-package-lock", "--cache=/work/.cache", "--fetch-retries=1", "--",
          spec.name + "@" + (spec.version ?? "latest")]);
        metadata = await box.checked(["node", "-e",
          'const p=JSON.parse(require("node:fs").readFileSync("node_modules/"+process.argv[1]+"/package.json"));' +
          'console.log(JSON.stringify({version:p.version,bins:typeof p.bin==="string"?[p.name.split("/").pop()]:Object.keys(p.bin||{})}))',
          spec.name]);
      } else {
        await box.checked(["python3", "-I", "-m", "venv", "/work/venv"]);
        await box.checked(["/work/venv/bin/python", "-I", "-m", "pip", "--isolated", "--disable-pip-version-check",
          "install", "--no-cache-dir", "--no-compile", "--only-binary=:all:", spec.name + (spec.version ? "==" + spec.version : "")]);
        // Some wheels (e.g. Ruff) install a binary directly instead of a console_scripts
        // wrapper. Inspect only this distribution's RECORD, without loading its .pth files.
        metadata = await box.checked(["python3", "-I", "-S", "-c",
          `import glob, importlib.metadata, json, os, sys
from pathlib import Path
sys.path.extend(glob.glob("/work/venv/lib/python*/site-packages"))
p = importlib.metadata.distribution(sys.argv[1])
bins = {x.name for x in p.entry_points if x.group == "console_scripts"}
for file in p.files or ():
    if file.parent.parts != ("..", "..", "..", "bin"):
        continue
    path = file.locate()
    if path.resolve() == Path("/work/venv/bin") / file.name and path.is_file() and os.access(path, os.X_OK):
        bins.add(file.name)
print(json.dumps(dict(version=p.version, bins=sorted(bins))))`, spec.name]);
      }
      const info = manifest.safeParse(JSON.parse(metadata.toString()));
      if (!info.success) throw new Error("This package has no supported CLI entry point.");
      if (spec.version && spec.version !== info.data.version) throw new Error("The installed version does not match the requested version.");
      for (const bin of info.data.bins) await box.checked(["test", "-x", program(spec, bin)]);
      const bytes = await box.checked(["tar", "-czf", "-", npm ? "node_modules" : "venv"], undefined, maxSandboxArchive);
      signal.throwIfAborted();
      const archive = hash(bytes);
      await this.put(archive + ".tgz", bytes);
      return { spec: { ...spec, version: info.data.version }, archive, bins: info.data.bins };
    } finally { await box.close(); }
  }

  async open(pkg: Installed, bin: string, network: boolean, signal: AbortSignal) {
    if (!pkg.bins.includes(bin)) throw new Error("Choose an installed executable.");
    const bytes = await bounded(join(this.dir, pkg.archive + ".tgz"), maxSandboxArchive);
    if (hash(bytes) !== pkg.archive) throw new Error("The cached package has changed. Refusing to run it.");
    const box = await openPackageBox(pkg.spec.registry, network, signal);
    try {
      await box.checked(["tar", "-xzf", "-"], bytes);
      const command = program(pkg.spec, bin);
      return {
        close: box.close,
        execute: (args: string[], input: string) => box.execute([command, ...args], input),
        startServer: (args: string[], credential?: McpCredential) => {
          if (credential && (credential.endpoint !== localServer(pkg, bin).endpoint || !credential.active()))
            throw new Error("The local MCP credential has changed.");
          return box.startServer([command, ...args], credential);
        },
      };
    } catch (error) { await box.close(); throw error; }
  }
}

function program(spec: PackageSpec, bin: string) {
  return (spec.registry === "npm" ? "/work/node_modules/.bin/" : "/work/venv/bin/") + bin;
}
