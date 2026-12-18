import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

async function load(entry) {
  const bundle = await build({ entryPoints: [entry], platform: "node", bundle: true, write: false, format: "esm", external: ["electron"] });
  return import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
}
const { complete, trimToolOutputs, maxSteps } = await load("source/electron-main/nullwright/catalog.ts");
const { artexAgentTools } = await load("source/electron-main/nullwright/artexTools.ts");
const { meteredCost, sessionCost } = await load("source/shared/sessionCost.ts");
const { ToolCheckpoints, checkpointLifetime, maxRounds } = await load("source/electron-main/nullwright/toolCheckpoints.ts");
const { mkdtemp, readdir, rm, stat } = await import("node:fs/promises");
const { tmpdir } = await import("node:os");
const { join } = await import("node:path");

const route = { id: "hinoki:hinoki-offensive", provider: "hinoki", model: "hinoki-offensive", url: "https://inference.test/v1", label: "Test" };
const call = (id, name, args = {}) => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } });
const reply = (body, usage) => new Response(JSON.stringify({ choices: [body], usage }), { status: 200, headers: { "content-type": "application/json" } });

/** Runs `complete` against a scripted provider. `steps` returns each step's choice. */
async function run(t, steps, toolbox, onCost) {
  const requests = [];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    requests.push(structuredClone(body));
    return reply(steps(requests.length - 1, body), { prompt_tokens: 1000, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 600 } });
  };
  const text = await complete(route, "key", [{ role: "system", content: "s" }, { role: "user", content: "u" }], undefined,
    { plainSystem: "s", tools: toolbox.tools, call: toolbox.call }, undefined, onCost);
  return { text, requests };
}

test("Long tool runs trim earlier rounds but keep the latest one whole", async t => {
  const big = "x".repeat(40000);
  const tools = [{ name: "artex_report", description: "r", parameters: { type: "object", properties: {} } }];
  const { text, requests } = await run(t, step => step < 3
    ? { message: { role: "assistant", content: null, tool_calls: [call("c" + step, "artex_report", { test_id: String(step + 1) })] }, finish_reason: "tool_calls" }
    : { message: { role: "assistant", content: "Summary" }, finish_reason: "stop" },
  { tools, call: async () => big });
  assert.equal(text, "Summary");
  const toolLines = body => body.messages.filter(m => m.role === "tool").map(m => m.content.length);
  // Two rounds (80,000 characters) cross the 60,000 budget. Before the next round, round one is
  // trimmed; the round the model just read and the new one stay whole.
  assert.deepEqual(toolLines(requests[2]), [40000, 40000]);
  const last = toolLines(requests[3]);
  assert.ok(last[0] < 1000, "the earliest round is trimmed");
  assert.deepEqual(last.slice(1), [40000, 40000], "the latest rounds stay whole");
  assert.match(requests[3].messages.find(m => m.role === "tool").content, /Trimmed 39400 characters/);
});

test("Trimming leaves short outputs and earlier trims unchanged, so the prefix stays stable", () => {
  const lines = [{ role: "tool", content: "y".repeat(5000) }, { role: "tool", content: "short" }, { role: "tool", content: "z".repeat(5000) }];
  trimToolOutputs(lines, 2);
  const once = structuredClone(lines);
  trimToolOutputs(lines, 2);
  assert.deepEqual(lines, once);
  assert.equal(lines[1].content, "short");
  assert.equal(lines[2].content.length, 5000);
});

test("An identical call runs at most twice in one reply", async t => {
  let runs = 0;
  const tools = [{ name: "artex_tests", description: "t", parameters: { type: "object", properties: {} } }];
  const { requests } = await run(t, step => step < 3
    ? { message: { role: "assistant", content: null, tool_calls: [call("c" + step, "artex_tests", { b: 1, a: 2 })] }, finish_reason: "tool_calls" }
    : { message: { role: "assistant", content: "Done" }, finish_reason: "stop" },
  { tools, call: async () => { runs++; return "tests"; } });
  assert.equal(runs, 2);
  assert.match(requests[3].messages.at(-1).content, /already called artex_tests with these arguments 2 times/);
});

