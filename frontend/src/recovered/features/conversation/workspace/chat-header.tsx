import { useEffect, useRef, useState, type ReactNode } from "react";
import type { RendererAgent } from "../../../../production/model";
import { CursorIcon } from "../../../../production/codex-workspace/CursorIcon";
import { CodexIcon } from "../../../../production/codex-workspace/CodexIcon";
import { SandPopover } from "../../../ui/sand-floating-primitives";
import { ComputerHeaderControl } from "../../computer/shell/view";
import { SharedRoomHeaderTrigger, type SharedRoomHeaderTriggerProps } from "../../agent-info/shared-room/trigger";
import { AgentAvatar } from "./agent-avatar";
import { agentActivityLabel, agentActivityPresentation, SidebarConversationStatus } from "./sidebar-agent-status";
import { ChatHeaderActionsMenu, ChatHeaderGroupMenu, type ChatHeaderActionsMenuProps, type ChatHeaderGroupMenuProps } from "./chat-header-menus";
import "./chat-header.css";
import "./messages-agent-header.css";

// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=4886695 (ChatHeader aSn)
// The shipped normal-agent branch owns the settings trigger, conversation-details
// control, identity projection, and working-state copy. Agent Settings itself is
// owned by the separate agent-info surface and is intentionally not mounted here.

export interface ConversationAgentHeaderProps extends Omit<ChatHeaderActionsMenuProps, "onRename" | "onSettings"> {
  agent: Pick<RendererAgent, "id" | "name" | "isRunning" | "isComposingMessage" | "awaitingUserResponse" | "waitingReason" | "currentActivity" | "hasUnread" | "avatarDataUrl" | "avatarShape" | "avatarColor" | "isSharedRoom" | "memberIds"> & { isGroup?: boolean };
  presentation?: "default" | "messages";
  onNewChat?(): void;
  isComputerActive: boolean;
  isHostReachable?: boolean;
  members?: readonly Pick<RendererAgent, "id" | "name" | "avatarDataUrl" | "avatarShape" | "avatarColor">[];
  isInfoOpen: boolean;
  onToggleInfo(): void;
  onToggleSettings?(): void;
  onRename?(name: string): void;
  projectName?: string;
  onOpenProject?(): void;
  onToggleSummary?(): void;
  isSummaryOpen?: boolean;
  summaryMode?: "popover" | "shift" | "gutter";
  summaryContent?: ReactNode;
  onSummaryOpenChange?(open: boolean): void;
  parentAgentName?: string;
  onOpenParentAgent?(): void;
  sharedRoomTrigger?: SharedRoomHeaderTriggerProps;
  groupMembersMenu?: Omit<ChatHeaderGroupMenuProps, "children" | "avatars">;
  browserControls?: ReactNode;
  onExport?(): void;
  exportDisabled?: boolean;
  onChannels?(): void;
  onAccounts?(): void;
  onApprovals?(): void;
  isChannelsOpen?: boolean;
  trailing?: ReactNode;
}

