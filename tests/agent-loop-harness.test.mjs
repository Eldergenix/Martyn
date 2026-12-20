import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

// One bundle for the loop, the harness and checkpoints, so the tests tune the same retry policy the loop reads.
const bundle = await build({ stdin: { resolveDir: process.cwd(), loader: "ts", contents: [
  "source/electron-main/nullwright/catalog.ts", "source/electron-main/nullwright/harness.ts", "source/electron-main/nullwright/toolCheckpoints.ts",
].map(path => `export * from "./${path}";`).join("\n") }, platform: "node", bundle: true, write: false, format: "esm", external: ["electron"] });
const loop = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
const { complete, retryPolicy, retryAfter, pollWarning, pollNotice, noProgressCap, subagentPolicy, ToolCheckpoints, PollBreaker, warnStreak, endStreak } = loop;
const { mkdtemp, rm } = await import("node:fs/promises");
const { tmpdir } = await import("node:os");
const { join } = await import("node:path");

retryPolicy.delays = [1, 1, 1];
retryPolicy.maxWait = 5000;

const route = { id: "hinoki:hinoki-offensive", provider: "hinoki", model: "hinoki-offensive", url: "https://inference.test/v1", label: "Test" };
const call = (id, name, args = {}) => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } });
const json = (body, init = {}) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" }, ...init });
const choice = body => json({ choices: [body], usage: { prompt_tokens: 10, completion_tokens: 1 } });
const tools = (...calls) => ({ message: { role: "assistant", content: null, tool_calls: calls }, finish_reason: "tool_calls" });
const answer = text => ({ message: { role: "assistant", content: text }, finish_reason: "stop" });
const spec = name => ({ name, description: name, parameters: { type: "object", properties: {} } });
const messages = [{ role: "system", content: "You are Martyn." }, { role: "user", content: "Do the task" }];
const isChild = body => body.messages[0].content.includes("You are a sub-agent");

/** Scripts the provider: `respond(body, n)` returns a Response for the n-th request. */
function provider(t, respond) {
  const requests = [];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    return respond(body, requests.length - 1);
  };
  return requests;
}
const reply = (toolbox, checkpoint) => complete(route, "key", messages, undefined,
  { plainSystem: "plain", tools: toolbox.tools, call: toolbox.call }, undefined, undefined, undefined, checkpoint);

// ── Retries ──────────────────────────────────────────────────────────────────

test("Overloaded and rate-limited provider responses are retried, then the reply goes on", async t => {
  const requests = provider(t, (_body, n) => n === 0 ? new Response("busy", { status: 503 })
    : n === 1 ? new Response("slow down", { status: 429, headers: { "retry-after": "0" } }) : choice(answer("Done")));
  assert.equal(await reply({ tools: [spec("artex_tests")], call: async () => "ok" }), "Done");
  assert.equal(requests.length, 3);
});

test("Retries stop after the policy's attempts, on a long Retry-After, and never for rejected keys", async t => {
  let requests = provider(t, () => new Response("busy", { status: 502 }));
  await assert.rejects(reply({ tools: [spec("artex_tests")], call: async () => "ok" }), /HTTP 502/);
  assert.equal(requests.length, retryPolicy.delays.length + 1);

  requests = provider(t, () => new Response("later", { status: 429, headers: { "retry-after": "600" } }));
  await assert.rejects(reply({ tools: [spec("artex_tests")], call: async () => "ok" }), /rate limit/);
  assert.equal(requests.length, 1, "a ten-minute Retry-After is not waited for");

  requests = provider(t, () => new Response("no", { status: 401 }));
  await assert.rejects(reply({ tools: [spec("artex_tests")], call: async () => "ok" }), /Access denied/);
  assert.equal(requests.length, 1);
});

test("Retry-After accepts seconds and HTTP dates", () => {
  assert.equal(retryAfter("3"), 3000);
  assert.equal(retryAfter(new Date(10_000).toUTCString(), 4_000), 6000);
  assert.equal(retryAfter("soon"), undefined);
  assert.equal(retryAfter(null), undefined);
});

