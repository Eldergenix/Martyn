type RecordValue = Record<string, unknown>;
export type ComposerResolvedReferenceKind = "page" | "browser" | "screen" | "workspace-file" | "artifact" | "site";
export interface ComposerOpaqueReference {
  readonly providerId: string;
  readonly kind: ComposerResolvedReferenceKind;
  readonly id: string;
}
export interface ComposerResolvedReference {
  readonly label: string;
  readonly content?: string;
  readonly url?: string;
  readonly mimeType?: string;
  /** Trusted provider output only; the caller supplies this to model image input. */
  readonly imageUrl?: string;
}
type Reference = { readonly kind: "agent" | "skill" | "app" | "file" | ComposerResolvedReferenceKind; readonly id: string; readonly label: string; readonly agentId?: string; readonly entryId?: string; readonly providerId?: string };

const REFERENCE_LIMIT = 12;
const CONTEXT_CHAR_LIMIT = 24_000;

function record(value: unknown): RecordValue | null {
  return typeof value === "object" && value != null && !Array.isArray(value) ? value as RecordValue : null;
}
function records(value: unknown): RecordValue[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(item => {
    const entry = record(item);
    return entry == null ? [] : [entry];
  });
}
function text(value: unknown, limit = 512): string {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

function referencesFromRichText(richText?: string): Reference[] {
  if (!richText || richText.length > 256_000) return [];
  let document: unknown;
  try { document = JSON.parse(richText); } catch { return []; }
  if (record(document)?.type !== "doc") return [];
  const references: Reference[] = [];
  const seen = new Set<string>();
  const pending: unknown[] = [document];
  for (let visited = 0; pending.length && visited < 2_000 && references.length < REFERENCE_LIMIT; visited += 1) {
    const node = record(pending.shift());
    if (!node) continue;
    const attrs = record(node.attrs);
    const id = text(attrs?.id);
    let reference: Reference | null = null;
    if (attrs && id) {
      const label = text(attrs.label, 1_024) || id;
      if (node.type === "mention") reference = { kind: id.startsWith("mcp:") ? "app" : "agent", id: id.replace(/^mcp:/, ""), label };
      if (node.type === "workflowReference") reference = { kind: id.startsWith("mcp:") ? "app" : "skill", id: id.replace(/^mcp:/, ""), label };
      if (node.type === "contextReference" && attrs.kind === "app") reference = { kind: "app", id: text(attrs.providerIdentifier) || id, label };
      if (node.type === "contextReference" && attrs.kind === "file") {
        const agentId = text(attrs.sourceAgentId), entryId = text(attrs.entryId);
        if (agentId && entryId) reference = { kind: "file", id, label, agentId, entryId };
      }
      if (node.type === "contextReference" && ["page", "browser", "screen", "workspace-file", "artifact", "site"].includes(String(attrs.kind))) {
        const providerId = text(attrs.providerId);
        if (providerId) reference = { kind: attrs.kind as ComposerResolvedReferenceKind, id, label, providerId };
      }
    }
    const identity = reference ? `${reference.kind}:${reference.providerId ?? ""}:${reference.id}` : "";
    if (reference && !seen.has(identity)) {
      references.push(reference);
      seen.add(identity);
    }
    if (Array.isArray(node.content)) pending.push(...node.content.slice(0, 200));
  }
  return references;
}

function transcriptEntryText(value: unknown): string {
  const entry = record(value);
  if (!entry) return "";
  const message = record(entry.message);
  const content = entry.kind === "message" ? text(entry.content ?? entry.text, 2_000)
    : entry.kind === "send-message" && message?.type === "text" ? text(message.content, 2_000) : "";
  if (!content) return "";
  return `${entry.kind === "message" && entry.role === "user" ? "User" : "Assistant"}: ${content}`;
}

export interface ComposerReferenceContextInput {
  readonly agentId: string;
  readonly richText?: string;
  readonly dispatchRemote: (method: string, args: unknown) => Promise<unknown>;
  readonly tools: readonly RecordValue[];
  readonly localEntries?: (agentId: string) => readonly unknown[];
  readonly resolveContextReference?: (reference: ComposerOpaqueReference) => Promise<ComposerResolvedReference | null>;
  readonly onResolvedImage?: (image: { readonly reference: ComposerOpaqueReference; readonly label: string; readonly imageUrl: string; readonly mimeType?: string }) => void;
}

/** Resolve only identities selected from existing account providers. In
 * particular, no path carried by richText is used for reading a file. */
export async function resolveComposerReferenceContext(input: ComposerReferenceContextInput): Promise<string | undefined> {
  const references = referencesFromRichText(input.richText);
  if (!references.length) return undefined;
  const agentReferences = references.filter((reference) => reference.kind === "agent");
  const skillReferences = references.filter((reference) => reference.kind === "skill");
  const [rawAgents, rawSkills] = await Promise.all([
    agentReferences.length ? input.dispatchRemote("listAgents", {}) : [],
    skillReferences.length ? input.dispatchRemote("getAgentWorkflows", { id: input.agentId }) : [],
  ]);
  const agents = records(rawAgents);
  const skills = records(rawSkills);
  const blocks: string[] = [];
  for (const reference of references) {
    if (reference.kind === "app") {
      const tools = input.tools.filter((tool) => {
        const provider = text(tool.providerIdentifier);
        return provider === reference.id || provider.startsWith(`${reference.id}:`);
      });
      const identifiers = [...new Set(tools.map((tool) => text(tool.providerIdentifier)))];
      blocks.push(tools.length
        ? `Referenced app: ${reference.label}\nUse this app's authenticated tools. Provider identifiers: ${identifiers.join(", ")}.\nAvailable tool names: ${tools.slice(0, 40).map((tool) => text(tool.name)).join(", ")}.`
        : `Referenced app: ${reference.label} (${reference.id}). No authenticated tools for this app are currently available. Do not claim access or pretend an app action completed.`);
    } else if (reference.kind === "skill") {
      const skill = skills.find((value) => value.id === reference.id);
      if (!skill || skill.isEnabledForAgent === false) throw new Error(`The selected skill "${reference.label}" is no longer available in this chat.`);
      blocks.push(`Invoked skill: ${text(skill.name, 240)} (${reference.id})\n${text(skill.description, 1_536)}\nFollow this recipe, adapting it to the user's request:\n${text(skill.body, 8_000)}`);
    } else if (reference.kind === "agent") {
      const selected = reference.id === "__everyone__" ? agents.filter((agent) => agent.id !== input.agentId).slice(0, 12) : agents.filter((agent) => agent.id === reference.id);
      if (!selected.length) throw new Error(`The selected chat "${reference.label}" is no longer available.`);
      for (const agent of selected) {
        const id = text(agent.id);
        const name = text(agent.name, 240);
        const identity = `Referenced chat: ${name} (agent id ${id})\n${text(agent.description, 1_536)}`;
        if (reference.id === "__everyone__" || id === input.agentId) { blocks.push(identity); continue; }
        const raw = record(await input.dispatchRemote("getAgentTranscriptTail", { id, limit: 12 }));
        const entries = [...(Array.isArray(raw?.entries) ? raw.entries : []), ...(input.localEntries?.(id) ?? [])];
        const history = entries.slice(-12).map(transcriptEntryText).filter(Boolean).join("\n");
        blocks.push(history ? `${identity}\nRecent conversation:\n${history.slice(0, 8_000)}` : identity);
      }
    } else if (reference.kind === "file") {
      // Verify indexed identity first, then resolve the persisted entry. The
      // gateway's attachment reader retains its directory/owner access checks.
      const rawFiles = await input.dispatchRemote("searchMedia", { query: reference.label, limit: 50 });
      const knownFile = Array.isArray(rawFiles) && rawFiles.some((value) => {
        const file = record(value);
        return file != null && file.agentId === reference.agentId && file.entryId === reference.entryId && file.fileName === reference.label;
      });
      if (!knownFile) throw new Error(`The selected file "${reference.label}" is no longer available.`);
      const rawThread = record(await input.dispatchRemote("getAgentThread", { id: reference.agentId, rootId: reference.entryId }));
      const rawEntry = Array.isArray(rawThread?.entries) ? rawThread.entries.find((value) => record(value)?.id === reference.entryId) : null;
      const entry = record(rawEntry), message = record(entry?.message);
      const path = entry?.kind === "user-attachment" ? text(entry.file_path, 2_000)
        : entry?.kind === "send-message" && message?.type === "attachment" ? text(message.url, 2_000) : "";
      if (!path) throw new Error(`The selected file "${reference.label}" could not be resolved.`);
      const rawContent = await input.dispatchRemote("readAttachmentText", { path, agentId: reference.agentId });
      const content = typeof rawContent === "string" ? rawContent : record(rawContent)?.kind === "text" ? text(record(rawContent)?.text, 12_000) : "";
      blocks.push(content
        ? `Referenced file: ${reference.label}\nSource chat: ${reference.agentId}; entry: ${reference.entryId}\nFile content (bounded excerpt):\n${content.slice(0, 12_000)}`
        : `Referenced file: ${reference.label}\nSource chat: ${reference.agentId}; entry: ${reference.entryId}\nFile location: ${path}\nA text preview is unavailable for this file. Do not claim its contents were read.`);
    } else {
      // The opaque ID is looked up by the registered account/workspace provider.
      // Never accept a URL, path, document body or screenshot supplied in attrs.
      const identity: ComposerOpaqueReference = { providerId: reference.providerId!, kind: reference.kind, id: reference.id };
      const raw = input.resolveContextReference
        ? await input.resolveContextReference(identity)
        : await input.dispatchRemote("resolveComposerContextReference", identity);
      const resolved = record(raw);
      if (!resolved || !text(resolved.label, 1_024)) throw new Error(`The selected ${reference.kind === "workspace-file" ? "file" : reference.kind} "${reference.label}" is no longer available.`);
      const label = text(resolved.label, 1_024);
      const content = text(resolved.content, 12_000);
      const url = text(resolved.url, 2_000);
      const imageUrl = typeof resolved.imageUrl === "string" && resolved.imageUrl.length <= 12_000_000 ? resolved.imageUrl : "";
      const mimeType = text(resolved.mimeType, 128);
      const hasImage = imageUrl && /^(data:image\/(?:png|jpeg|webp|gif);base64,|https?:\/\/)/i.test(imageUrl) && input.onResolvedImage != null;
      if (hasImage) input.onResolvedImage!({ reference: identity, label, imageUrl, ...(mimeType ? { mimeType } : {}) });
      blocks.push(`Referenced ${reference.kind === "workspace-file" ? "file" : reference.kind}: ${label}\nProvider: ${reference.providerId}; reference: ${reference.id}`
        + (url ? `\nSource: ${url}` : "")
        + (mimeType ? `\nContent type: ${mimeType}` : "")
        + (content ? `\nContent (bounded excerpt):\n${content}` : hasImage ? "\nThe selected image is attached to this request." : "\nA content preview is unavailable. Do not claim its contents were read."));
    }
    if (blocks.join("\n\n").length >= CONTEXT_CHAR_LIMIT) break;
  }
  return blocks.join("\n\n").slice(0, CONTEXT_CHAR_LIMIT);
}
