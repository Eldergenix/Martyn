import type { AgentDesktopBridge } from "../../recovered/contracts/desktop-bridge";
import type { CodexPage } from "./WorkspaceNavigation";

// Native session restoration is account-owned and guards promotion against newer
// navigation: app-initial-f9b16fbf8fc7.js OYo charOffset=7800500,
// gJo charOffset=7787822. This slice stores only Praxa's latest main location.
export const WORKSPACE_NAVIGATION_SLICE = {
  slice: "workspace.navigation.location",
  schemaVersion: 1,
  scope: "client-persisted",
  accountSensitive: true
} as const;

export interface WorkspaceNavigationOwner {
  readonly accountKey: string | null;
  readonly generation: number;
}

export interface WorkspaceNavigationLocation {
  readonly page: CodexPage | "org-chart" | "profile" | null;
  readonly agentId: string;
}

export interface WorkspaceNavigationSnapshot {
  readonly owner: WorkspaceNavigationOwner;
  readonly navigationRevision: number;
  readonly location: WorkspaceNavigationLocation;
}

export type WorkspaceNavigationPersistence = Pick<AgentDesktopBridge["clientPersistence"], "read" | "write" | "remove">;

export interface WorkspaceNavigationState {
  beginAccount(owner: WorkspaceNavigationOwner): void;
  restore(owner: WorkspaceNavigationOwner, apply: (location: WorkspaceNavigationLocation) => void): Promise<WorkspaceNavigationLocation | null>;
  navigate(owner: WorkspaceNavigationOwner, location: WorkspaceNavigationLocation): boolean;
  get(): WorkspaceNavigationSnapshot;
  dispose(): void;
}

const HOME: WorkspaceNavigationLocation = Object.freeze({ page: "home", agentId: "" });
const PAGES: ReadonlySet<string> = new Set(["home", "space", "studio", "calendar", "scheduled", "plugins", "projects", "org-chart", "profile"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sameOwner(left: WorkspaceNavigationOwner, right: WorkspaceNavigationOwner): boolean {
  return left.accountKey === right.accountKey && left.generation === right.generation;
}

function locationFrom(value: unknown): WorkspaceNavigationLocation | null {
  if (!isRecord(value) || typeof value.agentId !== "string") return null;
  if (value.page === null && value.agentId.trim().length > 0) {
    // Agent IDs are opaque candidates; the roster/import owner resolves them.
    return Object.freeze({ page: null, agentId: value.agentId });
  }
  if (typeof value.page === "string" && PAGES.has(value.page) && value.agentId === "") {
    return Object.freeze({ page: value.page as Exclude<WorkspaceNavigationLocation["page"], null>, agentId: "" });
  }
  return null;
}

function storedLocation(raw: string | null): WorkspaceNavigationLocation | null {
  if (raw == null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) && parsed.schemaVersion === WORKSPACE_NAVIGATION_SLICE.schemaVersion
      ? locationFrom(parsed.value)
      : null;
  } catch {
    return null;
  }
}

export function workspaceNavigationPersistenceKey(accountKey: string): string {
  if (accountKey.length === 0) throw new Error("accountKey must not be empty");
  const encoded = encodeURIComponent(accountKey).replaceAll(".", "%2E");
  return `sand.client.slice.account.${encoded}.${WORKSPACE_NAVIGATION_SLICE.slice}`;
}

function snapshot(owner: WorkspaceNavigationOwner, navigationRevision: number, location: WorkspaceNavigationLocation): WorkspaceNavigationSnapshot {
  return Object.freeze({ owner: Object.freeze({ ...owner }), navigationRevision, location });
}

export function createWorkspaceNavigationState(persistence: WorkspaceNavigationPersistence): WorkspaceNavigationState {
  let state = snapshot({ accountKey: null, generation: 0 }, 0, HOME);
  let accountEpoch = 0;
  let disposed = false;
  let restoration: Promise<WorkspaceNavigationLocation | null> | null = null;
  const writes = new Map<string, Promise<void>>();

  const isCurrent = (owner: WorkspaceNavigationOwner, epoch: number): boolean =>
    !disposed && accountEpoch === epoch && sameOwner(state.owner, owner);

  const enqueue = (accountKey: string, operation: () => Promise<void>): Promise<void> => {
    const pending = (writes.get(accountKey) ?? Promise.resolve()).then(operation).catch(() => {});
    writes.set(accountKey, pending);
    void pending.then(() => { if (writes.get(accountKey) === pending) writes.delete(accountKey); });
    return pending;
  };

  return {
    beginAccount(owner) {
      if (disposed || sameOwner(state.owner, owner)) return;
      accountEpoch += 1;
      restoration = null;
      state = snapshot(owner, 0, HOME);
    },
    restore(owner, apply) {
      // An explicit navigation before this first call must also block restore.
      if (disposed || !sameOwner(state.owner, owner) || state.navigationRevision !== 0
        || owner.accountKey == null || owner.accountKey.length === 0) return Promise.resolve(null);
      if (restoration != null) return restoration;
      const expectedOwner = state.owner;
      const epoch = accountEpoch;
      const accountKey = owner.accountKey;
      const key = workspaceNavigationPersistenceKey(accountKey);
      const canRestore = (): boolean => isCurrent(expectedOwner, epoch) && state.navigationRevision === 0;
      restoration = (async () => {
        await writes.get(accountKey);
        if (!canRestore()) return null;
        let raw: string | null = null;
        try { raw = await persistence.read(key); } catch { /* Unavailable persistence falls back to Home. */ }
        if (!canRestore()) return null;
        const restored = storedLocation(raw);
        if (raw != null && restored == null) {
          await enqueue(accountKey, async () => { if (canRestore()) await persistence.remove(key); });
          if (!canRestore()) return null;
        }
        const location = restored ?? HOME;
        state = snapshot(expectedOwner, 0, location);
        apply(location);
        return location;
      })();
      return restoration;
    },
    navigate(owner, location) {
      if (disposed || !sameOwner(state.owner, owner)) return false;
      const next = locationFrom(location) ?? HOME;
      const revision = state.navigationRevision + 1;
      const expectedOwner = state.owner;
      const epoch = accountEpoch;
      state = snapshot(expectedOwner, revision, next);
      const accountKey = expectedOwner.accountKey;
      if (accountKey != null && accountKey.length > 0) {
        void enqueue(accountKey, async () => {
          if (!isCurrent(expectedOwner, epoch) || state.navigationRevision !== revision) return;
          await persistence.write(workspaceNavigationPersistenceKey(accountKey), JSON.stringify({
            schemaVersion: WORKSPACE_NAVIGATION_SLICE.schemaVersion, value: next
          }));
        });
      }
      return true;
    },
    get: () => state,
    dispose() {
      if (disposed) return;
      disposed = true;
      accountEpoch += 1;
      restoration = null;
      writes.clear();
    }
  };
}
