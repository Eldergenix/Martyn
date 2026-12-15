import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import type { DesktopLocalPermissionPolicy, DesktopLocalToolPermission } from "../../../contracts/desktop-bridge";
import { SandFloatingThemeContext, SandMenuContent, SandMenuItem, SandMenuRoot, SandMenuTrigger } from "../../../ui/sand-floating-primitives";
import { CodexIcon } from "../../../../production/codex-workspace/CodexIcon";
import type { LocalPermissionPolicyResource, LocalPermissionPolicySnapshot } from "./policy";
import { confirmFullAccess, fullAccessConfirmationStatus, prepareFullAccessConfirmation, type FullAccessConfirmation } from "./full-access-confirmation";
import { LocalFullAccessDialog } from "./full-access-dialog";
import { PermissionModeIcon } from "./permission-mode-icon";
import "./selector.css";

const PERMISSION_LABELS: Record<DesktopLocalToolPermission, string> = {
  ask: "Ask for approval",
  always: "Full access",
  never: "Disable local access",
};

const PERMISSION_RANK: Record<DesktopLocalToolPermission, number> = { never: 0, ask: 1, always: 2 };

interface PermissionMenuSession {
  readonly resource: LocalPermissionPolicyResource;
  readonly scopeId?: string;
  readonly entry: "pointer" | "first" | "last";
}

function focusableMenuItems(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[data-component="menu-row"]')]
    .filter(item => !item.matches(":disabled") && (item.getAttribute("aria-disabled") !== "true" || item.dataset.focusableWhenDisabled === "true"));
}

function knownPolicy(snapshot: LocalPermissionPolicySnapshot): DesktopLocalPermissionPolicy | undefined {
  return snapshot.status === "ready" ? snapshot.value : "previous" in snapshot ? snapshot.previous : undefined;
}

function policyDescription(policy: DesktopLocalPermissionPolicy): string {
  const notes: string[] = [];
  if (policy.effectivePermission !== policy.choice) notes.push(`Your admin limits local access to “${PERMISSION_LABELS[policy.effectivePermission]}”.`);
  if (policy.runtime !== "e2b" && policy.hostSync.status === "unconfirmed") notes.push("Saved on this Mac. The connected computer has not confirmed this permission yet.");
  if (notes.length === 0) notes.push("Applies to local tools across your chats. Computer safety checks and cloud action approvals still apply.");
  return notes.join(" ");
}

export interface LocalToolPermissionSelectorProps {
  policy: LocalPermissionPolicyResource;
  disabled?: boolean;
  className?: string;
  onLearnMore?: () => void;
}

