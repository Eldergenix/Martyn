import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { parseSubmitInput, parseQueueSubmitInput, PraxaError, type PraxaClient, type QueueSubmitInput, type Submission } from "@praxa/sdk";
import { IdempotencyKeySchema, type AdmissionReceipt, type UserMessage } from "@praxa/agent-sdk/contracts";
import type { PraxaCatalogAddress } from "./praxa-catalog.js";
import { preparePraxaMessage } from "./praxa-transcript-attachments.js";
import { praxaTranscriptRichText, type PraxaTranscriptPresentationStore } from "./praxa-transcript-presentation.js";
import { praxaMessageAccounts } from "./praxa-message-accounts.js";
import { PraxaTranscriptDeliveryError } from "./praxa-transcript-send.js";
import type { PraxaTranscriptLatency } from "./praxa-transcript-latency.js";

type Request = Record<string, unknown>;
type Attempt = { fingerprint: string; posted: boolean; receipt?: AdmissionReceipt;
  pending?: Promise<AdmissionReceipt>; rejection?: PraxaTranscriptDeliveryError };
export const praxaPlatformExecutionTerminal = (status: Submission["status"]) => ["completed", "cancelled", "failed"].includes(status);

export function assertPraxaPlatformSubmission(address: PraxaCatalogAddress, item: Submission, original?: Submission): void {
  if (item.conversationId !== address.conversationId || original && (item.id !== original.id
    || item.model !== original.model || item.createdAt !== original.createdAt || item.idempotencyKey !== original.idempotencyKey)) {
    throw new Error("The saved submission identity changed.");
  }
}
function uncertain(cause?: unknown): PraxaTranscriptDeliveryError {
  return new PraxaTranscriptDeliveryError("admission-unconfirmed",
    "Delivery is unconfirmed. Check this original message before retrying; it has not been sent again.",
    cause instanceof PraxaError ? cause.code : undefined, cause);
}
function rejected(cause: unknown): PraxaTranscriptDeliveryError {
  return new PraxaTranscriptDeliveryError("admission-rejected", cause instanceof Error ? cause.message : "The message could not be prepared.",
    cause instanceof PraxaError ? cause.code : undefined, cause);
}
function noEffect(cause: unknown): boolean {
  const details = cause instanceof PraxaError ? cause.details : undefined;
  return details !== null && typeof details === "object" && !Array.isArray(details)
    && (details as Record<string, unknown>).admissionEffect === "none" && (details as Record<string, unknown>).noEffect === true;
}
function directRecipient(richText: string | undefined, address: PraxaCatalogAddress): void {
  if (!richText) return;
  const visit = (value: unknown): void => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const node = value as { type?: unknown; attrs?: { id?: unknown }; content?: unknown[] };
    const id = node.attrs?.id;
    if (node.type === "mention" && typeof id === "string" && !id.startsWith("mcp:")
      && id !== address.agentId && id !== address.desktopId) throw new Error("Open a group chat to address another agent.");
    if (Array.isArray(node.content)) node.content.forEach(visit);
  };
  visit(JSON.parse(richText));
}

