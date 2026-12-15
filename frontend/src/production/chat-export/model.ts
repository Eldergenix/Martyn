import { normalizeInferenceResponseMetadata, responseTextWithSources, type InferenceResponseMetadata } from "../../../../source/shared/inference-response-metadata";
import type { CoordinatorTranscriptEntry } from "../../../../source/shared/rpc/coordinator";
import type { ProductionCoordinatorClient } from "../coordinator-client";
import { isRecord, projectTranscriptEntry } from "../model";

export type ChatExportFormat = "markdown" | "json";
export interface ExportChat { id: string; name: string; participants?: readonly { id: string; name: string }[] }
export interface ChatExportAttachment { name: string; source?: string; size?: number; mimeType?: string; description?: string }
export interface ChatExportMessage {
  id: string;
  role: "user" | "assistant";
  author: string;
  authorId?: string;
  timestamp: string | null;
  text: string;
  responseMetadata?: InferenceResponseMetadata;
  attachments: ChatExportAttachment[];
  replyToId?: string;
  threadRootId?: string;
  streaming?: true;
}
export interface ChatExportDocument {
  schemaVersion: 1;
  chat: ExportChat;
  exportedAt: string;
  messages: ChatExportMessage[];
  attachmentsIncluded: false;
}
export interface ChatExportProgress { pages: number; messages: number; threads: number }
export type ChatExportSource = Pick<ProductionCoordinatorClient, "getAgentTranscriptWindow" | "getAgentThread">;
const MAX_ENTRIES = 100_000;
export const MAX_EXPORT_BYTES = 128 * 1024 * 1024;

function attachment(source: string, name?: string, size?: number, mimeType?: string, description?: string): ChatExportAttachment {
  let reference: string | undefined = source;
  let filename = name;
  try {
    const url = new URL(source);
    if (url.protocol === "data:") { reference = undefined; filename ??= "Inline image"; }
    else if (url.protocol === "http:" || url.protocol === "https:") {
      // Export a reference, never credential-bearing or signed URL parameters.
      url.username = ""; url.password = ""; url.search = ""; url.hash = ""; reference = url.href;
    }
    filename ??= decodeURIComponent(url.pathname.split("/").at(-1) ?? "");
  } catch { /* Local attachment paths are already references. */ }
  filename ||= source.split(/[/\\]/).at(-1) || "Attachment";
  return { name: filename, ...(reference ? { source: reference } : {}), ...(size == null ? {} : { size }), ...(mimeType ? { mimeType } : {}), ...(description ? { description } : {}) };
}

