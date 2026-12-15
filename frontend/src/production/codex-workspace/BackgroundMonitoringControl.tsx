import { useEffect, useRef, useState } from "react";

export interface BackgroundAutomationStatus {
  readonly enabled: boolean;
  readonly state: "disabled" | "starting" | "running" | "waiting" | "needs-review" | "blocked";
  readonly detail: string;
  readonly pid?: number;
  readonly heartbeatAt?: number;
  readonly pendingReviewCount?: number;
  readonly managedBy?: "praxa-cloud";
}

export interface BackgroundMonitoringProvider {
  getStatus(signal: AbortSignal): Promise<unknown>;
  setEnabled(enabled: boolean, signal: AbortSignal): Promise<unknown>;
}

interface BackgroundMonitoringControlProps {
  readonly provider?: BackgroundMonitoringProvider | null;
  readonly accountKey?: string | null;
  readonly reconnectKey?: string | number;
}

type Operation = "read" | "enable" | "disable";
interface RequestScope {
  readonly provider: BackgroundMonitoringProvider;
  readonly accountKey?: string | null;
  readonly reconnectKey?: string | number;
  active: boolean;
  pending: Operation | null;
  controller: AbortController | null;
  refresh(): void;
  setEnabled(enabled: boolean): void;
}
interface Snapshot {
  readonly scope: RequestScope | null;
  readonly status: BackgroundAutomationStatus | null;
  readonly pending: Operation | null;
  readonly error: string | null;
}
const EMPTY_SNAPSHOT: Snapshot = { scope: null, status: null, pending: null, error: null };
const STATUS_LABELS: Record<BackgroundAutomationStatus["state"], string> = {
  disabled: "Off",
  starting: "Starting",
  running: "Monitoring",
  waiting: "Waiting",
  "needs-review": "Waiting for approval",
  blocked: "Needs attention",
};

function parseStatus(value: unknown): BackgroundAutomationStatus {
  if (typeof value !== "object" || value == null || Array.isArray(value)) throw new Error("The background service returned an invalid status.");
  const record = value as Record<string, unknown>;
  const state = record.state;
  if (typeof record.enabled !== "boolean" || typeof record.detail !== "string" || (state !== "disabled" && state !== "starting" && state !== "running" && state !== "waiting" && state !== "needs-review" && state !== "blocked")) throw new Error("The background service returned an invalid status.");
  return {
    enabled: record.enabled,
    state,
    detail: record.detail.replace(/[\r\n]+/g, " ").trim().slice(0, 600),
    ...(typeof record.pid === "number" && Number.isSafeInteger(record.pid) && record.pid > 0 ? { pid: record.pid } : {}),
    ...(typeof record.heartbeatAt === "number" && Number.isFinite(record.heartbeatAt) && record.heartbeatAt > 0 ? { heartbeatAt: record.heartbeatAt } : {}),
    ...(typeof record.pendingReviewCount === "number" && Number.isSafeInteger(record.pendingReviewCount) && record.pendingReviewCount >= 0 ? { pendingReviewCount: record.pendingReviewCount } : {}),
    ...(record.managedBy === "praxa-cloud" ? { managedBy: "praxa-cloud" } : {}),
  };
}