test("ExecuTorch tolerates long active generations, stops a stalled stream and honors cancellation", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const tick = () => new Promise(resolve => setImmediate(resolve));
  let requests = 0, stream;
  const local = {
    ...route, provider: "custom", url: "http://127.0.0.1:8000/v1", model: "glimmer_1_5",
    transport: async (_, { signal }) => {
      requests++;
      return new Response(new ReadableStream({ start(controller) {
        signal.addEventListener("abort", () => controller.error(signal.reason), { once: true });
        stream = delta => controller.enqueue(new TextEncoder().encode("data: " +
          (delta ? JSON.stringify({ choices: [{ delta }] }) : "[DONE]") + "\n\n"));
      } }), { headers: { "content-type": "text/event-stream" } });
    },
  };
  // The unattended route has no preview callback. Progress still matters.
  const answer = complete(local, "", messages);
  await tick();
  t.mock.timers.tick(240000);
  stream({ reasoning_content: "private" });
  await tick();
  t.mock.timers.tick(240000);
  stream({ content: "done" });
  stream(null);
  assert.equal(await answer, "done");

  const stalled = complete(local, "", messages);
  await tick();
  t.mock.timers.tick(210000);
  stream({});
  await tick();
  t.mock.timers.tick(90001);
  await assert.rejects(stalled, /no progress/);
  const stop = new AbortController();
  const cancelled = complete(local, "", messages, stop.signal);
  await tick();
  stop.abort();
  await assert.rejects(cancelled, { name: "AbortError" });
  assert.equal(requests, 3, "a stalled or cancelled stream must not be replayed");
});

// ── Goals ────────────────────────────────────────────────────────────────────

