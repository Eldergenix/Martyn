import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let temporary, api;
before(async () => {
  temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-chat-identity-"));
  const output = path.join(temporary, "identity.mjs");
  await build({ stdin: { contents: [
    'export * from "./source/shared/agents/entity-kind.ts";',
    'export * from "./source/host/agents/agent-profile.ts";',
    'export * from "./source/host/extensions/session/agent-session.ts";',
    'export * from "./source/host/extensions/session/session-materialization.ts";',
    'export * from "./source/host/extensions/session/session-summaries.ts";',
    'export * from "./source/host/extensions/transcript/agent-lifecycle.ts";',
    'export * from "./source/node-agent-coordinator/inference-personas.ts";',
    'export * from "./source/node-agent-coordinator/browser-agent-mentions.ts";',
  ].join("\n"), resolveDir: root }, outfile: output, bundle: true, platform: "node", format: "esm", target: "node22", logLevel: "silent" });
  api = await import(pathToFileURL(output).href);
});
after(async () => { if (temporary) await rm(temporary, { recursive: true, force: true }); });

const roster = [
  { id: "owner", entityKind: "agent", name: "Ada", description: "Use the saved research specialty." },
  { id: "legacy", name: "Legacy bot", description: "Existing profile" },
  { id: "chat", entityKind: "chat", name: "Plan a trip", description: "A chat title is not an identity" },
  { id: "child", entityKind: "chat", ownerAgentId: "owner", name: "Research notes" },
  { id: "group", isGroup: true, memberIds: ["owner", "legacy"], name: "Team" },
];

test("general chat titles never become identities, while existing agents keep their identity", () => {
  const plan = api.resolveRoutedPersonaPlan("chat", roster);
  assert.equal(plan.conversation.name, "Plan a trip");
  assert.deepEqual(plan.members, [{ id: "chat", name: "Praxa", description: "" }]);
  assert.equal(api.resolvePraxaAgentScopeId("chat", roster), null);
  assert.equal(api.resolvePraxaAgentScopeId("legacy", roster), "legacy");
  assert.equal(api.resolveRoutedPersonaPlan("legacy", roster).members[0].name, "Legacy bot");
});

test("child chats inherit only their live owner's identity and keep their own conversation context", () => {
  const plan = api.resolveRoutedPersonaPlan("child", roster);
  assert.equal(plan.conversation.id, "child");
  assert.deepEqual(plan.members, [{ id: "owner", name: "Ada", description: "Use the saved research specialty." }]);
  assert.equal(api.resolvePraxaAgentScopeId("child", roster), "owner");
  const updated = roster.map(row => row.id === "owner" ? { ...row, name: "New name", description: "Updated instructions", transcript: ["Private owner DM"] } : row);
  const latest = api.resolveRoutedPersonaPlan("child", updated);
  assert.equal(latest.members[0].name, "New name");
  assert.equal(latest.members[0].description, "Updated instructions");
  assert.doesNotMatch(JSON.stringify(latest), /Private owner DM/);
  assert.deepEqual(api.routedPersonaMessages([{ role: "user", content: "This chat only" }], latest.isGroup), [{ role: "user", content: "This chat only" }]);
});

test("missing and non-agent owners fail closed and chats cannot become group or browser invitees", () => {
  for (const ownerAgentId of ["foreign", "chat", "group", "child"]) {
    assert.throws(() => api.resolveRoutedPersonaPlan("child", roster.map(row => row.id === "child" ? { ...row, ownerAgentId } : row)), /no longer available/);
  }
  assert.throws(() => api.resolvePraxaAgentScopeId("foreign", roster), /current account/);
  assert.throws(() => api.resolveRoutedPersonaPlan("group", roster.map(row => row.id === "group" ? { ...row, memberIds: ["chat"] } : row)), /Praxa agents/);
  assert.deepEqual(roster.filter(api.isPraxaAgent).map(row => row.id), ["owner", "legacy"]);
  const plan = api.resolveBrowserPersonaPlan({ agentId: "owner", roster, browserSessionId: "browser", richText: JSON.stringify({ type: "doc", content: [{ type: "mention", attrs: { id: "chat", label: "Plan a trip" } }] }) });
  assert.deepEqual(plan.members.map(member => member.id), ["owner"]);
});

test("chat ownership survives a profile rename, summary projection, and a fresh store", async () => {
  const rootDir = path.join(temporary, "profiles");
  const store = new api.SandAgentSessionStore(rootDir);
  store.writeAgentProfileFile("child", { name: "New chat", description: "", entityKind: "chat", ownerAgentId: "owner" });
  store.writeAgentProfileFile("child", { name: "Edited title", description: "Updated text", entityKind: "agent", ownerAgentId: "attacker" });
  const reopened = new api.SandAgentSessionStore(rootDir);
  assert.equal(reopened.getAgentProfileText("child").entityKind, "chat");
  assert.equal(reopened.getAgentProfileText("child").ownerAgentId, "owner");
  assert.equal(reopened.getAgentProfileText("child").name, "Edited title");
  const summary = api.minimalAgentSummary({ dirName: "child", dbPath: path.join(rootDir, "child", "store.db") });
  assert.equal(summary.entityKind, "chat");
  assert.equal(summary.ownerAgentId, "owner");
  await mkdir(path.join(rootDir, "legacy"), { recursive: true });
  await writeFile(path.join(rootDir, "legacy", "profile.json"), JSON.stringify({ name: "Kept bot", description: "" }));
  assert.equal(api.praxaEntityKind(reopened.getAgentProfileText("legacy")), "agent");
  assert.equal(await reopened.countOwnedAgents(), 1);
  const saved = JSON.parse(await readFile(path.join(rootDir, "child", "profile.json"), "utf8"));
  assert.equal(saved.ownerAgentId, "owner");
});

test("creating chats bypasses the named-agent cap without changing legacy agent creation", async () => {
  const materializer = new api.SandSessionMaterialization({ getAgentDir: id => path.join(temporary, id) });
  materializer.isAgentCapReached = async () => true;
  materializer.materializeSession = async (id, profile) => ({ id, profile });
  const chat = await materializer.createSession({ name: "New chat", entityKind: "chat" });
  assert.equal(chat.profile.entityKind, "chat");
  await assert.rejects(materializer.createSession({ name: "Named agent" }), /Agent limit/);
});

test("minting a chat validates its owner and disables automatic agent introductions", async () => {
  const stored = [], introductions = [];
  const lifecycle = new api.AgentLifecycle({ sessionStore: {
    async listAgents() { return roster; },
    async createSession(profile) { stored.push(profile); return { id: "created", db: { setIntroductionPending(value) { introductions.push(value); } } }; },
  } });
  await lifecycle.mintAgentSession({ name: "General", entityKind: "chat" }, "user", { isKickstartRequested: true });
  await lifecycle.mintAgentSession({ name: "Owned", entityKind: "chat", ownerAgentId: "owner" }, "user", {});
  await lifecycle.mintAgentSession({ name: "Legacy explicit agent" }, "user", {});
  assert.deepEqual(introductions, [false, false, true]);
  assert.equal(stored[2].entityKind, "agent");
  for (const ownerAgentId of ["foreign", "chat", "group", "../owner"]) {
    await assert.rejects(lifecycle.mintAgentSession({ name: "Invalid", entityKind: "chat", ownerAgentId }, "user", {}));
  }
  assert.equal(stored.length, 3, "invalid owners must fail before a transcript is created");
});
