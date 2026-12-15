import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import type { DesktopBridge } from "../../../contracts/desktop-bridge";
import { SandPopover } from "../../../ui/sand-floating-primitives";
import type { PromptEditorControls } from "./rich-text-editor";
import type { ComposerMenuAction } from "./composer-context-menu";
import { ContextReferenceIcon } from "./context-reference-chip";
import { COMPOSER_ATTACHMENT_LIMIT } from "./model";
import { CursorIcon } from "../../../../production/codex-workspace/CursorIcon";
import { CodexIcon } from "../../../../production/codex-workspace/CodexIcon";
import "./composer-add-context.css";
import { DocumentSearchPanel } from "./document-search-panel";

type AttachmentBridge = NonNullable<DesktopBridge["composerAttachments"]>;
type CaptureSource = Awaited<ReturnType<AttachmentBridge["listCaptureSources"]>>[number];

/** Work's Add menu keeps the rich context picker behind an explicit action. */
export function ComposerAddContextButton({ appearance = "default", controls, agentId, documentSearchBridge, editor, attachmentBridge, onStageFiles, onPickFiles, attachmentCount, disabled, scopeKey, className, actions = [] }: {
  appearance?: "default" | "messages";
  controls?: ReactNode;
  agentId?: string;
  documentSearchBridge?: DesktopBridge["documentSearch"];
  editor: RefObject<PromptEditorControls | null>;
  attachmentBridge?: AttachmentBridge;
  onStageFiles?(files: File[]): void | Promise<void>;
  onPickFiles(): void;
  attachmentCount: number;
  disabled?: boolean;
  scopeKey?: string;
  className: string;
  actions?: readonly ComposerMenuAction[];
}) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState({ width: 360, left: 8, offset: 8, home: false, maxHeight: 360 });
  const [goalActive, setGoalActive] = useState(false);
  const [sources, setSources] = useState<readonly CaptureSource[] | null>(null);
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [documentsOpen, setDocumentsOpen] = useState(false);
  const [citedFileId, setCitedFileId] = useState<string | undefined>();
  const dialog = useRef<HTMLDialogElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const generation = useRef(0);
  const latest = useRef({ onStageFiles, attachmentCount });
  latest.current = { onStageFiles, attachmentCount };
  const remaining = Math.max(0, COMPOSER_ATTACHMENT_LIMIT - attachmentCount);

  const measureAnchor = useCallback(() => {
    const button = trigger.current;
    if (!button) return;
    const surface = button.closest(".cw-chat-composer__surface, .sand-prompt-shell, .codex-home__composer");
    const rect = (surface ?? button).getBoundingClientRect(), buttonRect = button.getBoundingClientRect();
    const home = button.closest(".codex-home__composer") !== null;
    const width = Math.max(0, Math.min(appearance === "messages" ? 184 : rect.width, window.innerWidth - 24));
    setAnchor({
      width, home,
      left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)),
      offset: Math.max(0, home ? rect.bottom - buttonRect.bottom : buttonRect.top - rect.top) + 6,
      maxHeight: Math.max(120, Math.min(appearance === "messages" ? 480 : 360, Math.max(rect.top, window.innerHeight - rect.bottom) - 24)),
    });
  }, [appearance]);

  const hasGoal = () => {
    const document = editor.current?.getJSON();
    const first = Array.isArray(document?.content) ? document.content[0] as { content?: unknown[] } | undefined : undefined;
    let prefix = "";
    for (const node of first?.content ?? []) {
      if (node == null || typeof node !== "object" || !("text" in node) || typeof node.text !== "string") break;
      prefix += node.text;
    }
    return /^\s*\/goal(?:\s|$)/i.test(prefix);
  };

  const updateOpen = (next: boolean) => {
    if (next) {
      if (disabled || working) return;
      measureAnchor();
      setGoalActive(hasGoal());
    }
    setOpen(next);
  };

  useLayoutEffect(() => {
    if (!open) return;
    measureAnchor();
    menu.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
    const surface = trigger.current?.closest(".cw-chat-composer__surface, .sand-prompt-shell, .codex-home__composer");
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measureAnchor);
    if (surface) observer?.observe(surface);
    window.addEventListener("resize", measureAnchor);
    window.addEventListener("scroll", measureAnchor, true);
    return () => { observer?.disconnect(); window.removeEventListener("resize", measureAnchor); window.removeEventListener("scroll", measureAnchor, true); };
  }, [open, measureAnchor]);

  useEffect(() => {
    ++generation.current;
    setSources(null); setWorking(false); setNotice(null); setOpen(false); setDocumentsOpen(false); setCitedFileId(undefined);
    return () => { ++generation.current; };
  }, [scopeKey, attachmentBridge]);
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  useEffect(() => { if (sources !== null) dialog.current?.showModal(); }, [sources]);
  useEffect(() => {
    const openDocument = (event: Event) => {
      const detail = (event as CustomEvent<{ agentId?: string; fileId?: string }>).detail;
      if (!documentSearchBridge || !agentId || detail?.agentId !== agentId || typeof detail.fileId !== "string") return;
      event.stopImmediatePropagation();
      setCitedFileId(detail.fileId); setDocumentsOpen(true);
    };
    window.addEventListener("praxa:open-search-document", openDocument);
    return () => window.removeEventListener("praxa:open-search-document", openDocument);
  }, [agentId, documentSearchBridge]);

  const run = async (operation: () => Promise<void>) => {
    setNotice(null); setWorking(true);
    const expected = generation.current;
    try { await operation(); }
    catch (error) { if (generation.current === expected) setNotice(error instanceof Error ? error.message : "Unable to attach context."); }
    finally { if (generation.current === expected) setWorking(false); }
  };
  const receive = async (result: Awaited<ReturnType<AttachmentBridge["pickFilesAndFolders"]>>, expected: number) => {
    if (generation.current !== expected) return;
    const room = Math.max(0, COMPOSER_ATTACHMENT_LIMIT - latest.current.attachmentCount);
    const files = result.files.slice(0, room).map((file) => new File([new Uint8Array(file.bytes)], file.name, { type: file.mimeType }));
    if (files.length) await latest.current.onStageFiles?.(files);
    if (generation.current === expected) setNotice([...result.notices, ...(result.files.length > room ? [`You can attach up to ${COMPOSER_ATTACHMENT_LIMIT} files per message.`] : [])].join(" ") || null);
  };
  const closeCapture = () => { dialog.current?.close(); setSources(null); trigger.current?.focus(); };
  const menuActions: ComposerMenuAction[] = [{
      key: "context-action:pick-local-files", label: "Files and folders", icon: "attachment", disabled: remaining === 0,
      run: () => {
        if (!attachmentBridge || !onStageFiles) { onPickFiles(); return; }
        const expected = generation.current;
        void run(async () => receive(await attachmentBridge.pickFilesAndFolders(remaining), expected));
      },
    }, {
      key: "context-action:attach-context", label: "Attach context", detail: "Pages, chats, and apps", icon: "app",
      run: () => editor.current?.openContextMenu([]),
    }, ...actions, {
      key: "context-action:goal", label: "Goal", detail: goalActive ? "Already added to this draft" : "Set a goal to keep pursuing", icon: "goal", disabled: goalActive,
      run: () => { if (!hasGoal()) editor.current?.prependText("/goal "); },
    }];
    if (attachmentBridge && onStageFiles) menuActions.push({
      key: "context-action:capture-appshot", label: "Appshot", icon: "screen", disabled: remaining === 0,
      run: () => void run(async () => {
        const expected = generation.current;
        const available = await attachmentBridge.listCaptureSources();
        if (generation.current !== expected) return;
        if (!available.length) throw new Error("No screens or windows are available. Allow Screen Recording for Praxa in System Settings, then try again.");
        setSources(available);
      }),
    });
    if (documentSearchBridge && agentId) menuActions.push({
      key: "context-action:search-documents", label: "Documents", icon: "file",
      run: () => { setCitedFileId(undefined); setDocumentsOpen(true); },
    });
  const selectAction = (action: ComposerMenuAction) => {
    if (action.disabled || disabled || working) return;
    setOpen(false);
    setNotice(null);
    try { action.run(); }
    catch (error) { setNotice(error instanceof Error ? error.message : "Unable to add context."); }
  };
  const navigateMenu = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") { event.preventDefault(); setOpen(false); trigger.current?.focus(); return; }
    if (event.key === "Tab") { setOpen(false); trigger.current?.focus(); return; }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
    if (!buttons.length) return;
    event.preventDefault();
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const index = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
      : (current + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
    buttons[index]?.focus({ preventScroll: true });
    buttons[index]?.scrollIntoView({ block: "nearest" });
  };

  return <>
    <SandPopover open={open} onOpenChange={updateOpen} placement={anchor.home ? "bottom-start" : "top-start"} offset={anchor.offset} returnFocus={false} ariaLabel="Add" contentClassName={`cw-composer-add-menu${appearance === "messages" ? " cw-messages-add-menu" : ""}`} contentStyle={{ width: anchor.width, left: anchor.left, maxHeight: anchor.maxHeight }} content={<div ref={menu} role="menu" aria-label="Add to message" onKeyDown={navigateMenu}>
      <div className="cw-composer-add-menu__heading">Add</div>
      {menuActions.map(action => <button type="button" role="menuitem" key={action.key} className="ui-menu__row cw-composer-add-menu__row" data-message-action={action.icon} disabled={action.disabled} aria-disabled={action.disabled || undefined} onClick={() => selectAction(action)}>
        {action.icon === "attachment" ? <CursorIcon name="attachment" size={18} /> : action.icon === "goal" ? <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3" /><path d="M12 1v3m0 16v3M1 12h3m16 0h3" /></svg> : <ContextReferenceIcon kind={action.icon} iconUrl={action.iconUrl} />}
        <span className="cw-composer-add-menu__label">{action.label}</span>{action.detail && <span className="cw-composer-add-menu__detail">{action.detail}</span>}
      </button>)}
      {controls && <div className="cw-messages-add-menu__controls" aria-label="Conversation settings">{controls}</div>}
    </div>}>
      <button ref={trigger} aria-label="Add context" className={className} disabled={disabled || working} onMouseDown={(event) => event.preventDefault()} type="button"><CodexIcon name="composer-add-context" size={18} /></button>
    </SandPopover>
    {notice && <span className="cw-context-notice" role="status">{notice}</span>}
    {agentId && documentSearchBridge && <DocumentSearchPanel agentId={agentId} bridge={documentSearchBridge} open={documentsOpen} fileId={citedFileId} onClose={() => { setDocumentsOpen(false); trigger.current?.focus(); }} />}
    {sources !== null && <dialog ref={dialog} className="cw-appshot-picker" aria-label="Attach appshot" onCancel={(event) => { event.preventDefault(); if (!working) closeCapture(); }}>
      <header><h2>Attach appshot</h2><button type="button" disabled={working} aria-label="Cancel appshot" onClick={closeCapture}><CursorIcon name="x" size={16} /></button></header>
      <p>Choose the window or screen to attach.</p>
      <div className="cw-appshot-picker__sources">
        {sources.map((source) => <button type="button" key={source.id} disabled={working} onClick={() => {
          const expected = generation.current;
          void run(async () => {
            const result = await attachmentBridge!.captureSource(source.id);
            await receive(result, expected);
            if (generation.current === expected) closeCapture();
          });
        }}><img src={source.thumbnailDataUrl} alt="" /><span>{source.name}</span><small>{source.kind === "screen" ? "Screen" : "Window"}</small></button>)}
      </div>
      {working && <p role="status">Attaching appshot…</p>}
      {notice && <p role="alert">{notice}</p>}
    </dialog>}
  </>;
}