export function BackgroundMonitoringControl({ provider, accountKey, reconnectKey }: BackgroundMonitoringControlProps) {
  const scopeRef = useRef<RequestScope | null>(null);
  const currentPropsRef = useRef({ provider, accountKey, reconnectKey });
  currentPropsRef.current = { provider, accountKey, reconnectKey };
  const [snapshot, setSnapshot] = useState<Snapshot>(EMPTY_SNAPSHOT);

  useEffect(() => {
    if (provider == null) {
      scopeRef.current = null;
      setSnapshot(EMPTY_SNAPSHOT);
      return;
    }
    const scope: RequestScope = {
      provider, accountKey, reconnectKey,
      active: true, pending: null, controller: null,
      refresh: () => {}, setEnabled: () => {},
    };
    scopeRef.current = scope;
    setSnapshot({ ...EMPTY_SNAPSHOT, scope });
    const current = () => scope.active && scopeRef.current === scope && currentPropsRef.current.provider === scope.provider && currentPropsRef.current.accountKey === scope.accountKey && currentPropsRef.current.reconnectKey === scope.reconnectKey;
    const request = async (operation: Operation, execute: (signal: AbortSignal) => Promise<unknown>) => {
      if (!current() || scope.pending != null) return;
      const controller = new AbortController();
      let timedOut = false;
      scope.pending = operation;
      scope.controller = controller;
      setSnapshot((previous) => ({ ...(previous.scope === scope ? previous : { ...EMPTY_SNAPSHOT, scope }), pending: operation, ...(operation === "read" ? {} : { error: null }) }));
      const timeout = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, 15_000);
      try {
        const status = parseStatus(await execute(controller.signal));
        if (current()) setSnapshot({ scope, status, pending: null, error: null });
      } catch (cause) {
        if (current()) {
          const error = timedOut ? "The background service did not respond. Its status is unknown; try again or stop monitoring." : cause instanceof Error ? cause.message.replace(/[\r\n]+/g, " ").slice(0, 600) : "Couldn’t read or change background monitoring.";
          setSnapshot((previous) => ({ ...(previous.scope === scope ? previous : { ...EMPTY_SNAPSHOT, scope }), pending: null, error }));
        }
      } finally {
        clearTimeout(timeout);
        if (scope.controller === controller) {
          scope.controller = null;
          scope.pending = null;
        }
      }
    };
    scope.refresh = () => { void request("read", (signal) => provider.getStatus(signal)); };
    scope.setEnabled = (enabled) => { void request(enabled ? "enable" : "disable", (signal) => provider.setEnabled(enabled, signal)); };
    scope.refresh();
    const interval = setInterval(scope.refresh, 10_000);
    return () => {
      scope.active = false;
      scope.controller?.abort();
      clearInterval(interval);
      if (scopeRef.current === scope) scopeRef.current = null;
    };
  }, [provider, accountKey, reconnectKey]);

  const ownsSnapshot = snapshot.scope != null && snapshot.scope === scopeRef.current && snapshot.scope.provider === provider && snapshot.scope.accountKey === accountKey && snapshot.scope.reconnectKey === reconnectKey;
  const active = ownsSnapshot ? snapshot : EMPTY_SNAPSHOT;
  const act = (enabled: boolean) => {
    const scope = scopeRef.current;
    if (scope != null && scope.provider === provider && scope.accountKey === accountKey && scope.reconnectKey === reconnectKey) scope.setEnabled(enabled);
  };
  if (provider == null) return <div className="cw-data-notice" role="status">Background monitoring is unavailable. Reconnect to manage monitoring while the app is closed.</div>;

  const reviews = active.status?.pendingReviewCount ?? 0;
  const statusLabel = active.pending === "enable" ? "Enabling…" : active.pending === "disable" ? "Stopping…" : active.error != null ? "Status unavailable" : active.status == null ? "Checking…" : STATUS_LABELS[active.status.state];
  return <section aria-label="Background monitoring" aria-busy={active.pending != null || undefined}>
    <div className="cw-data-notice" role="status">
      <strong>Background monitoring: {statusLabel}</strong>
      {active.status?.detail ? <div>{active.error == null ? "" : "Last known: "}{active.status.detail}</div> : null}
      {reviews > 0 && active.error == null ? <div>{reviews} {reviews === 1 ? "action is" : "actions are"} waiting for approval in the app.</div> : null}
    </div>
    {active.error == null ? null : <div className="cw-data-notice cw-data-error" role="alert">{active.error}<button disabled={active.pending != null} onClick={() => scopeRef.current?.refresh()} type="button">Retry</button></div>}
    {active.status?.managedBy === "praxa-cloud" ? <p className="cw-data-help">Cloud monitoring is managed per routine. Use Pause or Resume on the saved task.</p> : <div className="cw-data-dialog__footer">
      <button aria-label="Enable background monitoring" className="cw-data-button" disabled={active.pending != null || active.status == null || active.status.enabled} onClick={() => act(true)} type="button">{active.pending === "enable" ? "Enabling…" : "Enable"}</button>
      <button aria-label="Stop background monitoring" className="cw-data-button" disabled={!ownsSnapshot || active.pending != null || active.status?.enabled === false && active.error == null} onClick={() => act(false)} type="button">{active.pending === "disable" ? "Stopping…" : "Stop"}</button>
    </div>}
  </section>;
}
