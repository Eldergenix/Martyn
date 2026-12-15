import { useCallback, useEffect, useRef, useState } from "react";
import type { DesktopBridge } from "../../recovered/contracts/desktop-bridge";
import type { ComputerExperience } from "../../recovered/features/computer/shell/controller";
import type { ProductionCoordinatorClient } from "../coordinator-client";
import {
  VNC_SESSION_CHANNEL,
  VNC_STATUS_TIMEOUT_MS,
  firstSelectedMonitor,
  parseVncSession,
  vncDimensions
} from "../../recovered/features/computer/shell/model";
import { VncWebview, type VncWebviewElement } from "../../recovered/features/computer/shell/vnc-webview";
import { SandSelect } from "../../recovered/ui/sand-floating-primitives";
import { CursorIcon } from "./CursorIcon";
import { WorkspaceE2BComputerView } from "./WorkspaceE2BComputerView";
import "./workspace-desktop.css";

export interface WorkspaceDesktopViewProps {
  bridge: DesktopBridge;
  experience: ComputerExperience;
  agentId: string | null;
  subjectLabel: string;
  visible: boolean;
  client?: ProductionCoordinatorClient | null;
  accountKey?: string;
  onOpenFullView(monitorId?: string | null): void;
}

function InlineDesktopScreen({ bridge, src, subjectLabel, onRetry }: {
  bridge: DesktopBridge;
  src: string;
  subjectLabel: string;
  onRetry(): void;
}) {
  const [connected, setConnected] = useState(false);
  const [failed, setFailed] = useState(false);
  const [slow, setSlow] = useState(false);
  const stopListeners = useRef<(() => void) | null>(null);
  const attach = useCallback((element: VncWebviewElement | null) => {
    stopListeners.current?.();
    stopListeners.current = null;
    if (element == null) return;
    const onLoadFailure = (event: Event) => {
      if ((event as Event & { errorCode?: number }).errorCode === -3) return;
      setConnected(false);
      setFailed(true);
    };
    const onSession = (event: Event) => {
      const ipc = event as Event & { channel?: string; args?: unknown[] };
      if (ipc.channel !== VNC_SESSION_CHANNEL) return;
      const session = parseVncSession(ipc.args?.[0]);
      if (session == null) return;
      setConnected(session.phase !== "rfb_disconnect");
      if (session.phase !== "rfb_disconnect") {
        setFailed(false);
        setSlow(false);
      }
    };
    element.addEventListener("did-fail-load", onLoadFailure);
    element.addEventListener("ipc-message", onSession);
    stopListeners.current = () => {
      element.removeEventListener("did-fail-load", onLoadFailure);
      element.removeEventListener("ipc-message", onSession);
    };
  }, []);
  useEffect(() => () => {
    stopListeners.current?.();
    stopListeners.current = null;
  }, []);
  useEffect(() => {
    if (connected || failed) return;
    const timeout = window.setTimeout(() => setSlow(true), VNC_STATUS_TIMEOUT_MS);
    return () => window.clearTimeout(timeout);
  }, [connected, failed]);
  return <>
    <VncWebview
      bridge={bridge}
      className="cw-workspace-desktop__webview"
      isInteractive
      isViewerVisible
      onConnectedChange={setConnected}
      onCrashedChange={setFailed}
      ref={attach}
      src={src}
    />
    {connected && !failed ? null : <div className="cw-workspace-desktop__screen-status" aria-live="polite" aria-busy={!failed || undefined}>
      {!failed ? <span className="cw-workspace-desktop__spinner" aria-hidden="true" /> : <CursorIcon name="computer" size={24} />}
      <span>{failed ? `Can't reach ${subjectLabel}'s screen` : slow ? "The screen is still connecting…" : "Connecting to the desktop…"}</span>
      {failed || slow ? <button className="cw-workspace-desktop__button" onClick={onRetry} type="button"><CursorIcon name="refresh" size={14} />Retry</button> : null}
    </div>}
  </>;
}