/** Use the visible transcript projection, then explicitly select exportable fields. */
export function exportTranscriptEntry(raw: CoordinatorTranscriptEntry, chat: ExportChat, threadRootId?: string): ChatExportMessage | null {
  if (raw.hidden === true || raw.peerAgentId != null || raw.role === "system" || raw.role === "tool") return null;
  if (!["message", "send-message", "user-attachment", "attachment"].includes(raw.kind)) return null;
  if (raw.kind === "message" && raw.role !== "user" && raw.role !== "assistant") return null;
  const projected = projectTranscriptEntry(raw, 0, chat.name, chat.id);
  if (projected == null) return null;
  const timestamp = typeof raw.timestampMs === "number" && Number.isFinite(raw.timestampMs) && Math.abs(raw.timestampMs) <= 8.64e15 ? new Date(raw.timestampMs).toISOString() : null;
  const speaker = isRecord(raw.author) ? raw.author : null;
  const fromUser = isRecord(raw.fromUser) ? raw.fromUser : null;
  const rawReply = raw.replyToId ?? raw.replyTo;
  const replyToId = typeof rawReply === "string" ? rawReply : isRecord(rawReply) && typeof (rawReply.targetId ?? rawReply.id) === "string" ? String(rawReply.targetId ?? rawReply.id) : undefined;
  const metadata = normalizeInferenceResponseMetadata("responseMetadata" in projected ? projected.responseMetadata : undefined);
  const responseMetadata = metadata == null ? undefined : { ...(metadata.responseId == null ? {} : { responseId: metadata.responseId }), sources: metadata.sources, citations: metadata.citations };
  const base = { ...(responseMetadata == null ? {} : { responseMetadata }), id: raw.id, timestamp, ...(replyToId ? { replyToId } : {}), ...(threadRootId && threadRootId !== raw.id ? { threadRootId } : {}) };
  if (projected.kind === "message") {
    const attachments = (projected.attachments ?? []).map(item => attachment(item.path, item.name, item.size, item.mimeType));
    attachments.push(...(projected.images ?? []).map(item => attachment(item.url, undefined, undefined, undefined, item.alt)));
    if (!projected.text && attachments.length === 0) return null;
    const author = projected.role === "user" && typeof fromUser?.name === "string" ? fromUser.name : projected.author;
    const authorId = projected.authorId ?? (projected.role === "assistant" ? chat.id : typeof fromUser?.id === "string" ? fromUser.id : undefined);
    return { ...base, role: projected.role, author, ...(authorId ? { authorId } : {}), text: projected.text, attachments, ...(projected.isStreaming ? { streaming: true } : {}) };
  }
  if (projected.kind !== "send-message") return null;
  const message = projected.message;
  let text = "";
  const attachments: ChatExportAttachment[] = [];
  if (message.type === "text") {
    text = message.content;
    attachments.push(...(message.images ?? []).map(item => attachment(item.url, undefined, undefined, undefined, item.alt)));
  } else if (message.type === "attachment") attachments.push(attachment(message.url, undefined, undefined, undefined, message.alt));
  else if (message.type === "widget") {
    text = [message.widget.prompt, message.widget.helpText, ...message.widget.options.map(option => `• ${option.label}${option.description ? ` — ${option.description}` : ""}`), typeof projected.respondedValue === "string" ? `Selected: ${projected.respondedValue}` : undefined].filter(Boolean).join("\n");
  } else if (message.type === "email-draft") text = [`Email draft: ${message.draft.subject}`, `To: ${message.draft.to.join(", ")}`, message.draft.cc?.length ? `Cc: ${message.draft.cc.join(", ")}` : undefined, "", message.draft.body].filter(line => line !== undefined).join("\n");
  else if (message.type === "slack-draft") text = `Slack draft to ${message.draft.target}\n\n${message.draft.body}`;
  else if (message.type === "cursor-agent") text = message.title ?? "Cloud agent";
  else return null;
  if (!text && attachments.length === 0) return null;
  return { ...base, role: "assistant", author: typeof speaker?.name === "string" ? speaker.name : chat.name, authorId: typeof speaker?.id === "string" ? speaker.id : chat.id, text, attachments, ...(projected.streaming ? { streaming: true } : {}) };
}

function aborted(signal?: AbortSignal) { if (signal?.aborted) throw new DOMException("Export canceled", "AbortError"); }
async function cancellable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  aborted(signal);
  if (signal == null) return await promise;
  return await new Promise<T>((resolve, reject) => {
    const cancel = () => reject(new DOMException("Export canceled", "AbortError"));
    signal.addEventListener("abort", cancel, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", cancel));
  });
}

