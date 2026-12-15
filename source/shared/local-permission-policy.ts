import type { SandBoxRuntime } from "./box-runtime.js";
import type { SandLocalToolPermission } from "./local-tool-permission.js";

/** Local settings apply to this device; a coordinator echo never grants cloud authority. */
export interface LocalPermissionPolicySnapshot {
  readonly scopeId: string;
  readonly scope: "local";
  readonly runtime: SandBoxRuntime;
  readonly choice: SandLocalToolPermission;
  readonly effectivePermission: SandLocalToolPermission;
  readonly ceiling: SandLocalToolPermission | null;
  readonly localEffect: "applied";
  readonly canonicalApprovalPolicy: "server-managed";
  readonly reviewerAvailable: false;
  readonly hostSync: {
    readonly status: "confirmed" | "unconfirmed";
    readonly permission: SandLocalToolPermission | null;
  };
}