/** Only the first explicit POST can admit work; reads recover the original immutable identity. */
export function createPraxaPlatformDelivery(options: {
  client: PraxaClient; assertCurrent: () => void; presentations?: PraxaTranscriptPresentationStore;
  latency?: PraxaTranscriptLatency;
  getSelectedAccountId?: (address: PraxaCatalogAddress, signal?: AbortSignal) => Promise<string | undefined>;
  admitted: (address: PraxaCatalogAddress, submission: Submission) => AdmissionReceipt;
  cancelled: (address: PraxaCatalogAddress, submissions: Submission[]) => void;
}) {
  const attempts = new Map<string, Attempt>();
  const queuedAdmission = typeof options.client.conversations.enqueue === "function";
  const fence = (signal?: AbortSignal) => { signal?.throwIfAborted(); options.assertCurrent(); };
  async function lookup(address: PraxaCatalogAddress, nonce: string, signal?: AbortSignal) {
    fence(signal);
    const item = await options.client.submissions.byKey(address.conversationId, nonce, signal ? { signal } : {}); fence(signal);
    if (item) { assertPraxaPlatformSubmission(address, item); if (item.idempotencyKey !== nonce) throw new Error("The saved request identity changed."); }
    return item;
  }
  async function reconcile(address: PraxaCatalogAddress, item: Submission, signal?: AbortSignal): Promise<Submission> {
    if (item.status !== "outcome_unknown") return item;
    // A failed reconciliation read cannot hide an already admitted turn or block Stop.
    let updated: Submission;
    try { updated = await options.client.submissions.get(item.id, signal ? { signal } : {}); }
    catch { fence(signal); return item; }
    fence(signal); assertPraxaPlatformSubmission(address, updated, item); return updated;
  }
  async function submit(address: PraxaCatalogAddress, input: QueueSubmitInput, signal?: AbortSignal) {
    const stopped = new AbortController();
    const readSignal = signal ? AbortSignal.any([signal, stopped.signal]) : stopped.signal;
    const durable = new Promise<{ item: Submission; recovered: boolean }>(resolve => {
      // The POST can still be starting the runtime after its admission is durable.
      // A matching GET can release the composer and start observation without another POST.
      void (async () => {
        for (let attempt = 0; attempt < 20; attempt += 1) {
          await delay(750, undefined, { signal: readSignal });
          let found: Submission | null;
          try { found = await lookup(address, input.idempotencyKey, readSignal); }
          catch { fence(readSignal); continue; }
          if (found && (input.model === undefined || found.model === input.model)) { resolve({ item: found, recovered: true }); return; }
        }
      })().catch(() => { /* Read failures and cancellation cannot replace the pending POST's outcome. */ });
    });
    try {
      // Promise.race retains a rejection handler for a late POST failure after the GET wins.
      return await Promise.race([
        (queuedAdmission
          ? options.client.conversations.enqueue(address.conversationId, input, signal ? { signal } : {})
          : options.client.conversations.submit(address.conversationId, parseSubmitInput(input), signal ? { signal } : {}))
          .then(item => ({ item, recovered: false })),
        durable,
      ]);
    } finally { stopped.abort(); }
  }
  async function send(address: PraxaCatalogAddress, request: Request, signal?: AbortSignal): Promise<AdmissionReceipt> {
    fence(signal);
    let nonce: string;
    try { nonce = IdempotencyKeySchema.parse(request.clientNonce); } catch (cause) { throw rejected(cause); }
    options.latency?.begin(nonce, address.desktopId, typeof request.latencyStartEpochMs === "number" ? request.latencyStartEpochMs
      : typeof request.enterEpochMs === "number" ? request.enterEpochMs : undefined);
    options.latency?.resolved(nonce, address);
    const key = `${address.conversationId}:${nonce}`;
    let previous = attempts.get(key);
    let message: UserMessage, richText: string | undefined, accounts: ReturnType<typeof praxaMessageAccounts>;
    try {
      message = await preparePraxaMessage(request, () => fence(signal), signal);
      richText = praxaTranscriptRichText(request.richText); accounts = praxaMessageAccounts(richText, address.conversationId);
      directRecipient(richText, address);
      if (accounts.length > 1) throw new Error("Choose one connected account for this request.");
      if (accounts.length) message = { ...message, connectorAccounts: accounts };
      if (request.recipientParticipantId !== undefined) throw new Error("Use an authorized group chat to select another participant.");
      if (message.attachments?.some(image => image.mimeType === "image/gif")) throw new Error("Attach a PNG, JPEG, or WebP image in this chat.");
      options.latency?.mark(nonce, "coordinator-prepared");
    } catch (cause) {
      fence(); previous = attempts.get(key); throw previous?.posted || previous?.receipt ? uncertain(cause) : rejected(cause);
    }
    // Image reads yield; another renderer call may have claimed this key during preparation.
    previous = attempts.get(key);
    const fingerprint = createHash("sha256").update(JSON.stringify([message, richText, accounts, request.model ?? null])).digest("hex");
    if (previous && previous.fingerprint !== fingerprint) throw uncertain(new Error("NONCE_DIGEST_MISMATCH"));
    const attempt: Attempt = previous ?? { fingerprint, posted: false }; attempts.set(key, attempt);
    if (attempt.receipt) return attempt.receipt;
    if (attempt.pending) return attempt.pending;
    const pending = (async () => {
      try { options.presentations?.assertMatches(address, nonce, message, richText); }
      catch (cause) { throw uncertain(cause); }
      let found: Submission | null = null;
      // The intake transaction resolves a fresh key and its saved choices atomically.
      // An uncertain earlier dispatch remains read-only, including after a lost reply.
      if (!queuedAdmission || attempt.posted) {
        options.latency?.mark(nonce, "coordinator-lookup");
        try { found = await lookup(address, nonce, signal); } catch (cause) { throw uncertain(cause); }
        options.latency?.mark(nonce, "coordinator-lookup-complete");
      }
      if (found) {
        if (typeof request.model === "string" && found.model !== request.model) throw uncertain(new Error("NONCE_DIGEST_MISMATCH"));
        attempt.receipt = options.admitted(address, await reconcile(address, found, signal));
        options.latency?.receipt(nonce, address, attempt.receipt, true); return attempt.receipt;
      }
      if (attempt.posted) throw uncertain();
      let input: QueueSubmitInput;
      try {
        if (queuedAdmission) {
          // Default model and saved account are selected once at durable server
          // intake. Current authorization is still checked there and at execution.
          input = parseQueueSubmitInput({ message: message.body, idempotencyKey: nonce,
            ...(request.model === undefined ? {} : { model: request.model }),
            ...(accounts[0] ? { selectedAccountId: accounts[0].accountId } : {}),
            ...(message.attachments?.length ? { inlineImages: message.attachments.map(image => ({
              mimeType: image.mimeType, contentBase64: image.data, ...(image.filename ? { filename: image.filename } : {}),
            })) } : {}) });
        } else {
          // Both reads are required before admission, but neither depends on the other.
          // Keep them after recovery so an existing submission retains its original account.
          const [models, selectedAccountId] = await Promise.all([
            (async () => {
              const models = await options.client.models.list(signal ? { signal } : {}); fence(signal);
              options.latency?.mark(nonce, "coordinator-models-complete"); return models;
            })(),
            (async () => {
              const selected = accounts[0]?.accountId ?? await options.getSelectedAccountId?.(address, signal); fence(signal);
              options.latency?.mark(nonce, "coordinator-accounts-complete"); return selected;
            })(),
          ]);
          fence(signal);
          const model = models.find(model => model.id === request.model) ?? (request.model === undefined ? models[0] : undefined);
          if (!model) throw new Error("No selected model route is available for this account.");
          // Validate the exact platform payload, including its aggregate image limit, before fencing any POST.
          input = parseSubmitInput({ message: message.body, idempotencyKey: nonce, model: model.id,
            ...(selectedAccountId ? { selectedAccountId } : {}),
            ...(message.attachments?.length ? { inlineImages: message.attachments.map(image => ({
              mimeType: image.mimeType, contentBase64: image.data, ...(image.filename ? { filename: image.filename } : {}),
            })) } : {}) });
        }
        options.presentations?.retain(address, nonce, message, richText); fence(signal);
      } catch (cause) { attempt.rejection = rejected(cause); throw attempt.rejection; }
      delete attempt.rejection; attempt.posted = true;
      try {
        options.latency?.mark(nonce, "coordinator-post");
        const { item, recovered } = await submit(address, input, signal); fence(signal);
        assertPraxaPlatformSubmission(address, item);
        if (item.idempotencyKey !== nonce || input.model !== undefined && item.model !== input.model) throw new Error("The admission identity changed.");
        attempt.receipt = options.admitted(address, await reconcile(address, item, signal));
        options.latency?.receipt(nonce, address, attempt.receipt, recovered); return attempt.receipt;
      } catch (cause) {
        fence();
        if (noEffect(cause)) { attempt.posted = false; attempt.rejection = rejected(cause); throw attempt.rejection; }
        const recovered = await lookup(address, nonce, signal).catch(() => null);
        if (recovered) {
          if (input.model !== undefined && recovered.model !== input.model) throw uncertain(new Error("NONCE_DIGEST_MISMATCH"));
          attempt.receipt = options.admitted(address, await reconcile(address, recovered, signal));
          options.latency?.receipt(nonce, address, attempt.receipt, true); return attempt.receipt;
        }
        throw uncertain(cause);
      }
    })();
    attempt.pending = pending;
    try { return await pending; } finally { if (attempt.pending === pending) delete attempt.pending; }
  }
  return {
    send,
    async status(address: PraxaCatalogAddress, request: Request, signal?: AbortSignal) {
      const nonce = IdempotencyKeySchema.parse(request.clientNonce), found = await lookup(address, nonce, signal);
      const refusal = attempts.get(`${address.conversationId}:${nonce}`)?.rejection;
      if (!found && !refusal) return { outcome: "unknown-durability" };
      const item = found ? await reconcile(address, found, signal) : undefined;
      const receipt = item ? options.admitted(address, item) : undefined;
      return { outcome: "found", record: { accountSlot: typeof request.accountSlot === "string" ? request.accountSlot : "",
        clientNonce: nonce, agentId: address.desktopId, status: item ? "accepted" : "rejected",
        acceptedAtMs: item ? Date.parse(item.createdAt) : null, echoEntryId: null, rejectionCode: item ? null : refusal!.nativeCode ?? "admission-rejected",
        submissionId: item?.id ?? null, ...(receipt ? { receipt } : {}) } };
    },
    async cancel(address: PraxaCatalogAddress, request: Request, signal?: AbortSignal) {
      fence(signal);
      const nonce = request.clientNonce === undefined ? undefined : IdempotencyKeySchema.parse(request.clientNonce);
      const matched = nonce ? [await lookup(address, nonce, signal)].filter((item): item is Submission => item !== null)
        : await options.client.conversations.submissions(address.conversationId, { limit: 200, ...(signal ? { signal } : {}) });
      fence(signal); const cancelled: Submission[] = [];
      for (const item of matched) {
        assertPraxaPlatformSubmission(address, item);
        if (praxaPlatformExecutionTerminal(item.status)) continue;
        const updated = await options.client.submissions.cancel(item.id, signal ? { signal } : {}); fence(signal);
        assertPraxaPlatformSubmission(address, updated, item); cancelled.push(updated);
      }
      options.cancelled(address, cancelled);
      return { cancelRequested: cancelled.length > 0, cancelled: cancelled.length > 0 && cancelled.every(item => item.status === "cancelled"),
        submissionIds: cancelled.map(item => item.id), clientNonces: cancelled.map(item => item.idempotencyKey) };
    },
    dispose: () => attempts.clear(),
  };
}
