import { createElement, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { ConversationAgentSummary } from "./model";
import { SIDEBAR_LAYOUT_BOUNDS, type SidebarLayoutState } from "./sidebar-layout-state";
import { AgentRowActions } from "../../../../production/AgentRowActions";
import { AgentNameEditor } from "../../../../production/AgentNameEditor";
import { organizeSidebarConversations } from "../../../../production/sidebar-model";
import { isPraxaAgent } from "../../../../../../source/shared/agents/entity-kind";
import { CodexIcon } from "../../../../production/codex-workspace/CodexIcon";
import { CursorIcon } from "../../../../production/codex-workspace/CursorIcon";
import { AGENT_SIDEBAR_STATUSES, DEFAULT_AGENT_SIDEBAR_SETTINGS, parseAgentSidebarSettings, projectAgentSidebarFolders, toggleAgentSidebarStatus, type AgentSidebarSettings } from "./sidebar-agent-filters";
import "./sidebar-codex.css";
import type { SidebarSectionProjection } from "./sidebar-section-projection";
import { AGENT_NETWORK_TRIGGER } from "../../org-chart/workspace/network-trigger";
import type { SidebarSearchTrigger } from "./sidebar-search-trigger";
import {
  sidebarSectionActionState,
  sidebarSectionDeleteConfirmation,
  type SidebarSectionDeleteConfirmation,
  type SidebarSectionMovePosition
} from "./sidebar-sections-state";
import { agentActivityPresentation, SidebarConversationStatus, SidebarStatusDot, type SidebarStatusDotStatus } from "./sidebar-agent-status";
import { AgentPreviewCompositor } from "./sidebar-agent-preview-content";
import type { AgentPreviewAvatarProjection } from "./sidebar-agent-preview-header";
import { SidebarSectionHeader } from "./sidebar-section-header";
import { AgentAvatar } from "./agent-avatar";
import { SandButton, SandIcon, SandIconButton } from "../../../ui/sand-kit-primitives";
import { SandContextMenu, SandMenuContent, SandMenuItem, SandMenuRoot, SandMenuTrigger } from "../../../ui/sand-floating-primitives";

// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=2412497 (agent activity marker precedence)
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=1131725 (Needs attention marker label)
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=1131750 (Unread activity marker label)
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js bytes 2571206-2572518
// Ppn/Mpn: exact optional section actions, synthetic locking, and boundary-disabled movement.
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=2262680
// qan/xm: collapsed agent-row projection retains the avatar/action surface and marks data-collapsed.
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=2601270
// n0n: collapsed rail New-chat wrapper and native button callback.
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=2603896
// r0n/qCe: exact separator DOM and pointer lifecycle contract.
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=2573460
// Mpn: section-level move callback and collapsed/expanded section drag projection.
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=2572236
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js bytes 2356500-2357600
// pcn/udn: exact multi-agent selection header, modifier-click selection, and
// bulk move/delete/clear action labels and callback seams.
// sand-agents-section__reveal: shipped section drop/reveal surface.

export interface ConversationSidebarProps {
  agents: readonly SidebarAgent[];
  navigation?: ReactNode;
  sections?: readonly SidebarSectionProjection<SidebarAgent>[];
  pinnedAgentIds?: readonly string[];
  collapsedSectionIds?: readonly string[];
  activeAgentId: string;
  onNewChat(): void;
  onCreateAgent?(): void;
  onNewAgentChat?(ownerAgentId: string): void;
  onSetupAgent?(agentId: string): void;
  onOpenAgent(agentId: string): void;
  onHideAgent?(agentId: string): void;
  onRequestDeleteAgent?(agent: SidebarAgent): void;
  onRenameAgent?(agentId: string, name: string): void;
  onCopyAgentId?(agentId: string): void;
  onDuplicateAgent?(agentId: string): void;
  onTogglePin?(agentId: string, isPinned: boolean): void;
  onReorderPinnedAgents?(movedId: string, targetId: string, position: "before" | "after"): void;
  onToggleSectionCollapsed?(sectionId: string, collapsed: boolean): void;
  onStartRenameSection?(sectionId: string): void;
  onRenameSection?(sectionId: string, name: string): void;
  onRequestDeleteSection?(section: { id: string; name: string }, confirmation: SidebarSectionDeleteConfirmation): void;
  onMoveSection?(sectionId: string, targetId: string, position: SidebarSectionMovePosition): void;
  onSetAgentUnread?(agentId: string, isUnread: boolean): void;
  onOpenNetwork?(): void;
  onOpenSearch?: SidebarSearchTrigger;
  onOpenProfile?(agentId: string): void;
  onShowFullConversation?(agentId: string): void;
  onShowAsyncTasks?(agentId: string): void;
  onBroadcast?(): void;
  onMoveAgentToSection?(agentIds: readonly string[], sectionId: string): void;
  onMoveAgentToNewSection?(agentIds: readonly string[]): string | null;
  selectedAgentIds?: readonly string[];
  onToggleAgentSelection?(agentId: string): void;
  onRangeSelectAgent?(agentId: string): void;
  onDeleteSelectedAgents?(): void;
  onClearAgentSelection?(): void;
  onMoveSelectedAgentsToSection?(agentIds: readonly string[], sectionId: string): void;
  onMoveSelectedAgentsToNewSection?(agentIds: readonly string[]): string | null;
  sidebarLayout?: SidebarLayoutState;
  onResize?(expandedWidth: number): void;
  onResizeEnd?(): void;
  listStatus?: ReactNode;
  isHostReachable?: boolean;
  isPreviewEnabled?: boolean;
}

export type SidebarAgent = ConversationAgentSummary & { description?: string; hasUnread?: boolean; isGroup?: boolean; raw?: { readonly isSharedRoom?: boolean } };

export interface SidebarSelectionActionsProps {
  selectedAgentIds: readonly string[];
  selectedSectionableCount: number;
  sections?: ReadonlyArray<Pick<SidebarSectionProjection<SidebarAgent>, "id" | "name">>;
  onMoveSelectedAgentsToSection?(agentIds: readonly string[], sectionId: string): void;
  onMoveSelectedAgentsToNewSection?(agentIds: readonly string[]): string | null;
  onDeleteSelectedAgents?(): void;
  onClearAgentSelection?(): void;
  onCreatedSection?(sectionId: string): void;
}

function relativeTime(updatedAt: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - updatedAt) / 1000));
  if (seconds < 60) return "now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

