import { createHash } from "node:crypto";
import { PraxaApiError, type PraxaClient } from "@praxa/agent-sdk";
import { IdSchema, IdempotencyKeySchema, type AdmissionReceipt, type Submission, type SubmissionLookup,
  type UserMessage } from "@praxa/agent-sdk/contracts";
import type { PraxaCatalogAddress } from "./praxa-catalog.js";
import { preparePraxaMessage } from "./praxa-transcript-attachments.js";
import { assertPraxaMessageAccounts, praxaMessageAccounts } from "./praxa-message-accounts.js";
import type { PraxaTranscriptLatency } from "./praxa-transcript-latency.js";
import { praxaTranscriptRichText, type PraxaTranscriptPresentationStore } from "./praxa-transcript-presentation.js";

type Request = Record<string, unknown>;
type Attempt = { fingerprint: string; address: PraxaCatalogAddress; recipientParticipantId?: string;
  state: "fresh" | "unconfirmed" | "admitted"; receipt?: AdmissionReceipt; composedAtMs?: number };
export class PraxaTranscriptDeliveryError extends Error {
  constructor(readonly code: "admission-unconfirmed" | "admission-rejected", message: string,
    readonly nativeCode?: string, cause?: unknown) {
    super(nativeCode ? `${message} (${nativeCode})` : message, cause === undefined ? undefined : { cause });
    this.name = "PraxaTranscriptDeliveryError";
  }
}
export interface PraxaTranscriptSendOptions {
  readonly latency?: PraxaTranscriptLatency;
  readonly getObservationPhase?: (desktopId: string, agentId: string) => string | undefined;
  readonly client: PraxaClient;
  readonly presentations?: PraxaTranscriptPresentationStore;
  readonly assertCurrent: () => void;
  readonly resolveConversation: (desktopId: string, signal?: AbortSignal) => Promise<PraxaCatalogAddress>;
  readonly getActiveId: () => string;
  readonly attach: (address: PraxaCatalogAddress) => void;
  readonly noteSubmission: (desktopId: string, submission: Submission) => void;
  readonly noteReceipt: (desktopId: string, agentId: string, clientNonce: string, receipt: AdmissionReceipt, composedAtMs?: number) => void;
  readonly refresh: (desktopId: string) => void;
  readonly sendTimeoutMs?: number;
  readonly statusTimeoutMs?: number;
}

