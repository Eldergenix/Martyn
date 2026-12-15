import type { FlueConversationMessage, FlueConversationPart, FlueConversationSettlement,
  HistoricalMessage, Participant, Submission } from "@praxa/agent-sdk";
import { OperationSchema, RuntimeSubmissionFailureCodeSchema } from "@praxa/agent-sdk/contracts";
import type { CoordinatorTranscriptEntry } from "../shared/rpc/coordinator.js";
import { projectNativeTranscriptIdentity, type NativeTranscriptIdentity } from "../shared/transcript-native-identity.js";
import { projectPraxaGenUi } from "./praxa-genui-projection.js";
import { chatConnectionFailureCopy, parseChatConnectionFailure, type ChatConnectionFailure } from "../shared/chat-connection.js";
import { parseTranscriptToolDisplay, type TranscriptToolDisplay } from "../shared/transcript-tool-activity.js";
import { parseTranscriptSubagentActivity, type TranscriptSubagentActivity } from "../shared/transcript-subagent-activity.js";

type ImagePart = Extract<FlueConversationPart, { type: "file" }>;
type ToolPart = Extract<FlueConversationPart, { type: "dynamic-tool" }>;
export interface PraxaTranscriptImage { readonly url: string; readonly alt?: string }
export interface PraxaTranscriptProjectionOptions {
  readonly agentId: string;
  readonly participant?: Pick<Participant, "id" | "displayName">;
  readonly submissions?: readonly Submission[];
  readonly settlements?: readonly FlueConversationSettlement[];
  readonly images?: ReadonlyMap<string, PraxaTranscriptImage>;
  /** Ephemeral confirmed admission receipts, keyed by agent and native submission. */
  readonly clientNonces?: ReadonlyMap<string, string>;
  /** Actual own-send composition time, linked only after its native admission receipt is confirmed. */
  readonly confirmedComposedAtMs?: ReadonlyMap<string, number>;
  /** Original own-send editor document, resolved only after matching its native submission and nonce. */
  readonly userRichText?: (input: { readonly agentId: string; readonly nativeSubmissionId: string; readonly clientNonce: string; readonly body: string }) => string | undefined;
}
export type PraxaTranscriptOutlineItem = NativeTranscriptIdentity & (
  | { kind: "user"; id: string; text: string }
  | { kind: "assistant-text"; id: string; text: string; isStreaming?: boolean; outcome?: "failed" | "aborted"; connectionFailure?: ChatConnectionFailure }
  | { kind: "thinking"; id: string; text: string; durationMs?: number; isStreaming?: boolean }
  | { kind: "tool-call"; id: string; name: string; status: "pending" | "done" | "failed"; summary?: string; activity?: TranscriptToolDisplay; subagent?: TranscriptSubagentActivity });

