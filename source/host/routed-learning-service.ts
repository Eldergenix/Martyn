import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { withAutomationFileLock } from "../shared/node/automation-process-lease.js";
import { parseWorkflowFile, serializeWorkflowFile, WORKFLOW_MAX_PER_AGENT, type WorkflowRecord } from "../shared/workflow-model.js";
import { SAND_AUTO_REVIEW_SECRET_VALUE_PATTERN } from "../shared/sand-auto-review-redact.js";
import type {
  RoutedLearningApplyArgs, RoutedLearningApplyResult, RoutedLearningMemory, RoutedLearningOperation,
  RoutedLearningPrepared, RoutedLearningSnapshot, RoutedLearningState, RoutedLearningWorkflow,
  RoutedMemoryScope, RoutedMemorySelector,
} from "../shared/routed-learning.js";
import { normalizeMemoryContent } from "./runner/sand-memory.js";
import { isSafeFolderId } from "./storage/folder-id.js";
import { AgentProjectMembership } from "./extensions/memory/project-membership.js";
import {
  FileMemoryStore, getProjectMemoryShardDir, getUserMemoryShardDir, MemoryService,
  projectDirExists, type SynthesisChange,
} from "./extensions/memory/memory-service.js";

interface MemoryMetadata { pinned?: boolean; sourceEvidenceIds?: string[] }
interface WorkflowMetadata {
  origin: "explicit" | "learned";
  creatorAgentId?: string;
  pinned: boolean;
  revision: number;
  useCount: number;
  sourceEvidenceIds?: string[];
  bodyHash?: string;
  usedEntryIds?: string[];
  scoped?: boolean;
}
interface LearningMetadata {
  version: 1;
  generation: number;
  memories: Record<string, MemoryMetadata>;
  workflows: Record<string, WorkflowMetadata>;
  settings: Record<string, { automaticLearning: boolean }>;
}
interface StoreRef { scope: RoutedMemoryScope; project?: string; agentId: string; store: FileMemoryStore }
interface Access { id: string; agentDir: string; rosterIds: Set<string>; projects: string[] }

const MAX_MEMORIES = 2_000;
const MAX_CHANGES = 32;
const MAX_WORKFLOW_BODY = 16_000;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const record = (value: unknown): value is Record<string, unknown> => value != null && typeof value === "object" && !Array.isArray(value);
const safeId = (value: unknown): value is string => isSafeFolderId(value) && value.length <= 160 && value === value.trim();
const dictionary = <T>(value: Record<string, T> = {}): Record<string, T> => Object.assign(Object.create(null), value);
const memoryKey = (scope: RoutedMemoryScope, agentId: string, id: string, project?: string) => JSON.stringify([scope, project ?? "", agentId, id]);

