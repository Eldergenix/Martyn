import type { AgentProfile, Conversation, PraxaClient, RequestOptions, ResourceQuery } from "@praxa/agent-sdk";
import type { Conversation as PlatformConversation } from "@praxa/sdk";
import type { PraxaDesktopClient } from "../shared/node/praxa-agent-client.js";
import { createPraxaPlatformArtifacts } from "./praxa-platform-artifacts.js";

/** Retain old chats and rooms at their original owner. Only new default-assistant DMs use the platform. */
export function createPraxaPlatformCatalog(client: PraxaDesktopClient) {
  const origins = new Map<string, "platform" | "legacy">();
  const defaults = new Set(["assistant", "praxa", "default"]);
  let defaultAgentId = "assistant", defaultAgent: Promise<void> | undefined;
  function rememberProfiles(items: readonly AgentProfile[]): void {
    for (const profile of items) if (profile.editable === false && /^praxa$/i.test(profile.name)) defaults.add(profile.id);
    const selected = items.find(profile => profile.id === "assistant") ?? items.find(profile => defaults.has(profile.id));
    if (selected) defaultAgentId = selected.id;
  }
  function loadDefaultAgent(options: RequestOptions): Promise<void> {
    if (!defaultAgent) defaultAgent = (async () => {
      let cursor: string | undefined;
      const seen = new Set<string>();
      do {
        const page = await client.agents.list({ limit: 100, ...(cursor ? { cursor } : {}) }, options);
        rememberProfiles(page.items);
        if (page.items.some(profile => profile.id === defaultAgentId)) return;
        cursor = page.nextCursor;
        if (cursor && (seen.has(cursor) || seen.size >= 100)) throw new Error("Refresh the saved agent catalog.");
        if (cursor) seen.add(cursor);
      } while (cursor);
    })().catch(cause => { defaultAgent = undefined; throw cause; });
    return defaultAgent;
  }
  const remember = (id: string, origin: "platform" | "legacy") => {
    const previous = origins.get(id);
    if (previous && previous !== origin) throw new Error("This saved chat has conflicting identities. Refresh its catalog before continuing.");
    origins.set(id, origin);
  };
  const present = (item: PlatformConversation): Conversation => {
    remember(item.id, "platform");
    return { id: item.id, productId: item.productId, agentId: defaultAgentId, kind: "direct", title: item.title,
      archived: item.metadata.archived, starred: item.metadata.starred, main: item.metadata.main,
      revision: item.revision, createdAt: item.createdAt, updatedAt: item.updatedAt };
  };
  async function get(id: string, options: RequestOptions = {}): Promise<Conversation> {
    await loadDefaultAgent(options);
    if (origins.get(id) === "platform") return present(await client.platform.conversations.get(id, options));
    if (origins.get(id) === "legacy") return client.conversations.get(id, options);
    const [platform, legacy] = await Promise.allSettled([
      client.platform.conversations.get(id, options), client.conversations.get(id, options),
    ]);
    if (platform.status === "fulfilled" && legacy.status === "fulfilled") throw new Error("This chat has conflicting saved identities.");
    if (platform.status === "fulfilled") return present(platform.value);
    if (legacy.status === "fulfilled") { remember(id, "legacy"); return legacy.value; }
    throw platform.reason;
  }
  async function isPlatform(id: string, options: RequestOptions = {}): Promise<boolean> {
    if (!origins.has(id)) await get(id, options);
    return origins.get(id) === "platform";
  }
  const conversations: PraxaClient["conversations"] = { ...client.conversations,
    get,
    async list(query: ResourceQuery = {}, options: RequestOptions = {}) {
      const [platform, legacy] = await Promise.all([
        // SDK list drains every platform cursor, including archives; prepend it once to the legacy pages.
        query.cursor ? Promise.resolve([]) : client.platform.conversations.list(options),
        client.conversations.list(query, options),
        loadDefaultAgent(options),
      ]);
      for (const item of legacy.items) remember(item.id, "legacy");
      return { ...legacy, items: [...platform.map(present), ...legacy.items] };
    },
    async create(input, options = {}) {
      await loadDefaultAgent(options);
      if (input.kind === "room" || !defaults.has(input.agentId)) {
        const item = await client.conversations.create(input, options); remember(item.id, "legacy"); return item;
      }
      return present(await client.platform.conversations.create({
        ...(input.title === undefined ? {} : { title: input.title }),
        ...(input.idempotencyKey === undefined ? {} : { idempotencyKey: input.idempotencyKey }),
        metadata: { main: input.main ?? false },
      }, options));
    },
    async update(id, input, options = {}) {
      if (!await isPlatform(id, options)) return client.conversations.update(id, input, options);
      return present(await client.platform.conversations.update(id, { expectedRevision: input.expectedRevision,
        ...(input.title === undefined ? {} : { title: input.title }),
        metadata: { ...(input.archived === undefined ? {} : { archived: input.archived }),
          ...(input.starred === undefined ? {} : { starred: input.starred }) },
      }, options));
    },
    async remove(id, input, options = {}) {
      if (!await isPlatform(id, options)) return client.conversations.remove(id, input, options);
      await client.platform.conversations.delete(id, input, options); return { removed: true };
    },
    async historical(id, query, options = {}) {
      if (await isPlatform(id, options)) return { items: [] };
      return client.conversations.historical(id, query, options);
    },
  };
  const agents: PraxaClient["agents"] = { ...client.agents, async list(...args) {
    const page = await client.agents.list(...args);
    rememberProfiles(page.items);
    return page;
  } };
  return { client: { ...client, conversations, agents, artifacts: createPraxaPlatformArtifacts(client, isPlatform) }, isPlatform };
}
