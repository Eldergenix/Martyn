import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { RendererAgent } from "../../../../production/model";
import { CursorIcon, type CursorIconName } from "../../../../production/codex-workspace/CursorIcon";
import { SandMenuContent, SandMenuItem, SandMenuRoot, SandMenuTrigger } from "../../../ui/sand-floating-primitives";
import { GROUP_MAX_MEMBERS, type GroupMemberAgent, type GroupMembersProvider } from "../../agent-info/group-members/model";
import { AgentAvatar } from "./agent-avatar";

type HeaderAvatar = Pick<RendererAgent, "id" | "name" | "avatarDataUrl" | "avatarShape" | "avatarColor">;

export interface ChatHeaderGroupMenuProps {
  readonly children: ReactNode;
  readonly provider: GroupMembersProvider;
  readonly agent: GroupMemberAgent;
  readonly accountGeneration: number;
  readonly avatars: readonly HeaderAvatar[];
  onOpenAgentChat(agentId: string): void;
}

function MemberIdentity({ member, avatars }: { member: GroupMemberAgent; avatars: readonly HeaderAvatar[] }) {
  const avatar = avatars.find((candidate) => candidate.id === member.id);
  return <><AgentAvatar agentId={member.id} name={member.name} dataUrl={avatar?.avatarDataUrl} color={avatar?.avatarColor} shape={avatar?.avatarShape} size="sm" isStatic /><span className="sand-chat-header-menu__name">{member.name}</span></>;
}

export function ChatHeaderGroupMenu({ children, provider, agent, accountGeneration, avatars, onOpenAgentChat }: ChatHeaderGroupMenuProps) {
  const snapshot = useSyncExternalStore(provider.subscribe, provider.getSnapshot, provider.getSnapshot);
  const [open, setOpen] = useState(false);
  const [choosingAgents, setChoosingAgents] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(0);
  const [addingMemberId, setAddingMemberId] = useState<string | null>(null);
  const [addFailed, setAddFailed] = useState(false);
  const actionGeneration = useRef(0);
  const contextMatches = snapshot.group?.id === agent.id && snapshot.accountGeneration === accountGeneration;
  const pending = snapshot.pending != null || addingMemberId != null;

  useEffect(() => {
    provider.setContext(agent, accountGeneration);
  }, [provider, agent, accountGeneration]);

  useEffect(() => {
    actionGeneration.current += 1;
    return () => { actionGeneration.current += 1; };
  }, [provider, agent.id, accountGeneration]);

  useEffect(() => {
    if (!contextMatches) setOpen(false);
  }, [contextMatches]);

  useEffect(() => {
    if (open) setActiveIndex(0);
  }, [open, choosingAgents]);

  const updateOpen = useCallback((next: boolean) => {
    setOpen(next);
    if (!next) setChoosingAgents(false);
  }, []);
  const addMember = (member: GroupMemberAgent) => {
    const current = provider.getSnapshot();
    if (pending || current.group?.id !== agent.id || current.accountGeneration !== accountGeneration || !current.canAdd) return;
    const generation = actionGeneration.current;
    setAddingMemberId(member.id);
    setAddFailed(false);
    const settle = (added: boolean) => {
      const latest = provider.getSnapshot();
      if (generation !== actionGeneration.current || latest.group?.id !== agent.id || latest.accountGeneration !== accountGeneration) return;
      setAddingMemberId(null);
      if (added) {
        setChoosingAgents(false);
        setActiveIndex(null);
      } else setAddFailed(true);
    };
    void provider.addMember(member.id).then(settle, () => settle(false));
  };

  return <SandMenuRoot activeIndex={activeIndex} onActiveIndexChange={setActiveIndex} closeOnSelect={false} focusItemOnOpen open={open} onOpenChange={updateOpen} placement="bottom-start">
    <SandMenuTrigger><button aria-label="View multi-agent members" className="sand-chat-header__identity" type="button" onKeyDown={(event) => { if (event.key === "ArrowDown") { event.preventDefault(); updateOpen(true); } }}>{children}<CursorIcon className="sand-chat-header__identity-chevron" name="chevron-down" size={11} /></button></SandMenuTrigger>
    <SandMenuContent ariaLabel={choosingAgents ? "Add agent" : "Multi-agent members"} className="sand-chat-header-menu">
      {contextMatches ? choosingAgents ? <>
        <SandMenuItem index={0} onSelect={() => { setChoosingAgents(false); setActiveIndex(null); }}><CursorIcon name="chevron-left" size={14} /><span>Back</span></SandMenuItem>
        <div className="sand-chat-header-menu__separator" role="separator" />
        {snapshot.candidates.map((candidate, index) => <SandMenuItem disabled={pending || !snapshot.canAdd} index={index + 1} key={candidate.id} onSelect={() => addMember(candidate)}><MemberIdentity member={candidate} avatars={avatars} />{addingMemberId === candidate.id ? <small>Adding…</small> : null}</SandMenuItem>)}
      </> : <>
        {snapshot.members.map((member, index) => <SandMenuItem index={index} key={member.id} onSelect={() => { updateOpen(false); onOpenAgentChat(member.id); }}><MemberIdentity member={member} avatars={avatars} /></SandMenuItem>)}
        <div className="sand-chat-header-menu__separator" role="separator" />
        <SandMenuItem disabled={pending || !snapshot.canAdd} index={snapshot.members.length} onSelect={() => { setChoosingAgents(true); setAddFailed(false); setActiveIndex(null); }}><CursorIcon name="plus" size={16} /><span>Add</span></SandMenuItem>
        {(snapshot.group?.memberIds.length ?? 0) >= GROUP_MAX_MEMBERS ? <div className="sand-chat-header-menu__hint">{`Up to ${GROUP_MAX_MEMBERS} agents per chat.`}</div> : snapshot.candidates.length === 0 ? <div className="sand-chat-header-menu__hint">Create another agent to add it here.</div> : null}
      </> : <div className="sand-chat-header-menu__hint">Members are unavailable.</div>}
      {addFailed ? <div className="sand-chat-header-menu__error" role="alert">Couldn’t add this agent. Try again.</div> : null}
    </SandMenuContent>
  </SandMenuRoot>;
}

