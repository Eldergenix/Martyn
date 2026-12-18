import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

async function load(entry) {
  const bundle = await build({ entryPoints: [entry], platform: "node", bundle: true, write: false, format: "esm", external: ["electron"] });
  return import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
}
const { complete } = await load("source/electron-main/nullwright/catalog.ts");
const { describeCall, lineDiff, sourcesIn, ReplyActivity, callFailed } = await load("source/electron-main/nullwright/activity.ts");
const { applyActivity, settleActivity, activityLimits, unmetGoal } = await load("source/shared/activity.ts");
// The live store batches its updates per frame, which Node has no notion of.
globalThis.requestAnimationFrame ??= callback => setTimeout(callback, 0);
const { recordActivity } = await load("frontend/src/bounty/chat/replyActivity.ts");
const { readStep } = await load("source/electron-main/nullwright/replyStream.ts");

const route = { id: "hinoki:hinoki-offensive", provider: "hinoki", model: "hinoki-offensive", url: "https://inference.test/v1", label: "Test" };
const streaming = { ...route, id: "openrouter:x", provider: "openrouter", model: "x", url: "https://openrouter.ai/api/v1" };
const call = (id, name, args = {}) => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } });
const json = body => new Response(JSON.stringify({ choices: [body] }), { status: 200, headers: { "content-type": "application/json" } });
const sse = events => new Response(events.map(e => "data: " + (typeof e === "string" ? e : JSON.stringify(e)) + "\n\n").join(""),
  { status: 200, headers: { "content-type": "text/event-stream" } });
const tool = name => ({ name, description: name, parameters: { type: "object", properties: {} } });

/** Runs a reply against scripted provider steps and returns its answer and the activity it reported. */
async function run(t, target, steps, call = async () => "ok", tools = ["read_file", "edit_file", "web_search", "bash"]) {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let n = 0;
  globalThis.fetch = async () => steps(n++);
  let items = [];
  const events = [];
  const text = await complete(target, "key", [{ role: "system", content: "s" }, { role: "user", content: "u" }], undefined,
    { plainSystem: "s", tools: tools.map(tool), call, activity: event => { events.push(event); items = applyActivity(items, event); } });
  return { text, items, events };
}

test("Each tool call shows as a row that runs, then finishes with its result", async t => {
  const { text, items } = await run(t, route, n => n === 0
    ? json({ message: { role: "assistant", content: "Let me look.", reasoning: "Check the file first.",
      tool_calls: [call("x", "read_file", { path: "/p/src/app.ts" }), call("y", "bash", { command: "npm test" })] }, finish_reason: "tool_calls" })
    : json({ message: { role: "assistant", content: "All good." }, finish_reason: "stop" }),
    async name => name === "bash" ? "The tool did not answer within 60 seconds." : "<tool_output source=\"x\">line 1</tool_output>");
  assert.equal(text, "All good.");
  assert.deepEqual(items.map(i => [i.type, i.title, i.target, i.status]), [
    ["thinking", undefined, undefined, "done"], ["text", undefined, undefined, "done"],
    ["tool", "Read", "/p/src/app.ts", "done"], ["tool", "Ran", "npm test", "failed"],
  ]);
  assert.equal(items[0].text, "Check the file first.");
  assert.equal(items[2].output, "line 1", "the output's fence is not shown");
  assert.ok(items.every(i => !i.final), "a reply that wasn't streamed never shows its answer as activity");
  assert.ok(items.every(i => i.id.startsWith("a")), "ids are the reply's own, not the model's call ids");
});

test("A streamed step shows thinking and text as they arrive, and marks the answer", async t => {
  const { text, items, events } = await run(t, streaming, n => n === 0 ? sse([
    { choices: [{ delta: { reasoning: "Plan: " } }] }, { choices: [{ delta: { reasoning: "read it." } }] },
    { choices: [{ delta: { content: "Reading " } }] }, { choices: [{ delta: { content: "now." } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "read_", arguments: "{\"pa" } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: "file", arguments: "th\":\"a.md\"}" } }] }, finish_reason: "tool_calls" }] },
    "[DONE]",
  ]) : sse([{ choices: [{ delta: { content: "Done" } }] }, { choices: [{ delta: { content: "." }, finish_reason: "stop" }] }]));
  assert.equal(text, "Done.");
  assert.ok(events.filter(e => e.op === "append").length >= 3, "deltas are appended as they arrive");
  assert.deepEqual(items.map(i => [i.type, i.text ?? i.target, !!i.final]), [
    ["thinking", "Plan: read it.", false], ["text", "Reading now.", false], ["tool", "a.md", false], ["text", "Done.", true],
  ]);
});

