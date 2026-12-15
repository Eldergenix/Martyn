import { useCallback, useEffect, useState } from "react";
import type { DesktopAccountOverview, DesktopAccountUsage, DesktopBridge } from "../../../contracts/desktop-bridge";

/** Never carry account data across a sign-out, account switch, or stale request. */
export function useAccountOverview(bridge: Pick<DesktopBridge, "cursorAccount">, identity: string | null, enabled = true) {
  const [snapshot, setSnapshot] = useState<{ identity: string; value: DesktopAccountOverview } | null>(null);
  const [failure, setFailure] = useState<{ identity: string; message: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  useEffect(() => {
    let active = true;
    setSnapshot(null); setFailure(null);
    if (!enabled || identity == null) { setLoading(false); return; }
    setLoading(true);
    const load = bridge.cursorAccount.getAccountOverview;
    if (load == null) {
      setFailure({ identity, message: "Restart Praxa with the updated account service to load your profile and usage." });
      setLoading(false);
      return;
    }
    void load().then(value => { if (active) setSnapshot({ identity, value }); })
      .catch(reason => { if (active) setFailure({ identity, message: reason instanceof Error ? reason.message : "Could not load your account." }); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [bridge, identity, enabled, revision]);
  return { overview: snapshot?.identity === identity ? snapshot.value : null, error: failure?.identity === identity ? failure.message : null, loading, refresh };
}

export function accountPlanLabel(overview: DesktopAccountOverview | null): string | null {
  const plan = overview?.billing?.plan.trim();
  return plan ? plan.replace(/[_-]+/g, " ").replace(/\b\w/g, value => value.toUpperCase()) : null;
}

export function accountResetLabel(timestamp: string | undefined): string | null {
  if (!timestamp || !Number.isFinite(Date.parse(timestamp))) return null;
  return `Resets ${new Date(timestamp).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`;
}

export function accountUsageMeter(usage: DesktopAccountUsage): { used: number; limit: number; remaining: number } | null {
  const remaining = usage.sparks?.dailyRemaining;
  const limit = usage.sparks?.dailyLimit;
  return remaining != null && limit != null && limit > 0
    ? { used: Math.max(0, Math.min(limit, limit - remaining)), remaining, limit } : null;
}
