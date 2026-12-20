/** Only a Hub repository can cross this boundary, never a download URL or local path. */
export function hubRepo(input: unknown): string {
  if (typeof input !== "string") return "";
  const id = input.trim().replace(/^https:\/\/huggingface\.co\//i, "").replace(/\/$/, "");
  const parts = id.split("/");
  return parts.length === 2 && parts.every(part =>
    /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,95}$/.test(part) && !part.endsWith(".") && !part.includes("..") && !part.includes("--"))
    ? id : "";
}

export const glimmerRepo = "AtomicChat/Muse-Glimmer-1.5-30B-Uncensored-GGUF";

export type GGUFChoice = {
  file: string; bytes: number; quant: string; reason?: string;
};
export type HubPlan = {
  repo: string; source: string; revision: string; choices: GGUFChoice[];
  memoryGB: number; freeDiskGB?: number | undefined; reason?: string;
};
export type HubInstall = Pick<HubPlan, "repo" | "revision" | "source"> & { file: string };
export type HubProgress = { phase: "runtime" | "download" | "verify"; bytes: number; total: number };

export type HubSearch = { query: string; sort: "createdAt" | "downloads"; cursor?: string };
export type HubResult = {
  repo: string; task: string; downloads: number; createdAt: string; gated: boolean;
  plan?: HubPlan; error?: string;
};
export type HubPage = { rows: HubResult[]; cursor?: string; memoryGB: number; freeDiskGB?: number | undefined };
