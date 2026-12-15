import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { AgentAccountService, AgentSetupAction, AgentSetupActionArgs, AgentSetupBridge, AgentSetupState } from "../../../../source/shared/agent-setup";
import type { AgentCredentialsAction, AgentCredentialsArguments, AgentCredentialsBridge, AgentCredentialsState, AgentImportKind } from "../../../../source/shared/agent-credentials";
import { ConnectorLogo } from "./ConnectorLogo";
import { CursorIcon } from "./CursorIcon";
import "./agent-setup.css";

export interface AgentSetupDialogProps {
  agentId: string;
  agentName: string;
  accountGeneration: number;
  setupBridge?: AgentSetupBridge;
  credentialsBridge?: AgentCredentialsBridge;
  onClose(): void;
}

type SetupStep = AgentSetupState["step"];
const STEPS: readonly { id: SetupStep; label: string }[] = [{ id: "connections", label: "Accounts" }, { id: "data", label: "Context" }, { id: "ready", label: "Ready" }];
const IMPORT_LABELS: Record<AgentImportKind, string> = { history: "History", passwords: "Passwords" };

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message.trim() ? error.message.slice(0, 500) : "Couldn't save this change. Please try again.";
}

function ServiceLogo({ service }: { service: AgentAccountService }) {
  return <ConnectorLogo toolkit={service.id} name={service.name} iconUrl={service.iconUrl} />;
}

function AccessSwitch({ checked, disabled, label, onChange }: { checked: boolean; disabled: boolean; label: string; onChange(): void }) {
  return <button type="button" className="cw-agent-setup__switch" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={onChange}><span /></button>;
}