function renderPreviewAvatar(agent: SidebarAgent, avatar: AgentPreviewAvatarProjection, isHostReachable: boolean): ReactNode {
  const activity = agentActivityPresentation({ ...agent, isHostReachable });
  return <AgentAvatar agentId={avatar.agentId} kind={avatar.kind} memberIds={agent.memberIds} dataUrl={avatar.dataUrl} color={avatar.color} shape={avatar.shape} currentActivity={agent.currentActivity} isComposingMessage={agent.isComposingMessage} isRunning={agent.isRunning} awaitingUserResponse={agent.awaitingUserResponse || null} state={activity.active ? undefined : "idle"} size={avatar.size} />;
}

function renderPreviewStatus({ ariaLabel, marker, presence }: { readonly ariaLabel: string | undefined; readonly marker: string | null; readonly presence: string | null }): ReactNode {
  if (presence == null && marker == null) return null;
  const status: SidebarStatusDotStatus = presence === "working" ? "working" : marker === "blocked" ? "needs-attention" : "info";
  return createElement("span", { "aria-label": ariaLabel, className: "sand-avatar-status-dot", role: ariaLabel == null ? undefined : "status" }, createElement(SidebarStatusDot, { status }));
}

export function AgentSidebarHeader({ onBroadcast, onNewChat, onOpenNetwork, onOpenSearch, isCollapsed = false }: Pick<ConversationSidebarProps, "onBroadcast" | "onNewChat" | "onOpenNetwork" | "onOpenSearch"> & { isCollapsed?: boolean }) {
  const hasCollaborationActions = onBroadcast != null || onOpenNetwork != null;
  return (
    <>
      <header className="sand-agents-sidebar__header">
        <div className={isCollapsed ? "sand-agents-sidebar__rail-new" : "sand-agents-sidebar__new-actions"}>
          {!isCollapsed && hasCollaborationActions ? <>
            <SandIconButton aria-label="Broadcast to agents" className="sand-agents-sidebar__broadcast" icon="megaphone" label="Broadcast to agents" onClick={onBroadcast} size="sm" />
            {onOpenNetwork == null ? null : <SandIconButton aria-label={AGENT_NETWORK_TRIGGER.ariaLabel} className={AGENT_NETWORK_TRIGGER.className} icon={AGENT_NETWORK_TRIGGER.icon} label={AGENT_NETWORK_TRIGGER.ariaLabel} onClick={onOpenNetwork} size="sm" />}
          </> : null}
          {/* @evidence src/app/dist/renderer/assets/index-UbX-y3il.js bytes 2358208-2358400 */}
          {/* u0n: exact New chat button aria label, DOM class, native button semantics, and callback seam. */}
          <SandIconButton aria-label="New chat" className="sand-agents-sidebar__new" icon="plus" label="New chat" onClick={onNewChat} size="sm" shape={isCollapsed ? "circle" : "square"} title="New chat" />
        </div>
      </header>
      {/* @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=2605212 (a0n search control; sibling of the header) */}
      {!isCollapsed && onOpenSearch != null ? <SandButton aria-label="Search" className="sand-agents-sidebar__search" onClick={onOpenSearch.onClick} onKeyDown={onOpenSearch.onKeyDown} size="md" variant="secondary"><SandIcon name="search" size="md" />Search</SandButton> : null}
    </>
  );
}

