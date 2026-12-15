import { memberMentionHandles } from "../host/groups/group-chat.js";
import { GROUP_MAX_MEMBERS } from "../host/groups/group-store.js";
import { resolveRoutedPersonaPlan, type RoutedPersonaPlan } from "./inference-personas.js";
import { isPraxaAgent } from "../shared/agents/entity-kind.js";

type Row = Record<string, unknown>;
const DOCUMENT_LIMIT = 256_000;
const NODE_LIMIT = 2_000;

function row(value: unknown): Row | null {
  return typeof value === "object" && value != null && !Array.isArray(value) ? value as Row : null;
}

function localIndividual(value: Row): boolean {
  return isPraxaAgent(value) && value.isGroup !== true && value.remoteRoom == null && value.isSharedRoom !== true && value.sharedRoomId == null
    && value.isHiddenFromSidebar !== true && value.hiddenFromSidebar !== true
    && ![value.memberIds, value.memberAgentIds, value.members, value.remoteMembers].some(ids => Array.isArray(ids) && ids.length > 0);
}

function document(richText?: string): Row | null {
  if (!richText || richText.length > DOCUMENT_LIMIT) return null;
  try { const value = row(JSON.parse(richText)); return value?.type === "doc" ? value : null; }
  catch { return null; }
}

function structuredMentions(richText?: string): { ids: string[]; hasAgentMention: boolean; isEveryone: boolean } {
  const root = document(richText);
  const result = { ids: [] as string[], hasAgentMention: false, isEveryone: false };
  if (root == null) return result;
  const pending: unknown[] = [root];
  const seen = new Set<string>();
  for (let visited = 0; pending.length && visited < NODE_LIMIT; visited += 1) {
    const node = row(pending.shift());
    if (node == null) continue;
    if (node.type === "mention") {
      const id = row(node.attrs)?.id;
      if (typeof id !== "string" || !id.startsWith("mcp:")) {
        result.hasAgentMention = true;
        if (id === "__everyone__") result.isEveryone = true;
        else if (typeof id === "string" && id.length > 0 && id.length <= 256 && !seen.has(id)) { result.ids.push(id); seen.add(id); }
      }
    }
    if (Array.isArray(node.content)) pending.push(...node.content.slice(0, 200));
  }
  return result;
}

function plainMentionIds(prompt: string, candidates: readonly Row[]): { ids: string[]; isEveryone: boolean } {
  const lower = prompt.slice(0, DOCUMENT_LIMIT).toLowerCase();
  const handles = new Map<string, Set<string>>();
  for (const candidate of candidates) {
    for (const handle of memberMentionHandles(typeof candidate.name === "string" ? candidate.name : "")) {
      const ids = handles.get(handle) ?? new Set<string>();
      ids.add(candidate.id as string); handles.set(handle, ids);
    }
  }
  const ids = new Set<string>();
  for (const [handle, matches] of handles) {
    if (matches.size !== 1) continue;
    const needle = `@${handle}`;
    for (let index = lower.indexOf(needle); index >= 0; index = lower.indexOf(needle, index + 1)) {
      if (!/[a-z0-9]/.test(lower[index - 1] ?? "") && !/[a-z0-9]/.test(lower[index + needle.length] ?? "")) {
        ids.add([...matches][0]!); break;
      }
    }
  }
  return { ids: [...ids], isEveryone: /(?:^|[^a-z0-9])@(everyone|all)\b/.test(lower) };
}

export interface BrowserPersonaPlanInput {
  readonly agentId: string;
  readonly roster: unknown;
  readonly richText?: string;
  readonly prompt?: string;
  /** The caller must first verify this session against the active native browser. */
  readonly browserSessionId?: string;
}

/** Invite account-local bots for this turn only; no private transcript is read. */
export function resolveBrowserPersonaPlan(input: BrowserPersonaPlanInput): RoutedPersonaPlan {
  const base = resolveRoutedPersonaPlan(input.agentId, input.roster);
  const sessionId = input.browserSessionId;
  if (typeof sessionId !== "string" || !sessionId.trim() || sessionId.length > 256 || /[\u0000-\u001f\u007f]/.test(sessionId)) return base;
  const candidates = (input.roster as unknown[]).flatMap(value => {
    const candidate = row(value);
    return candidate != null && typeof candidate.id === "string" && localIndividual(candidate) ? [candidate] : [];
  });
  const structured = structuredMentions(input.richText);
  const mentioned = structured.hasAgentMention ? structured : plainMentionIds(input.prompt ?? "", candidates);
  const members = [...base.members];
  const memberIds = new Set(members.map(member => member.id));
  const initialResponderIds: string[] = [];
  const invitedAgentIds: string[] = [];
  for (const id of mentioned.ids) {
    const candidate = candidates.find(value => value.id === id);
    if (candidate == null) continue;
    if (!memberIds.has(id)) {
      if (members.length >= GROUP_MAX_MEMBERS) throw new Error(`A browser conversation can have at most ${GROUP_MAX_MEMBERS} participating bots. Remove a bot mention and try again.`);
      // Resolve the full identity through the same authenticated native roster.
      const guest = resolveRoutedPersonaPlan(id, input.roster).conversation;
      members.push(guest); memberIds.add(id); invitedAgentIds.push(id);
    }
    if (!initialResponderIds.includes(id)) initialResponderIds.push(id);
  }
  return {
    ...base,
    isGroup: base.isGroup || invitedAgentIds.length > 0,
    members,
    browserCollaboration: { initialResponderIds, invitedAgentIds, isEveryone: mentioned.isEveryone },
  };
}

/** Browser tags invite speakers, rather than importing their private chats.
 * Keep all other selected reference types available to the ordinary resolver. */
export function browserReferenceRichText(richText?: string): string | undefined {
  const root = document(richText);
  if (root == null) return richText;
  let visited = 0;
  function copy(value: unknown, depth: number): unknown {
    const node = row(value);
    if (node == null || depth > 64 || visited++ >= NODE_LIMIT) return null;
    if (node.type === "mention") {
      const attrs = row(node.attrs);
      if (typeof attrs?.id !== "string" || !attrs.id.startsWith("mcp:")) {
        const label = typeof attrs?.label === "string" ? attrs.label : typeof attrs?.id === "string" ? attrs.id : "";
        return label ? { type: "text", text: `@${label.slice(0, 1_024)}` } : null;
      }
    }
    return {
      ...node,
      ...(Array.isArray(node.content) ? { content: node.content.slice(0, 200).map(child => copy(child, depth + 1)).filter(child => child != null) } : {}),
    };
  }
  return JSON.stringify(copy(root, 0));
}
