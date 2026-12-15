// @evidence src/app/dist/renderer/assets/view-Cbx1-ckK.js#L1; sha256=fbfdc478ef93d56fe0ca83dfe46781c58ea7fd66577ea8befbadd192472e4632
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { hiddenChatNameId, openHiddenChat, type HiddenAgentSummary, type HiddenChatsOverlayModel } from "./model";
import { SandIcon } from "../../../ui/sand-kit-primitives";
import "./view.css";

export interface HiddenChatsDialogProps extends HiddenChatsOverlayModel {
  renderAvatar?: (agent: HiddenAgentSummary) => ReactNode;
}

function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toLocaleUpperCase() ?? "")
    .join("");
}

function EyeSlashIcon() {
  return <SandIcon name="eye-slash" size="2xl" />;
}

export function HiddenChatsDialog({
  hiddenAgents,
  isOpen,
  onClose,
  onOpenAgent,
  onUnhide,
  renderAvatar
}: HiddenChatsDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const titleId = "sand-hidden-chats-title";
  const descriptionId = "sand-hidden-chats-description";

  useEffect(() => {
    if (!isOpen) return;
    const activeElement = document.activeElement;
    returnFocusRef.current = activeElement instanceof HTMLElement ? activeElement : null;
    dialogRef.current?.focus();
    const onPointerDownOutside = (event: PointerEvent): void => {
      const target = event.target;
      if (target instanceof Node && !dialogRef.current?.contains(target)) onClose();
    };
    const onFocusOutside = (event: FocusEvent): void => {
      const target = event.target;
      if (target instanceof Node && !dialogRef.current?.contains(target)) dialogRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDownOutside);
    document.addEventListener("focusin", onFocusOutside);
    return () => {
      document.removeEventListener("pointerdown", onPointerDownOutside);
      document.removeEventListener("focusin", onFocusOutside);
      const returnFocusTarget = returnFocusRef.current;
      returnFocusRef.current = null;
      if (returnFocusTarget?.isConnected) returnFocusTarget.focus({ preventScroll: true });
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = [...(dialogRef.current?.querySelectorAll<HTMLElement>(
      "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])"
    ) ?? [])].filter((element) => element.getAttribute("aria-hidden") !== "true");
    if (focusable.length === 0) {
      event.preventDefault();
      dialogRef.current?.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      aria-label="Hidden Bots"
      aria-modal="true"
      aria-describedby={descriptionId}
      aria-labelledby={titleId}
      className="sand-hidden-chats-dialog"
      id="sand-hidden-chats-dialog"
      onKeyDown={onKeyDown}
      ref={dialogRef}
      role="dialog"
      tabIndex={-1}
    >
      <header className="sand-hidden-chats__header">
        <div className="sand-hidden-chats__heading">
          <h2 id={titleId}>Hidden Bots</h2>
          <p id={descriptionId}>Hidden Bots stay active and keep their history, they just don&apos;t show in the sidebar.</p>
        </div>
        <button type="button" className="sand-hidden-chats__close" aria-label="Close" onClick={onClose}><SandIcon name="close" size={16} /></button>
      </header>

      <div className="sand-hidden-chats__body">
        {hiddenAgents.length === 0 ? (
          <div className="sand-hidden-chats__empty">
            <EyeSlashIcon />
            <span>No hidden bots</span>
          </div>
        ) : (
          <ul className="sand-hidden-chats__list" aria-label="Hidden bots">
            {hiddenAgents.map((agent) => {
              const nameId = hiddenChatNameId(agent.id);
              return (
                <li className="sand-hidden-chats__row" key={agent.id}>
                  <button className="sand-hidden-chats__open" aria-labelledby={nameId} onClick={() => openHiddenChat(onClose, onOpenAgent, agent.id)} type="button">
                    <span className="sand-hidden-chats__avatar" data-fallback={renderAvatar == null || undefined} aria-hidden="true">
                      {renderAvatar?.(agent) ?? initials(agent.name)}
                    </span>
                    <span className="sand-hidden-chats__name" id={nameId} title={agent.name}>{agent.name}</span>
                  </button>
                  <button className="sand-hidden-chats__unhide" aria-label={`Unhide ${agent.name}`} onClick={() => onUnhide(agent.id)} type="button">Unhide</button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

export type HiddenChatsModelHook = () => HiddenChatsOverlayModel;

export function createHiddenChatsOverlayView(useModel: HiddenChatsModelHook) {
  return function HiddenChatsOverlayView() {
    return <HiddenChatsDialog {...useModel()} isOpen />;
  };
}

export default function HiddenChatsOverlaySourceBoundary(_props: { params: Record<string, never> }) {
  return null;
}
