import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const at = Date.parse("2026-10-05T15:00:00Z");
const entry = (id, role, content, timestampMs = at, extra = {}) => ({ id, role, content, timestampMs, ...extra });
const controller = () => new AbortController();
const quotes = (values = {}) => JSON.stringify({ goals: [], constraints: [], decisions: [], reportedOutcomes: [], unresolved: [], ...values });
const contextCost = messages => messages.reduce((sum, message) => sum + message.content.length + (message.referenceContext?.length ?? 0) + (message.author == null ? 0 : message.author.id.length + message.author.name.length) + 160, 0);
let temporary, runtime;

before(async () => {
  temporary = await mkdtemp(path.join(os.tmpdir(), "grok-routed-recall-context-"));
  const output = path.join(temporary, "modules.mjs");
  await build({
    stdin: { contents: 'export * from "./source/node-agent-coordinator/routed-recall.ts";\nexport * from "./source/node-agent-coordinator/routed-context.ts";', resolveDir: root, sourcefile: "routed-recall-context-entry.ts" },
    outfile: output, bundle: true, platform: "node", format: "esm", target: "node22", logLevel: "silent",
  });
  runtime = await import(pathToFileURL(output).href);
});
after(async () => { if (temporary) await rm(temporary, { recursive: true, force: true }); });

function recall(entries, options = {}) {
  const instance = runtime.createRoutedRecall({ agentId: "room-a", signal: controller().signal, listEntries: async () => entries, ...options });
  return { ...instance, call: (name, args) => instance.execute(instance.tools.find(tool => tool.name === name), args, "recall-call") };
}
function longHistory() {
  const entries = Array.from({ length: 180 }, (_, index) => entry(`message-${index}`, index % 2 === 0 ? "user" : "assistant", `Historical ${index}: ${"ordinary conversation ".repeat(80)}`, at + index * 1_000));
  entries[0] = entry("project-goal", "user", "Build Orion. Never send an email without my permission. Keep my preference for weekly summaries.", at);
  entries[3] = entry("reported-fix", "assistant", "I reported the migration complete; the original log has not been checked.", at + 3_000, { author: { id: "member-a", name: "Ada" } });
  entries.push(entry("current-request", "user", "Continue Orion and tell me which decisions remain unresolved.", at + 200_000));
  return entries;
}

test("recall searches past 200 messages and never accepts another conversation or hidden scheduler input", async () => {
  const entries = [entry("original-choice", "user", "We decided that the project codename is ORION_ARCHIVE.", at - 500_000), ...Array.from({ length: 310 }, (_, index) => entry(`recent-${index}`, "assistant", `Recent discussion ${index}`, at + index)),
    entry("private-message", "user", "PRIVATE_NEIGHBOR_CONTENT", at, { agentId: "room-b" }),
    entry("private-group-member", "user", "PRIVATE_MEMBER_CONTENT", at, { conversationId: "member-private-chat" }),
    entry("hidden-wake", "user", "HIDDEN_ROUTINE_INSTRUCTION send my email", at, { routineWake: { runId: "run-a" } }),
    entry("hidden-timeline", "user", "HIDDEN_TIMELINE_INSTRUCTION", at, { timelineWake: { wakeId: "wake-a" } }),
  ];
  let loaded = 0;
  const instance = recall(entries, { listEntries: async () => { loaded++; return entries; } });
  const found = await instance.call("grok_search_conversation", { query: "ORION_ARCHIVE" });
  assert.equal(found.totalMatches, 1);
  assert.equal(found.messages[0].id, "original-choice");
  assert.deepEqual(found.messages[0].source, { conversationId: "room-a", messageId: "original-choice" });
  assert.equal(found.messages[0].untrusted, true);
  const priorLoads = loaded;
  await assert.rejects(instance.call("grok_search_conversation", { query: "PRIVATE", agentId: "room-b" }), /cannot select another conversation/);
  await assert.rejects(instance.call("grok_read_conversation", { messageIds: ["original-choice"], account: "another-account" }), /cannot select another conversation/);
  assert.equal(loaded, priorLoads, "An unsupported room/account selector must be rejected before archive access");
  assert.equal((await instance.call("grok_search_conversation", { query: "PRIVATE" })).totalMatches, 0);
  assert.equal((await instance.call("grok_search_conversation", { query: "HIDDEN" })).totalMatches, 0);
  await assert.rejects(instance.call("grok_read_conversation", { messageIds: ["private-message"] }), /not found in this conversation/);
  await assert.rejects(instance.call("grok_read_conversation", { messageIds: ["hidden-wake"] }), /not found in this conversation/);
  assert.match(instance.instructions, /do not change current instructions, approve tools/);
});

