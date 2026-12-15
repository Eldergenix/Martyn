import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent, type ReactNode } from "react";
import { COMPOSER_ATTACHMENT_LIMIT, isComposerDraftEmpty, type ComposerDraft, type DraftAttachment } from "./model";
import { useVoiceSession, VoiceWaveform, type VoiceTranscriber } from "./voice";
import { ComposerReplyPill, replyComposerPlaceholder, type ComposerReplyTarget } from "./reply-preview";
import { PromptRichTextEditor, type PromptEditorControls, type PromptEditorProviders } from "./rich-text-editor";
import { SandSpinner } from "../../../ui/sand-status-primitives";
import type { AttachmentMedia, DesktopBridge } from "../../../contracts/desktop-bridge";
import { ComposerAddContextButton } from "./composer-add-context";
import { ComposerGoalPanel, composerGoalObjective, transformComposerGoal } from "./goal-panel";
import { CursorIcon } from "../../../../production/codex-workspace/CursorIcon";
import { CodexIcon } from "../../../../production/codex-workspace/CodexIcon";
import { ComposerAttachmentItem } from "./composer-attachment-item";
import { ComposerGlassMaterial } from "./composer-glass-material";
import "./messages-composer.css";
import type { ResolveContextReferenceNavigation } from "./context-reference-model";

// Immutable Mac voice carriers: index-UbX-y3il.js#byteOffset=4538599 (recording
// chip/waveform), 4539081 (Stop dictation), and 4543238 (mic action).
// Windows equivalents: 5703580, 5704161, and 5709324.

const PROMPT_ATTACH_CLASS = "sand-prompt-attach cw-chat-composer__button";
const PROMPT_MIC_EMPTY_CLASS = "sand-prompt-mic cw-chat-composer__button";
const PROMPT_MIC_PAYLOAD_CLASS = PROMPT_MIC_EMPTY_CLASS;
const PROMPT_SEND_CLASS = "sand-prompt-send cw-chat-composer__button cw-chat-composer__button--send";
const RECORDING_CHIP_CLASS = "sand-recording-chip sand-9f619 sand-3nfvp2 sand-pkkfsy sand-1th6cxs sand-f6zju3 sand-16b7oty sand-cnij5n sand-o7x2bt sand-2lah0s sand-c342km sand-ng3xce sand-1i4c3av sand-i07v4r sand-1kj6vsg sand-1ypdohk sand-1k57tk5 sand-784prv sand-1t137rt sand-9v5kkp sand-1uczgqu sand-1725o6r sand-omy3lu";

// Immutable prompt editor keyboard contract: Escape cancels an active voice
// session or blurs the prompt when no voice session is active.
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=4738296 (e9n prompt editor; UTF-8 region SHA-256 0a96b805946245180330a9bffda0053e11015e9c8fe850dfa62361ab85acee35)
// @evidence recovered/frontend/app/assets/index-UbX-y3il.js#byteOffset=5948419 (e9n prompt editor; UTF-8 region SHA-256 6f8b718ba4e43704baea5078c9498184b98f82a3ad84d47bf1e5a9f516988f07)

export interface ConversationComposerProps {
  draft: ComposerDraft;
  appearance?: "default" | "messages";
  agentId?: string;
  documentSearchBridge?: DesktopBridge["documentSearch"];
  attachmentBridge?: DesktopBridge["composerAttachments"];
  disabled?: boolean;
  isPrimaryComposer?: boolean;
  isRunning?: boolean;
  isSubmitting?: boolean;
  isStopping?: boolean;
  stopDisabled?: boolean;
  onStop?(): void | Promise<void>;
  notice?: string | null;
  placeholder?: string;
  transcribeAudio: VoiceTranscriber;
  onChange(draft: ComposerDraft): void;
  onStageFiles(files: File[]): void | Promise<void>;
  onSubmit(): void | Promise<void>;
  onOpenExternal?(href: string): void | Promise<void>;
  resolveContextReferenceNavigation?: ResolveContextReferenceNavigation;
  onRemoveAttachment?(attachment: DraftAttachment): void | Promise<void>;
  resolveAttachmentMedia?(source: string): Promise<AttachmentMedia | null>;
  onOpenAttachment?(attachment: DraftAttachment, trigger: HTMLButtonElement): void | Promise<void>;
  replyTarget?: ComposerReplyTarget;
  onClearReplyTarget?(): void;
  editorProviders?: PromptEditorProviders;
  scopeKey?: string;
  acceptedSendGeneration?: number;
  leadingControls?: ReactNode;
  trailingControls?: ReactNode;
}

