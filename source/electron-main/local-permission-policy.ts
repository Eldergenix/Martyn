import { randomUUID } from "node:crypto";
import type { SandBoxRuntime } from "../shared/box-runtime.js";
import type { LocalPermissionPolicySnapshot } from "../shared/local-permission-policy.js";
import { isSandLocalToolPermission, type SandLocalToolPermission } from "../shared/local-tool-permission.js";

type HostSettings = Record<string, unknown> | null;
interface PolicyScope {
  readonly key: string;
  readonly accountScope: string | null;
  readonly runtime: SandBoxRuntime;
  readonly departing: boolean;
}

export class LocalPermissionPolicyError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "LocalPermissionPolicyError"; }
}

/** The store is also the authority read immediately by main-process local tools. */
export function createLocalPermissionPolicy(deps: {
  readonly getScope: () => PolicyScope;
  readonly getChoice: () => SandLocalToolPermission;
  readonly getPermission: () => SandLocalToolPermission;
  readonly getCeiling: () => SandLocalToolPermission | undefined;
  readonly setPermission: (permission: SandLocalToolPermission) => void;
  readonly readHostSettings: () => Promise<HostSettings>;
  readonly syncHostSettings: (update: { localToolPermission: SandLocalToolPermission }) => Promise<HostSettings>;
}) {
  let current: (PolicyScope & { readonly id: string }) | undefined;
  let mutations: Promise<unknown> = Promise.resolve();
  const scope = () => {
    const next = deps.getScope();
    if (current === undefined || current.key !== next.key) current = { ...next, id: randomUUID() };
    return current;
  };
  const assertCurrent = (expected: PolicyScope & { readonly id: string }) => {
    const actual = scope();
    if (actual.id !== expected.id || actual.departing) {
      throw new LocalPermissionPolicyError("permission-policy-scope-changed", "The account or computer changed. Refresh permissions before saving a choice.");
    }
  };
  const snapshot = (expected: PolicyScope & { readonly id: string }, host: HostSettings): LocalPermissionPolicySnapshot => {
    assertCurrent(expected);
    const effectivePermission = deps.getPermission();
    const hostValue = host?.localToolPermission;
    const hostPermission = isSandLocalToolPermission(hostValue) ? hostValue : null;
    const sameAccount = (host?.mcpCustomInstructionsAccountScope ?? null) === expected.accountScope;
    return {
      scopeId: expected.id, scope: "local", runtime: expected.runtime,
      choice: deps.getChoice(), effectivePermission, ceiling: deps.getCeiling() ?? null,
      localEffect: "applied", canonicalApprovalPolicy: "server-managed", reviewerAvailable: false,
      hostSync: { status: sameAccount && hostPermission === effectivePermission ? "confirmed" : "unconfirmed", permission: sameAccount ? hostPermission : null },
    };
  };
  return {
    async read(): Promise<LocalPermissionPolicySnapshot> {
      const expected = scope();
      assertCurrent(expected);
      let host: HostSettings = null;
      try { host = await deps.readHostSettings(); } catch { /* Local permission remains authoritative on this device. */ }
      return snapshot(expected, host);
    },
    set(permission: unknown, expectedScopeId?: string): Promise<LocalPermissionPolicySnapshot> {
      if (!isSandLocalToolPermission(permission)) return Promise.reject(new LocalPermissionPolicyError("permission-policy-invalid-choice", "Choose Ask, Full access, or Never for local tools."));
      const expected = scope();
      if (expectedScopeId !== undefined && expectedScopeId !== expected.id) {
        return Promise.reject(new LocalPermissionPolicyError("permission-policy-scope-changed", "The account or computer changed. Refresh permissions before saving a choice."));
      }
      const mutation = mutations.then(async () => {
        assertCurrent(expected);
        deps.setPermission(permission);
        const effectivePermission = deps.getPermission();
        let host: HostSettings = null;
        // Synchronize settings once. This path never resolves or replays an action.
        try { host = await deps.syncHostSettings({ localToolPermission: effectivePermission }); } catch { /* Report the saved choice with an unconfirmed host echo. */ }
        return snapshot(expected, host);
      });
      mutations = mutation.then(() => undefined, () => undefined);
      return mutation;
    },
  };
}