export async function collectChatExport(options: { chat: ExportChat; source: ChatExportSource; signal?: AbortSignal; onProgress?(progress: ChatExportProgress): void }): Promise<ChatExportDocument> {
  const { chat, source, signal } = options;
  const messages = new Map<string, ChatExportMessage>();
  const chronology: string[] = [];
  const threadRoots = new Set<string>();
  const cursors = new Set<number>();
  let beforeSeq: number | undefined;
  let pages = 0, threads = 0, entries = 0, bytes = 0;
  const add = (raw: CoordinatorTranscriptEntry, threadRootId?: string) => {
    if (++entries > MAX_ENTRIES) throw new Error("This chat exceeds the 100,000-entry export limit. No partial export was saved.");
    const item = exportTranscriptEntry(raw, chat, threadRootId);
    if (item == null || messages.has(item.id)) return;
    bytes += new TextEncoder().encode(JSON.stringify(item)).byteLength;
    if (bytes > MAX_EXPORT_BYTES) throw new Error("This chat exceeds the 128 MB export limit. No partial export was saved.");
    messages.set(item.id, item);
  };
  do {
    aborted(signal);
    if (pages >= 10_000) throw new Error("The chat history exceeded the export page limit. No partial export was saved.");
    const page = await cancellable(source.getAgentTranscriptWindow({ id: chat.id, limit: 500, ...(beforeSeq == null ? {} : { beforeSeq }) }), signal);
    aborted(signal);
    for (const entry of page.entries) add(entry);
    chronology.unshift(...page.entries.map(entry => entry.id));
    for (const [root, count] of Object.entries(page.threadCounts)) if (count > 0) threadRoots.add(root);
    pages += 1;
    options.onProgress?.({ pages, messages: messages.size, threads });
    beforeSeq = page.nextBeforeSeq;
    if (beforeSeq != null) {
      if (cursors.has(beforeSeq)) throw new Error("The chat history returned a repeated page. No partial export was saved; try again.");
      cursors.add(beforeSeq);
    }
  } while (beforeSeq != null);
  for (const rootId of threadRoots) {
    aborted(signal);
    const page = await cancellable(source.getAgentThread({ id: chat.id, rootId }), signal);
    aborted(signal);
    for (const entry of page.entries) add(entry, rootId);
    const existing = new Set(chronology);
    const descendants = page.entries.map(entry => entry.id).filter(id => !existing.has(id));
    const rootIndex = chronology.indexOf(rootId);
    chronology.splice(rootIndex < 0 ? chronology.length : rootIndex + 1, 0, ...descendants);
    threads += 1;
    options.onProgress?.({ pages, messages: messages.size, threads });
  }
  // Source order is authoritative even for legacy rows with missing/equal times.
  // Branch replies are grouped directly after their root and retain thread order.
  const sorted = [...new Set(chronology)].flatMap(id => { const message = messages.get(id); return message == null ? [] : [message]; });
  return { schemaVersion: 1, chat: { id: chat.id, name: chat.name, ...(chat.participants ? { participants: chat.participants.map(({ id, name }) => ({ id, name })) } : {}) }, exportedAt: new Date().toISOString(), messages: sorted, attachmentsIncluded: false };
}

function heading(value: string) { return value.replace(/[\r\n]+/g, " ").replace(/[\\`*_{}\[\]<>#]/g, "\\$&"); }
export function formatChatExport(document: ChatExportDocument, format: ChatExportFormat): string {
  if (format === "json") return `${JSON.stringify(document, null, 2)}\n`;
  const lines = [`# ${heading(document.chat.name)}`, "", `Exported: ${document.exportedAt}`, "", "Text and attachment references; attachment files, tool activity, and hidden instructions are not included. Thread replies follow their root message."];
  if (document.chat.participants?.length) lines.push("", `Participants: ${document.chat.participants.map(person => heading(person.name)).join(", ")}`);
  for (const message of document.messages) {
    lines.push("", "---", "", `## ${heading(message.author)} · ${message.timestamp ?? "Time unavailable"}`, "", `Message ID: ${heading(message.id)}`);
    if (message.threadRootId) lines.push(`Thread: ${heading(message.threadRootId)}`);
    if (message.replyToId) lines.push(`Reply to: ${heading(message.replyToId)}`);
    if (message.streaming) lines.push("Response was still being written when exported.");
    if (message.text) lines.push("", message.role === "assistant" ? responseTextWithSources(message.text, message.responseMetadata) : message.text);
    for (const item of message.attachments) lines.push("", `Attachment: ${heading(item.name)}${item.size == null ? "" : ` (${item.size} bytes)`}${item.mimeType ? ` · ${heading(item.mimeType)}` : ""}`, ...(item.source ? [`Source: ${heading(item.source)}`] : []), ...(item.description ? [heading(item.description)] : []));
  }
  return `${lines.join("\n")}\n`;
}

export function chatExportFilename(chat: ExportChat, format: ChatExportFormat): string {
  const name = chat.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").replace(/[. ]+$/g, "").slice(0, 120) || "Chat";
  return `${name}.${format === "markdown" ? "md" : "json"}`;
}
