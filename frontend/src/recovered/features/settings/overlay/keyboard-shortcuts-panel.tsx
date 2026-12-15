import { useEffect, useRef, useState } from "react";
import { isMacShortcutPlatform, type GlobalShortcutId } from "../../window-chrome/global-keyboard-shortcuts";
import { useComposerPreferences } from "./composer-preferences";
import { applyKeyboardShortcutPreferences, DEFAULT_KEYBOARD_SHORTCUT_ACTIONS, keyboardShortcutConflict, recordedKeyboardShortcut, shortcutLabel, useKeyboardShortcutPreferencesController, type KeyboardShortcutPersistence } from "./keyboard-shortcut-preferences";
import "./keyboard-shortcuts.css";

export interface KeyboardShortcutsSettingsPanelProps {
  readonly persistence: KeyboardShortcutPersistence;
  readonly onCaptureChange?: (active: boolean) => Promise<void>;
}

export function KeyboardShortcutsSettingsPanel({ persistence, onCaptureChange }: KeyboardShortcutsSettingsPanelProps) {
  const { preferences, ready, pending, error, save, reset, retry } = useKeyboardShortcutPreferencesController(persistence);
  const composer = useComposerPreferences();
  const [recordingId, setRecordingId] = useState<GlobalShortcutId | null>(null);
  const [candidate, setCandidate] = useState<string | null>(null);
  const [recordingError, setRecordingError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const captureRef = useRef(onCaptureChange);
  captureRef.current = onCaptureChange;
  const mountedRef = useRef(true);
  const isMac = isMacShortcutPlatform();
  const modifier = isMac ? "⌘" : "Ctrl";
  const shortcuts = applyKeyboardShortcutPreferences(DEFAULT_KEYBOARD_SHORTCUT_ACTIONS, preferences);
  const conflict = recordingId != null && candidate != null ? keyboardShortcutConflict(recordingId, candidate, preferences) : null;
  const close = () => { setRecordingId(null); setCandidate(null); setRecordingError(null); };

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; void captureRef.current?.(false).catch(() => {}); };
  }, []);

  useEffect(() => {
    if (recordingId == null) { triggerRef.current?.focus(); return; }
    inputRef.current?.focus();
    const capture = (event: KeyboardEvent) => {
      // Capture before both React's composer and the document's app shortcuts.
      if (event.key === "Tab") {
        event.preventDefault(); event.stopImmediatePropagation();
        const controls = Array.from(document.querySelectorAll<HTMLElement>(".sand-keyboard-recorder input, .sand-keyboard-recorder button:not(:disabled)"));
        const current = controls.indexOf(document.activeElement as HTMLElement);
        controls[(current + (event.shiftKey ? -1 : 1) + controls.length) % controls.length]?.focus();
        return;
      }
      // Buttons remain keyboard accessible without treating their activation as a chord.
      if (event.target instanceof HTMLElement && event.target.closest(".sand-keyboard-recorder button") && !event.metaKey && !event.ctrlKey && !event.altKey && ["Enter", " "].includes(event.key)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === "Escape") { close(); return; }
      if (["Meta", "Control", "Shift", "Alt"].includes(event.key) || event.repeat) return;
      const chord = recordedKeyboardShortcut(event, isMac);
      setCandidate(chord);
      setRecordingError(chord == null ? `Use ${modifier} with a key, or ${isMac ? "Option" : "Alt"} with an arrow key.` : null);
    };
    const blur = () => close();
    window.addEventListener("keydown", capture, true);
    window.addEventListener("blur", blur);
    // Renew the native lease only while this recorder is mounted and focused.
    const interval = window.setInterval(() => {
      if (document.hasFocus()) void captureRef.current?.(true).catch(() => { setRecordingId(null); setRecordingError("Could not protect native shortcuts. Try recording again."); });
    }, 10_000);
    return () => {
      window.removeEventListener("keydown", capture, true);
      window.removeEventListener("blur", blur);
      window.clearInterval(interval);
      void captureRef.current?.(false).catch(() => {});
    };
  }, [recordingId, isMac, modifier]);

  const start = async (id: GlobalShortcutId, trigger: HTMLButtonElement) => {
    triggerRef.current = trigger;
    setStarting(true);
    setRecordingError(null);
    try {
      if (onCaptureChange == null) throw new Error("Restart Praxa to enable keyboard shortcut recording.");
      await onCaptureChange(true);
      if (!mountedRef.current || !document.hasFocus()) { await onCaptureChange(false); return; }
      setCandidate(null);
      setRecordingId(id);
    } catch (error) { if (mountedRef.current) setRecordingError(error instanceof Error ? error.message : String(error)); }
    finally { if (mountedRef.current) setStarting(false); }
  };

  const sendKeys = composer.enterBehavior === "modifier" ? `${modifier} + Enter` : composer.enterBehavior === "multiline" ? `Enter (single line), ${modifier} + Enter (multiline)` : `Enter or ${modifier} + Enter`;
  return <div className="sand-keyboard-settings">
    <div className="sand-keyboard-settings__intro"><p>Choose a shortcut to record a new combination. Changes apply immediately and are saved on this computer.</p><button type="button" disabled={!ready || pending || starting || recordingId != null || Object.keys(preferences).length === 0} onClick={() => { void reset(); }}>Reset</button></div>
    {error == null ? null : <p className="sand-settings-field-error" role="alert">{error} {!ready ? <button type="button" onClick={() => { void retry(); }}>Retry</button> : null}</p>}
    {recordingError != null && recordingId == null ? <p className="sand-settings-field-error" role="alert">{recordingError}</p> : null}
    <dl>
      <div><dt>Send message<small>Change in General → Composer</small></dt><dd><kbd>{sendKeys}</kbd></dd></div>
      <div><dt>New line in a message</dt><dd><kbd>{composer.enterBehavior === "modifier" ? "Enter or Shift + Enter" : "Shift + Enter"}</kbd></dd></div>
      <div><dt>Cancel voice input or leave composer</dt><dd><kbd>Esc</kbd></dd></div>
      {shortcuts.map(shortcut => <div key={shortcut.id}><dt>{shortcut.id === "sand.newAgent" ? "New bot" : shortcut.id === "sand.openTools" ? "Open plugins" : (shortcut.description ?? shortcut.label)}</dt><dd className="sand-keyboard-settings__actions"><button className="sand-keyboard-settings__binding" disabled={!ready || pending || starting || recordingId != null} type="button" aria-label={`Change shortcut for ${shortcut.description ?? shortcut.label}`} onClick={event => { void start(shortcut.id, event.currentTarget); }}><kbd>{shortcutLabel(shortcut.hotkey, isMac)}</kbd></button><button type="button" disabled={!ready || pending || !shortcut.hotkey || recordingId != null} aria-label={`Unassign shortcut for ${shortcut.description ?? shortcut.label}`} onClick={() => { void save(shortcut.id, null); }}>Unassign</button><button type="button" disabled={!ready || pending || !Object.hasOwn(preferences, shortcut.id) || recordingId != null} aria-label={`Reset shortcut for ${shortcut.description ?? shortcut.label}`} onClick={() => { void save(shortcut.id, undefined); }}>Reset</button></dd></div>)}
    </dl>
    {recordingId == null ? null : <div className="sand-keyboard-recorder-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) close(); }}><section className="sand-keyboard-recorder" role="dialog" aria-modal="true" aria-labelledby="sand-keyboard-recorder-title">
      <h3 id="sand-keyboard-recorder-title">Shortcut for {shortcuts.find(shortcut => shortcut.id === recordingId)?.description ?? shortcuts.find(shortcut => shortcut.id === recordingId)?.label}</h3>
      <p>Press your new combination. Escape cancels.</p>
      <input ref={inputRef} readOnly aria-label="Record keyboard shortcut" aria-describedby="sand-keyboard-recording-feedback" value={candidate == null ? "Press shortcut keys…" : shortcutLabel(candidate, isMac)} />
      <p id="sand-keyboard-recording-feedback" role={conflict != null || recordingError != null ? "alert" : "status"} className={conflict != null || recordingError != null ? "sand-settings-field-error" : undefined}>{conflict ?? recordingError ?? `Use ${modifier} with a key, or ${isMac ? "Option" : "Alt"} with an arrow key. Native and text-editing shortcuts are reserved.`}</p>
      {error == null ? null : <p className="sand-settings-field-error" role="alert">{error}</p>}
      <div className="sand-keyboard-recorder__actions"><button type="button" disabled={pending} onClick={close}>Cancel</button><button className="sand-settings-primary" type="button" disabled={candidate == null || conflict != null || pending} onClick={() => { if (candidate != null) void save(recordingId, candidate).then(saved => { if (saved) close(); }); }}>{pending ? "Saving…" : "Save"}</button></div>
    </section></div>}
  </div>;
}
