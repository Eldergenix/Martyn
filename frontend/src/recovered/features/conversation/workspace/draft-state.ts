import type { AgentDesktopBridge } from "../../../contracts/desktop-bridge";
import { areComposerDraftsEqual, parseComposerDraft, type ComposerDraft } from "./model";

// Immutable root: ef4e9831b65d39633f09c9ad0c083b98b7ebf52e3bb558182aee5bde31f876fa
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=4769359 (composer-drafts slice metadata)
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=4771060 (per-agent draft/recovery store)
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=4773604 (mounted draft lifecycle)

export const COMPOSER_DRAFT_SLICE = {
  slice: "composer-drafts",
  schemaVersion: 1,
  scope: "client-persisted",
  accountSensitive: true
} as const;

export interface ComposerDraftSnapshot {
  readonly draft: ComposerDraft | null;
  readonly recovery: ComposerDraft | null;
}

export interface ComposerDraftSnapshotStore {
  get(): ComposerDraftSnapshot;
  subscribe(listener: () => void): () => void;
}

export interface ComposerDraftPersistence {
  read(accountSlot: string): Promise<string | null>;
  write(accountSlot: string, value: ComposerDraftEnvelope): Promise<void>;
  clear(accountSlot: string): Promise<void>;
}

export interface ComposerDraftEnvelope {
  agents: Record<string, ComposerDraftSnapshot & { readonly draftId: string | null }>;
}

export interface ComposerDraftStateStore {
  snapshotsFor(agentKey: string): ComposerDraftSnapshotStore;
  setDraft(agentKey: string, draft: ComposerDraft): void;
  identifyDraft(input: { agentId: string; draft: ComposerDraft }): { agentId: string; draftId: string } | null;
  clearDraftIfCurrent(input: { agentId: string; draftId: string }): boolean;
  clearDraftIfMatches(input: { agentId: string; draft: ComposerDraft }): boolean;
  clearDraft(agentKey: string): void;
  recoverDraft(agentKey: string, draft: ComposerDraft): void;
  clearRecovery(agentKey: string): void;
  flush(): Promise<void>;
  restore(accountSlot: string | null): Promise<void>;
  reset(): void;
  dispose(): void;
}

const EMPTY_SNAPSHOT: ComposerDraftSnapshot = { draft: null, recovery: null };
const EMPTY_RECORD = { draft: null, draftId: null, recovery: null } as const;
const DRAFT_SAVE_WINDOW_MS = 200;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function encodeAccountSlot(accountSlot: string): string {
  return encodeURIComponent(accountSlot).replaceAll(".", "%2E");
}

export function composerDraftPersistenceKey(accountSlot: string): string {
  if (accountSlot.length === 0) throw new Error("accountSlot must not be empty");
  return `sand.client.slice.account.${encodeAccountSlot(accountSlot)}.${COMPOSER_DRAFT_SLICE.slice}`;
}

function cloneDraft(draft: ComposerDraft | null): ComposerDraft | null {
  if (draft == null) return null;
  return {
    prompt: draft.prompt,
    attachments: draft.attachments.map(({ path, name, size, mimeType }) => ({ path, name, ...(size === undefined ? {} : { size }), ...(mimeType === undefined ? {} : { mimeType }) })),
    ...(draft.richText === undefined ? {} : { richText: draft.richText }),
    ...(draft.replyToId === undefined ? {} : { replyToId: draft.replyToId }),
    ...(draft.isFork === undefined ? {} : { isFork: draft.isFork })
  };
}

function cloneSnapshot(snapshot: ComposerDraftSnapshot): ComposerDraftSnapshot {
  return { draft: cloneDraft(snapshot.draft), recovery: cloneDraft(snapshot.recovery) };
}

function parseEnvelope(value: string | null):
  | { kind: "absent" }
  | { kind: "corrupt" }
  | { kind: "envelope"; schemaVersion: number; value: unknown } {
  if (value == null) return { kind: "absent" };
  try {
    const parsed: unknown = JSON.parse(value);
    if (!isRecord(parsed) || typeof parsed.schemaVersion !== "number" || !("value" in parsed)) return { kind: "corrupt" };
    return { kind: "envelope", schemaVersion: parsed.schemaVersion, value: parsed.value };
  } catch {
    return { kind: "corrupt" };
  }
}

