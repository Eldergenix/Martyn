import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { OPENAI_MODEL_ID } from "../shared/inference-provider-models.js";
import { providerMessagesToResponsesInput } from "../host/extensions/inference/provider-message-input.js";
import { withAutomationFileLock } from "../shared/node/automation-process-lease.js";

type Item = Record<string, any>;
type Message = { role: string; content: string | readonly unknown[] };
export interface RoutedResponseScope { accountId: string; conversationId: string; memberId: string; branchId?: string }
type State = { version: 1; scope: string; model: string; policy: string; messages: readonly Message[]; inputItems: readonly Item[]; responseId: string };
/** Private input evidence for one prior provider state, never a transcript field. */
export interface RoutedResponsePreTurnSnapshot {
  readonly version: 1;
  readonly sourceScope: RoutedResponseScope;
  readonly state: State;
  readonly integrity: string;
}
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const MAX_SNAPSHOT_BYTES = 16 * 1024 * 1024;
const MAX_MESSAGES = 2_000;
const MAX_INPUT_ITEMS = 16_384;
const HASH = /^[a-f0-9]{64}$/;
const record = (value: unknown): Record<string, unknown> | undefined => value != null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const scopeId = (value: unknown) => typeof value === "string" && value.length > 0 && value.length <= 500 && !value.includes("\0");
function validScope(value: unknown): value is RoutedResponseScope {
  const scope = record(value);
  return scope != null && Object.keys(scope).every(key => ["accountId", "conversationId", "memberId", "branchId"].includes(key))
    && scopeId(scope.accountId) && scopeId(scope.conversationId) && scopeId(scope.memberId)
    && (scope.branchId === undefined || scopeId(scope.branchId));
}
function boundedJson(value: unknown): boolean {
  let nodes = 0;
  const ancestors = new Set<object>();
  const valid = (item: unknown, depth: number): boolean => {
    if (++nodes > 200_000 || depth > 64) return false;
    if (item === null || typeof item === "string" || typeof item === "boolean") return true;
    if (typeof item === "number") return Number.isFinite(item);
    if (typeof item !== "object" || ancestors.has(item)) return false;
    if (!Array.isArray(item) && Object.getPrototypeOf(item) !== Object.prototype && Object.getPrototypeOf(item) !== null) return false;
    if (Object.getOwnPropertySymbols(item).length > 0) return false;
    if (Array.isArray(item)) {
      const keys = Object.keys(item);
      if (keys.length !== item.length || keys.some((key, index) => key !== String(index))) return false;
    }
    ancestors.add(item);
    const descriptors = Object.getOwnPropertyDescriptors(item);
    const values = Object.entries(descriptors).filter(([key]) => !Array.isArray(item) || key !== "length");
    const result = values.every(([, descriptor]) => descriptor.enumerable && "value" in descriptor && valid(descriptor.value, depth + 1));
    ancestors.delete(item);
    return result;
  };
  if (!valid(value, 0)) return false;
  try { return Buffer.byteLength(JSON.stringify(value), "utf8") <= MAX_SNAPSHOT_BYTES; }
  catch { return false; }
}
function validatedState(value: unknown, key: string): State | undefined {
  const state = record(value);
  if (state == null || !boundedJson(state) || state.version !== 1 || state.scope !== key || state.model !== OPENAI_MODEL_ID
    || typeof state.policy !== "string" || !HASH.test(state.policy) || typeof state.responseId !== "string" || !state.responseId || state.responseId.length > 512
    || !Array.isArray(state.messages) || state.messages.length === 0 || state.messages.length > MAX_MESSAGES
    || !Array.isArray(state.inputItems) || state.inputItems.length === 0 || state.inputItems.length > MAX_INPUT_ITEMS
    || Object.keys(state).some(key => !["version", "scope", "model", "policy", "messages", "inputItems", "responseId"].includes(key))) return;
  if (state.messages.some(raw => {
    const message = record(raw);
    return message == null || typeof message.role !== "string" || !["system", "developer", "assistant", "user"].includes(message.role)
      || (typeof message.content !== "string" && !Array.isArray(message.content)) || Object.keys(message).some(key => key !== "role" && key !== "content");
  }) || state.inputItems.some(raw => {
    const item = record(raw);
    if (item == null) return true;
    if (typeof item.type === "string") return !item.type || item.type.length > 128;
    return item.type !== undefined || typeof item.role !== "string" || !["system", "developer", "assistant", "user"].includes(item.role)
      || (typeof item.content !== "string" && !Array.isArray(item.content));
  })) return;
  return state as unknown as State;
}