function timestamp(value: unknown): number | undefined {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function messageId(id: string, participant?: PraxaTranscriptProjectionOptions["participant"]): string {
  return participant == null ? id : `participant:${encodeURIComponent(participant.id)}:${id}`;
}

function textParts(message: FlueConversationMessage, kind: "text" | "reasoning"): string {
  return message.parts.flatMap(part => part.type === kind && "text" in part ? [part.text] : []).join("\n");
}

function nativeSubmission(message: FlueConversationMessage, options: PraxaTranscriptProjectionOptions): Submission | undefined {
  return message.submissionId == null ? undefined
    : options.submissions?.find(submission => submission.agentId === options.agentId
      && submission.nativeSubmissionId === message.submissionId);
}

function messageFields(message: FlueConversationMessage, options: PraxaTranscriptProjectionOptions) {
  const submission = nativeSubmission(message, options);
  const clientNonce = submission?.idempotencyKey ?? (message.submissionId == null ? undefined
    : options.clientNonces?.get(`${options.agentId}:${message.submissionId}`));
  return { id: messageId(message.id, options.participant),
    ...(message.submissionId == null ? {} : { nativeSubmissionId: message.submissionId, nativeAgentId: options.agentId }),
    timestampMs: timestamp(message.metadata?.createdAt) ?? timestamp(message.metadata?.timestamp)
      ?? timestamp(submission?.acceptedAt)
      ?? timestamp(message.submissionId == null ? undefined : options.confirmedComposedAtMs?.get(`${options.agentId}:${message.submissionId}`)) ?? 0,
    ...(message.role === "user" && clientNonce != null ? { clientNonce } : {}) };
}

function streaming(message: FlueConversationMessage, options: PraxaTranscriptProjectionOptions): boolean {
  const settled = message.submissionId != null
    && options.settlements?.some(settlement => settlement.submissionId === message.submissionId) === true;
  return !settled && message.parts.some(part => (part.type === "text" || part.type === "reasoning") && part.state === "streaming");
}

function imageFor(part: ImagePart, options: PraxaTranscriptProjectionOptions): PraxaTranscriptImage | undefined {
  const image = part.id == null ? undefined : options.images?.get(`${options.agentId}:${part.id}`);
  return /^image\/(?:png|jpeg|webp|gif)$/.test(part.mediaType) && image != null
    && /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(image.url) ? image : undefined;
}

function fileNotice(part: ImagePart): string {
  const name = part.filename || part.id || "Attachment";
  return /^image\/(?:png|jpeg|webp|gif)$/.test(part.mediaType)
    ? `[Image unavailable: ${name}. Its bytes could not be loaded.]`
    : `[Unsupported attachment: ${name} (${part.mediaType}).]`;
}

function projectFiles(message: FlueConversationMessage, options: PraxaTranscriptProjectionOptions,
  base: ReturnType<typeof messageFields>): CoordinatorTranscriptEntry[] {
  return message.parts.flatMap((part, index): CoordinatorTranscriptEntry[] => {
    if (part.type !== "file") return [];
    const id = `${base.id}:file:${encodeURIComponent(part.id ?? String(index))}`;
    const image = imageFor(part, options);
    if (message.role !== "user" || image == null) return [{ id, kind: "notice", content: fileNotice(part), timestampMs: base.timestampMs }];
    return [{ ...base, id, kind: "user-attachment", file_path: image.url,
      file_name: part.filename || `image-${part.id ?? index}.${part.mediaType.slice(6)}`,
      mediaType: part.mediaType, batchId: base.id,
      ...(part.size == null ? {} : { byteSize: part.size }) }];
  });
}

function operationSummary(output: unknown): string | undefined {
  let envelope = output;
  if (typeof envelope === "string") {
    if (envelope.length > 262_144) return undefined;
    try { envelope = JSON.parse(envelope); } catch { return undefined; }
  }
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope) || !("operation" in envelope)) return undefined;
  const parsed = OperationSchema.safeParse(envelope.operation);
  if (!parsed.success) return "Operation status unconfirmed.";
  // Only the validated state is projected. The receipt, arguments and private result stay withheld.
  switch (parsed.data.state) {
    case "waiting_for_approval": return "Waiting for approval.";
    case "waiting_for_device": return "Waiting for device.";
    case "waiting_for_provider": return "Waiting for provider.";
    case "needs_reconciliation":
    case "outcome_unknown": return "Operation needs reconciliation.";
    case "failed": return "Operation failed.";
    case "cancelled": return "Operation cancelled.";
    case "completed": return "Operation completed.";
    default: return "Operation pending.";
  }
}

function projectTool(part: ToolPart, base: ReturnType<typeof messageFields>): CoordinatorTranscriptEntry {
  const status = part.state === "output-error" ? "failed" : part.state === "output-available" ? "done" : "pending";
  const failure = part.state === "output-error" ? RuntimeSubmissionFailureCodeSchema.safeParse(part.errorText) : undefined;
  return { ...base, id: `${base.id}:tool:${encodeURIComponent(part.toolCallId)}`, kind: "tool-call",
    name: part.toolName, status, timestampMs: base.timestampMs,
    // Only an entire fixed code is safe; tool input, output and other error text remain private.
    summary: status === "failed" ? failure?.success ? `Tool failed: ${failure.data}.` : "Tool failed."
      // Invocation completion is distinct from the returned operation's business outcome.
      : status === "done" ? operationSummary(part.output) ?? "Tool completed." : "Waiting for tool result." };
}

