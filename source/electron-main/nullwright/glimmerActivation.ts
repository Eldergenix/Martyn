import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { localRuntimeRoot } from "./localRuntimeRoot.js";
import { join } from "node:path";

export type GlimmerKind = "gguf" | "executorch";
export type CodingRun = {
  runtime: string; protocol: string; adapter: string | null;
  loaded: { scale: number; pairs?: number; sha256?: string }[];
  runs: { id: string; passed: boolean; exit: number; finish: string }[];
};
export type Guard = { runtime: "gguf" | "pte-mlx"; suite: "original" | "development" | "heldout"; baseline: CodingRun };
export type Activation = {
  version: string; identity: string; sha256: string; directory: string;
  pte?: string; pteScale?: number; trained: string[]; protected: string[]; guards: Guard[];
  pteAdapter?: { directory: string; sha256: string };
};
const checksum = /^[a-f0-9]{64}$/;
const snapshot = "e290bb1556dce9ffc4d90b19ee819ea3b5ad89f9/metal-int4-text/model.pte";
const pte = join(homedir(), ".cache/huggingface/hub/models--meta-models--Muse-Glimmer-1.5-30B-ExecuTorch/snapshots", snapshot);

// The developer app and its launchd process share this checkout's selection.
// Never resolve a pointer, model or worker relative to a granted project.
export function activation(identity?: string): Activation | undefined {
  const build = localRuntimeRoot();
  if (!build) return;
  const root = join(build, "glimmer-activation");
  const pointer = join(root, "current.json");
  if (!existsSync(pointer)) return;
  const { version } = JSON.parse(readFileSync(pointer, "utf8"));
  if (typeof version !== "string" || !checksum.test(version)) throw new Error("Invalid Glimmer selection.");
  const directory = join(root, version);
  const raw = readFileSync(join(directory, "selection.json"), "utf8");
  if (createHash("sha256").update(raw).digest("hex") !== version) throw new Error("Glimmer selection changed.");
  const data = JSON.parse(raw);
  if ((identity && data.identity !== identity) || !checksum.test(data.sha256) ||
      !Array.isArray(data.guards) || !data.guards.length || !existsSync(join(directory, "adapter.gguf")))
    throw new Error("The active Glimmer adapter needs its original model and runtime.");
  let pteAdapter;
  if (data.pte) {
    const file = statSync(pte);
    if (data.pte.snapshot !== snapshot || ![1, 0.5, 0.25, 0.125].includes(data.pte.scale) || file.size !== data.pte.size || file.mtimeMs !== data.pte.mtimeMs)
      throw new Error("The Glimmer PTE changed. Re-evaluate it before activation.");
    // Legacy installations use the same adapter for both backbones.
    if (data.pte.sha256 !== undefined) {
      const folder = join(directory, "adapter-pte");
      if (!checksum.test(data.pte.sha256) || !existsSync(join(folder, "adapter.gguf")))
        throw new Error("The approved Glimmer PTE adapter is unavailable.");
      pteAdapter = { directory: folder, sha256: data.pte.sha256 };
    }
  }
  return { ...data, version, directory, pte: data.pte ? pte : undefined, pteScale: data.pte?.scale, pteAdapter };
}

export function activatedKinds(): GlimmerKind[] {
  try {
    const selected = activation();
    return selected ? selected.pte ? ["gguf", "executorch"] : ["gguf"] : [];
  } catch { return []; } // A stale local selection must not block other providers.
}

export async function adapterHash(path: string) {
  const digest = createHash("sha256");
  for await (const part of createReadStream(path, { highWaterMark: 4 << 20 })) digest.update(part);
  return digest.digest("hex");
}
