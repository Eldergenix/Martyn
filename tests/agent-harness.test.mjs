import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

async function load(entry) {
  const bundle = await build({ entryPoints: [entry], platform: "node", bundle: true, write: false, format: "esm", external: ["electron"] });
  return import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
}
const { complete, trimToolOutputs } = await load("source/electron-main/nullwright/catalog.ts");
const { artexAgentTools } = await load("source/electron-main/nullwright/artexTools.ts");
const { meteredCost, sessionCost } = await load("source/shared/sessionCost.ts");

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
