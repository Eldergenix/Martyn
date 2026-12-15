import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

let temporary, organize, conversationAgentIdentity;
before(async () => {
  temporary = await mkdtemp(path.join(tmpdir(), "praxa-chat-sidebar-"));
  const outfile = path.join(temporary, "model.mjs");
  await build({ stdin: { contents: 'export * from "./frontend/src/production/sidebar-model"; export * from "./frontend/src/production/conversation-presentation";', resolveDir: process.cwd() }, outfile, bundle: true, format: "esm", platform: "node" });
  const api = await import(pathToFileURL(outfile).href);
  organize = api.organizeSidebarConversations;
  conversationAgentIdentity = api.conversationAgentIdentity;
});
after(async () => { await rm(temporary, { recursive: true, force: true }); });

const ids = rows => rows.map(row => row.id);
test("general chats stay separate from reusable agents, groups and orphaned chats remain reachable", () => {
  const rows = [
    { id: "legacy" }, { id: "agent", entityKind: "agent" },
    { id: "general", entityKind: "chat" },
    { id: "child", entityKind: "chat", ownerAgentId: "agent" },
    { id: "group", entityKind: "chat", isGroup: true, ownerAgentId: "agent" },
    { id: "shared", entityKind: "agent", memberIds: ["agent"] },
    { id: "orphan", entityKind: "chat", ownerAgentId: "hidden" },
  ];
  const result = organize(rows, []);
  assert.deepEqual(ids(result.agents), ["legacy", "agent"]);
  assert.deepEqual(ids(result.recents), ["general", "group", "shared", "orphan"]);
  assert.deepEqual(ids(result.childrenByAgent.get("agent")), ["child"]);
});

test("explicit pins and custom sections win over nesting without losing owner children", () => {
  const owner = { id: "owner", entityKind: "agent", isPinned: true };
  const pin = { id: "pin", entityKind: "chat", ownerAgentId: "owner", isPinned: true };
  const nested = { id: "nested", entityKind: "chat", ownerAgentId: "owner" };
  const custom = { id: "custom", entityKind: "chat", ownerAgentId: "owner" };
  const sectionOwner = { id: "section-owner", entityKind: "agent" };
  const sectionChild = { id: "section-child", entityKind: "chat", ownerAgentId: "section-owner" };
  const result = organize([owner, pin, nested, custom, sectionOwner, sectionChild], ["pin", "owner"], [
    { id: "custom-section", isSynthetic: false, agents: [custom, sectionOwner] },
    { id: "__agents__", isSynthetic: true, agents: [nested, sectionChild] }
  ]);
  assert.deepEqual(ids(result.pinned), ["pin", "owner"]);
  assert.deepEqual(result.agents, []);
  assert.deepEqual(result.recents, []);
  assert.deepEqual(ids(result.childrenByAgent.get("owner")), ["nested"]);
  assert.deepEqual(ids(result.childrenByAgent.get("section-owner")), ["section-child"]);
  const displayed = [...result.pinned, ...result.agents, ...result.recents, ...[...result.childrenByAgent.values()].flat(), custom, sectionOwner];
  assert.equal(displayed.length, new Set(ids(displayed)).size);
  assert.equal(displayed.length, 6);
});

// Presentation uses the same persisted identity as the sidebar, never a chat title.
test("Messages presentation follows agent ownership without changing general or group chats", () => {
  const owner = { id: "owner", entityKind: "agent", name: "Research" };
  const general = { id: "general", entityKind: "chat", name: "Research" };
  const child = { id: "child", entityKind: "chat", ownerAgentId: "owner" };
  const group = { ...child, id: "group", memberIds: ["owner"] };
  const orphan = { ...child, id: "orphan", ownerAgentId: "missing" };
  const rows = [owner, general, child, group, orphan];
  assert.equal(conversationAgentIdentity(owner, rows), owner);
  assert.equal(conversationAgentIdentity(child, rows), owner);
  for (const chat of [general, group, orphan, null]) assert.equal(conversationAgentIdentity(chat, rows), null);
  assert.deepEqual(ids(organize(rows, []).recents), ["general", "group", "orphan"]);
});
