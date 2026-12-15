import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DesktopImportRequest, DesktopImportResult, PraxaClient } from "@praxa/agent-sdk";
import type { PraxaDesktopSession } from "../shared/node/praxa-agent-client.js";
import type { PraxaDesktopImportStatus } from "../shared/praxa-desktop-import.js";
import { assertLegacyDesktopOwner } from "../shared/node/praxa-desktop-owner.js";
export type { PraxaDesktopImportStatus } from "../shared/praxa-desktop-import.js";

export interface PraxaDesktopCapture {
  readonly request: DesktopImportRequest;
  readonly profileConversations: Readonly<Record<string, string>>;
  readonly sourceIds?: Readonly<Record<string, string>>;
}
export interface PraxaDesktopImportProjection {
  readonly aliases: ReadonlyMap<string, string>;
  readonly preferredConversations: ReadonlyMap<string, string>;
}
type Field = "agents" | "conversations" | "messages";
type Batch = { digest: string; field: Field; count: number };
interface Journal {
  version: 1;
  userId: string;
  accountScope: string;
  apiUrl: string;
  productId: string;
  sourceNamespace: string;
  complete: boolean;
  aliases: Record<string, string>;
  preferredConversations: Record<string, string>;
  sourceProfiles?: Record<string, string>;
  sourceConversations?: Record<string, string>;
  sourceDigest?: string;
  acknowledgedBatches?: Record<string, Batch>;
  inFlight?: Batch;
  countsKnown?: boolean;
  totals?: PraxaDesktopImportStatus["totals"];
}
interface ImportOptions {
  readonly enabled?: boolean;
  readonly client: PraxaClient;
  readonly session: PraxaDesktopSession;
  readonly dataDir: string;
  readonly capture: () => Promise<PraxaDesktopCapture>;
  readonly assertCurrent: () => void;
  /** Fences the API, product, account and session generation around async steps. */
  readonly assertBoundSession: () => Promise<void>;
  readonly signal: AbortSignal;
  readonly postEvent: (family: string, payload: unknown) => void;
  readonly onAcknowledged: (projection: PraxaDesktopImportProjection, signal: AbortSignal) => Promise<void>;
}

function digest(value: unknown): string {
  const encoded = JSON.stringify(value);
  if (encoded === undefined) throw new Error("The retained desktop import identity is missing.");
  return createHash("sha256").update(encoded).digest("hex");
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("The retained desktop import journal is malformed. Its local copy has been kept.");
  return value as Record<string, unknown>;
}
function idMap(value: unknown, keyLimit = 32768): Record<string, string> {
  const entries = Object.entries(record(value));
  if (entries.some(([key, id]) => !key || key.length > keyLimit || typeof id !== "string" || !id || id.length > 200)) {
    throw new Error("The retained desktop import journal has invalid acknowledged identities. Its local copy has been kept.");
  }
  return Object.assign(Object.create(null), Object.fromEntries(entries)) as Record<string, string>;
}
function batchValue(value: unknown, key?: string): Batch {
  const item = record(value);
  if (typeof item.digest !== "string" || !/^[a-f0-9]{64}$/.test(item.digest) || key !== undefined && key !== item.digest
    || !["agents", "conversations", "messages"].includes(String(item.field))
    || typeof item.count !== "number" || !Number.isSafeInteger(item.count) || item.count < 1 || item.count > 250) {
    throw new Error("The retained desktop import journal has an invalid batch acknowledgement. Its local copy has been kept.");
  }
  return { digest: item.digest, field: item.field as Field, count: item.count };
}
function totalsValue(value: unknown): NonNullable<PraxaDesktopImportStatus["totals"]> {
  const item = record(value);
  if (["agents", "conversations", "messages"].some(field => typeof item[field] !== "number" || !Number.isSafeInteger(item[field]) || (item[field] as number) < 0)) {
    throw new Error("The retained desktop import journal has invalid source counts. Its local copy has been kept.");
  }
  return { agents: item.agents as number, conversations: item.conversations as number, messages: item.messages as number };
}
function readJournal(path: string, session: PraxaDesktopSession): Journal | undefined {
  if (!existsSync(path)) return undefined;
  if (statSync(path).size > 32 * 1024 * 1024) throw new Error("The retained desktop import journal exceeds its read limit. Its local copy has been kept.");
  const value = record(JSON.parse(readFileSync(path, "utf8")));
  if (value.version !== 1 || value.userId !== session.userId || value.accountScope !== session.accountScope
    || value.apiUrl !== session.apiUrl || value.productId !== session.productId) throw new Error("The retained desktop import journal belongs to a different account, API or product. Its local copy has been kept.");
  if (typeof value.sourceNamespace !== "string" || !/^[A-Za-z0-9_.:-]{1,160}$/.test(value.sourceNamespace) || typeof value.complete !== "boolean"
    || value.sourceDigest !== undefined && (typeof value.sourceDigest !== "string" || !/^[a-f0-9]{64}$/.test(value.sourceDigest))
    || value.countsKnown !== undefined && typeof value.countsKnown !== "boolean") throw new Error("The retained desktop import journal is malformed. Its local copy has been kept.");
  const batches = value.acknowledgedBatches === undefined ? undefined : Object.assign(Object.create(null),
    Object.fromEntries(Object.entries(record(value.acknowledgedBatches)).map(([key, batch]) => [key, batchValue(batch, key)]))) as Record<string, Batch>;
  return { version: 1, userId: session.userId, accountScope: session.accountScope, apiUrl: session.apiUrl, productId: session.productId,
    sourceNamespace: value.sourceNamespace, complete: value.complete, aliases: idMap(value.aliases), preferredConversations: idMap(value.preferredConversations, 200),
    ...(value.sourceProfiles === undefined ? {} : { sourceProfiles: idMap(value.sourceProfiles, 256) }),
    ...(value.sourceConversations === undefined ? {} : { sourceConversations: idMap(value.sourceConversations, 256) }),
    ...(typeof value.sourceDigest === "string" ? { sourceDigest: value.sourceDigest } : {}),
    ...(batches ? { acknowledgedBatches: batches } : {}), ...(value.inFlight === undefined ? {} : { inFlight: batchValue(value.inFlight) }),
    ...(typeof value.countsKnown === "boolean" ? { countsKnown: value.countsKnown } : {}),
    ...(value.totals === undefined ? {} : { totals: totalsValue(value.totals) }) };
}
function projection(journal?: Journal): PraxaDesktopImportProjection {
  return { aliases: new Map(Object.entries(journal?.aliases ?? {})), preferredConversations: new Map(Object.entries(journal?.preferredConversations ?? {})) };
}
function assignId(target: Record<string, string>, source: string, canonical: string): void {
  if (Object.hasOwn(target, source) && target[source] !== canonical) throw new Error("A desktop import acknowledgement changed an already confirmed identity. Its local data has been retained.");
  Object.defineProperty(target, source, { value: canonical, writable: true, enumerable: true, configurable: true });
}
function copyIds(value?: Record<string, string>): Record<string, string> { return Object.assign(Object.create(null), value); }

