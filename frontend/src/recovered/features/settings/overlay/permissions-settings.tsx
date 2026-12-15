import { useEffect, useSyncExternalStore } from "react";
import type { LocalPermissionPolicyResource, LocalPermissionPolicySnapshot } from "../../permissions/local-tool/policy";
import { LocalToolPermissionSelector } from "../../permissions/local-tool/selector";
import { AutoReviewRulesPanel, UNAVAILABLE_REVIEWER, type AutoReviewAvailability, type AutoReviewSettings } from "./auto-review";
import { SettingsGroup } from "./computer-view-internals";

const NO_POLICY: LocalPermissionPolicySnapshot = { status: "unavailable", message: "Connect your computer to load local permissions." };
const emptySubscribe = () => () => {};
const unavailableSnapshot = () => NO_POLICY;

function reviewAvailability(snapshot: LocalPermissionPolicySnapshot): AutoReviewAvailability {
  // The scoped policy contract currently acknowledges reviewerAvailable: false.
  if (snapshot.status === "ready") return UNAVAILABLE_REVIEWER;
  if (snapshot.status === "loading" || snapshot.status === "saving") return {
    status: "loading",
    message: "Checking whether automatic approval review is available…",
  };
  return { status: "unavailable", message: "Automatic approval review could not be confirmed. Refresh local permissions to check again." };
}

/** Settings and every composer share the same account/computer policy owner and confirmation. */
export function PermissionsSettingsPanel({ policy, disabled = false, settings, onAutoReviewChange }: {
  policy: LocalPermissionPolicyResource | null;
  disabled?: boolean;
  settings: AutoReviewSettings;
  onAutoReviewChange(settings: AutoReviewSettings): void | Promise<unknown>;
}) {
  const snapshot = useSyncExternalStore(
    policy?.snapshots.subscribe ?? emptySubscribe,
    policy?.snapshots.get ?? unavailableSnapshot,
    policy?.snapshots.get ?? unavailableSnapshot,
  );
  useEffect(() => { void policy?.load(); }, [policy]);

  return <>
    <SettingsGroup title="Local computer">
      <div className="sand-settings-row">
        <span className="sand-settings-copy">
          <strong>Local tool access</strong>
          <small>Choose how Praxa can open files and run tasks on this Mac. Computer safety checks and cloud action approvals still apply.</small>
        </span>
        <span className="sand-settings-control">
          {policy == null ? <span className="sand-settings-status" role="status">{NO_POLICY.message}</span>
            : <LocalToolPermissionSelector policy={policy} disabled={disabled} />}
        </span>
      </div>
    </SettingsGroup>
    <AutoReviewRulesPanel availability={reviewAvailability(snapshot)} disabled={disabled} settings={settings} onChange={onAutoReviewChange} />
  </>;
}
