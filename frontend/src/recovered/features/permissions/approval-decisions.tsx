import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { SandMenuContent, SandMenuRoot, SandMenuTrigger, SandTooltip } from "../../ui/sand-floating-primitives";
import { CodexIcon } from "../../../production/codex-workspace/CodexIcon";
import { ApprovalActionLabel } from "./approval-presentation";
import "./approval-controls.css";
import "./approval-decisions.css";

// @evidence installed app-initial-69cd8dbddec5.js#charOffset=10910155 (e5c immediate approval menu)
// @evidence installed app-shared-122c56612a72.js#charOffset=6494133 (ACi joined composer buttons)
// @evidence installed app-shared-122c56612a72.js#charOffset=6393180 (f7 keeps menus on window blur)

export interface ApprovalDecisionControl {
  label: string;
  ariaLabel: string;
  onClick(): void | Promise<unknown>;
  disabled?: boolean;
  busy?: boolean;
  describedBy?: string;
  title?: string;
  resolution?: string;
  keyShortcut?: string;
  shortcutLabel?: string;
}

export interface ApprovalDecisionOption extends ApprovalDecisionControl {
  id: string;
  description?: string;
}

export interface ApprovalDecisionsProps {
  /** Exact request and scope identity; replacement invalidates the old open menu. */
  ownerKey: string;
  /** Stable opaque action identity; compared internally without serialization. */
  actionIdentity?: unknown;
  primary: ApprovalDecisionControl;
  deny: ApprovalDecisionControl;
  options?: readonly ApprovalDecisionOption[];
  actionsRef?: Ref<HTMLDivElement>;
  ariaLabel?: string;
  className?: string;
}

type DecisionIdentity = { ownerKey: string; actionIdentity: unknown };
type MenuLease = DecisionIdentity & { guard: string };
type DecisionModel = MenuLease & { primary: ApprovalDecisionControl; deny: ApprovalDecisionControl; options: readonly ApprovalDecisionOption[]; busy: boolean };
const NO_OPTIONS: readonly ApprovalDecisionOption[] = [];

function availability(control: ApprovalDecisionControl) {
  return [control.resolution, control.label, control.ariaLabel, control.disabled === true, control.busy === true, control.describedBy, control.title];
}

function enabled(control: ApprovalDecisionControl) {
  return !control.disabled && !control.busy;
}

function sameIdentity(left: DecisionIdentity, right: DecisionIdentity) {
  return left.ownerKey === right.ownerKey && Object.is(left.actionIdentity, right.actionIdentity);
}

function writeRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (typeof ref === "function") ref(value);
  else if (ref) (ref as { current: T | null }).current = value;
}

function blockedKey(event: KeyboardEvent) {
  return event.nativeEvent.isComposing || event.keyCode === 229 || event.nativeEvent.keyCode === 229
    || (event.repeat && ["Enter", " ", "Escape"].includes(event.key)) || event.ctrlKey || event.metaKey || event.altKey;
}