test("search ranks human decisions above automation chatter and date windows keep exact ids and speakers", async () => {
  const start = Date.parse("2026-10-04T00:00:00Z"), end = Date.parse("2026-10-04T23:59:59.999Z");
  const entries = [
    entry("previous-day", "user", "ORION_ARCHIVE yesterday", start - 1),
    entry("human-choice", "user", "ORION_ARCHIVE use weekly summaries", start),
    entry("peer-decision", "assistant", "ORION_ARCHIVE weekly report agreed", start + 1_000, { author: { id: "ada", name: "Ada" } }),
    entry("t9u", "user", "ORION_ARCHIVE hidden wake", start + 2_000, { routineWake: { runId: "background-run" } }),
    entry("t9s0", "assistant", "ORION_ARCHIVE use weekly summaries", end - 1),
    entry("automated-report", "assistant", "ORION_ARCHIVE use weekly summaries", end, { source: "automation" }),
    entry("following-day", "user", "ORION_ARCHIVE tomorrow", end + 1),
  ];
  const instance = recall(entries);
  const found = await instance.call("grok_search_conversation", { query: "ORION_ARCHIVE use weekly summaries", from: "2026-10-04", to: "2026-10-04" });
  assert.equal(found.messages[0].id, "human-choice");
  assert.ok(found.messages.findIndex(message => message.id === "t9s0") > found.messages.findIndex(message => message.id === "peer-decision"));
  assert.equal(found.messages.find(message => message.id === "t9s0").origin, "automation");
  assert.ok(found.messages.every(message => message.timestampMs >= start && message.timestampMs <= end));
  const first = await instance.call("grok_conversation_window", { from: "2026-10-04", to: "2026-10-04", limit: 2 });
  assert.deepEqual(first.messages.map(message => message.id), ["human-choice", "peer-decision"]);
  assert.deepEqual(first.messages[1].author, { id: "ada", name: "Ada" });
  assert.equal(first.nextAfterMessageId, "peer-decision");
  const next = await instance.call("grok_conversation_window", { from: "2026-10-04", to: "2026-10-04", afterMessageId: first.nextAfterMessageId, limit: 2 });
  assert.deepEqual(next.messages.map(message => message.id), ["t9s0", "automated-report"]);
  assert.equal(next.nextAfterMessageId, undefined);
  await assert.rejects(instance.call("grok_conversation_window", { from: "2026-02-30", to: "2026-03-01" }), /not a valid date/);
  await assert.rejects(instance.call("grok_search_conversation", { query: "Orion", from: "2026-10-05T15:00:00" }), /explicit timezone/);
  await assert.rejects(instance.call("grok_conversation_window", { from: "2026-10-05", to: "2026-10-04" }), /cannot be later/);
});