/** An unavailable legacy source never blocks the account's canonical cloud workspace. */
export function createPraxaDesktopImporter(options: ImportOptions) {
  const session = options.session;
  const enabled = options.enabled !== false;
  const path = join(options.dataDir, `praxa-desktop-import-${digest([session.apiUrl, session.productId, session.userId])}.json`);
  const lifetime = new AbortController();
  let disposed = false;
  let journal: Journal | undefined;
  let automatic = false;
  let running: Promise<PraxaDesktopImportStatus> | undefined;
  let status: PraxaDesktopImportStatus;
  function fence(signal?: AbortSignal): void {
    if (disposed) throw new Error("The Praxa desktop import account changed.");
    options.signal.throwIfAborted(); lifetime.signal.throwIfAborted(); signal?.throwIfAborted(); options.assertCurrent();
  }
  function snapshot(phase: PraxaDesktopImportStatus["phase"], error?: PraxaDesktopImportStatus["error"]): PraxaDesktopImportStatus {
    const counts = { agents: 0, conversations: 0, messages: 0, batches: 0 };
    for (const batch of Object.values(journal?.acknowledgedBatches ?? {})) { counts[batch.field] += batch.count; counts.batches++; }
    const known = journal === undefined || journal.countsKnown === true;
    return { phase, retryable: phase === "pending" || phase === "failed", legacyDataRetained: true, updatedAt: new Date().toISOString(),
      acknowledged: { aliases: Object.keys(journal?.aliases ?? {}).length, preferredConversations: Object.keys(journal?.preferredConversations ?? {}).length,
        agents: known ? counts.agents : null, conversations: known ? counts.conversations : null, messages: known ? counts.messages : null, batches: known ? counts.batches : null },
      ...(journal?.totals ? { totals: { ...journal.totals } } : {}), ...(error ? { error } : {}) };
  }
  function update(phase: PraxaDesktopImportStatus["phase"], error?: PraxaDesktopImportStatus["error"]): void {
    fence(); status = snapshot(phase, error); options.postEvent("praxa-desktop-import", status);
  }
  function currentStatus(): PraxaDesktopImportStatus { fence(); return { ...status, acknowledged: { ...status.acknowledged },
    ...(status.totals ? { totals: { ...status.totals } } : {}), ...(status.error ? { error: { ...status.error } } : {}) }; }
  function currentAliases(): { aliases: Record<string, string> } { fence(); return { aliases: { ...journal?.aliases } }; }
  function save(next: Journal, signal: AbortSignal): void {
    fence(signal);
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, JSON.stringify(next), { encoding: "utf8", flag: "wx", mode: 0o600 });
      fence(signal); renameSync(temporary, path); journal = next;
    } catch (error) { try { unlinkSync(temporary); } catch {} throw error; }
  }
  async function bound(signal: AbortSignal): Promise<void> { fence(signal); await options.assertBoundSession(); fence(signal); }
  async function adopt(signal: AbortSignal): Promise<void> {
    await bound(signal); await options.onAcknowledged(projection(journal), signal); await bound(signal);
    options.postEvent("praxa-desktop-import-aliases", currentAliases());
  }
  fence();
  if (!enabled) status = snapshot("disabled");
  else try {
    journal = readJournal(path, session); fence();
    automatic = journal === undefined;
    status = snapshot(journal?.complete ? "complete" : journal ? "failed" : "pending", journal && !journal.complete
      ? { stage: "import", message: "The previous desktop import was interrupted. Confirmed batches are saved; retry explicitly to resume the retained source." } : undefined);
  } catch (error) {
    fence(); status = snapshot("failed", { stage: "journal", message: error instanceof Error ? error.message : String(error) });
  }
  const initialProjection = projection(journal);

  async function attempt(signal: AbortSignal): Promise<PraxaDesktopImportStatus> {
    let stage: NonNullable<PraxaDesktopImportStatus["error"]>["stage"] = "journal";
    try {
      await bound(signal);
      journal = readJournal(path, session); fence(signal);
      stage = "projection"; await adopt(signal);
      if (journal?.complete) { update("complete"); return currentStatus(); }
      stage = "capture"; update("capturing");
      const capture = await options.capture(); await bound(signal);
      const source = capture.request;
      if (!source || !Array.isArray(source.agents) || !Array.isArray(source.conversations) || !Array.isArray(source.messages)
        || typeof source.sourceNamespace !== "string" || !/^[A-Za-z0-9_.:-]{1,160}$/.test(source.sourceNamespace)) throw new Error("The retained desktop capture is malformed. Its local copy has been kept.");
      if (!source.agents.length && !source.conversations.length && !source.messages.length) {
        if (journal) throw new Error("The unfinished desktop import source is unavailable. Its prior acknowledgements and local journal have been kept.");
        update("no-source"); return currentStatus();
      }
      assertLegacyDesktopOwner(options.dataDir, session.accountScope); fence(signal);
      if (journal && journal.sourceNamespace !== source.sourceNamespace) throw new Error("The retained desktop source changed. Its data has not been replaced.");
      const sourceDigest = digest([source, capture.profileConversations, capture.sourceIds ?? {}]);
      if (journal?.sourceDigest && journal.sourceDigest !== sourceDigest) throw new Error("The retained desktop source changed after an import attempt. The interrupted request will not be replayed against different data; its local copy has been kept.");
      const totals = { agents: source.agents.length, conversations: source.conversations.length, messages: source.messages.length };
      stage = "journal";
      save({ ...(journal ?? { version: 1, userId: session.userId, accountScope: session.accountScope, apiUrl: session.apiUrl, productId: session.productId,
        sourceNamespace: source.sourceNamespace, complete: false, aliases: {}, preferredConversations: {}, countsKnown: true }), sourceDigest, totals }, signal);
      const originalIds = new Map(Object.entries(capture.sourceIds ?? {}).map(([original, imported]) => [imported, original]));
      const profileConversationIds = new Set(Object.values(capture.profileConversations));
      const acknowledge = (result: DesktopImportResult, batch: Batch) => {
        const next: Journal = { ...journal!, aliases: copyIds(journal!.aliases), preferredConversations: copyIds(journal!.preferredConversations),
          sourceProfiles: copyIds(journal!.sourceProfiles), sourceConversations: copyIds(journal!.sourceConversations),
          acknowledgedBatches: { ...journal!.acknowledgedBatches, [batch.digest]: batch } };
        for (const item of result.agents) {
          assignId(next.sourceProfiles!, item.sourceId, item.id);
          assignId(next.aliases, originalIds.get(item.sourceId) ?? item.sourceId, item.id);
        }
        for (const item of result.conversations) {
          assignId(next.sourceConversations!, item.sourceId, item.id);
          if (!profileConversationIds.has(item.sourceId)) assignId(next.aliases, originalIds.get(item.sourceId) ?? item.sourceId, item.id);
        }
        for (const [profileId, sourceConversationId] of Object.entries(capture.profileConversations)) {
          const profile = next.sourceProfiles![capture.sourceIds?.[profileId] ?? profileId] ?? next.aliases[profileId];
          const conversation = next.sourceConversations![sourceConversationId];
          if (profile && conversation) assignId(next.preferredConversations, profile, conversation);
        }
        delete next.inFlight; save(next, signal);
      };
      async function send(field: Field, items: readonly unknown[], countLimit: number): Promise<void> {
        let batch: unknown[] = [], bytes = 0;
        const flush = async () => {
          if (!batch.length) return;
          const request = { sourceNamespace: source.sourceNamespace, agents: [], conversations: [], messages: [], [field]: batch } as DesktopImportRequest;
          const identity: Batch = { digest: digest(request), field, count: batch.length };
          if (!journal!.acknowledgedBatches?.[identity.digest]) {
            await bound(signal); assertLegacyDesktopOwner(options.dataDir, session.accountScope); fence(signal);
            if (journal!.inFlight && journal!.inFlight.digest !== identity.digest) throw new Error("The interrupted desktop batch no longer matches its retained request. No different batch was replayed.");
            stage = "journal"; save({ ...journal!, inFlight: identity }, signal);
            stage = "import"; update("importing");
            const result = await options.client.desktop.import(request, { signal }); await bound(signal);
            if (result.historyCount !== request.messages.length || ["agents", "conversations"].some(collection => {
              const expected = request[collection as "agents" | "conversations"].map(item => item.sourceId);
              const received = result[collection as "agents" | "conversations"].map(item => item.sourceId);
              return received.length !== expected.length || new Set(received).size !== received.length || expected.some(id => !received.includes(id));
            })) throw new Error("The desktop import acknowledgement is incomplete. Its local data has been retained.");
            stage = "journal"; acknowledge(result, identity);
            stage = "projection"; await adopt(signal); update("importing");
          }
          batch = []; bytes = 0;
        };
        for (const item of items) {
          const size = Buffer.byteLength(JSON.stringify(item), "utf8");
          if (size > 1_800_000) throw new Error("A retained desktop record exceeds the import limit. Its local copy has been kept.");
          if (batch.length >= countLimit || bytes + size > 1_800_000) await flush();
          batch.push(item); bytes += size + 1;
        }
        await flush();
      }
      await send("agents", source.agents, 50);
      await send("conversations", source.conversations, 100);
      await send("messages", source.messages, 250);
      await bound(signal); stage = "journal";
      if (journal!.inFlight) throw new Error("The interrupted desktop batch was not found in the retained source. Its saved request has been kept.");
      save({ ...journal!, complete: true, countsKnown: true }, signal); update("complete");
    } catch (error) {
      fence(); update("failed", { stage, message: (error instanceof Error ? error.message : String(error)).slice(0, 4000) });
    }
    return currentStatus();
  }
  function run(signal?: AbortSignal): Promise<PraxaDesktopImportStatus> {
    fence(signal);
    if (running) return running;
    const requestSignal = AbortSignal.any([options.signal, lifetime.signal, ...(signal ? [signal] : [])]);
    const work = attempt(requestSignal);
    running = work;
    void work.finally(() => { if (running === work) running = undefined; }).catch(() => {});
    return work;
  }
  return {
    initialProjection,
    getProjection: () => { fence(); return projection(journal); },
    getStatus: currentStatus,
    getAliases: currentAliases,
    start() {
      fence(); options.postEvent("praxa-desktop-import", currentStatus()); options.postEvent("praxa-desktop-import-aliases", currentAliases());
      if (automatic) { automatic = false; void run().catch(() => {}); }
    },
    retry(signal?: AbortSignal) {
      fence(signal);
      if (!enabled || status.phase === "complete" || status.phase === "no-source") return Promise.resolve(currentStatus());
      automatic = false; return run(signal);
    },
    dispose() { if (disposed) return; disposed = true; lifetime.abort(); },
  };
}

/** One explicitly requested import; callers can inspect the journal before retrying. */
export async function importPraxaDesktop(options: Omit<ImportOptions, "signal" | "assertBoundSession" | "postEvent" | "onAcknowledged"> & { readonly signal?: AbortSignal }): Promise<PraxaDesktopImportProjection> {
  const importer = createPraxaDesktopImporter({ ...options, signal: options.signal ?? new AbortController().signal,
    assertBoundSession: async () => options.assertCurrent(), postEvent: () => {}, onAcknowledged: async () => {} });
  try {
    const status = await importer.retry(options.signal);
    if (status.phase === "failed") throw new Error(status.error?.message ?? "The retained desktop import is pending.");
    return importer.getProjection();
  } finally { importer.dispose(); }
}

export type PraxaDesktopImporter = ReturnType<typeof createPraxaDesktopImporter>;
