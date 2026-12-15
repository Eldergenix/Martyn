import { SandSelect } from "../../../ui/sand-floating-primitives";
import { SandSwitch } from "../../../ui/sand-form-primitives";
import { useComposerPreferencesController, type ComposerEnterBehavior, type ComposerPreferencesPersistence } from "./composer-preferences";
import "./composer-preferences.css";

const isMacPlatform = () => typeof navigator !== "undefined" && /mac/i.test(navigator.platform);

export function ComposerPreferencesSettingsPanel({ persistence }: { readonly persistence: ComposerPreferencesPersistence }) {
  const { preferences, pending, ready, error, update, retry } = useComposerPreferencesController(persistence);
  const modifier = isMacPlatform() ? "⌘" : "Ctrl";
  return <section className="sand-composer-preferences">
    <h3>Composer</h3>
    <label className="sand-settings-row">
      <span className="sand-settings-copy"><strong>Send messages with</strong><small>Choose when Enter sends a message or inserts a new line. Shift + Enter always adds a new line.</small></span>
      <SandSelect<ComposerEnterBehavior> ariaLabel="Send messages with" className="ui-select-trigger" disabled={!ready || pending} onValueChange={enterBehavior => { void update({ enterBehavior }); }} options={[
        { value: "enter", label: "Enter" },
        { value: "multiline", label: `${modifier} + Enter for multiline prompts` },
        { value: "modifier", label: `${modifier} + Enter always` },
      ]} placement="bottom-end" value={preferences.enterBehavior} />
    </label>
    <div className="sand-settings-row"><SandSwitch checked={preferences.plainText} disabled={!ready || pending} label={<span className="sand-settings-copy"><strong>Plain text composer</strong><small>Keep code, Markdown, and links as literal text while writing messages. Attached context remains available.</small></span>} onCheckedChange={plainText => { void update({ plainText }); }} /></div>
    <div className="sand-settings-row"><SandSwitch checked={preferences.spellcheck} disabled={!ready || pending} label={<span className="sand-settings-copy"><strong>Check spelling</strong><small>Use the system spellchecker while writing messages.</small></span>} onCheckedChange={spellcheck => { void update({ spellcheck }); }} /></div>
    {error == null ? null : <p className="sand-settings-field-error" role="alert">{error} <button type="button" disabled={pending} onClick={() => { void retry(); }}>Retry</button></p>}
  </section>;
}

export { KeyboardShortcutsSettingsPanel } from "./keyboard-shortcuts-panel";