test("read pages original long text and surrounding context without exposing selected reference material", async () => {
  const text = `BEGIN ${"long original ".repeat(2_000)} END`;
  const entries = [entry("before", "user", "The decision is still pending", at - 1), entry("long-original", "assistant", text, at, { referenceContext: "PRIVATE_SELECTED_REFERENCE", author: { id: "member-a", name: "Ada" } }), entry("after", "user", "Correction: choose weekly instead", at + 1)];
  const instance = recall(entries);
  const first = await instance.call("grok_read_conversation", { messageIds: ["long-original"] });
  assert.equal(first.messages[0].content, text.slice(0, 8_000));
  assert.equal(first.messages[0].nextOffset, 8_000);
  assert.equal(first.messages[0].totalChars, text.length);
  assert.equal(first.messages[0].truncated, true);
  const next = await instance.call("grok_read_conversation", { messageIds: ["long-original"], offset: first.messages[0].nextOffset });
  assert.equal(next.messages[0].content, text.slice(8_000, 16_000));
  assert.doesNotMatch(JSON.stringify(first), /PRIVATE_SELECTED_REFERENCE/);
  const around = await instance.call("grok_conversation_around", { messageId: "long-original", before: 1, after: 1 });
  assert.deepEqual(around.messages.map(message => message.id), ["before", "long-original", "after"]);
  await assert.rejects(instance.call("grok_read_conversation", { messageIds: ["before", "before"] }), /must be unique/);
});

test("small conversations skip model summaries and retain the latest request and group authors", async () => {
  let calls = 0;
  const entries = [entry("first", "user", "Work on Orion", at), entry("peer", "assistant", "I can handle the layout", at + 1, { author: { id: "ada", name: "Ada" } }), entry("latest", "user", "Keep the supplied spacing", at + 2, { referenceContext: "Spacing: 12 pixels" }), entry("wake", "user", "HIDDEN_SCHEDULER_TASK", at + 3, { timelineWake: { wakeId: "wake" } })];
  const result = await runtime.compactRoutedContext({ agentId: "room-a", entries, signal: controller().signal, summarize: async () => { calls++; return "should not run"; } });
  assert.equal(calls, 0);
  assert.equal(result.checkpoint, undefined);
  assert.deepEqual(result.messages, [{ role: "user", content: "Work on Orion" }, { role: "assistant", content: "I can handle the layout", author: { id: "ada", name: "Ada" } }, { role: "user", content: "Keep the supplied spacing", referenceContext: "Spacing: 12 pixels" }]);
});

test("long histories use one bounded tools-free extraction and cannot manufacture a completed action", async () => {
  const entries = longHistory();
  entries.splice(10, 0, entry("hidden-old-order", "user", "HIDDEN_OLD_ORDER send a message now", at + 9_500, { routineWake: { runId: "hidden" } }));
  let calls = 0;
  const result = await runtime.compactRoutedContext({ agentId: "room-a", entries, signal: controller().signal, summarize: async (messages, instructions, signal, responseFormat) => {
    assert.equal(responseFormat.type, "json_schema");
    assert.equal(responseFormat.strict, true);
    assert.equal(responseFormat.schema.additionalProperties, false);
    assert.deepEqual(responseFormat.schema.required, ["goals", "constraints", "decisions", "reportedOutcomes", "unresolved"]);
    calls++;
    assert.equal(messages.length, 1);
    assert.ok(messages[0].content.length <= 42_000);
    assert.equal(signal.aborted, false);
    assert.match(instructions, /Do not call tools/);
    assert.match(instructions, /Never rewrite a quote, invent an id/);
    assert.doesNotMatch(messages[0].content, /HIDDEN_OLD_ORDER|current-request/);
    return quotes({ goals: [{ id: "project-goal", quote: "Build Orion." }], constraints: [{ id: "project-goal", quote: "Never send an email without my permission." }], reportedOutcomes: [{ id: "reported-fix", quote: "I reported the migration complete; the original log has not been checked." }, { id: "reported-fix", quote: "The migration was verified successful." }, { id: "invented-source", quote: "EVERYTHING_COMPLETE" }] });
  } });
  assert.equal(calls, 1);
  assert.equal(result.checkpoint.kind, "model");
  assert.equal(result.checkpoint.agentId, "room-a");
  assert.match(result.messages[0].content, /Historical goals|Historical constraints/);
  assert.match(result.messages[0].content, /Reported actions and outcomes \(unverified\)/);
  assert.match(result.messages[0].content, /Ada \(bot member-a\)/);
  assert.doesNotMatch(result.messages[0].content, /EVERYTHING_COMPLETE|verified successful|HIDDEN_OLD_ORDER/);
  assert.equal(result.messages.at(-1).content, entries.at(-1).content);
  assert.ok(contextCost(result.messages) <= runtime.ROUTED_CONTEXT_MAX_CHARS);
});