export function WorkspaceDesktopView(props: WorkspaceDesktopViewProps) {
  const { bridge, client, accountKey, agentId, visible } = props;
  const [runtime, setRuntime] = useState<{ owner: string; mode: string | null; error?: string } | null>(null);
  const owner = `${accountKey ?? ""}:${agentId ?? ""}`;
  const getter = (bridge.agent as typeof bridge.agent & { getBoxRuntime?: () => Promise<unknown> }).getBoxRuntime;
  useEffect(() => {
    if (!visible || typeof getter !== "function") return;
    let current = true;
    let revision = 0;
    const refresh = () => {
      const request = ++revision;
      setRuntime({ owner, mode: null });
      void getter.call(bridge.agent).then((value) => {
        if (!current || request !== revision) return;
        const result = value && typeof value === "object" ? value as { mode?: unknown } : null;
        if (typeof result?.mode !== "string") throw new Error("The Computer runtime is unavailable.");
        setRuntime({ owner, mode: result.mode });
      }).catch(() => { if (current && request === revision) setRuntime({ owner, mode: null, error: "Can't read the Computer runtime. Reopen this view to try again." }); });
    };
    refresh();
    const stopTransport = client?.subscribeTransport((state) => { if (state === "connected") refresh(); });
    return () => { current = false; stopTransport?.(); };
  }, [bridge, client, getter, owner, visible]);
  const mode = runtime?.owner === owner ? runtime.mode : null;
  if (typeof getter === "function" && visible && mode == null) return <section className="cw-workspace-desktop"><div className="cw-workspace-desktop__empty" aria-live="polite">{runtime?.owner === owner && runtime.error ? <p>{runtime.error}</p> : <><span className="cw-workspace-desktop__spinner" aria-hidden="true" /><p>Connecting to the Computer…</p></>}</div></section>;
  if (mode === "e2b") return client ? <WorkspaceE2BComputerView bridge={bridge} client={client} agentId={agentId} key={owner} subjectLabel={props.subjectLabel} visible={visible} />
    : <section className="cw-workspace-desktop" hidden={!visible}><div className="cw-workspace-desktop__empty"><p>Connect to Praxa to open your shared Computer.</p></div></section>;
  return <LegacyWorkspaceDesktopView {...props} />;
}

