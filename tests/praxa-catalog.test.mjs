import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL, fileURLToPath } from "node:url";
import { build } from "esbuild";

let temporary, module, platformModule;
before(async () => {
  temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-catalog-"));
  const outfile = path.join(temporary, "catalog.mjs");
  await build({ entryPoints: [fileURLToPath(new URL("../source/node-agent-coordinator/praxa-catalog.ts", import.meta.url))],
    outfile, bundle: true, platform: "node", format: "esm", target: "node22" });
  module = await import(pathToFileURL(outfile).href);
  const platformOutfile = path.join(temporary, "platform-catalog.mjs");
  await build({ entryPoints: [fileURLToPath(new URL("../source/node-agent-coordinator/praxa-platform-catalog.ts", import.meta.url))],
    outfile: platformOutfile, bundle: true, platform: "node", format: "esm", target: "node22" });
  platformModule = await import(pathToFileURL(platformOutfile).href);
});
after(async () => { await rm(temporary, { recursive: true, force: true }); });

const clone = value => structuredClone(value);
function fixture() {
  let sequence = 0;
  const profiles = ["praxa", "alpha", "beta", "gamma"].map(id => ({ id, name: id === "praxa" ? "Praxa" : id,
    capabilities: ["model"], description: "", revision: 0, editable: id !== "praxa" }));
  const conversations = [], participants = new Map(), calls = [], keys = new Map();
  let current = true;
  const timestamp = "2026-10-06T10:00:00Z";
  const client = {
    agents: {
      list: async () => ({ items: clone(profiles) }),
      create: async input => {
        calls.push(["agents.create", clone(input)]);
        if (keys.has(input.idempotencyKey)) return clone(keys.get(input.idempotencyKey));
        const profile = { id: `profile-${++sequence}`, ...input, capabilities: input.capabilities ?? ["model"], revision: 0, editable: true };
        delete profile.idempotencyKey; profiles.push(profile); keys.set(input.idempotencyKey, profile); return clone(profile);
      },
      update: async (id, input) => {
        calls.push(["agents.update", id, clone(input)]);
        const index = profiles.findIndex(row => row.id === id), previous = profiles[index];
        assert.equal(input.expectedRevision, previous.revision);
        const { expectedRevision, ...changes } = input;
        profiles[index] = { ...previous, ...changes, revision: expectedRevision + 1 }; return clone(profiles[index]);
      },
      remove: async (id, input) => {
        const index = profiles.findIndex(row => row.id === id);
        assert.equal(input.expectedRevision, profiles[index].revision); profiles.splice(index, 1); return { removed: true };
      },
    },
    conversations: {
      list: async () => ({ items: clone(conversations) }),
      create: async input => {
        calls.push(["conversations.create", clone(input)]);
        if (keys.has(input.idempotencyKey)) return clone(keys.get(input.idempotencyKey));
        assert.equal(input.main, false);
        const conversation = { id: `chat-${++sequence}`, productId: "praxa-mobile", agentId: input.agentId, kind: input.kind,
          title: input.title, main: false, archived: false, revision: 0, createdAt: timestamp, updatedAt: timestamp };
        conversations.push(conversation); keys.set(input.idempotencyKey, conversation);
        participants.set(conversation.id, [
          { id: `human-${sequence}`, conversationId: conversation.id, kind: "human", displayName: "You", state: "active", revision: 0 },
          { id: `owner-${sequence}`, conversationId: conversation.id, kind: "agent", agentId: input.agentId, displayName: input.agentId, state: "active", revision: 0 },
        ]);
        return clone(conversation);
      },
      update: async (id, input) => {
        calls.push(["conversations.update", id, clone(input)]);
        const index = conversations.findIndex(row => row.id === id), previous = conversations[index];
        assert.equal(input.expectedRevision, previous.revision);
        const { expectedRevision, ...changes } = input;
        conversations[index] = { ...previous, ...changes, revision: expectedRevision + 1 }; return clone(conversations[index]);
      },
      remove: async (id, input) => {
        const index = conversations.findIndex(row => row.id === id);
        assert.equal(input.expectedRevision, conversations[index].revision); conversations.splice(index, 1); return { removed: true };
      },
    },
    participants: {
      list: async conversationId => ({ items: clone(participants.get(conversationId) ?? []) }),
      invite: async (conversationId, input) => {
        calls.push(["participants.invite", conversationId, clone(input)]);
        const members = participants.get(conversationId);
        assert.ok(input.audience.every(id => members.some(member => member.id === id && member.state === "active")));
        const participant = { id: `member-${++sequence}`, conversationId, agentId: input.agentId, kind: "agent",
          displayName: input.displayName, state: "invited", revision: 0 };
        members.push(participant); return clone(participant);
      },
      accept: async (conversationId, participantId, input) => {
        calls.push(["participants.accept", participantId, clone(input)]);
        const members = participants.get(conversationId), participant = members.find(row => row.id === participantId);
        assert.equal(input.expectedRevision, participant.revision);
        for (const member of members) if (member.state === "active") member.revision++;
        participant.state = "active"; participant.revision++; return clone(participant);
      },
      remove: async (conversationId, participantId, input) => {
        calls.push(["participants.remove", participantId, clone(input)]);
        const members = participants.get(conversationId), participant = members.find(row => row.id === participantId);
        assert.equal(input.expectedRevision, participant.revision);
        for (const member of members) if (member.state === "active") member.revision++;
        participant.state = "removed"; return clone(participant);
      },
    },
  };
  const events = [];
  return { client, profiles, conversations, participants, calls, events,
    closeAccount() { current = false; },
    options: { client, postEvent: (family, payload) => events.push({ family, payload }), assertCurrent() { if (!current) throw new Error("account changed"); } },
  };
}