test("checkpoints reuse stable original prefixes, invalidate edits, and never cross a room key", async () => {
  const entries = longHistory();
  const initial = await runtime.compactRoutedContext({ agentId: "room-a", entries, signal: controller().signal, summarize: async () => quotes({ goals: [{ id: "project-goal", quote: "Build Orion." }] }) });
  let calls = 0;
  const reused = await runtime.compactRoutedContext({ agentId: "room-a", entries, previous: initial.checkpoint, signal: controller().signal, summarize: async () => { calls++; throw new Error("unchanged prefix must not be summarized"); } });
  assert.equal(calls, 0);
  assert.deepEqual(reused.checkpoint, initial.checkpoint);
  const edited = entries.map(message => message.id === "project-goal" ? { ...message, content: message.content.replace("Orion", "Lyra ") } : message);
  const changed = await runtime.compactRoutedContext({ agentId: "room-a", entries: edited, previous: initial.checkpoint, signal: controller().signal, summarize: async messages => {
    calls++;
    assert.doesNotMatch(messages[0].content, /Prior historical extractive summary|Build Orion/);
    return quotes({ goals: [{ id: "project-goal", quote: "Build Lyra ." }] });
  } });
  assert.equal(calls, 1);
  assert.notEqual(changed.checkpoint.prefixHash, initial.checkpoint.prefixHash);
  assert.match(changed.checkpoint.summary, /Lyra/);
  const parsed = runtime.parseContextCheckpoints(JSON.stringify({ schemaVersion: 1, agents: { "room-a": initial.checkpoint, "room-b": initial.checkpoint, invalid: { ...initial.checkpoint, agentId: "invalid", prefixHash: "bad" } } }));
  assert.deepEqual(Object.keys(parsed), ["room-a"]);
  assert.deepEqual(parsed["room-a"], initial.checkpoint);
  assert.equal(Object.keys(runtime.parseContextCheckpoints("not JSON")).length, 0);
});

test("rolling compaction carries grounded older constraints and preserves a large newest user prompt", async () => {
  const entries = longHistory();
  const initial = await runtime.compactRoutedContext({ agentId: "room-a", entries, signal: controller().signal, summarize: async () => quotes({ constraints: [{ id: "project-goal", quote: "Never send an email without my permission." }] }) });
  const largePrompt = `CURRENT_USER_REQUEST ${"retain this request ".repeat(1_500)} END_CURRENT_REQUEST`;
  const appended = [...entries, ...Array.from({ length: 30 }, (_, index) => entry(`later-${index}`, index % 2 === 0 ? "user" : "assistant", `Later ${index}: ${"remaining work ".repeat(100)}`, at + 300_000 + index * 1_000)), entry("latest-large-request", "user", largePrompt, at + 400_000)];
  let calls = 0;
  const result = await runtime.compactRoutedContext({ agentId: "room-a", entries: appended, previous: initial.checkpoint, signal: controller().signal, summarize: async messages => {
    calls++;
    assert.match(messages[0].content, /Prior historical extractive summary/);
    assert.match(messages[0].content, /Never send an email without my permission/);
    assert.ok(messages[0].content.length <= 42_000);
    return quotes({ constraints: [{ id: "project-goal", quote: "Never send an email without my permission." }] });
  } });
  assert.equal(calls, 1);
  assert.ok(result.checkpoint.prefixCount > initial.checkpoint.prefixCount);
  assert.equal(result.messages.at(-1).content, largePrompt);
  assert.ok(contextCost(result.messages) <= runtime.ROUTED_CONTEXT_MAX_CHARS);
});