export function SidebarSelectionActions({ selectedAgentIds, selectedSectionableCount, sections, onMoveSelectedAgentsToSection, onMoveSelectedAgentsToNewSection, onDeleteSelectedAgents, onClearAgentSelection, onCreatedSection }: SidebarSelectionActionsProps) {
  const [moveMenuOpen, setMoveMenuOpen] = useState(false);
  const selectedCount = selectedAgentIds.length;
  const canMove = selectedSectionableCount > 0 && (onMoveSelectedAgentsToSection != null || onMoveSelectedAgentsToNewSection != null);
  const canMoveToExisting = canMove && sections != null && sections.length > 0 && onMoveSelectedAgentsToSection != null;
  const moveLabel = selectedCount === 1 ? "Move selected agent to section" : `Move ${selectedCount} selected agents to section`;
  const deleteLabel = selectedCount === 1 ? "Delete selected agent" : `Delete ${selectedCount} selected agents`;

  const closeMoveMenu = () => {
    setMoveMenuOpen(false);
  };
  const moveToNewSection = () => {
    if (onMoveSelectedAgentsToNewSection == null) return;
    const createdSectionId = onMoveSelectedAgentsToNewSection(selectedAgentIds);
    if (createdSectionId != null) onCreatedSection?.(createdSectionId);
    closeMoveMenu();
  };

  return <header className="sand-agents-sidebar__header sand-agents-sidebar__selection-actions">
    {canMove ? <SandMenuRoot closeOnSelect={false} onOpenChange={setMoveMenuOpen} open={moveMenuOpen} placement="bottom-start">
      <SandMenuTrigger><SandButton aria-label={moveLabel} size="sm" variant="secondary">Move</SandButton></SandMenuTrigger>
      <SandMenuContent ariaLabel="Move to section">
        {canMoveToExisting ? sections?.map((section, index) => <SandMenuItem index={index} key={section.id} onSelect={() => { onMoveSelectedAgentsToSection?.(selectedAgentIds, section.id); closeMoveMenu(); }}>{section.name}</SandMenuItem>) : null}
        {onMoveSelectedAgentsToNewSection == null ? null : <SandMenuItem index={sections?.length ?? 0} onSelect={moveToNewSection}>New</SandMenuItem>}
      </SandMenuContent>
    </SandMenuRoot> : null}
    {onDeleteSelectedAgents == null ? null : <SandButton aria-label={deleteLabel} onClick={onDeleteSelectedAgents} sentiment="danger" size="sm">Delete</SandButton>}
    {onClearAgentSelection == null ? null : <SandButton aria-label="Clear selection" onClick={onClearAgentSelection} size="sm" variant="secondary">Clear</SandButton>}
  </header>;
}

export interface AgentSidebarItemProps {
  agent: SidebarAgent;
  hasUnread?: boolean;
  active: boolean;
  now: number;
  isCollapsed?: boolean;
  isSelected?: boolean;
  selectionEnabled?: boolean;
  sourceSectionId?: string;
  sections?: ReadonlyArray<Pick<SidebarSectionProjection<SidebarAgent>, "id" | "name">>;
  onMoveAgentToSection?: (agentIds: readonly string[], sectionId: string) => void;
  onMoveAgentToNewSection?: (agentIds: readonly string[]) => string | null;
  onToggleSelect?: (agentId: string) => void;
  onRangeSelect?: (agentId: string) => void;
  onOpen(): void;
  onHide?: (agentId: string) => void;
  onRequestDelete?: (agent: SidebarAgent) => void;
  onRename?: (agentId: string, name: string) => void;
  onCopyAgentId?: (agentId: string) => void;
  onDuplicateAgent?: (agentId: string) => void;
  onTogglePin?: (agentId: string, isPinned: boolean) => void;
  onReorderPinnedAgents?: (movedId: string, targetId: string, position: "before" | "after") => void;
  onSetAgentUnread?: (agentId: string, isUnread: boolean) => void;
  onOpenProfile?: (agentId: string) => void;
  onShowFullConversation?: (agentId: string) => void;
  onShowAsyncTasks?: (agentId: string) => void;
  isHostReachable?: boolean;
  isPreviewEnabled?: boolean;
  isAgentFolder?: boolean;
}

