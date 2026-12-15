import { createHash } from "node:crypto";
import type { DesktopImportRequest } from "@praxa/agent-sdk/contracts";

type Row = Record<string, unknown>;
type Message = DesktopImportRequest["messages"][number];
export interface PraxaDesktopMigrationCapture {
  readonly request: DesktopImportRequest;
  readonly profileConversations: Readonly<Record<string, string>>;
  readonly sourceIds: Readonly<Record<string, string>>;
}
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const record = (value: unknown): Row | null => value && typeof value === "object" && !Array.isArray(value) ? value as Row : null;
export function desktopImportSourceId(value: string): string {
  return /^[A-Za-z0-9_.:-]{1,256}$/.test(value) ? value : `legacy:${digest(value)}`;
}
function stringField(value: unknown, limit: number, field: string, fallback = ""): string {
  const text = typeof value === "string" ? value : fallback;
  if (text.length > limit) throw new Error(`The retained desktop ${field} exceeds ${limit} characters. Import is pending; its local copy has been kept.`);
  return text;
}
function rowId(row: Row): string {
  if (typeof row.id !== "string" || !row.id) throw new Error("A retained desktop record has no identity. Import is pending; its local copy has been kept.");
  return row.id;
}
function timestamp(row: Row, fallback: Row): string {
  const candidate = row.timestampMs ?? row.createdAt ?? row.timestamp ?? fallback.createdAt ?? 0;
  const value = typeof candidate === "string" ? Date.parse(candidate) : typeof candidate === "number" ? candidate : NaN;
  if (!Number.isFinite(value) || !Number.isFinite(new Date(value).getTime())) {
    throw new Error("A retained desktop message has an invalid timestamp. Import is pending; its local copy has been kept.");
  }
  return new Date(value).toISOString();
}
function content(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return undefined;
  const parts = value.flatMap(part => {
    const row = record(part);
    return row?.type === "text" && typeof row.text === "string" ? [row.text] : [];
  });
  return parts.length ? parts.join("\n") : undefined;
}
function message(row: Row): { role: "user" | "assistant"; text: string } | null {
  if (row.kind !== undefined && !["message", "send-message"].includes(String(row.kind))) return null;
  const body = record(row.message);
  if (row.kind === "send-message" && body?.type !== "text") return null;
  if (row.role === "user" || row.role === "assistant") {
    const text = content(row.content);
    if (text !== undefined) return { role: row.role, text };
  }
  if (row.kind === "message" && row.role == null) {
    const text = content(row.content);
    if (text !== undefined) return { role: "user", text };
  }
  if (row.kind === "send-message" && body?.type === "text") {
    const text = content(body.content);
    if (text !== undefined) return { role: "assistant", text };
  }
  return null;
}
function pieces(text: string): string[] {
  if (text.length <= 65536) return [text];
  const result: string[] = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + 65536, text.length);
    // Preserve a Unicode character when the SDK's UTF-16 length bound splits it.
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1]!)) end--;
    result.push(text.slice(start, end)); start = end;
  }
  return result;
}
function memberIds(row: Row): string[] {
  const value = row.memberIds ?? row.memberAgentIds ?? row.members;
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some(item => typeof item !== "string" || !item)) {
    throw new Error("A retained desktop group's membership is invalid. Import is pending; its local copy has been kept.");
  }
  const ids = [...new Set(value as string[])];
  if (ids.length > 18) throw new Error("A retained desktop group exceeds 18 agents. Import is pending; its local copy has been kept.");
  return ids;
}

