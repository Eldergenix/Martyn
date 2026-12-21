import type { NightAction, NightState } from "./agentNight.js";
import type { WorkflowMode } from "./agentWorkflow.js";
import type { Lesson, LessonAction, LearningPin } from "./agentLearning.js";
import type { LibraryCatalog, LibrarySource } from "./agentLibrary.js";
import type { TrainingAction, TrainingReport } from "./agentTrainer.js";

export type AgentMode = "solo" | "freehand" | WorkflowMode;
export const hookEvents = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"] as const;
export type AgentHook = { event: typeof hookEvents[number]; matcher: string; command: string };
export type AgentOptions = {
  mode: AgentMode;
  coding: boolean;
  sandbox?: "vm" | "docker";
  workers?: string[];
  advisor?: string;
  askAdvisor?: boolean;
  skills?: string[];
  dimensions?: number[];
  verifier?: string;
  hooks?: AgentHook[];
  reflect?: boolean;
  extended?: boolean;
  parent?: { thread: string; run: string };
};
export type AgentTask = {
  id: string; subject: string; description: string; owner: string; blockedBy: string[];
  status: "pending" | "in_progress" | "completed";
};
export type AgentStep = {
  id: string; role: string; model: string; state: "running" | "done" | "failed"; output?: string; verified?: boolean;
};
export type AgentToolEntry = {
  node: string; id: string; name: string; args: string; output?: string; elapsed?: number; truncated: boolean;
};
export type AgentRecord = {
  id: string; task: string; model: string; mode: AgentMode; at: number;
  status: "running" | "interrupted" | "completed" | "stopped" | "failed";
  background?: boolean;
  recentTools: AgentToolEntry[];
  steps: AgentStep[]; tasks: AgentTask[]; toolCalls: number; parent?: { thread: string; run: string };
  verifier?: string; diff?: string; applied?: boolean; feedback?: "accepted" | "rejected";
  checks: { command: string; exitCode: number; output: string; pinned: boolean; truncated: boolean }[];
  detail?: string; answer?: string; memory?: string;
};
export type AgentState = { runs: AgentRecord[]; lessons: Lesson[]; pins: LearningPin[]; folder?: string; training?: TrainingReport };
export type AgentAction =
  | { type: "apply"; run: string; diff: string }
  | { type: "feedback"; run: string; accepted: boolean; correction?: string }
  | { type: "lesson"; id: string; action: LessonAction; correction?: string; model?: string }
  | { type: "pin"; prompt: string; expected: string }
  | { type: "unpin"; id: string }
  | { type: "rollbackTraining"; id: string }
  | { type: "train"; runs: string[]; action: TrainingAction };
export type ReviewEvent =
  | { type: "start"; scope: string; thread: string; task: string; mode: "Council" | "Swarm" | "Research" }
  | { type: "report"; actor: string; text: string }
  | { type: "finish"; status: "completed" | "failed" | "stopped"; detail: string };
export interface AgentBridge {
  agentReview(id: string, event: ReviewEvent): Promise<boolean>;
  agentNight(scope: string, thread: string, action?: NightAction): Promise<NightState>;
  agentForget(thread: string | string[], stage?: "schedule"): Promise<void>;
  agentState(scope: string, thread: string, action?: AgentAction): Promise<AgentState>;
  agentLibrary(scope: string, install?: LibrarySource, plugin?: string): Promise<LibraryCatalog>;
  agentRead(scope: string, id: string, reference?: string): Promise<string>;
}
