import { useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { GROUP_MAX_MEMBERS } from "../../recovered/features/agent-info/group-members/model";
import { AgentAvatar } from "../../recovered/features/conversation/workspace/agent-avatar";
import { OnboardingCharacter, resolvePersonaColor, resolvePersonaShape } from "../../recovered/features/onboarding/signed-in/character";
import { ORB_PALETTE, resolveOrbColor } from "../../recovered/features/onboarding/signed-in/orb-surface";
import { ONBOARDING_SUGGESTION_CATALOG, suggestionIdentities } from "../../recovered/features/onboarding/signed-in/suggestions";
import { SandFloatingThemeContext, SandSelect } from "../../recovered/ui/sand-floating-primitives";
import { CursorIcon } from "./CursorIcon";
import "./agent-creation.css";

export interface AgentCreationInput {
  kind: "bot" | "group";
  name: string;
  description: string;
  instructions?: string;
  memberIds: string[];
  initialPrompt?: string;
  avatarShape?: string;
  avatarColor?: string;
}

export interface AgentCreationCandidate {
  id: string;
  name: string;
  description?: string;
  avatarDataUrl?: string | null;
  avatarShape?: string | null;
  avatarColor?: string | null;
  isGroup?: boolean;
  isSharedRoom?: boolean;
  isHidden?: boolean;
  raw?: { isSharedRoom?: unknown };
}

export interface AgentCreationDialogProps {
  open: boolean;
  accountGeneration: number;
  candidates: readonly AgentCreationCandidate[];
  initialKind?: AgentCreationInput["kind"];
  onClose(): void;
  /** Persist via the real coordinator; reject to retain the draft and show an error. */
  onCreate(input: AgentCreationInput): Promise<void>;
}

const STARTING_IDEAS = ONBOARDING_SUGGESTION_CATALOG.filter((template) => ["researcher", "prototyper", "chief-of-staff"].includes(template.id));
const TEMPLATE_IDENTITIES = suggestionIdentities(STARTING_IDEAS.map((idea) => ({ templateId: idea.id, name: idea.name, description: [{ kind: "text", text: idea.description }] })));
const TEMPLATE_OPTIONS = STARTING_IDEAS.map((idea, index) => ({
  value: idea.id,
  label: <span className="cw-agent-create__template-value"><AgentAvatar agentId={`template-${idea.id}`} shape={TEMPLATE_IDENTITIES[index].shape} color={TEMPLATE_IDENTITIES[index].color} size="sm" isStatic /><span>{idea.name}</span></span>,
}));

function CandidateAvatar({ candidate }: { candidate: AgentCreationCandidate }) {
  return <AgentAvatar agentId={candidate.id} name={candidate.name} dataUrl={candidate.avatarDataUrl} shape={candidate.avatarShape} color={candidate.avatarColor} size="md" isStatic />;
}

function CreationForm({ candidates, initialKind = "bot", onClose, onCreate }: Omit<AgentCreationDialogProps, "open" | "accountGeneration">) {
  const id = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const avatarRef = useRef<HTMLButtonElement>(null);
  const mountedRef = useRef(false);
  const pendingRef = useRef(false);
  const [kind, setKind] = useState(initialKind);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [instructions, setInstructions] = useState("");
  const [initialPrompt, setInitialPrompt] = useState("");
  const [avatarShape, setAvatarShape] = useState<string>("blob");
  const [avatarColor, setAvatarColor] = useState<string>("blue");
  const [editingAppearance, setEditingAppearance] = useState(false);
  const [templateId, setTemplateId] = useState("");
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const available = useMemo(() => {
    const seen = new Set<string>();
    return candidates.filter((candidate) => {
      if (!candidate.id || seen.has(candidate.id) || candidate.isGroup || candidate.isSharedRoom || candidate.raw?.isSharedRoom === true || candidate.isHidden) return false;
      seen.add(candidate.id);
      return true;
    });
  }, [candidates]);
  // A roster refresh may remove an agent while this dialog is open. Never submit a stale member.
  const selected = available.filter((candidate) => memberIds.includes(candidate.id));
  const search = query.trim().toLocaleLowerCase();
  const visibleCandidates = available.filter((candidate) => `${candidate.name} ${candidate.description ?? ""}`.toLocaleLowerCase().includes(search));
  const canSubmit = name.trim().length > 0 && (kind === "bot" || selected.length >= 2 && selected.length <= GROUP_MAX_MEMBERS);

  useLayoutEffect(() => {
    mountedRef.current = true;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    dialog?.showModal();
    nameRef.current?.focus();
    return () => {
      mountedRef.current = false;
      dialog?.close();
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, []);

  const close = () => {
    if (!pendingRef.current) onClose();
  };
  const changeKind = (next: AgentCreationInput["kind"]) => {
    if (pendingRef.current) return;
    setKind(next);
    setEditingAppearance(false);
    setError(null);
  };
  const toggleMember = (candidateId: string) => {
    if (pendingRef.current) return;
    const current = selected.map((candidate) => candidate.id);
    if (current.includes(candidateId)) setMemberIds(current.filter((memberId) => memberId !== candidateId));
    else if (current.length < GROUP_MAX_MEMBERS) setMemberIds([...current, candidateId]);
    setError(null);
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pendingRef.current || !canSubmit) return;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    try {
      await onCreate({
        kind,
        name: name.trim(),
        description: description.trim(),
        ...(kind === "bot" && instructions.trim() ? { instructions: instructions.trim() } : {}),
        memberIds: kind === "group" ? selected.map((candidate) => candidate.id) : [],
        ...(initialPrompt.trim() ? { initialPrompt: initialPrompt.trim() } : {}),
        ...(kind === "bot" ? { avatarShape, avatarColor } : {}),
      });
      if (mountedRef.current) onClose();
    } catch (failure) {
      if (mountedRef.current) {
        const message = failure instanceof Error ? failure.message.trim() : "";
        setError(message ? message.slice(0, 600) : `Couldn't create this ${kind === "bot" ? "agent" : "group"}. Please try again.`);
      }
    } finally {
      if (mountedRef.current) {
        pendingRef.current = false;
        setPending(false);
      }
    }
  };

  // Original Grok Bot custom creation form: W4n/e5n, immutable renderer line 512.
  // Keep its avatar, Name, Description and paired actions; additional options stay folded.
  return <dialog ref={dialogRef} className="cw-agent-create" aria-labelledby={`${id}-title`} onCancel={(event) => { event.preventDefault(); close(); }}>
    <form onSubmit={submit} aria-busy={pending} onKeyDown={(event) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && !event.nativeEvent.isComposing) {
        event.preventDefault();
        event.currentTarget.requestSubmit();
      }
    }}>
      <header className="cw-agent-create__header">
        <h2 id={`${id}-title`}>{kind === "bot" ? "New agent" : "New group chat"}</h2>
        <button aria-label={kind === "bot" ? "Create a group chat" : "Create a single agent"} type="button" className="cw-agent-create__kind-switch" disabled={pending} onClick={() => changeKind(kind === "bot" ? "group" : "bot")}>{kind === "bot" ? "Group" : "Agent"}</button>
        <button type="button" className="cw-agent-create__close" aria-label="Close creation dialog" disabled={pending} onClick={close}><CursorIcon name="close" size={16} /></button>
      </header>

      <div className="cw-agent-create__body">
        <fieldset className="cw-agent-create__fields" disabled={pending}>
          <legend className="cw-agent-create__sr-only">{kind === "bot" ? "Agent details" : "Group details"}</legend>
          {kind === "bot" ? <div className="cw-agent-create__avatar-row">
            <button ref={avatarRef} type="button" className="cw-agent-create__avatar" aria-label="Edit agent appearance" aria-expanded={editingAppearance} aria-controls={editingAppearance ? `${id}-appearance` : undefined} onClick={() => setEditingAppearance((value) => !value)}>
              <OnboardingCharacter color={resolvePersonaColor(id, avatarColor)} shape={resolvePersonaShape(id, avatarShape)} sizePx={64} state="idle" paused eyesPaused={false} sourceId={`${id}-preview`} />
              <span className="cw-agent-create__avatar-edit"><CursorIcon name="pencil" size={12} /></span>
            </button>
          </div> : null}
          {kind === "bot" && editingAppearance ? <fieldset className="cw-agent-create__appearance" id={`${id}-appearance`}>
            <legend className="cw-agent-create__sr-only">Agent appearance</legend>
            <div className="cw-agent-create__appearance-heading"><span>Appearance</span><button type="button" onClick={() => { setEditingAppearance(false); avatarRef.current?.focus(); }}>Done</button></div>
            <div className="cw-agent-create__shapes" role="group" aria-label="Orb style">{ORB_PALETTE.map((orb) => <button key={orb.id} type="button" aria-label={`${orb.label} orb`} aria-pressed={resolveOrbColor(avatarColor) === orb.id} onClick={() => setAvatarColor(orb.id)}><AgentAvatar agentId={`${id}-orb-${orb.id}`} shape={avatarShape} color={orb.id} size="md" isStatic /></button>)}</div>
          </fieldset> : null}

          <label className="cw-agent-create__field" htmlFor={`${id}-name`}><span>Name</span><input id={`${id}-name`} ref={nameRef} autoComplete="off" spellCheck={false} placeholder={kind === "bot" ? "Name your agent" : "Name your group"} value={name} onChange={(event) => { setName(event.currentTarget.value); setError(null); }} required /></label>
          <label className="cw-agent-create__field" htmlFor={`${id}-description`}><span>Description <small>(Optional)</small></span><textarea className="cw-agent-create__description" id={`${id}-description`} placeholder={kind === "bot" ? "What should this agent help with?" : "What will this group work on?"} value={description} onChange={(event) => setDescription(event.currentTarget.value)} /></label>

          {kind === "group" ? <section className="cw-agent-create__members" aria-labelledby={`${id}-members-title`}>
            <div className="cw-agent-create__members-heading"><h3 id={`${id}-members-title`}>Agents</h3><span aria-live="polite">{selected.length}/{GROUP_MAX_MEMBERS}</span></div>
            <p id={`${id}-members-help`}>Choose 2–{GROUP_MAX_MEMBERS} agents.</p>
            <label className="cw-agent-create__search"><CursorIcon name="search" size={14} /><input type="search" placeholder="Search agents" aria-label="Search agents" value={query} onChange={(event) => setQuery(event.currentTarget.value)} /></label>
            <div className="cw-agent-create__candidate-list" role="group" aria-labelledby={`${id}-members-title`} aria-describedby={`${id}-members-help`}>
              {visibleCandidates.map((candidate) => {
                const checked = selected.some((member) => member.id === candidate.id);
                return <label className={`cw-agent-create__candidate${checked ? " is-selected" : ""}`} key={candidate.id}>
                  <CandidateAvatar candidate={candidate} /><span><strong>{candidate.name}</strong>{candidate.description?.trim() ? <small>{candidate.description}</small> : null}</span>
                  <input type="checkbox" aria-label={candidate.name} checked={checked} disabled={pending || !checked && selected.length >= GROUP_MAX_MEMBERS} onChange={() => toggleMember(candidate.id)} />
                </label>;
              })}
              {!visibleCandidates.length ? <p className="cw-agent-create__empty">{search ? "No agents found." : "No agents yet."}</p> : null}
            </div>
            {available.length < 2 ? <button className="cw-agent-create__text-button" aria-label="Create an agent" type="button" onClick={() => changeKind("bot")}>Create</button> : null}
            {selected.length === GROUP_MAX_MEMBERS ? <p className="cw-agent-create__limit" role="status">Deselect an agent to add someone else.</p> : null}
          </section> : null}

          <details className="cw-agent-create__options">
            <summary><CursorIcon name="chevron-right" size={12} />More options</summary>
            <div className="cw-agent-create__option-fields">
              {kind === "bot" ? <>
                <div className="cw-agent-create__field"><span>Template</span><SandFloatingThemeContext.Provider value="cursor-settings"><SandSelect
                  ariaLabel="Template"
                  className="cw-agent-create__template-trigger"
                  disabled={pending}
                  matchAnchorWidth
                  options={TEMPLATE_OPTIONS}
                  placeholder="Choose a template…"
                  portalContainerRef={dialogRef}
                  value={templateId}
                  onValueChange={(value) => {
                    const index = STARTING_IDEAS.findIndex((idea) => idea.id === value);
                    const idea = STARTING_IDEAS[index];
                    if (!idea) return;
                    setTemplateId(value); setName(idea.name); setDescription(idea.description);
                    setAvatarShape(TEMPLATE_IDENTITIES[index].shape); setAvatarColor(TEMPLATE_IDENTITIES[index].color); setError(null);
                  }}
                /></SandFloatingThemeContext.Provider></div>
                <label className="cw-agent-create__field" htmlFor={`${id}-instructions`}><span>Instructions <small>(Optional)</small></span><textarea id={`${id}-instructions`} rows={4} placeholder="How should this agent work?" value={instructions} onChange={(event) => setInstructions(event.currentTarget.value)} /></label>
              </> : null}
              <label className="cw-agent-create__field" htmlFor={`${id}-prompt`}><span>First message <small>(Optional)</small></span><textarea id={`${id}-prompt`} rows={3} placeholder="Start with a task or a message" value={initialPrompt} onChange={(event) => setInitialPrompt(event.currentTarget.value)} aria-describedby={`${id}-prompt-help`} /><small id={`${id}-prompt-help`}>Sent after {kind === "bot" ? "account setup" : "the group is created"}.</small></label>
            </div>
          </details>
        </fieldset>
      </div>

      <footer className="cw-agent-create__footer">
        {error ? <p className="cw-agent-create__error" role="alert">{error}</p> : null}
        <div className="cw-agent-create__actions"><button type="button" disabled={pending} onClick={close}>Cancel</button><button className="cw-agent-create__submit" type="submit" disabled={pending || !canSubmit}>{pending ? "Creating…" : "Create"}</button></div>
      </footer>
    </form>
  </dialog>;
}

/** Account-keyed state also drops drafts and ignores late completions after an account switch. */
export function AgentCreationDialog({ open, accountGeneration, ...props }: AgentCreationDialogProps) {
  if (!open) return null;
  return createPortal(<CreationForm key={accountGeneration} {...props} />, document.body);
}
