import { createHash, randomUUID } from "node:crypto";
import { constants, closeSync, fstatSync, linkSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { UserMessage } from "@praxa/agent-sdk";
import type { PraxaDesktopSession } from "../shared/node/praxa-agent-client.js";

const MAX_RICH_TEXT_BYTES = 1_000_000;
const MAX_PRESENTATION_BYTES = MAX_RICH_TEXT_BYTES * 2 + 16_384;
const digest = (value: unknown): string => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const record = (value: unknown): Record<string, unknown> | null => value != null && typeof value === "object" && !Array.isArray(value)
  ? value as Record<string, unknown> : null;
const id = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 512 && !value.includes("\0");

/** The SDK accepts plain text; the original editor document is local presentation data, never an access grant. */
export function praxaTranscriptRichText(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || Buffer.byteLength(value, "utf8") > MAX_RICH_TEXT_BYTES) {
    throw new Error("The message's rich text exceeds its supported size.");
  }
  let document: Record<string, unknown> | null;
  try { document = record(JSON.parse(value)); }
  catch { throw new Error("The message's rich text could not be read."); }
  if (document?.type !== "doc" || !Array.isArray(document.content)) throw new Error("The message's editor document is invalid.");
  let remaining = 10_000;
  const visit = (raw: unknown, depth: number): void => {
    const node = record(raw);
    if (node == null || typeof node.type !== "string" || depth > 64 || --remaining < 0
      || node.content !== undefined && !Array.isArray(node.content)
      || node.type === "text" && typeof node.text !== "string") throw new Error("The message's editor document is invalid.");
    if (Array.isArray(node.content)) for (const child of node.content) visit(child, depth + 1);
  };
  visit(document, 0);
  return value;
}

interface Address { readonly productId: string; readonly conversationId: string; readonly agentId: string }
interface Presentation {
  readonly version: 1;
  readonly namespace: string;
  readonly productId: string;
  readonly conversationId: string;
  readonly agentId: string;
  readonly clientNonce: string;
  readonly nativeBodyDigest: string;
  readonly inputDigest: string;
  readonly richText?: string;
}
export interface PraxaTranscriptPresentationStore {
  assertMatches(address: Address, clientNonce: string, message: UserMessage, richText?: string, recipientParticipantId?: string): void;
  retain(address: Address, clientNonce: string, message: UserMessage, richText?: string, recipientParticipantId?: string): void;
  /** Call only for a confirmed native user message whose original nonce was recovered from its admission or submission. */
  read(address: Address, clientNonce: string, nativeBody: string): string | undefined;
  dispose(): void;
}

