// Models that run on the user's own computer. The catalog lists open models worth installing as of December 2026,
// sized for a Mac with about 36 GB of memory. Installed models are found on disk by the main process.

export type LocalRuntime = "muse" | "ollama" | "lmstudio" | "llamacpp" | "mlx" | "vllm" | "jan";
export const runtimeNames: Record<LocalRuntime, string> = {
  muse: "Muse Inference", ollama: "Ollama", lmstudio: "LM Studio", llamacpp: "llama.cpp", mlx: "MLX", vllm: "vLLM", jan: "Jan",
};
/** Runtimes Martyn can start itself. vLLM and Jan are found while they run, and started by the user. */
export const launchable: readonly LocalRuntime[] = ["muse", "ollama", "lmstudio", "llamacpp", "mlx"];

/** What a Test model run found: whether the model answers, and whether it calls a tool when asked. */
export type LocalTest = { answered: boolean; tools: boolean; startSeconds: number; replySeconds: number; detail: string };

/** Who makes a model. Each has its logo in the desktop UI. */
export type LocalMaker = "meta" | "alibaba" | "google" | "zai" | "mistral" | "openai" | "nvidia" | "microsoft";
export const makerNames: Record<LocalMaker, string> = {
  meta: "Meta", alibaba: "Alibaba Qwen", google: "Google DeepMind", zai: "Z.ai", mistral: "Mistral AI",
  openai: "OpenAI", nvidia: "NVIDIA", microsoft: "Microsoft",
};

export type LocalCatalogEntry = {
  id: string;
  name: string;
  maker: LocalMaker;
  /** Parameters, and for a mixture of experts the active share. */
  size: string;
  /** Download size at 4-bit, as shown. */
  memory: string;
  /** The larger end of the 4-bit download in GB, which has to fit in memory to run. */
  memoryGB: number;
  speed: string;
  bestFor: string;
  /** The official weights on Hugging Face. */
  repo: string;
  license: { name: string; url: string };
  /** Where the weights run, when not everywhere: Muse Inference serves Glimmer with Metal on Apple silicon or CUDA on Linux. */
  platforms?: readonly string[];
  /** The model's page on BenchLM, which ranks it against public models. */
  benchlm?: string;
  /** Results the maker published, for a model BenchLM hasn't ranked. */
  reported?: { source: { label: string; url: string }; results: { name: string; category: string; value: string }[] };
  note?: string;
  /** Lowercase letters and digits that an installed model's name contains when it is this model. */
  keys: string[];
};

const apache = { name: "Apache 2.0", url: "https://www.apache.org/licenses/LICENSE-2.0" };
const mit = { name: "MIT", url: "https://opensource.org/licenses/MIT" };