function projectMessage(message: FlueConversationMessage, options: PraxaTranscriptProjectionOptions): CoordinatorTranscriptEntry[] {
  if (message.display !== "visible") return [];
  const base = messageFields(message, options);
  const text = textParts(message, "text");
  if (message.role === "system") {
    // Terminal advisories are represented once by a generic, structured notice.
    if (message.submissionId && message.settlement) return [];
    return text ? [{ ...base, kind: "notice", content: text }] : [];
  }
  const entries: CoordinatorTranscriptEntry[] = [];
  if (message.role === "user") {
    const richText = message.submissionId != null && base.clientNonce != null ? options.userRichText?.({
      agentId: options.agentId, nativeSubmissionId: message.submissionId, clientNonce: base.clientNonce, body: text }) : undefined;
    if (text) entries.push({ ...base, kind: "message", content: text,
      ...(richText === undefined ? {} : { richText }),
      ...(options.participant == null ? {} : { author: `Message to ${options.participant.displayName}` }) });
    entries.push(...projectFiles(message, options, base));
    return entries;
  }
  const reasoning = textParts(message, "reasoning");
  if (reasoning) entries.push({ ...base, id: `${base.id}:reasoning`, kind: "thinking", text: reasoning,
    timestampMs: base.timestampMs, streaming: streaming(message, options) });
  for (const part of message.parts) if (part.type === "dynamic-tool") entries.push(projectTool(part, base));
  const files = message.parts.filter((part): part is ImagePart => part.type === "file");
  const images = files.flatMap(part => {
    const image = imageFor(part, options);
    return image == null ? [] : [{ id: part.id, url: image.url,
      ...(image.alt ?? part.filename ? { alt: image.alt ?? part.filename } : {}) }];
  });
  if (text || images.length || streaming(message, options)) entries.push({ ...base, kind: "send-message",
    message: { type: "text", content: text, ...(images.length ? { images } : {}) },
    streaming: streaming(message, options),
    ...(options.participant == null ? {} : { author: { id: options.agentId, name: options.participant.displayName } }) });
  for (const part of message.parts) if (part.type === "data-praxa.genui") {
    for (const surface of projectPraxaGenUi(part.data)) entries.push({ ...base,
      id: messageId(`genui:${encodeURIComponent(options.agentId)}:${encodeURIComponent(surface.surfaceId)}`, options.participant), kind: "send-message",
      message: { type: "text", content: surface.content, genUiSurface: surface.surface }, streaming: false, surfaceRevision: surface.revision,
      ...(options.participant == null ? {} : { author: { id: options.agentId, name: options.participant.displayName } }) });
  }
  for (const [index, part] of files.entries()) if (imageFor(part, options) == null) {
    entries.push({ id: `${base.id}:file:${encodeURIComponent(part.id ?? String(index))}`, kind: "notice",
      content: fileNotice(part), timestampMs: base.timestampMs });
  }
  return entries;
}

/** A view of the SDK's materialized reducer, with no independent message store. */
export function projectPraxaMessages(messages: readonly FlueConversationMessage[],
  options: PraxaTranscriptProjectionOptions): CoordinatorTranscriptEntry[] {
  const settlements = new Map(options.settlements?.map(settlement => [settlement.submissionId, settlement]) ?? []);
  for (const message of messages) {
    if (message.display === "visible" && message.role === "system" && message.submissionId
      && message.settlement && !settlements.has(message.submissionId)) {
      settlements.set(message.submissionId, { submissionId: message.submissionId, outcome: message.settlement.outcome });
    }
  }
  const notices = new Map<number, CoordinatorTranscriptEntry[]>();
  for (const settlement of settlements.values()) {
    if (settlement.outcome !== "failed" && settlement.outcome !== "aborted") continue;
    const markerIndex = messages.findLastIndex(message => message.display === "visible" && message.role === "system"
      && message.submissionId === settlement.submissionId && message.settlement?.outcome === settlement.outcome);
    const lastIndex = markerIndex < 0 ? messages.findLastIndex(message => message.display === "visible"
      && message.submissionId === settlement.submissionId) : markerIndex;
    const index = lastIndex < 0 ? messages.length : lastIndex;
    const message = messages[lastIndex];
    const submission = options.submissions?.find(row => row.agentId === options.agentId
      && row.nativeSubmissionId === settlement.submissionId);
    const notice = { id: messageId(`settlement:${encodeURIComponent(settlement.submissionId)}`, options.participant),
      kind: "notice", nativeSubmissionId: settlement.submissionId, nativeAgentId: options.agentId, outcome: settlement.outcome,
      timestampMs: timestamp(message?.metadata?.createdAt) ?? timestamp(message?.metadata?.timestamp)
        ?? timestamp(submission?.acceptedAt) ?? timestamp(options.confirmedComposedAtMs?.get(`${options.agentId}:${settlement.submissionId}`)) ?? 0,
      content: settlement.outcome === "failed" ? "The agent's response failed." : "The agent's response was stopped." };
    notices.set(index, [...(notices.get(index) ?? []), notice]);
  }
  const projectionOptions = { ...options, settlements: [...settlements.values()] };
  const entries = [...messages.flatMap((message, index) => [...projectMessage(message, projectionOptions), ...(notices.get(index) ?? [])]),
    ...(notices.get(messages.length) ?? [])];
  // A writer republishes its saved surface list. Keep one latest revision per native surface.
  const latestSurfaces = new Map<string, number>();
  entries.forEach((entry, index) => {
    if (typeof entry.surfaceRevision !== "number") return;
    const previous = latestSurfaces.get(entry.id);
    if (previous === undefined || entry.surfaceRevision >= (entries[previous]?.surfaceRevision as number)) latestSurfaces.set(entry.id, index);
  });
  return entries.filter((entry, index) => typeof entry.surfaceRevision !== "number" || latestSurfaces.get(entry.id) === index);
}

