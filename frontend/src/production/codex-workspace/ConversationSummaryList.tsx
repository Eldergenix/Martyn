import { useState, type Key, type KeyboardEventHandler, type ReactNode } from "react";

export const CONVERSATION_SUMMARY_INITIAL_LIMIT = 6;
export const CONVERSATION_SUMMARY_REVEAL_INCREMENT = 50;

export interface ConversationSummaryListProps<T> {
  readonly items: readonly T[];
  readonly getKey: (item: T, index: number) => Key;
  readonly children: (item: T, index: number) => ReactNode;
  readonly ariaLabel: string;
  readonly listClassName?: string;
  /** List-compatible empty content, rendered directly inside the ul. */
  readonly empty?: ReactNode;
  readonly onKeyDown?: KeyboardEventHandler<HTMLUListElement>;
  /** Present only while the owner has another page to load. */
  readonly onLoadMore?: () => void;
  readonly isLoadingMore?: boolean;
}

/** Installed Codex qso default summary presentation: six items, then fifty. */
export function ConversationSummaryList<T>({ items, getKey, children, ariaLabel, listClassName, empty, onKeyDown, onLoadMore, isLoadingMore = false }: ConversationSummaryListProps<T>) {
  const [limit, setLimit] = useState<number>(CONVERSATION_SUMMARY_INITIAL_LIMIT);
  const visibleItems = items.slice(0, limit);
  const remaining = items.length - visibleItems.length;
  const isExpanded = remaining === 0 && onLoadMore == null;
  const canToggle = items.length > CONVERSATION_SUMMARY_INITIAL_LIMIT || onLoadMore != null;
  const nextRevealCount = onLoadMore == null
    ? Math.min(remaining, CONVERSATION_SUMMARY_REVEAL_INCREMENT)
    : CONVERSATION_SUMMARY_REVEAL_INCREMENT;

  const toggle = () => {
    if (isLoadingMore) return;
    setLimit(current => isExpanded
      ? CONVERSATION_SUMMARY_INITIAL_LIMIT
      : onLoadMore == null ? Math.min(items.length, current + CONVERSATION_SUMMARY_REVEAL_INCREMENT) : current + CONVERSATION_SUMMARY_REVEAL_INCREMENT);
    if (remaining < CONVERSATION_SUMMARY_REVEAL_INCREMENT) onLoadMore?.();
  };

  return <>
    <ul aria-label={ariaLabel} className={["cw-conversation-summary__list", listClassName].filter(Boolean).join(" ")} onKeyDown={onKeyDown}>
      {items.length === 0 ? empty : visibleItems.map((item, index) => <li key={getKey(item, index)}>{children(item, index)}</li>)}
    </ul>
    {canToggle ? <button aria-busy={isLoadingMore || undefined} className="cw-conversation-summary__pagination" disabled={isLoadingMore} onClick={toggle} type="button">
      {isExpanded ? "Show less" : `Show ${nextRevealCount} more`}
    </button> : null}
  </>;
}
