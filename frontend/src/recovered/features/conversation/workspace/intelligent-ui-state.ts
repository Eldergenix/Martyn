import { useId, useMemo, useSyncExternalStore } from "react";

/** Identity comes from the authenticated transcript, never from model output. */
export interface IntelligentUiStateScope {
  accountKey: string;
  conversationId: string;
  messageId: string;
  blockId: string;
}
export interface IntelligentUiDraftScope extends IntelligentUiStateScope {
  componentId: string;
  schemaSignature: string;
}
export type IntelligentUiDraftValue = string | boolean;
export type IntelligentUiDraftValues = Readonly<Record<string, IntelligentUiDraftValue>>;
export type IntelligentUiDraftField = { type: "boolean" }
  | { type: "number"; min: number; max: number }
  | { type: "choice"; options: readonly string[] };
export type IntelligentUiDraftFields = Readonly<Record<string, IntelligentUiDraftField>>;
export interface IntelligentUiDraftStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
export interface IntelligentUiDraftHandle {
  get(): IntelligentUiDraftValues;
  subscribe(listener: () => void): () => void;
  setValue(id: string, value: IntelligentUiDraftValue): void;
  reset(): void;
}

export const INTELLIGENT_UI_DRAFT_LIMITS = { entries: 128, accounts: 8, bytes: 262_144, fields: 64 } as const;
const EMPTY: IntelligentUiDraftValues = Object.freeze({});
const IDENTIFIER = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/u;
const NUMERIC = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/u;
type RecordState = { signature: string; fields: IntelligentUiDraftFields; fieldsSignature: string; values: IntelligentUiDraftValues };
type AccountState = { records: Map<string, RecordState>; listeners: Map<string, Set<() => void>> };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function safeId(value: string): boolean {
  return IDENTIFIER.test(value) && value !== "constructor" && value !== "prototype";
}
function fieldsFrom(value: unknown): IntelligentUiDraftFields {
  if (!isRecord(value)) return {};
  const fields: Record<string, IntelligentUiDraftField> = {};
  for (const [id, raw] of Object.entries(value).slice(0, INTELLIGENT_UI_DRAFT_LIMITS.fields)) {
    if (!safeId(id) || !isRecord(raw)) continue;
    if (raw.type === "boolean") fields[id] = { type: "boolean" };
    else if (raw.type === "number" && typeof raw.min === "number" && typeof raw.max === "number"
      && Number.isFinite(raw.min) && Number.isFinite(raw.max) && raw.min < raw.max
      && raw.min >= -1e15 && raw.max <= 1e15) fields[id] = { type: "number", min: raw.min, max: raw.max };
    else if (raw.type === "choice" && Array.isArray(raw.options) && raw.options.length > 0 && raw.options.length <= 64
      && raw.options.every(option => typeof option === "string" && safeId(option))) {
      fields[id] = { type: "choice", options: [...new Set(raw.options as string[])] };
    }
  }
  return fields;
}
/** Content/revision changes do not erase edits when the control contract stays the same. */
export function intelligentUiDraftSchemaSignature(fields: IntelligentUiDraftFields): string {
  return JSON.stringify(Object.entries(fieldsFrom(fields)).sort(([left], [right]) => left.localeCompare(right)));
}
function acceptedValue(value: unknown, field: IntelligentUiDraftField, enforceBounds: boolean): value is IntelligentUiDraftValue {
  if (field.type === "boolean") return typeof value === "boolean";
  if (typeof value !== "string") return false;
  if (field.type === "choice") return field.options.includes(value);
  // Numeric controls can retain blank strings while the user edits. Text/secrets have no draft field type.
  if (value === "") return true;
  if (value.length > 48 || !NUMERIC.test(value)) return false;
  const number = Number(value);
  return Number.isFinite(number) && Math.abs(number) <= 1e15 && (!enforceBounds || number >= field.min && number <= field.max);
}
function valuesFrom(value: unknown, fields: IntelligentUiDraftFields, enforceBounds: boolean): IntelligentUiDraftValues {
  if (!isRecord(value)) return EMPTY;
  const values = Object.fromEntries(Object.entries(fields).flatMap(([id, field]) =>
    Object.hasOwn(value, id) && acceptedValue(value[id], field, enforceBounds) ? [[id, value[id]]] : []));
  return Object.keys(values).length === 0 ? EMPTY : Object.freeze(values);
}
function equalValues(left: IntelligentUiDraftValues, right: IntelligentUiDraftValues): boolean {
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every(key => left[key] === right[key]);
}
function identityFor(scope: IntelligentUiDraftScope): string | null {
  const parts = [scope.accountKey, scope.conversationId, scope.messageId, scope.blockId, scope.componentId];
  if (parts.some(part => typeof part !== "string" || part.length === 0 || part.length > 512)
    || typeof scope.schemaSignature !== "string" || scope.schemaSignature.length > 8_192) return null;
  return JSON.stringify(parts.slice(1));
}
export function intelligentUiDraftStorageKey(accountKey: string): string {
  return `sand.client.slice.account.${encodeURIComponent(accountKey).replaceAll(".", "%2E")}.intelligent-ui-drafts`;
}
function browserStorage(): IntelligentUiDraftStorage | null {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}
function byteLength(value: string): number { return new TextEncoder().encode(value).byteLength; }
function storedIdentity(value: string): boolean {
  try {
    const parts: unknown = JSON.parse(value);
    return Array.isArray(parts) && parts.length === 4
      && parts.every(part => typeof part === "string" && part.length > 0 && part.length <= 512);
  } catch { return false; }
}