export function AgentSidebarItem({ agent, hasUnread = agent.hasUnread, active, now, isCollapsed = false, isSelected = false, selectionEnabled = false, sourceSectionId, sections, onMoveAgentToSection, onMoveAgentToNewSection, onToggleSelect, onRangeSelect, onOpen, onHide, onRequestDelete, onRename, onCopyAgentId, onDuplicateAgent, onTogglePin, onReorderPinnedAgents, onSetAgentUnread, onOpenProfile, onShowFullConversation, onShowAsyncTasks, isHostReachable = false, isPreviewEnabled = true, isAgentFolder = false }: AgentSidebarItemProps) {
  const [isRenaming, setIsRenaming] = useState(false);
  const nameRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const element = nameRef.current;
    if (element == null) return;
    const update = () => element.toggleAttribute("data-overflow", !isRenaming && element.scrollWidth > element.clientWidth + 1);
    update();
    if (isRenaming) return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [agent.name, isCollapsed, isRenaming]);
  const activity = agentActivityPresentation({ ...agent, hasUnread, isHostReachable });
  const namedAgent = isPraxaAgent(agent);
  const canMoveToSection = !agent.isPinned && sourceSectionId != null && onMoveAgentToSection != null;
  const row = <button
    aria-label={agent.name}
    aria-current={active ? "page" : undefined}
    aria-pressed={selectionEnabled ? isSelected : undefined}
    className="sand-agent-item"
    data-collapsed={isCollapsed || undefined}
    data-active={active || undefined}
    data-pin-slot-id={agent.isPinned ? agent.id : undefined}
    data-pinned={agent.isPinned || undefined}
    data-selected={selectionEnabled ? isSelected || undefined : undefined}
    data-agent-folder={isAgentFolder || undefined}
    data-entity-kind={namedAgent ? "agent" : agent.isGroup ? "group" : "chat"}
    data-working={agent.isRunning && !agent.waitingReason || undefined}
    title={isRenaming ? undefined : agent.name}
    draggable={(agent.isPinned === true && onReorderPinnedAgents != null) || canMoveToSection}
    onDragOver={(event) => {
      if (agent.isPinned !== true || onReorderPinnedAgents == null) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
    }}
    onDragStart={(event) => {
      if (agent.isPinned === true && onReorderPinnedAgents != null) {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", agent.id);
        return;
      }
      if (!canMoveToSection) return;
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", agent.id);
    }}
    onDrop={(event) => {
      if (agent.isPinned !== true || onReorderPinnedAgents == null) return;
      const movedId = event.dataTransfer.getData("text/plain");
      if (movedId.length === 0 || movedId === agent.id) return;
      event.preventDefault();
      const bounds = event.currentTarget.getBoundingClientRect();
      const position = event.clientY < bounds.top + bounds.height / 2 ? "before" : "after";
      onReorderPinnedAgents(movedId, agent.id, position);
    }}
    onClick={isRenaming ? undefined : (event) => {
      if (event.detail > 1) return;
      if ((event.metaKey || event.ctrlKey) && onToggleSelect != null) {
        onToggleSelect(agent.id);
        return;
      }
      if (event.shiftKey && onRangeSelect != null) {
        onRangeSelect(agent.id);
        return;
      }
      onOpen();
    }}
    onDoubleClick={(event) => {
      event.preventDefault();
      if (onRename != null) setIsRenaming(true);
    }}
    type="button"
  >
    <span className="sand-agent-item__avatar">
      <span aria-hidden="true"><AgentAvatar agentId={agent.id} kind={agent.isSharedRoom === true || agent.raw?.isSharedRoom === true ? "shared-room" : agent.isGroup === true ? "group" : "agent"} memberIds={agent.memberIds} dataUrl={agent.avatarDataUrl} color={agent.avatarColor} shape={agent.avatarShape} currentActivity={agent.currentActivity} isComposingMessage={agent.isComposingMessage} isRunning={agent.isRunning} awaitingUserResponse={agent.awaitingUserResponse || null} state={activity.active ? undefined : "idle"} size={isCollapsed ? "sm" : "xs"} isStatic /></span>
      {isCollapsed ? <SidebarConversationStatus presentation={activity} /> : null}
    </span>
    {isCollapsed ? null : <>
      <span className="sand-agent-item__body">
        <strong className="sand-agent-item__name" ref={nameRef}>{isRenaming ? <AgentNameEditor initialValue={agent.name} onCommit={(name) => onRename?.(agent.id, name)} onExit={() => setIsRenaming(false)} /> : agent.name}</strong>
        {agent.draftPrompt?.trim() ? <span className="praxa-sidebar-draft">Draft</span> : null}
      </span>
      <span className="sand-agent-item__trailing">
        {activity.phase === "idle" ? <time className="sand-agent-item__time" dateTime={new Date(agent.updatedAt).toISOString()}>{relativeTime(agent.updatedAt, now)}</time> : null}
        <SidebarConversationStatus presentation={activity} />
      </span>
    </>}
  </button>;
  const preview = <AgentPreviewCompositor
    agent={agent}
    draftPreview={agent.draftPrompt?.trim() ?? ""}
    isEnabled={isPreviewEnabled}
    isHostReachable={isHostReachable}
    isPinned={agent.isPinned}
    renderAvatar={(avatar) => renderPreviewAvatar(agent, avatar, isHostReachable)}
    renderStatus={renderPreviewStatus}
  >{row}</AgentPreviewCompositor>;
  return onHide == null ? preview : <AgentRowActions agentId={agent.id} agentName={agent.name} currentSectionId={sourceSectionId} hasUnread={agent.hasUnread} isGroup={agent.isGroup} isPinned={agent.isPinned} onCopyConversationId={onCopyAgentId} onDuplicateAgent={namedAgent ? onDuplicateAgent : undefined} onHideFromSidebar={onHide} onMoveToNewSection={onMoveAgentToNewSection == null ? undefined : () => onMoveAgentToNewSection([agent.id])} onMoveToSection={onMoveAgentToSection == null ? undefined : (sectionId) => onMoveAgentToSection([agent.id], sectionId)} onOpenProfile={namedAgent ? onOpenProfile : undefined} onShowAsyncTasks={onShowAsyncTasks} onShowFullConversation={onShowFullConversation} onRequestDelete={onRequestDelete} onSetAgentUnread={onSetAgentUnread} onTogglePin={onTogglePin} sections={sections}>{preview}</AgentRowActions>;
}

export interface SidebarResizeHandleProps {
  onResize(width: number): void;
  onResizeEnd(): void;
}

export function SidebarResizeHandle({ onResize, onResizeEnd }: SidebarResizeHandleProps) {
  const startLeft = useRef(0);
  const cleanupRef = useRef<(() => void) | null>(null);
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (cleanupRef.current != null) return;
    const parent = event.currentTarget.parentElement?.parentElement;
    if (parent == null) return;
    event.preventDefault();
    startLeft.current = parent.getBoundingClientRect().left;
    const target = event.currentTarget;
    const pointerId = event.pointerId;
    target.setPointerCapture(pointerId);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    const onMove = (moveEvent: globalThis.PointerEvent) => {
      if (moveEvent.pointerId === pointerId) onResize(moveEvent.clientX - startLeft.current);
    };
    const onKeyDown = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === "Escape") cleanup();
    };
    function cleanup() {
      if (cleanupRef.current !== cleanup) return;
      cleanupRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", cleanup);
      window.removeEventListener("pointercancel", cleanup);
      window.removeEventListener("blur", cleanup);
      window.removeEventListener("keydown", onKeyDown);
      target.removeEventListener("lostpointercapture", cleanup);
      if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      onResizeEnd();
    }
    cleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", cleanup);
    window.addEventListener("pointercancel", cleanup);
    window.addEventListener("blur", cleanup);
    window.addEventListener("keydown", onKeyDown);
    target.addEventListener("lostpointercapture", cleanup);
  };
  useEffect(() => () => cleanupRef.current?.(), []);
  return <div aria-label="Resize sidebar" aria-orientation="vertical" className="sand-sidebar-resize-handle" onPointerDown={onPointerDown} role="separator" />;
}