export interface ChatHeaderActionsMenuProps {
  onRename?(): void;
  onTogglePin?(): void;
  readonly isPinned?: boolean;
  onFind?(): void;
  onCopyId?(): void;
  onDuplicate?(): void;
  onSideChat?(): void;
  onSetUnread?(): void;
  readonly hasUnread?: boolean;
  onHide?(): void;
  onDelete?(): void;
  onSettings?(): void;
  readonly mutationDisabled?: boolean;
  onExport?(): void;
  readonly exportDisabled?: boolean;
  onChannels?(): void;
  onAccounts?(): void;
  onApprovals?(): void;
  readonly isChannelsOpen?: boolean;
}

export function ChatHeaderActionsMenu({ onRename, onTogglePin, isPinned, onFind, onCopyId, onDuplicate, onSideChat, onSetUnread, hasUnread, onHide, onDelete, onSettings, mutationDisabled, onExport, exportDisabled, onChannels, onAccounts, onApprovals, isChannelsOpen }: ChatHeaderActionsMenuProps) {
  const trigger = useRef<HTMLButtonElement | null>(null);
  const setTrigger = useCallback((element: HTMLButtonElement | null) => { trigger.current = element; }, []);
  const [open, setOpen] = useState(false);
  type Action = { label: string; icon: CursorIconName; select?: () => void; disabled?: boolean; selected?: boolean; danger?: boolean };
  const rawGroups: Action[][] = [
    [
      { label: "Rename", icon: "pencil", select: onRename, disabled: mutationDisabled },
      { label: isPinned ? "Unpin" : "Pin", icon: isPinned ? "pin-slash" : "pin", select: onTogglePin },
    ],
    [
      { label: "New side chat", icon: "chat", select: onSideChat },
      { label: "Find in chat", icon: "search", select: onFind },
      { label: "Copy chat ID", icon: "copy", select: onCopyId },
      { label: "Duplicate", icon: "copy", select: onDuplicate, disabled: mutationDisabled },
      { label: "Export", icon: "file-text", select: onExport, disabled: exportDisabled },
    ],
    [
      { label: "Agent settings", icon: "settings", select: onSettings },
      { label: "Channels", icon: "chat", select: onChannels, selected: isChannelsOpen },
      { label: "Accounts", icon: "globe", select: onAccounts },
      { label: "Reviews", icon: "shield", select: onApprovals },
    ],
    [
      { label: hasUnread ? "Mark as read" : "Mark as unread", icon: "chat", select: onSetUnread, disabled: mutationDisabled },
      { label: "Hide from sidebar", icon: "archive", select: onHide },
      { label: "Delete", icon: "trash", select: onDelete, disabled: mutationDisabled, danger: true },
    ],
  ];
  const groups = rawGroups.map((group) => group.filter((action) => action.select != null)).filter((group) => group.length > 0);
  const actions = groups.flat();
  const firstEnabled = actions.findIndex((action) => !action.disabled);
  const firstItemIndex = firstEnabled < 0 ? null : firstEnabled;
  const [activeIndex, setActiveIndex] = useState<number | null>(firstItemIndex);
  const updateOpen = useCallback((next: boolean) => { setOpen(next); if (next) setActiveIndex(firstItemIndex); }, [firstItemIndex]);
  let itemIndex = 0;
  return <SandMenuRoot focusItemOnOpen activeIndex={activeIndex} onActiveIndexChange={setActiveIndex} open={open} onOpenChange={updateOpen} placement="bottom-start" offset={1}>
    <SandMenuTrigger><button ref={setTrigger} aria-label="Chat actions" className="sand-chat-header__actions-button" title="Chat actions" type="button" onKeyDown={(event) => { if (event.key === "ArrowDown") { event.preventDefault(); updateOpen(true); } }}><CursorIcon name="more" size={16} /></button></SandMenuTrigger>
    <SandMenuContent ariaLabel="Chat actions" className="sand-chat-header-menu sand-chat-header-menu--actions">
      {groups.map((group, groupIndex) => <div className="sand-chat-header-menu__group" key={groupIndex}>
        {groupIndex > 0 ? <div className="sand-chat-header-menu__separator" role="separator" /> : null}
        {group.map((action) => <SandMenuItem key={action.label} disabled={action.disabled} index={itemIndex++} onSelect={() => { trigger.current?.focus({ preventScroll: true }); action.select?.(); }} role={action.selected === undefined ? "menuitem" : "menuitemcheckbox"} selected={action.selected}><CursorIcon name={action.icon} size={16} /><span data-destructive={action.danger || undefined}>{action.label}</span></SandMenuItem>)}
      </div>)}
    </SandMenuContent>
  </SandMenuRoot>;
}
