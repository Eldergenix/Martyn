import { useEffect, useRef, useState } from "react";
import type { ConnectionAuthorizeResult, ConnectedAccount } from "@praxa/agent-sdk/contracts";
import type { PraxaConnectionReference, PraxaConnectionSnapshot } from "../../../../source/shared/praxa-connections";
import type { ProductionCoordinatorClient } from "../coordinator-client";
import { CursorIcon } from "./CursorIcon";
import { ConnectorLogo } from "./ConnectorLogo";

export interface PraxaConnectionsPanelProps {
  readonly client: ProductionCoordinatorClient;
  readonly agentId: string;
  readonly agentName: string;
  readonly initialAccountReference?: PraxaConnectionReference;
  readonly openExternal: (url: string) => Promise<unknown>;
}

const REFERENCE_CHAT_MISMATCH = "This saved app belongs to a different chat. Its accounts couldn't be opened.";

function accountIsSelected(snapshot: PraxaConnectionSnapshot, account: ConnectedAccount): boolean {
  const selected = snapshot.inventory.selectedByToolkit?.[account.toolkit];
  return selected?.accountId === account.id && selected.revision === account.revision && account.status === "connected";
}

function accountStatus(account: ConnectedAccount): string {
  return account.status === "connected" ? "Connected" : account.status === "expired" ? "Reconnect required"
    : account.status === "disconnected" ? "Disconnected" : "Status unavailable";
}

/** The same account identity row is used in its reader and the account chooser. */
function ConnectedAccountRow({ account, snapshot, serviceName, disabled, onSelect }: {
  account: ConnectedAccount; snapshot: PraxaConnectionSnapshot; serviceName: string; disabled: boolean;
  onSelect?: (account: ConnectedAccount) => void;
}) {
  const selected = accountIsSelected(snapshot, account);
  const selectable = account.status === "connected" && (snapshot.inventory.availability === "known" || account.toolkit === "agent_inbox");
  const selectionLabel = selected ? `${account.label} is selected for this chat` : `Use ${account.label} for this chat`;
  return <div className="cw-agent-setup__service"><div className="cw-agent-setup__service-heading">
    <ConnectorLogo toolkit={account.toolkit} name={serviceName} />
    <div><h3>{account.label}</h3><p>{serviceName} · {selected ? "Selected for this chat" : accountStatus(account)}</p></div>
    {onSelect ? <button className="cw-agent-setup__connect cw-praxa-connections__select" type="button"
      aria-label={selectionLabel} title={selectionLabel} aria-pressed={selected} disabled={disabled || !selectable || selected}
      onClick={() => onSelect(account)}><CursorIcon name={selected ? "check" : "plus"} size={14} /></button> : null}
  </div></div>;
}

function ConnectedAccountDetails({ account, snapshot, reference, serviceName }: {
  account: ConnectedAccount; snapshot: PraxaConnectionSnapshot; reference: PraxaConnectionReference; serviceName: string;
}) {
  const verified = account.verifiedAt == null ? null : new Date(account.verifiedAt);
  return <section className="cw-praxa-connections__reference" aria-label={`${serviceName} account details`}>
    <div className="cw-agent-setup__card"><ConnectedAccountRow account={account} snapshot={snapshot} serviceName={serviceName} disabled />
      <dl className="cw-praxa-connections__details">
        <div><dt>Status</dt><dd>{accountStatus(account)}</dd></div>
        <div><dt>This chat</dt><dd>{accountIsSelected(snapshot, account) ? "Selected" : "Not selected"}</dd></div>
        <div><dt>Access</dt><dd>{account.scopeState !== "known" ? "Granted access couldn't be confirmed."
          : account.grantedScopes.length === 0 ? "No granted access reported."
            : <ul>{account.grantedScopes.map(scope => <li key={scope}>{scope}</li>)}</ul>}</dd></div>
        <div><dt>Last checked</dt><dd>{verified && Number.isFinite(verified.getTime()) ? verified.toLocaleString() : "Not reported"}</dd></div>
      </dl>
    </div>
    {account.revision !== reference.revision ? <p className="cw-agent-setup__notice" role="status">This account has changed since the reference was added. Add it again from Apps before using it in a new message.</p> : null}
  </section>;
}