/** Reject actual credential literals while retaining ordinary permission instructions. */
export function routedLearningContainsCredentials(value: string): boolean {
  if (value.split(/[\s"'`]+/).some(token => SAND_AUTO_REVIEW_SECRET_VALUE_PATTERN.test(token))) return true;
  if (/\bBearer\s+[A-Za-z0-9._~+/-]{8,}={0,2}\b/i.test(value)
    || /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/.test(value)
    || /\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|authorization)\s*[:=]\s*["']?[^\s"'<>\[\]]{6,}/i.test(value)
    || /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/.test(value)) return true;
  for (const raw of value.match(/https?:\/\/[^\s"'`]+/gi) ?? []) {
    try { const url = new URL(raw); if (url.username || url.password || [...url.searchParams].some(([key, content]) => /^(?:key|api_key|token|access_token|secret|signature|password)$/i.test(key) && content.length > 0)) return true; } catch {}
  }
  return false;
}

function checkedChild(root: string, ...parts: string[]): string {
  const target = resolve(root, ...parts), rel = relative(root, target);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`)) throw new Error("Learning storage path is outside its native scope.");
  let current = root;
  for (const part of rel.split(sep)) {
    current = join(current, part);
    try { if (lstatSync(current).isSymbolicLink()) throw new Error("Learning storage cannot follow symbolic links."); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  return target;
}
function readMetadata(path: string): LearningMetadata {
  let raw: string;
  try { raw = readFileSync(path, "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; return { version: 1, generation: 0, memories: dictionary(), workflows: dictionary(), settings: dictionary() }; }
  const value: unknown = JSON.parse(raw);
  if (!record(value) || value.version !== 1 || !Number.isSafeInteger(value.generation) || !record(value.memories) || !record(value.workflows) || !record(value.settings)) throw new Error("Learning metadata is invalid; preserve the file before repairing it.");
  return { version: 1, generation: value.generation as number, memories: dictionary(value.memories as Record<string, MemoryMetadata>), workflows: dictionary(value.workflows as Record<string, WorkflowMetadata>), settings: dictionary(value.settings as Record<string, { automaticLearning: boolean }>) };
}
function writeMetadata(path: string, metadata: LearningMetadata): void {
  metadata.generation++;
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(metadata, null, 2)}\n`, "utf8");
  renameSync(temporary, path);
}
function requireMemoryContent(value: unknown, limit = 2_000): string {
  if (typeof value !== "string" || value.length > limit || !normalizeMemoryContent(value) || routedLearningContainsCredentials(value)) throw new Error("Memory must be a nonempty fact within the length limit and cannot contain credentials.");
  return normalizeMemoryContent(value);
}
function requireWorkflow(value: { name?: unknown; description?: unknown; body?: unknown }): { name: string; description: string; body: string; trigger: null } {
  if (typeof value.name !== "string" || !value.name.trim() || value.name.length > 80 || typeof value.body !== "string" || !value.body.trim() || value.body.length > MAX_WORKFLOW_BODY
    || value.description !== undefined && (typeof value.description !== "string" || value.description.length > 1_536)
    || routedLearningContainsCredentials([value.name, value.description ?? "", value.body].join("\n"))) throw new Error("Workflow requires a name and recipe within the length limits and cannot contain credentials.");
  return { name: value.name.trim(), description: typeof value.description === "string" ? value.description.trim() : "", body: value.body.trim(), trigger: null };
}

export function createRoutedLearningService(options: { memory: MemoryService; manager: Record<string, any>; now?: () => number }) {
  const now = options.now ?? Date.now, manager = options.manager;
  const canonicalRoot = (path: string) => { try { return realpathSync(path); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; return resolve(path); } };
  const sandRoot = canonicalRoot(options.memory.options.sandRoot ?? dirname(options.memory.options.agentsRootDir));
  const agentsRoot = canonicalRoot(options.memory.options.agentsRootDir);
  const metadataPath = checkedChild(sandRoot, ".routed-learning", "metadata.json");
  const workflowRoot = checkedChild(sandRoot, "workflows"), archiveRoot = checkedChild(sandRoot, ".routed-learning", "archived-workflows");
  const locked = <T>(operation: () => Promise<T>) => withAutomationFileLock(metadataPath, operation);

  async function access(id: string): Promise<Access> {
    if (!safeId(id)) throw new Error("A valid existing assistant id is required.");
    const agents: unknown = await manager.listAgents();
    if (!Array.isArray(agents) || !agents.some(agent => record(agent) && agent.id === id)) throw new Error("This assistant is no longer accessible.");
    const agentDir = checkedChild(agentsRoot, id);
    if (!statSync(agentDir).isDirectory()) throw new Error("This assistant's native storage is missing.");
    const rosterIds = new Set(agents.flatMap(agent => record(agent) && safeId(agent.id) ? [agent.id] : []));
    const projects = [...new AgentProjectMembership(agentDir).read()].filter(project => safeId(project) && projectDirExists(sandRoot, project)).sort();
    for (const project of projects) checkedChild(sandRoot, "projects", project);
    return { id, agentDir, rosterIds, projects };
  }
  function storeFor(access: Access, scope: RoutedMemoryScope = "agent", agentId = access.id, project?: string): StoreRef {
    if (!["agent", "user", "project"].includes(scope) || !safeId(agentId) || !access.rosterIds.has(agentId)) throw new Error("Memory scope is not accessible.");
    if (scope === "agent") {
      if (agentId !== access.id) throw new Error("Another assistant's private memory is not accessible here.");
      checkedChild(agentsRoot, agentId, "memory");
      return { scope, agentId, store: options.memory.storeForAgent(agentId) };
    }
    if (scope === "project" && (!safeId(project) || !access.projects.includes(project))) throw new Error("Join the project before accessing its memory.");
    const path = scope === "user" ? getUserMemoryShardDir(sandRoot, agentId) : getProjectMemoryShardDir(sandRoot, project!, agentId);
    checkedChild(sandRoot, relative(sandRoot, path));
    return { scope, agentId, ...(scope === "project" ? { project: project! } : {}), store: new FileMemoryStore(path, options.memory.options.debounce) };
  }
  function storesFor(access: Access): StoreRef[] {
    const stores = [storeFor(access)];
    for (const agentId of [...access.rosterIds].sort()) {
      const shared = storeFor(access, "user", agentId); if (existsSync(shared.store.memoryDir)) stores.push(shared);
      for (const project of access.projects) { const ref = storeFor(access, "project", agentId, project); if (existsSync(ref.store.memoryDir)) stores.push(ref); }
    }
    return stores;
  }
  function decorateWorkflow(workflow: WorkflowRecord, metadata: LearningMetadata): RoutedLearningWorkflow {
    const detail = metadata.workflows[workflow.id];
    const installed = workflow.source === "managed" || workflow.source === "plugin";
    const learned = !installed && detail?.origin === "learned" && detail.bodyHash === hash(workflow.body);
    return {
      id: workflow.id, name: workflow.name, description: workflow.description, body: workflow.body, source: workflow.source,
      isEnabledForAgent: workflow.isEnabledForAgent, createdAt: workflow.createdAt,
      pinned: detail?.pinned === true, useCount: detail != null && Number.isSafeInteger(detail.useCount) ? Math.max(0, detail.useCount) : 0,
      revision: detail != null && Number.isSafeInteger(detail.revision) ? Math.max(1, detail.revision) : 1,
      origin: installed ? "installed" : learned ? "learned" : "explicit",
      ...(detail?.creatorAgentId == null ? {} : { creatorAgentId: detail.creatorAgentId }),
      ...(detail?.sourceEvidenceIds == null ? {} : { sourceEvidenceIds: detail.sourceEvidenceIds }),
    };
  }
  function visibleWorkflow(workflow: RoutedLearningWorkflow, access: Access, metadata: LearningMetadata): boolean {
    // Automatically learned skills belong to the room which supplied the evidence.
    // Other rooms must never see their private descriptions or bodies.
    return metadata.workflows[workflow.id]?.scoped !== true && workflow.origin !== "learned" || workflow.creatorAgentId === access.id;
  }
  function archivedWorkflows(access: Access, metadata: LearningMetadata): RoutedLearningWorkflow[] {
    const result: RoutedLearningWorkflow[] = [];
    for (const id of Object.keys(metadata.workflows).sort()) {
      if (!safeId(id)) continue;
      const directory = checkedChild(archiveRoot, id), path = checkedChild(archiveRoot, id, "SKILL.md");
      let parsed; try { parsed = parseWorkflowFile(readFileSync(path, "utf8")); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
      if (!parsed?.body) continue;
      const workflow = decorateWorkflow({ id, name: parsed.name || id, description: parsed.description, body: parsed.body, source: "workflow", sourceRef: parsed.sourceRef, trigger: null, isEnabledForAgent: false, createdAt: statSync(directory).birthtimeMs, helperScripts: [], filePath: path }, metadata);
      if (visibleWorkflow(workflow, access, metadata)) result.push(workflow);
    }
    return result;
  }
  async function read(access: Access, metadata: LearningMetadata): Promise<RoutedLearningPrepared> {
    const stores = storesFor(access), snapshots = stores.map(ref => ({ scope: ref.scope, ...(ref.project == null ? {} : { project: ref.project }), agentId: ref.agentId, snapshot: ref.store.prepareSynthesis() }));
    const memories: RoutedLearningMemory[] = snapshots.flatMap(({ scope, project, agentId, snapshot }) => snapshot.memories.map(memory => {
      const detail = metadata.memories[memoryKey(scope, agentId, memory.id, project)];
      return { ...memory, scope, agentId, ...(project == null ? {} : { project }), pinned: detail?.pinned === true, ...(detail?.sourceEvidenceIds == null ? {} : { sourceEvidenceIds: detail.sourceEvidenceIds }) };
    })).sort((a, b) => Number(b.pinned) - Number(a.pinned) || Number(b.kind === "profile") - Number(a.kind === "profile") || b.createdAt - a.createdAt).slice(0, MAX_MEMORIES);
    const native: unknown = await manager.getAgentWorkflows(access.id);
    if (!Array.isArray(native)) throw new Error("The native workflow library is unavailable.");
    const workflows = (native as WorkflowRecord[]).map(workflow => decorateWorkflow(workflow, metadata)).filter(workflow => visibleWorkflow(workflow, access, metadata));
    const state: RoutedLearningState = { memories, workflows, archivedWorkflows: archivedWorkflows(access, metadata), projects: access.projects, settings: { automaticLearning: metadata.settings[access.id]?.automaticLearning !== false } };
    return { snapshot: { fingerprint: hash(JSON.stringify({ id: access.id, metadata, snapshots, state })), stores: snapshots }, state };
  }
  function selectMemory(access: Access, selector: RoutedMemorySelector) {
    if (typeof selector.memoryId !== "string" || !/^[a-f0-9]{16}$/.test(selector.memoryId)) throw new Error("Select an existing memory first.");
    const ref = storeFor(access, selector.scope, selector.agentId, selector.project);
    const memory = ref.store.prepareSynthesis().memories.find(memory => memory.id === selector.memoryId);
    if (memory == null) throw new Error("This memory no longer exists. Reload before changing it.");
    return { ref, memory };
  }
  function assertExpected(actual: string, expected: unknown): void {
    if (typeof expected !== "string" || actual !== expected) throw new Error("The saved content changed. Reload it before applying this change.");
  }
  function assertEditableWorkflow(workflow: RoutedLearningWorkflow): void {
    if (workflow.source !== "workflow") throw new Error("Installed skills and routines cannot be changed through learning controls.");
    if (!safeId(workflow.id)) throw new Error("The workflow id is not safe.");
    checkedChild(workflowRoot, workflow.id, "SKILL.md");
  }
  async function saveWorkflow(access: Access, metadata: LearningMetadata, operation: { workflowId?: string; name: string; description?: string; body: string; expectedBody?: string }, origin: "explicit" | "learned", sourceEvidenceIds?: string[]): Promise<RoutedLearningWorkflow> {
    const spec = requireWorkflow(operation), before = (await read(access, metadata)).state.workflows;
    let workflowId = operation.workflowId;
    if (workflowId != null) {
      const current = before.find(workflow => workflow.id === workflowId); if (!current) throw new Error("This workflow is no longer accessible.");
      assertEditableWorkflow(current); assertExpected(current.body, operation.expectedBody);
      await manager.updateAgentWorkflow(access.id, workflowId, spec);
    } else {
      // Reserve archived ids so a native slug creation cannot overwrite an archive
      // when it is restored later. Existing native creation decides the live id.
      const namedArchive = archivedWorkflows(access, metadata).some(workflow => workflow.name.toLocaleLowerCase() === spec.name.toLocaleLowerCase());
      if (origin === "learned" && namedArchive) throw new Error("An archived workflow with this name must stay archived until explicitly restored.");
      const records: WorkflowRecord[] = await manager.createAgentWorkflow(access.id, spec);
      workflowId = records.find(workflow => workflow.source === "workflow" && !before.some(previous => previous.id === workflow.id) && workflow.name === spec.name && workflow.body === spec.body)?.id;
      if (workflowId == null) throw new Error("The native workflow library could not save this recipe.");
    }
    const previous = metadata.workflows[workflowId];
    if (origin === "learned" || previous?.scoped === true) {
      const path = checkedChild(workflowRoot, workflowId, "SKILL.md");
      const parsed = parseWorkflowFile(readFileSync(path, "utf8"));
      if (parsed == null) throw new Error("The saved workflow could not be scoped to its originating assistant.");
      const temporary = `${path}.scope.tmp`;
      writeFileSync(temporary, serializeWorkflowFile({ ...parsed, trigger: null }, { ...parsed.data, learned_for_agent: access.id }), "utf8");
      renameSync(temporary, path);
    }
    const current = (await manager.getAgentWorkflows(access.id) as WorkflowRecord[]).find(workflow => workflow.id === workflowId);
    if (current == null || current.body !== spec.body || current.name !== spec.name) throw new Error("The native workflow save did not complete.");
    metadata.workflows[workflowId] = { origin, creatorAgentId: access.id, scoped: previous?.scoped === true || origin === "learned", pinned: previous?.pinned === true, revision: (previous?.revision ?? 0) + 1, useCount: previous?.useCount ?? 0, bodyHash: hash(current.body), ...(sourceEvidenceIds == null ? {} : { sourceEvidenceIds }), ...(previous?.usedEntryIds == null ? {} : { usedEntryIds: previous.usedEntryIds }) };
    return decorateWorkflow(current, metadata);
  }

  return {
    async getState({ id }: { id: string }): Promise<RoutedLearningState> {
      return locked(async () => { const allowed = await access(id); return (await read(allowed, readMetadata(metadataPath))).state; });
    },
    async prepare({ id }: { id: string }): Promise<RoutedLearningPrepared> {
      return locked(async () => { const allowed = await access(id); return read(allowed, readMetadata(metadataPath)); });
    },
    async mutate({ id, operation }: { id: string; operation: RoutedLearningOperation }): Promise<RoutedLearningState> {
      return locked(async () => {
        const allowed = await access(id), metadata = readMetadata(metadataPath);
        if (operation == null || typeof operation !== "object" || Array.isArray(operation)) throw new Error("A concrete learning operation is required.");
        if (operation.action === "remember") {
          const content = requireMemoryContent(operation.content), kind = operation.kind ?? "profile";
          if (kind !== "profile" && kind !== "log") throw new Error("Memory kind must be profile or log.");
          const ref = storeFor(allowed, operation.scope, allowed.id, operation.project);
          ref.store.addMemory(content, now(), kind);
          const saved = ref.store.prepareSynthesis().memories.find(memory => memory.content === content);
          if (saved != null) { const key = memoryKey(ref.scope, ref.agentId, saved.id, ref.project); metadata.memories[key] = { pinned: metadata.memories[key]?.pinned === true }; }
        } else if (operation.action === "correct_memory" || operation.action === "forget" || operation.action === "pin_memory") {
          const { ref, memory } = selectMemory(allowed, operation);
          assertExpected(memory.content, operation.expectedContent);
          const key = memoryKey(ref.scope, ref.agentId, memory.id, ref.project);
          if (operation.action === "pin_memory") {
            if (typeof operation.pinned !== "boolean") throw new Error("Pin state must be a boolean.");
            if (operation.pinned) ref.store.addMemory(memory.content, memory.createdAt, memory.kind);
            metadata.memories[key] = { ...metadata.memories[key], pinned: operation.pinned };
          } else {
            const content = operation.action === "correct_memory" ? requireMemoryContent(operation.content) : undefined;
            const kind = operation.action === "correct_memory" ? operation.kind ?? memory.kind : memory.kind;
            if (kind !== "profile" && kind !== "log") throw new Error("Memory kind must be profile or log.");
            const wasPinned = metadata.memories[key]?.pinned === true;
            ref.store.removeMemory(memory.id);
            delete metadata.memories[key];
            if (content != null) {
              const added = ref.store.addMemory(content, now(), kind);
              const nextId = added?.id ?? ref.store.prepareSynthesis().memories.find(fact => fact.content === content)?.id;
              if (nextId) metadata.memories[memoryKey(ref.scope, ref.agentId, nextId, ref.project)] = { pinned: wasPinned };
            }
          }
        } else if (operation.action === "save_workflow") {
          await saveWorkflow(allowed, metadata, operation, "explicit");
        } else if (operation.action === "archive_workflow" || operation.action === "restore_workflow" || operation.action === "pin_workflow") {
          const state = (await read(allowed, metadata)).state;
          const collection = operation.action === "restore_workflow" ? state.archivedWorkflows : state.workflows;
          const workflow = collection.find(workflow => workflow.id === operation.workflowId);
          if (!workflow) throw new Error("This workflow is no longer accessible.");
          assertExpected(workflow.body, operation.expectedBody); assertEditableWorkflow(workflow);
          const detail = metadata.workflows[workflow.id] ?? { origin: "explicit", creatorAgentId: allowed.id, revision: 1, useCount: 0, pinned: false, bodyHash: hash(workflow.body) };
          metadata.workflows[workflow.id] = detail;
          if (operation.action === "pin_workflow") {
            if (typeof operation.pinned !== "boolean") throw new Error("Pin state must be a boolean.");
            detail.pinned = operation.pinned;
          } else {
            const live = checkedChild(workflowRoot, workflow.id), archived = checkedChild(archiveRoot, workflow.id);
            const destination = operation.action === "archive_workflow" ? archived : live;
            if (existsSync(destination)) throw new Error("A workflow with this exact id already exists at the destination; its files were preserved.");
            mkdirSync(dirname(destination), { recursive: true });
            // Persist the archive's identity before the atomic move, so an exit
            // after rename cannot leave an undiscoverable recipe directory.
            detail.origin = "explicit";
            writeMetadata(metadataPath, metadata);
            renameSync(operation.action === "archive_workflow" ? live : archived, destination);
            // Move the entire native directory, including helpers; never delete and
            // reconstruct a recipe when archiving or restoring it.
          }
        } else if (operation.action === "set_learning") {
          if (typeof operation.automaticLearning !== "boolean") throw new Error("Automatic learning must be a boolean.");
          metadata.settings[allowed.id] = { automaticLearning: operation.automaticLearning };
        } else throw new Error("This learning operation is not supported.");
        writeMetadata(metadataPath, metadata);
        return (await read(allowed, metadata)).state;
      });
    },
    async recordWorkflowUse({ id, workflowId, entryId }: { id: string; workflowId: string; entryId?: string }): Promise<void> {
      return locked(async () => {
        const allowed = await access(id), metadata = readMetadata(metadataPath);
        const workflow = (await read(allowed, metadata)).state.workflows.find(workflow => workflow.id === workflowId && workflow.isEnabledForAgent);
        if (!workflow) throw new Error("This workflow is not enabled for the current assistant.");
        if (entryId !== undefined && (typeof entryId !== "string" || !entryId || entryId.length > 160)) throw new Error("A valid usage entry id is required.");
        const detail = metadata.workflows[workflowId] ?? { origin: "explicit", creatorAgentId: allowed.id, revision: 1, useCount: 0, pinned: false, bodyHash: hash(workflow.body) };
        if (entryId != null && detail.usedEntryIds?.includes(entryId)) return;
        detail.useCount++;
        if (entryId != null) detail.usedEntryIds = [...(detail.usedEntryIds ?? []), entryId].slice(-256);
        metadata.workflows[workflowId] = detail;
        writeMetadata(metadataPath, metadata);
      });
    },
    async apply(args: RoutedLearningApplyArgs): Promise<RoutedLearningApplyResult> {
      return locked(async () => {
        const allowed = await access(args.id), metadata = readMetadata(metadataPath), current = await read(allowed, metadata);
        const result = (outcome: RoutedLearningApplyResult["outcome"]) => ({ outcome, state: current.state });
        if (!current.state.settings.automaticLearning) return result("disabled");
        if (!record(args.snapshot) || args.snapshot.fingerprint !== current.snapshot.fingerprint) return result("stale");
        if (!Array.isArray(args.memories) || !Array.isArray(args.workflows) || args.memories.length > MAX_CHANGES || args.workflows.length > 4 || !Array.isArray(args.evidence) || args.evidence.length > 32) return result("invalid");
        const evidence = new Set<string>();
        for (const item of args.evidence) {
          if (!record(item) || typeof item.id !== "string" || !item.id || item.id.length > 160 || evidence.has(item.id) || !["user", "assistant", "tool"].includes(item.role) || typeof item.content !== "string" || !item.content.trim() || item.content.length > 16_000) return result("invalid");
          evidence.add(item.id);
        }
        const cited = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0 && value.length <= 32 && value.every(id => typeof id === "string" && evidence.has(id));
        const own = storeFor(allowed), nativeSnapshot = current.snapshot.stores.find(store => store.scope === "agent" && store.agentId === allowed.id)!.snapshot;
        const memoryChanges: SynthesisChange[] = [], changedMemories = new Set<string>(), changedWorkflows = new Set<string>(), createdWorkflowNames = new Set<string>();
        try {
          for (const change of args.memories) {
            if (!record(change) || !cited(change.sourceEvidenceIds) || change.scope !== undefined && change.scope !== "agent" || change.project !== undefined) return result("invalid");
            if (change.action === "create") {
              const content = requireMemoryContent(change.content, 500);
              if (change.kind !== "profile" && change.kind !== "log") return result("invalid");
              memoryChanges.push({ action: "create", content, kind: change.kind });
            } else if (change.action === "update" || change.action === "remove") {
              const memory = current.state.memories.find(memory => memory.scope === "agent" && memory.agentId === allowed.id && memory.id === change.id);
              if (!memory || memory.origin === "explicit" || memory.pinned || changedMemories.has(change.id)) return result("invalid");
              changedMemories.add(change.id);
              if (change.action === "remove") memoryChanges.push({ action: "remove", id: change.id });
              else {
                const content = requireMemoryContent(change.content, 500);
                if (change.kind !== "profile" && change.kind !== "log") return result("invalid");
                memoryChanges.push({ action: "update", id: change.id, content, kind: change.kind });
              }
            } else return result("invalid");
          }
          for (const change of args.workflows) {
            if (!record(change) || !cited(change.sourceEvidenceIds) || change.action !== "create" && change.action !== "update") return result("invalid");
            requireWorkflow(change);
            if (change.action === "update") {
              const workflow = current.state.workflows.find(workflow => workflow.id === change.id);
              if (!workflow || workflow.origin !== "learned" || workflow.pinned || workflow.creatorAgentId !== allowed.id || changedWorkflows.has(change.id)) return result("invalid");
              assertEditableWorkflow(workflow); changedWorkflows.add(change.id);
            } else {
              const name = change.name.trim().toLocaleLowerCase();
              if (createdWorkflowNames.has(name) || [...current.state.workflows, ...current.state.archivedWorkflows].some(workflow => workflow.name.toLocaleLowerCase() === name || workflow.body.trim() === change.body.trim())) return result("invalid");
              createdWorkflowNames.add(name);
            }
          }
          if (createdWorkflowNames.size > 0) {
            let entries: string[] = [];
            try { entries = readdirSync(workflowRoot); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
            let count = 0;
            for (const id of entries) {
              if (!safeId(id)) continue;
              try { if (parseWorkflowFile(readFileSync(checkedChild(workflowRoot, id, "SKILL.md"), "utf8"))?.body) count++; } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT" && (error as NodeJS.ErrnoException).code !== "ENOTDIR") throw error; }
            }
            if (count + createdWorkflowNames.size > WORKFLOW_MAX_PER_AGENT) return result("invalid");
          }
        } catch { return result("invalid"); }
        // All proposals are verified by the coordinator before this RPC, and the
        // host independently fences evidence ids, scope, explicit entries and pins.
        const outcome = own.store.applySynthesis(nativeSnapshot, memoryChanges, now());
        if (outcome !== "committed") return result(outcome);
        for (const change of args.memories) {
          if (change.action === "remove") { delete metadata.memories[memoryKey("agent", allowed.id, change.id)]; continue; }
          const memory = own.store.prepareSynthesis().memories.find(memory => memory.content === normalizeMemoryContent(change.content));
          if (memory != null && memory.origin !== "explicit") metadata.memories[memoryKey("agent", allowed.id, memory.id)] = { pinned: false, sourceEvidenceIds: [...new Set(change.sourceEvidenceIds)] };
          if (change.action === "update" && memory?.id !== change.id) delete metadata.memories[memoryKey("agent", allowed.id, change.id)];
        }
        for (const change of args.workflows) {
          const previous = change.action === "update" ? current.state.workflows.find(workflow => workflow.id === change.id)! : undefined;
          await saveWorkflow(allowed, metadata, { ...change, ...(previous == null ? {} : { workflowId: previous.id, expectedBody: previous.body }) }, "learned", [...new Set(change.sourceEvidenceIds)]);
        }
        writeMetadata(metadataPath, metadata);
        return { outcome: "committed", state: (await read(allowed, metadata)).state };
      });
    },
  };
}
