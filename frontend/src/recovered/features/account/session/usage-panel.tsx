import { useEffect, useState } from "react";
import type { DesktopBridge } from "../../../contracts/desktop-bridge";
import { SandButton } from "../../../ui/sand-kit-primitives";
import { accountPlanLabel, useAccountOverview } from "./account-overview";
import { AccountUsageDetails } from "./usage-details";
import "./account-menu.css";

export function AccountUsagePanel({ bridge }: { bridge: DesktopBridge }) {
  const [identity, setIdentity] = useState<string | null>(null);
  const [statusLoaded, setStatusLoaded] = useState(false);
  const [pending, setPending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    let revision = 0;
    const apply = (status: Awaited<ReturnType<typeof bridge.cursorAccount.getStatus>>) => {
      if (!active) return;
      setIdentity(status.kind === "logged-in" ? status.authId ?? status.email ?? "account" : null);
      setStatusLoaded(true);
      setActionError(null);
    };
    const stop = bridge.cursorAccount.onStatusChanged(status => { revision += 1; apply(status); });
    const startRevision = revision;
    void bridge.cursorAccount.getStatus().then(status => { if (revision === startRevision) apply(status); }).catch(reason => {
      if (active) { setStatusLoaded(true); setActionError(reason instanceof Error ? reason.message : "Could not load your account."); }
    });
    return () => { active = false; stop(); };
  }, [bridge]);
  const { overview, error, loading, refresh } = useAccountOverview(bridge, identity);
  const manage = async () => {
    if (pending || !bridge.cursorAccount.manageSubscription) return;
    setPending(true); setActionError(null);
    try { await bridge.cursorAccount.manageSubscription(); }
    catch (reason) { setActionError(reason instanceof Error ? reason.message : "Could not open your subscription."); }
    finally { setPending(false); }
  };
  const billing = overview?.billing;
  return <div className="praxa-account-usage-panel">
    {!statusLoaded || loading ? <p role="status">Loading usage & billing…</p> : identity == null ? <p>Sign in to view your usage and subscription.</p> : <>
      <section aria-label="Subscription">
        <div className="praxa-account-usage-panel__heading"><div><h3>{accountPlanLabel(overview) ?? "Subscription"}</h3>{billing ? <p>{billing.status === "active" ? "Active subscription" : billing.status === "free" ? "Free plan" : billing.status === "past_due" ? "Payment past due" : "Cancelled subscription"}</p> : null}</div>
          <SandButton variant="secondary" pending={pending} disabled={pending || !overview?.capabilities.manageSubscription} onClick={() => void manage()}>Manage subscription</SandButton>
        </div>
        {billing?.renewalAt ? <p>Renews {new Date(billing.renewalAt).toLocaleDateString()}</p> : null}
        {billing?.price ? <p>{new Intl.NumberFormat(undefined, { style: "currency", currency: billing.price.currency }).format(Number(billing.price.amountMinor) / 10 ** billing.price.exponent)}</p> : null}
        {overview?.errors.billing ? <p role="alert">{overview.errors.billing}</p> : null}
        {billing && billing.status !== "free" && !overview?.capabilities.manageSubscription ? <p className="praxa-account-usage-panel__muted">Your subscription provider has not supplied a management link.</p> : null}
      </section>
      <section aria-label="Usage"><h3>Current usage</h3>
        {overview?.usage ? <><p className="praxa-account-usage-panel__muted">{new Date(overview.usage.periodStart).toLocaleString()} – {new Date(overview.usage.periodEnd).toLocaleString()}</p><AccountUsageDetails usage={overview.usage} />
          {overview.usage.modelUsage ? <dl><div><dt>Input tokens</dt><dd>{overview.usage.modelUsage.inputTokens.toLocaleString()}</dd></div><div><dt>Output tokens</dt><dd>{overview.usage.modelUsage.outputTokens.toLocaleString()}</dd></div><div><dt>Cached input tokens</dt><dd>{overview.usage.modelUsage.cachedInputTokens.toLocaleString()}</dd></div><div><dt>Settled model calls</dt><dd>{overview.usage.modelUsage.settledCalls.toLocaleString()}</dd></div><div><dt>Pending model calls</dt><dd>{overview.usage.modelUsage.pendingCalls.toLocaleString()}</dd></div></dl> : null}
          {overview.usage.modelUsage?.spend.map(money => <p key={money.currency}>{new Intl.NumberFormat(undefined, { style: "currency", currency: money.currency }).format(Number(money.amountMinor) / 10 ** money.exponent)} recorded spend</p>)}
          {overview.usage.modelUsage ? <p className="praxa-account-usage-panel__muted">Usage includes recorded provider receipts. {overview.usage.modelUsage.costAvailability === "partial" || overview.usage.modelUsage.costAvailability === "unavailable" ? "Some calls do not have pricing yet." : null}</p> : null}
        </> : <p role="status">{overview?.errors.usage ?? error ?? "Usage is unavailable."}</p>}
      </section>
      <SandButton variant="secondary" onClick={refresh}>Refresh usage</SandButton>
    </>}
    {actionError ? <p role="alert">{actionError}</p> : null}
    {error && overview == null ? <><p role="alert">{error}</p><SandButton variant="secondary" onClick={refresh}>Retry</SandButton></> : null}
  </div>;
}