/** Uses canonical account identities and explicit per-chat selection. */
export function PraxaConnectionsPanel(props: PraxaConnectionsPanelProps) {
  const reference = props.initialAccountReference;
  return <ConnectionsSession key={JSON.stringify([props.agentId, reference?.conversationId, reference?.accountId,
    reference?.toolkit, reference?.revision])} {...props} />;
}

function ConnectionsSession({ client, agentId, agentName, initialAccountReference: reference, openExternal }: PraxaConnectionsPanelProps) {
  const [snapshot, setSnapshot] = useState<PraxaConnectionSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState<(Omit<ConnectionAuthorizeResult, "redirectUrl"> & { toolkit: string }) | null>(null);
  const [showAll, setShowAll] = useState(reference == null);
  const current = useRef<{ controller: AbortController; busy: boolean } | null>(null);
  const publishSnapshot = (next: PraxaConnectionSnapshot, signal: AbortSignal) => {
    signal.throwIfAborted();
    if (reference && next.conversationId !== reference.conversationId) throw new Error(REFERENCE_CHAT_MISMATCH);
    setSnapshot(next); setPending(next.pendingAuthorization ?? null); setError(null);
  };

  useEffect(() => {
    const state = { controller: new AbortController(), busy: false };
    current.current = state;
    const load = () => {
      if (state.controller.signal.aborted || state.busy) return;
      state.busy = true;
      setBusy("Refreshing accounts…");
      void client.call("getPraxaConnections", { agentId }, { signal: state.controller.signal }).then(value => {
        publishSnapshot(value as PraxaConnectionSnapshot, state.controller.signal);
      }).catch(cause => { if (!state.controller.signal.aborted) setError(cause instanceof Error && cause.message === REFERENCE_CHAT_MISMATCH
        ? REFERENCE_CHAT_MISMATCH : "Connected accounts couldn't be loaded. Refresh to try again."); })
        .finally(() => { state.busy = false; if (!state.controller.signal.aborted) { setLoading(false); setBusy(null); } });
    };
    setSnapshot(null); setPending(null); setLoading(true); setError(null); setBusy(null); setNotice(null);
    load();
    const stop = client.subscribeTransport(value => { if (value === "connected") load(); });
    window.addEventListener("focus", load);
    return () => { state.controller.abort(); stop(); window.removeEventListener("focus", load); };
  }, [client, agentId]);

  const run = async (label: string, operation: (signal: AbortSignal) => Promise<void>) => {
    const state = current.current;
    if (!state || state.controller.signal.aborted || state.busy) return;
    state.busy = true; setBusy(label); setError(null); setNotice(null);
    try { await operation(state.controller.signal); }
    catch { if (!state.controller.signal.aborted) setError("This change couldn't be confirmed. Refresh the accounts before trying again."); }
    finally { state.busy = false; if (!state.controller.signal.aborted) setBusy(null); }
  };
  const loadSnapshot = async (method: string, args: Record<string, unknown>, signal: AbortSignal) => {
    const value = await client.call(method, { agentId, ...args }, { signal }) as PraxaConnectionSnapshot;
    publishSnapshot(value, signal);
  };
  const select = (account: ConnectedAccount) => void run("Saving account…", async signal => {
    await loadSnapshot("selectPraxaConnection", { accountId: account.id, revision: account.revision }, signal);
    setNotice(`${account.label} is selected for this chat.`);
  });
  const connect = (toolkit: string) => void run("Opening sign-in…", async signal => {
    const authorization = await client.call("authorizePraxaConnection", { agentId, toolkit }, { signal }) as ConnectionAuthorizeResult;
    signal.throwIfAborted();
    const url = new URL(authorization.redirectUrl);
    if (url.protocol !== "https:" || url.username || url.password || Date.parse(authorization.expiresAt) <= Date.now()) throw new Error("Invalid sign-in request");
    setPending({ requestId: authorization.requestId, expiresAt: authorization.expiresAt, toolkit });
    await openExternal(url.href); signal.throwIfAborted();
    setNotice("Finish signing in, then choose “Finish” below.");
  });
  const disabled = loading || busy !== null;
  const names = new Map(snapshot?.catalog.toolkits.map(item => [item.slug, item.name]) ?? []);
  const focusedAccount = reference && snapshot?.conversationId === reference.conversationId
    ? snapshot.inventory.accounts.find(account => account.id === reference.accountId && account.toolkit === reference.toolkit) : undefined;
  return <section className="cw-praxa-connections" aria-label="Connected accounts">
    <div className="cw-agent-setup__section-title"><h3>{showAll ? `Accounts for ${agentName}` : `App details for ${agentName}`}</h3><button type="button" className="cw-agent-setup__text-action" disabled={disabled} onClick={() => void run("Refreshing…", signal => loadSnapshot("refreshPraxaConnections", {}, signal))}><CursorIcon name="refresh" size={13} />Refresh</button></div>
    <p className="cw-agent-setup__import-help">{showAll ? "Choose the account this chat should use. Your connections and selected accounts are shared with mobile."
      : "This is the account referenced in your message. Opening its details doesn't select it for this chat."}</p>
    {loading ? <p className="cw-agent-setup__loading" role="status">Loading connected accounts…</p> : <>
      {snapshot?.inventory.availability === "unknown" && <p className="cw-agent-setup__notice" role="status">Provider account status couldn't be confirmed. Refresh before selecting an account.</p>}
      {!showAll && reference ? <>
        {focusedAccount && snapshot ? <ConnectedAccountDetails account={focusedAccount} snapshot={snapshot} reference={reference}
          serviceName={names.get(focusedAccount.toolkit) ?? focusedAccount.toolkit.replaceAll("_", " ")} />
          : snapshot ? <p className="cw-agent-setup__notice" role="status">This saved account is no longer available in this chat. Refresh to check its status.</p> : null}
        <button className="cw-agent-setup__text-action cw-praxa-connections__manage" type="button" onClick={() => setShowAll(true)}>Manage accounts<CursorIcon name="chevron-right" size={13} /></button>
      </> : <>
        <div className="cw-agent-setup__card">{snapshot?.inventory.accounts.map(account => <ConnectedAccountRow key={account.id}
          account={account} snapshot={snapshot} serviceName={names.get(account.toolkit) ?? account.toolkit.replaceAll("_", " ")}
          disabled={disabled} onSelect={select} />)}</div>
        {snapshot?.inventory.accounts.length === 0 && <p className="cw-agent-setup__notice">Connect an account below to use email, calendars and other apps.</p>}
        {pending && <div className="cw-agent-setup__signin"><p>Complete {names.get(pending.toolkit) ?? pending.toolkit} sign-in in your browser.</p><div><button type="button" aria-label="Finish connecting this account" disabled={disabled} onClick={() => void run("Finishing connection…", async signal => { await loadSnapshot("completePraxaConnection", { requestId: pending.requestId }, signal); setNotice("Connected. Choose the + button beside the account to use it in this chat."); })}>Finish</button><button type="button" disabled={disabled} onClick={() => void run("Dismissing sign-in…", signal => loadSnapshot("dismissPraxaConnection", { requestId: pending.requestId }, signal))}>Dismiss</button></div></div>}
        {snapshot?.catalog.toolkits.length ? <details className="cw-praxa-connections__catalog"><summary>Connect</summary><div className="cw-agent-setup__card">{snapshot.catalog.toolkits.map(toolkit => <div className="cw-agent-setup__service" key={toolkit.slug}><div className="cw-agent-setup__service-heading"><ConnectorLogo toolkit={toolkit.slug} name={toolkit.name} /><div><h3>{toolkit.name}</h3><p>{toolkit.permittedActions.includes("write") ? "Read and write tools · action approvals apply" : "Read tools"}</p></div><button type="button" className="cw-agent-setup__connect" aria-label={toolkit.authAvailable ? `Connect ${toolkit.name}` : `${toolkit.name} is unavailable`} disabled={disabled || !toolkit.authAvailable || pending !== null} onClick={() => connect(toolkit.slug)}>{toolkit.authAvailable ? "Connect" : "Unavailable"}</button></div></div>)}</div></details> : null}
      </>}
    </>}
    <div className="cw-agent-setup__feedback" aria-live="polite">{error && <p className="cw-agent-setup__error" role="alert">{error}</p>}{snapshot?.warning && <p>{snapshot.warning}</p>}{notice && <p>{notice}</p>}{busy && <p role="status">{busy}</p>}</div>
  </section>;
}