/** Private provider replay is never projected into transcripts, copy, or exports. */
export function createRoutedResponseState(dataDir: string, scope: RoutedResponseScope) {
  const boundScope = { ...scope };
  if (boundScope.branchId === undefined) delete boundScope.branchId;
  const key = digest(boundScope), path = join(dataDir, "response-state", `${key}.json`);
  const compatibleState = async (messages: readonly Message[], policy: unknown, bounded = false): Promise<State | undefined> => {
    try {
      if (bounded) {
        const file = await stat(path);
        if (!file.isFile() || file.size > MAX_SNAPSHOT_BYTES) return;
      }
      const text = await readFile(path, "utf8");
      if (bounded && Buffer.byteLength(text, "utf8") > MAX_SNAPSHOT_BYTES) return;
      const state = JSON.parse(text) as State;
      if (state.version !== 1 || state.scope !== key || state.model !== OPENAI_MODEL_ID || state.policy !== digest(policy) || !Array.isArray(state.messages) || !Array.isArray(state.inputItems)) return;
      if (bounded && validatedState(state, key) == null) return;
      // Reuse only an exact append to the same logical context. Compaction,
      // profile/catalog changes, edits and different group projections reset it.
      if (!state.messages.length || messages.length <= state.messages.length || digest(messages.slice(0, state.messages.length)) !== digest(state.messages)) return;
      if (messages[state.messages.length]?.role !== "user") return;
      return state;
    } catch { return; }
  };
  const persist = async (content: State, assertCurrent: () => void, seed = false): Promise<void> => {
    assertCurrent();
    await withAutomationFileLock(path, async () => {
      assertCurrent();
      if (seed) {
        try {
          if ((await stat(path)).size > MAX_SNAPSHOT_BYTES) throw new Error("This branch already has private response state.");
          const existing = await readFile(path, "utf8");
          if (existing === JSON.stringify(content)) return;
          throw new Error("This branch already has private response state.");
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
      }
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      const temporary = `${path}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, JSON.stringify(content), { mode: 0o600 });
        assertCurrent();
        await rename(temporary, path);
      } finally { await rm(temporary, { force: true }); }
    });
  };
  return {
    async resume(messages: readonly Message[], policy: unknown): Promise<readonly Item[] | undefined> {
      try {
        const state = await compatibleState(messages, policy);
        if (state == null) return;
        return [...state.inputItems, ...providerMessagesToResponsesInput(messages.slice(state.messages.length))];
      } catch { return; }
    },
    async capturePreTurn(messages: readonly Message[], policy: unknown): Promise<RoutedResponsePreTurnSnapshot | undefined> {
      if (!validScope(boundScope)) return;
      const state = await compatibleState(messages, policy, true);
      if (state == null) return;
      const snapshot = { version: 1 as const, sourceScope: boundScope, state };
      const captured = { ...snapshot, integrity: digest(snapshot) };
      if (!boundedJson(captured)) return;
      return JSON.parse(JSON.stringify(captured)) as RoutedResponsePreTurnSnapshot;
    },
    async seedPreTurn(snapshot: RoutedResponsePreTurnSnapshot, assertCurrent: () => void): Promise<void> {
      assertCurrent();
      const captured = record(snapshot);
      if (!validScope(boundScope) || !boundScope.branchId || captured == null || !boundedJson(captured)) throw new Error("A valid new branch scope is required for private response state.");
      const sourceScope = captured.sourceScope;
      if (captured.version !== 1 || !validScope(sourceScope) || sourceScope.accountId !== boundScope.accountId
        || sourceScope.conversationId !== boundScope.conversationId || sourceScope.memberId !== boundScope.memberId || sourceScope.branchId === boundScope.branchId
        || typeof captured.integrity !== "string" || !HASH.test(captured.integrity)
        || Object.keys(captured).some(key => !["version", "sourceScope", "state", "integrity"].includes(key))) throw new Error("The private response snapshot does not belong to this branch's conversation.");
      const state = validatedState(captured.state, digest(sourceScope));
      if (state == null || captured.integrity !== digest({ version: captured.version, sourceScope, state })) throw new Error("The private response snapshot is invalid or changed.");
      const cloned = JSON.parse(JSON.stringify(state)) as State;
      await persist({ ...cloned, scope: key }, assertCurrent, true);
    },
    async save(state: { messages: readonly Message[]; policy: unknown; inputItems: readonly Item[]; responseId: string }, assertCurrent: () => void): Promise<void> {
      assertCurrent();
      await persist({ version: 1, scope: key, model: OPENAI_MODEL_ID, policy: digest(state.policy), messages: state.messages, inputItems: state.inputItems, responseId: state.responseId }, assertCurrent);
    },
  };
}