/** Immutable editor documents supplement canonical messages; they do not create or settle conversation entries. */
export function createPraxaTranscriptPresentations(options: {
  readonly dataDir: string;
  readonly session: Pick<PraxaDesktopSession, "apiUrl" | "productId" | "userId" | "accountScope">;
  readonly assertCurrent: () => void;
}): PraxaTranscriptPresentationStore {
  const namespace = digest([options.session.apiUrl, options.session.productId, options.session.userId, options.session.accountScope]);
  const directory = join(options.dataDir, "native-message-presentations", namespace);
  const cached = new Map<string, Presentation>();
  let disposed = false;
  const fence = () => { if (disposed) throw new Error("The message presentation account was closed."); options.assertCurrent(); };
  function pathFor(address: Address, clientNonce: string): string {
    if (address.productId !== options.session.productId || !id(address.productId) || !id(address.conversationId)
      || !id(address.agentId) || !id(clientNonce)) throw new Error("The message presentation does not belong to this account's chat.");
    return join(directory, `${digest([address.productId, address.conversationId, address.agentId, clientNonce])}.json`);
  }
  function readSaved(path: string, address: Address, clientNonce: string): Presentation | undefined {
    const found = cached.get(path);
    if (found) return found;
    let handle: number;
    try { handle = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)); }
    catch (cause) { if ((cause as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw cause; }
    try {
      const file = fstatSync(handle);
      if (!file.isFile() || file.size > MAX_PRESENTATION_BYTES) throw new Error("The saved message presentation exceeds its read limit.");
      const raw = record(JSON.parse(readFileSync(handle, "utf8")));
      if (raw?.version !== 1 || raw.namespace !== namespace || raw.productId !== address.productId
        || raw.conversationId !== address.conversationId || raw.agentId !== address.agentId || raw.clientNonce !== clientNonce
        || typeof raw.nativeBodyDigest !== "string" || !/^[a-f0-9]{64}$/.test(raw.nativeBodyDigest)
        || typeof raw.inputDigest !== "string" || !/^[a-f0-9]{64}$/.test(raw.inputDigest)
        || raw.richText !== undefined && praxaTranscriptRichText(raw.richText) !== raw.richText) {
        throw new Error("The saved message presentation does not match its original chat.");
      }
      const presentation = raw as unknown as Presentation;
      cached.set(path, presentation);
      while (cached.size > 512) cached.delete(cached.keys().next().value!);
      return presentation;
    } finally { closeSync(handle); }
  }
  function input(address: Address, clientNonce: string, message: UserMessage, rawRichText?: string, recipientParticipantId?: string) {
    const richText = praxaTranscriptRichText(rawRichText), path = pathFor(address, clientNonce);
    const presentation: Presentation = { version: 1, namespace, productId: address.productId,
      conversationId: address.conversationId, agentId: address.agentId, clientNonce,
      nativeBodyDigest: digest(message.body), inputDigest: digest([message, recipientParticipantId ?? null, richText ?? null]),
      ...(richText === undefined ? {} : { richText }) };
    const serialized = JSON.stringify(presentation);
    if (Buffer.byteLength(serialized, "utf8") > MAX_PRESENTATION_BYTES) throw new Error("The message's saved presentation exceeds its supported size.");
    return { path, presentation, serialized };
  }
  function assertSame(saved: Presentation, serialized: string): void {
    if (JSON.stringify(saved) !== serialized) throw new Error("NONCE_DIGEST_MISMATCH: This delivery key already belongs to another message presentation.");
  }
  return {
    assertMatches(address, clientNonce, message, richText, recipientParticipantId) {
      fence();
      const { path, serialized } = input(address, clientNonce, message, richText, recipientParticipantId);
      const saved = readSaved(path, address, clientNonce);
      fence(); if (saved) assertSame(saved, serialized);
    },
    retain(address, clientNonce, message, rawRichText, recipientParticipantId) {
      fence();
      const { path, presentation, serialized } = input(address, clientNonce, message, rawRichText, recipientParticipantId);
      const previous = readSaved(path, address, clientNonce);
      fence();
      if (previous) { assertSame(previous, serialized); return; }
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      const temporary = join(directory, `.${process.pid}-${randomUUID()}.tmp`);
      try {
        writeFileSync(temporary, serialized, { encoding: "utf8", flag: "wx", mode: 0o600 });
        fence();
        // Publishing a complete immutable file also protects another desktop window's concurrent admission.
        try { linkSync(temporary, path); }
        catch (cause) {
          if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw cause;
          const saved = readSaved(path, address, clientNonce);
          if (saved == null) throw new Error("The original message presentation could not be retained.");
          assertSame(saved, serialized);
        }
        fence(); cached.set(path, presentation);
        while (cached.size > 512) cached.delete(cached.keys().next().value!);
      } finally { try { unlinkSync(temporary); } catch {} }
    },
    read(address, clientNonce, nativeBody) {
      fence();
      let saved: Presentation | undefined;
      try { saved = readSaved(pathFor(address, clientNonce), address, clientNonce); }
      catch { return undefined; }
      fence();
      return saved?.nativeBodyDigest === digest(nativeBody) ? saved.richText : undefined;
    },
    dispose() { disposed = true; cached.clear(); },
  };
}