function parsePersistedValue(value: unknown): Map<string, { draft: ComposerDraft | null; draftId: string | null; recovery: ComposerDraft | null }> | null {
  if (!isRecord(value) || !isRecord(value.agents)) return null;
  const result = new Map<string, { draft: ComposerDraft | null; draftId: string | null; recovery: ComposerDraft | null }>();
  for (const [agentKey, raw] of Object.entries(value.agents)) {
    if (agentKey.length === 0 || !isRecord(raw)) return null;
    const draft = raw.draft == null ? null : parseComposerDraft(raw.draft);
    const recovery = raw.recovery == null ? null : parseComposerDraft(raw.recovery);
    if ((raw.draft != null && draft == null) || (raw.recovery != null && recovery == null)) return null;
    const draftId = raw.draftId == null ? null : typeof raw.draftId === "string" && raw.draftId.length > 0 ? raw.draftId : null;
    if (raw.draftId != null && draftId == null || draft == null && draftId != null) return null;
    if (draft == null && recovery == null) continue;
    result.set(agentKey, { draft, draftId, recovery });
  }
  return result;
}

function mergeRestoringDrafts(stored: ReturnType<typeof parseEnvelope>, value: ComposerDraftEnvelope, editedAgentKeys: ReadonlySet<string>): ComposerDraftEnvelope {
  const restored = stored.kind === "envelope" && stored.schemaVersion === COMPOSER_DRAFT_SLICE.schemaVersion
    ? parsePersistedValue(stored.value) : null;
  const agents: ComposerDraftEnvelope["agents"] = Object.fromEntries(restored ?? []);
  for (const agentKey of editedAgentKeys) {
    if (value.agents[agentKey] == null) delete agents[agentKey];
    else agents[agentKey] = value.agents[agentKey];
  }
  return { agents };
}