function SetupContent({ agentId, agentName, setupBridge, credentialsBridge, onClose }: Omit<AgentSetupDialogProps, "accountGeneration">) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const alive = useRef(false);
  const sequence = useRef(0);
  const busy = useRef(false);
  const refreshRef = useRef<() => void>(() => {});
  const [state, setState] = useState<AgentSetupState | null>(null);
  const [credentials, setCredentials] = useState<AgentCredentialsState | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [credentialsError, setCredentialsError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [removeImportId, setRemoveImportId] = useState<string | null>(null);
  const step = state?.step ?? "connections";
  const activeConnections = state?.services.flatMap((service) => service.connections.filter((connection) => connection.connected && connection.enabled).map((connection) => ({ service, connection }))) ?? [];

  useLayoutEffect(() => {
    alive.current = true;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const element = dialog.current;
    element?.showModal();
    return () => {
      alive.current = false;
      sequence.current += 1;
      element?.close();
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, []);

  useEffect(() => {
    const request = ++sequence.current;
    const current = () => alive.current && request === sequence.current;
    busy.current = false;
    setPending(null);
    setLoading(true);
    void Promise.allSettled([
      setupBridge ? setupBridge.dispatch("begin", { agentId }).then((next) => { if (current()) setState(next); }).catch((failure: unknown) => { if (current()) setError(errorMessage(failure)); }) : Promise.resolve(),
      credentialsBridge ? credentialsBridge.dispatch("status", { agentId }).then((next) => { if (current()) setCredentials(next); }).catch((failure: unknown) => { if (current()) setCredentialsError(errorMessage(failure)); }) : Promise.resolve(),
    ]).then(() => { if (current()) setLoading(false); });
    const refresh = () => refreshRef.current();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [agentId, setupBridge, credentialsBridge]);

  const runSetup = async <Action extends AgentSetupAction>(action: Action, args: AgentSetupActionArgs[Action], label: string): Promise<boolean> => {
    if (!setupBridge || busy.current) return false;
    busy.current = true;
    const request = ++sequence.current;
    setPending(label);
    setError(null);
    setNotice(null);
    try {
      const next = await setupBridge.dispatch(action, args);
      if (!alive.current || request !== sequence.current) return false;
      setState(next);
      return true;
    } catch (failure) {
      if (alive.current && request === sequence.current) setError(errorMessage(failure));
      return false;
    } finally {
      if (alive.current && request === sequence.current) { busy.current = false; setPending(null); }
    }
  };

  const runCredentials = async (action: AgentCredentialsAction, args: AgentCredentialsArguments, label: string) => {
    if (!credentialsBridge || busy.current) return;
    busy.current = true;
    const request = ++sequence.current;
    setPending(label);
    setCredentialsError(null);
    setNotice(null);
    try {
      const next = await credentialsBridge.dispatch(action, args);
      if (!alive.current || request !== sequence.current) return;
      setCredentials(next);
      if (action === "removeImport") setRemoveImportId(null);
    } catch (failure) {
      if (alive.current && request === sequence.current) setCredentialsError(errorMessage(failure));
    } finally {
      if (alive.current && request === sequence.current) { busy.current = false; setPending(null); }
    }
  };

  // OAuth can finish in a separate window. A focused refresh checks the real service state.
  refreshRef.current = () => {
    if (!loading && !busy.current && setupBridge) void runSetup("read", { agentId }, "Refreshing accounts…");
  };

  const moveTo = (next: SetupStep) => void runSetup("setStep", { agentId, step: next }, "Saving progress…");
  const close = () => {
    if (busy.current) return;
    if (state?.browserSignIn && setupBridge) {
      void runSetup("cancelBrowserSignIn", { agentId }, "Closing sign-in…").then((saved) => { if (saved && alive.current) onClose(); });
    } else onClose();
  };
  const connect = (service: AgentAccountService) => {
    void runSetup("connect", { agentId, serviceId: service.id }, `Opening ${service.name}…`).then((saved) => {
      if (saved && alive.current) setNotice(service.connectMethod === "browser" ? "Finish signing in in the account window, then choose “I’ve signed in”." : "Finish connecting your account in the opened window. Return here to refresh its status.");
    });
  };
  const disabled = loading || pending !== null;

  const serviceCard = (service: AgentAccountService) => {
    const connected = service.connections.filter((connection) => connection.connected);
    const awaiting = state?.browserSignIn?.serviceId === service.id;
    const canConnect = service.connectMethod !== "unavailable";
    return <div className="cw-agent-setup__service" key={service.id}>
      <div className="cw-agent-setup__service-heading"><ServiceLogo service={service} /><div><h3>{service.name}</h3><p>{service.description}</p></div>
        {connected.length === 0 && <button type="button" className="cw-agent-setup__connect" disabled={disabled || !canConnect || awaiting} onClick={() => connect(service)}>{awaiting ? "Connecting…" : canConnect ? "Connect" : "Unavailable"}</button>}
      </div>
      {connected.map((connection) => <div className="cw-agent-setup__connection" key={connection.id}>
        <div><strong>{connection.label}</strong><small>{connection.kind === "browser" || connection.confirmation === "user" ? "Browser sign-in · confirmed by you" : "Connected account"}{connection.enabled ? ` · Available to ${agentName}` : " · Access off"}</small></div>
        <AccessSwitch checked={connection.enabled} disabled={disabled} label={`Allow ${agentName} to use ${service.name}: ${connection.label}`} onChange={() => { void runSetup("setGrant", { agentId, serviceId: service.id, connectionId: connection.id, enabled: !connection.enabled }, "Saving access…"); }} />
      </div>)}
      {awaiting ? <div className="cw-agent-setup__signin"><p>Sign in in the account window. Confirm when it is ready for this agent.</p><div><button aria-label="Confirm completed account sign-in" className="cw-agent-setup__small-primary" type="button" disabled={disabled} onClick={() => { void runSetup("confirmBrowserSignIn", { agentId, serviceId: service.id }, "Saving browser access…"); }}>Confirm</button><button type="button" disabled={disabled} onClick={() => { void runSetup("cancelBrowserSignIn", { agentId }, "Closing sign-in…"); }}>Cancel</button></div></div> : null}
      {service.detail ? <p className="cw-agent-setup__service-detail">{service.detail}</p> : null}
      {connected.length > 0 && canConnect && <button aria-label={service.connectMethod === "browser" ? "Open account window" : "Connect another account"} className="cw-agent-setup__text-action" type="button" disabled={disabled || awaiting} onClick={() => connect(service)}>{service.connectMethod === "browser" ? "Open" : "Connect"}<CursorIcon name="arrow-right-up" size={12} /></button>}
    </div>;
  };

  const importCard = (kind: AgentImportKind) => {
    const isHistory = kind === "history";
    const count = (isHistory ? credentials?.historyCount : credentials?.passwordCount) ?? 0;
    const enabled = credentials?.grants[kind] === true;
    const unavailable = !credentialsBridge || !credentials || !credentials.encryptionAvailable;
    return <section className="cw-agent-setup__import-card">
      <div className="cw-agent-setup__service-heading"><span className="cw-agent-setup__service-logo"><CursorIcon name={isHistory ? "clock" : "shield"} size={22} /></span><div><h3>{isHistory ? "Google & browser history" : "Passwords & Keychain"}</h3><p>{isHistory ? "Add context from your browsing history." : "Let this agent autofill your saved accounts."}</p></div></div>
      <p className="cw-agent-setup__import-help">{isHistory ? "Choose a Google Takeout or Chrome history JSON export." : "Export selected passwords from Google Password Manager, Safari, or Apple Passwords, then choose the CSV file."}</p>
      {count > 0 && <div className="cw-agent-setup__connection"><div><strong>{count.toLocaleString()} {isHistory ? "history entries" : "saved logins"}</strong><small>{enabled ? `Available to ${agentName}` : "Already imported · Access off"}</small></div><AccessSwitch checked={enabled} disabled={disabled || unavailable} label={`Allow ${agentName} to use imported ${IMPORT_LABELS[kind].toLowerCase()}`} onChange={() => { void runCredentials("setGrant", { agentId, kind, enabled: !enabled }, "Saving access…"); }} /></div>}
      <div className="cw-agent-setup__import-actions"><button aria-label={`Import ${IMPORT_LABELS[kind].toLowerCase()} export`} type="button" disabled={disabled || unavailable} onClick={() => { void runCredentials(isHistory ? "importHistory" : "importPasswords", { agentId }, `Importing ${IMPORT_LABELS[kind].toLowerCase()}…`); }}><CursorIcon name="plus" size={14} />Import</button>{!isHistory && credentials?.passwordManagerAvailable && <button aria-label="Open Apple Passwords" type="button" disabled={disabled} onClick={() => { void runCredentials("openPasswordManager", { agentId }, "Opening Passwords…"); }}>Open<CursorIcon name="arrow-right-up" size={12} /></button>}</div>
      {credentials && !credentials.encryptionAvailable ? <p className="cw-agent-setup__service-detail">Unlock your computer’s secure storage to import account data.</p> : null}
    </section>;
  };

  return <dialog ref={dialog} className="cw-agent-setup" aria-labelledby={`${id}-title`} aria-describedby={`${id}-description`} onCancel={(event) => { event.preventDefault(); close(); }}>
    <div className="cw-agent-setup__topbar"><span title={`Set up ${agentName}`}>Set up {agentName}</span><button type="button" className="cw-agent-setup__icon-button" disabled={pending !== null} onClick={close} aria-label="Close agent setup"><CursorIcon name="close" size={18} /></button></div>
    <div className="cw-agent-setup__scroll">
      <div className="cw-agent-setup__content">
        <nav className="cw-agent-setup__steps" aria-label="Agent setup progress">{STEPS.map((item, index) => <button type="button" key={item.id} disabled={disabled || !state} aria-current={step === item.id ? "step" : undefined} onClick={() => moveTo(item.id)}><span>{STEPS.findIndex((entry) => entry.id === step) > index ? <CursorIcon name="check" size={10} /> : index + 1}</span>{item.label}</button>)}</nav>
        <header className="cw-agent-setup__intro"><div className={`cw-agent-setup__hero${step === "ready" ? " is-ready" : ""}`}><CursorIcon name={step === "connections" ? "agent" : step === "data" ? "books" : "check"} size={28} /></div><h2 id={`${id}-title`}>{step === "connections" ? "Make your agent more helpful" : step === "data" ? "Give it a little context" : `${agentName} is ready`}</h2><p id={`${id}-description`}>{step === "connections" ? "Connect your accounts, or turn on access to the ones you already use." : step === "data" ? "Bring the history and saved accounts you want this agent to use." : "Your choices are saved for this agent. You can change them anytime."}</p></header>
        {loading ? <p className="cw-agent-setup__loading" role="status"><span className="cw-agent-setup__spinner" />Loading your account settings…</p> : !setupBridge ? <p className="cw-agent-setup__notice" role="status">Agent setup is unavailable in this window. Open the desktop app to connect accounts.</p> : <>
          {step === "connections" && <div className="cw-agent-setup__stage" key="connections">
            <div className="cw-agent-setup__card">{state?.services.filter((service) => service.category !== "social").map(serviceCard)}</div>
            <section><div className="cw-agent-setup__section-title"><h3>Social & other accounts</h3><button className="cw-agent-setup__text-action" type="button" disabled={disabled} onClick={() => { void runSetup("read", { agentId }, "Refreshing accounts…"); }}><CursorIcon name="refresh" size={12} />Refresh</button></div><div className="cw-agent-setup__card">{state?.services.filter((service) => service.category === "social").map(serviceCard)}</div></section>
            <p className="cw-agent-setup__caption">Access is separate for each agent. Connected accounts can be reused with a switch.</p>
          </div>}
          {step === "data" && <div className="cw-agent-setup__stage" key="data">{importCard("history")}{importCard("passwords")}
            {!credentialsBridge ? <p className="cw-agent-setup__notice">Imports are unavailable in this window.</p> : null}
            {credentials?.imports.length ? <details className="cw-agent-setup__imports"><summary title="Manage imported files">Imports <span>{credentials.imports.length}</span></summary><ul>{credentials.imports.map((source) => <li key={source.id}><CursorIcon name="file" size={16} /><div><strong>{source.filename}</strong><small>{IMPORT_LABELS[source.kind]} · {source.count.toLocaleString()} entries</small>{removeImportId === source.id ? <div className="cw-agent-setup__remove-confirm"><p>Remove this import for every agent?</p><button aria-label="Remove import for every agent" type="button" disabled={disabled} onClick={() => { void runCredentials("removeImport", { agentId, importId: source.id }, "Removing import…"); }}>Remove</button><button type="button" disabled={disabled} onClick={() => setRemoveImportId(null)}>Keep</button></div> : null}</div><button className="cw-agent-setup__icon-button" aria-label={`Remove ${source.filename}`} type="button" disabled={disabled} onClick={() => setRemoveImportId(source.id)}><CursorIcon name="trash" size={14} /></button></li>)}</ul></details> : null}
            <p className="cw-agent-setup__caption"><CursorIcon name="shield" size={14} />You choose the files to import. Passwords stay encrypted and out of chat; Keychain is never read automatically.</p>
          </div>}
          {step === "ready" && <div className="cw-agent-setup__stage" key="ready"><div className="cw-agent-setup__card cw-agent-setup__summary"><div><CursorIcon name="person" size={18} /><span>Accounts</span><strong>{activeConnections.length ? `${activeConnections.length} enabled` : "None enabled"}</strong></div>{activeConnections.map(({ service, connection }) => <div className="cw-agent-setup__summary-account" key={`${service.id}:${connection.id}`}><ServiceLogo service={service} /><span>{service.name}<small>{connection.label}</small></span><CursorIcon name="check" size={14} /></div>)}<div><CursorIcon name="clock" size={18} /><span>History</span><strong>{credentials?.grants.history ? `${credentials.historyCount.toLocaleString()} entries` : "Access off"}</strong></div><div><CursorIcon name="shield" size={18} /><span>Password autofill</span><strong>{credentials?.grants.passwords ? `${credentials.passwordCount.toLocaleString()} logins` : "Access off"}</strong></div></div><button className="cw-agent-setup__text-action cw-agent-setup__edit-access" aria-label="Review account access" type="button" disabled={disabled} onClick={() => moveTo("connections")}>Review<CursorIcon name="arrow-right" size={13} /></button></div>}
        </>}
        <div className="cw-agent-setup__feedback" aria-live="polite">{error ? <p className="cw-agent-setup__error" role="alert">{error}<button type="button" disabled={disabled} onClick={() => { void runSetup("read", { agentId }, "Retrying…"); }}>Retry</button></p> : null}{step === "data" && credentialsError ? <p className="cw-agent-setup__error" role="alert">{credentialsError}<button type="button" disabled={disabled || !credentialsBridge} onClick={() => { void runCredentials("status", { agentId }, "Refreshing imports…"); }}>Retry</button></p> : null}{state?.warning ? <p>{state.warning}</p> : null}{step === "data" ? credentials?.notices.map((message) => <p key={message}>{message}</p>) : null}{notice ? <p>{notice}</p> : null}{pending ? <p className="cw-agent-setup__pending"><span className="cw-agent-setup__spinner" />{pending}</p> : null}</div>
      </div>
    </div>
    <footer className="cw-agent-setup__footer"><div>{step !== "connections" && <button type="button" className="cw-agent-setup__back" disabled={disabled} onClick={() => moveTo(step === "ready" ? "data" : "connections")}><CursorIcon name="chevron-left" size={13} />Back</button>}<button aria-label="Set up later" type="button" className="cw-agent-setup__later" disabled={pending !== null} onClick={close}>Later</button></div><button type="button" className="cw-agent-setup__primary" disabled={disabled || !state} onClick={() => { if (step === "ready") { void runSetup("finish", { agentId }, "Saving setup…").then((saved) => { if (saved && alive.current) onClose(); }); } else moveTo(step === "connections" ? "data" : "ready"); }}>{step === "ready" ? "Done" : "Continue"}{step !== "ready" && <CursorIcon name="arrow-right" size={14} />}</button></footer>
  </dialog>;
}

/** Remounting on account/agent changes drops pending UI work and prevents stale completion updates. */
export function AgentSetupDialog({ accountGeneration, ...props }: AgentSetupDialogProps) {
  return createPortal(<SetupContent key={`${accountGeneration}:${props.agentId}`} {...props} />, document.body);
}