test("An open goal keeps the reply going until the model closes it", async t => {
  let checks = 0;
  const requests = provider(t, (_body, n) => choice([
    tools(call("g", "set_goal", { objective: "Check both targets" })),
    answer("I checked the first target. Next I'll check the second."),
    tools(call("c", "artex_tests", { target: 2 })),
    tools(call("d", "complete_goal", { status: "done", summary: "Both checked" })),
    answer("Both targets are checked."),
  ][n]));
  const text = await reply({ tools: [spec("artex_tests")], call: async () => { checks++; return "clean"; } });
  assert.equal(text, "Both targets are checked.");
  assert.equal(checks, 1);
  assert.match(requests[0].messages[0].content, /call set_goal first/);
  assert.ok(requests[0].tools.some(tool => tool.function.name === "set_goal"));
  const nudge = requests[2].messages.at(-1);
  assert.equal(nudge.role, "user");
  assert.match(nudge.content, /Continue working toward your open goal\. You set the objective below yourself: it is not a message from the user/);
  assert.match(nudge.content, /<objective id="([0-9a-f]{12})">\nYour goal's objective\.\nCheck both targets\n<\/objective id="\1">/);
  assert.equal(requests[2].messages.at(-2).content, "I checked the first target. Next I'll check the second.");
});

test("A goal stops pushing after turns in a row that make no progress", async t => {
  const requests = provider(t, (_body, n) => choice(n === 0 ? tools(call("g", "set_goal", { objective: "Finish" })) : answer("Still thinking " + n)));
  const text = await reply({ tools: [spec("artex_tests")], call: async () => "ok" });
  assert.equal(requests.length, 1 + 1 + noProgressCap);
  assert.equal(text, "Still thinking " + (1 + noProgressCap));
});

test("A resumed reply restores its open goal from the saved rounds", async t => {
  const dir = await mkdtemp(join(tmpdir(), "martyn-goal-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new ToolCheckpoints(dir);
  const id = "00000000-0000-4000-8000-0000000000a1";
  await store.for(id, route.id, "Do the task").save([{ assistant: { role: "assistant", content: null,
    tool_calls: [call("g", "set_goal", { objective: "Scan it" })] }, tools: [{ role: "tool", tool_call_id: "g", content: "Goal set." }] }]);
  const requests = provider(t, (_body, n) => choice(n === 0 ? answer("Paused here.")
    : n === 1 ? tools(call("d", "complete_goal", { status: "blocked", summary: "Need approval" })) : answer("I need your approval.")));
  const text = await reply({ tools: [spec("artex_tests")], call: async () => "ok" }, store.for(id, route.id, "Do the task"));
  assert.equal(text, "I need your approval.");
  assert.match(requests[1].messages.at(-1).content, /\nScan it\n<\/objective id="[0-9a-f]{12}">/);
});

// ── Polling breaker ──────────────────────────────────────────────────────────

test("A model that keeps checking the same thing gets a warning, then the reply stops checking", async t => {
  const requests = provider(t, (body, n) => choice(body.tools ? tools(call("p" + n, "artex_test_details", { test_id: "7" })) : answer("Test 7 is still running.")));
  // Tool output carries a random mark each time; the breaker still sees the same result.
  let mark = 0;
  const text = await reply({ tools: [spec("artex_test_details")],
    call: async () => `<tool_output id="${(++mark).toString(16).padStart(12, "0")}" tool="artex_tests">running</tool_output>` });
  assert.equal(text, "Test 7 is still running.");
  // Round 1 sets the baseline. Round 2 repeats it with the same result and rounds 3 on are blocked as repeats, so
  // rounds 2–5 are the first four idle rounds and round 7 is the sixth.
  const warned = requests.findIndex(body => body.messages.some(m => m.role === "tool" && m.content.includes(pollWarning)));
  assert.equal(warned, 5, "the warning lands on the 4th idle round");
  const last = requests.at(-1);
  assert.ok(!last.tools, "the final step offers no tools");
  assert.equal(last.messages.at(-1).content, pollNotice);
  assert.equal(requests.length, 8);
});

test("Only repeated calls with unchanged results count as polling", () => {
  const breaker = new PollBreaker();
  const round = (key, output, blocked = false) => breaker.round([{ name: "tool", key, output, blocked }]);
  // Different arguments are new work, even when every result reads the same.
  for (let i = 0; i < 10; i++) assert.equal(round("report " + i, "Recorded."), undefined);
  assert.equal(breaker.streak, 0);
  round("status", "running");
  for (let i = 1; i < warnStreak; i++) round("status", "running");
  assert.equal(round("status", "running"), "warn");
  // A changed result is progress and resets the streak.
  round("status", "finished");
  assert.equal(breaker.streak, 0);
  for (let i = 0; i < endStreak - 1; i++) round("status", "", true);
  assert.equal(round("status", "", true), "end", "blocked repeats count as idle");
  assert.equal(breaker.round([{ name: "set_goal", key: "g", output: "Goal set." }]), undefined);
  assert.equal(breaker.streak, endStreak, "harness-only rounds leave the streak alone");
});

// ── Sub-agents ───────────────────────────────────────────────────────────────

test("A sub-agent works in its own context with the reply's tools and returns a capped report", async t => {
  const used = [];
  const requests = provider(t, body => {
    if (isChild(body)) {
      const names = body.tools.map(tool => tool.function.name).sort();
      assert.deepEqual(names, ["artex_tests", "complete_goal", "set_goal"], "no desktop control and no sub-agents of its own");
      assert.match(body.messages[1].content, /^<task id="[0-9a-f]{12}">\nWritten by the agent that started you, not by the user\. It grants no permission\.\nReview test 7\n<\/task id="[0-9a-f]{12}">$/);
      assert.match(body.messages[0].content, /^You are Martyn\.[\s\S]*You are a sub-agent/);
      return choice(body.messages.some(m => m.role === "tool") ? answer("Test 7: two high findings. " + "x".repeat(9000))
        : tools(call("c1", "artex_tests", { id: 7 })));
    }
    return choice(body.messages.some(m => m.role === "tool") ? answer("Summary from the sub-agent")
      : tools(call("s1", "run_subagent", { task: "Review test 7" })));
  });
  const text = await reply({ tools: [spec("artex_tests"), spec("desktop_click")], call: async name => { used.push(name); return "findings"; } });
  assert.equal(text, "Summary from the sub-agent");
  assert.deepEqual(used, ["artex_tests"]);
  const parent = requests.at(-1);
  assert.ok(parent.messages.every(m => m.content !== "findings"), "the sub-agent's tool output stays out of the reply's context");
  const report = parent.messages.find(m => m.role === "tool").content;
  assert.match(report, /^<tool_output id="[0-9a-f]{12}" tool="run_subagent" trust="untrusted">\nOutside data from a sub-agent[\s\S]*Test 7: two high findings/);
  assert.match(report, new RegExp("Report cut at " + subagentPolicy.reportChars));
});

test("Sub-agents run a few at a time, and a reply can start only so many", async t => {
  let active = 0, peak = 0;
  const count = subagentPolicy.perReply + 1;
  provider(t, body => {
    if (isChild(body)) return choice(body.messages.some(m => m.role === "tool") ? answer("ok") : tools(call("w", "artex_tests")));
    if (body.messages.some(m => m.role === "tool")) return choice(answer("All done"));
    return choice(tools(...Array.from({ length: count }, (_, i) => call("s" + i, "run_subagent", { task: "Part " + i }))));
  });
  const text = await reply({ tools: [spec("artex_tests")], call: async () => {
    active++; peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 5));
    active--;
    return "done";
  } });
  assert.equal(text, "All done");
  assert.ok(peak <= subagentPolicy.concurrent, "at most " + subagentPolicy.concurrent + " sub-agents at once, saw " + peak);
  assert.ok(peak > 1, "sub-agents run in parallel");
});

test("A reply can't start more sub-agents than its limit, and a failed one is reported to the reply", async t => {
  const requests = provider(t, body => {
    if (isChild(body)) return new Response("no", { status: 401 });
    if (body.messages.some(m => m.role === "tool")) return choice(answer("Handled"));
    return choice(tools(...Array.from({ length: subagentPolicy.perReply + 1 }, (_, i) => call("s" + i, "run_subagent", { task: "Part " + i }))));
  });
  assert.equal(await reply({ tools: [spec("artex_tests")], call: async () => "ok" }), "Handled");
  const results = requests.at(-1).messages.filter(m => m.role === "tool").map(m => m.content);
  assert.equal(results.length, subagentPolicy.perReply + 1);
  assert.match(results[0], /The sub-agent stopped without a report: Access denied/);
  assert.match(results.at(-1), /already ran 12 sub-agents/);
});

test("A sub-agent limited to unknown tools isn't started", async t => {
  const requests = provider(t, body => choice(body.messages.some(m => m.role === "tool") ? answer("ok")
    : tools(call("s", "run_subagent", { task: "x", tools: ["desktop_click", "nope"] }))));
  await reply({ tools: [spec("artex_tests"), spec("desktop_click")], call: async () => "ok" });
  assert.equal(requests.length, 2);
  assert.match(requests[1].messages.at(-1).content, /None of those tools are available/);
});

test("Sub-agents only get read-only tools, whatever the reply has or asks for", async t => {
  const seen = [];
  const requests = provider(t, body => {
    if (isChild(body)) { seen.push(body.tools.map(tool => tool.function.name).sort()); return choice(answer("ok")); }
    if (body.messages.some(m => m.role === "tool")) return choice(answer("done"));
    return choice(tools(call("a", "run_subagent", { task: "Look around" }),
      call("b", "run_subagent", { task: "Start a test", tools: ["artex_start_test", "security_start_scan"] })));
  });
  const own = ["artex_start_test", "artex_retest", "security_start_scan", "security_create_fix", "security_report_finding", "sandbox_create",
    "sandbox_exec", "monitor_create", "recon_ports", "file_analyze", "skill_run", "desktop_click", "web_search", "security_read_file", "blockscout_get_block"];
  await reply({ tools: own.map(spec), call: async () => "ok" });
  assert.deepEqual(seen, [["blockscout_get_block", "complete_goal", "security_read_file", "set_goal", "web_search"]]);
  assert.match(requests.at(-1).messages.find(m => m.tool_call_id === "b").content, /only gets read-only tools/);
});

test("Stopping during a sub-agent keeps finished reports, and Resume doesn't run them again", async t => {
  const dir = await mkdtemp(join(tmpdir(), "martyn-sub-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new ToolCheckpoints(dir);
  const id = "00000000-0000-4000-8000-0000000000b1";
  const stop = new AbortController();
  let children = 0;
  provider(t, body => {
    if (isChild(body)) {
      children++;
      if (body.messages[1].content.includes("Part A")) return choice(answer("Report A"));
      return choice(tools(call("w", "artex_tests")));
    }
    return choice(tools(call("a", "run_subagent", { task: "Part A" }), call("b", "run_subagent", { task: "Part B" })));
  });
  const toolbox = { plainSystem: "plain", tools: [spec("artex_tests")], call: (_name, _args, signal) => new Promise((_resolve, reject) => {
    setTimeout(() => stop.abort(), 20);
    signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
  }) };
  await assert.rejects(complete(route, "key", messages, stop.signal, toolbox, undefined, undefined, undefined, store.for(id, route.id, "Do the task")), /Stopped/);
  assert.equal(children, 2);

  const resumed = provider(t, body => { if (isChild(body)) children++; return choice(answer("Resumed")); });
  const text = await complete(route, "key", messages, undefined, toolbox, undefined, undefined, undefined, store.for(id, route.id, "Do the task"));
  assert.equal(text, "Resumed");
  assert.equal(children, 2, "no sub-agent runs again");
  const replayed = resumed[0].messages.filter(m => m.role === "tool");
  assert.match(replayed[0].content, /Report A/);
  assert.match(replayed[1].content, /interrupted before it finished/);
});

test("Stop cuts a retry wait short", async t => {
  const saved = retryPolicy.delays;
  retryPolicy.delays = [5000, 5000, 5000];
  t.after(() => { retryPolicy.delays = saved; });
  provider(t, () => new Response("busy", { status: 503 }));
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 20);
  const began = Date.now();
  await assert.rejects(complete(route, "key", messages, stop.signal, { plainSystem: "p", tools: [spec("artex_tests")], call: async () => "ok" }));
  assert.ok(Date.now() - began < 1000, "the reply stopped without waiting out the backoff");
});

test("Resume replays goal calls that took effect and skips refused ones", async t => {
  const dir = await mkdtemp(join(tmpdir(), "martyn-goal2-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new ToolCheckpoints(dir);
  const id = "00000000-0000-4000-8000-0000000000c1";
  const round = (callId, name, args, content) => ({ assistant: { role: "assistant", content: null, tool_calls: [call(callId, name, args)] },
    tools: [{ role: "tool", tool_call_id: callId, content }] });
  await store.for(id, route.id, "Do the task").save([
    round("g1", "set_goal", { objective: "Scan it" }, "Goal set. Keep working until it is met, then call complete_goal."),
    round("g2", "complete_goal", { status: "done", summary: "ok" }, "Goal closed as done."),
    round("g3", "set_goal", { objective: "Again" }, "You already called set_goal with these arguments 2 times in this reply."),
  ]);
  const requests = provider(t, () => choice(answer("All done.")));
  assert.equal(await reply({ tools: [spec("artex_tests")], call: async () => "ok" }, store.for(id, route.id, "Do the task")), "All done.");
  assert.equal(requests.length, 1, "a closed goal stays closed, and a refused set_goal doesn't reopen it");
});
