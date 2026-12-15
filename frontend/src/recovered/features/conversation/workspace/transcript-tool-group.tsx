import { memo, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ActivityDisclosureBody, ActivityDisclosureHeader, useActivityDisclosure } from "./activity-disclosure";
import { AgentActivityLabel } from "./agent-activity-label";
import { TranscriptToolActivityIcon, TranscriptToolActivitySummary } from "./transcript-tool-content";
import { isVisibleTranscriptToolGroupItem, type TranscriptToolGroup, type TranscriptToolGroupItem } from "./transcript-tool-groups";

function useDeferredGroupHeader(group: TranscriptToolGroup) {
  const requested = { key: group.activeItem?.entry.id ?? "summary", item: group.activeItem, summary: group.summary };
  const [shown, setShown] = useState(requested);
  const shownAt = useRef(Date.now());
  useLayoutEffect(() => {
    const update = () => { shownAt.current = Date.now(); setShown(requested); };
    // Installed xg/Tg holds rapidly changing live labels for one second;
    // completion and updates to the same activity are immediate.
    if (requested.key === shown.key) return;
    if (!requested.item) { update(); return; }
    const timer = window.setTimeout(update, Math.max(0, 1000 - (Date.now() - shownAt.current)));
    return () => window.clearTimeout(timer);
  }, [group.activeItem, group.summary, shown.key]);
  return !requested.item || requested.key === shown.key ? requested : shown;
}

export const TranscriptToolGroupRow = memo(function TranscriptToolGroupRow({ group, expanded, onToggle, isActive, renderItem }: {
  group: TranscriptToolGroup;
  expanded: boolean;
  onToggle(id: string, trigger: HTMLButtonElement): void;
  isActive(item: TranscriptToolGroupItem): boolean;
  renderItem(item: TranscriptToolGroupItem): ReactNode;
}) {
  const { detailsId, toggleRef, detailsRef } = useActivityDisclosure("sand-conversation-tool-group");
  const header = useDeferredGroupHeader(group);
  const items = group.items.filter(isVisibleTranscriptToolGroupItem);
  const currentItem = group.items.find(item => item.entry.id === header.item?.entry.id);
  const active = currentItem?.pending === true && isActive(currentItem);
  const kind = header.item?.presentation.kind ?? (group.items.every(item => ["read", "search", "list"].includes(item.presentation.kind)) ? "read" : "generic");
  const label = header.item ? [header.item.presentation.label,
    header.item.presentation.kind === "command" ? header.item.presentation.command : header.item.presentation.target].filter(Boolean).join(" ") : header.summary;
  return <div className="sand-outline-item sand-tool-group" data-kind="tool-group" data-tool-kind={kind} data-tool-group-id={group.id} role="listitem">
    <ActivityDisclosureHeader className="sand-outline-item__row" detailsId={detailsId} expanded={expanded} hasDetails={items.length > 0}
      label={`${label}, ${expanded ? "hide" : "show"} activities`} toggleRef={toggleRef} onToggle={trigger => onToggle(group.id, trigger)}>
      <span aria-hidden="true" className="sand-outline-item__icon"><TranscriptToolActivityIcon kind={kind} /></span>
      {header.item ? <TranscriptToolActivitySummary presentation={header.item.presentation} active={active} />
        : <AgentActivityLabel className="sand-outline-item__label" active={false}>{header.summary}</AgentActivityLabel>}
    </ActivityDisclosureHeader>
    {items.length ? <ActivityDisclosureBody detailsId={detailsId} detailsRef={detailsRef} visible={expanded} retainWhenHidden={false}>
      <div className="sand-tool-group__items" aria-label="Tool activities">{items.map((item, index) => <div className="sand-activity-entry" data-first={index === 0 || undefined} data-last={index === items.length - 1 || undefined} data-tool-entry-id={item.entry.id} key={item.entry.id}><span aria-hidden="true" className="sand-activity-entry__column" /><div className="sand-activity-entry__content">{renderItem(item)}</div></div>)}</div>
    </ActivityDisclosureBody> : null}
  </div>;
});