test("Goals and sub-agents get their own rows, with a sub-agent's steps under it", async t => {
  const tools = ["read_file", "web_search"];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    const sub = body.messages.some(m => m.role === "user" && /Summarize the docs/.test(m.content));
    const tools = body.messages.filter(m => m.role === "tool").length;
    if (sub) return json(tools === 0
      ? { message: { role: "assistant", content: null, tool_calls: [call("s1", "read_file", { path: "docs.md" })] }, finish_reason: "tool_calls" }
      : { message: { role: "assistant", content: "Docs say X." }, finish_reason: "stop" });
    const script = [
      { tool_calls: [call("g", "set_goal", { objective: "Answer from the docs" })] },
      { tool_calls: [call("r", "run_subagent", { task: "Summarize the docs" })] },
      { tool_calls: [call("d", "complete_goal", { status: "done", summary: "Answered." })] },
    ][tools];
    return json(script ? { message: { role: "assistant", content: null, ...script }, finish_reason: "tool_calls" }
      : { message: { role: "assistant", content: "X." }, finish_reason: "stop" });
  };
  let items = [];
  const text = await complete(route, "key", [{ role: "system", content: "s" }, { role: "user", content: "u" }], undefined,
    { plainSystem: "s", tools: tools.map(tool), call: async () => "contents", activity: event => { items = applyActivity(items, event); } });
  assert.equal(text, "X.");
  const goal = items.find(i => i.type === "goal"), agent = items.find(i => i.type === "agent");
  assert.deepEqual([goal.text, goal.status, goal.output], ["Answer from the docs", "done", "Answered."]);
  assert.deepEqual([agent.text, agent.status], ["Summarize the docs", "done"]);
  assert.match(agent.output, /Docs say X/);
  const child = items.find(i => i.parent === agent.id);
  assert.deepEqual([child.type, child.title, child.target, child.status], ["tool", "Read", "docs.md", "done"]);
  assert.ok(child.id.startsWith(agent.id + "."));
  assert.ok(!items.some(i => i.type === "tool" && /goal|subagent/.test(i.title ?? "")), "harness calls have no tool rows");
});

test("Edits show a diff with counts, and web searches list their sources", () => {
  const edit = describeCall("edit_file", { path: "/x/a.ts", old_string: "a\nb\nc", new_string: "a\nB\nB2\nc" });
  assert.equal(edit.title, "Edited");
  assert.deepEqual([edit.diff.added, edit.diff.removed], [2, 1]);
  assert.deepEqual(edit.diff.lines, [" a", "-b", "+B", "+B2", " c"]);
  const created = lineDiff("n", "", "x\ny");
  assert.deepEqual([created.lines, created.added, created.removed], [["+x", "+y"], 2, 0], "a new file removes nothing");
  assert.equal(describeCall("monitor_list", {}).title, "Monitor list");
  const found = sourcesIn(JSON.stringify({ results: [{ title: "Docs", url: "https://a.dev/x" }, { url: "https://b.org" }, { link: "https://a.dev/x" }] }));
  assert.deepEqual(found.map(s => [s.title, s.url]), [["Docs", "https://a.dev/x"], ["b.org", "https://b.org/"]]);
  assert.deepEqual(sourcesIn("See https://c.io/page. And (https://d.dev/a).").map(s => s.url), ["https://c.io/page", "https://d.dev/a"]);
});

test("A sub-agent's activity and a reply's own never share ids", () => {
  const seen = [];
  const reply = new ReplyActivity(event => seen.push(event));
  const first = reply.call("read_file", { path: "a" });
  const { id, steps } = reply.agent("task");
  const nested = steps.call("read_file", { path: "b" });
  assert.notEqual(first, nested);
  assert.ok(nested.startsWith(id + "."));
});

test("Saved activity is capped and has no running steps", () => {
  let items = [];
  for (let i = 0; i < activityLimits.items + 5; i++) items = applyActivity(items, { op: "add", item: { id: "a" + i, type: "tool", status: "running", startedAt: 1 } });
  assert.equal(items.length, activityLimits.items);
  items = applyActivity(items, { op: "append", id: "a0", text: "x".repeat(activityLimits.text + 50) });
  assert.ok(items[0].text.length <= activityLimits.text + 10);
  items = applyActivity(items, { op: "update", id: "missing", patch: { status: "done" } });
  const kept = settleActivity(items, true, 5);
  assert.ok(kept.every(i => i.status === "failed" && i.endedAt === 5));
});

test("A streamed step may end without [DONE], but not without a finish reason", async () => {
  const ok = await readStep(new Response("data: " + JSON.stringify({ choices: [{ delta: { content: "hi" }, finish_reason: "stop" }] }) + "\n\n",
    { headers: { "content-type": "text/event-stream" } }), {});
  assert.equal(ok.choices[0].message.content, "hi");
  await assert.rejects(readStep(new Response("data: " + JSON.stringify({ choices: [{ delta: { content: "hi" } }] }) + "\n\n"), {}), /complete step/);
});

