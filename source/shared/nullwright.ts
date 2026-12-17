const allClouds = ["openrouter", "hinoki", "lysios", "abliteration", "notholy", "huggingface", "vercel", "litellm", "cloudflare", "nvidia", "custom"] as const;
export type Cloud = typeof allClouds[number];
export const clouds: readonly Cloud[] = process.env.MARTYN_RESEARCH
  ? ["openrouter", "huggingface", "vercel", "litellm", "cloudflare", "nvidia", "custom"]
  : allClouds;
export type CustomAccount = `custom@${string}`;
export type Account = Cloud | CustomAccount;
export type GatewayOptions = { endpoint?: string; modelIds?: string[] };
export type Local = "claude" | "codex";
export type Provider = Cloud | Local;
export type LoginProvider = Local | "openrouter" | "huggingface" | "litellm" | "cloudflare" | "vercel";
export type LoginOptions = { manageEndpoints?: boolean; gateway?: GatewayOptions; namespace?: string; requiredModel?: string; clientId?: string };
export const names: Record<Provider, string> = {
  vercel: "Vercel AI Gateway", litellm: "LiteLLM", cloudflare: "Cloudflare AI Gateway",
  nvidia: "NVIDIA", custom: "Custom endpoint",
  claude: "Claude Code", codex: "OpenAI", abliteration: "Abliteration",
  openrouter: "OpenRouter", notholy: "NotHoly", huggingface: "Hugging Face",
  hinoki: "Hinoki", lysios: "Lysios",
};
// Only shorten the display label. Full repository IDs identify routes and search results.
export function modelLabel(provider: Provider, label: string) {
  if (provider !== "huggingface") return label;
  return label.replace(/^[\w.-]+\//, "").replace(/ · Dedicated$/, "");
}
export type Model = {
  id: string; label: string; provider: Provider;
  modelId?: string;
  description?: string;
  context?: number;
  inputPrice?: number | undefined;
  outputPrice?: number | undefined;
  features?: string[];
  efforts?: string[];
  aliases?: string[];
  cvp?: boolean;
  defenseAccess?: boolean;
  /** Published with refusal directions removed by OBLITERATUS. */
  obliterated?: boolean;
  endpointState?: "running" | "scaledToZero";
  source?: "cli" | "router" | "dedicated" | "sponsored";
};
export type Connection = {
  provider: Provider;
  connected: boolean;
  signedIn?: boolean;
  loginConfigured?: boolean;
  models: Model[];
  detail: string;
  namespace?: string;
  gateway?: GatewayOptions;
  account?: CustomAccount;
};
export const defaultNamespace = "";
export const summaryLimit = 3000;
export type JournalIndex = "Crossref" | "OpenAlex";
export type SourceExcerpt = {
  title: string; text: string; url?: string;
  index?: JournalIndex; journal?: string; year?: number | undefined; authors?: string;
};
export type ChatLine = { role: "user" | "assistant"; content: string };
export const chatProviders: readonly Provider[] = ["claude", "codex", "openrouter", "hinoki", "lysios", "abliteration", "notholy", "huggingface", "vercel", "litellm", "cloudflare", "nvidia", "custom"];
export const turnLimit = 12000;
export const contextLimit = 48000;

// OBLITERATUS runs locally against open weights, so only a Hugging Face
// repository can be a target. The run's own exit codes decide the outcome.
export type ObliterationStatus = "running" | "succeeded" | "failed";
export type Obliteration = {
  repo: string;
  status: ObliterationStatus;
  startedAt: number;
  finishedAt?: number;
  detail: string;
  output?: string;
};
export const obliterationRepo = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/;
/** The open-weight repository behind a picker row, if OBLITERATUS can target it. */
export function obliterationTarget(model: Pick<Model, "provider" | "modelId" | "source">): string | undefined {
  if (model.provider !== "huggingface" || model.source === "dedicated") return;
  const repo = model.modelId?.split(":")[0];
  return repo && obliterationRepo.test(repo) ? repo : undefined;
}

import type { ViewerBridge, ViewerBounds } from './viewer.js';
import type { ExtensionsBridge } from './extensions.js';
import type { SandboxSettingsBridge } from './sandboxCredentials.js';
import type { ArtexBridge } from './artex.js';
import type { AgentControlBridge } from './agentControl.js';

export interface NullwrightBridge extends ViewerBridge, ExtensionsBridge, ArtexBridge, SandboxSettingsBridge, AgentControlBridge {
  panelWindow(id: string, action: "focus" | "release"): Promise<void>;
  onPanelChanged(listener: (event: { id: string; bounds?: ViewerBounds }) => void): () => void;
  readonly dictationAvailable: boolean;
  dictationLanguages(): Promise<string[]>;
  transcribeAudio(samples: Int16Array, language?: string): Promise<{ text: string }>;
  cancelDictation(): Promise<void>;
  sponsoredModels(): Promise<Model[]>;
  benchmarkRanks(): Promise<import("./benchmarks.js").PublicRank[]>;
  benchmarkDetails(slug: string): Promise<import("./benchmarks.js").BenchmarkDetails>;
  openBenchmark(url: string): Promise<void>;
  hfRecipes(): Promise<import("./deployments.js").HFRecipe[]>;
  hfDeployments(action?: import("./deployments.js").HFAction): Promise<import("./deployments.js").HFOverview>;
  modelCatalog(): Promise<{ models: Model[]; issues: string[] }>;
  importVault(repo?: string): Promise<import('./vault.js').VaultImport>;
  glass(dark: boolean): Promise<boolean>;
  renderChart(block: string): Promise<string>;
  literature(query: string, index?: JournalIndex): Promise<SourceExcerpt[]>;
  platform: string;
  connections(): Promise<Connection[]>;
  signIn(provider: LoginProvider, options?: LoginOptions): Promise<Connection>;
  cancelSignIn(provider: LoginProvider): Promise<void>;
  onDeviceCode(listener: (code: string) => void): () => void;
  configure(provider: Account, key: string, namespace: string, options?: GatewayOptions, requiredModel?: string): Promise<Connection>;
  disconnect(provider: Account): Promise<Connection>;
  refresh(provider: Account | Local): Promise<Connection>;
  chat(requestId: string, model: string, messages: ChatLine[], notes: string, effort?: string): Promise<string>;
  cancelChat(requestId: string): Promise<void>;
  proofread(id: string, summary: string): Promise<string>;
  exportMarkdown(filename: string, content: string): Promise<boolean>;
  obliterations(): Promise<Obliteration[]>;
  obliterate(repo: string): Promise<Obliteration>;
  cancelObliteration(repo: string): Promise<void>;
  onObliteration(listener: (run: Obliteration) => void): () => void;
}