function LegacyWorkspaceDesktopView({ bridge, experience, agentId, subjectLabel, visible, onOpenFullView }: WorkspaceDesktopViewProps) {
  const { statusStore, view, monitors } = experience;
  const [activation, setActivation] = useState<{ agentId: string; store: NonNullable<ComputerExperience["statusStore"]> } | null>(null);
  const [selection, setSelection] = useState<{ agentId: string | null; monitorId: string | null }>({ agentId: null, monitorId: null });
  const [screenRevision, setScreenRevision] = useState(0);
  const selectedId = firstSelectedMonitor(monitors, selection.agentId === agentId ? selection.monitorId : null);
  const monitor = monitors.find((candidate) => candidate.subagentId === selectedId) ?? null;
  const src = monitor?.vncUrl ?? view.vncUrl;
  const dimensions = vncDimensions(src ?? "");
  const handoff = monitor?.handoff ?? view.handoff;
  const handoffId = monitor?.handoff == null ? null : monitor.subagentId;
  const activated = activation?.agentId === agentId && activation?.store === statusStore;

  useEffect(() => {
    if (!visible || agentId == null || statusStore == null) return;
    // This is the original Open lifecycle's demand, without opening its fullscreen overlay.
    if (!statusStore.hasDemanded(agentId)) {
      try {
        void statusStore.ensure(agentId).catch(() => statusStore.recordReadFailure(agentId));
      } catch {
        statusStore.recordReadFailure(agentId);
      }
    }
    setActivation({ agentId, store: statusStore });
  }, [agentId, statusStore, visible]);

  const retry = () => {
    if (!visible || agentId == null || statusStore == null) return;
    setScreenRevision((current) => current + 1);
    if (monitor != null) void statusStore.refresh(monitor.subagentId);
    experience.refresh();
  };
  const busy = !activated || (src == null && !view.isStatusUnavailable && (!view.isStatusKnown || view.phase === "starting" || view.phase === "pulling"));
  const unavailable = statusStore == null || view.isStatusUnavailable;
  const local = activated && src == null && view.phase === "local";
  const progress = view.pullPercent == null ? null : Math.round(Math.max(0, Math.min(100, view.pullPercent)));
  const message = agentId == null
    ? "Open a single bot's chat to view its computer."
    : unavailable
      ? `Can't reach ${subjectLabel}'s computer`
      : local
        ? "This agent runs on your machine. There's no separate desktop to stream."
        : !activated || !view.isStatusKnown
          ? "Connecting to the computer…"
          : view.phase === "pulling"
            ? "Setting up the computer"
            : view.phase === "starting"
              ? "Starting the computer…"
              : view.phase === "sleeping"
                ? "The computer is asleep. Retry to wake it."
                : "No desktop is available right now.";
  const canRetry = visible && agentId != null && statusStore != null && !busy && !local;

  return <section aria-label={`${subjectLabel}'s desktop`} className="cw-workspace-desktop" hidden={!visible} inert={!visible}>
    <div className="cw-workspace-desktop__toolbar">
      {monitors.length > 0 ? <label className="cw-workspace-desktop__monitor"><CursorIcon name="computer" size={14} /><SandSelect ariaLabel="Select desktop monitor" value={selectedId ?? ""} onValueChange={(monitorId) => { if (monitorId !== selectedId) setSelection({ agentId, monitorId }); }} options={monitors.map((candidate) => ({ value: candidate.subagentId, label: `${candidate.title}${candidate.handoff == null ? "" : " — needs you"}` }))} /></label> : <span className="cw-workspace-desktop__monitor"><CursorIcon name="computer" size={14} /><span>Main desktop</span></span>}
      <button aria-label="Refresh desktop" className="cw-workspace-desktop__icon-button" disabled={!visible || statusStore == null || agentId == null} onClick={retry} title="Refresh desktop" type="button"><CursorIcon name="refresh" size={14} /></button>
      <button className="cw-workspace-desktop__button" disabled={!visible || agentId == null} onClick={() => onOpenFullView(monitor?.subagentId ?? null)} title="Open full desktop" type="button"><CursorIcon name="arrow-right-up" size={14} />Open</button>
    </div>
    {activated && handoff != null ? <div aria-label="Needs your attention" className="cw-workspace-desktop__handoff" role="group">
      <span className="cw-workspace-desktop__handoff-label">Needs your attention</span>
      <p>{handoff.instruction.trim() || `${subjectLabel} needs you`}</p>
      <div className="cw-workspace-desktop__handoff-actions">
        <button aria-label="Skip this step" className="cw-workspace-desktop__button" onClick={() => void experience.handBack(handoffId, "dismissed")} type="button">Skip</button>
        <button aria-label="I’m done, continue" className="cw-workspace-desktop__button cw-workspace-desktop__button--primary" onClick={() => void experience.handBack(handoffId, "button")} type="button">Continue</button>
      </div>
    </div> : null}
    <div className="cw-workspace-desktop__stage" aria-busy={busy || undefined}>
      {visible && activated && src != null ? <div className="cw-workspace-desktop__frame" style={{ width: `min(100cqw, calc(100cqh * ${dimensions.width} / ${dimensions.height}))`, aspectRatio: `${dimensions.width} / ${dimensions.height}` }}>
        <InlineDesktopScreen bridge={bridge} key={`${agentId}:${monitor?.subagentId ?? "main"}:${src}:${screenRevision}`} onRetry={retry} src={src} subjectLabel={subjectLabel} />
      </div> : <div className="cw-workspace-desktop__empty" aria-live="polite">
        {busy && !unavailable && agentId != null ? <span className="cw-workspace-desktop__spinner" aria-hidden="true" /> : <CursorIcon name={local ? "laptop" : "computer"} size={28} />}
        <p>{message}</p>
        {busy && progress != null ? <><progress aria-label="Computer setup" max={100} value={progress} /><span>{progress}%</span></> : null}
        {canRetry ? <button className="cw-workspace-desktop__button" onClick={retry} type="button"><CursorIcon name="refresh" size={14} />Retry</button> : null}
      </div>}
    </div>
  </section>;
}