function draftId(): string {
  const crypto = globalThis.crypto;
  return crypto?.randomUUID != null
    ? crypto.randomUUID()
    : `d-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createComposerDraftPersistence(clientPersistence: AgentDesktopBridge["clientPersistence"]): ComposerDraftPersistence {
  return {
    async read(accountSlot) {
      return clientPersistence.read(composerDraftPersistenceKey(accountSlot));
    },
    async write(accountSlot, value) {
      await clientPersistence.write(
        composerDraftPersistenceKey(accountSlot),
        JSON.stringify({ schemaVersion: COMPOSER_DRAFT_SLICE.schemaVersion, value })
      );
    },
    clear: (accountSlot) => clientPersistence.remove(composerDraftPersistenceKey(accountSlot))
  };
}

export function createComposerDraftStateStore(persistence: ComposerDraftPersistence): ComposerDraftStateStore {
  const records = new Map<string, { draft: ComposerDraft | null; draftId: string | null; recovery: ComposerDraft | null }>();
  const snapshots = new Map<string, { snapshot: ComposerDraftSnapshot; listeners: Set<() => void> }>();
  let accountSlot: string | null = null;
  let generation = 0;
  let disposed = false;
  let writes = Promise.resolve();
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingWrite = false;
  let saveDue = false;
  let writing = false;
  let restoring: { saved: Promise<ReturnType<typeof parseEnvelope>>; editedAgentKeys: Set<string> } | null = null;

  const snapshotFor = (agentKey: string) => {
    const existing = snapshots.get(agentKey);
    if (existing != null) return existing;
    const created = { snapshot: EMPTY_SNAPSHOT, listeners: new Set<() => void>() };
    snapshots.set(agentKey, created);
    return created;
  };
  const notify = (agentKey: string, next: ComposerDraftSnapshot) => {
    const state = snapshotFor(agentKey);
    state.snapshot = cloneSnapshot(next);
    for (const listener of [...state.listeners]) listener();
  };
  const currentRecord = (agentKey: string) => records.get(agentKey) ?? EMPTY_RECORD;
  const serialize = (): ComposerDraftEnvelope => {
    const agents: ComposerDraftEnvelope["agents"] = {};
    for (const [agentKey, record] of records) {
      if (record.draft == null && record.recovery == null) continue;
      agents[agentKey] = { draft: cloneDraft(record.draft), draftId: record.draftId, recovery: cloneDraft(record.recovery) };
    }
    return { agents };
  };
  const cancelSaveTimer = () => {
    if (saveTimer != null) clearTimeout(saveTimer);
    saveTimer = null;
  };
  const enqueuePersistence = (operation: () => Promise<void>) => {
    const wasWriting = writing;
    writing = true;
    // Dispatch the first IPC write immediately when flushing on pagehide or
    // beforeunload. Further writes stay ordered behind the captured account.
    const next = (wasWriting ? writes.then(operation) : operation()).catch(() => {});
    writes = next;
    void next.then(() => {
      if (writes !== next) return;
      writing = false;
      if (saveDue) writePending();
    });
  };
  const enqueueSnapshot = (slot: string, value: ComposerDraftEnvelope) => {
    const restoreState = restoring;
    const editedAgentKeys = new Set(restoreState?.editedAgentKeys);
    enqueuePersistence(async () => {
      // A flush can happen before restore finishes, including on an account
      // switch. Merge the captured edits into that slot's saved copy so other
      // chats cannot be erased by an incomplete in-memory envelope.
      const snapshot = restoreState == null ? value : mergeRestoringDrafts(await restoreState.saved, value, editedAgentKeys);
      await persistence.write(slot, snapshot);
    });
  };
  const writePending = () => {
    if (!pendingWrite || accountSlot == null || disposed) return;
    if (writing) return;
    pendingWrite = false;
    saveDue = false;
    enqueueSnapshot(accountSlot, serialize());
  };
  const flush = (): Promise<void> => {
    cancelSaveTimer();
    saveDue = false;
    if (pendingWrite && accountSlot != null && !disposed) {
      pendingWrite = false;
      // Capture before a restore/reset/dispose clears the live records. A
      // delayed write must never serialize drafts from the next account.
      enqueueSnapshot(accountSlot, serialize());
    }
    return writes;
  };
  const enqueueWrite = (immediate = false) => {
    if (accountSlot == null || disposed) return;
    pendingWrite = true;
    if (immediate) {
      void flush();
      return;
    }
    if (saveTimer != null || saveDue) return;
    // A fixed window bounds autosave latency even during continuous typing.
    // A slow in-flight save retains only the latest unsaved records.
    saveTimer = setTimeout(() => {
      saveTimer = null;
      saveDue = true;
      writePending();
    }, DRAFT_SAVE_WINDOW_MS);
  };
  const replace = (agentKey: string, next: { draft: ComposerDraft | null; draftId: string | null; recovery: ComposerDraft | null }, immediate = false) => {
    restoring?.editedAgentKeys.add(agentKey);
    if (next.draft == null && next.recovery == null) records.delete(agentKey);
    else records.set(agentKey, { draft: cloneDraft(next.draft), draftId: next.draftId, recovery: cloneDraft(next.recovery) });
    notify(agentKey, { draft: next.draft, recovery: next.recovery });
    enqueueWrite(immediate);
  };
  const isCurrent = (expectedGeneration: number, expectedAccount: string): boolean =>
    !disposed && generation === expectedGeneration && accountSlot === expectedAccount;

  return {
    snapshotsFor(agentKey) {
      const state = snapshotFor(agentKey);
      return {
        get: () => state.snapshot,
        subscribe(listener) {
          state.listeners.add(listener);
          return () => state.listeners.delete(listener);
        }
      };
    },
    setDraft(agentKey, draft) {
      if (disposed || agentKey.length === 0) return;
      const current = currentRecord(agentKey);
      if (draft.prompt.trim().length === 0 && draft.attachments.length === 0) {
        if (current.draft == null) return;
        replace(agentKey, { draft: null, draftId: null, recovery: current.recovery }, true);
        return;
      }
      if (current.draft != null && areComposerDraftsEqual(current.draft, draft)) return;
      replace(agentKey, { draft, draftId: draftId(), recovery: current.recovery });
    },
    identifyDraft({ agentId, draft }) {
      if (disposed || agentId.length === 0) return null;
      const current = currentRecord(agentId);
      return current.draft != null && current.draftId != null && areComposerDraftsEqual(current.draft, draft)
        ? { agentId, draftId: current.draftId }
        : null;
    },
    clearDraftIfCurrent({ agentId, draftId: currentDraftId }) {
      if (disposed || agentId.length === 0) return false;
      const current = currentRecord(agentId);
      if (current.draft == null || current.draftId !== currentDraftId) return false;
      replace(agentId, { draft: null, draftId: null, recovery: current.recovery }, true);
      return true;
    },
    clearDraftIfMatches({ agentId, draft }) {
      if (disposed || agentId.length === 0) return false;
      const current = currentRecord(agentId);
      if (current.draft == null || !areComposerDraftsEqual(current.draft, draft)) return false;
      replace(agentId, { draft: null, draftId: null, recovery: current.recovery }, true);
      return true;
    },
    clearDraft(agentKey) {
      if (disposed || agentKey.length === 0) return;
      const current = currentRecord(agentKey);
      if (current.draft != null) replace(agentKey, { draft: null, draftId: null, recovery: current.recovery }, true);
    },
    recoverDraft(agentKey, recovery) {
      if (disposed || agentKey.length === 0 || recovery.prompt.trim().length === 0 && recovery.attachments.length === 0) return;
      const current = currentRecord(agentKey);
      replace(agentKey, current.draft == null
        ? { draft: recovery, draftId: draftId(), recovery: current.recovery }
        : { draft: current.draft, draftId: current.draftId, recovery }, true);
    },
    clearRecovery(agentKey) {
      if (disposed || agentKey.length === 0) return;
      const current = currentRecord(agentKey);
      if (current.recovery != null) replace(agentKey, { draft: current.draft, draftId: current.draftId, recovery: null }, true);
    },
    flush,
    async restore(nextAccountSlot) {
      if (disposed) return;
      const previousWrites = flush();
      generation += 1;
      const expectedGeneration = generation;
      const saved = nextAccountSlot == null ? null : previousWrites.then(() => persistence.read(nextAccountSlot)).then(parseEnvelope);
      const restoreState = saved == null ? null : { saved, editedAgentKeys: new Set<string>() };
      restoring = restoreState;
      accountSlot = nextAccountSlot;
      records.clear();
      for (const agentKey of snapshots.keys()) notify(agentKey, EMPTY_SNAPSHOT);
      if (restoreState == null || nextAccountSlot == null) return;
      const stored = await restoreState.saved;
      if (!isCurrent(expectedGeneration, nextAccountSlot)) return;
      if (stored.kind === "absent") { restoring = null; return; }
      if (stored.kind === "corrupt" || stored.schemaVersion !== COMPOSER_DRAFT_SLICE.schemaVersion) {
        restoring = null;
        if (restoreState.editedAgentKeys.size > 0) enqueueWrite(true);
        else enqueuePersistence(() => persistence.clear(nextAccountSlot));
        return;
      }
      const restored = parsePersistedValue(stored.value);
      if (restored == null) {
        restoring = null;
        if (restoreState.editedAgentKeys.size > 0) enqueueWrite(true);
        else enqueuePersistence(() => persistence.clear(nextAccountSlot));
        return;
      }
      for (const [agentKey, record] of restored) {
        // An edit made while the disk read was pending belongs to the current
        // account and wins over the older saved copy, including draft clears.
        if (restoreState.editedAgentKeys.has(agentKey)) continue;
        records.set(agentKey, record);
        notify(agentKey, { draft: record.draft, recovery: record.recovery });
      }
      restoring = null;
      if (restoreState.editedAgentKeys.size > 0) enqueueWrite();
    },
    reset() {
      void flush();
      generation += 1;
      restoring = null;
      accountSlot = null;
      records.clear();
      for (const agentKey of snapshots.keys()) notify(agentKey, EMPTY_SNAPSHOT);
    },
    dispose() {
      if (disposed) return;
      void flush();
      disposed = true;
      generation += 1;
      restoring = null;
      accountSlot = null;
      records.clear();
      for (const state of snapshots.values()) state.listeners.clear();
      snapshots.clear();
    }
  };
}