test("late imports preserve an opened cloud DM and keep imported history accessible", async () => {
  const f = fixture(), catalog = module.createPraxaCatalog(f.options);
  const opened = await catalog.resolveConversation("alpha");
  const imported = await f.client.conversations.create({ agentId: "alpha", kind: "dm", title: "Imported history",
    main: false, idempotencyKey: "retained-import" });
  await catalog.adoptImports({ aliases: new Map([["legacy-alpha", "alpha"], ["legacy-chat", imported.id]]),
    preferredConversations: new Map([["alpha", imported.id]]) });
  assert.equal((await catalog.resolveConversation("alpha")).conversationId, opened.conversationId);
  assert.equal((await catalog.resolveConversation("legacy-alpha")).conversationId, opened.conversationId);
  assert.equal((await catalog.resolveConversation("legacy-chat")).conversationId, imported.id);
  assert.ok(catalog.getRoster().some(row => row.id === imported.id), "retained history must remain selectable");
  await assert.rejects(catalog.adoptImports({ aliases: new Map([["legacy-alpha", "beta"]]), preferredConversations: new Map() }), /identity changed/);
  assert.equal(catalog.canonicalId("legacy-alpha"), "alpha");
  f.closeAccount();
  await assert.rejects(catalog.adoptImports({ aliases: new Map(), preferredConversations: new Map() }), /account changed/);
  catalog.dispose();
});