/** Projects historical text only. Nothing here grants capabilities or executes a turn. */
export function projectPraxaDesktopMigration(input: {
  sourceNamespace: string;
  roster: readonly unknown[];
  nativeTranscripts: ReadonlyMap<string, readonly unknown[]>;
  routedTranscripts: ReadonlyMap<string, readonly unknown[]>;
}): PraxaDesktopMigrationCapture {
  const request: DesktopImportRequest = { sourceNamespace: input.sourceNamespace, agents: [], conversations: [], messages: [] };
  const profileConversations: Record<string, string> = Object.create(null);
  const sourceIds: Record<string, string> = Object.create(null);
  const rows = new Map<string, Row>();
  for (const raw of input.roster) {
    const row = record(raw);
    if (!row) throw new Error("The retained desktop roster is malformed. Import is pending; its local copy has been kept.");
    const id = rowId(row);
    if (rows.has(id)) throw new Error("The retained desktop roster contains duplicate identities. Its local copy has been kept.");
    rows.set(id, row); sourceIds[id] = desktopImportSourceId(id);
  }
  if (new Set(Object.values(sourceIds)).size !== rows.size) throw new Error("The retained desktop source identities collide after encoding. Its local copy has been kept.");
  for (const [id, entries] of input.routedTranscripts) {
    if (!rows.has(id) && entries.some(raw => { const row = record(raw); return row != null && message(row) != null; })) {
      throw new Error("Routed desktop history has no matching retained agent or chat. Import is pending; its local copy has been kept.");
    }
  }
  const memberships = new Map<string, string[]>();
  const profiles = new Set<string>();
  for (const [id, row] of rows) {
    const members = memberIds(row); memberships.set(id, members);
    if (row.entityKind !== "chat" && row.isGroup !== true && members.length === 0) profiles.add(id);
  }
  for (const id of profiles) {
    const row = rows.get(id)!;
    const rawDescription = typeof row.description === "string" ? row.description : "";
    const marker = rawDescription.indexOf("\n\nInstructions:\n");
    const description = marker >= 0 ? rawDescription.slice(0, marker) : rawDescription;
    const instructions = typeof row.instructions === "string" ? row.instructions
      : marker >= 0 ? rawDescription.slice(marker + "\n\nInstructions:\n".length) : undefined;
    const mark = row.markId ?? row.avatarShape;
    request.agents.push({ sourceId: sourceIds[id]!, name: stringField(row.name, 200, "agent name", "Praxa") || "Praxa",
      ...(description ? { description: stringField(description, 2000, "agent description") } : {}),
      ...(instructions ? { instructions: stringField(instructions, 12000, "agent instructions") } : {}),
      ...(typeof mark === "string" && mark ? { markId: stringField(mark, 32, "agent mark") } : {}),
    });
  }
  let defaultProfile: string | undefined;
  const defaultAgent = () => {
    if (!defaultProfile) {
      defaultProfile = `desktop-default:${digest(input.sourceNamespace).slice(0, 32)}`;
      request.agents.push({ sourceId: defaultProfile, name: "Praxa" });
    }
    return defaultProfile;
  };
  const conversations = new Map<string, { sourceId: string; sourceAgentId: string; participants: Set<string> }>();
  for (const [id, row] of rows) {
    const members = memberships.get(id)!;
    const group = row.isGroup === true || members.length > 0;
    for (const member of members) {
      if (!profiles.has(member)) throw new Error("A retained desktop room member has no reusable agent profile. Import is pending; its local copy has been kept.");
    }
    const explicitOwner = typeof row.ownerAgentId === "string" && row.ownerAgentId ? row.ownerAgentId : undefined;
    if (explicitOwner && !profiles.has(explicitOwner)) throw new Error("The retained desktop chat's owner agent is unavailable. Import is pending; its local copy has been kept.");
    const sourceAgentId = profiles.has(id) ? sourceIds[id]! : explicitOwner ? sourceIds[explicitOwner]! : members[0] ? sourceIds[members[0]]! : defaultAgent();
    const sourceId = profiles.has(id) ? (sourceIds[id]!.length <= 248 ? `profile:${sourceIds[id]}` : `profile:${digest(id)}`) : sourceIds[id]!;
    if (profiles.has(id)) profileConversations[id] = sourceId;
    const participants = [...new Set(members.map(member => sourceIds[member]!))];
    request.conversations.push({ sourceId, sourceAgentId, kind: group ? "room" : "direct",
      title: stringField(typeof row.title === "string" && row.title ? row.title : row.name, 300, "conversation title", "New chat"),
      ...(group ? { participantSourceAgentIds: participants } : {}),
    });
    conversations.set(id, { sourceId, sourceAgentId, participants: new Set([sourceAgentId, ...participants]) });
  }
  if (new Set(request.conversations.map(row => row.sourceId)).size !== request.conversations.length) {
    throw new Error("The retained desktop conversation identities collide. Import is pending; its local copy has been kept.");
  }
  for (const [id, row] of rows) {
    const conversation = conversations.get(id)!;
    const merged = new Map<string, { raw: Row; parsed: { role: "user" | "assistant"; text: string } }>();
    for (const [origin, entries] of [["native", input.nativeTranscripts.get(id) ?? []], ["routed", input.routedTranscripts.get(id) ?? []]] as const) {
      entries.forEach((raw, index) => {
        const value = record(raw); if (!value) throw new Error("The retained desktop transcript is malformed. Its local copy has been kept.");
        const parsed = message(value); if (!parsed) return;
        const messageId = typeof value.id === "string" && value.id ? value.id : `${origin}:entry:${index}`;
        // Routed text is newer than the host mirror when both contain this ID.
        merged.set(messageId, { raw: value, parsed });
      });
    }
    const projected: Message[] = [];
    for (const [messageId, { raw, parsed }] of merged) {
      let text = parsed.text;
      let speakerSourceAgentId: string | undefined;
      const author = record(raw.author) ?? record(raw.fromAgent);
      if (author) {
        const authorId = typeof author.id === "string" ? author.id : typeof author.agentId === "string" ? author.agentId : undefined;
        const speaker = authorId ? sourceIds[authorId] : undefined;
        if (parsed.role === "assistant" && speaker && conversation.participants.has(speaker)) speakerSourceAgentId = speaker;
        else {
          const name = typeof author.name === "string" ? author.name : authorId ?? "Agent";
          text = `[${parsed.role === "user" ? "Message from agent" : "Agent"}: ${name}]\n${text}`;
        }
      }
      const sourceId = desktopImportSourceId(messageId);
      const split = pieces(text);
      split.forEach((piece, index) => projected.push({ sourceConversationId: conversation.sourceId,
        sourceId: split.length === 1 ? sourceId : `piece:${digest(messageId)}:${index}`,
        role: parsed.role, text: piece, createdAt: timestamp(raw, row),
        ...(speakerSourceAgentId ? { speakerSourceAgentId } : {}),
      }));
    }
    // Stable sorting retains original order, including split-message pieces.
    projected.sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt));
    if (new Set(projected.map(row => row.sourceId)).size !== projected.length) throw new Error("The retained desktop message identities collide after encoding. Its local copy has been kept.");
    request.messages.push(...projected);
  }
  return { request, profileConversations, sourceIds };
}