/** Local display drafts are separate from model defaults, task status and action approvals. */
export function createIntelligentUiDraftStore(storage: IntelligentUiDraftStorage | null = browserStorage()) {
  const accounts = new Map<string, AccountState>();
  function load(accountKey: string): AccountState {
    const existing = accounts.get(accountKey);
    if (existing) {
      accounts.delete(accountKey); accounts.set(accountKey, existing);
      return existing;
    }
    const account: AccountState = { records: new Map(), listeners: new Map() };
    try {
      const source = storage?.getItem(intelligentUiDraftStorageKey(accountKey));
      if (source && source.length <= INTELLIGENT_UI_DRAFT_LIMITS.bytes && byteLength(source) <= INTELLIGENT_UI_DRAFT_LIMITS.bytes) {
        const parsed: unknown = JSON.parse(source);
        if (isRecord(parsed) && parsed.schemaVersion === 1 && Array.isArray(parsed.entries)) {
          for (const entry of parsed.entries.slice(-INTELLIGENT_UI_DRAFT_LIMITS.entries)) {
            if (!isRecord(entry) || typeof entry.key !== "string" || typeof entry.signature !== "string" || entry.signature.length > 8_192) continue;
            if (!storedIdentity(entry.key)) continue;
            const fields = fieldsFrom(entry.fields), values = valuesFrom(entry.values, fields, true);
            if (values !== EMPTY) account.records.set(entry.key, { signature: entry.signature, fields, fieldsSignature: intelligentUiDraftSchemaSignature(fields), values });
          }
        }
      }
    } catch { /* Corrupt/unavailable storage never prevents interaction. */ }
    accounts.set(accountKey, account);
    while (accounts.size > INTELLIGENT_UI_DRAFT_LIMITS.accounts) accounts.delete(accounts.keys().next().value!);
    return account;
  }
  function publish(account: AccountState, key: string) {
    for (const listener of [...(account.listeners.get(key) ?? [])]) listener();
  }
  function persist(accountKey: string, account: AccountState) {
    if (!storage) return;
    const entries = [...account.records].flatMap(([key, record]) => {
      const values = valuesFrom(record.values, record.fields, true);
      return values === EMPTY ? [] : [{ key, signature: record.signature, fields: record.fields, values }];
    });
    let source = JSON.stringify({ schemaVersion: 1, entries });
    while (byteLength(source) > INTELLIGENT_UI_DRAFT_LIMITS.bytes && entries.length > 0) {
      entries.shift(); source = JSON.stringify({ schemaVersion: 1, entries });
    }
    try { storage.setItem(intelligentUiDraftStorageKey(accountKey), source); } catch { /* Quota/privacy failures leave in-memory drafts usable. */ }
  }
  function touch(account: AccountState, key: string, record: RecordState) {
    account.records.delete(key); account.records.set(key, record);
    while (account.records.size > INTELLIGENT_UI_DRAFT_LIMITS.entries) {
      const oldest = account.records.keys().next().value!;
      account.records.delete(oldest); publish(account, oldest);
    }
  }
  return {
    snapshotsFor(scope: IntelligentUiDraftScope, authoredFields: IntelligentUiDraftFields): IntelligentUiDraftHandle {
      const key = identityFor(scope);
      if (key === null) return { get: () => EMPTY, subscribe: () => () => {}, setValue: () => {}, reset: () => {} };
      const account = load(scope.accountKey), fields = fieldsFrom(authoredFields), fieldsSignature = intelligentUiDraftSchemaSignature(fields);
      let record = account.records.get(key);
      if (!record) {
        record = { signature: scope.schemaSignature, fields, fieldsSignature, values: EMPTY };
        touch(account, key, record);
      } else if (record.signature !== scope.schemaSignature || record.fieldsSignature !== fieldsSignature) {
        const values = valuesFrom(record.values, fields, true);
        record = { signature: scope.schemaSignature, fields, fieldsSignature, values: equalValues(record.values, values) ? record.values : values };
        touch(account, key, record);
        persist(scope.accountKey, account);
      }
      const isCurrent = (current: RecordState | undefined): current is RecordState => current !== undefined
        && current.signature === scope.schemaSignature && current.fieldsSignature === fieldsSignature;
      return {
        get: () => account.records.get(key)?.values ?? EMPTY,
        subscribe(listener) {
          const listeners = account.listeners.get(key) ?? new Set();
          listeners.add(listener); account.listeners.set(key, listeners);
          return () => { listeners.delete(listener); if (listeners.size === 0) account.listeners.delete(key); };
        },
        setValue(id, value) {
          const current = account.records.get(key), field = fields[id];
          if (!isCurrent(current) || !Object.hasOwn(fields, id) || !field || !acceptedValue(value, field, false) || current.values[id] === value) return;
          current.values = Object.freeze({ ...current.values, [id]: value });
          touch(account, key, current); persist(scope.accountKey, account); publish(account, key);
        },
        reset() {
          const current = account.records.get(key);
          if (!isCurrent(current) || current.values === EMPTY) return;
          current.values = EMPTY; touch(account, key, current); persist(scope.accountKey, account); publish(account, key);
        }
      };
    }
  };
}

let defaultStore: ReturnType<typeof createIntelligentUiDraftStore> | undefined;
export function useIntelligentUiDraft(scope: IntelligentUiDraftScope | null | undefined, fields: IntelligentUiDraftFields) {
  const localId = useId();
  const localStore = useMemo(() => createIntelligentUiDraftStore(null), []);
  const fieldsSignature = intelligentUiDraftSchemaSignature(fields);
  const scopeSignature = scope ? JSON.stringify(scope) : localId;
  const handle = useMemo(() => {
    const store = scope ? defaultStore ??= createIntelligentUiDraftStore() : localStore;
    return store.snapshotsFor(scope ?? { accountKey: localId, conversationId: localId, messageId: localId, blockId: localId,
      componentId: localId, schemaSignature: fieldsSignature }, fields);
  }, [scopeSignature, fieldsSignature, localStore, localId]);
  const values = useSyncExternalStore(handle.subscribe, handle.get, () => EMPTY);
  return { values, setValue: handle.setValue, reset: handle.reset };
}