test("ordinary chats preserve mobile conversation IDs across refresh; profiles are distinct reusable identities", async () => {
  const f = fixture(), catalog = module.createPraxaCatalog(f.options);
  const created = (await catalog.dispatch("createAgent", { entityKind: "chat", name: "Trip planning", ownerAgentId: "alpha", clientNonce: "first-chat" })).value.agent;
  assert.equal(created.entityKind, "chat"); assert.equal(created.ownerAgentId, "alpha");
  assert.equal(f.calls.filter(([method]) => method === "agents.create").length, 0);
  assert.equal((await catalog.refresh()).find(row => row.id === created.id).name, "Trip planning");
  assert.deepEqual(await catalog.resolveConversation(created.id), {
    agentId: "alpha", conversationId: created.id, productId: "praxa-mobile", desktopId: created.id, kind: "direct", participants: [],
  });
  const profile = (await catalog.dispatch("createAgent", { entityKind: "agent", name: "Designer",
    description: "Visual assistant\n\nInstructions:\nUse the shared workspace.", clientNonce: "new-profile" })).value.agent;
  assert.equal(profile.entityKind, "agent"); assert.equal(profile.instructions, "Use the shared workspace.");
  const address = await catalog.resolveConversation(profile.id);
  assert.notEqual(address.conversationId, profile.id); assert.equal(address.agentId, profile.id);
  assert.equal((await catalog.resolveConversation(profile.id)).conversationId, address.conversationId);
  await catalog.dispatch("updateAgent", { id: profile.id, profile: { name: "Workspace designer", description: "Updated" } });
  assert.equal(catalog.getRoster().find(row => row.id === profile.id).name, "Workspace designer");
  await catalog.dispatch("updateAgent", { id: created.id, profile: { name: "Chicago trip" } });
  assert.equal(f.conversations.find(row => row.id === created.id).title, "Chicago trip");
  await catalog.dispatch("deleteAgents", { ids: [created.id] });
  assert.ok(!catalog.getRoster().some(row => row.id === created.id));
  assert.ok(catalog.getRoster().some(row => row.id === "alpha")); catalog.dispose();
});

test("general chats run on the shared assistant but surface as owner-less Recents rows; explicit choices keep their owner", async () => {
  const f = fixture();
  f.profiles.unshift({ id: "imported-praxa", name: "Praxa", capabilities: ["model"], revision: 1, editable: true });
  f.profiles.push({ id: "assistant", name: "Praxa", capabilities: ["model", "computer", "connector"], revision: 1, editable: false });
  const catalog = module.createPraxaCatalog(f.options);
  const general = (await catalog.dispatch("createAgent", { entityKind: "chat", name: "General" })).value.agent;
  assert.equal(f.calls.find(([method]) => method === "conversations.create")?.[1].agentId, "assistant", "the shared assistant runs the chat");
  assert.equal(general.entityKind, "chat");
  assert.equal(general.ownerAgentId, undefined, "a general chat is not nested under the assistant's folder");
  assert.equal(general.canonicalAgentId, "assistant");
  assert.equal(f.calls.filter(([method]) => method === "agents.create").length, 0);
  const chosen = (await catalog.dispatch("createAgent", { entityKind: "chat", name: "Chosen", ownerAgentId: "imported-praxa" })).value.agent;
  assert.equal(chosen.ownerAgentId, "imported-praxa");
  f.conversations.push({ id: "account-main", agentId: "alpha", kind: "direct", productId: "praxa-mobile", main: true, title: "Account main", revision: 1 });
  await catalog.refresh();
  const designated = (await catalog.dispatch("createAgent", { entityKind: "chat", name: "Designated main" })).value.agent;
  assert.equal(f.calls.filter(([method]) => method === "conversations.create").at(-1)?.[1].agentId, "alpha", "the designated main agent becomes the general assistant");
  assert.equal(designated.ownerAgentId, undefined);
  assert.equal(designated.canonicalAgentId, "alpha");
  const rows = (await catalog.dispatch("listAgents", {})).value;
  assert.equal(rows.find(row => row.id === chosen.id)?.ownerAgentId, "imported-praxa", "explicitly owned chats keep nesting under their agent");
  catalog.dispose();
});

