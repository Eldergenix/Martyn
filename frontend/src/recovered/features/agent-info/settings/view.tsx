import { ThemeTab, ThemeTabs } from "../../../ui/theme-tabs";
import { useEffect, useId, useRef, useState, type ChangeEvent, type KeyboardEvent, type ReactNode } from "react";
import type { AgentSettingsController, AgentSettingsProfile } from "./model";
import type { NativeNotificationsSwitchBridge } from "../../../../../../source/shared/native-notifications-switch.js";
import { NotificationsSwitch } from "./NotificationsSwitch";
import "./view.css";

// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=2766045 (Agent Settings view)
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=2768678 (notification copy)

interface EditableFieldProps {
  ariaLabel: string;
  initialValue?: string;
  isMultiline?: boolean;
  isRequired?: boolean;
  placeholder: string;
  onCommit(value: string): void;
}

function EditableField({ ariaLabel, initialValue = "", isMultiline = false, isRequired = false, placeholder, onCommit }: EditableFieldProps) {
  const [draft, setDraft] = useState(initialValue);
  const [focused, setFocused] = useState(false);
  useEffect(() => { if (!focused) setDraft(initialValue); }, [focused, initialValue]);
  const commit = () => {
    setFocused(false);
    const normalized = draft.trim();
    if (normalized === initialValue || (normalized.length === 0 && isRequired)) { setDraft(initialValue); return; }
    onCommit(normalized);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setDraft(initialValue); setFocused(false); event.currentTarget.blur(); }
    else if (!isMultiline && event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); }
  };
  const props = {
    "aria-label": ariaLabel,
    onBlur: commit,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft(event.currentTarget.value),
    onFocus: () => setFocused(true),
    onKeyDown,
    placeholder,
    spellCheck: false,
    value: draft
  };
  return isMultiline ? <textarea {...props} /> : <input {...props} type="text" />;
}

export interface AgentSettingsPanelProps {
  controller: AgentSettingsController;
  learningPanel?: ReactNode;
  nativeNotificationsSwitch?: NativeNotificationsSwitchBridge;
}

export function AgentSettingsPanel({ controller, learningPanel, nativeNotificationsSwitch }: AgentSettingsPanelProps) {
  const snapshot = useControllerSnapshot(controller);
  const { agent, pending, error } = snapshot;
  const notificationsLabelId = useId();
  const tabsId = useId();
  const [tab, setTab] = useState<"profile" | "learning">("profile");
  const profileTabRef = useRef<HTMLButtonElement>(null);
  const learningTabRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { setTab("profile"); }, [agent.id]);
  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "Home" ? "profile" : event.key === "End" ? "learning" : tab === "profile" ? "learning" : "profile";
    setTab(next);
    (next === "profile" ? profileTabRef : learningTabRef).current?.focus();
  };
  const commit = (field: "name" | "title" | "description", value: string) => {
    const profile: AgentSettingsProfile = { ...profileFor(agent), [field]: value };
    void controller.updateProfile(profile).catch(() => {});
  };
  return <section aria-label="Agent settings" className="sand-agent-settings" data-agent-id={agent.id} data-pending={pending ?? undefined}>
    {learningPanel == null ? null : <ThemeTabs aria-label="Agent details" className="sand-agent-settings__tabs" role="tablist">
      <ThemeTab aria-controls={`${tabsId}-profile`} aria-selected={tab === "profile"} id={`${tabsId}-profile-tab`} onClick={() => setTab("profile")} onKeyDown={onTabKeyDown} ref={profileTabRef} role="tab" tabIndex={tab === "profile" ? 0 : -1} type="button">Profile</ThemeTab>
      <ThemeTab aria-controls={`${tabsId}-learning`} aria-selected={tab === "learning"} id={`${tabsId}-learning-tab`} onClick={() => setTab("learning")} onKeyDown={onTabKeyDown} ref={learningTabRef} role="tab" tabIndex={tab === "learning" ? 0 : -1} type="button">Learning</ThemeTab>
    </ThemeTabs>}
    <div aria-labelledby={learningPanel == null ? undefined : `${tabsId}-profile-tab`} className="sand-agent-settings__profile" hidden={learningPanel != null && tab !== "profile"} id={`${tabsId}-profile`} role={learningPanel == null ? undefined : "tabpanel"}>
    <div className="sand-info-pane__section-content">
      <div className="sand-info-pane__section-heading">Name</div><EditableField ariaLabel="Agent name" initialValue={agent.name} isRequired onCommit={(value) => commit("name", value)} placeholder="Bob" />
      {!agent.isGroup && agent.title !== undefined ? <><div className="sand-info-pane__section-heading">Title</div><EditableField ariaLabel="Agent title" initialValue={agent.title} onCommit={(value) => commit("title", value)} placeholder="Describe what your agent does" /></> : null}
      <div className="sand-info-pane__section-heading">Description</div><EditableField ariaLabel="Agent description" initialValue={agent.description} isMultiline onCommit={(value) => commit("description", value)} placeholder="What this agent is for" />
    </div>
    {agent.isGroup ? null : <div className="sand-agent-settings__card">
      <div className="sand-agent-settings__row">
        <span className="sand-agent-settings__text"><span id={notificationsLabelId}>Notifications</span><small>Get notified when this agent finishes or needs input</small></span>
        <NotificationsSwitch checked={agent.notifyOnUpdatesEnabled} disabled={pending != null} key={agent.id} labelId={notificationsLabelId} nativeBridge={nativeNotificationsSwitch} onChange={(enabled) => controller.setNotifications(enabled)} />
      </div>
    </div>}
    {error == null ? null : <div aria-live="polite" role="status">{error instanceof Error ? error.message : String(error)}</div>}
    </div>
    {learningPanel == null ? null : <div aria-labelledby={`${tabsId}-learning-tab`} hidden={tab !== "learning"} id={`${tabsId}-learning`} role="tabpanel">{tab === "learning" ? learningPanel : null}</div>}
  </section>;
}

function profileFor(agent: AgentSettingsPanelProps["controller"] extends { getSnapshot(): { agent: infer T } } ? T : never): AgentSettingsProfile {
  const candidate = agent as { name: string; title?: string; description: string };
  return { name: candidate.name, ...(candidate.title === undefined ? {} : { title: candidate.title }), description: candidate.description };
}

function useControllerSnapshot(controller: AgentSettingsController) {
  const [snapshot, setSnapshot] = useState(controller.getSnapshot);
  useEffect(() => controller.subscribe(() => setSnapshot(controller.getSnapshot())), [controller]);
  return snapshot;
}