/** Imported text is historical context, never a live streaming response. */
export function projectPraxaHistorical(messages: readonly HistoricalMessage[]): CoordinatorTranscriptEntry[] {
  return messages.map(message => ({ id: message.id, timestampMs: timestamp(message.createdAt) ?? 0,
    historical: true, readOnly: true,
    ...(message.role === "assistant" ? { kind: "send-message", message: { type: "text", content: message.text }, streaming: false,
      ...(message.speakerAgentId && message.speakerName ? { author: { id: message.speakerAgentId, name: message.speakerName } } : {}) }
      : { kind: message.role === "user" ? "message" : "notice", content: message.text }) }));
}

/** Merge only reducer heads so clock skew cannot reorder a native conversation. */
export function mergePraxaTranscript(groups: readonly (readonly CoordinatorTranscriptEntry[])[]): CoordinatorTranscriptEntry[] {
  const positions = groups.map(() => 0);
  const entries: CoordinatorTranscriptEntry[] = [];
  for (;;) {
    let selected = -1;
    let earliest = Infinity;
    for (const [index, group] of groups.entries()) {
      const entry = group[positions[index] ?? 0];
      if (entry == null) continue;
      const time = timestamp(entry.timestampMs) ?? 0;
      if (selected < 0 || time < earliest) { selected = index; earliest = time; }
    }
    if (selected < 0) return entries;
    const position = positions[selected] ?? 0;
    const entry = groups[selected]?.[position];
    if (entry != null) entries.push(entry);
    positions[selected] = position + 1;
  }
}

export function praxaTranscriptOutline(entries: readonly CoordinatorTranscriptEntry[]): PraxaTranscriptOutlineItem[] {
  return entries.flatMap((entry): PraxaTranscriptOutlineItem[] => {
    const base = { id: entry.id, ...projectNativeTranscriptIdentity(entry) };
    const live = typeof entry.streaming === "boolean" ? { isStreaming: entry.streaming } : {};
    if (entry.kind === "tool-call" && typeof entry.name === "string") {
      const activity = parseTranscriptToolDisplay(entry.activity);
      const subagent = parseTranscriptSubagentActivity(entry.subagent);
      return [{ ...base, kind: "tool-call", name: entry.name,
        status: entry.status === "done" ? "done" : entry.status === "failed" ? "failed" : "pending",
        ...(activity ? { activity } : {}),
        ...(subagent ? { subagent } : {}),
        ...(typeof entry.summary === "string" ? { summary: entry.summary } : {}) }];
    }
    if (entry.kind === "message" && typeof entry.content === "string") return [{ ...base, kind: "user", text: entry.content }];
    if (entry.kind === "user-attachment") return [{ ...base, kind: "user", text: `[Attachment: ${String(entry.file_name ?? "Image")}]` }];
    if (entry.kind === "thinking" && typeof entry.text === "string") return [{ ...base, ...live, kind: "thinking", text: entry.text,
      ...(typeof entry.durationMs === "number" && Number.isFinite(entry.durationMs) && entry.durationMs >= 0 ? { durationMs: entry.durationMs } : {}) }];
    if (entry.kind === "notice" && typeof entry.content === "string") {
      const connectionFailure = parseChatConnectionFailure(entry.connectionFailure);
      return [{ ...base, kind: "assistant-text", text: connectionFailure ? chatConnectionFailureCopy(connectionFailure).detail : entry.content,
        ...(connectionFailure ? { connectionFailure } : entry.outcome === "failed" || entry.outcome === "aborted" ? { outcome: entry.outcome } : {}) }];
    }
    const message = entry.message as { type?: string; content?: string; images?: readonly PraxaTranscriptImage[] } | undefined;
    return entry.kind === "send-message" && message?.type === "text" && typeof message.content === "string"
      ? [{ ...base, ...live, kind: "assistant-text", text: message.content || (message.images?.length ? "[Image]" : "") }] : [];
  });
}
