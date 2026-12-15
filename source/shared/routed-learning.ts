/** Provider-independent memory uses the host's native memory and workflow stores. */
export type RoutedMemoryScope = "agent" | "user" | "project";
export type RoutedMemoryKind = "profile" | "log";
export type RoutedMemoryOrigin = "explicit" | "synthesis" | "legacy";
export interface RoutedLearningMemory {
  id: string;
  content: string;
  kind: RoutedMemoryKind;
  scope: RoutedMemoryScope;
  project?: string;
  agentId: string;
  createdAt: number;
  origin: RoutedMemoryOrigin;
  pinned: boolean;
  sourceEvidenceIds?: string[];
}
export interface RoutedLearningWorkflow {
  id: string;
  name: string;
  description: string;
  body: string;
  source: "workflow" | "managed" | "plugin" | "automation";
  isEnabledForAgent: boolean;
  createdAt?: number;
  pinned: boolean;
  useCount: number;
  revision: number;
  origin: "explicit" | "learned" | "installed";
  creatorAgentId?: string;
  sourceEvidenceIds?: string[];
}
export interface RoutedLearningState {
  memories: RoutedLearningMemory[];
  workflows: RoutedLearningWorkflow[];
  archivedWorkflows: RoutedLearningWorkflow[];
  projects: string[];
  settings: { automaticLearning: boolean };
}
export interface RoutedMemorySelector {
  memoryId: string;
  scope?: RoutedMemoryScope;
  project?: string;
  /** Shared user/project shard author; omitted means this assistant. */
  agentId?: string;
}
export type RoutedLearningOperation =
  | { action: "remember"; content: string; kind?: RoutedMemoryKind; scope?: RoutedMemoryScope; project?: string }
  | ({ action: "correct_memory"; content: string; kind?: RoutedMemoryKind; expectedContent: string } & RoutedMemorySelector)
  | ({ action: "forget"; expectedContent: string } & RoutedMemorySelector)
  | ({ action: "pin_memory"; pinned: boolean; expectedContent: string } & RoutedMemorySelector)
  | { action: "save_workflow"; workflowId?: string; name: string; description?: string; body: string; expectedBody?: string }
  | { action: "archive_workflow" | "restore_workflow"; workflowId: string; expectedBody: string }
  | { action: "pin_workflow"; workflowId: string; pinned: boolean; expectedBody: string }
  | { action: "set_learning"; automaticLearning: boolean };
export interface RoutedLearningNativeSnapshot {
  fingerprint: string;
  memories: Array<{ id: string; content: string; createdAt: number; kind: RoutedMemoryKind; origin: RoutedMemoryOrigin }>;
}
export interface RoutedLearningSnapshot {
  fingerprint: string;
  stores: Array<{ scope: RoutedMemoryScope; project?: string; agentId: string; snapshot: RoutedLearningNativeSnapshot }>;
}
export interface RoutedLearningPrepared { snapshot: RoutedLearningSnapshot; state: RoutedLearningState }
export interface RoutedLearningEvidence { id: string; role: "user" | "assistant" | "tool"; content: string }
export type RoutedLearningMemoryChange =
  | { action: "create"; scope?: RoutedMemoryScope; project?: string; content: string; kind: RoutedMemoryKind; sourceEvidenceIds: string[] }
  | { action: "update"; scope?: RoutedMemoryScope; project?: string; id: string; content: string; kind: RoutedMemoryKind; sourceEvidenceIds: string[] }
  | { action: "remove"; scope?: RoutedMemoryScope; project?: string; id: string; sourceEvidenceIds: string[] };
export type RoutedLearningWorkflowChange =
  | { action: "create"; name: string; description?: string; body: string; sourceEvidenceIds: string[] }
  | { action: "update"; id: string; name: string; description?: string; body: string; sourceEvidenceIds: string[] };
export interface RoutedLearningApplyArgs {
  id: string;
  snapshot: RoutedLearningSnapshot;
  memories: RoutedLearningMemoryChange[];
  workflows: RoutedLearningWorkflowChange[];
  evidence: RoutedLearningEvidence[];
}
export interface RoutedLearningApplyResult {
  outcome: "committed" | "stale" | "invalid" | "disabled";
  state: RoutedLearningState;
}

/** Reject malformed host replies before displaying or reusing memory selectors. */
export function parseRoutedLearningState(value: unknown): RoutedLearningState | null {
  if (value == null || typeof value !== "object" || Array.isArray(value)) return null;
  const state = value as Record<string, unknown>;
  const string = (input: unknown, limit: number) => typeof input === "string" && input.length <= limit;
  const evidence = (input: unknown) => input === undefined || Array.isArray(input) && input.length <= 32 && input.every(id => string(id, 160));
  const memory = (input: unknown) => {
    if (input == null || typeof input !== "object" || Array.isArray(input)) return false;
    const record = input as Record<string, unknown>;
    return string(record.id, 64) && string(record.content, 2_000) && string(record.agentId, 160)
      && (record.kind === "profile" || record.kind === "log")
      && ["agent", "user", "project"].includes(String(record.scope))
      && (record.project === undefined || string(record.project, 160))
      && ["explicit", "synthesis", "legacy"].includes(String(record.origin))
      && typeof record.createdAt === "number" && Number.isFinite(record.createdAt)
      && typeof record.pinned === "boolean" && evidence(record.sourceEvidenceIds);
  };
  const workflow = (input: unknown) => {
    if (input == null || typeof input !== "object" || Array.isArray(input)) return false;
    const record = input as Record<string, unknown>;
    return string(record.id, 160) && string(record.name, 80) && string(record.description, 1_536) && string(record.body, 100_000)
      && ["workflow", "managed", "plugin", "automation"].includes(String(record.source))
      && ["explicit", "learned", "installed"].includes(String(record.origin))
      && typeof record.isEnabledForAgent === "boolean" && typeof record.pinned === "boolean"
      && typeof record.useCount === "number" && Number.isSafeInteger(record.useCount) && record.useCount >= 0
      && typeof record.revision === "number" && Number.isSafeInteger(record.revision) && record.revision >= 1
      && (record.creatorAgentId === undefined || string(record.creatorAgentId, 160)) && evidence(record.sourceEvidenceIds);
  };
  if (!Array.isArray(state.memories) || state.memories.length > 2_000 || !state.memories.every(memory)
    || !Array.isArray(state.workflows) || state.workflows.length > 1_000 || !state.workflows.every(workflow)
    || !Array.isArray(state.archivedWorkflows) || state.archivedWorkflows.length > 1_000 || !state.archivedWorkflows.every(workflow)
    || !Array.isArray(state.projects) || !state.projects.every(project => string(project, 160))
    || state.settings == null || typeof state.settings !== "object" || typeof (state.settings as Record<string, unknown>).automaticLearning !== "boolean") return null;
  return value as RoutedLearningState;
}
