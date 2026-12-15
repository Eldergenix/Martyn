import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("..", import.meta.url));
const temporary = await mkdtemp(path.join(os.tmpdir(), "grok-browser-mentions-"));
const output = path.join(temporary, "mentions.mjs");
await build({
  stdin: { contents: [
    'export * from "./source/node-agent-coordinator/browser-agent-mentions.ts";',
    'export * from "./source/node-agent-coordinator/inference-personas.ts";',
    'export * from "./source/node-agent-coordinator/composer-reference-context.ts";',
    'export * from "./frontend/src/recovered/features/conversation/workspace/editor-suggestion-production-adapter.ts";',
  ].join("\n"), resolveDir: root, loader: "ts" },
  outfile: output, bundle: true, format: "esm", platform: "node", target: "node22",
});
const api = await import(pathToFileURL(output).href);
test.after(() => rm(temporary, { recursive: true, force: true }));

const roster = [
  { id: "a", name: "Ada", description: "Design expert" },
  { id: "b", name: "Bea", description: "Writing expert" },
  { id: "c", name: "Cal", description: "Research expert" },
  { id: "room", name: "Team", memberIds: ["a", "c"] },
  { id: "remote", name: "Remote", remoteRoom: { ownerAuthId: "foreign" } },
  { id: "shared", name: "Shared", isSharedRoom: true },
  { id: "legacy-shared", name: "Legacy", sharedRoomId: "shared-room" },
  { id: "nested", name: "Nested", memberAgentIds: ["a"] },
  { id: "hidden", name: "Hidden", isHiddenFromSidebar: true },
];
const richText = (mentions) => JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: mentions.map(([id, label]) => ({ type: "mention", attrs: { id, label } })) }] });
const plan = (input = {}) => api.resolveBrowserPersonaPlan({ agentId: "a", roster, browserSessionId: "browser-session-1", ...input });

test("browser tags invite the actual selected bot and retain current-room identity", () => {
  const original = structuredClone(roster);
  const actual = plan({ richText: richText([["b", "Cal"], ["b", "Bea"]]), prompt: "@Cal update this page" });
  assert.equal(actual.conversation.id, "a");
  assert.equal(actual.isGroup, true);
  assert.deepEqual(actual.members.map(member => member.id), ["a", "b"]);
  assert.deepEqual(actual.browserCollaboration.initialResponderIds, ["b"]);
  assert.deepEqual(actual.browserCollaboration.invitedAgentIds, ["b"]);
  assert.equal(actual.members[1].description, "Writing expert");
  const replies = [];
  const turns = [];
  for (const turn of api.routedConversationTurns(actual, "@Cal update this page", replies)) {
    turns.push(turn.member.id);
    replies.push({ author: turn.member, content: "Writing updated." });
  }
  assert.deepEqual(turns, ["b"]);
  assert.match(api.routedPersonaInstructions(actual, actual.members[1]), /Tagged bots join only this user turn/);
  assert.match(api.routedPersonaMessages([{ role: "assistant", content: "Done", author: actual.members[1] }], actual.isGroup)[0].content, /Group speaker: Bea; bot id: b/);
  assert.deepEqual(roster, original, "invitations cannot modify permanent membership");
});

test("an existing group adds guests only for the current turn and peers can respond in the room", () => {
  const actual = plan({ agentId: "room", richText: richText([["b", "Bea"]]), prompt: "@Bea help Ada" });
  assert.deepEqual(actual.members.map(member => member.id), ["a", "c", "b"]);
  const replies = [];
  const turns = [];
  for (const turn of api.routedConversationTurns(actual, "@Bea help Ada", replies)) {
    turns.push(turn.member.id);
    if (turn.member.id === "b" && turn.round === 0) replies.push({ author: turn.member, content: "@Ada, please confirm the design." });
    if (turn.member.id === "a") replies.push({ author: turn.member, content: "Design confirmed." });
  }
  assert.equal(turns[0], "b");
  assert.ok(turns.includes("a"));
  assert.ok(!turns.includes("c"));
  assert.deepEqual(api.resolveRoutedPersonaPlan("room", roster).members.map(member => member.id), ["a", "c"]);
});

test("foreign, shared, nested, hidden and fabricated bot identities cannot be invited", () => {
  const actual = plan({ richText: richText([["missing", "Bea"], ["remote", "Remote"], ["shared", "Shared"], ["legacy-shared", "Legacy"], ["nested", "Nested"], ["room", "Team"], ["hidden", "Hidden"], ["mcp:gmail", "Gmail"]]), prompt: "@Bea help" });
  assert.deepEqual(actual.members.map(member => member.id), ["a"]);
  assert.deepEqual(actual.browserCollaboration.initialResponderIds, []);
  assert.throws(() => plan({ agentId: "remote" }), /shared room/);
});