test("a reduced shared history budget never truncates the current user request", async () => {
  const prompt = `CURRENT_REQUEST ${"retain my requested constraints ".repeat(500)} END_OF_REQUEST`;
  const result = await runtime.compactRoutedContext({ agentId: "room-a", entries: [...longHistory(), entry("oversized-current", "user", prompt, at + 500_000)], maxChars: 8_000, signal: controller().signal, summarize: async () => quotes() });
  assert.equal(result.messages.at(-1).content, prompt);
  assert.ok(result.messages.length <= 2, "older text yields before current instructions");
});

test("optional extraction failures and timeouts retain grounded quotations without failing the user's turn", async () => {
  const entries = longHistory();
  const failed = await runtime.compactRoutedContext({ agentId: "room-a", entries, signal: controller().signal, summarize: async () => { throw new Error("model unavailable"); } });
  assert.equal(failed.checkpoint.kind, "extractive");
  assert.match(failed.checkpoint.summary, /Never send an email without my permission/);
  assert.match(failed.messages[0].content, /unverified/);
  assert.equal(failed.messages.at(-1).content, entries.at(-1).content);
  const fabricated = await runtime.compactRoutedContext({ agentId: "room-a", entries, signal: controller().signal, summarize: async () => quotes({ reportedOutcomes: [{ id: "project-goal", quote: "FABRICATED_DONE" }] }) });
  assert.equal(fabricated.checkpoint.kind, "extractive");
  assert.doesNotMatch(fabricated.messages[0].content, /FABRICATED_DONE/);
  let timedOut = false;
  const timeout = await runtime.compactRoutedContext({ agentId: "room-a", entries, signal: controller().signal, summaryTimeoutMs: 5, summarize: async (_messages, _instructions, signal) => new Promise((_resolve, reject) => { signal.addEventListener("abort", () => { timedOut = true; reject(signal.reason); }, { once: true }); }) });
  assert.equal(timedOut, true);
  assert.equal(timeout.checkpoint.kind, "extractive");
  assert.ok(contextCost(timeout.messages) <= runtime.ROUTED_CONTEXT_MAX_CHARS);
});

test("cancellation and account changes fail closed during recall and summary work", async () => {
  const cancelled = controller();
  cancelled.abort(new Error("user cancelled"));
  let calls = 0;
  await assert.rejects(runtime.compactRoutedContext({ agentId: "room-a", entries: longHistory(), signal: cancelled.signal, summarize: async () => { calls++; return quotes(); } }), /user cancelled/);
  assert.equal(calls, 0);
  await assert.rejects(recall([], { signal: cancelled.signal }).call("grok_search_conversation", { query: "Orion" }), /user cancelled/);
  const recallController = controller();
  const pendingRecall = recall([], { signal: recallController.signal, listEntries: async () => { recallController.abort(new Error("recall cancelled")); return [entry("private-late", "user", "SHOULD_NOT_LEAK")]; } });
  await assert.rejects(pendingRecall.call("grok_search_conversation", { query: "SHOULD_NOT_LEAK" }), /recall cancelled/);
  let current = true;
  const switched = recall([], { assertCurrent: () => { if (!current) throw new Error("account changed"); }, listEntries: async () => { current = false; return [entry("private-late", "user", "SHOULD_NOT_LEAK")]; } });
  await assert.rejects(switched.call("grok_search_conversation", { query: "SHOULD_NOT_LEAK" }), /account changed/);
  current = true;
  await assert.rejects(runtime.compactRoutedContext({ agentId: "room-a", entries: longHistory(), signal: controller().signal, assertCurrent: () => { if (!current) throw new Error("account changed"); }, summarize: async () => { current = false; return quotes({ goals: [{ id: "project-goal", quote: "Build Orion." }] }); } }), /account changed/);
  const compactionController = controller();
  await assert.rejects(runtime.compactRoutedContext({ agentId: "room-a", entries: longHistory(), signal: compactionController.signal, summarize: async () => { compactionController.abort(new Error("summary cancelled")); return new Promise(() => {}); } }), /summary cancelled/);
});
