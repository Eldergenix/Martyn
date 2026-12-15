import { createHash, randomUUID } from "node:crypto";
import type { AgentProfile, Conversation, ConversationAddress, Page, Participant, PraxaClient, RequestOptions, ResourceQuery } from "@praxa/agent-sdk";
import { createPraxaCatalogImports } from "./praxa-catalog-imports.js";
import type { PraxaDesktopImportProjection } from "./praxa-migration.js";
import { generalAssistantProfileId, primaryPraxaConversation as primaryConversation, projectPraxaRoster,
  type PraxaCatalogRow as Row, type PraxaCatalogDisplayState as DisplayState } from "./praxa-catalog-projection.js";
export { projectPraxaRoster } from "./praxa-catalog-projection.js";
export interface PraxaCatalogAddress extends ConversationAddress {
  readonly productId: string;
  readonly kind: Conversation["kind"];
  readonly desktopId: string;
  readonly participants: readonly Participant[];
}
export interface PraxaCatalogOptions {
  readonly client: PraxaClient;
  readonly postEvent: (family: string, payload: unknown) => void;
  /** The client and all projected results must still belong to this account. */
  readonly assertCurrent: () => void;
  readonly aliases?: ReadonlyMap<string, string>;
  /** Imported legacy DMs have their own canonical conversation IDs. */
  readonly preferredConversations?: ReadonlyMap<string, string>;
  readonly onRoster?: (agents: readonly Row[]) => void;
}

function record(value: unknown): Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function id(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > 200) throw new Error("Choose an existing agent or chat in this account.");
  return value;
}

function text(value: unknown, fallback = ""): string { return typeof value === "string" ? value.trim() : fallback; }
function key(kind: string, value: string): string { return `desktop:${kind}:${createHash("sha256").update(value).digest("hex")}`; }
function requestOptions(signal?: AbortSignal): RequestOptions { return signal ? { signal } : {}; }