export const localCatalog: readonly LocalCatalogEntry[] = [
  { id: "muse-glimmer-1.5-30b", name: "Muse Glimmer 1.5", maker: "meta", size: "30B", memory: "~15 GB", memoryGB: 15, speed: "Metal on Apple silicon",
    bestFor: "Meta's local model for chat, reasoning and tool use", repo: "meta-models/Muse-Glimmer-1.5-30B", license: apache,
    platforms: ["darwin-arm64", "linux-x64"], benchlm: "muse-glimmer-30b",
    note: "BenchLM ranks Muse Glimmer 30B and doesn't say which version it tested. Muse Inference runs the 4-bit ExecuTorch build.",
    keys: ["museglimmer1530b", "glimmer15"] },
  { id: "qwen4-35b-a3b", name: "Qwen4-35B-A3B", maker: "alibaba", size: "35B MoE (3B active)", memory: "~20 GB", memoryGB: 20, speed: "~80–145 tok/s",
    bestFor: "Best overall daily driver: fast and agent-ready, with 64K context", repo: "Qwen/Qwen4-35B-A3B", license: apache,
    benchlm: "qwen4-35b-a3b", keys: ["qwen435ba3b"] },
  { id: "qwen3.8-27b", name: "Qwen 3.8-27B", maker: "alibaba", size: "27B dense", memory: "~14.3–17 GB", memoryGB: 17, speed: "~18–24 tok/s",
    bestFor: "Highest raw reasoning in the 36 GB class", repo: "Qwen/Qwen3.8-27B", license: apache, benchlm: "qwen3-8-27b", keys: ["qwen3827b"] },
  { id: "gemma-4-26b-a4b-it", name: "Gemma 4 26B-A4B IT", maker: "google", size: "26B MoE (3.8B active)", memory: "~14.3 GB", memoryGB: 14.3, speed: "~93–123 tok/s",
    bestFor: "Fast general chat and reasoning with a low memory footprint", repo: "google/gemma-4-26B-A4B-it", license: apache,
    benchlm: "gemma-4-26b-a4b", keys: ["gemma426ba4b", "gemma426b"] },
  { id: "glm-4.7-flash", name: "GLM-4.7-Flash", maker: "zai", size: "31B MoE", memory: "~18–20 GB", memoryGB: 20, speed: "~36–90 tok/s",
    bestFor: "Coding and agentic work, with 64K context", repo: "zai-org/GLM-4.7-Flash", license: mit, benchlm: "glm-4-7-flash", keys: ["glm47flash"] },
  { id: "qwen3.6-35b-a3b", name: "Qwen 3.6-35B-A3B", maker: "alibaba", size: "35B MoE (3B active)", memory: "~18.9–20.1 GB", memoryGB: 20.1, speed: "~92–165 tok/s",
    bestFor: "High-speed coding, chat and tool use", repo: "Qwen/Qwen3.6-35B-A3B", license: apache, benchlm: "qwen3-6-35b-a3b", keys: ["qwen3635ba3b"] },
  { id: "devstral-small-2-24b", name: "Devstral Small 2 24B", maker: "mistral", size: "24B dense", memory: "~14–15 GB", memoryGB: 15, speed: "~27 tok/s",
    bestFor: "Software engineering and code editing", repo: "mistralai/Devstral-Small-2-24B-Instruct-2512", license: apache,
    benchlm: "devstral-small-2", keys: ["devstralsmall224b", "devstralsmall2"] },
  { id: "gpt-oss-20b", name: "GPT-OSS 20B", maker: "openai", size: "21B MoE (3.6B active)", memory: "~12–13 GB", memoryGB: 13, speed: "~40–52 tok/s",
    bestFor: "Fast, lightweight general-purpose reasoning", repo: "openai/gpt-oss-20b", license: apache, benchlm: "gpt-oss-20b", keys: ["gptoss20b"] },
  { id: "nemotron-3.5-lightning", name: "Nemotron 3.5 Lightning", maker: "nvidia", size: "30B MoE (3B active)", memory: "~18 GB", memoryGB: 18, speed: "~33–85 tok/s",
    bestFor: "Agent pipelines and long-context speed", repo: "nvidia/NVIDIA-Nemotron-3.5-Lightning-30B-A3B-BF16",
    license: { name: "OpenMDW 1.1", url: "https://openmdw.ai/license/1-1/" },
    note: "A Mamba-2, mixture-of-experts and attention hybrid with up to 1M tokens of context, released August 11, 2026. BenchLM hasn't ranked it yet.",
    reported: {
      source: { label: "NVIDIA model card", url: "https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Lightning-30B-A3B-BF16" },
      results: [
        { name: "MMLU Pro", category: "Knowledge", value: "81.94" },
        { name: "GPQA Diamond (no tools)", category: "Reasoning", value: "75.44" },
        { name: "HLE (text only, no tools)", category: "Reasoning", value: "11.72" },
        { name: "SciCode", category: "Reasoning", value: "32.60" },
        { name: "SWE-bench Verified", category: "Coding and agentic", value: "51.56" },
        { name: "Terminal-Bench 2.1", category: "Coding and agentic", value: "24.58" },
        { name: "PinchBench", category: "Coding and agentic", value: "85.37" },
        { name: "BrowseComp", category: "Coding and agentic", value: "36.97" },
      ],
    },
    keys: ["nemotron35lightning"] },
  { id: "phi-4-reasoning-plus", name: "Phi-4 Reasoning Plus", maker: "microsoft", size: "14B dense", memory: "~8.5 GB", memoryGB: 8.5, speed: "~18–32 tok/s",
    bestFor: "Math, logic and structured reasoning, and fits at Q8 too", repo: "microsoft/Phi-4-reasoning-plus", license: mit,
    benchlm: "phi-4-reasoning-plus", keys: ["phi4reasoningplus"] },
  { id: "qwen3.5-4b", name: "Qwen 3.5-4B", maker: "alibaba", size: "4B dense", memory: "~2.5–3.7 GB", memoryGB: 3.7, speed: "~104–136 tok/s",
    bestFor: "Instant autocomplete, background agents and small tasks", repo: "Qwen/Qwen3.5-4B", license: apache, benchlm: "qwen3-5-4b", keys: ["qwen354b"] },
];