function desktopId(request: Request, activeId: string): string {
  return IdSchema.parse(request.agentId ?? request.id ?? activeId);
}
function failure(cause: unknown): string {
  return cause instanceof Error ? cause.message.slice(0, 2_000) : "The request could not be confirmed.";
}
function unconfirmed(message: string, cause?: unknown): PraxaTranscriptDeliveryError {
  return new PraxaTranscriptDeliveryError("admission-unconfirmed", message,
    cause instanceof PraxaApiError ? cause.code : undefined, cause);
}
async function waitUntilAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  let abort!: () => void;
  const stopped = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason ?? new Error("The delivery request was cancelled."));
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
  });
  try { return await Promise.race([work, stopped]); }
  finally { signal.removeEventListener("abort", abort); }
}
function receiptSubmission(lookup: SubmissionLookup, address: PraxaCatalogAddress, nonce: string): Submission | null {
  const submission = lookup.submission;
  if (submission && (submission.conversationId !== address.conversationId || submission.agentId !== address.agentId
    || submission.idempotencyKey !== nonce || submission.productId !== address.productId)) {
    throw new Error("The recovered submission does not match this account's original request.");
  }
  return submission;
}
function addressedAgents(richText: unknown): string[] {
  if (typeof richText !== "string" || !richText) return [];
  let root: unknown;
  try { root = JSON.parse(richText); } catch { throw new Error("The message's rich text could not be read."); }
  const found = new Set<string>();
  const walk = (value: unknown, depth = 0): void => {
    if (depth > 40 || !value || typeof value !== "object") return;
    if (Array.isArray(value)) { for (const child of value) walk(child, depth + 1); return; }
    const node = value as Record<string, unknown>;
    if (node.type === "mention" && node.attrs && typeof node.attrs === "object") {
      const attrs = node.attrs as Record<string, unknown>;
      if (typeof attrs.id === "string" && !attrs.id.startsWith("mcp:")) found.add(attrs.id);
    }
    if (Array.isArray(node.content)) walk(node.content, depth + 1);
  };
  walk(root); return [...found];
}
function recipient(address: PraxaCatalogAddress, request: Request): { address: PraxaCatalogAddress; recipientParticipantId?: string } {
  const mentions = addressedAgents(request.richText);
  if (address.kind === "direct") {
    if (request.recipientParticipantId !== undefined || mentions.some(id => id !== address.agentId && id !== address.desktopId)) {
      throw new Error("Open an authorized group chat to address another agent.");
    }
    return { address };
  }
  const members = address.participants.filter(item => item.kind === "agent" && item.state === "active"
    && item.conversationId === address.conversationId && item.agentId);
  if (mentions.length > 1) throw new Error("Choose one active agent recipient for this message.");
  const selected = request.recipientParticipantId !== undefined
    ? members.find(item => item.id === request.recipientParticipantId)
    : mentions.length ? members.find(item => item.agentId === mentions[0] || item.id === mentions[0])
      : members.find(item => item.agentId === address.agentId) ?? members[0];
  if (!selected?.agentId) throw new Error("The message recipient is no longer an active agent in this group.");
  return { address: { ...address, agentId: selected.agentId }, recipientParticipantId: selected.id };
}

