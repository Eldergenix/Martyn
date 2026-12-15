import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { CanonicalVaultBridge } from "../../../../source/shared/canonical-vault";
import type { PraxaPresenceBridge } from "../../../../source/shared/praxa-presence";
import type { PraxaConnectionReference } from "../../../../source/shared/praxa-connections";
import type { ProductionCoordinatorClient } from "../coordinator-client";
import { CanonicalVaultPanel } from "./CanonicalVaultPanel";
import { PraxaConnectionsPanel } from "./PraxaConnectionsPanel";
import { CursorIcon } from "./CursorIcon";
import { ThemeTab, ThemeTabs } from "../../recovered/ui/theme-tabs";
import "./agent-setup.css";
import "./praxa-accounts.css";

const ACCOUNT_TABS = ["accounts", "vault"] as const;
type AccountTab = typeof ACCOUNT_TABS[number];

interface Props {
  readonly client: ProductionCoordinatorClient;
  readonly agentId: string;
  readonly agentName: string;
  readonly accountGeneration: number;
  readonly initialAccountReference?: PraxaConnectionReference;
  readonly vaultBridge?: CanonicalVaultBridge;
  readonly presenceBridge?: PraxaPresenceBridge;
  readonly openExternal: (url: string) => Promise<unknown>;
  readonly onClose: () => void;
}

function AccountsContent({ client, agentId, agentName, accountGeneration, initialAccountReference, vaultBridge, presenceBridge, openExternal, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [tab, setTab] = useState<AccountTab>("accounts");
  const tabButtons = useRef<Partial<Record<AccountTab, HTMLButtonElement | null>>>({});
  const navigateTabs = (event: KeyboardEvent<HTMLButtonElement>) => {
    const index = ACCOUNT_TABS.indexOf(tab);
    const next = event.key === "ArrowRight" ? ACCOUNT_TABS[(index + 1) % ACCOUNT_TABS.length]
      : event.key === "ArrowLeft" ? ACCOUNT_TABS[(index + ACCOUNT_TABS.length - 1) % ACCOUNT_TABS.length]
        : event.key === "Home" ? ACCOUNT_TABS[0] : event.key === "End" ? ACCOUNT_TABS[ACCOUNT_TABS.length - 1] : undefined;
    if (!next) return;
    event.preventDefault(); setTab(next); tabButtons.current[next]?.focus();
  };
  useLayoutEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); if (previous?.isConnected) previous.focus(); };
  }, []);
  return <dialog ref={dialog} className="cw-agent-setup cw-praxa-accounts" aria-labelledby={`${id}-title`} onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="cw-agent-setup__topbar"><span>{agentName}</span><button className="cw-agent-setup__icon-button" type="button" onClick={onClose} aria-label="Close connected accounts"><CursorIcon name="close" size={18} /></button></div>
    <header className="cw-praxa-accounts__header">
      <h2 id={`${id}-title`}>{initialAccountReference ? "Connected app" : "Your accounts"}</h2>
      <ThemeTabs as="nav" className="cw-praxa-accounts__tabs" keyboardNavigation={false} role="tablist" aria-label="Account settings">{ACCOUNT_TABS.map(value => <ThemeTab key={value} ref={element => { tabButtons.current[value] = element; }} id={`${id}-${value}-tab`} type="button" role="tab" aria-selected={tab === value} aria-controls={`${id}-${value}-panel`} aria-label={value === "accounts" ? "Connected apps" : "Passwords and cookies"} tabIndex={tab === value ? 0 : -1} onKeyDown={navigateTabs} onClick={() => setTab(value)}>{value === "accounts" ? "Apps" : "Vault"}</ThemeTab>)}</ThemeTabs>
    </header>
    <div className="cw-agent-setup__scroll"><div className="cw-agent-setup__content">
      <div id={`${id}-accounts-panel`} role="tabpanel" aria-labelledby={`${id}-accounts-tab`} hidden={tab !== "accounts"}><PraxaConnectionsPanel client={client} agentId={agentId} agentName={agentName} initialAccountReference={initialAccountReference} openExternal={openExternal} /></div>
      <div id={`${id}-vault-panel`} role="tabpanel" aria-labelledby={`${id}-vault-tab`} hidden={tab !== "vault"}>{tab === "vault" && <CanonicalVaultPanel agentId={agentId} accountGeneration={accountGeneration} bridge={vaultBridge} presenceBridge={presenceBridge} />}</div>
    </div></div>
    <footer className="cw-agent-setup__footer"><span /><button className="cw-agent-setup__primary" type="button" onClick={onClose}>Done</button></footer>
  </dialog>;
}

export function PraxaAccountsDialog(props: Props) {
  const reference = props.initialAccountReference;
  return createPortal(<AccountsContent key={JSON.stringify([props.accountGeneration, props.agentId, reference?.conversationId,
    reference?.accountId, reference?.toolkit, reference?.revision])} {...props} />, document.body);
}
