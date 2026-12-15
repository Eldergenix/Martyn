import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  DEFAULT_GIT_INSTRUCTIONS, DEFAULT_PERSONALIZATION_SETTINGS, PERSONALIZATION_LIMITS,
  normalizePersonalizationSettings, type GitInstructionSettings, type PersonalMemoryItem,
  type PersonalizationSettings, type ResponsePersonality,
} from "../../../../../../source/shared/personalization";
import { SandButton } from "../../../ui/sand-kit-primitives";
import { SandSelect } from "../../../ui/sand-floating-primitives";
import { SandSwitch, SandTextField, SandTextarea } from "../../../ui/sand-form-primitives";
import { useSettingsDirty } from "./navigation-guard";
import "./personalization.css";

export interface PersonalizationController {
  get(): Promise<PersonalizationSettings>;
  set(value: PersonalizationSettings): Promise<PersonalizationSettings>;
}

export interface PersonalizationSettingsPanelProps { readonly controller?: PersonalizationController }

const PERSONALITIES = [
  { value: "default", label: "Default" },
  { value: "friendly", label: "Friendly" },
  { value: "pragmatic", label: "Pragmatic" },
  { value: "professional", label: "Professional" },
  { value: "candid", label: "Candid" },
  { value: "enthusiastic", label: "Enthusiastic" },
] as const;
const STYLE_DESCRIPTION: Record<ResponsePersonality, string> = {
  default: "Use each agent's natural response style.",
  friendly: "Warm, approachable, and conversational.",
  pragmatic: "Direct, practical, and concise.",
  professional: "Composed, precise, and clear.",
  candid: "Straightforward feedback and honest tradeoffs.",
  enthusiastic: "Upbeat, encouraging, and engaged.",
};
const RESPONSE_DETAILS = [
  { value: "default", label: "Default" },
  { value: "concise", label: "Concise" },
  { value: "detailed", label: "Detailed" },
] as const;
const RESPONSE_FORMATS = [
  { value: "auto", label: "Automatic" },
  { value: "prose", label: "Paragraphs" },
  { value: "bullets", label: "Bullet points" },
] as const;
const COMMIT_STYLES = [
  { value: "default", label: "Follow repository" },
  { value: "conventional", label: "Conventional Commits" },
  { value: "descriptive", label: "Descriptive" },
] as const;