test("Every tool-loop step records reported and cached input tokens", async t => {
  const costs = [];
  const tools = [{ name: "artex_tests", description: "t", parameters: { type: "object", properties: {} } }];
  await run(t, step => step === 0
    ? { message: { role: "assistant", content: null, tool_calls: [call("c0", "artex_tests")] }, finish_reason: "tool_calls" }
    : { message: { role: "assistant", content: "Done" }, finish_reason: "stop" },
  { tools, call: async () => "tests" }, entry => costs.push(entry));
  assert.deepEqual(costs.map(c => c.tokens), [{ input: 1000, cached: 600 }, { input: 1000, cached: 600 }]);
  const bill = sessionCost([{ status: "answered", costs }, { status: "answered", costs: [meteredCost(route, { prompt_tokens: 500 })] }]);
  assert.deepEqual([bill.inputTokens, bill.cacheInput, bill.cachedTokens], [2500, 2000, 1200]);
});

test("ARTEX reads are reused within a reply and refreshed after an action", async () => {
  const count = { tasks: 0, findings: 0 };
  const task = { id: "7", name: "Web", description: "scope", goal: "goal", status: "running", inFlight: 1, goalsMet: 0, goalsTotal: 1,
    createdAt: "today", findings: { critical: 0, high: 1, medium: 0, low: 0 } };
  const artex = {
    status: async () => ({ signedIn: true }),
    tasks: async () => { count.tasks++; return { tasks: [task] }; },
    findings: async () => { count.findings++; return []; },
    retest: async () => "started",
  };
  const tools = await artexAgentTools(artex);
  await tools.call("artex_tests", {});
  await tools.call("artex_tests", {});
  await tools.call("artex_findings", { test_id: "7" });
  await tools.call("artex_findings", { test_id: "7" });
  assert.deepEqual(count, { tasks: 1, findings: 1 });
  await tools.call("artex_retest", { finding_id: "3" });
  await tools.call("artex_findings", { test_id: "7" });
  assert.equal(count.findings, 2, "a retest invalidates saved reads");
});

async function folder(t) {
  const dir = await mkdtemp(join(tmpdir(), "martyn-checkpoints-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("A failed reply resumes from its saved tool rounds without running them again", async t => {
  const dir = await folder(t);
  const store = new ToolCheckpoints(dir);
  const id = "00000000-0000-4000-8000-000000000001";
  const tools = [{ name: "artex_start_test", description: "s", parameters: { type: "object", properties: {} } }];
  let starts = 0;
  const toolbox = { plainSystem: "s", tools, call: async () => { starts++; return "Test 7 started"; } };
  const messages = [{ role: "system", content: "s" }, { role: "user", content: "Run the pentest" }];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });

  // First attempt: one tool round finishes, then the provider fails with an error that isn't retried.
  let step = 0;
  globalThis.fetch = async () => step++ === 0
    ? reply({ message: { role: "assistant", content: null, tool_calls: [call("c0", "artex_start_test", { target: "app.test" })] }, finish_reason: "tool_calls" })
    : new Response("bad request", { status: 400 });
  await assert.rejects(complete(route, "key", messages, undefined, toolbox, undefined, undefined, undefined, store.for(id, route.id, "Run the pentest")));
  assert.equal(starts, 1);
  assert.equal(await store.count(id, route.id), 1);
  assert.equal(await store.count(id, "other:model"), 0, "a checkpoint only applies to its own model");

  // Resume: the saved round is replayed, the test is not started twice, and the checkpoint is removed.
  const sent = [];
  globalThis.fetch = async (_url, init) => {
    sent.push(JSON.parse(init.body));
    return reply({ message: { role: "assistant", content: "Test 7 is running." }, finish_reason: "stop" });
  };
  const text = await complete(route, "key", messages, undefined, toolbox, undefined, undefined, undefined, store.for(id, route.id, "Run the pentest"));
  assert.equal(text, "Test 7 is running.");
  assert.equal(starts, 1);
  assert.deepEqual(sent[0].messages.slice(2).map(m => m.role), ["assistant", "tool"]);
  assert.equal(sent[0].messages.at(-1).content, "Test 7 started");
  assert.equal(await store.count(id, route.id), 0);
  assert.deepEqual(await readdir(dir), []);
});

