import { useId, useRef, useState } from "react";
import type { StudioAsset, StudioModel } from "../../../../source/shared/content-studio";
import { CursorIcon } from "./CursorIcon";
import { StudioAssetPreview } from "./StudioMedia";
import { StudioPickerDialog } from "./StudioReferencePicker";
import { balanceStudioShots, composeStudioShotPlan, MAX_STUDIO_SHOTS, readStudioShotPlan, type StudioShot } from "./studio-visual-direction";
import "./studio-prompt-editor.css";

export interface StudioPromptReference { asset: StudioAsset; label: string; cue: string }
interface Props {
  prompt: string;
  limit: number;
  label: string;
  model: StudioModel;
  duration: number | null;
  disabled: boolean;
  references: StudioPromptReference[];
  campaignBrief?: string;
  onApply(prompt: string): void;
}
interface EditorState { text: string; shots: StudioShot[]; planning: boolean }
const shot = (seconds: number): StudioShot => ({ id: crypto.randomUUID(), seconds, direction: "" });

function PromptEditorDialog({ prompt, limit, label, model, duration, disabled, references, campaignBrief, onApply, onClose }: Props & { onClose(): void }) {
  const [opening] = useState(prompt);
  const [history, setHistory] = useState<EditorState[]>(() => {
    const parsed = model.family === "video" ? readStudioShotPlan(prompt) : null;
    return [{ text: parsed?.shots.length ? parsed.basePrompt : prompt, shots: parsed?.shots ?? [], planning: Boolean(parsed?.shots.length) }];
  });
  const [position, setPosition] = useState(0);
  const [discarding, setDiscarding] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const fieldId = useId();
  const state = history[position];
  const plan = composeStudioShotPlan(state.text, state.shots, duration ?? 0, limit);
  const output = state.planning ? plan.prompt : state.text;
  const errors = state.planning ? plan.errors : output.length > limit ? [`Shorten the prompt by ${output.length - limit} characters before applying.`] : [];
  const changed = output !== opening;
  const conflict = prompt !== opening;
  const canPlan = model.family === "video" && duration != null && duration > 0;
  const commit = (next: EditorState) => {
    if (disabled || JSON.stringify(next) === JSON.stringify(state)) return;
    const values = [...history.slice(0, position + 1), next].slice(-50);
    setHistory(values); setPosition(values.length - 1); setCopied(false); setDiscarding(false);
  };
  const requestClose = () => { if (changed) setDiscarding(true); else onClose(); };
  const togglePlanning = () => {
    if (!canPlan || disabled) return;
    // Turning planning off keeps its complete, editable wording in the main editor.
    if (state.planning) commit({ text: output, shots: state.shots, planning: false });
    else {
      const parsed = readStudioShotPlan(state.text);
      const shots = parsed.shots.length ? parsed.shots : balanceStudioShots([shot(1), ...(duration! > 1 ? [shot(1)] : [])], duration!);
      commit({ text: parsed.basePrompt, shots, planning: true });
    }
  };
  const updateShot = (id: string, patch: Partial<StudioShot>) => commit({ ...state, shots: state.shots.map(value => value.id === id ? { ...value, ...patch } : value) });
  const moveShot = (index: number, delta: number) => {
    const next = [...state.shots], target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    commit({ ...state, shots: next });
  };
  const insertReference = (cue: string) => {
    const start = editor.current?.selectionStart ?? state.text.length, end = editor.current?.selectionEnd ?? start;
    const before = state.text.slice(0, start), after = state.text.slice(end);
    const added = `${before && !/\s$/.test(before) ? " " : ""}${cue}${after && !/^\s/.test(after) ? " " : ""}`;
    commit({ ...state, text: `${before}${added}${after}` });
    editor.current?.focus();
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(output); setCopied(true); setCopyError(false); }
    catch { setCopyError(true); }
  };
  return <StudioPickerDialog title="Prompt workspace" description="Give your idea room. Refine the brief and review the complete direction before applying it." className="cw-studio-prompt-dialog" onClose={requestClose}>
    <div className="cw-studio-prompt-toolbar"><div><span>{model.label}</span>{duration != null && <small>{duration}s</small>}<small>{references.length} {references.length === 1 ? "reference" : "references"}</small></div><div><button type="button" className="cw-studio-text-button" disabled={disabled || position === 0} onClick={() => { setPosition(position - 1); setCopied(false); }}><CursorIcon name="arrow-left" size={12} />Undo</button><button type="button" className="cw-studio-text-button" disabled={disabled || position >= history.length - 1} onClick={() => { setPosition(position + 1); setCopied(false); }}>Redo<CursorIcon name="arrow-right" size={12} /></button><button type="button" className="cw-studio-text-button" onClick={() => void copy()}><CursorIcon name={copied ? "check" : "copy"} size={12} />{copied ? "Copied" : "Copy"}</button></div></div>
    <div className="cw-studio-prompt-layout">
      <div className="cw-studio-prompt-writing">
        <label className="cw-studio-prompt-large" htmlFor={fieldId}><span>{state.planning ? "Scene, subject & continuity" : label}<small>{state.planning ? "Shared direction for the whole video" : "Your words are sent to Higgsfield"}</small></span><textarea ref={editor} id={fieldId} value={state.text} disabled={disabled} autoFocus spellCheck rows={state.planning ? 5 : 14} placeholder={model.family === "influencer" ? "Describe the character’s appearance, personality, and styling…" : "Describe the subject, scene and the details that matter…"} onChange={event => commit({ ...state, text: event.target.value })} /></label>
        {canPlan && <section className="cw-studio-shot-planner"><div className="cw-studio-shot-heading"><div><h3>Scene sequence</h3><p>Break a video into clear, timed moments.</p></div><button type="button" className="cw-data-button" aria-pressed={state.planning} disabled={disabled} onClick={togglePlanning}><CursorIcon name={state.planning ? "check" : "plus"} size={12} />{state.planning ? "Plain" : "Plan"}</button></div>
          {state.planning && <><div className="cw-studio-shot-timeline" aria-label={`Scene timing, ${plan.total} of ${duration} seconds`}>{state.shots.map((value, index) => <span key={value.id} style={{ flex: Math.max(1, value.seconds) }}><strong>{String(index + 1).padStart(2, "0")}</strong><small>{value.seconds}s</small></span>)}</div><div className="cw-studio-shot-budget"><span>{plan.total} / {duration}s planned</span><button type="button" className="cw-studio-text-button" disabled={disabled} onClick={() => commit({ ...state, shots: balanceStudioShots(state.shots, duration!) })}>Balance</button></div><ol className="cw-studio-shot-list">{state.shots.map((value, index) => {
            const start = state.shots.slice(0, index).reduce((sum, item) => sum + item.seconds, 0);
            return <li key={value.id}><div className="cw-studio-shot-number">{String(index + 1).padStart(2, "0")}</div><div className="cw-studio-shot-fields"><div><strong>Scene {index + 1}</strong><span>{start}–{start + value.seconds}s</span><label><span className="cw-studio-calendar-sr-only">Scene {index + 1} duration in seconds</span><input type="number" min={1} max={duration!} step={1} value={value.seconds || ""} disabled={disabled} onChange={event => updateShot(value.id, { seconds: Number(event.target.value) })} /><small>sec</small></label><button type="button" className="cw-data-icon-button" aria-label={`Move scene ${index + 1} earlier`} disabled={disabled || index === 0} onClick={() => moveShot(index, -1)}><CursorIcon name="chevron-up" size={12} /></button><button type="button" className="cw-data-icon-button" aria-label={`Move scene ${index + 1} later`} disabled={disabled || index === state.shots.length - 1} onClick={() => moveShot(index, 1)}><CursorIcon name="chevron-down" size={12} /></button><button type="button" className="cw-data-icon-button" aria-label={`Remove scene ${index + 1}`} disabled={disabled || state.shots.length <= 1} onClick={() => commit({ ...state, shots: balanceStudioShots(state.shots.filter(item => item.id !== value.id), duration!) })}><CursorIcon name="close" size={12} /></button></div><textarea aria-label={`Scene ${index + 1} direction`} rows={2} maxLength={1500} disabled={disabled} placeholder={index === 0 ? "Establish the subject and opening action…" : index === state.shots.length - 1 ? "Resolve the movement and hold the final composition…" : "Describe the next action and how the camera follows…"} value={value.direction} onChange={event => updateShot(value.id, { direction: event.target.value })} /></div></li>;
          })}</ol><button type="button" className="cw-studio-text-button" disabled={disabled || state.shots.length >= Math.min(MAX_STUDIO_SHOTS, duration!)} onClick={() => commit({ ...state, shots: balanceStudioShots([...state.shots, shot(1)], duration!) })}><CursorIcon name="plus" size={12} />Add<small>{state.shots.length} / {Math.min(MAX_STUDIO_SHOTS, duration!)}</small></button><p className="cw-studio-shot-help">Timings become prompt guidance for one generation. Exact cuts and timing depend on the model.</p></>}
        </section>}
      </div>
      <aside className="cw-studio-prompt-companion">
        <section><h3>Creative notes</h3><p>{model.family === "video-edit" ? "Describe what should change and what should stay consistent with the source video." : model.family === "influencer" ? "Separate identity, appearance and wardrobe. Use reference images for the details that must carry through." : "Start with the subject and action, then add setting, camera and light. Call out details that must stay consistent."}</p><dl><div><dt>Subject</dt><dd>Who or what should lead the frame?</dd></div><div><dt>Continuity</dt><dd>Which identity, product details or colors must remain?</dd></div><div><dt>Finish</dt><dd>Describe the final composition and space for your message.</dd></div></dl></section>
        {references.length > 0 && <section><h3>Reference cues</h3><p>Insert a reference description at your cursor.</p><div className="cw-studio-prompt-reference-cues">{references.map(item => <button type="button" key={`${item.label}-${item.asset.id}`} disabled={disabled} onClick={() => insertReference(item.cue)}><span><StudioAssetPreview asset={item.asset} /></span><span><strong>{item.label}</strong><small>{item.asset.name}</small></span><CursorIcon name="plus" size={12} /></button>)}</div></section>}
        {campaignBrief && <section><h3>Campaign brief</h3><p className="cw-studio-prompt-brand">{campaignBrief}</p><small>Included separately with your generation.</small></section>}
        <section className="cw-studio-prompt-final"><div><h3>Complete prompt</h3><small data-invalid={output.length > limit}>{output.length.toLocaleString()} / {limit.toLocaleString()}</small></div><textarea aria-label="Complete generation prompt" readOnly rows={8} value={output} /><p>{state.planning ? "The scene plan is appended to the shared brief." : "Review the exact wording, including any visual direction."}</p></section>
      </aside>
    </div>
    {copyError && <p className="cw-studio-prompt-notice" role="alert">Clipboard unavailable. Select and copy the complete prompt above.</p>}
    {conflict && <p className="cw-studio-prompt-notice" role="alert">The main editor changed while this workspace was open. Copy your work, then reopen the workspace to continue.</p>}
    {errors.length > 0 && <div className="cw-studio-prompt-notice" role="status">{errors.map(error => <p key={error}>{error}</p>)}</div>}
    {discarding && <div className="cw-studio-prompt-notice cw-studio-prompt-discard" role="alert"><span>You have unapplied edits in this workspace.</span><div><button type="button" className="cw-data-button" autoFocus onClick={() => setDiscarding(false)}>Keep</button><button type="button" className="cw-data-button" onClick={onClose}>Discard</button></div></div>}
    <footer><span>{changed ? "Unapplied changes" : "Matches your current prompt"} · Applying does not generate media.</span><div><button type="button" className="cw-data-button" disabled={discarding} onClick={requestClose}>Cancel</button><button type="button" className="cw-data-button cw-data-button--primary" disabled={disabled || discarding || conflict || !changed || errors.length > 0} onClick={() => { if (!disabled && !discarding && !conflict && changed && !errors.length) { onApply(output); onClose(); } }}>Apply<CursorIcon name="arrow-right" size={13} /></button></div></footer>
  </StudioPickerDialog>;
}

export function StudioPromptEditor(props: Props) {
  const [open, setOpen] = useState(false);
  return <><button type="button" className="cw-studio-text-button" aria-haspopup="dialog" disabled={props.disabled} onClick={() => setOpen(true)}><CursorIcon name="edit" size={12} />Expand</button>{open && <PromptEditorDialog {...props} onClose={() => setOpen(false)} />}</>;
}
