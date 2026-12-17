import type { Connection } from "./nullwright.js";

export type HFRecipe = {
  repo: string; engine: string; hardware: string; rate?: number; unavailable?: string | undefined;
};
export type HFEndpoint = {
  name: string; repo: string; hardware: string; state: string; managed: boolean;
  created?: string | undefined; lastUsed?: string | undefined; updated?: string | undefined; idle?: number | undefined;
  protected: boolean; configured: boolean; modelId?: string;
};
export type HFAction = {
  namespace: string; repo: string;
} & ({ kind: "deploy" } | { kind: "pause" | "resume" | "delete"; name: string; created: string });
export type HFOverview = {
  namespace: string; endpoints: HFEndpoint[]; connection: Connection;
  changed?: string | undefined;
};

export function endpointStatus(state: string) {
  switch (state) {
    case "running": return "Running";
    case "scaledToZero": return "Sleeping";
    case "pending": case "initializing": return "Starting";
    case "updating": return "Updating";
    case "paused": return "Paused";
    case "failed": case "updateFailed": return "Failed";
    default: return "Unavailable";
  }
}
export function rateText(rate: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 5 }).format(rate);
}