/** Admission keys and exact submission reads are supplied by the existing renderer journal and shared API. */
export function createPraxaTranscriptSender(options: PraxaTranscriptSendOptions) {
  const attempts = new Map<string, Attempt>(), inFlight = new Map<string, Promise<unknown>>();
  let disposed = false;
  const fence = (signal?: AbortSignal) => { if (disposed) throw new Error("The account sender was closed."); signal?.throwIfAborted(); options.assertCurrent(); };
  async function bounded<T>(kind: "send" | "status", originalSignal: AbortSignal | undefined,
    operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const configured = kind === "send" ? options.sendTimeoutMs : options.statusTimeoutMs;
    const duration = configured !== undefined && Number.isFinite(configured) && configured > 0
      ? Math.min(configured, 60_000) : kind === "send" ? 45_000 : 20_000;
    const deadline = new AbortController();
    const signal = originalSignal ? AbortSignal.any([originalSignal, deadline.signal]) : deadline.signal;
    const timer = setTimeout(() => deadline.abort(unconfirmed(
      "Delivery remains unconfirmed. The request deadline elapsed; check the original message before retrying.")), duration);
    try { return await waitUntilAbort(operation(signal), signal); }
    catch (cause) {
      if (signal.aborted) {
        fence();
        throw cause instanceof PraxaTranscriptDeliveryError && cause.code === "admission-unconfirmed" ? cause
          : unconfirmed("Delivery remains unconfirmed. The request was cancelled; check the original message before retrying.", cause);
      }
      throw cause;
    } finally { clearTimeout(timer); }
  }
  async function lookup(address: PraxaCatalogAddress, nonce: string, signal?: AbortSignal): Promise<SubmissionLookup> {
    fence(signal);
    const result = await options.client.submissions.byKey({ agentId: address.agentId,
      conversationId: address.conversationId, idempotencyKey: nonce }, signal ? { signal } : {});
    fence(signal); receiptSubmission(result, address, nonce);
    return result;
  }
  function adopt(address: PraxaCatalogAddress, nonce: string, receipt: AdmissionReceipt, submission?: Submission | null, recovered = false): void {
    options.latency?.receipt(nonce, address, receipt, recovered);
    fence(); options.noteReceipt(address.desktopId, address.agentId, nonce, receipt,
      attempts.get(`${address.desktopId}:${nonce}`)?.composedAtMs);
    if (submission) options.noteSubmission(address.desktopId, submission);
    options.refresh(address.desktopId);
  }
  function admissionResult(address: PraxaCatalogAddress, nonce: string, found: SubmissionLookup, cause?: unknown): AdmissionReceipt | undefined {
    const submission = receiptSubmission(found, address, nonce);
    if (found.receipt) { adopt(address, nonce, found.receipt, submission, true); return found.receipt; }
    if (submission) options.noteSubmission(address.desktopId, submission);
    if (found.noEffect) throw new PraxaTranscriptDeliveryError("admission-rejected",
      submission?.error?.message ?? "The original message was rejected before admission.", submission?.error?.code);
    if (submission) throw new PraxaTranscriptDeliveryError("admission-unconfirmed",
      "Delivery remains unconfirmed. Inspect the original submission before sending it again.",
      submission.error?.code ?? (cause instanceof PraxaApiError ? cause.code : undefined), cause);
    return undefined;
  }
  async function deliver(attempt: Attempt, nonce: string, message: UserMessage, richText: string | undefined, signal?: AbortSignal): Promise<AdmissionReceipt> {
    let found: SubmissionLookup;
    options.latency?.mark(nonce, "coordinator-lookup");
    try { found = await lookup(attempt.address, nonce, signal); }
    catch (cause) { fence(signal); throw unconfirmed(`The original message's admission could not be checked. ${failure(cause)}`, cause); }
    options.latency?.mark(nonce, "coordinator-lookup-complete");
    if (found.submission && !found.receipt && !found.noEffect) attempt.state = "unconfirmed";
    const recovered = admissionResult(attempt.address, nonce, found);
    if (recovered) { attempt.state = "admitted"; attempt.receipt = recovered; return recovered; }
    if (attempt.state === "unconfirmed") throw unconfirmed("Delivery remains unconfirmed. A missing receipt does not prove the original message was not admitted.");
    try { await assertPraxaMessageAccounts(options.client, attempt.address.conversationId, message.connectorAccounts ?? [], () => fence(signal), signal); }
    catch (cause) { fence(signal); throw new PraxaTranscriptDeliveryError("admission-rejected", failure(cause), undefined, cause); }
    // Retain the exact editor document before the first POST. A recovered old admission cannot acquire invented formatting.
    options.presentations?.retain(attempt.address, nonce, message, richText, attempt.recipientParticipantId);
    fence(signal);
    // Fence the key before invoking the POST, including transports that ignore cancellation.
    attempt.state = "unconfirmed";
    try {
      fence(signal);
      options.latency?.mark(nonce, "coordinator-post");
      const receipt = await options.client.conversation({ agentId: attempt.address.agentId, conversationId: attempt.address.conversationId })
        .send({ message, idempotencyKey: nonce, ...(attempt.recipientParticipantId ? { recipientParticipantId: attempt.recipientParticipantId } : {}), ...(signal ? { signal } : {}) });
      fence(signal); attempt.state = "admitted"; attempt.receipt = receipt; adopt(attempt.address, nonce, receipt); return receipt;
    } catch (cause) {
      if (!attempt.receipt) attempt.state = "unconfirmed";
      if (cause instanceof PraxaApiError && cause.details?.admissionEffect === "none" && cause.details.noEffect === true) {
        throw new PraxaTranscriptDeliveryError("admission-rejected", failure(cause), cause.code, cause);
      }
      // One exact GET can recover a lost admission response. It never replays the POST.
      let recoveredLookup: SubmissionLookup | undefined;
      try { recoveredLookup = await lookup(attempt.address, nonce, signal); }
      catch { fence(signal); }
      // A successful lookup's no-effect verdict is definitive even when its error text is provider-specific.
      const verified = recoveredLookup && admissionResult(attempt.address, nonce, recoveredLookup, cause);
      if (verified) { attempt.state = "admitted"; attempt.receipt = verified; return verified; }
      fence(signal);
      throw unconfirmed(`Delivery unconfirmed. Check the original message's admission before retrying. ${failure(cause)}`, cause);
    }
  }
  async function send(request: Request, signal?: AbortSignal): Promise<AdmissionReceipt> {
    fence(signal);
    let nonce: string, requestedId: string;
    try { nonce = IdempotencyKeySchema.parse(request.clientNonce); requestedId = desktopId(request, options.getActiveId()); }
    catch (cause) { throw new PraxaTranscriptDeliveryError("admission-rejected", "The message's delivery key or chat address is invalid.", undefined, cause); }
    options.latency?.begin(nonce, requestedId, typeof request.latencyStartEpochMs === "number" ? request.latencyStartEpochMs
      : typeof request.enterEpochMs === "number" ? request.enterEpochMs : undefined);
    const resolved = await options.resolveConversation(requestedId, signal);
    options.latency?.resolved(nonce, resolved, options.getObservationPhase?.(resolved.desktopId, resolved.agentId));
    fence(signal); options.attach(resolved);
    const key = `${resolved.desktopId}:${nonce}`;
    const previous = attempts.get(key);
    let target: ReturnType<typeof recipient>, message: UserMessage, richText: string | undefined;
    try {
      richText = praxaTranscriptRichText(request.richText);
      target = recipient(resolved, request);
      options.latency?.resolved(nonce, target.address);
      message = await preparePraxaMessage(request, () => fence(signal), signal);
      const connectorAccounts = praxaMessageAccounts(richText, target.address.conversationId);
      if (connectorAccounts.length) message = { ...message, connectorAccounts };
      options.latency?.mark(nonce, "coordinator-prepared");
    } catch (cause) {
      fence(signal);
      throw previous ? unconfirmed(`The original delivery key remains fenced. ${failure(cause)}`, cause)
        : new PraxaTranscriptDeliveryError("admission-rejected", failure(cause), undefined, cause);
    }
    const fingerprint = createHash("sha256").update(JSON.stringify({ message, recipientParticipantId: target.recipientParticipantId, richText })).digest("hex");
    if (previous && previous.fingerprint !== fingerprint) throw unconfirmed("NONCE_DIGEST_MISMATCH: This delivery key already belongs to another message.");
    // A rejected post-restart conflict must not register its fingerprint as the original nonce's new owner.
    try { options.presentations?.assertMatches(target.address, nonce, message, richText, target.recipientParticipantId); }
    catch (cause) { fence(signal); throw unconfirmed(`The original delivery key remains fenced. ${failure(cause)}`, cause); }
    const composed = [request.composedAtMs, request.enterEpochMs].find(value => typeof value === "number" && Number.isFinite(value) && value > 0);
    const attempt = previous ?? { fingerprint, ...target, state: "fresh" as const,
      ...(typeof composed === "number" ? { composedAtMs: composed } : {}) };
    attempts.set(key, attempt);
    if (attempt.receipt) { fence(signal); return attempt.receipt; }
    const existing = inFlight.get(key);
    if (existing) {
      try { return await existing as AdmissionReceipt; }
      catch (cause) { fence(signal); throw cause instanceof PraxaTranscriptDeliveryError ? cause
        : unconfirmed(`Delivery unconfirmed. The original request was interrupted. ${failure(cause)}`, cause); }
    }
    const delivery = deliver(attempt, nonce, message, richText, signal);
    const pending = signal ? waitUntilAbort(delivery, signal) : delivery;
    inFlight.set(key, pending);
    try { return await pending; } finally { if (inFlight.get(key) === pending) inFlight.delete(key); }
  }
  async function matchingSubmissions(address: PraxaCatalogAddress, nonce: string | undefined, signal?: AbortSignal): Promise<Submission[]> {
    const rows: Submission[] = [], seen = new Set<string>(); let cursor: string | undefined;
    do {
      fence(signal);
      const page = await options.client.submissions.list({ conversationId: address.conversationId, limit: 100, cursor }, signal ? { signal } : {});
      fence(signal); rows.push(...page.items.filter(row => row.conversationId === address.conversationId && row.productId === address.productId
        && (address.kind === "room" || row.agentId === address.agentId) && (!nonce || row.idempotencyKey === nonce)));
      cursor = page.nextCursor;
      if (cursor && (seen.has(cursor) || seen.size >= 100)) throw new Error("The chat's submission records could not finish loading.");
      if (cursor) seen.add(cursor);
    } while (cursor && (!nonce || !rows.length));
    return rows;
  }
  async function status(request: Request, signal?: AbortSignal): Promise<unknown> {
    const address = await options.resolveConversation(desktopId(request, options.getActiveId()), signal);
    fence(signal);
    const nonce = IdempotencyKeySchema.parse(request.clientNonce);
    const attempt = attempts.get(`${address.desktopId}:${nonce}`);
    const candidates = attempt ? [attempt.address] : (await matchingSubmissions(address, nonce, signal)).map(row => ({ ...address, agentId: row.agentId }));
    const target = candidates[0] ?? recipient(address, {}).address;
    const found = await lookup(target, nonce, signal);
    if (!found.submission) return { outcome: "unknown-durability" };
    if (found.receipt) {
      if (attempt) { attempt.state = "admitted"; attempt.receipt = found.receipt; }
      adopt(target, nonce, found.receipt, found.submission, true);
    } else options.noteSubmission(address.desktopId, found.submission);
    return { outcome: "found", record: { accountSlot: typeof request.accountSlot === "string" ? request.accountSlot : "",
      clientNonce: nonce, agentId: address.desktopId, status: found.receipt ? "accepted" : found.noEffect ? "rejected" : "pending",
      acceptedAtMs: Date.parse(found.submission.acceptedAt), echoEntryId: null,
      rejectionCode: found.noEffect ? found.submission.error?.code ?? "admission-rejected" : null,
      submissionId: found.submission.id, ...(found.receipt ? { receipt: found.receipt } : {}) } };
  }
  async function cancel(request: Request, signal?: AbortSignal): Promise<unknown> {
    const address = await options.resolveConversation(desktopId(request, options.getActiveId()), signal);
    fence(signal);
    const nonce = request.clientNonce === undefined ? undefined : IdempotencyKeySchema.parse(request.clientNonce);
    const rows = await matchingSubmissions(address, nonce, signal);
    const active = rows.filter(row => !["completed", "cancelled", "failed"].includes(row.state));
    const requested: Submission[] = [];
    for (const row of active) {
      fence(signal);
      const result = await options.client.submissions.cancel(row.id, { reason: "Stopped from Praxa desktop", ...(signal ? { signal } : {}) });
      fence(signal); requested.push(result); options.noteSubmission(address.desktopId, result);
    }
    options.refresh(address.desktopId);
    return { cancelRequested: requested.length > 0, cancelled: requested.length > 0 && requested.every(row => row.state === "cancelled"),
      submissionIds: requested.map(row => row.id), clientNonces: requested.map(row => row.idempotencyKey) };
  }
  return { send: async (request: Request, signal?: AbortSignal) => {
    try { return await bounded("send", signal, current => send(request, current)); }
    catch (error) {
      if (typeof request.clientNonce === "string") options.latency?.mark(request.clientNonce,
        error instanceof PraxaTranscriptDeliveryError && error.code === "admission-rejected" ? "coordinator-rejected" : "coordinator-unconfirmed");
      throw error;
    }
  },
    status: (request: Request, signal?: AbortSignal) => bounded("status", signal, current => status(request, current)),
    cancel, dispose() { disposed = true; attempts.clear(); inFlight.clear(); } };
}
