import type { Billing, BillingAction, HostedAction, HostedResult } from "../../apps/shared/plans.js";

const allClouds = ["openrouter", "hinoki", "lysios", "abliteration", "notholy", "huggingface", "vercel", "litellm", "cloudflare", "nvidia", "custom"] as const;
export type Cloud = typeof allClouds[number];
export const clouds: readonly Cloud[] = allClouds;
export type CustomAccount = `custom@${string}`;
// The local adapter catalog uses the custom wire format. This non-UUID account
// can be refreshed but cannot be saved or disconnected as a user endpoint.
export const managedGlimmer = "custom@martyn-local";
export type Account = Cloud | CustomAccount;
export type GatewayOptions = { endpoint?: string; modelIds?: string[] };
export type Local = "claude" | "codex";
/** Models installed on this computer, served by Ollama, LM Studio or Muse Inference. No account or key. */
export type OnDevice = "local";
export type Provider = Cloud | Local | OnDevice;
export type PullRequest = {
  url: string; number: number; title: string; checkedAt: number;
  state: "open" | "closed" | "draft" | "merged" | "conflicting";
  checks: "running" | "passing" | "failed" | "none" | "unknown";
  summary?: { added: number; removed: number; files: number; commits: number; head: string; base: string };
};
export type ChangedFile = { path: string; added: number; removed: number; binary?: boolean };
export type Commit = { sha: string; title: string; date: number; files?: ChangedFile[] };
export type PullChanges = { files: ChangedFile[]; commits: Commit[] };
export type MartynAccount = {
  user: { id: string; username: string | null; avatar: string | null; name: string; email: string; provider: "apple" | "google" | null } | null;
  providers: { google: boolean; apple: boolean };
};
export type AccountProvider = "google" | "apple" | "browser";
export type LoginProvider = Local | "openrouter" | "huggingface" | "litellm" | "cloudflare" | "vercel";
export type LoginOptions = { manageEndpoints?: boolean; gateway?: GatewayOptions; namespace?: string; requiredModel?: string; clientId?: string };
export const names: Record<Provider, string> = {
  vercel: "Vercel AI Gateway", litellm: "LiteLLM", cloudflare: "Cloudflare AI Gateway",
  nvidia: "NVIDIA", custom: "Custom endpoint",
  claude: "Claude Code", codex: "OpenAI", abliteration: "Abliteration",
  openrouter: "OpenRouter", notholy: "NotHoly", huggingface: "Hugging Face",
  hinoki: "Hinoki", lysios: "Lysios", local: "Local",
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
export type ChatLine = { role: "user" | "assistant"; content: string; localOnly?: true };
/** One project's current turn. Callbacks stay in the originating renderer. */
export type ProjectChannel = {
  coordinator: boolean;
  autoMemory?: boolean;
  context: string;
  /** File contents trigger the same local approval checks as other outside evidence. */
  hasFiles?: boolean;
  call?: (name: string, args: Record<string, unknown>) => Promise<string>;
  /** Fallback for renderers without a native activity stream. */
  activity?: (name: string, phase: "start" | "done" | "failed", id: string) => void;
};
export const chatProviders: readonly Provider[] = ["claude", "codex", "local", "openrouter", "hinoki", "lysios", "abliteration", "notholy", "huggingface", "vercel", "litellm", "cloudflare", "nvidia", "custom"];
export const turnLimit = 12000;
export const contextLimit = 48000;
// Project background is separate from the conversation. Includes the goal,
// instructions, memory, and bounded reference files, with room for metadata.
export const projectContextLimit = 65536;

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

import type { AgentBridge, AgentOptions } from "./agentRun.js";
import type { ViewerBridge, ViewerBounds } from './viewer.js';
import type { ExtensionsBridge } from './extensions.js';
import type { SandboxSettingsBridge } from './sandboxCredentials.js';
import type { ArtexBridge } from './artex.js';
import type { MonitorsBridge } from './monitors.js';
import type { SecurityBridge } from './security.js';
import type { AgentControlBridge } from './agentControl.js';

export type ChatFolder = {
  id: string; name: string; path: string;
  branches: string[]; current?: string; issue?: string;
  /** Whether agents may work here: the folder was chosen with that disclosure and is still in place. */
  agents: boolean;
};
export type BranchSource = { scope: string; folderId: string; branch: string };

export interface NullwrightBridge extends AgentBridge, ViewerBridge, ExtensionsBridge, ArtexBridge, SandboxSettingsBridge, AgentControlBridge, MonitorsBridge, SecurityBridge {
  chatFolder(scope: string, action?: "choose" | "forget"): Promise<ChatFolder | undefined>;
  branchFiles(source: BranchSource): Promise<string[]>;
  branchCommits(source: BranchSource): Promise<Commit[]>;
  branchFile(source: BranchSource, path: string): Promise<string>;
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
  pullRequest(url: string): Promise<PullRequest>;
  pullChanges(url: string): Promise<PullChanges>;
  openTerminal(): Promise<void>;
  /** Starts a shell for the side panel's Terminal tab. The main process picks the program and folder. */
  terminalStart(cols: number, rows: number): Promise<TerminalStart>;
  terminalWrite(id: string, data: string): Promise<void>;
  terminalResize(id: string, cols: number, rows: number): Promise<void>;
  terminalStop(id: string): Promise<void>;
  onTerminal(listener: (event: TerminalEvent) => void): () => void;
  openPullRequest(url: string): Promise<void>;
  glass(dark: boolean): Promise<boolean>;
  renderChart(block: string): Promise<string>;
  literature(query: string, index?: JournalIndex): Promise<SourceExcerpt[]>;
  platform: string;
  openCloudWorkspace(mode?: "login" | "signup"): Promise<void>;
  cloudAccount(): Promise<MartynAccount>;
  hostedChat(owner: string, action: HostedAction): Promise<HostedResult>;
  cloudBilling(owner: string, action: BillingAction): Promise<Billing | null>;
  updateCloudProfile(owner: string, patch: { username: string; avatar?: string | null }): Promise<void>;
  signOutCloud(): Promise<void>;
  linkCloud(provider: AccountProvider): Promise<string>;
  cloudPair(action: "check" | "reopen" | "cancel"): Promise<boolean>;
  checkUpdate(): Promise<string | undefined>;
  downloadUpdate(version: string): Promise<boolean>;
  onUpdateProgress(listener: (percent: number) => void): () => void;
  connections(): Promise<Connection[]>;
  signIn(provider: LoginProvider, options?: LoginOptions): Promise<Connection>;
  projectNotification(coordinator: boolean, attention: boolean): Promise<void>;
  reopenClaude(): Promise<void>;
  cancelSignIn(provider: LoginProvider): Promise<void>;
  onDeviceCode(listener: (code: string) => void): () => void;
  configure(provider: Account, key: string, namespace: string, options?: GatewayOptions, requiredModel?: string): Promise<Connection>;
  disconnect(provider: Account): Promise<Connection>;
  refresh(provider: Account | Local | OnDevice): Promise<Connection>;
  /** Starts the runtime of a model installed on this computer. Resolves once it is serving. */
  startLocalModel(id: string): Promise<void>;
  inspectHubModel(repo: string): Promise<import("./gguf.js").HubPlan>;
  searchHubModels(input: import("./gguf.js").HubSearch): Promise<import("./gguf.js").HubPage>;
  cancelHubSearch(): void;
  installHubModel(request: import("./gguf.js").HubInstall): Promise<Connection>;
  cancelHubInstall(): Promise<void>;
  onHubProgress(listener: (progress: import("./gguf.js").HubProgress) => void): () => void;
  openEndpointSetup(repo: string): Promise<void>;
  /** This computer's memory, free disk and platform, to tell which local models it can run. */
  localSystem(): Promise<import("./localModels.js").LocalSystem>;
  /** A local catalog model's public benchmarks and ranking. */
  localBenchmarks(id: string): Promise<import("./localModels.js").LocalBenchmarks>;
  /** Opens a catalog model's download page, license or benchmark source in the browser. */
  openLocalLink(url: string): Promise<void>;
  /** Test model: checks that a local model chats and calls a tool, starting it if needed. */
  testLocalModel(id: string): Promise<import("./localModels.js").LocalTest>;
  cancelLocalTest(id: string): Promise<void>;
  /** Private mode, request preview and local reasoning effort, kept and enforced by the main process. */
  chatSettings(): Promise<import("./chatSettings.js").ChatSettings>;
  learning(action?: import("./learning.js").LearningAction): Promise<import("./learning.js").LearningStatus>;
  learn(task: import("./learning.js").LearningTask): Promise<void>;
  forgetLearningThread(thread: string): Promise<void>;
  setChatSettings(change: Partial<import("./chatSettings.js").ChatSettings>): Promise<import("./chatSettings.js").ChatSettings>;
  onChatSettings(listener: (value: import("./chatSettings.js").ChatSettings) => void): () => void;
  /** A request waiting to be sent, while request preview is on; done is called with its id once it's answered or dropped. */
  onRequestPreview(show: (preview: import("./chatSettings.js").RequestPreview) => void, done: (id: string) => void): () => void;
  answerRequestPreview(id: string, send: boolean): Promise<void>;
  chat(requestId: string, model: string, messages: ChatLine[], notes: string, effort?: string, onText?: (delta: string) => void,
    onCost?: import("./sessionCost.js").RecordCost, mode?: "journal",
    /** The chat's project or thread ("project-<id>" or "thread-<id>"): its folder is where the agent works. */
    scope?: string,
    /** The chat's permission mode: Manual asks before edits, Accept edits doesn't, Plan only reads. */
    permission?: "Manual" | "Accept edits" | "Plan",
    /** The conversation's id, which keeps what its replies have read when it moves to another project. */
    thread?: string,
    /** Receives the reply's activity as it happens: thinking, text between tool calls, each call, goals and sub-agents. */
    onActivity?: (event: import("./activity.js").ActivityEvent) => void,
    /** Only present on direct Glimmer turns that permit local recall. */
    onLearning?: (sources: string[]) => void,
    agent?: AgentOptions, cleanSlate?: boolean, project?: ProjectChannel): Promise<string>;
  answerInteraction(requestId: string, id: string, answer: import("./interaction.js").InteractionAnswer): Promise<void>;
  cancelChat(requestId: string): Promise<void>;
  /** Tool rounds saved by a failed or stopped reply on this model, which a resume can reuse. */
  toolProgress(requestId: string, model: string): Promise<number>;
  proofread(id: string, summary: string): Promise<string>;
  exportMarkdown(filename: string, content: string): Promise<boolean>;
  obliterations(): Promise<Obliteration[]>;
  obliterate(repo: string): Promise<Obliteration>;
  cancelObliteration(repo: string): Promise<void>;
  onObliteration(listener: (run: Obliteration) => void): () => void;
}

export type TerminalEvent = { id: string; data?: string; exit?: { code: number | null } };
export type TerminalStart = { id: string; /** False on Windows, where the shell runs without a terminal. */ pty: boolean };
