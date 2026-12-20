/** Collected in main from the user's selection. A model's self-assessment is never a verifier. */
export type TrainingTrace = {
  id: string; task: string; answer: string; passed: boolean;
  domain?: string; tools?: string[]; model?: string;
  workflow?: string; role?: string; input?: string;
};

export type TrainingAction = "prepare" | "train" | "benchmark";
export type TrainingReport = {
  id: string; status: "prepared" | "promoted" | "rejected" | "rolled-back";
  samples: number; heldOut: number; domains: number; summary: string; directory: string;
  /** An accepted local candidate for review. The IDE never switches an active provider here. */
  checkpoint?: string;
};
