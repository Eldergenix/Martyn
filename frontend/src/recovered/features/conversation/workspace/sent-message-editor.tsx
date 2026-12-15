import { getSchema } from "@tiptap/core";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useComposerPreferences } from "../../settings/overlay/composer-preferences";
import { SandSpinner } from "../../../ui/sand-status-primitives";
import { PromptRichTextEditor, createPromptEditorExtensions, promptEditorContent, type PromptEditorChange, type PromptEditorControls, type PromptEditorProviders } from "./rich-text-editor";
import "./sent-message-editor.css";
import type { ResolveContextReferenceNavigation } from "./context-reference-model";

export interface SentMessageDraft {
  readonly text: string;
  readonly richText?: string;
}

export interface SentMessageEditorProps {
  /** Exact message/revision identity; a different owner starts a fresh edit. */
  readonly ownerKey: string;
  readonly initialText: string;
  readonly initialRichText?: string;
  readonly providers?: PromptEditorProviders;
  readonly disabled?: boolean;
  onOpenExternal?(href: string): void | Promise<void>;
  readonly resolveContextReferenceNavigation?: ResolveContextReferenceNavigation;
  onSubmit(draft: SentMessageDraft): Promise<void>;
  onCancel(): void;
}

const schemas = new Map<boolean, ReturnType<typeof getSchema>>();
function editorSchema(plainText: boolean) {
  let schema = schemas.get(plainText);
  if (schema == null) {
    schema = getSchema(createPromptEditorExtensions("Edit message", undefined, plainText));
    schemas.set(plainText, schema);
  }
  return schema;
}

function preservesSource(source: unknown, restored: unknown): boolean {
  if (Array.isArray(source)) return Array.isArray(restored) && source.length === restored.length
    && source.every((value, index) => preservesSource(value, restored[index]));
  if (source == null || typeof source !== "object") return Object.is(source, restored);
  if (restored == null || typeof restored !== "object" || Array.isArray(restored)) return false;
  const record = restored as Record<string, unknown>;
  return Object.entries(source).every(([key, value]) => {
    // ProseMirror omits empty content/marks arrays in its JSON representation.
    if ((key === "content" || key === "marks") && Array.isArray(value) && value.length === 0 && record[key] == null) return true;
    return Object.hasOwn(record, key) && preservesSource(value, record[key]);
  });
}

/** Never offer an editor that would discard saved structure or source identity. */
export function canEditSentMessageDraft(text: string, richText?: string, plainText = false): boolean {
  if (richText == null || richText.length === 0) return true;
  try {
    const source: unknown = JSON.parse(richText);
    if (source == null || typeof source !== "object" || Array.isArray(source) || (source as { type?: unknown }).type !== "doc") return false;
    const restored = editorSchema(plainText).nodeFromJSON(promptEditorContent(text, richText, plainText));
    restored.check();
    return preservesSource(source, restored.toJSON());
  } catch { return false; }
}

function hasDraftContent(draft: SentMessageDraft): boolean {
  if (!draft.richText) return draft.text.trim().length > 0;
  try {
    const hasContent = (node: { type?: unknown; text?: unknown; content?: unknown }): boolean => {
      if (node.type === "text") return typeof node.text === "string" && node.text.trim().length > 0;
      if (["mention", "contextReference", "workflowReference", "prReference"].includes(String(node.type))) return true;
      return Array.isArray(node.content) && node.content.some(hasContent);
    };
    return hasContent(JSON.parse(draft.richText));
  } catch { return false; }
}

/** Parent owns the real edit operation and closes the form after acceptance. */
export function SentMessageEditor(props: SentMessageEditorProps) {
  return <SentMessageEditorSession key={props.ownerKey} {...props} />;
}