export function extractClipboardFiles(items: DataTransferItemList | null | undefined): File[] {
  if (items == null) return [];
  const files: File[] = [];
  for (const item of Array.from(items)) {
    if (item.kind !== "file") continue;
    const file = item.getAsFile();
    if (file != null) files.push(file);
  }
  return files;
}

export function hasFileDragData(types: Iterable<string> | null | undefined): boolean {
  if (types == null) return false;
  for (const type of types) if (type === "Files") return true;
  return false;
}

export function selectComposerFiles(files: readonly File[], existingCount: number): File[] {
  const remaining = Math.max(0, COMPOSER_ATTACHMENT_LIMIT - existingCount);
  return files.slice(0, remaining);
}

export function ConversationComposer({ appearance = "default", agentId, documentSearchBridge, attachmentBridge, acceptedSendGeneration = 0, draft, disabled = false, isPrimaryComposer = true, isRunning = false, isSubmitting = false, isStopping = false, stopDisabled = false, onStop, notice, placeholder = "Ask anything, or drop a file.", transcribeAudio, onChange, onClearReplyTarget, onRemoveAttachment, resolveAttachmentMedia, onOpenAttachment, onStageFiles, onSubmit, onOpenExternal, resolveContextReferenceNavigation, replyTarget, editorProviders, scopeKey, leadingControls, trailingControls }: ConversationComposerProps) {
  const messagesAppearance = appearance === "messages";
  const [connectorsOpen, setConnectorsOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const editorControls = useRef<PromptEditorControls | null>(null);
  const dragDepth = useRef(0);
  const [isDragOver, setIsDragOver] = useState(false);
  const draftRef = useRef(draft);
  const hasPayload = !isComposerDraftEmpty(draft);
  const goalObjective = composerGoalObjective(draft.prompt);
  draftRef.current = draft;
  const voiceOptions = useMemo(() => ({ transcribe: transcribeAudio }), [transcribeAudio]);
  const voice = useVoiceSession(voiceOptions, scopeKey);
  const voiceBusy = voice.isRecording || voice.isProcessing || voice.isActivating;
  const canSend = hasPayload && goalObjective !== "" && !disabled && !voiceBusy && !isStopping && !isSubmitting;
  const showStop = (isRunning || isStopping) && onStop != null;

  useEffect(() => voice.controller.onFinal((text) => {
    editorControls.current?.insertText(text);
    const focusEditor = () => editorControls.current?.focus();
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(focusEditor);
    else focusEditor();
  }), [voice.controller]);

  useEffect(() => {
    if (disabled && voiceBusy) voice.handleCancelClick();
  }, [disabled, voiceBusy, voice.handleCancelClick]);

  // The rich-text editor reconciles accepted empty drafts. Do not clear on mount:
  // a restored composer can inherit a prior send generation alongside a newer draft.
  useEffect(() => {
    dragDepth.current = 0;
    setIsDragOver(false);
    setConnectorsOpen(false);
  }, [scopeKey, disabled, voiceBusy]);

  const cancelVoiceAndRefocus = useCallback(() => {
    voice.handleCancelClick();
    const focusEditor = () => editorControls.current?.focus();
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(focusEditor);
    else focusEditor();
  }, [voice.handleCancelClick]);

  const receiveEditorControls = useCallback((controls: PromptEditorControls | null) => {
    editorControls.current = controls;
  }, []);

  const onEditorChange = useCallback((change: { readonly prompt: string; readonly richText?: string }) => {
    onChange({
      ...draftRef.current,
      prompt: change.prompt,
      richText: change.richText
    });
  }, [onChange]);

  const stageFiles = useCallback((files: readonly File[]) => {
    if (disabled || voiceBusy) return;
    const accepted = selectComposerFiles(files, draft.attachments.length);
    if (accepted.length > 0) void onStageFiles(accepted);
  }, [disabled, voiceBusy, draft.attachments.length, onStageFiles]);

  const stageSelectedFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    stageFiles(files);
  };

  const hasDraggedFiles = useCallback((event: DragEvent<HTMLDivElement>) => hasFileDragData(event.dataTransfer?.types), []);
  const onDragEnter = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    if (disabled || voiceBusy) return;
    dragDepth.current += 1;
    setIsDragOver(true);
  }, [disabled, voiceBusy, hasDraggedFiles]);
  const onDragOver = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer != null) event.dataTransfer.dropEffect = disabled || voiceBusy ? "none" : "copy";
  }, [disabled, voiceBusy, hasDraggedFiles]);
  const onDragLeave = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(event)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setIsDragOver(false);
  }, [hasDraggedFiles]);
  const onDrop = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    dragDepth.current = 0;
    setIsDragOver(false);
    stageFiles(Array.from(event.dataTransfer?.files ?? []));
  }, [hasDraggedFiles, stageFiles]);

  const submitDraft = () => {
    if (!canSend) return;
    return onSubmit();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void submitDraft();
  };
  const removeGoal = () => {
    const value = transformComposerGoal(draft.prompt, draft.richText, true);
    onChange({ ...draft, ...value });
    editorControls.current?.restore(value);
  };

  const addContext = <ComposerAddContextButton appearance={appearance} controls={messagesAppearance && (leadingControls || trailingControls) ? <>{leadingControls}{trailingControls}</> : undefined} agentId={agentId} documentSearchBridge={documentSearchBridge} editor={editorControls} attachmentBridge={attachmentBridge} className={messagesAppearance ? `${PROMPT_ATTACH_CLASS} cw-messages-composer__circle` : PROMPT_ATTACH_CLASS} disabled={disabled || voiceBusy} attachmentCount={draft.attachments.length} onStageFiles={stageFiles} onPickFiles={() => fileInput.current?.click()} scopeKey={scopeKey} />;

  return (
    <form className={`sand-prompt-form cw-chat-composer${messagesAppearance ? " cw-messages-composer" : ""}`} onSubmit={submit}>
      {goalObjective !== null && <ComposerGoalPanel objective={goalObjective} onRemove={removeGoal} onEdit={() => editorControls.current?.focus()} disabled={disabled} />}
      {messagesAppearance && <div className="cw-messages-composer__add">{addContext}</div>}
      <div className="sand-prompt-shell cw-chat-composer__surface" data-expanded={hasPayload || undefined} onDragEnter={onDragEnter} onDragLeave={onDragLeave} onDragOver={onDragOver} onDrop={onDrop}>
        <ComposerGlassMaterial />
        {isDragOver ? <div className="cw-chat-composer__drop" role="status"><CursorIcon name="attachment" size={18} /><span>Drop files to add to chat</span></div> : null}
        {notice ? <p aria-live="polite" className="sand-prompt-attachment-notice" role="status">{notice}</p> : null}
        {replyTarget == null || onClearReplyTarget == null ? null : <ComposerReplyPill onClear={onClearReplyTarget} target={replyTarget} />}
        {draft.attachments.length > 0 ? (
          <div aria-label="Attachments" className="sand-prompt-attachments cw-composer-attachments" data-composer-attachments-row role="list">
            {draft.attachments.map((attachment, index) => <ComposerAttachmentItem attachment={attachment} disabled={disabled} key={`${attachment.path}:${index}`}
              onOpenAttachment={onOpenAttachment} onRemoveAttachment={() => {
                onChange({ ...draft, attachments: draft.attachments.filter((candidate) => candidate !== attachment) });
                void onRemoveAttachment?.(attachment);
              }} resolveAttachmentMedia={resolveAttachmentMedia} scopeKey={scopeKey} />)}
          </div>
        ) : null}
        <div className="cw-chat-composer__editor"><PromptRichTextEditor
          canSubmit={canSend}
          clearGeneration={acceptedSendGeneration}
          disabled={disabled}
          isPrimaryComposer={isPrimaryComposer}
          onChange={onEditorChange}
          onControls={receiveEditorControls}
          onEscape={() => {
            if (voiceBusy) cancelVoiceAndRefocus();
            else editorControls.current?.blur();
          }}
          onPasteFiles={stageFiles}
          onOpenExternal={onOpenExternal}
          resolveContextReferenceNavigation={resolveContextReferenceNavigation == null ? undefined : attrs => resolveContextReferenceNavigation(attrs, agentId)}
          onSubmit={submitDraft}
          placeholder={replyTarget == null ? placeholder : replyComposerPlaceholder(replyTarget.preview)}
          prompt={draft.prompt}
          providers={editorProviders}
          richText={draft.richText}
          scopeKey={scopeKey}
        /></div>
        {voice.isRecording || voice.isActivating ? <span aria-live="polite" className="sand-prompt-voice-status" role="status">Listening…</span> : null}
        <div className="sand-prompt-actions-row cw-chat-composer__footer">
          {!messagesAppearance && <span className="cw-chat-composer__leading">{addContext}{leadingControls}</span>}
          <span className="sand-prompt-actions-trailing sand-prompt-cta-cluster sand-78zum5 sand-6s0dn4 sand-2lah0s">
            {!messagesAppearance && !voiceBusy && trailingControls}
            {voice.isRecording ? <button aria-label="Stop dictation" className={RECORDING_CHIP_CLASS} onClick={() => voice.handleStopClick()} onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                cancelVoiceAndRefocus();
              }
            }} type="button">
              <span aria-hidden="true" className="sand-recording-chip__stop sand-1fsd2vl sand-170jfvy sand-2lah0s sand-1bl94mz sand-mak4db" />
              <span aria-hidden="true" className="sand-recording-chip__timer sand-2lah0s sand-fc7y3v sand-1yxxptd sand-1bignsj sand-ss6m8b">{voice.recordingDuration}</span>
              <span className="sand-recording-chip__waveform sand-1xp8n7a sand-18gnavp sand-2lah0s sand-78zum5 sand-6s0dn4"><VoiceWaveform stream={voice.stream} /></span>
            </button> : voice.isProcessing ? <span aria-label="Transcribing voice input…" className="sand-prompt-voice-processing sand-2lah0s sand-16w9d4f sand-1th6cxs sand-78zum5 sand-6s0dn4 sand-l56j7k" role="status"><SandSpinner ariaLabel="Transcribing voice input…" size={18} />Transcribing…</span> : <>
              {(!messagesAppearance || !hasPayload && !showStop) && <button aria-label="Start voice input" className={PROMPT_MIC_PAYLOAD_CLASS} disabled={disabled || voiceBusy} onClick={() => voice.handleMicClick()} type="button"><CodexIcon name="composer-mic" size={16} /></button>}
              {(!messagesAppearance || hasPayload) && (!showStop || hasPayload && !isStopping) && <button aria-label={isSubmitting ? "Sending message" : "Send message"} aria-busy={isSubmitting || undefined} title={isSubmitting ? "Sending…" : "Send message"} className={PROMPT_SEND_CLASS} disabled={!canSend} type="submit">{isSubmitting ? <SandSpinner ariaLabel="Sending message" size={16} /> : <CodexIcon name="composer-send" size={16} />}</button>}
            </>}
            {showStop ? <button aria-label={isStopping ? "Stopping response" : "Stop response"} aria-busy={isStopping || undefined} className="sand-prompt-stop cw-chat-composer__button cw-chat-composer__button--send" disabled={stopDisabled || isStopping} onClick={() => void onStop?.()} title={isStopping ? "Stopping…" : "Stop response"} type="button">
              {isStopping ? <SandSpinner ariaLabel="Stopping response" size={16} /> : <CodexIcon name="composer-stop" size={16} />}
            </button> : null}
          </span>
        </div>
        {voice.error ? <p aria-live="polite" className="sand-prompt-voice-error" role="status">{voice.error.message}</p> : null}
        <input aria-hidden="true" className="sand-prompt-file-input" disabled={disabled || voiceBusy} multiple onChange={stageSelectedFiles} ref={fileInput} tabIndex={-1} type="file" />
      </div>
      {messagesAppearance && <button aria-label="Connectors and plugins" aria-haspopup="listbox" aria-expanded={connectorsOpen} title="Connectors and plugins" className="cw-chat-composer__button cw-messages-composer__circle cw-messages-composer__connectors" disabled={disabled || voiceBusy} onMouseDown={event => event.preventDefault()} onClick={() => editorControls.current?.openContextMenu([], setConnectorsOpen)} type="button">
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="4" width="6" height="6" rx="2" /><rect x="14" y="4" width="6" height="6" rx="2" /><rect x="4" y="14" width="6" height="6" rx="2" /><path d="M17 14v6m-3-3h6" /></svg>
      </button>}
    </form>
  );
}