test("group changes use granted room participants and refreshed revisions after each removal", async () => {
  const f = fixture(), catalog = module.createPraxaCatalog(f.options);
  const group = (await catalog.dispatch("createGroup", { name: "Team", memberAgentIds: ["alpha", "beta", "gamma"], clientNonce: "group" })).value.agent;
  assert.deepEqual(group.memberIds.sort(), ["alpha", "beta", "gamma"]);
  const address = await catalog.resolveConversation(group.id);
  assert.equal(address.kind, "room"); assert.equal(address.participants.filter(row => row.state === "active" && row.kind === "agent").length, 3);
  await catalog.dispatch("setGroupMembers", { id: group.id, memberAgentIds: ["gamma"] });
  assert.deepEqual(catalog.getRoster().find(row => row.id === group.id).memberIds, ["gamma"]);
  assert.equal(f.calls.filter(([method]) => method === "participants.remove").length, 2);
  const count = f.conversations.length;
  await assert.rejects(catalog.dispatch("createGroup", { name: "Wrong account", memberAgentIds: ["foreign-agent"] }), /existing agents/);
  assert.equal(f.conversations.length, count);
  catalog.setActivity(group.id, { isBusy: true, currentActivity: { kind: "thinking" } });
  assert.equal(catalog.getRoster().find(row => row.id === group.id).isRunning, true); catalog.dispose();
});

test("received assistant messages track unread by viewed conversation and preserve manual unread", async () => {
  const f = fixture(), catalog = module.createPraxaCatalog(f.options);
  const first = (await catalog.dispatch("createAgent", { entityKind: "chat", ownerAgentId: "alpha", clientNonce: "unread-first" })).value.agent;
  const second = (await catalog.dispatch("createAgent", { entityKind: "chat", ownerAgentId: "alpha", clientNonce: "unread-second" })).value.agent;
  const firstAddress = await catalog.resolveConversation(first.id), secondAddress = await catalog.resolveConversation(second.id);
  const unread = rowId => catalog.getRoster().find(row => row.id === rowId).hasUnread;
  catalog.noteConversationViewed(firstAddress);
  catalog.setConversationVisible(first.id, true);
  catalog.setWindowFocused(true);
  catalog.noteAssistantMessage(firstAddress);
  assert.equal(unread(first.id), false, "a reply in the focused open conversation is already read");
  catalog.setActivity(second.id, { isBusy: true });
  catalog.setActivity(second.id, { isBusy: false });
  assert.equal(unread(second.id), false, "work completion alone is not a received message");
  catalog.noteAssistantMessage(secondAddress);
  assert.equal(unread(second.id), true);
  await catalog.resolveConversation(second.id);
  assert.equal(unread(second.id), true, "address resolution for a tool or preview does not read the chat");
  catalog.noteConversationViewed(secondAddress);
  catalog.setConversationVisible(second.id, true);
  catalog.setConversationVisible(first.id, false);
  catalog.noteAssistantMessage(secondAddress);
  assert.equal(unread(second.id), false);
  catalog.setWindowFocused(false);
  catalog.noteAssistantMessage(secondAddress);
  assert.equal(unread(second.id), true, "an open conversation can receive unread messages while the window is away");
  catalog.setWindowFocused(true);
  assert.equal(unread(second.id), false);
  catalog.setConversationVisible(second.id, false);
  catalog.noteAssistantMessage(secondAddress);
  assert.equal(unread(second.id), true, "a reply stays unread while Home or Studio hides the open transcript");
  catalog.setConversationVisible(second.id, true);
  assert.equal(unread(second.id), false, "returning to the visible chat reads its automatic unread state");
  await catalog.dispatch("setAgentUnread", { id: second.id, isUnread: true });
  catalog.setWindowFocused(false);
  catalog.setWindowFocused(true);
  catalog.noteAssistantMessage(secondAddress);
  assert.equal(unread(second.id), true, "focus and incoming replies preserve an explicit mark unread");
  catalog.noteConversationViewed(secondAddress);
  assert.equal(unread(second.id), false, "explicit opening clears the mark unread");
  catalog.setConversationVisible(second.id, false);
  catalog.noteAssistantMessage(firstAddress);
  assert.equal(unread("alpha"), true, "the same conversation can be reached from its profile row");
  await catalog.dispatch("setAgentUnread", { id: first.id, isUnread: false });
  assert.equal(unread("alpha"), false, "mark read clears alternate rows for the same conversation");
  catalog.dispose();
});