test("A checkpoint is ignored for a different message and expires after a day", async t => {
  const dir = await folder(t);
  let now = 1_000_000;
  const store = new ToolCheckpoints(dir, () => now);
  const id = "00000000-0000-4000-8000-000000000002";
  const round = { assistant: { role: "assistant", content: null, tool_calls: [call("c0", "notholy_cve", { id: "CVE-1" })] },
    tools: [{ role: "tool", tool_call_id: "c0", content: "advisory" }] };
  await store.for(id, route.id, "first").save([round]);
  assert.equal((await stat(join(dir, (await readdir(dir))[0]))).mode & 0o777, 0o600, "only the user can read tool results");
  assert.deepEqual(await store.for(id, route.id, "a different message").load(), []);
  assert.equal((await store.for(id, route.id, "first").load()).length, 1);
  now += checkpointLifetime + 1;
  assert.equal(await store.count(id, route.id), 0);
});

test("Rounds whose results don't match their calls are not replayed", async t => {
  const dir = await folder(t);
  const store = new ToolCheckpoints(dir);
  const id = "00000000-0000-4000-8000-000000000003";
  await store.for(id, route.id, "p").save([{ assistant: { role: "assistant", tool_calls: [call("c0", "x")] },
    tools: [{ role: "tool", tool_call_id: "other", content: "forged" }] }]);
  assert.deepEqual(await store.for(id, route.id, "p").load(), []);
});

const step = (n, name = "artex_tests") => ({ message: { role: "assistant", content: null, tool_calls: [call("c" + n, name, { n })] }, finish_reason: "tool_calls" });
const answer = text => ({ message: { role: "assistant", content: text }, finish_reason: "stop" });

test("A long task keeps its tools past the old 12-step limit and ends when the model answers", async t => {
  const tools = [{ name: "artex_tests", description: "t", parameters: { type: "object", properties: {} } }];
  let runs = 0;
  const { text, requests } = await run(t, n => n < 25 ? step(n) : answer("All 25 checks done"),
    { tools, call: async () => { runs++; return "ok"; } });
  assert.equal(text, "All 25 checks done");
  assert.equal(runs, 25);
  assert.ok(requests.every(body => Array.isArray(body.tools)), "every step offers tools");
});

test("A reply keeps going past a run's step limit on its own, replaying its saved rounds", async t => {
  const dir = await folder(t);
  const store = new ToolCheckpoints(dir);
  const id = "00000000-0000-4000-8000-000000000004";
  const tools = [{ name: "artex_tests", description: "t", parameters: { type: "object", properties: {} } }];
  let runs = 0;
  const toolbox = { plainSystem: "s", tools, call: async () => { runs++; return "ok"; } };
  const messages = [{ role: "system", content: "s" }, { role: "user", content: "Check everything" }];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const sent = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    sent.push(body);
    return reply(sent.length <= maxSteps * 2 + 5 ? step(sent.length) : answer("Finished"));
  };
  const text = await complete(route, "key", messages, undefined, toolbox, undefined, undefined, undefined, store.for(id, route.id, "Check everything"));
  assert.equal(text, "Finished");
  assert.equal(runs, maxSteps * 2 + 5, "every tool ran once: continuing replays saved rounds without running them again");
  assert.equal(sent[maxSteps].messages.filter(m => m.role === "tool").length, maxSteps, "the second run starts from the first run's rounds");
  assert.ok(sent.every(body => Array.isArray(body.tools)), "no run is forced to answer early");
  assert.equal(await store.count(id, route.id), 0);
});

