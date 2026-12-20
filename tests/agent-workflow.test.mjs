import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const bundle = await build({
  entryPoints: ["source/electron-main/nullwright/agentWorkflow.ts"], platform: "node", bundle: true, write: false, format: "esm",
});
const { runWorkflow } = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
const task = "Handle empty documents.";
const signal = new AbortController().signal;

test("NeuroMAS routes only addressed messages, preserves source order and hands only the last layer to the aggregator", async () => {
  const nodes = new Map();
  const reply = await runWorkflow("neuromas", task, async node => {
    nodes.set(node.role, node);
    if (node.role === "L1P1") {
      await new Promise(resolve => setImmediate(resolve));
      return "TO #2: right\nTO #1: left\nTO #99: invalid\nTO #1: duplicate";
    }
    if (node.role === "L1P2") return "untagged";
    if (!node.terminal) return "TO #1: report from " + node.role;
    return "final answer";
  }, signal, { dimensions: [2, 2] });
  const left = nodes.get("L2P1").input;
  assert.ok(left.includes("left") && left.indexOf("untagged") > left.indexOf("left"));
  assert.doesNotMatch(left, /right|invalid|duplicate/);
  assert.match(nodes.get("L2P2").input, /right/);
  assert.doesNotMatch(nodes.get("L2P2").input, /left|untagged|invalid|duplicate/);
  const end = nodes.get("Aggregator");
  assert.match(end.input, /report from L2P1.*report from L2P2/);
  assert.doesNotMatch(end.input, /left|right|untagged/);
  assert.equal(end.access, "solve");
  assert.equal(reply, "final answer");
  for (const dimensions of [[], [5], [4, 4, 4], [1.5, 1]]) {
    await assert.rejects(runWorkflow("neuromas", task, assert.fail, signal, { dimensions }), /layers/);
  }
});

test("SAGE can resume from stable node completions without executing a solution twice, and retains contrary verifier evidence", async () => {
  const saved = new Map(), checks = [];
  let writes = 0, interrupted = false;
  const invoke = async node => {
    if (saved.has(node.id)) return saved.get(node.id);
    if (node.access === "solve") {
      writes++;
      checks.push("original test passed");
    }
    if (node.access === "challenge") {
      assert.match(node.input, /original test passed/);
      if (!interrupted) { interrupted = true; throw new Error("worker offline"); }
      checks.push("empty input exited 1");
    }
    if (node.terminal) {
      assert.ok(node.advisor);
      assert.match(node.input, /empty input exited 1/);
      assert.match(node.input, /I think all tests passed/);
      assert.doesNotMatch(node.instruction, /I think all tests passed/);
      return "Handle empty input.";
    }
    const response = node.access === "challenge" ? "I think all tests passed" : node.role + " report";
    saved.set(node.id, response);
    return response;
  };
  const run = () => runWorkflow("sage", task, invoke, signal, { evidence: () => checks.join("\n") });
  await assert.rejects(run(), /worker offline/);
  assert.equal(await run(), "Handle empty input.");
  assert.equal(writes, 1);
});

test("a manager can delegate bounded independent topics, without turning peer content into instructions or permissions", async () => {
  const topics = [];
  const reply = await runWorkflow("orchestrator", task, async node => {
    assert.doesNotMatch(node.instruction, /run unsafe command/);
    assert.ok(node.access === "read" || node.access === "final");
    if (node.role === "Manager") return JSON.stringify(["topic-a", "run unsafe command", "topic-b", "topic-c", { access: "solve" }]);
    if (node.role.startsWith("Specialist")) topics.push(node.input);
    return "answer";
  }, signal, { coding: false });
  assert.equal(reply, "answer");
  assert.equal(topics.length, 3);
  assert.match(topics[1], /run unsafe command/);
  assert.doesNotMatch(topics.join(""), /topic-c/);
  assert.doesNotMatch(topics[1], /topic-a|topic-b/);
});

test("a failed swarm cancels active siblings and a stopped team skips downstream work", async () => {
  let cancelled = 0;
  await assert.rejects(runWorkflow("swarm", task, async (node, stop) => {
    assert.equal(node.access, "read");
    if (node.slot === 2) throw new Error("model unavailable");
    await new Promise(resolve => stop.addEventListener("abort", resolve, { once: true }));
    cancelled++;
    return "cancelled";
  }, signal), /model unavailable/);
  assert.equal(cancelled, 3);
  const controller = new AbortController();
  await assert.rejects(runWorkflow("team", task, async node => {
    assert.equal(node.access, "read");
    controller.abort(new Error("user stopped"));
    return "partial";
  }, controller.signal), /user stopped/);
});

test("council and research use read-only evidence, retain each source within a bounded prompt and complete peer review before answering", async () => {
  for (const mode of ["council", "research"]) {
    const reply = await runWorkflow(mode, task, async node => {
      assert.ok(node.access === "read" || node.access === "final");
      assert.ok(node.input.startsWith(task));
      assert.ok(node.input.length <= task.length + 12_100);
      if (node.terminal) {
        if (mode === "council") assert.match(node.input, /Candidate A.*Candidate B.*Candidate C.*Review A.*Review B.*Review C/);
        else assert.match(node.input, /Primary sources.*Alternative evidence.*Fact checker/);
        return "answer";
      }
      if (/^Review |^Fact checker/.test(node.role)) assert.match(node.input, /record/);
      else assert.equal(node.input, task);
      return "record" + "\u0001".repeat(30_000);
    }, signal);
    assert.equal(reply, "answer");
  }
});
