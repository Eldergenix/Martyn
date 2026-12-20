import { z } from "zod";
import { record, type Confirm } from "./agentTools.js";
import { publicEndpoint } from "./extensions.js";

const npm = /^(?:@[a-z0-9][a-z0-9_.-]*\/)?[a-z0-9][a-z0-9_.-]*$/;
const pypi = /^[a-z0-9][a-z0-9_.-]*$/i;
export const version = z.string().max(100).regex(/^[0-9][0-9a-z._+-]*$/i);
export const executable = z.string().max(160).regex(/^[a-z0-9_][a-z0-9._+-]*$/i);
export const sourceText = z.string().trim().min(1).max(1024).regex(/^[a-zA-Z0-9@][a-zA-Z0-9._+%@:/~-]*([ ][a-zA-Z0-9._+-]+)*$/,
  "Use a public name or HTTPS URL without credentials or query parameters.");

export const packageSpec = z.object({
  registry: z.enum(["npm", "pypi"]), name: z.string().max(214), version: version.optional(),
}).refine(p => (p.registry === "npm" ? npm : pypi).test(p.name), "Invalid package name.");
export type PackageSpec = z.infer<typeof packageSpec>;
export type Target = { endpoint: string } | PackageSpec;

export function packageId(spec: PackageSpec) {
  return spec.registry + ":" + spec.name + (spec.version ? "@" + spec.version : "");
}

// Catalogs may suggest identifiers, never executable commands, environment,
// registry mirrors, credentials or arbitrary download destinations.
async function metadata(url: string, signal: AbortSignal) {
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    headers: { Accept: "application/json" } });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    if (response.status === 404) return;
    throw new Error(new URL(url).hostname + " returned HTTP " + response.status + ".");
  }
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if ((size += value.length) > 2 * 1024 * 1024) throw new Error("Catalog response exceeds 2 MiB.");
      chunks.push(value);
    }
    return record(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  } finally { await reader.cancel().catch(() => {}); }
}

function serverTarget(server: Record<string, unknown>): Target | undefined {
  const remotes = Array.isArray(server.remotes) ? server.remotes.map(record) : [];
  for (const remote of remotes) {
    if (remote.type === "streamable-http" && typeof remote.url === "string") {
      try { return { endpoint: publicEndpoint(remote.url).href }; } catch { /* try a supported package */ }
    }
  }
  for (const pkg of Array.isArray(server.packages) ? server.packages.map(record) : []) {
    if (record(pkg.transport).type !== "stdio") continue;
    const spec = packageSpec.safeParse({ registry: pkg.registryType, name: pkg.identifier, version: pkg.version });
    if (spec.success) return spec.data;
  }
}

async function registryServer(source: string, signal: AbortSignal) {
  const query = source.toLowerCase();
  const url = "https://registry.modelcontextprotocol.io/v0.1/servers?version=latest&limit=100&search=";
  const data = await metadata(url + encodeURIComponent(source.split("/").at(-1)!), signal);
  if (!Array.isArray(data?.servers)) throw new Error("The MCP registry did not return a catalog.");
  const matches = new Map<string, Record<string, unknown>>();
  for (const row of data.servers) {
    const server = record(record(row).server), name = server.name;
    const official = record(record(record(row)._meta)["io.modelcontextprotocol.registry/official"]);
    if (official.status && official.status !== "active") continue;
    if (typeof name === "string" && /^[\w.-]+\/[\w.-]+$/.test(name)) matches.set(name.toLowerCase(), server);
  }
  const exact = matches.get(query);
  const short = [...matches].filter(([name, item]) => name.split("/")[1] === query ||
    (typeof item.title === "string" && item.title.toLowerCase() === query));
  const chosen = exact ?? (short.length === 1 ? short[0]![1] : undefined);
  if (chosen) {
    const target = serverTarget(chosen);
    if (!target) throw new Error("This server has no supported public HTTPS endpoint or npm/PyPI stdio package.");
    return target;
  }
  if (short.length || matches.size) throw new Error("No unique MCP match. Ask which registry ID to use. Candidates: " +
    (short.length ? short : [...matches]).slice(0, 10).map(([, s]) => s.name).join(", "));
}

function asPackage(registry: "npm" | "pypi", source: string): PackageSpec {
  const at = source.lastIndexOf("@");
  const name = at > 0 ? source.slice(0, at) : source;
  const pin = at > 0 ? source.slice(at + 1) : undefined;
  return packageSpec.parse({ registry, name, version: pin === "latest" ? undefined : pin });
}