/** Desktop metadata commands use the same SDK resources as the mobile app. */
export function createPraxaCatalog(options: PraxaCatalogOptions) {
  const client = options.client;
  const epoch = randomUUID();
  const display = new Map<string, DisplayState>();
  const manuallyUnread = new Set<string>();
  let viewedConversation: PraxaCatalogAddress | undefined;
  let visibleDesktopId = "";
  let isWindowFocused = false;
  let snapshotSeq = 0;
  let disposed = false;
  let loaded = false;
  let activeId = "";
  let profiles: AgentProfile[] = [];
  let conversations: Conversation[] = [];
  let participants = new Map<string, readonly Participant[]>();
  let roster: Row[] = [];
  let queue: Promise<unknown> = Promise.resolve();
  const imports = createPraxaCatalogImports({ ...options, assertCurrent: fence,
    isCanonicalId: value => profiles.some(profile => profile.id === value) || conversations.some(conversation => conversation.id === value),
    refresh: signal => refreshInternal(signal, false), getRoster: () => roster.slice(), publish });

  function fence(signal?: AbortSignal): void {
    if (disposed) throw new Error("The account catalog was closed.");
    signal?.throwIfAborted();
    options.assertCurrent();
  }
  function serial<T>(work: () => Promise<T>): Promise<T> {
    const next = queue.then(work, work);
    queue = next.then(() => undefined, () => undefined);
    return next;
  }
  async function api<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    fence(signal);
    const result = await work();
    fence(signal);
    return result;
  }
  const canonicalId = imports.canonicalId;
  async function pages<T>(list: (query: ResourceQuery, request: RequestOptions) => Promise<Pick<Page<T>, "items"> & { nextCursor?: Page<T>["nextCursor"] }>, query: ResourceQuery, signal?: AbortSignal): Promise<T[]> {
    const rows: T[] = [];
    const seen = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await api(() => list({ ...query, limit: 100, ...(cursor ? { cursor } : {}) }, requestOptions(signal)), signal);
      rows.push(...page.items);
      cursor = page.nextCursor;
      if (cursor && (seen.has(cursor) || seen.size >= 100)) throw new Error("The account catalog could not finish loading. Reopen it to retry.");
      if (cursor) seen.add(cursor);
    } while (cursor);
    return rows;
  }
  function publish(emit = true): Row[] {
    fence();
    const stamp = { snapshotEpoch: epoch, snapshotSeq: ++snapshotSeq };
    roster = projectPraxaRoster(profiles, conversations, participants, { activeId, display,
      preferredConversations: imports.preferredConversations, openedConversations: imports.openedConversations })
      .map(row => ({ ...row, ...stamp }));
    options.onRoster?.(roster);
    if (emit) options.postEvent("agents", { agents: roster, activeAgentId: activeId,
      ordered: { replicaKey: "roster", epoch, sequence: snapshotSeq }, coverage: { kind: "complete-roster" } });
    return roster;
  }
  function conversationRowIds(address: Pick<PraxaCatalogAddress, "desktopId" | "conversationId">): string[] {
    return [...new Set([canonicalId(address.desktopId), address.conversationId,
      ...roster.filter(row => row.conversationId === address.conversationId).map(row => row.id)])];
  }
  function clearConversationUnread(address: Pick<PraxaCatalogAddress, "desktopId" | "conversationId">, preserveManualUnread: boolean): boolean {
    let changed = false;
    for (const rowId of conversationRowIds(address)) {
      if (preserveManualUnread && manuallyUnread.has(rowId)) continue;
      manuallyUnread.delete(rowId);
      const state = display.get(rowId);
      if (state?.unread) { display.set(rowId, { ...state, unread: false }); changed = true; }
    }
    return changed;
  }
  async function refreshInternal(signal?: AbortSignal, emit = true): Promise<Row[]> {
    const [nextProfiles, nextConversations] = await Promise.all([
      pages<AgentProfile>((query, request) => client.agents.list(query, request), {}, signal),
      pages<Conversation>((query, request) => client.conversations.list(query, request), { archived: true }, signal),
    ]);
    const nextParticipants = new Map<string, readonly Participant[]>();
    const rooms = nextConversations.filter(conversation => conversation.kind === "room" && !conversation.deleted);
    for (let offset = 0; offset < rooms.length; offset += 8) {
      const batch = await Promise.all(rooms.slice(offset, offset + 8).map(async room => [room.id,
        (await api(() => client.participants.list(room.id, requestOptions(signal)), signal)).items] as const));
      for (const [roomId, members] of batch) nextParticipants.set(roomId, members);
    }
    fence(signal);
    profiles = nextProfiles;
    conversations = nextConversations;
    participants = nextParticipants;
    loaded = true;
    if (activeId && !profiles.some(profile => profile.id === activeId) && !conversations.some(conversation => conversation.id === activeId && !conversation.deleted)) activeId = "";
    return publish(emit);
  }
  async function ensureLoaded(signal?: AbortSignal): Promise<void> { if (!loaded) await refreshInternal(signal, false); }
  async function defaultProfile(signal?: AbortSignal): Promise<AgentProfile> {
    await ensureLoaded(signal);
    const selectedId = generalAssistantProfileId(profiles, conversations);
    const selected = profiles.find(profile => profile.id === selectedId);
    if (selected) return selected;
    const created = await api(() => client.agents.create({ name: "Praxa", idempotencyKey: "desktop:default-agent:v1" }, requestOptions(signal)), signal);
    profiles.push(created);
    return created;
  }
  function resolveCachedDirect(value: string, signal?: AbortSignal): PraxaCatalogAddress | undefined {
    fence(signal);
    if (!loaded) return undefined;
    const desktopId = canonicalId(id(value)), profile = profiles.find(row => row.id === desktopId);
    const conversation = profile ? primaryConversation(profile.id, conversations, imports.preferredConversations, imports.openedConversations)
      : conversations.find(row => row.id === desktopId && !row.deleted);
    if (!conversation || conversation.kind !== "direct" || conversation.archived || conversation.deleted) return undefined;
    // This only selects an already-authorized address. Allocation and room grants stay serialized.
    if (profile) imports.bindOpenedProfile(profile.id, conversation.id);
    activeId = desktopId;
    publish(); fence(signal);
    return { agentId: conversation.agentId, conversationId: conversation.id, productId: conversation.productId,
      desktopId, kind: "direct", participants: [] };
  }
  async function resolveInternal(value: string, signal?: AbortSignal): Promise<PraxaCatalogAddress> {
    await ensureLoaded(signal);
    const desktopId = canonicalId(id(value));
    const profile = profiles.find(row => row.id === desktopId);
    let conversation = profile ? primaryConversation(profile.id, conversations, imports.preferredConversations, imports.openedConversations)
      : conversations.find(row => row.id === desktopId && !row.deleted);
    if (!conversation && profile) {
      conversation = await api(() => client.conversations.create({ agentId: profile.id, kind: "direct", title: profile.name,
        // main is account-wide; a per-agent DM must never take over that chat.
        main: false, idempotencyKey: key("agent-dm", profile.id) }, requestOptions(signal)), signal);
      conversations = [...conversations.filter(row => row.id !== conversation!.id), conversation];
    }
    if (!conversation) throw new Error("This chat is no longer available in the current account.");
    if (conversation.archived || conversation.deleted) throw new Error("Restore this chat before continuing it.");
    if (profile) imports.bindOpenedProfile(profile.id, conversation.id);
    activeId = desktopId;
    const members = conversation.kind === "room"
      ? (await api(() => client.participants.list(conversation!.id, requestOptions(signal)), signal)).items : [];
    if (conversation.kind === "room") participants.set(conversation.id, members);
    publish();
    return { agentId: conversation.agentId, conversationId: conversation.id, productId: conversation.productId,
      desktopId, kind: conversation.kind, participants: members };
  }
  function summary(rowId: string): Row {
    const row = roster.find(candidate => candidate.id === rowId);
    if (!row) throw new Error("The saved agent or chat is unavailable; refresh the sidebar.");
    return row;
  }
  function createKey(request: Record<string, unknown>): string {
    return typeof request.clientNonce === "string" && request.clientNonce ? key("create", request.clientNonce) : `desktop:create:${randomUUID()}`;
  }
  function profileFields(request: Record<string, unknown>) {
    const raw = text(request.description);
    const marker = raw.indexOf("\n\nInstructions:\n");
    return { name: text(request.name, "Praxa") || "Praxa", description: marker < 0 ? raw : raw.slice(0, marker),
      instructions: typeof request.instructions === "string" ? request.instructions.trim() : marker < 0 ? undefined : raw.slice(marker + "\n\nInstructions:\n".length),
      ...(Array.isArray(request.capabilities) ? { capabilities: request.capabilities as string[] } : {}),
      ...(typeof request.markId === "string" ? { markId: request.markId } : {}),
    };
  }
  async function create(request: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    await ensureLoaded(signal);
    const nonce = createKey(request);
    if (request.entityKind === "chat") {
      const ownerId = typeof request.ownerAgentId === "string" ? canonicalId(id(request.ownerAgentId)) : undefined;
      const owner = ownerId ? profiles.find(profile => profile.id === ownerId) : await defaultProfile(signal);
      if (!owner) throw new Error("Choose an existing Praxa agent in this account.");
      const created = await api(() => client.conversations.create({ agentId: owner.id, kind: "direct", title: text(request.name, "New chat"),
        main: false, idempotencyKey: nonce }, requestOptions(signal)), signal);
      conversations = [...conversations.filter(row => row.id !== created.id), created];
      activeId = created.id;
      publish();
      return { agent: summary(created.id), transcript: [] };
    }
    if (request.entityKind != null && request.entityKind !== "agent") throw new Error("Choose a chat or a Praxa agent.");
    const created = await api(() => client.agents.create({ ...profileFields(request), idempotencyKey: nonce }, requestOptions(signal)), signal);
    profiles = [...profiles.filter(profile => profile.id !== created.id), created];
    activeId = created.id;
    publish();
    return { agent: summary(created.id), transcript: [] };
  }
  function requestedMembers(request: Record<string, unknown>): string[] {
    const values = request.memberAgentIds ?? request.memberIds;
    if (!Array.isArray(values) || values.length === 0 || values.length > 19) throw new Error("Choose between 1 and 19 existing agents for this group.");
    const ids = [...new Set(values.map(value => canonicalId(id(value))))];
    if (ids.some(memberId => !profiles.some(profile => profile.id === memberId))) throw new Error("Group members must be existing agents in this account.");
    return ids;
  }
  async function setMembers(conversation: Conversation, memberIds: readonly string[], operationKey: string, signal?: AbortSignal): Promise<void> {
    if (conversation.kind !== "room") throw new Error("Choose a group chat to change its agents.");
    let members = (await api(() => client.participants.list(conversation.id, requestOptions(signal)), signal)).items;
    for (const memberId of memberIds) {
      const existing = members.find(member => member.kind === "agent" && member.agentId === memberId && member.state !== "removed" && member.state !== "expired");
      if (existing?.state === "active") continue;
      const profile = profiles.find(row => row.id === memberId)!;
      const invited = existing ?? await api(() => client.participants.invite(conversation.id, { kind: "agent", agentId: memberId,
        displayName: profile.name, audience: members.filter(member => member.state === "active").map(member => member.id),
        idempotencyKey: key("invite", `${operationKey}:${conversation.id}:${memberId}`) }, requestOptions(signal)), signal);
      await api(() => client.participants.accept(conversation.id, invited.id, { expectedRevision: invited.revision,
        idempotencyKey: key("accept", `${operationKey}:${invited.id}`) }, requestOptions(signal)), signal);
      members = (await api(() => client.participants.list(conversation.id, requestOptions(signal)), signal)).items;
    }
    // Invite replacements first so a group always retains at least one agent.
    const removedIds = members.filter(row => row.kind === "agent" && row.state !== "removed" && row.state !== "expired" && row.agentId && !memberIds.includes(row.agentId)).map(row => row.id);
    for (const removedId of removedIds) {
      const member = members.find(row => row.id === removedId)!;
      await api(() => client.participants.remove(conversation.id, member.id, { expectedRevision: member.revision,
        idempotencyKey: key("remove", `${operationKey}:${member.id}`) }, requestOptions(signal)), signal);
      // Removing a peer also advances remaining participant revisions.
      members = (await api(() => client.participants.list(conversation.id, requestOptions(signal)), signal)).items;
    }
    participants.set(conversation.id, members);
  }
  async function createGroup(request: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    await ensureLoaded(signal);
    const memberIds = requestedMembers(request);
    const nonce = createKey(request);
    const conversation = await api(() => client.conversations.create({ agentId: memberIds[0]!, kind: "room",
      title: text(request.name, "Multi agent"), idempotencyKey: nonce, main: false }, requestOptions(signal)), signal);
    conversations = [...conversations.filter(row => row.id !== conversation.id), conversation];
    await setMembers(conversation, memberIds, nonce, signal);
    activeId = conversation.id;
    publish();
    return { agent: summary(conversation.id), transcript: [] };
  }
  async function update(request: Record<string, unknown>, signal?: AbortSignal): Promise<Row> {
    await refreshInternal(signal, false);
    const rowId = canonicalId(id(request.id));
    const changes = record(request.profile);
    const profile = profiles.find(row => row.id === rowId);
    if (profile) {
      if (profile.revision == null) throw new Error("Refresh this agent before editing it.");
      const fields = profileFields(changes);
      const next = await api(() => client.agents.update(profile.id, {
        ...(typeof changes.name === "string" ? { name: fields.name } : {}),
        ...(typeof changes.description === "string" ? { description: fields.description } : {}),
        ...(fields.instructions === undefined ? {} : { instructions: fields.instructions }),
        ...(fields.capabilities === undefined ? {} : { capabilities: fields.capabilities }),
        ...(changes.markId === null ? { markId: null } : fields.markId === undefined ? {} : { markId: fields.markId }),
        expectedRevision: profile.revision!,
      }, requestOptions(signal)), signal);
      profiles = profiles.map(row => row.id === next.id ? next : row);
    } else {
      const conversation = conversations.find(row => row.id === rowId && !row.deleted);
      if (!conversation) throw new Error("This chat is no longer available.");
      const next = await api(() => client.conversations.update(rowId, { title: text(changes.name ?? changes.title, conversation.title) || "New chat",
        expectedRevision: conversation.revision }, requestOptions(signal)), signal);
      conversations = conversations.map(row => row.id === next.id ? next : row);
    }
    publish();
    return summary(rowId);
  }
  const methods = new Set(["listAgents", "countAgents", "createAgent", "createGroup", "setGroupMembers", "updateAgent", "deleteAgents", "duplicateAgent",
    "setAgentUnread", "setAgentHiddenFromSidebar", "setAgentNotifyOnUpdates", "setAgentNotificationsEnabled", "getAgentAvatar", "kickstartAgent", "getActiveAgent"]);

  async function dispatchInternal(method: string, raw: unknown, signal?: AbortSignal): Promise<{ handled: boolean; value?: unknown }> {
    fence(signal);
    const request = record(raw);
    let value: unknown;
    if (method === "listAgents" || method === "countAgents") {
      const rows = await refreshInternal(signal);
      value = method === "listAgents" ? rows : rows.length;
    } else if (method === "createAgent") value = await create(request, signal);
    else if (method === "createGroup") value = await createGroup(request, signal);
    else if (method === "updateAgent") value = await update(request, signal);
    else if (method === "setGroupMembers") {
      await refreshInternal(signal, false);
      const conversation = conversations.find(row => row.id === canonicalId(id(request.id)) && !row.deleted);
      if (!conversation) throw new Error("This group chat is no longer available.");
      await setMembers(conversation, requestedMembers(request), createKey(request), signal);
      publish(); value = summary(conversation.id);
    } else if (method === "deleteAgents") {
      await refreshInternal(signal, false);
      if (!Array.isArray(request.ids) || request.ids.length > 100) throw new Error("Choose the agents or chats to delete.");
      for (const rowId of [...new Set(request.ids.map(value => canonicalId(id(value))))]) {
        const profile = profiles.find(row => row.id === rowId);
        if (profile) {
          if (profile.editable === false || profile.revision == null) throw new Error("The product manages this assistant profile.");
          const result = await api(() => client.agents.remove(rowId, { expectedRevision: profile.revision! }, requestOptions(signal)), signal);
          if (!result.removed) throw new Error("The agent was not deleted.");
          profiles = profiles.filter(row => row.id !== rowId);
        } else {
          const conversation = conversations.find(row => row.id === rowId && !row.deleted);
          if (!conversation) throw new Error("This chat is no longer available.");
          const result = await api(() => client.conversations.remove(rowId, { expectedRevision: conversation.revision }, requestOptions(signal)), signal);
          if (!result.removed) throw new Error("The chat was not deleted.");
          conversations = conversations.filter(row => row.id !== rowId);
        }
        display.delete(rowId);
        manuallyUnread.delete(rowId);
        if (activeId === rowId) activeId = "";
        if (viewedConversation?.desktopId === rowId) viewedConversation = undefined;
      }
      await refreshInternal(signal); value = { transcript: [], removed: true };
    } else if (method === "duplicateAgent") {
      await ensureLoaded(signal);
      const rowId = canonicalId(id(request.id));
      const profile = profiles.find(row => row.id === rowId);
      const conversation = conversations.find(row => row.id === rowId && !row.deleted);
      if (profile) value = await create({ ...profile, name: `${profile.name} copy`, entityKind: "agent" }, signal);
      else if (conversation?.kind === "room") value = await createGroup({ name: `${conversation.title || "Multi agent"} copy`,
        memberAgentIds: (participants.get(conversation.id) ?? []).filter(row => row.kind === "agent" && row.state === "active").map(row => row.agentId) }, signal);
      else if (conversation) value = await create({ name: `${conversation.title || "New chat"} copy`, entityKind: "chat", ownerAgentId: conversation.agentId }, signal);
      else throw new Error("This agent or chat is no longer available.");
    } else {
      await ensureLoaded(signal);
      const rowId = typeof request.id === "string" ? canonicalId(id(request.id)) : activeId;
      if (!profiles.some(row => row.id === rowId) && !conversations.some(row => row.id === rowId && !row.deleted)) throw new Error("Choose an existing agent or chat in this account.");
      if (method === "getAgentAvatar") value = { dataUrl: null, version: null };
      else if (method === "kickstartAgent") value = { kickedOff: false };
      else if (method === "getActiveAgent") value = summary(rowId);
      else {
        const state = display.get(rowId) ?? {};
        if (method === "setAgentUnread") {
          state.unread = request.isUnread === true;
          if (state.unread) manuallyUnread.add(rowId); else manuallyUnread.delete(rowId);
          const conversationId = roster.find(row => row.id === rowId)?.conversationId;
          if (!state.unread && typeof conversationId === "string") clearConversationUnread({ desktopId: rowId, conversationId }, false);
        }
        if (method === "setAgentNotifyOnUpdates") state.notifyOnUpdates = request.isEnabled === true;
        if (method === "setAgentNotificationsEnabled") state.notifications = request.isEnabled === true;
        if (method === "setAgentHiddenFromSidebar") {
          const conversation = conversations.find(row => row.id === rowId && !row.deleted);
          if (conversation) {
            const next = await api(() => client.conversations.update(conversation.id, { archived: request.isHidden === true, expectedRevision: conversation.revision }, requestOptions(signal)), signal);
            conversations = conversations.map(row => row.id === next.id ? next : row);
          } else state.hidden = request.isHidden === true;
        }
        display.set(rowId, state); publish(); value = undefined;
      }
    }
    fence(signal);
    return { handled: true, value };
  }
  return {
    canonicalId,
    getRoster: () => { fence(); return roster.slice(); },
    noteAssistantMessage(address: PraxaCatalogAddress) {
      fence();
      // Address resolution is also used by previews and tools. Only an explicit
      // transcript activation identifies the conversation the user is reading.
      if (isWindowFocused && visibleDesktopId === viewedConversation?.desktopId
        && viewedConversation?.conversationId === address.conversationId) return;
      let changed = false;
      for (const rowId of conversationRowIds(address)) {
        const state = display.get(rowId);
        if (state?.unread) continue;
        display.set(rowId, { ...state, unread: true }); changed = true;
      }
      if (changed && loaded) publish();
    },
    noteConversationViewed(address: PraxaCatalogAddress) {
      fence();
      viewedConversation = address;
      const changed = clearConversationUnread(address, false);
      if (changed && loaded) publish();
    },
    setConversationVisible(value: string, isVisible: boolean) {
      fence();
      const rowId = value ? canonicalId(id(value)) : "";
      if (!isVisible) {
        // An old renderer effect's cleanup must not hide a newly selected chat.
        if (visibleDesktopId === rowId) visibleDesktopId = "";
        return;
      }
      visibleDesktopId = canonicalId(id(value));
      if (isWindowFocused && viewedConversation?.desktopId === visibleDesktopId
        && clearConversationUnread(viewedConversation, true) && loaded) publish();
    },
    setWindowFocused(isFocused: boolean) {
      fence();
      const becameFocused = isFocused && !isWindowFocused;
      isWindowFocused = isFocused;
      if (becameFocused && viewedConversation?.desktopId === visibleDesktopId
        && clearConversationUnread(viewedConversation, true) && loaded) publish();
    },
    adoptImports: (imported: PraxaDesktopImportProjection, signal?: AbortSignal) => serial(() => imports.adoptImports(imported, signal)),
    setActivity(value: string, activity: { isBusy: boolean; currentActivity?: unknown; waitingReason?: string | undefined;
      unconfirmedClientNonces?: readonly string[]; awaitingUserResponse?: unknown }) {
      fence();
      const rowId = canonicalId(id(value));
      display.set(rowId, { ...display.get(rowId), ...activity });
      if (loaded) publish();
    },
    refresh: (signal?: AbortSignal, emit = true) => serial(() => refreshInternal(signal, emit)),
    resolveConversation: async (value: string, signal?: AbortSignal) => resolveCachedDirect(value, signal)
      ?? await serial(() => resolveInternal(value, signal)),
    dispatch: (method: string, args: unknown, signal?: AbortSignal): Promise<{ handled: boolean; value?: unknown }> => methods.has(method)
      ? serial(() => dispatchInternal(method, args, signal)) : Promise.resolve({ handled: false }),
    dispose() { disposed = true; profiles = []; conversations = []; roster = []; participants.clear(); display.clear(); manuallyUnread.clear(); viewedConversation = undefined; imports.dispose(); },
  };
}

export type PraxaCatalog = ReturnType<typeof createPraxaCatalog>;
