// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#L499 bytes 2328200,2331500,2332789,2337409,2346511,2346725,2346952,2347189,2347629,2347841,2347970; sha256=ef4e9831b65d39633f09c9ad0c083b98b7ebf52e3bb558182aee5bde31f876fa
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { CursorAuthStatus, CursorUsageSummary, DesktopBridge } from "../../../contracts/desktop-bridge";
import { accountMenuSessionAction } from "./session-action";
import { SandMenuContent, SandMenuItem, SandMenuRoot, SandMenuTrigger } from "../../../ui/sand-floating-primitives";
import { CodexIcon } from "../../../../production/codex-workspace/CodexIcon";
import { ProfileMenuIcon, type ProfileMenuIconName } from "./profile-menu-icons";
import { accountPlanLabel, useAccountOverview } from "./account-overview";
import { AccountUsageDetails } from "./usage-details";
import "./account-menu.css";

export interface AccountMenuProps {
  account: CursorAuthStatus | null;
  accountLabel: string;
  bridge: Pick<DesktopBridge, "cursorAccount">;
  displayName: string;
  experimentsSnapshot: unknown;
  isOpen: boolean;
  updatePill?: ReactNode;
  onError(message: string): void;
  onOpenAbout(): void;
  onOpenFeedback(): void;
  onOpenHelp(): void;
  onOpenShortcuts(): void;
  onOpenIos(): void;
  onOpenSettings(): void;
  onOpenProfile(): void;
  onInviteFriend(): void;
  onOpenUsage(): void;
  onOpenChange(open: boolean): void;
  onRequestLogout(): void;
  onStatus(status: CursorAuthStatus): void;
  labels: {
    about: string;
    helpCenter: string;
    logOut: string;
    sendFeedback: string;
    settings: string;
    signIn: string;
    weeklyUsage: string;
    included: string;
    onDemand: string;
    spendThisCycle: string;
    changeLimit: string;
    ios: string;
  };
}

function isIosLinkEnabled(snapshot: unknown): boolean {
  if (typeof snapshot !== "object" || snapshot == null || Array.isArray(snapshot)) return false;
  const gates = (snapshot as { featureGates?: unknown }).featureGates;
  return typeof gates === "object" && gates != null && !Array.isArray(gates)
    && (gates as { sand_get_grok_bot_ios?: unknown }).sand_get_grok_bot_ios === true;
}

function percentLabel(value: number | null): string {
  return value == null ? "—" : `${Math.max(0, Math.min(100, Math.round(value)))}%`;
}

const MINUTES_PER_DAY = 1440;

function countdownLabel(nextResetMs: number | null, nowMs: number, prefix: "Resets" | "Ends"): string | null {
  if (nextResetMs == null || !Number.isFinite(nextResetMs)) return null;
  const days = Math.ceil((nextResetMs - nowMs) / (MINUTES_PER_DAY * 60 * 1000));
  if (days <= 0) return `${prefix} today`;
  return `${prefix} in ${days} ${days === 1 ? "day" : "days"}`;
}

export function usageResetLabel(summary: Pick<CursorUsageSummary, "sandUsageResetTimestampMs" | "isSandTrial" | "hasNonZeroIncludedLimit">, nowMs: number): string | null {
  const prefix = summary.isSandTrial ? "Ends" : "Resets";
  return countdownLabel(summary.sandUsageResetTimestampMs, nowMs, prefix)
    ?? null;
}

export function accountUsageIdentity(account: CursorAuthStatus | null): string | null {
  return account?.kind === "logged-in" ? `logged-in:${account.authId ?? account.email ?? "account"}` : null;
}

