import { useEffect, useId, useMemo, useRef, useState, type DragEvent, type FormEvent, type MouseEvent, type ReactNode } from "react";
import "./home-page.css";
import "./page-controls.css";
import type { AttachmentMedia, DesktopBridge } from "../../recovered/contracts/desktop-bridge";
import type { DraftAttachment, TranscriptMessage } from "../../recovered/features/conversation/workspace/model";
import { ConversationTranscript, type ConversationTranscriptActions } from "../../recovered/features/conversation/workspace/transcript";
import { ComposerAttachmentItem } from "../../recovered/features/conversation/workspace/composer-attachment-item";
import { ComposerAddContextButton } from "../../recovered/features/conversation/workspace/composer-add-context";
import { ComposerGoalPanel, composerGoalObjective, transformComposerGoal } from "../../recovered/features/conversation/workspace/goal-panel";
import { composerHasSendableText } from "../../recovered/features/conversation/workspace/composer-code-block-model";
import { ProjectPicker, type HomeProject } from "./ProjectPicker";
import { CursorIcon } from "./CursorIcon";
import { CodexIcon } from "./CodexIcon";
import { HomeComposerContext } from "./HomeComposerContext";
import { PageInsights } from "./PageInsights";
import { PromptRichTextEditor, type PromptEditorControls, type PromptEditorProviders } from "../../recovered/features/conversation/workspace/rich-text-editor";
import type { ResolveContextReferenceNavigation } from "../../recovered/features/conversation/workspace/context-reference-model";
import { useVoiceSession, VoiceWaveform, type VoiceTranscriber } from "../../recovered/features/conversation/workspace/voice";

export interface HomePageAgent {
  id: string;
  name: string;
  lastMessage?: string;
  updatedAt?: number;
}

export interface HomePageProps {
  agents: readonly HomePageAgent[];
  attachmentBridge?: DesktopBridge["composerAttachments"];
  onOpenAgent(id: string): void;
  /** The parent hands the captured prompt to its new chat's send journal. */
  onStartChat(text: string, richText?: string): Promise<void>;
  onOpenExternal?(href: string): void | Promise<void>;
  resolveContextReferenceNavigation?: ResolveContextReferenceNavigation;
  renderContextReference?: ConversationTranscriptActions["renderContextReference"];
  isBusy: boolean;
  /** The current connection or operation that prevents a new submission. */
  busyLabel?: string;
  accountName?: string;
  rosterLoading?: boolean;
  rosterError?: string | null;
  draft?: string;
  draftRichText?: string;
  onDraftChange?(text: string, richText?: string): void;
  editorProviders?: PromptEditorProviders;
  onOpenProjects?(): void;
  onOpenPlugins?(query?: string): void;
  onOpenFiles?(): void;
  onOpenComputer?(): void;
  onAttachFiles?(): void;
  attachments?: readonly DraftAttachment[];
  attachmentScopeKey?: string;
  resolveAttachmentMedia?(source: string): Promise<AttachmentMedia | null>;
  onOpenAttachment?(attachment: DraftAttachment, trigger: HTMLButtonElement): void | Promise<void>;
  onStageFiles?(files: File[]): void | Promise<void>;
  onRemoveAttachment?(path: string): void;
  modelLabel?: string;
  onChooseModel?(event: MouseEvent<HTMLButtonElement>): void;
  projectName?: string;
  projects?: readonly HomeProject[];
  selectedProjectId?: string | null;
  onSelectProject?(id: string | null): void;
  onCreateProject?(): void;
  leadingComposerControls?: ReactNode;
  trailingComposerControls?: ReactNode;
  transcribeAudio?: VoiceTranscriber;
}

// Secondary Home actions keep Cursor glyphs; shared composer actions use Codex.
const HOME_ICONS = {
  plus: { name: "plus", size: 14 },
  chevron: { name: "chevron-down", size: 12 },
  computer: { name: "device-desktop", size: 16 },
  project: { name: "person", size: 16 },
  files: { name: "paperclip", size: 16 },
} as const;

