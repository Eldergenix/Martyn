import { useEffect, useRef, useState } from "react";
import type { DesktopBridge } from "../../recovered/contracts/desktop-bridge";
import { OverlayDialog } from "../../recovered/ui/overlay-primitives";
import { chatExportFilename, collectChatExport, formatChatExport, MAX_EXPORT_BYTES, type ChatExportFormat, type ChatExportProgress, type ChatExportSource, type ExportChat } from "./model";
import "./chat-export.css";

export interface ChatExportDialogProps {
  chat: ExportChat;
  source: ChatExportSource;
  bridge: DesktopBridge;
  onClose(): void;
}

export function ChatExportDialog({ chat, source, bridge, onClose }: ChatExportDialogProps) {
  const [format, setFormat] = useState<ChatExportFormat>("markdown");
  const [phase, setPhase] = useState<"idle" | "loading" | "saving" | "saved">("idle");
  const [progress, setProgress] = useState<ChatExportProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const busy = phase === "loading" || phase === "saving";
  useEffect(() => { setPhase("idle"); return () => { abort.current?.abort(); }; }, [chat.id, source, bridge]);
  const close = () => { if (phase === "saving") return; abort.current?.abort(); onClose(); };
  const save = async () => {
    if (busy || bridge.chatExport == null) return;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setPhase("loading"); setError(null); setNotice(null); setProgress(null);
    try {
      const document = await collectChatExport({ chat, source, signal: controller.signal, onProgress: setProgress });
      if (controller.signal.aborted) return;
      const content = formatChatExport(document, format);
      if (new TextEncoder().encode(content).byteLength > MAX_EXPORT_BYTES) throw new Error("The formatted export exceeds 128 MB. No partial export was saved.");
      setPhase("saving");
      const result = await bridge.chatExport.save({ filename: chatExportFilename(chat, format), content, format });
      if (controller.signal.aborted) return;
      if (result.saved) { setPhase("saved"); setNotice(`Saved ${document.messages.length.toLocaleString()} messages to ${result.filename ?? chatExportFilename(chat, format)}.`); }
      else { setPhase("idle"); setNotice("Save canceled. No file was saved."); }
    } catch (failure) {
      if (controller.signal.aborted) return;
      setPhase("idle");
      setError(failure instanceof Error ? failure.message : "Could not export this chat. Try again.");
    }
  };
  const cancelLoading = () => { abort.current?.abort(); setPhase("idle"); setNotice("Export canceled. No file was saved."); };
  return <OverlayDialog open onClose={close} label="Export chat" className="praxa-chat-export" closeOnEscape={phase !== "saving"} closeOnBackdrop={!busy}>
    <header><h2>Export chat</h2><button type="button" aria-label="Close export" disabled={phase === "saving"} onClick={close}>×</button></header>
    <p className="praxa-chat-export__name">{chat.name}</p>
    <p>Save the full saved conversation, including older messages and replies in threads. Attachment names and references are included; attachment files, tool activity, and hidden instructions are excluded.</p>
    <fieldset disabled={busy}><legend>Format</legend><label><input type="radio" name="chat-export-format" checked={format === "markdown"} onChange={() => { setFormat("markdown"); setPhase("idle"); setNotice(null); }} /> <span><strong>Markdown</strong><small>Readable text for notes and documents</small></span></label><label><input type="radio" name="chat-export-format" checked={format === "json"} onChange={() => { setFormat("json"); setPhase("idle"); setNotice(null); }} /> <span><strong>JSON</strong><small>Structured messages, authors, timestamps, and references</small></span></label></fieldset>
    {phase === "loading" ? <p role="status">Loading history… {progress ? `${progress.messages.toLocaleString()} messages · ${progress.pages} ${progress.pages === 1 ? "page" : "pages"}${progress.threads ? ` · ${progress.threads} threads` : ""}` : ""}</p> : null}
    {phase === "saving" ? <p role="status">Choose a destination in the Save dialog. You can cancel there.</p> : null}
    {notice ? <p role="status">{notice}</p> : null}
    {error ? <p className="praxa-chat-export__error" role="alert">{error}</p> : null}
    {bridge.chatExport == null ? <p className="praxa-chat-export__error" role="alert">Chat export requires the current desktop app. Restart the app after updating.</p> : null}
    <footer><button type="button" disabled={phase === "saving"} onClick={phase === "loading" ? cancelLoading : close}>{phase === "saved" ? "Done" : "Cancel"}</button><button className="praxa-chat-export__save" type="button" disabled={busy || bridge.chatExport == null} onClick={() => void save()}>Export…</button></footer>
  </OverlayDialog>;
}
