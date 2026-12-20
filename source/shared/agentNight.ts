import type { TrainingReport } from "./agentTrainer.js";

// Council and research are read-only. SAGE requires a live plan decision.
export const nightModes = ["freehand", "solo", "team", "swarm", "orchestrator", "neuromas"] as const;
export type NightPlan = {
  mode?: typeof nightModes[number];
  task: string; verifier: string; model: string; time: string;
  sandbox: "vm" | "docker"; train: boolean; codingEval?: boolean;
};
export type NightAction =
  | { type: "schedule" | "once"; plan: NightPlan }
  | { type: "remove" | "enable" | "disable" }
  | { type: "resume"; id: string; model?: string }
  | { type: "cancel"; id: string };
export type NightJob = {
  id: string; task: string; model: string; queued: number; scheduled: boolean;
  status: "queued" | "running" | "cancelled" | "completed" | "failed" | "unverified";
  detail: string;
  training?: TrainingReport;
};
export type NightState = {
  enabled: boolean; online: boolean; supported: boolean; plans: number;
  schedule?: NightPlan & { next: number };
  jobs: NightJob[];
  localModels: string[];
  vm: { ready: boolean; capacity: number; busy: number; detail: string };
  trainer?: string; adapted?: boolean;
};
export const automaticGlimmer = "martyn-local:glimmer";
export const automaticExecuTorch = "martyn-local:glimmer-executorch";