test("a changed account cannot project an in-flight catalog response or retain accessible rows", async () => {
  const f = fixture();
  let release;
  f.client.agents.list = async () => new Promise(resolve => { release = () => resolve({ items: clone(f.profiles) }); });
  const catalog = module.createPraxaCatalog(f.options);
  const pending = catalog.refresh();
  await new Promise(resolve => setImmediate(resolve));
  f.closeAccount(); release();
  await assert.rejects(pending, /account changed/);
  assert.equal(f.events.length, 0); assert.throws(() => catalog.getRoster(), /account changed/); catalog.dispose();
});

test("cached direct addresses bypass roster refresh while allocation and room grants stay serialized", async () => {
  const f = fixture(), catalog = module.createPraxaCatalog(f.options);
  const direct = (await catalog.dispatch("createAgent", { entityKind: "chat", ownerAgentId: "alpha", clientNonce: "cached-direct" })).value.agent;
  const room = (await catalog.dispatch("createGroup", { name: "Room", memberAgentIds: ["alpha", "beta"], clientNonce: "cached-room" })).value.agent;
  let release;
  f.client.agents.list = () => new Promise(resolve => { release = () => resolve({ items: clone(f.profiles) }); });
  const refresh = catalog.refresh();
  await new Promise(resolve => setImmediate(resolve));
  let directResolved = false, profileResolved = false, roomResolved = false, allocationResolved = false;
  const warm = catalog.resolveConversation(direct.id).then(address => { directResolved = true; assert.equal(address.conversationId, direct.id); });
  const profile = catalog.resolveConversation("alpha").then(address => { profileResolved = true; assert.equal(address.conversationId, direct.id); });
  const allocation = catalog.resolveConversation("gamma").then(() => { allocationResolved = true; });
  const grantedRoom = catalog.resolveConversation(room.id).then(address => { roomResolved = true; assert.equal(address.kind, "room"); });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(directResolved, true); assert.equal(profileResolved, true);
  assert.equal(allocationResolved, false); assert.equal(roomResolved, false);
  const stopped = new AbortController(); stopped.abort(new Error("stopped"));
  await assert.rejects(catalog.resolveConversation(direct.id, stopped.signal), /stopped/);
  release();
  await Promise.all([refresh, warm, profile, allocation, grantedRoom]);
  f.closeAccount(); await assert.rejects(catalog.resolveConversation(direct.id), /account changed/);
  catalog.dispose(); await assert.rejects(catalog.resolveConversation(direct.id), /closed/);
});

test("platform catalog retains over 200 chats and archives once across legacy pages", async () => {
  const f = fixture(), timestamp = "2026-10-08T12:00:00Z";
  let platformReads = 0;
  const platformChats = Array.from({ length: 225 }, (_, index) => ({ id: `platform-${index}`, userId: "owner",
    productId: "praxa-mobile", title: `Chat ${index}`, revision: 0, createdAt: timestamp, updatedAt: timestamp,
    metadata: { main: false, starred: false, archived: index === 224 } }));
  f.client.platform = { conversations: { list: async () => { platformReads++; return clone(platformChats); } } };
  f.client.conversations.list = async query => ({ items: [{ id: query.cursor ? "legacy-two" : "legacy-one",
    productId: "praxa-mobile", agentId: "praxa", kind: "direct", title: "Legacy", revision: 0,
    createdAt: timestamp, updatedAt: timestamp }], ...(query.cursor ? {} : { nextCursor: "legacy-next" }) });
  const facade = platformModule.createPraxaPlatformCatalog(f.client), catalog = module.createPraxaCatalog({ ...f.options, client: facade.client });
  await catalog.refresh();
  const chats = catalog.getRoster().filter(row => row.entityKind === "chat");
  assert.equal(chats.length, 227); assert.equal(new Set(chats.map(row => row.id)).size, 227);
  assert.equal(chats.find(row => row.id === "platform-224").isHiddenFromSidebar, true);
  assert.equal(platformReads, 1); catalog.dispose();
});
