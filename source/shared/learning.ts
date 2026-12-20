import { catalogEntry } from "./localModels.js";

export const learningModel = (id: string) => id === "local:muse:glimmer_1_5" ||
  (id.startsWith("local:llamacpp:") && catalogEntry(id.slice("local:llamacpp:".length))?.id === "muse-glimmer-1.5-30b");

/** Model-independent delivery receipt. Never include activity, hidden reasoning, attached sources or tool logs. */
export type LearningTask = {
  id: string;
  thread: string;
  project: string;
  model: string;
  prompt: string;
  answer: string;
  /** Verified change, for training only. An old status must never be recalled as current. */
  transition?: true;
  contributors?: { model: string; answer: string }[];
};

export type LearningAction =
  | { type: "importHistory"; tasks: LearningTask[]; more: boolean }
  | { type: "tuning"; enabled: boolean }
  | { type: "rollbackWeights" | "tuneNow" }
  | { type: "enabled" | "vault"; enabled: boolean }
  | { type: "rescan" | "evaluate" | "rollback" | "forget" | "export" | "chooseVault" }
  | { type: "feedback"; id: string; rating: "approved" | "rejected" | "corrected"; correction?: string };

export type TuningStatus = {
  layers?: number; changed?: number;
  teachers?: string[];
  performance?: { total: number; before: number; after: number; beforeMs: number; afterMs: number };
  enabled: boolean; running: boolean; active: boolean; message: string; updates: number;
  tasks: number; notes: number; canRollback: boolean; before?: number; after?: number; latency?: number;
};

export type LearningStatus = {
  history?: { checked: number; imported: number; complete: boolean };
  tuning?: TuningStatus;
  enabled: boolean; vault: boolean; vaultPath: string; scanning: boolean; notes: number;
  lessons: number; approved: number; models: string[]; uses: number; helpful: number;
  policy: string; canRollback: boolean; lastEvaluation: string; error?: string; exportPath?: string;
};
