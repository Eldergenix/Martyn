import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { ProductionServiceContext } from "../main-production-services.js";
import type { GatewayConnection } from "../box/gateway-descriptor-cache.js";
import { readExistingLocalDockerConnection } from "../box/local-docker-host-connector.js";
import { assertLegacyDesktopOwner } from "../../shared/node/praxa-desktop-owner.js";
import { readPraxaAgentSession } from "./praxa-agent-session.js";
import { projectPraxaDesktopMigration, type PraxaDesktopMigrationCapture } from "./praxa-desktop-migration-projection.js";

const MAX_JSON_BYTES = 64 * 1024 * 1024;
const record = (value: unknown): Record<string, unknown> | null => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;

async function localJson(path: string, assertCurrent: () => void): Promise<unknown> {
  assertCurrent();
  const chunks: Buffer[] = []; let size = 0;
  const stream = createReadStream(path);
  try {
    for await (const chunk of stream) {
      assertCurrent(); size += chunk.length;
      if (size > MAX_JSON_BYTES) throw new Error("The retained routed transcript exceeds the 64 MiB read limit. Its local copy has been kept.");
      chunks.push(chunk as Buffer);
    }
  } finally { stream.destroy(); }
  assertCurrent();
  return JSON.parse(Buffer.concat(chunks, size).toString("utf8"));
}
async function gatewayJson(connection: GatewayConnection, method: "listAgents" | "getAgentTranscript", args: unknown, assertCurrent: () => void): Promise<unknown> {
  assertCurrent();
  const response = await fetch(`${connection.baseUrl}/api/${method}`, { method: "POST", redirect: "error",
    headers: { "content-type": "application/json", "x-sand-slim-avatars": "1", ...(connection.headers ?? {}),
      ...(connection.token ? { authorization: `Bearer ${connection.token}` } : {}) },
    body: JSON.stringify(args), signal: AbortSignal.timeout(30_000),
  });
  assertCurrent();
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`The retained desktop ${method} read returned HTTP ${response.status}. Import is pending; its local copy has been kept.`);
  }
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_JSON_BYTES) { await response.body?.cancel(); throw new Error("The retained desktop response exceeds the 64 MiB read limit. Its local copy has been kept."); }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("The retained desktop read returned no data. Its local copy has been kept.");
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) {
      assertCurrent(); const next = await reader.read(); assertCurrent();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > MAX_JSON_BYTES) throw new Error("The retained desktop response exceeds the 64 MiB read limit. Its local copy has been kept.");
      chunks.push(next.value);
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  assertCurrent();
  return JSON.parse(Buffer.concat(chunks, size).toString("utf8"));
}

/** Reads an owned legacy profile. Never starts, resets, deletes or executes on its computer. */
export async function capturePraxaDesktopMigration(context: ProductionServiceContext): Promise<PraxaDesktopMigrationCapture> {
  const lifecycle = context.accountLifecycle;
  const accountScope = lifecycle.getAccountScope();
  const epoch = lifecycle.getGeneration?.() ?? 0;
  const assertCurrent = () => {
    if (!accountScope || !lifecycle.isSignedIn() || lifecycle.isAccountDeparting()
      || lifecycle.getAccountScope() !== accountScope || (lifecycle.getGeneration?.() ?? 0) !== epoch) {
      throw new Error("The signed-in Praxa account changed before its retained desktop import completed.");
    }
  };
  assertCurrent();
  const session = await readPraxaAgentSession(context); assertCurrent();
  if (session.accountScope !== accountScope || session.epoch !== epoch
    || createHash("sha256").update(session.userId).digest("hex") !== accountScope) {
    throw new Error("The retained desktop import is not bound to the current Praxa user.");
  }
  const settingsPath = context.settings.settingsStore.settingsPath;
  const dataDir = await realpath(dirname(settingsPath)); assertCurrent();
  const sourceNamespace = `desktop:${createHash("sha256").update(dataDir).digest("hex")}`;
  const transcriptPath = join(dataDir, "inference-router-transcript.json");
  const hasDocker = existsSync(join(dataDir, "local-docker-vm.json"));
  const hasRouted = existsSync(transcriptPath);
  if (!hasDocker && !hasRouted) return { request: { sourceNamespace, agents: [], conversations: [], messages: [] }, profileConversations: {}, sourceIds: {} };
  assertLegacyDesktopOwner(dataDir, accountScope); assertCurrent();
  try {
    const connection = await readExistingLocalDockerConnection(settingsPath); assertCurrent();
    const roster = await gatewayJson(connection, "listAgents", {}, assertCurrent); assertCurrent();
    if (!Array.isArray(roster)) throw new Error("The retained desktop roster is not an array.");
    const nativeTranscripts = new Map<string, readonly unknown[]>();
    for (const raw of roster) {
      const row = record(raw);
      if (typeof row?.id !== "string" || !row.id) throw new Error("The retained desktop roster contains an invalid identity.");
      const entries = await gatewayJson(connection, "getAgentTranscript", { id: row.id }, assertCurrent); assertCurrent();
      if (!Array.isArray(entries)) throw new Error("The retained desktop transcript is not an array.");
      nativeTranscripts.set(row.id, entries);
    }
    const routedTranscripts = new Map<string, readonly unknown[]>();
    if (hasRouted) {
      const store = record(await localJson(transcriptPath, assertCurrent)); assertCurrent();
      const agents = record(store?.agents);
      if (!store || ![1, 2].includes(Number(store.schemaVersion)) || !agents) throw new Error("The retained routed transcript has an unsupported format.");
      for (const [id, entries] of Object.entries(agents)) {
        if (!Array.isArray(entries)) throw new Error("A retained routed conversation is malformed.");
        routedTranscripts.set(id, entries);
      }
    }
    const result = projectPraxaDesktopMigration({ sourceNamespace, roster, nativeTranscripts, routedTranscripts });
    assertCurrent(); assertLegacyDesktopOwner(dataDir, accountScope);
    const current = await readPraxaAgentSession(context); assertCurrent();
    if (current.userId !== session.userId || current.accountScope !== session.accountScope || current.epoch !== session.epoch
      || current.apiUrl !== session.apiUrl || current.productId !== session.productId) throw new Error("The signed-in Praxa user changed during its retained desktop read.");
    return result;
  } catch (cause) {
    assertCurrent();
    const detail = cause instanceof Error ? cause.message : "The owned legacy computer could not be read.";
    throw new Error(`Desktop import is pending. Existing agents and history have been retained locally. ${detail}`, { cause });
  }
}