const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The catalog entry an installed model's name or tag belongs to, if any. */
export function catalogEntry(name: string): LocalCatalogEntry | undefined {
  // The checkpoint's own name decides, not the folder or account it sits under (`some-user/llama3:8b`).
  const flat = squash(name.slice(name.lastIndexOf("/") + 1));
  // Longest key first, so "qwen3635ba3b" isn't taken for a shorter key it happens to contain.
  return localCatalog.flatMap(entry => entry.keys.map(key => ({ entry, key: squash(key) })))
    .sort((a, b) => b.key.length - a.key.length).find(({ key }) => flat.includes(key))?.entry;
}

export const repoPage = (entry: LocalCatalogEntry) => "https://huggingface.co/" + entry.repo;

/** This computer, as far as running a local model goes. Memory in the binary GB computers are sold by; free disk in GB (10^9 bytes). */
export type LocalSystem = {
  memoryGB: number; freeDiskGB?: number | undefined; platform: string; arch: string;
  /** Whether an NVIDIA driver is present. Only checked on Linux; undefined elsewhere or when unknown. */
  cuda?: boolean | undefined;
};

/**
 * Memory a model needs: its weights plus about 10% for the context cache must fit in the share of memory
 * macOS lets the GPU use, roughly 70%. A 4B model fits an 8 GB Mac; a 20 GB one needs a 32 GB Mac.
 */
export const memoryNeeded = (entry: LocalCatalogEntry) => Math.ceil(entry.memoryGB * 1.1 / 0.7);

/** Whether this computer can download and run a catalog model, and why not when it can't. */
export function canRun(entry: LocalCatalogEntry, system: LocalSystem): { ok: true; note?: string } | { ok: false; reason: string } {
  const where = system.platform + "-" + system.arch;
  if (entry.platforms && !entry.platforms.includes(where))
    return { ok: false, reason: "Runs on Apple silicon Macs and Linux with an NVIDIA GPU." };
  // On Linux these builds run on CUDA, so an NVIDIA driver must be there.
  if (entry.platforms && system.platform === "linux" && system.cuda !== true)
    return { ok: false, reason: "Needs an NVIDIA GPU with CUDA on Linux, and Martyn didn't find its driver." };
  const needs = memoryNeeded(entry);
  if (system.memoryGB < needs)
    return { ok: false, reason: "Needs " + needs + " GB of memory. This computer has " + Math.round(system.memoryGB) + " GB." };
  const download = Math.ceil(entry.memoryGB + 1);
  // Runtimes can keep models on another disk, so space in the home folder only warns.
  if (system.freeDiskGB !== undefined && system.freeDiskGB < download)
    return { ok: true, note: "Needs about " + download + " GB where the model downloads. Your home folder's disk has " + Math.floor(system.freeDiskGB) + " GB free." };
  return { ok: true };
}

/** A catalog model's public benchmarks: its BenchLM rank and results, or what its maker reported. */
export type LocalBenchmarks = {
  page: string;
  updated: string;
  rank?: { position: number; total: number; score: number; estimated: boolean } | undefined;
  categories: { name: string; score: number; rank?: number | undefined; total?: number | undefined }[];
  results: { name: string; category: string; value: string; verification: string; source?: { label: string; url: string } | undefined }[];
};