/** Local access uses the main process's scoped policy receipt; cloud approvals keep their own authority. */
export function LocalToolPermissionSelector({ policy: resource, disabled = false, className, onLearnMore }: LocalToolPermissionSelectorProps) {
  const snapshot = useSyncExternalStore(resource.snapshots.subscribe, resource.snapshots.get, resource.snapshots.get);
  const [menuSession, setMenuSession] = useState<PermissionMenuSession | null>(null);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [confirmation, setConfirmation] = useState<FullAccessConfirmation | null>(null);
  const [confirmationFailure, setConfirmationFailure] = useState<string>();
  const surface = useRef<HTMLDivElement | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const entryMode = useRef<PermissionMenuSession["entry"]>("pointer");
  const focusPending = useRef(false);
  const search = useRef({ value: "", timestamp: 0 });
  const menuId = useId();
  const statusId = useId();
  const policy = knownPolicy(snapshot);
  const open = menuSession != null && menuSession.resource === resource && !disabled
    && (menuSession.scopeId == null || menuSession.scopeId === policy?.scopeId);
  const current = useRef({ resource, disabled, confirmation });
  current.current = { resource, disabled, confirmation };
  const busy = snapshot.status === "loading" || snapshot.status === "saving";
  const canChange = snapshot.status === "ready" && !disabled;
  const currentPermission = policy?.effectivePermission;
  const hostUnconfirmed = policy != null && policy.runtime !== "e2b" && policy.hostSync.status === "unconfirmed";
  const confirmationStatus = confirmation == null || disabled ? "unavailable" : fullAccessConfirmationStatus(confirmation, snapshot);
  const label = currentPermission == null ? "Permissions" : PERMISSION_LABELS[currentPermission];
  const feedback = snapshot.status === "failed" || snapshot.status === "unavailable" ? snapshot.message
    : snapshot.status === "saving" ? `Saving “${PERMISSION_LABELS[snapshot.requested]}” for local tools…`
    : snapshot.status === "loading" ? "Loading local permissions…"
    : policy == null ? "Local permissions are unavailable." : policyDescription(policy);

  const updateOpen = useCallback((next: boolean) => {
    search.current = { value: "", timestamp: 0 };
    if (!next) { focusPending.current = false; setMenuSession(null); setActiveIndex(null); return; }
    const live = current.current;
    if (live.disabled || live.confirmation != null || !trigger.current?.isConnected) return;
    focusPending.current = true;
    setActiveIndex(null);
    setMenuSession({ resource: live.resource, scopeId: knownPolicy(live.resource.snapshots.get())?.scopeId, entry: entryMode.current });
    void live.resource.refresh();
  }, []);
  const closeMenu = (restoreFocus: boolean) => {
    const anchor = trigger.current;
    if (restoreFocus && open && menuSession?.resource === current.current.resource && !current.current.disabled
      && anchor?.isConnected && !anchor.disabled && (document.activeElement === anchor || surface.current?.contains(document.activeElement))) anchor.focus({ preventScroll: true });
    updateOpen(false);
  };
  const attachMenu = useCallback((node: HTMLDivElement | null) => {
    surface.current = node?.closest<HTMLDivElement>('[role="menu"]') ?? null;
    if (surface.current != null) {
      surface.current.id = menuId;
      surface.current.tabIndex = -1;
      surface.current.setAttribute("aria-orientation", "vertical");
    }
  }, [menuId]);

  useEffect(() => { void resource.load(); }, [resource]);
  useEffect(() => { updateOpen(false); setConfirmation(null); setConfirmationFailure(undefined); }, [resource, disabled, updateOpen]);
  useEffect(() => { setConfirmationFailure(undefined); }, [confirmationStatus]);
  useEffect(() => {
    if (menuSession != null && !open) updateOpen(false);
    else if (open && menuSession != null && menuSession.scopeId == null && policy != null) setMenuSession({ ...menuSession, scopeId: policy.scopeId });
  }, [menuSession, open, policy, updateOpen]);
  useLayoutEffect(() => {
    if (!open || !focusPending.current) return;
    const root = surface.current;
    const active = document.activeElement;
    if (root == null) return;
    if (active !== trigger.current && active !== root && active !== document.body && active !== document.documentElement) { focusPending.current = false; return; }
    // Native pointer entry stays on the surface; keyboard entry waits for the fresh policy, once.
    if (menuSession?.entry !== "pointer" && snapshot.status === "ready") {
      const items = focusableMenuItems(root);
      (menuSession?.entry === "last" ? items.at(-1) : items[0])?.focus({ preventScroll: true });
      focusPending.current = false;
    } else {
      root.focus({ preventScroll: true });
      if (menuSession?.entry === "pointer" || snapshot.status === "failed" || snapshot.status === "unavailable") focusPending.current = false;
    }
  }, [menuSession, open, snapshot.status]);

  const ownsPolicy = () => {
    const live = resource.snapshots.get();
    return current.current.resource === resource && !current.current.disabled && live.status === "ready" && live.value === policy;
  };

  const choose = (permission: DesktopLocalToolPermission) => {
    if (!canChange || policy == null || !ownsPolicy() || policy.ceiling != null && PERMISSION_RANK[permission] > PERMISSION_RANK[policy.ceiling]) return;
    closeMenu(true);
    // Returning focus can synchronously notify an account or policy owner.
    if (!ownsPolicy()) return;
    if (permission === policy.choice) return;
    if (permission === "always") {
      setConfirmation(prepareFullAccessConfirmation(resource.snapshots.get()));
      setConfirmationFailure(undefined);
      return;
    }
    void resource.setPermission(permission).catch(() => undefined);
  };
  const retryHostSync = () => {
    if (!canChange || policy == null || !hostUnconfirmed || !ownsPolicy()) return;
    closeMenu(true);
    if (!ownsPolicy()) return;
    // Reapply only the current saved choice; the resource and main process fence its scope and admin limit.
    void resource.setPermission(policy.choice).catch(() => undefined);
  };
  const refreshPolicyStatus = () => {
    if (current.current.resource !== resource || current.current.disabled) return;
    // A status row disappears while loading; keep its focus on the current menu.
    if (surface.current?.contains(document.activeElement)) surface.current.focus({ preventScroll: true });
    void resource.refresh();
  };
  const closeConfirmation = () => { setConfirmation(null); setConfirmationFailure(undefined); };
  const learnMore = () => {
    if (onLearnMore == null) return;
    closeMenu(true);
    closeConfirmation();
    onLearnMore();
  };
  const confirm = () => {
    if (confirmation == null || disabled) return;
    try {
      const saving = confirmFullAccess(resource, confirmation);
      closeConfirmation();
      // The policy resource publishes confirmed state or the specific save failure.
      void saving.catch(() => undefined);
    } catch (error) {
      setConfirmationFailure(error instanceof Error ? error.message : "Local permissions could not be confirmed.");
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
    const isTrigger = event.target === trigger.current;
    const inMenu = open && event.target instanceof Element && event.target.closest('[role="menu"]') === surface.current
      && surface.current?.contains(document.activeElement);
    if (!isTrigger && !inMenu) return;
    if (event.defaultPrevented) { if (inMenu) event.stopPropagation(); return; }
    const actionKey = ["Enter", " ", "Escape"].includes(event.key);
    const navigationKey = ["ArrowDown", "ArrowUp", "Home", "End", "PageDown", "PageUp", "Tab"].includes(event.key);
    const blocked = event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey
      || event.repeat && actionKey || event.shiftKey && (actionKey || navigationKey && event.key !== "Tab");
    if (blocked) { if (inMenu || actionKey || navigationKey) { event.preventDefault(); event.stopPropagation(); } return; }
    if (isTrigger) {
      if (["Enter", " ", "ArrowDown", "ArrowUp"].includes(event.key)) {
        event.preventDefault(); event.stopPropagation();
        entryMode.current = event.key === "ArrowUp" ? "last" : "first";
        updateOpen(event.key === "ArrowDown" || event.key === "ArrowUp" ? true : !open);
      } else if (open && event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeMenu(true); }
      return;
    }
    if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]')) return;
    event.stopPropagation();
    if (event.key === "Escape") { event.preventDefault(); closeMenu(true); return; }
    if (event.key === "Tab") { event.preventDefault(); return; }
    const items = focusableMenuItems(surface.current!);
    const focused = document.activeElement;
    const index = items.findIndex(item => item === focused);
    const focus = (item: HTMLElement | undefined) => { focusPending.current = false; item?.focus({ preventScroll: true }); };
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      focus(items[index < 0 ? event.key === "ArrowDown" ? 0 : items.length - 1 : Math.max(0, Math.min(items.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)))]);
    } else if (["Home", "End", "PageUp", "PageDown"].includes(event.key)) {
      event.preventDefault(); focus(items[event.key === "Home" || event.key === "PageUp" ? 0 : items.length - 1]);
    } else if (event.key.length === 1 && (event.key !== " " || search.current.value.length > 0 && Date.now() - search.current.timestamp <= 1_000)) {
      event.preventDefault();
      const now = Date.now();
      const value = `${now - search.current.timestamp > 1_000 ? "" : search.current.value}${event.key.toLocaleLowerCase()}`;
      search.current = { value, timestamp: now };
      const query = [...value].every(character => character === value[0]) ? value[0]! : value;
      const ordered = [...items.slice(index + 1), ...items.slice(0, index + 1)];
      focus(ordered.find(item => (item.querySelector(".sand-permission-mode-option__copy > span")?.textContent ?? item.textContent ?? "").trim().toLocaleLowerCase().startsWith(query)));
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (focused instanceof HTMLElement && items.includes(focused) && focused.getAttribute("aria-disabled") !== "true") focused.click();
      else if (focused instanceof HTMLButtonElement && surface.current?.contains(focused) && !focused.disabled) focused.click();
    }
  };
  const option = (permission: DesktopLocalToolPermission, index: number, description: string) => {
    const restricted = policy?.ceiling != null && PERMISSION_RANK[permission] > PERMISSION_RANK[policy.ceiling];
    const blocked = !canChange || restricted;
    return <SandMenuItem className={`sand-permission-mode-option${permission === "always" ? " sand-permission-mode-option--full-access" : ""}`} disabled={blocked} focusableWhenDisabled={canChange && restricted} index={index} key={permission} onSelect={() => choose(permission)} role="menuitemradio" selected={currentPermission === permission}>
      <PermissionModeIcon name={permission === "ask" ? "ask" : permission === "always" ? "always" : "never"} size={18} />
      <span className="sand-permission-mode-option__copy"><span>{PERMISSION_LABELS[permission]}</span><small>{restricted ? `Unavailable under your admin’s “${PERMISSION_LABELS[policy!.ceiling!]}” limit.` : description}</small></span>
      <span aria-hidden="true" className="sand-permission-mode-option__check">{currentPermission === permission ? <CodexIcon name="permission-selection-check" size={16} /> : null}</span>
    </SandMenuItem>;
  };

  // This control owns its native popup geometry in every surface, including Settings.
  return <SandFloatingThemeContext.Provider value={null}><span className={`sand-permission-selector${className == null ? "" : ` ${className}`}`} data-permission={currentPermission} data-status={snapshot.status} onKeyDownCapture={onKeyDown} onBlurCapture={event => {
    if (!open || event.target !== trigger.current && !surface.current?.contains(event.target)) return;
    const next = event.relatedTarget;
    if (next instanceof Node && (next === trigger.current || surface.current?.contains(next))) return;
    closeMenu(false);
  }} onFocusCapture={event => {
    const root = surface.current;
    if (!open || root == null || !root.contains(event.target)) return;
    if (event.target !== root) focusPending.current = false;
    setActiveIndex([...root.querySelectorAll<HTMLElement>('[data-component="menu-row"]')].findIndex(item => item === event.target));
  }} onPointerMove={event => {
    if (!open || event.pointerType !== "mouse" || !(event.target instanceof Element) || event.target.closest('[role="menu"]') !== surface.current) return;
    const item = event.target.closest<HTMLElement>('[data-component="menu-row"]');
    if (item != null && focusableMenuItems(surface.current!).includes(item)) { focusPending.current = false; item.focus({ preventScroll: true }); }
  }}>
    <SandMenuRoot activeIndex={activeIndex} closeOnEscape={false} closeOnSelect={false} collisionPadding={6} onOpenChange={updateOpen} open={open} placement="top-start" offset={1} returnFocus={false}>
      <SandMenuTrigger><button ref={element => { trigger.current = element; }} aria-busy={busy || undefined} aria-controls={open ? menuId : undefined} aria-describedby={statusId} aria-label={`Local permissions: ${label}${snapshot.status === "failed" ? ", status unavailable" : ""}`} className="sand-permission-selector__trigger" data-composer-navigation-target="permissions" disabled={disabled} onClick={event => {
        entryMode.current = event.detail === 0 ? "first" : "pointer";
        if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) event.preventDefault();
      }} title={`${label} for local tools. ${feedback}`} type="button">
        <PermissionModeIcon compact name={currentPermission === "always" ? "always" : currentPermission === "never" ? "never" : "ask"} size={16} />
        <span className="sand-permission-selector__label" data-loading={busy || undefined}>{label}</span>
        {hostUnconfirmed ? <span className="sand-permission-selector__pending">Pending</span> : null}
        {snapshot.status === "failed" ? <span aria-hidden="true" className="sand-permission-selector__error">!</span> : null}
      </button></SandMenuTrigger>
      <SandMenuContent ariaLabel="Permissions on this Mac" className="sand-permission-mode-menu">
        <div ref={attachMenu}>
          <div className="sand-permission-mode-menu__heading"><span>How should local actions be approved?</span>{onLearnMore ? <button className="sand-permission-mode-menu__help" onClick={learnMore} type="button">Learn more</button> : null}</div>
          {option("ask", 0, "Ask before local desktop and custom MCP actions.")}
          <SandMenuItem className="sand-permission-mode-option" disabled focusableWhenDisabled={canChange} index={1} role="menuitemradio"><PermissionModeIcon name="reviewer" size={18} /><span className="sand-permission-mode-option__copy"><span>Approve for me</span><small>An automatic reviewer is not available for this runtime.</small></span><span aria-hidden="true" className="sand-permission-mode-option__check" /></SandMenuItem>
          {option("always", 2, "Allow local actions without routine approval prompts.")}
          {option("never", 3, "Prevent local desktop and custom MCP actions.")}
          <div className="sand-permission-mode-menu__footer">
            <p className={snapshot.status === "failed" ? "sand-permission-mode-menu__error" : undefined}>{feedback}</p>
            {snapshot.status === "ready" && hostUnconfirmed ? <button aria-describedby={statusId} className="ui-menu__row sand-permission-mode-menu__retry" data-component="menu-row" disabled={disabled} onClick={retryHostSync} role="menuitem" tabIndex={-1} title="Send the current saved local permission to the connected computer again." type="button">Retry sync</button> : null}
            {snapshot.status === "failed" || snapshot.status === "ready" && hostUnconfirmed ? <button aria-disabled={busy || undefined} className="ui-menu__row sand-permission-mode-menu__retry" data-component="menu-row" disabled={busy} onClick={refreshPolicyStatus} role="menuitem" tabIndex={-1} type="button">{busy ? "Checking…" : snapshot.status === "failed" && policy == null ? "Retry" : "Refresh status"}</button> : null}
            {snapshot.status === "failed" || snapshot.status === "saving" || snapshot.status === "loading" || policy?.effectivePermission !== policy?.choice || hostUnconfirmed ? <p>Computer safety checks and cloud action approvals still apply.</p> : null}
          </div>
        </div>
      </SandMenuContent>
    </SandMenuRoot>
    <LocalFullAccessDialog failure={confirmationFailure} onClose={closeConfirmation} onConfirm={confirm} onLearnMore={onLearnMore ? learnMore : undefined} open={confirmation != null} status={confirmationStatus} />
    <span aria-live="polite" className="sand-permission-selector__status" id={statusId} role="status">{feedback}</span>
  </span></SandFloatingThemeContext.Provider>;
}