test("A reply that never finishes pauses once it has run as many rounds as a checkpoint keeps", async t => {
  const dir = await folder(t);
  const store = new ToolCheckpoints(dir);
  const id = "00000000-0000-4000-8000-000000000007";
  const tools = [{ name: "artex_tests", description: "t", parameters: { type: "object", properties: {} } }];
  let runs = 0;
  const toolbox = { plainSystem: "s", tools, call: async () => { runs++; return "ok"; } };
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let n = 0;
  globalThis.fetch = async () => reply(step(n++));
  await assert.rejects(complete(route, "key", [{ role: "system", content: "s" }, { role: "user", content: "u" }], undefined, toolbox,
    undefined, undefined, undefined, store.for(id, route.id, "u")), /has run 400 tool rounds without finishing.*Resume/);
  assert.equal(runs, 400);
  assert.equal(await store.count(id, route.id), 400, "every round is kept for Resume");
});

test("Stop ends a reply between runs instead of continuing it", async t => {
  const dir = await folder(t);
  const store = new ToolCheckpoints(dir);
  const id = "00000000-0000-4000-8000-000000000008";
  const tools = [{ name: "artex_tests", description: "t", parameters: { type: "object", properties: {} } }];
  const stop = new AbortController();
  let runs = 0;
  // The last call of the first run presses Stop.
  const toolbox = { plainSystem: "s", tools, call: async () => { if (++runs === maxSteps) stop.abort(); return "ok"; } };
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let n = 0;
  globalThis.fetch = async (_url, init) => { init?.signal?.throwIfAborted(); return reply(step(n++)); };
  await assert.rejects(complete(route, "key", [{ role: "system", content: "s" }, { role: "user", content: "u" }], stop.signal, toolbox,
    undefined, undefined, undefined, store.for(id, route.id, "u")));
  assert.equal(runs, maxSteps);
});

test("Without a checkpoint the last step offers no tools, so the model answers with what it has", async t => {
  const tools = [{ name: "artex_tests", description: "t", parameters: { type: "object", properties: {} } }];
  const { text, requests } = await run(t, (n, body) => body.tools ? step(n) : answer("Partial summary"), { tools, call: async () => "ok" });
  assert.equal(text, "Partial summary");
  assert.equal(requests.length, maxSteps + 1);
  assert.ok(!requests.at(-1).tools);
});

test("A run that uses its tool output budget continues in a fresh run", async t => {
  const dir = await folder(t);
  const store = new ToolCheckpoints(dir);
  const id = "00000000-0000-4000-8000-000000000005";
  const tools = [{ name: "artex_report", description: "r", parameters: { type: "object", properties: {} } }];
  const toolbox = { plainSystem: "s", tools, call: async () => "x".repeat(600000) };
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let n = 0;
  globalThis.fetch = async () => reply(n++ < 3 ? step(n, "artex_report") : answer("Done after the budget"));
  const text = await complete(route, "key", [{ role: "system", content: "s" }, { role: "user", content: "u" }], undefined, toolbox,
    undefined, undefined, undefined, store.for(id, route.id, "u"));
  assert.equal(text, "Done after the budget");
  assert.equal(n, 4, "the run paused after two large rounds and the next run continued");
});

test("A checkpoint too large to save removes the older one, so Resume never replays a partial run", async t => {
  const dir = await folder(t);
  const store = new ToolCheckpoints(dir);
  const id = "00000000-0000-4000-8000-000000000006";
  const round = content => ({ assistant: { role: "assistant", content: null, tool_calls: [call("c0", "x")] },
    tools: [{ role: "tool", tool_call_id: "c0", content }] });
  const saved = store.for(id, route.id, "p");
  await saved.save([round("small")]);
  assert.equal(await store.count(id, route.id), 1);
  await assert.rejects(saved.save([round("small"), round("y".repeat(9_000_000))]), /too large/);
  assert.equal(await store.count(id, route.id), 0);
  await assert.rejects(saved.save(Array.from({ length: maxRounds + 1 }, () => round("z"))), /too large/);
});
