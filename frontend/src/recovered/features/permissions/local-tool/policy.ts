import type { DesktopBridge, DesktopLocalPermissionPolicy, DesktopLocalToolPermission, Unsubscribe } from "../../../contracts/desktop-bridge";

export type LocalPermissionPolicySnapshot =
  | { status: "loading"; previous?: DesktopLocalPermissionPolicy }
  | { status: "ready"; value: DesktopLocalPermissionPolicy }
  | { status: "saving"; previous: DesktopLocalPermissionPolicy; requested: DesktopLocalToolPermission }
  | { status: "failed"; message: string; previous?: DesktopLocalPermissionPolicy }
  | { status: "unavailable"; message: string };

export interface LocalPermissionPolicyResource {
  snapshots: {
    get(): LocalPermissionPolicySnapshot;
    subscribe(listener: () => void): Unsubscribe;
  };
  load(): Promise<void>;
  refresh(): Promise<void>;
  setPermission(permission: DesktopLocalToolPermission): Promise<DesktopLocalPermissionPolicy>;
  dispose(): void;
}

type PolicyBridge = Pick<DesktopBridge["localToolPermission"], "policy" | "setPolicy">;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPermission(value: unknown): value is DesktopLocalToolPermission {
  return value === "ask" || value === "always" || value === "never";
}

function parsePolicy(value: unknown): DesktopLocalPermissionPolicy {
  if (!isRecord(value) || typeof value.scopeId !== "string" || value.scopeId.length === 0
    || value.scope !== "local" || !["e2b", "remote", "local-docker"].includes(String(value.runtime))
    || !isPermission(value.choice) || !isPermission(value.effectivePermission)
    || value.ceiling !== null && !isPermission(value.ceiling) || value.localEffect !== "applied"
    || value.canonicalApprovalPolicy !== "server-managed" || value.reviewerAvailable !== false
    || !isRecord(value.hostSync) || !["confirmed", "unconfirmed"].includes(String(value.hostSync.status))
    || value.hostSync.permission !== null && !isPermission(value.hostSync.permission)) {
    throw new Error("The local permission policy could not be confirmed. Refresh its status before changing it.");
  }
  return value as unknown as DesktopLocalPermissionPolicy;
}

function failureCode(error: unknown): string | undefined {
  if (!isRecord(error)) return undefined;
  if (typeof error.code === "string") return error.code;
  return isRecord(error.failure) && typeof error.failure.code === "string" ? error.failure.code : undefined;
}

function failureMessage(error: unknown, saving: boolean): string {
  if (failureCode(error) === "permission-policy-scope-changed") return "The account or computer changed. Refresh permissions before choosing again.";
  return saving
    ? "The permission change could not be confirmed. Refresh status before choosing again."
    : "Couldn’t load local permissions. Try again.";
}

/** Each resource belongs to one account/runtime generation. Writes require the main process's matching scope token. */
export function createLocalPermissionPolicyResource(
  bridge: PolicyBridge,
  options: { isCurrent(): boolean },
): LocalPermissionPolicyResource {
  let snapshot: LocalPermissionPolicySnapshot = { status: "loading" };
  let value: DesktopLocalPermissionPolicy | undefined;
  const listeners = new Set<() => void>();
  let disposed = false;
  let version = 0;
  let loadFlight: Promise<void> | null = null;
  let writeFlight: Promise<DesktopLocalPermissionPolicy> | null = null;
  const current = () => !disposed && options.isCurrent();
  const publish = (next: LocalPermissionPolicySnapshot) => {
    if (!current()) return;
    snapshot = next;
    for (const listener of [...listeners]) listener();
  };
  const read = (): Promise<void> => {
    if (!current()) return Promise.resolve();
    if (writeFlight != null) return writeFlight.then(() => undefined, () => undefined);
    if (loadFlight != null) return loadFlight;
    const readVersion = ++version;
    publish(value == null ? { status: "loading" } : { status: "loading", previous: value });
    const flight = Promise.resolve().then(() => {
      if (!current()) return null;
      if (typeof bridge.policy !== "function" || typeof bridge.setPolicy !== "function") {
        throw Object.assign(new Error("Local permission policies are unavailable in this app version."), { code: "desktop-source/capability-unavailable" });
      }
      return bridge.policy();
    }).then((raw) => {
      if (!current() || readVersion !== version) return;
      value = parsePolicy(raw);
      publish({ status: "ready", value });
    }).catch((error: unknown) => {
      if (!current() || readVersion !== version) return;
      publish(failureCode(error) === "desktop-source/capability-unavailable"
        ? { status: "unavailable", message: "Local permission policies are unavailable in this app version." }
        : { status: "failed", message: failureMessage(error, false), previous: value });
    }).finally(() => {
      if (loadFlight === flight) loadFlight = null;
    });
    loadFlight = flight;
    return flight;
  };

  return {
    snapshots: {
      get: () => snapshot,
      subscribe(listener) {
        if (disposed) return () => {};
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    load: () => snapshot.status === "ready" ? Promise.resolve() : read(),
    refresh: read,
    setPermission(permission) {
      if (writeFlight != null) return writeFlight;
      if (!current() || snapshot.status !== "ready") return Promise.reject(new Error("Refresh local permissions before changing them."));
      const previous = snapshot.value;
      const writeVersion = ++version;
      publish({ status: "saving", previous, requested: permission });
      const flight = Promise.resolve().then(() => {
        if (!current()) throw new Error("The account or computer changed.");
        return bridge.setPolicy(permission, previous.scopeId);
      }).then((raw) => {
        if (!current() || writeVersion !== version) throw new Error("The account or computer changed.");
        const confirmed = parsePolicy(raw);
        if (confirmed.scopeId !== previous.scopeId || confirmed.choice !== permission) throw new Error("The permission change could not be confirmed.");
        value = confirmed;
        publish({ status: "ready", value });
        return confirmed;
      }).catch((error: unknown) => {
        if (current() && writeVersion === version) publish({ status: "failed", message: failureMessage(error, true), previous });
        throw error;
      }).finally(() => {
        if (writeFlight === flight) writeFlight = null;
      });
      writeFlight = flight;
      return flight;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      version += 1;
      listeners.clear();
      loadFlight = null;
      writeFlight = null;
    },
  };
}