export function ConversationAgentHeader({ agent, presentation = "default", onNewChat, members = [], isComputerActive, isHostReachable, isInfoOpen, onToggleInfo, onToggleSettings, onRename, projectName, onOpenProject, onToggleSummary, isSummaryOpen, summaryMode = "popover", summaryContent, onSummaryOpenChange, parentAgentName, onOpenParentAgent, sharedRoomTrigger, groupMembersMenu, browserControls, trailing, ...actions }: ConversationAgentHeaderProps) {
  // @evidence installed app-initial-69cd8dbddec5.js#byteOffset=6949073 (Zgo title editor and Qgo focus selection)
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState(agent.name);
  const finishedRename = useRef(false);
  const canRename = onRename != null && !actions.mutationDisabled;
  useEffect(() => { setRenaming(false); setDraftName(agent.name); }, [agent.id]);
  const beginRename = () => {
    if (!onRename || actions.mutationDisabled) return;
    finishedRename.current = false;
    setDraftName(agent.name);
    setRenaming(true);
  };
  const finishRename = (save: boolean, value: string) => {
    if (finishedRename.current) return;
    finishedRename.current = true;
    const name = value.trim();
    if (save && !actions.mutationDisabled && name && name !== agent.name) onRename?.(name);
    setDraftName(agent.name);
    setRenaming(false);
  };
  const isGroup = agent.isGroup === true || agent.memberIds.length > 0;
  const groupMembers: NonNullable<ConversationAgentHeaderProps["members"]> = isGroup ? agent.memberIds.map(id => members.find(member => member.id === id) ?? { id, name: "Unavailable bot" }) : [];
  const avatarKind = agent.isSharedRoom === true ? "shared-room" : isGroup ? "group" : "agent";
  const activity = agentActivityPresentation({ ...agent, isHostReachable });
  const identity = <>
    {groupMembers.length > 0 ? <span className="sand-chat-header__members" aria-hidden="true">{groupMembers.map(member => <span key={member.id} title={member.name}><AgentAvatar agentId={member.id} name={member.name} dataUrl={member.avatarDataUrl} color={member.avatarColor} shape={member.avatarShape} size="xs" isStatic /></span>)}</span> : <span className="sand-chat-header__avatar"><AgentAvatar agentId={agent.id} kind={avatarKind} memberIds={agent.memberIds} dataUrl={agent.avatarDataUrl} color={agent.avatarColor} shape={agent.avatarShape} currentActivity={agent.currentActivity} isComposingMessage={agent.isComposingMessage} isRunning={agent.isRunning} awaitingUserResponse={agent.awaitingUserResponse || null} state={activity.active ? undefined : "idle"} size="xs" /></span>}
  </>;
  const summaryButton = <button type="button" className="sand-chat-header__actions-button" aria-label={summaryMode === "popover" ? "Toggle summary" : "Toggle pinned summary"} title="Outputs and subagents" aria-expanded={isSummaryOpen} onClick={summaryMode === "popover" ? undefined : onToggleSummary}><CodexIcon name="list-circle" size={16} /></button>;
  if (presentation === "messages") return <div aria-labelledby="sand-conversation-heading" className="sand-chat-header sand-chat-header--messages" role="group">
    <div className="sand-messages-header__leading">
      {onNewChat ? <button type="button" className="sand-messages-header__new" aria-label="New conversation with agent" title="New conversation" onClick={onNewChat}><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M12 4H6a3 3 0 0 0-3 3v11a3 3 0 0 0 3 3h11a3 3 0 0 0 3-3v-6M10 14l1-4L20 1l3 3-9 9-4 1Z" /></svg></button> : null}
      {onOpenParentAgent ? <button type="button" className="sand-chat-header__project" aria-label={`Open ${parentAgentName || "parent agent"}`} title={parentAgentName} onClick={onOpenParentAgent}><CursorIcon name="git-branch" size={16} /></button> : null}
      {projectName ? <button type="button" className="sand-chat-header__project" aria-label={`Open ${projectName}`} title={projectName} onClick={onOpenProject}><CursorIcon name="folder" size={16} /></button> : null}
    </div>
    <div className="sand-messages-header__contact">
      <span className="sand-messages-header__avatar"><AgentAvatar agentId={agent.id} name={agent.name} kind={avatarKind} memberIds={agent.memberIds} dataUrl={agent.avatarDataUrl} color={agent.avatarColor} shape={agent.avatarShape} currentActivity={agent.currentActivity} isComposingMessage={agent.isComposingMessage} isRunning={agent.isRunning} awaitingUserResponse={agent.awaitingUserResponse || null} state={activity.active ? undefined : "idle"} size="lg" /></span>
      {renaming && canRename ? <input autoFocus id="sand-conversation-heading" className="sand-chat-header__rename" aria-label="Chat title" size={Math.max(1, draftName.length)} value={draftName} onChange={event => setDraftName(event.currentTarget.value)} onFocus={event => event.currentTarget.select()} onBlur={event => {
        if (event.currentTarget.dataset.cancelRename !== "true") finishRename(true, event.currentTarget.value);
      }} onKeyDown={event => {
        if (event.key === " ") event.stopPropagation();
        if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); }
        if (event.key === "Escape") { event.preventDefault(); event.currentTarget.dataset.cancelRename = "true"; finishRename(false, event.currentTarget.value); }
      }} /> : isGroup && groupMembersMenu != null ? <ChatHeaderGroupMenu key={`${agent.id}:${groupMembersMenu.accountGeneration}`} {...groupMembersMenu} avatars={members}><span id="sand-conversation-heading">{agent.name || "Agent"}</span></ChatHeaderGroupMenu> : <button type="button" id="sand-conversation-heading" className="sand-messages-header__name" onClick={onToggleSettings} disabled={!onToggleSettings} aria-label={`View ${agent.name || "agent"} settings`}><span>{agent.name || "Agent"}</span><CursorIcon name="chevron-right" size={9} /></button>}
      {activity.phase !== "idle" ? <span className="sand-messages-header__status" role="status">{agentActivityLabel(activity)}</span> : null}
    </div>
    <div className="sand-chat-header__controls">
      {sharedRoomTrigger == null ? null : <SharedRoomHeaderTrigger {...sharedRoomTrigger} />}
      <ComputerHeaderControl active={isComputerActive} isInfoOpen={isInfoOpen} onToggle={onToggleInfo} />
      {browserControls}
      <ChatHeaderActionsMenu key={agent.id} {...actions} onRename={onRename ? beginRename : undefined} onSettings={onToggleSettings} />
      {onToggleSummary ? summaryMode === "popover" ? <SandPopover open={isSummaryOpen} onOpenChange={onSummaryOpenChange} placement="bottom-end" offset={8} ariaLabel="Outputs and subagents" contentStyle={{ width: 300, maxWidth: "calc(100vw - 16px)", padding: 0, border: 0, background: "transparent", boxShadow: "none", backdropFilter: "none" }} content={<div className="sand-chat-summary-popover">{summaryContent}</div>}>{summaryButton}</SandPopover> : summaryButton : null}
      {trailing}
    </div>
  </div>;
  return <div aria-labelledby="sand-conversation-heading" className="sand-chat-header" role="group">
    <div className="sand-chat-header__leading">
    {onOpenParentAgent ? <button type="button" className="sand-chat-header__project" aria-label={`Open ${parentAgentName || "parent agent"}`} title={parentAgentName} onClick={onOpenParentAgent}><CursorIcon name="git-branch" size={16} /></button> : null}
    {projectName ? <button type="button" className="sand-chat-header__project" aria-label={`Open ${projectName}`} title={projectName} onClick={onOpenProject}><CursorIcon name="folder" size={16} /></button> : null}
    {isGroup && groupMembersMenu != null
      ? <ChatHeaderGroupMenu key={`${agent.id}:${groupMembersMenu.accountGeneration}`} {...groupMembersMenu} avatars={members}>{identity}</ChatHeaderGroupMenu>
      : onToggleSettings == null
      ? <div className="sand-chat-header__identity">{identity}</div>
      : <button aria-label={isGroup ? "View group members" : "View agent settings"} className="sand-chat-header__identity" data-info-row={isGroup ? "members" : "settings"} onClick={onToggleSettings} type="button">{identity}</button>}
    <span className="sand-chat-header__title">
      {renaming && canRename ? <input autoFocus id="sand-conversation-heading" className="sand-chat-header__rename" aria-label="Chat title" size={Math.max(1, draftName.length)} value={draftName} onChange={(event) => setDraftName(event.currentTarget.value)} onFocus={event => event.currentTarget.select()} onBlur={event => {
        if (event.currentTarget.dataset.cancelRename !== "true") finishRename(true, event.currentTarget.value);
      }} onKeyDown={(event) => {
        if (event.key === " ") event.stopPropagation();
        if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); return; }
        if (event.key === "Escape") { event.preventDefault(); event.currentTarget.dataset.cancelRename = "true"; finishRename(false, event.currentTarget.value); }
      }} /> : <button type="button" id="sand-conversation-heading" className="sand-chat-header__name" onClick={beginRename} title={agent.name} aria-label={`Chat: ${agent.name}`} disabled={!canRename}>{agent.name || "New chat"}</button>}
    </span>
    {activity.phase !== "idle" ? <small className="sand-chat-header__status" data-phase={activity.phase} data-attention={activity.attention || undefined} aria-label={agentActivityLabel(activity)} title={agentActivityLabel(activity)} role="status"><SidebarConversationStatus presentation={activity} announceStatus={false} /><span>{activity.label}</span></small> : null}
    </div>
    <div className="sand-chat-header__controls">
      {sharedRoomTrigger == null ? null : <SharedRoomHeaderTrigger {...sharedRoomTrigger} />}
      <ComputerHeaderControl active={isComputerActive} isInfoOpen={isInfoOpen} onToggle={onToggleInfo} />
      {browserControls}
      <ChatHeaderActionsMenu key={agent.id} {...actions} onRename={onRename ? beginRename : undefined} onSettings={onToggleSettings} />
      {onToggleSummary ? summaryMode === "popover" ? <SandPopover open={isSummaryOpen} onOpenChange={onSummaryOpenChange} placement="bottom-end" offset={8} ariaLabel="Outputs and subagents" contentStyle={{ width: 300, maxWidth: "calc(100vw - 16px)", padding: 0, border: 0, background: "transparent", boxShadow: "none", backdropFilter: "none" }} content={<div className="sand-chat-summary-popover">{summaryContent}</div>}>{summaryButton}</SandPopover> : summaryButton : null}
      {trailing}
    </div>
  </div>;
}