/** All three pages share the same account-scoped store and the existing provider sync. */
function usePersonalizationForm(controller: PersonalizationController | undefined) {
  const generation = useRef(0);
  const [saved, setSaved] = useState<PersonalizationSettings | null>(null);
  const [draft, setDraft] = useState<PersonalizationSettings>(DEFAULT_PERSONALIZATION_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    generation.current += 1;
    let cancelled = false;
    setLoading(true); setPending(false); setError(null); setSaved(null); setStatus("");
    if (controller == null) { setLoading(false); return () => { generation.current += 1; }; }
    void controller.get().then(value => {
      if (cancelled) return;
      const normalized = normalizePersonalizationSettings(value);
      setSaved(normalized); setDraft(normalized);
    }).catch(reason => { if (!cancelled) setError(reason instanceof Error ? reason.message : "Could not load preferences."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; generation.current += 1; };
  }, [controller, reload]);

  const dirty = saved != null && JSON.stringify(draft) !== JSON.stringify(saved);
  useSettingsDirty(dirty);
  const update = (patch: Partial<PersonalizationSettings>) => { setDraft(current => ({ ...current, ...patch })); setStatus(""); setError(null); };
  const save = async () => {
    if (controller == null || pending || saved == null) return;
    if (draft.memory.items.some(item => !item.text.trim())) { setError("Write a fact or delete the empty memory before saving."); return; }
    const saveGeneration = generation.current;
    const isCurrent = () => generation.current === saveGeneration;
    setPending(true); setError(null); setStatus("");
    let submitted: PersonalizationSettings | null = null;
    try {
      // Save only changed fields, preserving preferences saved from another settings page.
      const normalizedDraft = normalizePersonalizationSettings(draft);
      const changes = Object.fromEntries((Object.keys(normalizedDraft) as (keyof PersonalizationSettings)[])
        .filter(key => JSON.stringify(normalizedDraft[key]) !== JSON.stringify(saved[key]))
        .map(key => [key, normalizedDraft[key]]));
      const latest = normalizePersonalizationSettings(await controller.get());
      // The settings surface remounts on account changes. Never send the previous
      // account's draft after an in-flight read completes on a different surface.
      if (!isCurrent()) return;
      submitted = normalizePersonalizationSettings({ ...latest, ...changes });
      const next = normalizePersonalizationSettings(await controller.set(submitted));
      if (!isCurrent()) return;
      setSaved(next); setDraft(next); setStatus("Saved. Your preferences apply from the next message.");
    } catch (reason) {
      if (!isCurrent()) return;
      setError(reason instanceof Error ? reason.message : "Could not save preferences. Your changes are still here.");
      // The existing bridge can report delayed syncing after the local write succeeded.
      try {
        const local = normalizePersonalizationSettings(await controller.get());
        if (!isCurrent()) return;
        if (submitted != null && JSON.stringify(local) === JSON.stringify(submitted)) { setSaved(local); setDraft(local); }
      } catch { /* Keep the draft when the durable state cannot be confirmed. */ }
    }
    finally { if (isCurrent()) setPending(false); }
  };
  return {
    available: controller != null, draft, saved, dirty, loading, pending, error, status, update, save,
    retry: () => setReload(value => value + 1),
    reset: () => { if (saved != null) setDraft(saved); setError(null); setStatus(""); },
  };
}

type PersonalizationFormState = ReturnType<typeof usePersonalizationForm>;
function PersonalizationForm({ state, description, children }: { readonly state: PersonalizationFormState; readonly description: string; readonly children: ReactNode }) {
  if (!state.available) return <p className="sand-personalization__description">These preferences are available in the desktop app.</p>;
  if (state.loading) return <p role="status" className="sand-personalization__description">Loading preferences…</p>;
  if (state.saved == null) return <div className="sand-personalization"><p role="alert">{state.error ?? "Could not load preferences."}</p><SandButton variant="secondary" onClick={state.retry}>Retry</SandButton></div>;
  return <form className="sand-personalization" onSubmit={event => { event.preventDefault(); void state.save(); }}>
    <p className="sand-personalization__description">{description}</p>
    {children}
    {state.error == null ? null : <p className="sand-personalization__error" role="alert">{state.error}</p>}
    <div className="sand-personalization__footer">
      <span role="status" aria-live="polite">{state.status || (state.dirty ? "Unsaved changes" : "")}</span>
      <SandButton type="button" variant="secondary" disabled={!state.dirty || state.pending} onClick={state.reset}>Reset</SandButton>
      <SandButton type="submit" disabled={!state.dirty || state.pending}>{state.pending ? "Saving…" : "Save"}</SandButton>
    </div>
  </form>;
}

function PersonalizationOffNotice({ state }: { readonly state: PersonalizationFormState }) {
  if (state.draft.enabled) return null;
  return <div className="sand-personalization__notice" role="status">
    <span>Personalization is off. You can edit these preferences, but agents will not use them until personalization is enabled.</span>
    <SandButton type="button" disabled={state.pending} onClick={() => state.update({ enabled: true })}>Enable</SandButton>
  </div>;
}

export function PersonalizationSettingsPanel({ controller }: PersonalizationSettingsPanelProps) {
  const id = useId();
  const state = usePersonalizationForm(controller);
  const { draft, pending, update } = state;
  return <PersonalizationForm state={state} description="Choose how agents respond and what they should know about you. Preferences apply to new messages in existing and new chats, including groups. Each agent keeps its own name and profile, and your specific requests take priority.">
    <div className="sand-personalization__row">
      <SandSwitch checked={draft.enabled} disabled={pending} onCheckedChange={enabled => update({ enabled })} label={<span><strong>Enable personalization</strong><small>Use response preferences, saved memories, and Git instructions. Turning this off keeps your settings.</small></span>} />
    </div>
    <fieldset disabled={pending || !draft.enabled} className="sand-personalization__fields">
      <div className="sand-personalization__row">
        <div className="sand-personalization__copy"><label id={`${id}-style-label`}>Base style and tone</label><small>{STYLE_DESCRIPTION[draft.personality]}</small></div>
        <SandSelect ariaLabel="Base style and tone" disabled={pending || !draft.enabled} options={PERSONALITIES} value={draft.personality} onValueChange={personality => update({ personality })} />
      </div>
      <div className="sand-personalization__row">
        <div className="sand-personalization__copy"><span>Response detail</span><small>Choose brief answers or fuller explanations.</small></div>
        <SandSelect ariaLabel="Response detail" disabled={pending || !draft.enabled} options={RESPONSE_DETAILS} value={draft.responseDetail} onValueChange={responseDetail => update({ responseDetail })} />
      </div>
      <div className="sand-personalization__row">
        <div className="sand-personalization__copy"><span>Preferred format</span><small>Agents still follow the format needed for your request.</small></div>
        <SandSelect ariaLabel="Preferred response format" disabled={pending || !draft.enabled} options={RESPONSE_FORMATS} value={draft.responseFormat} onValueChange={responseFormat => update({ responseFormat })} />
      </div>
      <SandTextField id={`${id}-name`} label="What should agents call you?" placeholder="Preferred name" autoComplete="nickname" maxLength={PERSONALIZATION_LIMITS.preferredName} value={draft.preferredName} onChange={event => update({ preferredName: event.target.value })} />
      <SandTextarea id={`${id}-about`} label="More about you" description="Interests, values, or preferences that help agents tailor their responses." placeholder="Share anything you want agents to keep in mind." minRows={3} maxRows={7} maxLength={PERSONALIZATION_LIMITS.aboutYou} value={draft.aboutYou} onChange={event => update({ aboutYou: event.target.value })} />
      <SandTextarea id={`${id}-instructions`} label="Custom instructions" description="For example: explain technical terms or use metric units." placeholder="How would you like agents to respond?" minRows={5} maxRows={12} maxLength={PERSONALIZATION_LIMITS.customInstructions} value={draft.customInstructions} onChange={event => update({ customInstructions: event.target.value })} />
    </fieldset>
  </PersonalizationForm>;
}

export function GitInstructionsSettingsPanel({ controller }: PersonalizationSettingsPanelProps) {
  const id = useId();
  const state = usePersonalizationForm(controller);
  const { draft, pending, update } = state;
  const git = draft.git;
  const updateGit = (patch: Partial<GitInstructionSettings>) => update({ git: { ...git, ...patch } });
  return <PersonalizationForm state={state} description="Set defaults agents use when you ask them to work with Git. These are instructions for authorized work; saving them does not create branches, commits, or pull requests. Repository requirements and your current request take priority.">
    <PersonalizationOffNotice state={state} />
    <div className="sand-personalization__row"><SandSwitch checked={git.enabled} disabled={pending} onCheckedChange={enabled => updateGit({ enabled })} label={<span><strong>Use Git instructions</strong><small>Turn off to keep your preferences without applying them.</small></span>} /></div>
    <fieldset disabled={pending} className="sand-personalization__fields">
      <SandTextField id={`${id}-branch`} label="Branch name prefix" description="Used when an agent is already authorized to create a branch." placeholder="For example: feature/ or your-name/" maxLength={PERSONALIZATION_LIMITS.branchPrefix} value={git.branchPrefix} onChange={event => updateGit({ branchPrefix: event.target.value })} />
      <div className="sand-personalization__row">
        <div className="sand-personalization__copy"><span>Commit-message style</span><small>{git.commitStyle === "conventional" ? "For example: feat: add chat export" : git.commitStyle === "descriptive" ? "For example: Add chat export" : "Use the repository's existing convention."}</small></div>
        <SandSelect ariaLabel="Commit-message style" disabled={pending} options={COMMIT_STYLES} value={git.commitStyle} onValueChange={commitStyle => updateGit({ commitStyle })} />
      </div>
      <SandTextarea id={`${id}-commit`} label="Commit instructions" description="Describe your preferred subject, body, or issue-reference format." placeholder="For example: explain why the change is needed in the commit body." minRows={3} maxRows={7} maxLength={PERSONALIZATION_LIMITS.commitInstructions} value={git.commitInstructions} onChange={event => updateGit({ commitInstructions: event.target.value })} />
      <SandTextarea id={`${id}-pr`} label="Pull request instructions" description="Preferences for pull request titles and descriptions." placeholder="For example: include the problem, solution, and checks performed." minRows={4} maxRows={9} maxLength={PERSONALIZATION_LIMITS.pullRequestInstructions} value={git.pullRequestInstructions} onChange={event => updateGit({ pullRequestInstructions: event.target.value })} />
      <div className="sand-personalization__row"><SandSwitch checked={git.draftPullRequests} disabled={pending} onCheckedChange={draftPullRequests => updateGit({ draftPullRequests })} label={<span><strong>Prefer draft pull requests</strong><small>Applies when you authorize creating a pull request.</small></span>} /></div>
      <div><SandButton type="button" variant="secondary" disabled={pending || JSON.stringify(git) === JSON.stringify(DEFAULT_GIT_INSTRUCTIONS)} onClick={() => update({ git: DEFAULT_GIT_INSTRUCTIONS })}>Reset</SandButton></div>
    </fieldset>
  </PersonalizationForm>;
}

export function MemorySettingsPanel({ controller }: PersonalizationSettingsPanelProps) {
  const id = useId();
  const [newMemoryId, setNewMemoryId] = useState<string | null>(null);
  const state = usePersonalizationForm(controller);
  const { draft, pending, update } = state;
  const memory = draft.memory;
  const updateItem = (itemId: string, patch: Partial<Pick<PersonalMemoryItem, "text" | "enabled">>) => update({ memory: { ...memory, items: memory.items.map(item => item.id === itemId ? { ...item, ...patch } : item) } });
  const addItem = () => {
    const itemId = crypto.randomUUID();
    setNewMemoryId(itemId);
    update({ memory: { ...memory, items: [...memory.items, { id: itemId, text: "", enabled: true }] } });
  };
  return <PersonalizationForm state={state} description="Save facts you want agents to remember across chats. You add and manage every fact here; conversations are not scanned for memories. Saved facts are stored with your local account settings and included in requests to your selected AI provider when enabled.">
    <PersonalizationOffNotice state={state} />
    <div className="sand-personalization__row"><SandSwitch checked={memory.enabled} disabled={pending} onCheckedChange={enabled => update({ memory: { ...memory, enabled } })} label={<span><strong>Use saved memories</strong><small>Turning this off keeps your facts and stops adding them to new requests.</small></span>} /></div>
    <div className="sand-memory__heading">
      <div className="sand-personalization__copy"><strong>Saved facts</strong><small>{memory.items.length} of {PERSONALIZATION_LIMITS.memoryItems} facts · {PERSONALIZATION_LIMITS.memoryText} characters each</small></div>
      <SandButton type="button" disabled={pending || memory.items.length >= PERSONALIZATION_LIMITS.memoryItems} onClick={addItem}>Add</SandButton>
    </div>
    {memory.items.length === 0 ? <div className="sand-memory__empty"><strong>No saved memories</strong><p>Add a fact such as your role, current project, or a preference you want agents to remember.</p></div> : <div className="sand-memory__list">
      {memory.items.map((item, index) => <section className="sand-memory__item" data-enabled={item.enabled} key={item.id} aria-label={`Memory ${index + 1}`}>
        <div className="sand-memory__item-heading">
          <SandSwitch checked={item.enabled} disabled={pending} onCheckedChange={enabled => updateItem(item.id, { enabled })} label={<span>Use this fact</span>} />
          <SandButton type="button" variant="secondary" size="sm" disabled={pending} aria-label={`Delete memory ${index + 1}`} onClick={() => update({ memory: { ...memory, items: memory.items.filter(existing => existing.id !== item.id) } })}>Delete</SandButton>
        </div>
        <SandTextarea id={`${id}-${item.id}`} label={`Fact ${index + 1}`} required autoFocus={newMemoryId === item.id} disabled={pending} placeholder="For example: I am learning Spanish and prefer Latin American examples." minRows={2} maxRows={6} maxLength={PERSONALIZATION_LIMITS.memoryText} value={item.text} onChange={event => updateItem(item.id, { text: event.target.value })} description={`${item.text.length}/${PERSONALIZATION_LIMITS.memoryText} characters${!item.enabled ? " · This fact is paused" : ""}`} />
      </section>)}
    </div>}
    <p className="sand-personalization__description sand-memory__note">Changes take effect after saving, from the next message. Removing a fact stops future use; it does not remove that fact from messages already sent.</p>
  </PersonalizationForm>;
}