function SidebarSectionActions({
  children,
  section,
  sections,
  onStartRename,
  onRequestDelete,
  onMove
}: {
  children: ReactNode;
  section: SidebarSectionProjection<SidebarAgent>;
  sections: readonly SidebarSectionProjection<SidebarAgent>[];
  onStartRename?: () => void;
  onRequestDelete?: () => void;
  onMove?: (targetId: string, position: SidebarSectionMovePosition) => void;
}) {
  const actionState = sidebarSectionActionState(sections, section.id);
  const [menuPoint, setMenuPoint] = useState<{ readonly x: number; readonly y: number } | null>(null);
  const hasActions = !actionState.isSynthetic && (onStartRename != null || onRequestDelete != null || onMove != null);

  if (!hasActions) return <>{children}</>;
  const trigger = <div
    onKeyDown={(event) => {
      if (event.key !== "ContextMenu" && !(event.key === "F10" && event.shiftKey)) return;
      event.preventDefault();
      const bounds = event.currentTarget.getBoundingClientRect();
      setMenuPoint({ x: bounds.left, y: bounds.bottom });
    }}
    style={{ position: "relative" }}
  >{children}</div>;
  return <SandContextMenu
    children={trigger}
    content={<div aria-label="Section actions">
      <SandMenuItem disabled={onStartRename == null} index={0} onSelect={onStartRename}>Rename</SandMenuItem>
      <SandMenuItem disabled={!actionState.canMoveUp || onMove == null || actionState.moveUpTargetId == null} index={1} onSelect={() => {
        const targetId = actionState.moveUpTargetId;
        if (targetId != null && onMove != null) onMove(targetId, "before");
      }}>Up</SandMenuItem>
      <SandMenuItem disabled={!actionState.canMoveDown || onMove == null || actionState.moveDownTargetId == null} index={2} onSelect={() => {
        const targetId = actionState.moveDownTargetId;
        if (targetId != null && onMove != null) onMove(targetId, "after");
      }}>Down</SandMenuItem>
      <SandMenuItem disabled={onRequestDelete == null} index={3} onSelect={onRequestDelete}>Delete</SandMenuItem>
    </div>}
    onOpenChange={setMenuPoint}
    open={menuPoint}
  />;
}

function SidebarSectionNameEditor({ initialValue, onCommit, onExit }: { initialValue: string; onCommit(value: string): void; onExit(): void }) {
  const [draft, setDraft] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement>(null);
  const finishedRef = useRef(false);
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);
  const finish = (shouldCommit: boolean, value: string) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    const next = value.trim();
    if (shouldCommit && next.length > 0 && next !== initialValue) onCommit(next);
    onExit();
  };
  return <input
    aria-label="Rename section"
    autoComplete="off"
    data-initial={initialValue}
    onBlur={(event) => finish(true, event.currentTarget.value)}
    onChange={(event) => setDraft(event.currentTarget.value)}
    onClick={(event) => event.stopPropagation()}
    onDoubleClick={(event) => event.stopPropagation()}
    onKeyDown={(event) => {
      event.stopPropagation();
      if (event.key === "Enter") {
        event.preventDefault();
        event.currentTarget.blur();
      } else if (event.key === "Escape") {
        event.preventDefault();
        finish(false, event.currentTarget.value);
      }
    }}
    onMouseDown={(event) => event.stopPropagation()}
    ref={inputRef}
    spellCheck={false}
    value={draft}
  />;
}

const AGENT_SIDEBAR_SETTINGS_KEY = "praxa/agentSidebarSettings";

function readAgentSidebarSettings(): AgentSidebarSettings {
  try {
    return parseAgentSidebarSettings(typeof window === "undefined" ? null : window.localStorage.getItem(AGENT_SIDEBAR_SETTINGS_KEY));
  } catch {
    return DEFAULT_AGENT_SIDEBAR_SETTINGS;
  }
}

export function SidebarAgentFilterMenu({ settings, onChange }: { settings: AgentSidebarSettings; onChange(settings: AgentSidebarSettings): void }) {
  const filtered = settings.statuses.length !== AGENT_SIDEBAR_STATUSES.length;
  return <SandMenuRoot closeOnSelect={false} placement="bottom-end">
    <SandMenuTrigger>
      <button type="button" className="praxa-sidebar-heading__action praxa-sidebar-heading__filter" aria-label="Filter agents" title="Filter agents" data-active={filtered || undefined}>
        <CursorIcon name="list-filter" size={13} />
      </button>
    </SandMenuTrigger>
    <SandMenuContent ariaLabel="Filter agents" className="praxa-sidebar-filter-menu">
      <div className="praxa-sidebar-filter-menu__heading">Ordering</div>
      {([ ["updated", "Updated"], ["status", "Status"] ] as const).map(([ordering, label], index) => <SandMenuItem key={ordering} index={index} role="menuitemradio" selected={settings.ordering === ordering} onSelect={() => onChange({ ...settings, ordering })}>
        <span className="praxa-sidebar-filter-menu__label">{label}</span>
        <CursorIcon name="check" size={13} data-color="accent" className="praxa-sidebar-filter-menu__check" style={{ visibility: settings.ordering === ordering ? "visible" : "hidden" }} />
      </SandMenuItem>)}
      <div className="praxa-sidebar-filter-menu__divider" role="separator" />
      <div className="praxa-sidebar-filter-menu__heading praxa-sidebar-filter-menu__heading--reset">
        <span>Filters</span>
        <button type="button" role="menuitem" data-menu-index={2} tabIndex={-1} aria-label="Reset agent filters" aria-disabled={!filtered} disabled={!filtered} onClick={() => onChange({ ...settings, statuses: DEFAULT_AGENT_SIDEBAR_SETTINGS.statuses })}>Reset</button>
      </div>
      <div className="praxa-sidebar-filter-menu__heading">Status</div>
      {AGENT_SIDEBAR_STATUSES.map(({ value, label }, index) => <SandMenuItem key={value} index={index + 3} role="menuitemcheckbox" selected={settings.statuses.includes(value)} onSelect={() => onChange(toggleAgentSidebarStatus(settings, value))}>
        <span className="praxa-sidebar-filter-menu__label">{label}</span>
        <CursorIcon name="check" size={13} data-color="accent" className="praxa-sidebar-filter-menu__check" style={{ visibility: settings.statuses.includes(value) ? "visible" : "hidden" }} />
      </SandMenuItem>)}
    </SandMenuContent>
  </SandMenuRoot>;
}