function SentMessageEditorSession({ ownerKey, initialText, initialRichText, providers, onOpenExternal, resolveContextReferenceNavigation, disabled = false, onSubmit, onCancel }: SentMessageEditorProps) {
  const preferences = useComposerPreferences();
  const [draft, setDraft] = useState<SentMessageDraft>(() => ({ text: initialText, ...(initialRichText === undefined ? {} : { richText: initialRichText }) }));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const mounted = useRef(false);
  const flight = useRef<object | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const supported = useMemo(() => canEditSentMessageDraft(draft.text, draft.richText, preferences.plainText), [draft, preferences.plainText]);
  const current = useRef({ disabled, supported, plainText: preferences.plainText, onSubmit, onCancel });
  current.current = { disabled, supported, plainText: preferences.plainText, onSubmit, onCancel };

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; flight.current = null; };
  }, []);

  const cancel = useCallback(() => {
    if (mounted.current && form.current?.isConnected && flight.current == null) current.current.onCancel();
  }, []);

  const submit = useCallback(async () => {
    const state = current.current;
    const value = draftRef.current;
    if (!mounted.current || !form.current?.isConnected || flight.current != null || state.disabled || !state.supported
      || !canEditSentMessageDraft(value.text, value.richText, state.plainText) || !hasDraftContent(value)) return;
    // Acquire synchronously: Enter and form-submit can arrive before a render.
    const operation = {};
    flight.current = operation;
    setPending(true);
    setError(null);
    try {
      await state.onSubmit(Object.freeze({ ...value }));
    } catch (cause) {
      if (mounted.current && flight.current === operation) setError(cause instanceof Error && cause.message
        ? cause.message : "Could not send the edited message. Try again.");
    } finally {
      if (mounted.current && flight.current === operation) {
        flight.current = null;
        setPending(false);
      }
    }
  }, []);

  const change = useCallback((value: PromptEditorChange) => {
    if (!mounted.current || !form.current?.isConnected || flight.current != null || current.current.disabled || !current.current.supported) return;
    const next = { text: value.prompt, ...(value.richText === undefined ? {} : { richText: value.richText }) };
    draftRef.current = next;
    setDraft(next);
    setError(null);
  }, []);

  const ready = useCallback((controls: PromptEditorControls | null) => {
    if (controls != null && mounted.current && form.current?.isConnected && !current.current.disabled && current.current.supported && flight.current == null) controls.focus();
  }, []);

  const pasteFiles = useCallback(() => {
    if (mounted.current && form.current?.isConnected && flight.current == null && !current.current.disabled) setError("Attachments cannot be changed while editing this message.");
  }, []);

  const canSubmit = !disabled && !pending && supported && hasDraftContent(draft);
  const unsupportedReason = supported ? null : preferences.plainText
    && canEditSentMessageDraft(draft.text, draft.richText, false)
    ? "Turn off Plain Text to edit this message without changing its formatting."
    : "This message includes formatting that cannot be edited here.";

  return <form className="cw-sent-message-editor" aria-label="Edit message" aria-busy={pending || undefined} ref={form}
    onSubmit={event => { event.preventDefault(); void submit(); }}
    onKeyDown={event => {
      if (event.key === "Escape" && !event.defaultPrevented && !event.nativeEvent.isComposing) {
        event.preventDefault();
        cancel();
      }
    }}>
    <div className="cw-sent-message-editor__input">
      {supported ? <PromptRichTextEditor prompt={draft.text} richText={draft.richText} scopeKey={ownerKey}
        ariaLabel="Edit message" placeholder="Edit message" providers={providers} onOpenExternal={onOpenExternal}
        resolveContextReferenceNavigation={resolveContextReferenceNavigation}
        isPrimaryComposer={false} disabled={disabled || pending} canSubmit={canSubmit}
        onChange={change} onSubmit={submit} onEscape={cancel} onControls={ready} onPasteFiles={pasteFiles} />
        : <div className="cw-sent-message-editor__retained" aria-label="Original message">{draft.text}</div>}
    </div>
    {unsupportedReason != null && <p className="cw-sent-message-editor__notice" role="status">{unsupportedReason}</p>}
    {error != null && <p className="cw-sent-message-editor__error" role="alert">{error}</p>}
    <div className="cw-sent-message-editor__actions">
      <button className="cw-sent-message-editor__action cw-sent-message-editor__action--cancel" type="button" disabled={pending} onClick={cancel}>Cancel</button>
      <button className="cw-sent-message-editor__action cw-sent-message-editor__action--send" type="submit" disabled={!canSubmit} aria-busy={pending || undefined}>
        {pending && <SandSpinner size={12} />}<span>Send</span>
      </button>
    </div>
  </form>;
}