async function github(url: URL, mcp: boolean, signal: AbortSignal): Promise<Target> {
  const match = /^\/([\w-]+)\/([\w.-]+)(?:\/(?:tree|blob)\/([\w.-]+)(?:\/(.*?))?)?\/?$/.exec(url.pathname);
  if (!match) throw new Error("Use a GitHub repository or a package directory URL.");
  const path = (match[4] ?? "").replace(/(^|\/)(server|package)\.json$/, "").replace(/\/$/, "");
  if (path && !path.split("/").every(part => /^[\w.-]+$/.test(part))) throw new Error("Unsupported GitHub package path.");
  const root = "https://raw.githubusercontent.com/" + match[1] + "/" + match[2]!.replace(/\.git$/, "") +
    "/" + (match[3] ?? "HEAD") + "/" + (path ? path + "/" : "");
  if (mcp) {
    const server = await metadata(root + "server.json", signal);
    const target = server && serverTarget(server);
    if (target) return target;
  }
  const manifest = await metadata(root + "package.json", signal);
  if (manifest?.bin && manifest.private !== true && typeof manifest.name === "string")
    return packageSpec.parse({ registry: "npm", name: manifest.name, version: manifest.version });
  throw new Error("No supported published CLI or server manifest here. Ask for the package directory, npm/PyPI name or MCP endpoint.");
}

/** Only the source identifier leaves the app during discovery. The caller
 * separately shows the resolved target and exact invocation before use. */
export async function resolveExtension(source: string, mcp: boolean, confirm: Confirm, signal: AbortSignal): Promise<Target> {
  const url = /^https:/i.test(source) ? publicEndpoint(source) : undefined;
  if (url) {
    const path = decodeURIComponent(url.pathname).replace(/\/$/, "");
    if (/^(www\.)?npmjs\.com$/.test(url.hostname) && path.startsWith("/package/"))
      return asPackage("npm", path.slice(9).replace("/v/", "@"));
    if (url.hostname === "pypi.org" && path.startsWith("/project/"))
      return asPackage("pypi", path.slice(9).replace("/", "@"));
    if (url.hostname !== "github.com") {
      if (mcp) return { endpoint: url.href };
      throw new Error("Use an npm, PyPI or GitHub package link. For a public MCP URL use use_mcp.");
    }
  } else {
    if (source.startsWith("npm:") || source.startsWith("@")) return asPackage("npm", source.replace(/^npm:/, ""));
    if (source.startsWith("pypi:")) return asPackage("pypi", source.slice(5));
    if (source.includes("@")) return asPackage("npm", source);
    if (!/^(?:[\w.-]+\/)?[\w][\w. -]{0,180}$/.test(source)) throw new Error("Supply a package name, MCP name or HTTPS URL.");
  }
  const service = url ? "GitHub" : mcp ? "the MCP registry and, if needed, npm or PyPI" : "npm and, if needed, PyPI";
  if (!await confirm({ message: "Look up this " + (mcp ? "server" : "tool") + " on " + service + "?",
    detail: source + "\n\nOnly this identifier is sent. You review the resulting source before installation.", label: "Look up" }))
    throw new Error("Lookup declined. Do not retry.");
  signal.throwIfAborted();
  if (url) return github(url, mcp, signal);
  if (mcp) {
    const server = await registryServer(source, signal);
    if (server) return server;
    if (!pypi.test(source)) throw new Error("No matching MCP server. Ask for an HTTPS endpoint, npm:package or pypi:package.");
  }
  const pkg = asPackage("npm", source.toLowerCase());
  const info = await metadata("https://registry.npmjs.org/" + encodeURIComponent(pkg.name) + "/latest", signal);
  if (info?.name === pkg.name && info.bin) return packageSpec.parse({ ...pkg, version: info.version });
  // A PyPI project can have thousands of releases. Only ask whether the exact
  // normalized name exists. The installer verifies the actual console scripts.
  const name = pkg.name.replace(/[-_.]+/g, "-");
  const python = await fetch("https://pypi.org/simple/" + name + "/", {
    method: "HEAD", redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  });
  if (python.ok) return asPackage("pypi", name);
  if (python.status !== 404) throw new Error("PyPI returned HTTP " + python.status + ".");
  throw new Error("No matching npm CLI or PyPI project. Ask for the package link.");
}