/** Options act immediately; neither a row nor its label becomes a remembered decision. */
export function ApprovalDecisions({ ownerKey, actionIdentity, primary, deny, options = NO_OPTIONS, actionsRef, ariaLabel = "Approval choices", className }: ApprovalDecisionsProps) {
  const outer = useRef<HTMLDivElement | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const surface = useRef<HTMLElement | null>(null);
  const rows = useRef<(HTMLButtonElement | null)[]>([]);
  const mounted = useRef(false);
  const renderIdentity = useRef<DecisionIdentity>({ ownerKey, actionIdentity });
  renderIdentity.current = { ownerKey, actionIdentity };
  const leaseRef = useRef<MenuLease | null>(null);
  const [lease, setLease] = useState<MenuLease | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);
  const keyboardEntry = useRef(false);
  const search = useRef({ value: "", timestamp: 0 });
  const flight = useRef<DecisionIdentity | null>(null);
  const menuId = useId();
  const guard = JSON.stringify([availability(primary), availability(deny), options.map(option => [option.id, availability(option), option.description])]);
  const busy = primary.busy === true || deny.busy === true || options.some(option => option.busy === true);
  const model: DecisionModel = { ownerKey, actionIdentity, guard, primary, deny, options, busy };
  const current = useRef(model);
  const open = lease != null && sameIdentity(lease, renderIdentity.current) && lease.guard === guard && !busy && options.length > 0;
  const menuAvailable = !busy && [primary, ...options].some(enabled);

  const ownsLease = useCallback((candidate: MenuLease | null) => candidate != null && mounted.current && outer.current?.isConnected === true
    && sameIdentity(current.current, candidate) && current.current.guard === candidate.guard && sameIdentity(renderIdentity.current, candidate), []);

  const restoreOpener = useCallback((candidate: MenuLease | null) => {
    if (!ownsLease(candidate) || !document.hasFocus()) return;
    const focused = document.activeElement;
    if (focused == null || !(surface.current?.contains(focused) || focused === trigger.current)) return;
    if (trigger.current?.isConnected && !trigger.current.disabled) trigger.current.focus({ preventScroll: true });
    else {
      const card = outer.current?.closest<HTMLElement>(".sand-approval-card");
      if (card?.isConnected) card.focus({ preventScroll: true });
    }
  }, [ownsLease]);

  const close = useCallback((restore: boolean) => {
    const previous = leaseRef.current;
    if (restore) restoreOpener(previous);
    leaseRef.current = null;
    search.current = { value: "", timestamp: 0 };
    setLease(null);
  }, [restoreOpener]);

  useLayoutEffect(() => {
    current.current = model;
    if (flight.current != null && !sameIdentity(flight.current, model)) flight.current = null;
    if (leaseRef.current != null && (!ownsLease(leaseRef.current) || busy || options.length === 0)) close(false);
  });
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; leaseRef.current = null; flight.current = null; };
  }, []);
  useLayoutEffect(() => {
    if (open && ownsLease(leaseRef.current)) {
      if (activeIndex < 0) surface.current?.focus({ preventScroll: true });
      else rows.current[activeIndex]?.focus({ preventScroll: true });
    }
  }, [activeIndex, open, ownsLease]);
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || surface.current?.contains(event.target) || trigger.current?.contains(event.target)) return;
      close(false);
    };
    const onFocusIn = (event: FocusEvent) => {
      if (!(event.target instanceof Node) || surface.current?.contains(event.target) || trigger.current?.contains(event.target)) return;
      close(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("focusin", onFocusIn);
    };
  }, [close, open]);

  const attachOuter = useCallback((element: HTMLDivElement | null) => { outer.current = element; writeRef(actionsRef, element); }, [actionsRef]);
  const attachTrigger = useCallback((element: HTMLButtonElement | null) => { trigger.current = element; }, []);
  const attachMenu = useCallback((element: HTMLDivElement | null) => {
    if (element == null) restoreOpener(leaseRef.current);
    surface.current = element?.closest<HTMLElement>('[role="menu"]') ?? null;
    if (surface.current) {
      surface.current.id = menuId;
      surface.current.tabIndex = -1;
      surface.current.setAttribute("aria-orientation", "vertical");
    }
  }, [menuId, restoreOpener]);

  const updateOpen = useCallback((next: boolean) => {
    if (!next) { close(true); return; }
    const live = current.current;
    if (!mounted.current || !outer.current?.isConnected || !sameIdentity(live, renderIdentity.current) || live.busy || flight.current != null || live.options.length === 0 || ![live.primary, ...live.options].some(enabled)) return;
    const nextLease = { ownerKey: live.ownerKey, actionIdentity: live.actionIdentity, guard: live.guard };
    leaseRef.current = nextLease;
    setActiveIndex(keyboardEntry.current ? [live.primary, ...live.options].findIndex(enabled) : -1);
    setLease(nextLease);
  }, [close]);

  const invoke = (kind: "primary" | "deny" | "option", expected: MenuLease, optionId?: string, fromMenu = false) => {
    const live = current.current;
    const control = kind === "primary" ? live.primary : kind === "deny" ? live.deny : live.options.find(option => option.id === optionId);
    if (!mounted.current || !outer.current?.isConnected || !sameIdentity(renderIdentity.current, expected) || !sameIdentity(live, expected) || live.guard !== expected.guard
      || control == null || !enabled(control) || live.busy || flight.current != null || (fromMenu && !ownsLease(leaseRef.current))) return;
    const operation = { ownerKey: live.ownerKey, actionIdentity: live.actionIdentity };
    flight.current = operation;
    close(true);
    const release = () => { if (flight.current === operation) flight.current = null; };
    // Focusing the opener can notify another scope owner synchronously.
    const refreshed = current.current;
    const action = kind === "primary" ? refreshed.primary : kind === "deny" ? refreshed.deny : refreshed.options.find(option => option.id === optionId);
    if (!mounted.current || !outer.current?.isConnected || !sameIdentity(renderIdentity.current, expected) || !sameIdentity(refreshed, expected) || refreshed.guard !== expected.guard
      || action == null || !enabled(action) || refreshed.busy || flight.current !== operation) { release(); return; }
    try {
      const result = action.onClick();
      if (result != null && typeof result.then === "function") void Promise.resolve(result).then(release, release);
      else queueMicrotask(release);
    } catch (error) { release(); throw error; }
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (event.defaultPrevented) return;
    if (blockedKey(event) || (event.shiftKey && event.key !== "Tab" && (event.key.length !== 1 || event.key === " "))) { event.preventDefault(); return; }
    if (event.key === "Escape") { event.preventDefault(); close(true); return; }
    if (event.key === "Tab") { event.preventDefault(); return; }
    const items = rows.current.filter((row): row is HTMLButtonElement => row != null && !row.disabled);
    if (items.length === 0) return;
    const focused = document.activeElement;
    const index = items.findIndex(item => item === focused);
    const searching = search.current.value.length > 0 && Date.now() - search.current.timestamp <= 1_000;
    const focus = (item: HTMLButtonElement | undefined) => { if (item) { setActiveIndex(rows.current.indexOf(item)); item.focus({ preventScroll: true }); } };
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      focus(items[index < 0 ? event.key === "ArrowDown" ? 0 : items.length - 1 : Math.max(0, Math.min(items.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)))]);
    } else if (event.key === "Home" || event.key === "PageUp" || event.key === "End" || event.key === "PageDown") {
      event.preventDefault(); focus(items[event.key === "Home" || event.key === "PageUp" ? 0 : items.length - 1]);
    } else if (event.key === "Enter" || event.key === " " && !searching) {
      event.preventDefault(); if (focused instanceof HTMLButtonElement && items.includes(focused)) focused.click();
    } else if (event.key.length === 1) {
      // Native Ry reserves Space inside active typeahead rather than approving.
      if (event.key === " ") event.preventDefault();
      const now = Date.now();
      const previous = now - search.current.timestamp > 1_000 ? "" : search.current.value;
      const value = `${previous}${event.key.toLocaleLowerCase()}`;
      search.current = { value, timestamp: now };
      const query = [...value].every(character => character === value[0]) ? value[0]! : value;
      const ordered = [...items.slice(index + 1), ...items.slice(0, index + 1)];
      focus(ordered.find(item => (item.dataset.approvalLabel ?? "").toLocaleLowerCase().startsWith(query)));
    }
  };

  const onFooterKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return;
    if (surface.current?.contains(event.target as Node)) { onMenuKeyDown(event); return; }
    if (["Enter", " ", "ArrowDown", "ArrowUp", "Escape"].includes(event.key) && (blockedKey(event) || event.shiftKey)) { event.preventDefault(); event.stopPropagation(); return; }
    if (event.target === trigger.current && ["Enter", " ", "ArrowDown"].includes(event.key)) {
      event.preventDefault(); event.stopPropagation(); keyboardEntry.current = true; updateOpen(event.key === "ArrowDown" ? true : !open);
    } else if (open && event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(true); }
  };

  const expectation = { ownerKey, actionIdentity, guard };
  const menuChoices: (ApprovalDecisionControl & { id: string; description?: string })[] = [{ ...primary, id: "primary" }, ...options];
  const decisionButton = (control: ApprovalDecisionControl, kind: "primary" | "deny") => <button
    type="button" aria-label={control.ariaLabel} aria-describedby={control.describedBy} aria-busy={control.busy || undefined} aria-keyshortcuts={open ? undefined : control.keyShortcut}
    data-resolution={control.resolution} data-variant={kind === "primary" ? "primary" : "quiet"}
    disabled={!enabled(control)} title={control.title} onClick={() => invoke(kind, expectation)}
  ><ApprovalActionLabel busy={control.busy}>{control.label}</ApprovalActionLabel>{!control.busy && control.shortcutLabel != null ? <kbd className="sand-approval-shortcut" aria-hidden="true">{control.shortcutLabel}</kbd> : null}</button>;

  return <div ref={attachOuter} className={["sand-approval-actions", "sand-approval-decisions", className].filter(Boolean).join(" ")} role="group" aria-label={ariaLabel} data-approval-owner={ownerKey} data-menu-open={open || undefined} onKeyDownCapture={onFooterKeyDown}>
    {decisionButton(deny, "deny")}
    {options.length === 0 ? decisionButton(primary, "primary") : <SandMenuRoot open={open} onOpenChange={updateOpen} closeOnSelect={false} closeOnEscape={false} closeOnOutsidePress={false} returnFocus={false} placement="bottom-end" offset={1} collisionPadding={6}>
      <div className="sand-approval-decisions__split">
        {decisionButton(primary, "primary")}
        <SandMenuTrigger><button ref={attachTrigger} type="button" aria-label="Approval options" aria-controls={open ? menuId : undefined} aria-busy={busy || undefined} disabled={!menuAvailable}
          className="sand-approval-decisions__toggle" data-variant="primary" title="Approval options" onMouseDown={event => event.preventDefault()} onClick={event => { keyboardEntry.current = false; if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) event.preventDefault(); }}>
          <CodexIcon name="approval-options-chevron" size={14} />
        </button></SandMenuTrigger>
      </div>
      <SandMenuContent ariaLabel="Approval options" className="sand-approval-decisions__menu">
        <div ref={attachMenu} className="sand-approval-decisions__list">
          {menuChoices.map((control, index) => <button type="button" role="menuitem" data-component="menu-row" data-resolution={control.resolution} data-approval-label={control.label}
            aria-label={control.ariaLabel} aria-describedby={[control.describedBy, control.description == null ? null : `${menuId}-${index}-description`].filter(Boolean).join(" ") || undefined}
            aria-busy={control.busy || undefined} aria-disabled={!enabled(control) || undefined} data-focused={activeIndex === index || undefined}
            disabled={!enabled(control)} title={control.title} tabIndex={activeIndex === index && enabled(control) ? 0 : -1}
            className="ui-menu__row sand-approval-decisions__option" ref={element => { rows.current[index] = element; }} key={index === 0 ? "primary" : `option-${control.id}`}
            onPointerMove={event => { if (event.pointerType === "mouse" && enabled(control) && ownsLease(leaseRef.current)) { setActiveIndex(index); event.currentTarget.focus({ preventScroll: true }); } }}
            onPointerLeave={event => {
              const menu = surface.current;
              if (event.pointerType !== "mouse" || !document.hasFocus() || document.activeElement !== event.currentTarget
                || menu?.isConnected !== true || !menu.contains(event.currentTarget) || !ownsLease(expectation) || !ownsLease(leaseRef.current)) return;
              // Native Hje returns the departed mouse item to its owned content surface.
              setActiveIndex(-1);
              menu.focus({ preventScroll: true });
            }}
            onClick={() => invoke(index === 0 ? "primary" : "option", expectation, index === 0 ? undefined : control.id, true)}>
            <ApprovalActionLabel busy={control.busy}>{control.label}</ApprovalActionLabel>
            {control.description == null ? null : <><SandTooltip title={control.label} description={control.description}><span className="sand-approval-decisions__info"><CodexIcon name="info-circle" size={16} /></span></SandTooltip><span id={`${menuId}-${index}-description`} className="sand-approval-visually-hidden">{control.description}</span></>}
          </button>)}
        </div>
      </SandMenuContent>
    </SandMenuRoot>}
  </div>;
}