function SidebarListHeading({ label, collapsed, count, onToggle, action }: { label: string; collapsed: boolean; count: number; onToggle(): void; action?: ReactNode }) {
  return <div className="praxa-sidebar-heading">
    <button type="button" aria-expanded={!collapsed} className="praxa-sidebar-heading__toggle" onClick={onToggle}>
      <span>{label}</span>
      {collapsed && count > 0 ? <span className="praxa-sidebar-heading__count">{count}</span> : null}
      <CodexIcon name="chevron-down" size={12} />
    </button>
    {action}
  </div>;
}

export function ConversationSidebar({ navigation, agents, sections, pinnedAgentIds = [], collapsedSectionIds, activeAgentId, onBroadcast, onNewChat, onCreateAgent, onNewAgentChat, onSetupAgent, onOpenAgent, onHideAgent, onRequestDeleteAgent, onRenameAgent, onCopyAgentId, onDuplicateAgent, onTogglePin, onReorderPinnedAgents, onSetAgentUnread, onToggleSectionCollapsed, onStartRenameSection, onRenameSection, onRequestDeleteSection, onMoveSection, onOpenNetwork, onOpenSearch, onOpenProfile, onShowFullConversation, onShowAsyncTasks, onMoveAgentToSection, onMoveAgentToNewSection, selectedAgentIds = [], onToggleAgentSelection, onRangeSelectAgent, onDeleteSelectedAgents, onClearAgentSelection, onMoveSelectedAgentsToSection, onMoveSelectedAgentsToNewSection, sidebarLayout, onResize, onResizeEnd, listStatus, isHostReachable = false, isPreviewEnabled = true }: ConversationSidebarProps) {
  const now = Date.now();
  const isCollapsed = sidebarLayout?.isCollapsed ?? false;
  const sidebarWidth = isCollapsed ? SIDEBAR_LAYOUT_BOUNDS.collapsedWidth : sidebarLayout?.expandedWidth;
  const [renamingSectionId, setRenamingSectionId] = useState<string | null>(null);
  const [dropSectionId, setDropSectionId] = useState<string | null>(null);
  const [localCollapsedIds, setLocalCollapsedIds] = useState<readonly string[]>([]);
  const [expandedLists, setExpandedLists] = useState<ReadonlySet<string>>(() => new Set());
  const [agentSidebarSettings, setAgentSidebarSettings] = useState(readAgentSidebarSettings);
  useEffect(() => {
    try { window.localStorage.setItem(AGENT_SIDEBAR_SETTINGS_KEY, JSON.stringify(agentSidebarSettings)); } catch { /* Keep filters usable when local storage is unavailable. */ }
  }, [agentSidebarSettings]);
  const foldedIds = new Set(collapsedSectionIds ?? localCollapsedIds);
  const toggleFolded = (id: string) => {
    const collapsed = !foldedIds.has(id);
    setLocalCollapsedIds((current) => collapsed ? [...current, id] : current.filter((entry) => entry !== id));
    onToggleSectionCollapsed?.(id, collapsed);
  };
  const { pinned: orderedPinned, agents: unfilteredAgentFolders, recents, childrenByAgent: unfilteredChildrenByAgent } = useMemo(() => organizeSidebarConversations(agents, pinnedAgentIds, sections), [agents, pinnedAgentIds, sections]);
  const { agents: agentFolders, childrenByAgent } = useMemo(() => projectAgentSidebarFolders(unfilteredAgentFolders, unfilteredChildrenByAgent, agentSidebarSettings, isHostReachable), [unfilteredAgentFolders, unfilteredChildrenByAgent, agentSidebarSettings, isHostReachable]);
  const hasAgentFilters = agentSidebarSettings.statuses.length !== AGENT_SIDEBAR_STATUSES.length;
  const unreadOwnerIds = useMemo(() => new Set(agents.flatMap((agent) =>
    agent.entityKind === "chat" && !agent.isGroup && !agent.isSharedRoom && !agent.memberIds?.length && agent.hasUnread && agent.ownerAgentId
      ? [agent.ownerAgentId] : []
  )), [agents]);
  const customSections = useMemo(() => sections?.filter((section) => !section.isSynthetic).map((section) => ({ ...section, agents: section.agents.filter((agent) => !agent.isPinned) })) ?? [], [sections]);
  const defaultSectionId = sections?.find((section) => section.isSynthetic)?.id ?? "__agents__";
  const actionSections = useMemo(() => sections?.map((section) => section.isSynthetic ? { ...section, name: "Default section" } : section), [sections]);
  const selectedIds = new Set(selectedAgentIds);
  const selectedSectionableCount = agents.filter((agent) => selectedIds.has(agent.id) && !agent.isPinned).length;
  const createSectionForSelection = onMoveSelectedAgentsToNewSection == null ? undefined : (agentIds: readonly string[]) => onMoveSelectedAgentsToNewSection(agentIds);
  const renderAgent = (agent: SidebarAgent, sourceSectionId?: string, isAgentFolder = false) => <AgentSidebarItem active={agent.id === activeAgentId} agent={agent} hasUnread={agent.hasUnread || isPraxaAgent(agent) && unreadOwnerIds.has(agent.id)} isAgentFolder={isAgentFolder} isCollapsed={isCollapsed} isHostReachable={isHostReachable} isPreviewEnabled={isPreviewEnabled} key={agent.id} now={now} onCopyAgentId={onCopyAgentId} onDuplicateAgent={onDuplicateAgent} onHide={onHideAgent} onMoveAgentToNewSection={onMoveAgentToNewSection == null ? undefined : (agentIds) => {
    const createdSectionId = onMoveAgentToNewSection(agentIds);
    if (createdSectionId != null) setRenamingSectionId(createdSectionId);
    return createdSectionId;
  }} onMoveAgentToSection={onMoveAgentToSection} onOpen={() => onOpenAgent(agent.id)} onOpenProfile={onOpenProfile} onShowAsyncTasks={onShowAsyncTasks} onShowFullConversation={onShowFullConversation} onRangeSelect={onRangeSelectAgent} onReorderPinnedAgents={onReorderPinnedAgents} onRequestDelete={onRequestDeleteAgent} onRename={onRenameAgent} onSetAgentUnread={onSetAgentUnread} onTogglePin={onTogglePin} onToggleSelect={onToggleAgentSelection} isSelected={selectedIds.has(agent.id)} selectionEnabled={selectedAgentIds.length > 0 || onToggleAgentSelection != null || onRangeSelectAgent != null} sections={actionSections} sourceSectionId={sourceSectionId} />;
  const limitedRows = (id: string, items: readonly SidebarAgent[], limit: number) => {
    if (expandedLists.has(id) || isCollapsed || items.length <= limit) return items;
    const first = items.slice(0, limit);
    // Keep a selected conversation or its owner reachable even below the initial slice.
    const selected = items.find((item) => item.id === activeAgentId || childrenByAgent.get(item.id)?.some((child) => child.id === activeAgentId));
    return selected && !first.includes(selected) ? [...first, selected] : first;
  };
  const showMore = (id: string, label: string, total: number, visible: number, limit: number) => total <= limit || isCollapsed || !expandedLists.has(id) && total <= visible ? null : <button
    type="button" className="praxa-sidebar-show-more" aria-expanded={expandedLists.has(id)}
    aria-label={`${expandedLists.has(id) ? "Show fewer" : "Show all"} ${label.toLowerCase()}`}
    onClick={() => setExpandedLists((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; })}
  >{expandedLists.has(id) ? "Show less" : "Show more"}</button>;
  const renderEntry = (agent: SidebarAgent, sourceSectionId?: string): ReactNode => {
    if (!isPraxaAgent(agent)) return renderAgent(agent, sourceSectionId);
    const children = childrenByAgent.get(agent.id) ?? [];
    if (isCollapsed) return <div key={agent.id}>{renderAgent(agent, sourceSectionId)}{children.map((child) => renderAgent(child, defaultSectionId))}</div>;
    const foldId = `praxa-agent:${agent.id}`;
    const collapsed = foldedIds.has(foldId);
    const visibleChildren = limitedRows(foldId, children, 5);
    return <div className="praxa-sidebar-agent" data-expanded={!collapsed} key={agent.id}>
      <div className="praxa-sidebar-agent__row">
        {renderAgent(agent, sourceSectionId, true)}
        {children.length > 0 ? <button type="button" className="praxa-sidebar-agent__chevron" aria-label={`${collapsed ? "Expand" : "Collapse"} ${agent.name} chats`} aria-expanded={!collapsed} onClick={() => toggleFolded(foldId)}><CodexIcon name="chevron-down" size={12} /></button> : null}
        <div className="praxa-sidebar-agent__actions">
          {onSetupAgent == null ? null : <button type="button" title={`Set up ${agent.name}`} aria-label={`Set up ${agent.name}`} onClick={() => onSetupAgent(agent.id)}><CodexIcon name="settings" size={14} /></button>}
          {onNewAgentChat == null ? null : <button type="button" title={`New chat with ${agent.name}`} aria-label={`New chat with ${agent.name}`} onClick={() => { if (collapsed) toggleFolded(foldId); onNewAgentChat(agent.id); }}><CodexIcon name="plus" size={14} /></button>}
        </div>
      </div>
      {!collapsed && children.length > 0 ? <div className="praxa-sidebar-agent__chats" role="group" aria-label={`${agent.name} chats`}>
        {visibleChildren.map((child) => renderAgent(child, defaultSectionId))}
        {showMore(foldId, `${agent.name} chats`, children.length, visibleChildren.length, 5)}
      </div> : null}
    </div>;
  };
  const renderBuiltIn = (id: string, label: string, items: readonly SidebarAgent[], action?: ReactNode, empty?: ReactNode) => {
    const limit = id === "praxa-agents" ? 6 : id === "praxa-recents" ? 20 : Infinity;
    const visible = limitedRows(id, items, limit);
    return <section className="praxa-sidebar-group" aria-label={label} key={id}>
      {isCollapsed ? null : <SidebarListHeading label={label} collapsed={foldedIds.has(id)} count={items.length} onToggle={() => toggleFolded(id)} action={action} />}
      {isCollapsed || !foldedIds.has(id) ? <div className="sand-agents-list__rows">{visible.map((agent) => renderEntry(agent, agent.isPinned ? undefined : defaultSectionId))}{items.length === 0 && !isCollapsed ? empty : null}{showMore(id, label, items.length, visible.length, limit)}</div> : null}
    </section>;
  };
  return (
    <aside aria-label="Chats and agents" className="sand-agents-sidebar praxa-chat-sidebar" data-sidebar-collapsed={isCollapsed || undefined} style={{ width: sidebarWidth }}>
      {selectedAgentIds.length > 0 ? <SidebarSelectionActions onClearAgentSelection={onClearAgentSelection} onCreatedSection={setRenamingSectionId} onDeleteSelectedAgents={onDeleteSelectedAgents} onMoveSelectedAgentsToNewSection={createSectionForSelection} onMoveSelectedAgentsToSection={onMoveSelectedAgentsToSection} sections={actionSections} selectedAgentIds={selectedAgentIds} selectedSectionableCount={selectedSectionableCount} /> : navigation ?? <AgentSidebarHeader isCollapsed={isCollapsed} onBroadcast={onBroadcast} onNewChat={onNewChat} onOpenNetwork={onOpenNetwork} onOpenSearch={onOpenSearch} />}
      <nav aria-label="Chats and agents" className="sand-agents-list" data-sidebar-collapsed={isCollapsed || undefined} role="region" tabIndex={0}>
        {listStatus ?? <>
          {orderedPinned.length > 0 ? renderBuiltIn("praxa-pinned", "Pinned", orderedPinned) : null}
          {renderBuiltIn("praxa-agents", "Agents", agentFolders,
            <><SidebarAgentFilterMenu settings={agentSidebarSettings} onChange={setAgentSidebarSettings} />{onCreateAgent == null ? null : <button type="button" className="praxa-sidebar-heading__action" title="New Praxa agent" aria-label="New Praxa agent" onClick={onCreateAgent}><CodexIcon name="plus" size={14} /></button>}</>,
            hasAgentFilters ? <button type="button" className="praxa-sidebar-empty-action" onClick={() => setAgentSidebarSettings((current) => ({ ...current, statuses: DEFAULT_AGENT_SIDEBAR_SETTINGS.statuses }))}><span>No matching agents. Reset filters</span></button> : onCreateAgent == null ? <span className="sand-agents-section__empty">No agents yet</span> : <button type="button" className="praxa-sidebar-empty-action" onClick={onCreateAgent}><CodexIcon name="plus" size={12} /><span>Create</span></button>
          )}
          {customSections.map((section) => isCollapsed ? section.agents.map((agent) => renderEntry(agent, section.id)) : <div
            className={dropSectionId === section.id ? "sand-agents-section sand-agents-section__reveal" : "sand-agents-section"}
            data-section-id={section.id}
            key={section.id}
            onDragLeave={() => setDropSectionId((current) => current === section.id ? null : current)}
            onDragOver={(event) => {
              if (onMoveAgentToSection == null || !event.dataTransfer.types.includes("text/plain")) return;
              event.preventDefault();
              setDropSectionId(section.id);
            }}
            onDrop={(event) => {
              if (onMoveAgentToSection == null) return;
              const agentId = event.dataTransfer.getData("text/plain");
              if (agentId.length === 0) return;
              event.preventDefault();
              setDropSectionId(null);
              onMoveAgentToSection([agentId], section.id);
            }}
          >
            <SidebarSectionActions
              onMove={onMoveSection == null ? undefined : (targetId, position) => onMoveSection(section.id, targetId, position)}
              onRequestDelete={onRequestDeleteSection == null ? undefined : () => onRequestDeleteSection({ id: section.id, name: section.name }, sidebarSectionDeleteConfirmation(section.name))}
              onStartRename={onStartRenameSection == null && onRenameSection == null ? undefined : () => {
                setRenamingSectionId(section.id);
                onStartRenameSection?.(section.id);
              }}
              section={section}
              sections={sections ?? []}
            >
              <SidebarSectionHeader
                count={section.agents.length}
                dataSectionId={section.id}
                isFolded={section.isCollapsed}
                isLocked={section.isSynthetic}
                label={section.name}
                onClick={() => onToggleSectionCollapsed?.(section.id, !section.isCollapsed)}
                renameField={renamingSectionId === section.id && onRenameSection != null ? <SidebarSectionNameEditor initialValue={section.name} onCommit={(name) => onRenameSection(section.id, name)} onExit={() => setRenamingSectionId(null)} /> : undefined}
              />
            </SidebarSectionActions>
            <div className="sand-agents-section__rows">
              {section.isCollapsed ? null : section.agents.length === 0 ? <span className="sand-agents-section__empty">Drag chats here</span> : section.agents.map((agent) => renderEntry(agent, section.id))}
            </div>
          </div>)}
          {renderBuiltIn("praxa-recents", "Recents", recents, undefined, <span className="sand-agents-section__empty">Your conversations appear here</span>)}
        </>}
      </nav>
      {onResize != null && onResizeEnd != null ? <SidebarResizeHandle onResize={onResize} onResizeEnd={onResizeEnd} /> : null}
    </aside>
  );
}