function HomeIcon({ name }: { name: keyof typeof HOME_ICONS | "plugins" | "arrow" }) {
  if (name === "plugins") return <CodexIcon name="plugins" size={16} />;
  if (name === "arrow") return <CodexIcon name="composer-send" size={16} />;
  const icon = HOME_ICONS[name];
  return <CursorIcon name={icon.name} size={icon.size} />;
}

/**
 * Codex Work home, following BMt -> HMt -> F9 -> pMt -> hMt -> YAt.
 * The Work composer has an attached context tray and editable prompt starters.
 * Context always comes from the current account's existing provider.
 */
export function HomePage({
  agents, onOpenAgent, accountName, rosterLoading = false, rosterError, attachmentBridge, onStartChat, onOpenExternal, resolveContextReferenceNavigation, renderContextReference, isBusy, busyLabel, draft, draftRichText, onDraftChange, editorProviders, onOpenProjects, onOpenPlugins,
  onOpenFiles, onOpenComputer, onAttachFiles, modelLabel, onChooseModel,
  projectName, leadingComposerControls, trailingComposerControls, transcribeAudio, attachments = [], attachmentScopeKey, resolveAttachmentMedia, onOpenAttachment, onStageFiles, onRemoveAttachment,
  projects, selectedProjectId = null, onSelectProject, onCreateProject,
}: HomePageProps) {
  const [localPrompt, setLocalPrompt] = useState("");
  const [localRichText, setLocalRichText] = useState<string | undefined>();
  const prompt = draft ?? localPrompt;
  const richText = draft === undefined ? localRichText : draftRichText;
  const hasPayload = attachments.length > 0 || composerHasSendableText(prompt, richText);
  const goalObjective = composerGoalObjective(prompt);
  const setPrompt = (text: string, rich?: string) => {
    setLocalPrompt(text);
    setLocalRichText(rich);
    onDraftChange?.(text, rich);
  };
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [startingMessage, setStartingMessage] = useState<TranscriptMessage | null>(null);
  const [isStaging, setIsStaging] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const stagingRef = useRef(false);
  const dragDepth = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const submissionRef = useRef(false);
  const editorControls = useRef<PromptEditorControls | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const promptId = useId();
  const errorId = useId();
  const voiceOptions = useMemo(() => ({ transcribe: transcribeAudio }), [transcribeAudio]);
  const voice = useVoiceSession(voiceOptions, `home:${attachmentScopeKey ?? ""}`);
  const voiceBusy = voice.isRecording || voice.isProcessing || voice.isActivating;
  const busy = isBusy || isSubmitting || isStaging || voiceBusy;
  const canSubmit = !busy && goalObjective !== "" && hasPayload;
  useEffect(() => voice.controller.onFinal(text => {
    editorControls.current?.insertText(text);
    requestAnimationFrame(() => editorControls.current?.focus());
  }), [voice.controller]);
  useEffect(() => { if (isBusy || isSubmitting) voice.handleCancelClick(); }, [isBusy, isSubmitting, voice.handleCancelClick]);
  useEffect(() => { if (busy) { dragDepth.current = 0; setIsDragOver(false); } }, [busy]);
  useEffect(() => { if (error && !busy) editorControls.current?.focus(); }, [error, busy]);
  const project = projects?.find((item) => item.id === selectedProjectId);
  const recentAgents = [...agents].sort((left, right) => (right.updatedAt ?? 0) - (left.updatedAt ?? 0)).slice(0, 6);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const acceptedPrompt = prompt.trim();
    if (!canSubmit || stagingRef.current || submissionRef.current) return;
    submissionRef.current = true;
    setIsSubmitting(true);
    setError(null);
    const submittedDraft = { prompt, richText };
    const submission = goalObjective === null ? { prompt: acceptedPrompt, richText } : transformComposerGoal(prompt, richText);
    setStartingMessage({ kind: "message", id: `home-starting-${promptId}`, role: "user", author: "You", text: submission.prompt,
      timestampMs: Date.now(), delivery: "pending", attachments: attachments.map(attachment => ({ ...attachment })),
      ...(submission.richText == null ? {} : { richText: submission.richText }) });
    setPrompt("");
    try {
      await onStartChat(submission.prompt, submission.richText);
    } catch (cause) {
      setPrompt(submittedDraft.prompt, submittedDraft.richText);
      setError(cause instanceof Error && cause.message.trim() ? cause.message : "Couldn't start the chat. Please try again.");
    } finally {
      submissionRef.current = false;
      setIsSubmitting(false);
      setStartingMessage(null);
    }
  };

  const stageFiles = async (files: File[]) => {
    if (files.length === 0 || !onStageFiles || busy || stagingRef.current) return;
    stagingRef.current = true;
    setIsStaging(true);
    setError(null);
    try {
      await onStageFiles(files);
    } catch (cause) {
      setError(cause instanceof Error && cause.message.trim() ? cause.message : "Couldn't attach the files. Please try again.");
    } finally {
      stagingRef.current = false;
      setIsStaging(false);
    }
  };
  const hasFiles = (event: DragEvent<HTMLDivElement>) => Array.from(event.dataTransfer.types).includes("Files");
  const dragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    if (busy || !onStageFiles) return;
    dragDepth.current += 1;
    setIsDragOver(true);
  };
  const dragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = busy || !onStageFiles ? "none" : "copy";
  };
  const dragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!hasFiles(event)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setIsDragOver(false);
  };
  const dropFiles = (event: DragEvent<HTMLDivElement>) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dragDepth.current = 0;
    setIsDragOver(false);
    void stageFiles(Array.from(event.dataTransfer.files));
  };

  return <section className={`codex-home${startingMessage ? " codex-home--submitting" : ""}`} aria-label="Home">
    <PageInsights pageId="home" title="Ready to work" subtitle={accountName ? `Workspace for ${accountName}` : "Your conversations and current draft"} status={error || rosterError ? "error" : rosterLoading ? "loading" : "ready"} error={error ?? rosterError}>
      <section className="cw-page-insights__section">
        <h3 className="cw-page-insights__heading">Current draft</h3>
        <dl className="cw-page-insights__detail-list">
          <dt>Agent</dt><dd>{project?.name ?? "New conversation"}</dd>
          <dt>Context</dt><dd>{attachments.length === 0 ? "No files attached" : `${attachments.length} ${attachments.length === 1 ? "file" : "files"} attached`}</dd>
          {goalObjective !== null ? <><dt>Goal</dt><dd>{goalObjective || "Add an objective to continue"}</dd></> : null}
          {modelLabel ? <><dt>Model</dt><dd>{modelLabel}</dd></> : null}
          <dt>Status</dt><dd>{isStaging ? "Attaching files…" : isSubmitting ? "Starting chat…" : isBusy ? busyLabel || "An action is in progress…" : goalObjective === "" ? "Add a goal objective" : hasPayload ? "Draft ready to send" : "Ready for a new task"}</dd>
        </dl>
        <div className="cw-page-insights__actions"><button type="button" disabled={busy} onClick={() => editorControls.current?.focus()}>Continue draft</button>{onOpenProjects ? <button type="button" onClick={onOpenProjects}>Choose an agent</button> : null}{onOpenPlugins ? <button type="button" onClick={() => onOpenPlugins()}>Review plugins</button> : null}</div>
      </section>
      <section className="cw-page-insights__section">
        <h3 className="cw-page-insights__heading">Recent conversations</h3>
        {recentAgents.length === 0 ? <p className="cw-page-insights__empty">{rosterLoading ? "Loading recent conversations…" : rosterError ? "Recent conversations are unavailable until the roster loads." : "Your conversations will appear here after you start a chat."}</p> : <ul className="cw-page-insights__list">{recentAgents.map(agent => <li key={agent.id}><button type="button" className="cw-page-insights__row" onClick={() => onOpenAgent(agent.id)}><span className="cw-page-insights__row-title">{agent.name}</span>{agent.lastMessage?.trim() ? <span className="cw-page-insights__row-detail">{agent.lastMessage.length > 180 ? `${agent.lastMessage.slice(0, 177)}…` : agent.lastMessage}</span> : <span className="cw-page-insights__row-detail">Open conversation</span>}</button></li>)}</ul>}
      </section>
      <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">Guidance</h3><p className="cw-page-insights__caption">{project ? `This task will use ${project.name}. Include the desired outcome and any relevant files before sending.` : "Describe the outcome you want, add relevant files, or choose an agent with instructions for the task."}</p></section>
    </PageInsights>
    <div className="codex-home__layout">
      {startingMessage ? <div className="codex-home__starting-transcript"><ConversationTranscript conversationKey={`home-starting:${attachmentScopeKey ?? ""}`} entries={[startingMessage]} isReadOnly onOpenExternal={onOpenExternal} renderContextReference={renderContextReference} resolveAttachmentMedia={resolveAttachmentMedia} /></div> : <div className="codex-home__hero">
        <div className="codex-home__hero-content">
          <h1>What should we work on?</h1>
        </div>
      </div>}
      <div className="codex-home__composer-region">
        <div className="codex-home__composer-width">
          <form ref={formRef} className="codex-home__composer cw-chat-composer" onSubmit={submit} aria-busy={isSubmitting || isStaging}>
            {goalObjective !== null && <ComposerGoalPanel objective={goalObjective} onEdit={() => editorControls.current?.focus()} disabled={busy} onRemove={() => {
              const value = transformComposerGoal(prompt, richText, true);
              setPrompt(value.prompt, value.richText);
              editorControls.current?.restore(value);
            }} />}
            <div className="codex-home__composer-frame">
              <div className="codex-home__composer-body cw-chat-composer__surface" onDragEnter={dragEnter} onDragOver={dragOver} onDragLeave={dragLeave} onDrop={dropFiles}>
                {isDragOver && <div className="cw-chat-composer__drop" role="status"><CursorIcon name="attachment" size={18} /><span>Drop files to add to chat</span></div>}
                {isStaging && <p className="sand-prompt-attachment-notice" role="status">Attaching files…</p>}
                <div className="codex-home__attachment-inset">
                  {!isSubmitting && attachments.length > 0 && <div className="cw-composer-attachments" role="list" aria-label="Attachments">
                    {attachments.map((attachment) => <ComposerAttachmentItem attachment={attachment} disabled={busy} key={`${attachmentScopeKey ?? "home"}:${attachment.path}`} scopeKey={attachmentScopeKey} resolveAttachmentMedia={resolveAttachmentMedia} onOpenAttachment={onOpenAttachment} onRemoveAttachment={onRemoveAttachment ? item => onRemoveAttachment(item.path) : undefined} />)}
                  </div>}
                </div>
                {onStageFiles && <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  hidden
                  disabled={busy}
                  aria-label="Add photos and files"
                  onChange={(event) => {
                    const files = Array.from(event.currentTarget.files ?? []);
                    event.currentTarget.value = "";
                    void stageFiles(files);
                  }}
                />}
                <div id={promptId} className="codex-home__prompt cw-chat-composer__editor" aria-describedby={error ? errorId : undefined}>
                  <PromptRichTextEditor
                    onOpenExternal={onOpenExternal}
                    resolveContextReferenceNavigation={resolveContextReferenceNavigation}
                    prompt={prompt}
                    richText={richText}
                    scopeKey={`home:${attachmentScopeKey ?? ""}`}
                    providers={editorProviders}
                    placeholder="Work with Nullwright"
                    ariaLabel="Work with Nullwright"
                    disabled={busy}
                    canSubmit={canSubmit}
                    onChange={(change) => { setPrompt(change.prompt, change.richText); }}
                    onControls={(controls) => { editorControls.current = controls; }}
                    onSubmit={() => formRef.current?.requestSubmit()}
                    onEscape={() => { if (voiceBusy) voice.handleCancelClick(); else editorControls.current?.blur(); }}
                    onPasteFiles={(files) => { void stageFiles(files); }}
                  />
                </div>
                <div className="codex-home__composer-footer cw-chat-composer__footer">
                  <div className="codex-home__footer-leading cw-chat-composer__leading">
                    {(onStageFiles || onAttachFiles) && <ComposerAddContextButton editor={editorControls} attachmentBridge={attachmentBridge} className="codex-home__icon-button cw-chat-composer__button" onPickFiles={() => onStageFiles ? fileInputRef.current?.click() : onAttachFiles?.()} onStageFiles={onStageFiles ? stageFiles : undefined} attachmentCount={attachments.length} disabled={busy} scopeKey={`home:${attachmentScopeKey ?? ""}`} />}
                    {leadingComposerControls}
                  </div>
                  <div className="codex-home__footer-trailing sand-prompt-actions-trailing">
                    {!voiceBusy && <>{trailingComposerControls}{modelLabel && (onChooseModel
                      ? <button type="button" className="codex-home__model" disabled={busy} onClick={onChooseModel} aria-label={`Choose model: ${modelLabel}`} aria-haspopup="menu"><span>{modelLabel}</span><HomeIcon name="chevron" /></button>
                      : <span className="codex-home__model codex-home__model--label">{modelLabel}</span>)}</>}
                    {voice.isRecording ? <button type="button" className="codex-home__dictation" aria-label="Stop dictation" onClick={() => voice.handleStopClick()}><CodexIcon name="composer-stop" size={14} /><span>{voice.recordingDuration}</span><VoiceWaveform stream={voice.stream} /></button>
                      : voice.isProcessing || voice.isActivating ? <span className="codex-home__voice-status" role="status"><span className="codex-home__spinner" aria-hidden="true" />{voice.isProcessing ? "Transcribing…" : "Starting microphone…"}</span>
                      : <>
                        {!hasPayload && transcribeAudio && !isSubmitting && !isStaging ? <button className="codex-home__send cw-chat-composer__button cw-chat-composer__button--send" type="button" disabled={busy} aria-label="Start voice input" onClick={() => voice.handleMicClick()}><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M3 8v4m3-7v10m4-13v16m4-13v10m3-7v4" /></svg></button>
                          : <button className="codex-home__send cw-chat-composer__button cw-chat-composer__button--send" type="submit" disabled={!canSubmit} aria-label={isSubmitting ? "Starting chat" : isStaging ? "Attaching files" : "Send message"}>{isSubmitting || isStaging ? <span className="codex-home__spinner" aria-hidden="true" /> : <HomeIcon name="arrow" />}</button>}
                      </>}
                    {voiceBusy && <button type="button" className="cw-chat-composer__button" aria-label="Cancel dictation" onClick={() => { voice.handleCancelClick(); editorControls.current?.focus(); }}><CursorIcon name="close" size={16} /></button>}
                  </div>
                </div>
                {voice.error && <p className="sand-prompt-voice-error" role="status">{voice.error.message}</p>}
              </div>
            </div>
            {!startingMessage && <HomeComposerContext providers={editorProviders} disabled={busy} scopeKey={`home:${attachmentScopeKey ?? ""}`} showSuggestions={!hasPayload && !voiceBusy}
              leading={projects && onSelectProject ? <ProjectPicker projects={projects} selectedProjectId={selectedProjectId} onSelectProject={onSelectProject} onCreateProject={onCreateProject} disabled={busy} /> : onOpenProjects ? <button type="button" className="codex-home__action" onClick={onOpenProjects} disabled={busy} aria-label="Choose agent"><HomeIcon name="project" /><span>{projectName || "Choose agent"}</span></button> : undefined}
              onSelectContext={entry => editorControls.current?.insertContext(entry)}
              onSuggestion={(text, context) => {
                setPrompt(text);
                editorControls.current?.restore({ prompt: text });
                if (context) editorControls.current?.insertContext(context);
                else editorControls.current?.focus();
              }}
              onOpenFiles={onOpenFiles} onOpenPlugins={onOpenPlugins} onOpenComputer={onOpenComputer} />}
          </form>
          {isBusy && !isSubmitting && !isStaging && busyLabel && <p className="codex-home__status" role="status">{busyLabel}</p>}
          {error && <p id={errorId} className="codex-home__error" role="alert">{error}</p>}
        </div>
      </div>
    </div>
  </section>;
}