test("ordinary mentions stay references unless a browser session is explicitly present", () => {
  const input = { richText: richText([["b", "Bea"]]), prompt: "@Bea help" };
  for (const browserSessionId of [undefined, "", "   ", "bad\u0000session", "x".repeat(257)]) {
    const actual = plan({ ...input, browserSessionId });
    assert.deepEqual(actual, api.resolveRoutedPersonaPlan("a", roster));
  }
});

test("plain @ names match unique real bots, while ambiguous names and @everyone cannot invite the full roster", () => {
  const actual = plan({ prompt: "Please ask @Bea for help." });
  assert.deepEqual(actual.browserCollaboration.invitedAgentIds, ["b"]);
  const ambiguous = plan({ roster: [...roster, { id: "duplicate", name: "Bea" }], prompt: "@Bea help" });
  assert.deepEqual(ambiguous.members.map(member => member.id), ["a"]);
  const everyone = plan({ agentId: "room", richText: richText([["__everyone__", "everyone"]]) });
  assert.deepEqual(everyone.members.map(member => member.id), ["a", "c"]);
  assert.deepEqual(api.routedResponders(everyone, "@everyone help").map(member => member.id), ["a", "c"]);
});

test("the native six-participant limit is preserved", () => {
  const many = Array.from({ length: 7 }, (_, index) => ({ id: `bot-${index}`, name: `Bot ${index}` }));
  const atLimit = plan({ agentId: "bot-0", roster: many, richText: richText(many.slice(1, 6).map(bot => [bot.id, bot.name])) });
  assert.equal(atLimit.members.length, 6);
  assert.throws(() => plan({ agentId: "bot-0", roster: many, richText: richText(many.slice(1).map(bot => [bot.id, bot.name])) }), /at most 6/);
});

test("browser collaboration never loads a guest's private transcript and retains selected app or skill context", async () => {
  const doc = JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [
    { type: "mention", attrs: { id: "b", label: "Bea" } },
    { type: "mention", attrs: { id: "__everyone__", label: "everyone" } },
    { type: "mention", attrs: { id: "mcp:gmail", label: "Gmail" } },
    { type: "workflowReference", attrs: { id: "edit-copy", label: "Edit copy" } },
    { type: "text", text: "Change this heading." },
  ] }] });
  const sanitized = api.browserReferenceRichText(doc);
  const nodes = JSON.parse(sanitized).content[0].content;
  assert.equal(nodes[0].type, "text");
  assert.equal(nodes[2].attrs.id, "mcp:gmail");
  assert.equal(nodes[3].type, "workflowReference");
  const calls = [];
  const context = await api.resolveComposerReferenceContext({ agentId: "a", richText: sanitized,
    tools: [{ providerIdentifier: "gmail", name: "GMAIL_FETCH_EMAILS" }],
    localEntries: () => { throw new Error("Guest local transcripts must not be read"); },
    dispatchRemote: async (method, args) => {
      calls.push([method, args]);
      if (method === "getAgentWorkflows") return [{ id: "edit-copy", name: "Edit copy", body: "Use concise wording.", isEnabledForAgent: true }];
      throw new Error(`Unexpected private reference read: ${method}`);
    },
  });
  assert.deepEqual(calls, [["getAgentWorkflows", { id: "a" }]]);
  assert.match(context, /Referenced app: Gmail/);
  assert.match(context, /Use concise wording/);
  assert.doesNotMatch(context, /Recent conversation/);
});

test("browser-mode mention suggestions include outside local agents and exclude rooms, with normal mode unchanged", async () => {
  let browserMode = false;
  const adapter = api.createComposerEditorSuggestionAdapter({
    source: { listAgents: async () => roster, getAgentWorkflows: async () => [] },
    catalogStore: { getSnapshot: () => ({ status: "idle" }) },
    includeAllAgentsForMentions: () => browserMode,
  });
  try {
    adapter.setScope({ accountKey: "account-a", agentId: "room", allowEveryone: false });
    await adapter.refresh();
    assert.ok(adapter.providers.mention.getMembers().some(candidate => candidate.id === "room"));
    browserMode = true;
    adapter.setScope({ accountKey: "account-a", agentId: "room", allowEveryone: false });
    await adapter.refresh();
    assert.deepEqual(adapter.providers.mention.getMembers().map(candidate => candidate.id), ["a", "b", "c"]);
    assert.deepEqual(adapter.providers.mention.getMembers("Bea").map(candidate => candidate.insert), [{ type: "mention", id: "b", label: "Bea" }]);
    browserMode = false;
    await adapter.refresh();
    assert.ok(adapter.providers.mention.getMembers().some(candidate => candidate.id === "room"));
  } finally { adapter.dispose(); }
});