function currencyLabel(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function onDemandLabel(summary: CursorUsageSummary): string {
  const onDemand = summary.onDemand;
  if (onDemand == null) return "—";
  const used = currencyLabel(onDemand.usedCents);
  return onDemand.limitCents == null ? used : `${used} / ${currencyLabel(onDemand.limitCents)}`;
}

export function normalizeAccountName(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** The account-scoped bridge commit used by both native blur and detached-ref cleanup. */
export async function commitAccountName(
  bridge: Pick<DesktopBridge, "cursorAccount">,
  value: string
): Promise<CursorAuthStatus | null> {
  const next = normalizeAccountName(value);
  return next.length === 0 ? null : bridge.cursorAccount.updateName(next);
}

interface AccountNameEditorProps {
  bridge: Pick<DesktopBridge, "cursorAccount">;
  onError(message: string): void;
  onStatus(status: CursorAuthStatus): void;
}

function AccountNameEditor({ bridge, onError, onStatus }: AccountNameEditorProps) {
  const [mode, setMode] = useState<"viewing" | "editing" | "saving">("viewing");
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const cancelOnBlurRef = useRef(false);
  const blurHandledRef = useRef(false);
  const viaKeyboardRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const cancel = useCallback(() => {
    setDraft("");
    setMode("viewing");
  }, []);

  const save = useCallback(async (value: string) => {
    if (normalizeAccountName(value).length === 0) {
      cancel();
      return;
    }
    setMode("saving");
    try {
      const status = await commitAccountName(bridge, value);
      if (!mountedRef.current) return;
      if (status == null) {
        cancel();
        return;
      }
      onStatus(status);
      setDraft("");
      setMode("viewing");
    } catch (reason) {
      if (!mountedRef.current) return;
      setMode("editing");
      onError(`Couldn’t save your name: ${reason instanceof Error ? reason.message : String(reason)}`);
      queueMicrotask(() => inputRef.current?.focus());
    }
  }, [bridge, cancel, onError, onStatus]);

  const saveRef = useRef(save);
  saveRef.current = save;
  const blurHandlerRef = useRef<(value: string) => void>(() => undefined);
  blurHandlerRef.current = (value) => {
    if (mode === "saving" || blurHandledRef.current) return;
    blurHandledRef.current = true;
    const viaKeyboard = viaKeyboardRef.current;
    viaKeyboardRef.current = false;
    if (cancelOnBlurRef.current) {
      cancelOnBlurRef.current = false;
      void viaKeyboard;
      cancel();
      return;
    }
    void saveRef.current(value);
  };

  const inputRefCallback = useCallback((node: HTMLInputElement | null): (() => void) | void => {
    if (node == null) return;
    inputRef.current = node;
    blurHandledRef.current = false;
    cancelOnBlurRef.current = false;
    viaKeyboardRef.current = false;
    node.focus();
    node.select();
    const nativeBlurHandler = () => blurHandlerRef.current(node.value);
    node.addEventListener("blur", nativeBlurHandler);
    return () => {
      node.removeEventListener("blur", nativeBlurHandler);
      inputRef.current = null;
      if (blurHandledRef.current || node.disabled) return;
      const value = node.value.trim();
      if (value.length > 0 && value !== (node.dataset.initial ?? "")) void saveRef.current(node.value);
    };
  }, []);

  if (mode === "viewing") {
    return <button aria-label="Enter your name" className="sand-agents-sidebar__account-name" onClick={() => setMode("editing")} type="button">Name</button>;
  }

  return <input
    aria-label="Your name"
    autoComplete="off"
    className="sand-agents-sidebar__account-name-input"
    data-initial=""
    disabled={mode === "saving"}
    maxLength={200}
    onBlur={(event) => blurHandlerRef.current(event.currentTarget.value)}
    onChange={(event) => setDraft(event.currentTarget.value)}
    onFocus={() => {
      blurHandledRef.current = false;
      cancelOnBlurRef.current = false;
      viaKeyboardRef.current = false;
    }}
    onKeyDown={(event) => {
      event.stopPropagation();
      if (event.key === "Enter") {
        event.preventDefault();
        viaKeyboardRef.current = true;
        blurHandlerRef.current(event.currentTarget.value);
        event.currentTarget.blur();
      } else if (event.key === "Escape") {
        event.preventDefault();
        cancelOnBlurRef.current = true;
        viaKeyboardRef.current = true;
        blurHandlerRef.current(event.currentTarget.value);
        event.currentTarget.blur();
      }
    }}
    placeholder="Enter your name"
    ref={inputRefCallback}
    spellCheck={false}
    value={draft}
  />;
}

function ProfileMenuLabel({ icon, children, trailing }: { icon: ProfileMenuIconName; children: ReactNode; trailing?: ReactNode }) {
  return <><span className="praxa-profile-menu__icon"><ProfileMenuIcon name={icon} /></span><span className="praxa-profile-menu__label">{children}</span>{trailing}</>;
}

interface ProfileHelpAction {
  icon: ProfileMenuIconName;
  label: string;
  onSelect(): void;
}

/** Codex's rail profile menu keeps Help in a bottom-aligned flyout. */
function ProfileHelpMenu({ activeIndex, actions, index, label, onActiveIndexChange, onCloseParent, parentOpen }: {
  activeIndex: number | null;
  actions: readonly ProfileHelpAction[];
  index: number;
  label: string;
  onActiveIndexChange(index: number): void;
  onCloseParent(): void;
  parentOpen: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [activeIndexInHelp, setActiveIndexInHelp] = useState<number | null>(0);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const setTriggerRef = useCallback((node: HTMLButtonElement | null) => { triggerRef.current = node; }, []);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearCloseTimer = () => {
    if (closeTimerRef.current != null) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = null;
  };
  useEffect(() => {
    if (!parentOpen || activeIndex !== index) setOpen(false);
    return () => {
      if (closeTimerRef.current != null) clearTimeout(closeTimerRef.current);
    };
  }, [activeIndex, index, parentOpen]);
  return <div className="praxa-profile-menu__help" onKeyDown={(event) => {
    // Portal events also bubble through the parent menu's React tree.
    if (event.target instanceof Element && event.target.closest(".praxa-profile-help-menu") != null) {
      if (event.key === "Tab") onCloseParent();
      event.stopPropagation();
    }
  }} onMouseEnter={clearCloseTimer} onMouseLeave={() => {
    clearCloseTimer();
    closeTimerRef.current = setTimeout(() => setOpen(false), 200);
  }}>
    <SandMenuRoot activeIndex={activeIndexInHelp} focusItemOnOpen={keyboardOpen} offset={6} onActiveIndexChange={setActiveIndexInHelp} onOpenChange={(next) => { if (next) setActiveIndexInHelp(0); setOpen(next); }} open={open} placement="right-end" returnFocus={keyboardOpen}>
      <SandMenuTrigger><button
        className="ui-menu__row praxa-profile-menu__help-trigger"
        data-component="menu-row"
        data-focused={activeIndex === index || undefined}
        onClick={(event) => {
          // Help is an open action; suppress the generic trigger's toggle after hover.
          event.preventDefault();
          clearCloseTimer();
          setKeyboardOpen(event.detail === 0);
          if (event.detail === 0) setActiveIndexInHelp(0);
          setOpen(true);
        }}
        onFocus={() => onActiveIndexChange(index)}
        onKeyDown={(event) => {
          if (event.key === "ArrowRight") {
            event.preventDefault();
            event.stopPropagation();
            setActiveIndexInHelp(0);
            setKeyboardOpen(true);
            setOpen(true);
          } else if (event.key === "ArrowLeft" && open) {
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
          }
        }}
        onMouseEnter={() => { clearCloseTimer(); onActiveIndexChange(index); setKeyboardOpen(false); setOpen(true); }}
        ref={setTriggerRef}
        role="menuitem"
        tabIndex={activeIndex === index ? 0 : -1}
        type="button"
      ><ProfileMenuLabel icon="help" trailing={<CodexIcon className="praxa-profile-menu__chevron" name="chevron-right" size={12} />}>{label}</ProfileMenuLabel></button></SandMenuTrigger>
      <SandMenuContent ariaLabel={label} className="praxa-profile-help-menu">
        <div className="praxa-profile-menu__layout" onMouseMove={(event) => {
          if (!(event.target instanceof Element)) return;
          const row = event.target.closest<HTMLElement>('[data-component="menu-row"]');
          if (row == null || !event.currentTarget.contains(row) || row.getAttribute("aria-disabled") === "true") return;
          const rows = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[data-component="menu-row"]'));
          setKeyboardOpen(false);
          setActiveIndexInHelp(rows.indexOf(row));
          if (document.activeElement !== row) row.focus({ preventScroll: true });
        }} onKeyDown={(event) => {
          if (event.key === "ArrowLeft") {
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
            triggerRef.current?.focus({ preventScroll: true });
          }
        }}>
          {actions.map((action, actionIndex) => <SandMenuItem index={actionIndex} key={action.icon} onSelect={() => { setOpen(false); onCloseParent(); action.onSelect(); }}><ProfileMenuLabel icon={action.icon}>{action.label}</ProfileMenuLabel></SandMenuItem>)}
        </div>
      </SandMenuContent>
    </SandMenuRoot>
  </div>;
}

export function AccountMenu({
  account,
  accountLabel,
  bridge,
  displayName,
  experimentsSnapshot,
  isOpen,
  updatePill,
  onError,
  onOpenAbout,
  onOpenFeedback,
  onOpenHelp,
  onOpenShortcuts,
  onOpenIos,
  onOpenSettings,
  onOpenProfile,
  onInviteFriend,
  onOpenUsage,
  onOpenChange,
  onRequestLogout,
  onStatus,
  labels
}: AccountMenuProps) {
  const [busy, setBusy] = useState(false);
  const [avatarDataUrl, setAvatarDataUrl] = useState<string | null>(null);
  const [usageSnapshot, setUsageSnapshot] = useState<{ identity: string; summary: CursorUsageSummary } | null>(null);
  const [usageOpen, setUsageOpen] = useState(false);
  const [activeMenuIndex, setActiveMenuIndex] = useState<number | null>(0);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const usageIdentity = accountUsageIdentity(account);
  const accountOverview = useAccountOverview(bridge, usageIdentity, isOpen);
  const overview = accountOverview.overview;
  const planLabel = accountPlanLabel(overview);
  const menuLayoutRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isOpen || !keyboardOpen) return;
    const rows = Array.from(menuLayoutRef.current?.querySelectorAll<HTMLElement>('[data-component="menu-row"]:not([aria-disabled="true"])') ?? []);
    const row = rows[activeMenuIndex ?? 0] ?? rows.at(-1);
    if (row != null && document.activeElement !== row) row.focus({ preventScroll: true });
  }, [activeMenuIndex, isOpen, keyboardOpen]);
  useEffect(() => {
    let active = true;
    setAvatarDataUrl(null);
    if (account?.kind !== "logged-in") {
      return () => { active = false; };
    }
    void bridge.cursorAccount.getAvatar().then((value) => {
      if (active) setAvatarDataUrl(typeof value === "string" && value.length > 0 ? value : null);
    }).catch(() => {
      if (active) setAvatarDataUrl(null);
    });
    return () => { active = false; };
  }, [usageIdentity, bridge, isOpen, account?.kind === "logged-in" ? account.profilePictureUrl : undefined]);

  useEffect(() => {
    let active = true;
    const identity = accountUsageIdentity(account);
    if (identity == null || !isOpen) {
      setUsageSnapshot(null);
      setUsageOpen(false);
      return () => { active = false; };
    }
    void bridge.cursorAccount.getUsageSummary().then((summary) => {
      if (!active) return;
      setUsageSnapshot(summary == null ? null : { identity, summary });
    }).catch(() => {
      if (active) setUsageSnapshot(null);
    });
    return () => { active = false; };
  }, [account?.kind, account?.kind === "logged-in" ? account.authId : undefined, account?.kind === "logged-in" ? account.email : undefined, bridge, isOpen]);

  const runSession = async (action: () => Promise<CursorAuthStatus>) => {
    if (busy) return;
    setBusy(true);
    try {
      onStatus(await action());
      onOpenChange(false);
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };
  const signIn = () => runSession(() => bridge.cursorAccount.login());
  const cancelSignIn = () => runSession(() => bridge.cursorAccount.cancelLogin());
  const sessionAction = accountMenuSessionAction(account ?? null);
  const closeAnd = (action: () => void) => {
    onOpenChange(false);
    action();
  };
  const showIosLink = isIosLinkEnabled(experimentsSnapshot);
  const usageNow = Date.now();
  const usageSummary = usageSnapshot?.identity === usageIdentity ? usageSnapshot.summary : null;
  const includedResetLabel = usageSummary == null ? null : countdownLabel(usageSummary.sandUsageResetTimestampMs, usageNow, usageSummary.isSandTrial ? "Ends" : "Resets");
  let menuIndex = 0;
  const nextMenuIndex = () => menuIndex++;
  const helpActions: ProfileHelpAction[] = [
    { icon: "guide", label: labels.helpCenter === "Help" ? "User guide" : labels.helpCenter, onSelect: onOpenHelp },
    { icon: "settings", label: "Keyboard shortcuts", onSelect: onOpenShortcuts },
    { icon: "feedback", label: labels.sendFeedback, onSelect: onOpenFeedback },
    { icon: "about", label: labels.about, onSelect: onOpenAbout },
    ...(showIosLink ? [{ icon: "ios" as const, label: labels.ios, onSelect: onOpenIos }] : []),
  ];

  return (
    <div className="sand-agents-sidebar__account sand-agents-sidebar__footer" data-account-menu-open={isOpen || undefined}>
      {updatePill ?? null}
      <SandMenuRoot activeIndex={activeMenuIndex} closeOnSelect={false} offset={4} onActiveIndexChange={setActiveMenuIndex} onOpenChange={(open) => { if (open) setActiveMenuIndex(0); onOpenChange(open); }} open={isOpen} placement="right-end">
        <SandMenuTrigger>
          <button aria-expanded={isOpen} aria-haspopup="menu" aria-label="Open profile menu" onClick={(event) => setKeyboardOpen(event.detail === 0)} onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setKeyboardOpen(true);
              setActiveMenuIndex(event.key === "ArrowUp" ? menuIndex - 1 : 0);
              onOpenChange(true);
            }
          }} title={displayName} type="button">
            <span aria-hidden="true">{avatarDataUrl == null ? displayName.slice(0, 1).toUpperCase() : <img alt="" src={avatarDataUrl} />}</span>
            <span><strong>{displayName}</strong>{account?.kind === "logged-in" ? <small>{planLabel ?? "Account"}</small> : null}</span>
          </button>
        </SandMenuTrigger>
        <SandMenuContent ariaLabel={accountLabel} className="praxa-profile-menu" style={{ transform: "translateY(-4px)" }}>
          <div className="praxa-profile-menu__layout" data-component="menu-layout" ref={menuLayoutRef} onKeyDown={(event) => { if (event.key === "Tab") onOpenChange(false); }} onMouseMove={(event) => {
            if (!(event.target instanceof Element)) return;
            const row = event.target.closest<HTMLElement>('[data-component="menu-row"]');
            if (row == null || !event.currentTarget.contains(row) || row.getAttribute("aria-disabled") === "true") return;
            const rows = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[data-component="menu-row"]'));
            setKeyboardOpen(false);
            setActiveMenuIndex(rows.indexOf(row));
            if (document.activeElement !== row) row.focus({ preventScroll: true });
          }}>
          <SandMenuItem className="praxa-profile-menu__identity" index={nextMenuIndex()} disabled={account?.kind !== "logged-in"} onSelect={() => closeAnd(onOpenProfile)}>
            <span aria-hidden="true" className="praxa-profile-menu__avatar">{avatarDataUrl == null ? displayName.slice(0, 1).toUpperCase() : <img alt="" src={avatarDataUrl} onError={() => setAvatarDataUrl(null)} />}</span>
            <div className="praxa-profile-menu__identity-text"><span>{displayName}</span>
              {account?.kind === "logged-in" ? <small>{planLabel ?? (accountOverview.loading ? "Loading plan…" : "Plan unavailable")}</small> : null}
            </div>
            {account?.kind === "logged-in" ? <CodexIcon className="praxa-profile-menu__chevron" name="chevron-right" size={12} /> : null}
          </SandMenuItem>
          {account?.kind === "logged-in" && account.email ? <div className="praxa-profile-menu__email" title="Hold Alt and click to copy your account ID" onClick={event => {
            if (event.altKey && account.authId) void navigator.clipboard.writeText(account.authId).catch(reason => onError(reason instanceof Error ? reason.message : "Could not copy account ID."));
          }}>{account.email}</div> : null}
          <div className="praxa-profile-menu__separator" role="separator" />
          {account?.kind === "logged-in" && (overview?.provider !== "cursor") ? <>
            <SandMenuItem index={nextMenuIndex()} onSelect={() => closeAnd(onOpenUsage)}>
              <ProfileMenuLabel icon="usage" trailing={<CodexIcon className="praxa-profile-menu__chevron" name="chevron-right" size={12} />}>Usage</ProfileMenuLabel>
            </SandMenuItem>
            {overview?.usage ? <AccountUsageDetails usage={overview.usage} /> : <p className="praxa-profile-menu__status" role="status">{accountOverview.loading ? "Loading usage…" : accountOverview.error ?? overview?.errors.usage ?? "Usage is unavailable."}</p>}
            {!accountOverview.loading && !overview?.usage ? <SandMenuItem index={nextMenuIndex()} onSelect={accountOverview.refresh}><ProfileMenuLabel icon="usage">Retry usage</ProfileMenuLabel></SandMenuItem> : null}
          </> : null}
          {account?.kind === "logged-in" && overview?.provider === "cursor" && usageSummary != null ? <>
            <SandMenuItem index={nextMenuIndex()} onSelect={() => setUsageOpen((open) => !open)}>
              <ProfileMenuLabel icon="usage" trailing={<><span className="praxa-profile-menu__meta">{percentLabel(usageSummary.sandUsagePercent)}</span><CodexIcon className="praxa-profile-menu__chevron" name={usageOpen ? "chevron-up" : "chevron-down"} size={12} /></>}>{labels.weeklyUsage}</ProfileMenuLabel>
            </SandMenuItem>
            {usageOpen ? <div aria-label={labels.weeklyUsage} className="praxa-profile-menu__usage" role="group">
              <div className="praxa-profile-menu__usage-line"><span>{usageSummary.isSandTrial ? "Trial usage" : labels.included}</span><span>{percentLabel(usageSummary.sandUsagePercent)}</span></div>
              {usageSummary.sandUsagePercent == null ? null : <progress aria-label={labels.weeklyUsage} max={100} value={Math.max(0, Math.min(100, usageSummary.sandUsagePercent))} />}
              {includedResetLabel == null ? null : <small>{includedResetLabel}</small>}
              {usageSummary.onDemand == null ? null : <><div className="praxa-profile-menu__usage-line"><span>{labels.onDemand}</span><span>{onDemandLabel(usageSummary)}</span></div><small>{countdownLabel(usageSummary.onDemand.resetTimestampMs, usageNow, "Resets")}</small></>}
              <SandMenuItem index={nextMenuIndex()} onSelect={() => closeAnd(onOpenUsage)}><ProfileMenuLabel icon="usage">{labels.changeLimit}</ProfileMenuLabel></SandMenuItem>
            </div> : null}
          </> : null}
          {account?.kind === "logged-in" ? <SandMenuItem index={nextMenuIndex()} onSelect={() => closeAnd(onInviteFriend)}><span className="praxa-profile-menu__icon"><CodexIcon name="agents" size={16} /></span><span className="praxa-profile-menu__label">Invite a friend</span></SandMenuItem> : null}
          <SandMenuItem index={nextMenuIndex()} onSelect={() => closeAnd(onOpenSettings)}><ProfileMenuLabel icon="settings">{labels.settings}</ProfileMenuLabel></SandMenuItem>
          <div className="praxa-profile-menu__separator" role="separator" />
          <ProfileHelpMenu activeIndex={activeMenuIndex} actions={helpActions} index={nextMenuIndex()} label={labels.helpCenter === "Help" ? labels.helpCenter : "Help"} onActiveIndexChange={setActiveMenuIndex} onCloseParent={() => onOpenChange(false)} parentOpen={isOpen} />
          {sessionAction === "sign-out" ? <SandMenuItem index={nextMenuIndex()} onSelect={onRequestLogout}><ProfileMenuLabel icon="logout">Sign out</ProfileMenuLabel></SandMenuItem> : null}
          {sessionAction === "cancel-sign-in" ? <SandMenuItem disabled={busy} index={nextMenuIndex()} onSelect={() => void cancelSignIn()}><ProfileMenuLabel icon="logout">Cancel sign-in</ProfileMenuLabel></SandMenuItem> : null}
          {sessionAction === "sign-in" ? <SandMenuItem disabled={busy} index={nextMenuIndex()} onSelect={() => void signIn()}><ProfileMenuLabel icon="logout">{labels.signIn === "Login" ? "Sign in" : labels.signIn}</ProfileMenuLabel></SandMenuItem> : null}
          </div>
        </SandMenuContent>
      </SandMenuRoot>
    </div>
  );
}

export default AccountMenu;