test("A call's row fails when the tool says it did not do its work", () => {
  assert.equal(callFailed("bash", "boom\n[exit code 1]"), true);
  assert.equal(callFailed("bash", "[exit code 2]"), true);
  assert.equal(callFailed("bash", "partial\n[the command timed out after 120 seconds]"), true);
  assert.equal(callFailed("bash", "ok\n[exit code 0]"), false);
  assert.equal(callFailed("edit_file", "old_string was not found in src/a.ts. Read the file and copy the text exactly."), true);
  assert.equal(callFailed("edit_file", "Edited src/a.ts (2 replacements)."), false);
  assert.equal(callFailed("write_file", "The user declined. Don't retry this; continue without it or ask the user."), true);
  assert.equal(callFailed("write_file", "Created src/b.ts (3 lines)."), false);
  assert.equal(callFailed("read_file", "The tool failed: EISDIR"), true);
  assert.equal(callFailed("read_file", "     1\tconst a = 1;"), false);
});

test("Writes and edits show the file's real change, read before and after", async t => {
  const files = new Map([["a.txt", "a\nb"], ["b.txt", "x\ny\nx"]]);
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let n = 0;
  globalThis.fetch = async () => json([
    { message: { role: "assistant", content: null, tool_calls: [call("w", "write_file", { path: "a.txt", content: "c" })] }, finish_reason: "tool_calls" },
    { message: { role: "assistant", content: null, tool_calls: [call("e", "edit_file", { path: "b.txt", old_string: "x", new_string: "z", replace_all: true })] }, finish_reason: "tool_calls" },
    { message: { role: "assistant", content: "Done." }, finish_reason: "stop" },
  ][n++]);
  const run = async (name, args) => {
    if (name === "write_file") { files.set(args.path, args.content); return "Wrote " + args.path + " (1 lines)."; }
    files.set(args.path, files.get(args.path).split(args.old_string).join(args.new_string));
    return "Edited " + args.path + " (2 replacements).";
  };
  let items = [];
  await complete(route, "key", [{ role: "system", content: "s" }, { role: "user", content: "u" }], undefined,
    { plainSystem: "s", tools: ["write_file", "edit_file"].map(tool), call: run, peek: async path => files.get(path),
      activity: event => { items = applyActivity(items, event); } });
  const [write, edit] = items.filter(i => i.type === "tool");
  assert.deepEqual([write.diff.added, write.diff.removed], [1, 2], "an overwrite counts the lines it replaced");
  assert.deepEqual([edit.diff.added, edit.diff.removed], [3, 3], "replace_all shows every replacement");
  assert.deepEqual(edit.diff.lines, ["-x", "-y", "-x", "+z", "+y", "+z"]);
});

test("A diff preview stays small however long its lines are", () => {
  const diff = lineDiff("big.txt", "", "x".repeat(2_000_000));
  assert.equal(diff.added, 1);
  assert.ok(diff.lines.join("").length <= activityLimits.diffChars);
  const many = lineDiff("many.txt", "", Array.from({ length: 1000 }, () => "y".repeat(300)).join("\n"));
  assert.equal(many.added, 1000);
  assert.ok(many.lines.join("").length <= activityLimits.diffChars);
  const saved = settleActivity([{ id: "a1", type: "tool", status: "done", startedAt: 1,
    diff: { path: "old", added: 1, removed: 0, lines: ["+" + "z".repeat(50000)] } }]);
  assert.ok(saved[0].diff.lines[0].length < 1000, "saved activity from before the cap is clipped too");
});

test("A refused set_goal leaves the open goal alone, and an unmet goal is not shown as done", () => {
  let items = [];
  const steps = new ReplyActivity(event => { items = applyActivity(items, event); });
  steps.goal("set_goal", { objective: "Ship it" }, "Goal set. Keep working until it is met, then call complete_goal.");
  steps.goal("set_goal", { objective: "" }, "Give the objective: what done looks like.");
  steps.goal("complete_goal", { status: "done" }, "There is no open goal.");
  assert.equal(items.length, 1);
  assert.deepEqual([items[0].text, items[0].status], ["Ship it", "running"]);
  const [kept] = settleActivity(items);
  assert.deepEqual([kept.status, kept.output], ["failed", unmetGoal]);
});

test("A resumed reply keeps its earlier steps, and the new run's ids don't overwrite them", () => {
  const earlier = [{ id: "a1", type: "tool", status: "done", title: "Read", startedAt: 1 },
    { id: "a2", type: "agent", status: "done", startedAt: 1 }, { id: "a2.1", parent: "a2", type: "tool", status: "done", startedAt: 1 }];
  const live = recordActivity("resumed-turn", earlier);
  live.receive({ op: "add", item: { id: "a1", type: "tool", status: "running", title: "Ran", startedAt: 2 } });
  live.receive({ op: "update", id: "a1", patch: { status: "done" } });
  const items = live.take();
  assert.deepEqual(items.map(i => [i.id, i.parent, i.title]),
    [["ra1", undefined, "Read"], ["ra2", undefined, undefined], ["ra2.1", "ra2", undefined], ["a1", undefined, "Ran"]]);
});
