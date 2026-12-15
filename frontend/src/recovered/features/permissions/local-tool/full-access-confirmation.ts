import type { DesktopLocalPermissionPolicy, DesktopLocalToolPermission } from "../../../contracts/desktop-bridge";
import type { LocalPermissionPolicyResource, LocalPermissionPolicySnapshot } from "./policy";

/** Confirmation is bound to the policy that the user actually reviewed. */
export interface FullAccessConfirmation {
  readonly scopeId: string;
  readonly runtime: DesktopLocalPermissionPolicy["runtime"];
  readonly choice: DesktopLocalToolPermission;
  readonly effectivePermission: DesktopLocalToolPermission;
  readonly ceiling: DesktopLocalToolPermission | null;
}

export type FullAccessConfirmationStatus = "ready" | "checking" | "unavailable" | "changed" | "restricted";

export function prepareFullAccessConfirmation(snapshot: LocalPermissionPolicySnapshot): FullAccessConfirmation | null {
  if (snapshot.status !== "ready") return null;
  const policy = snapshot.value;
  if (policy.choice === "always" || policy.ceiling != null && policy.ceiling !== "always") return null;
  return Object.freeze({ scopeId: policy.scopeId, runtime: policy.runtime, choice: policy.choice,
    effectivePermission: policy.effectivePermission, ceiling: policy.ceiling });
}

export function fullAccessConfirmationStatus(confirmation: FullAccessConfirmation, snapshot: LocalPermissionPolicySnapshot): FullAccessConfirmationStatus {
  if (snapshot.status === "loading" || snapshot.status === "saving") return "checking";
  if (snapshot.status !== "ready") return "unavailable";
  const policy = snapshot.value;
  if (policy.scopeId !== confirmation.scopeId || policy.runtime !== confirmation.runtime) return "changed";
  if (policy.ceiling != null && policy.ceiling !== "always") return "restricted";
  if (policy.choice !== confirmation.choice || policy.effectivePermission !== confirmation.effectivePermission || policy.ceiling !== confirmation.ceiling) return "changed";
  return "ready";
}

export function fullAccessConfirmationMessage(status: FullAccessConfirmationStatus): string | undefined {
  if (status === "ready") return undefined;
  if (status === "checking") return "Checking local permissions. Wait for their status before confirming.";
  if (status === "restricted") return "Your admin limits local access. Full access is unavailable under the current policy.";
  if (status === "changed") return "The account, computer, or permission policy changed. Cancel and choose Full access again.";
  return "Local permissions could not be confirmed. Cancel and refresh their status.";
}

/** A stale confirmation never writes; the resource still owns the actual scope-token mutation. */
export function confirmFullAccess(resource: LocalPermissionPolicyResource, confirmation: FullAccessConfirmation): Promise<DesktopLocalPermissionPolicy> {
  const status = fullAccessConfirmationStatus(confirmation, resource.snapshots.get());
  if (status !== "ready") throw new Error(fullAccessConfirmationMessage(status));
  return resource.setPermission("always");
}
