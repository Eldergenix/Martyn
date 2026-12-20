import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build } from "esbuild";

const module = await build({ entryPoints: ["source/electron-main/nullwright/agentTrainer.ts"],
  bundle: true, platform: "node", format: "esm", write: false });
const { AgentTrainer, assessTraining, compareCoding } = await import("data:text/javascript;base64," + Buffer.from(module.outputFiles[0].contents).toString("base64"));
const data = async (directory, name) => (await readFile(join(directory, name), "utf8")).trim().split("\n").filter(Boolean).map(row => JSON.parse(row));
const trainer = async t => {
  const profile = await mkdtemp(join(tmpdir(), "martyn-trainer-"));
  t.after(() => rm(profile, { recursive: true, force: true }));
  return new AgentTrainer(profile);
};

test("Preparation reserves the pinned task across roles, learns when to verify and keeps failed attempts out of targets", async t => {
  const store = await trainer(t);
  const seed = { id: "a", task: "Fix guard.ts", passed: true, answer: "Use the checked guard.", tools: ["read_file", "sandbox_verify"] };
  const traces = [seed, seed, { ...seed, id: "b", answer: "Incorrect guard", passed: false, tools: [] },
    { ...seed, id: "c", task: " Pinned   Case ", answer: "Hidden", workflow: "sage", role: "Planner" },
    { ...seed, id: "d", task: "Sensitive example", answer: "password=example-placeholder" },
    ...["One", "Two", "Three"].map(id => ({ id, task: "Define " + id, answer: id, domain: "definitions", passed: true, tools: [] })),
  ];
  const { directory, heldOut, status } = await store.run("project", traces, "prepare", undefined,
    [{ id: "pin", prompt: "Pinned case", expected: "Expected answer" }]);
  assert.equal(status, "prepared");
  assert.equal(heldOut, 1);
  const examples = await data(directory, "samples.jsonl");
  assert.doesNotMatch(JSON.stringify(examples), /Hidden|Expected answer|password/);
  assert.equal(examples.filter(example => example.kind === "solution" && example.prompt === seed.task).length, 1);
  const decisions = examples.filter(example => example.kind === "route").map(example => JSON.parse(example.answer));
  assert.ok(decisions.some(item => item.strategy === "direct" && item.tools.length === 0));
  assert.ok(decisions.some(item => item.strategy === "use_tools" && item.tools.includes("sandbox_verify")));
  assert.ok(examples.some(item => item.kind === "repair" && item.prompt.includes("Incorrect guard") && item.answer === seed.answer));
  assert.ok(!examples.some(item => item.answer === "Incorrect guard"));
});

test("Source-only training removes a single chat fence and keeps Markdown presentations intact", async t => {
  const store = await trainer(t);
  const code = "def answer():\n    return 42";
  const wrapped = "```python\n" + code + "\n```";
  const traces = [
    { task: "Give only the Python implementation.", answer: wrapped },
    { task: "Show an example in Markdown.", answer: wrapped },
    { task: "Return only code.", answer: wrapped + "\n" + wrapped },
  ].map((row, i) => ({ ...row, passed: true, id: String(i) }));
  const { directory } = await store.run("project", traces, "prepare", undefined,
    [{ id: "pin", prompt: "Unrelated check", expected: "independent" }]);
  const rows = await data(directory, "samples.jsonl");
  assert.deepEqual(rows.map(row => row.answer), [code, wrapped, wrapped + "\n" + wrapped]);
});

test("Imported solutions without tool observations do not create direct-answer training labels", async t => {
  const store = await trainer(t);
  const traces = ["parse", "assemble", "display", "check"].map(task => ({
    id: task, task, answer: "verified " + task, passed: true, domain: "records",
  }));
  const { directory } = await store.run("repo", traces, "prepare", undefined,
    [{ id: "independent", prompt: "Separate task", expected: "expected" }]);
  const rows = await data(directory, "samples.jsonl");
  assert.equal(rows.length, 4);
  assert.ok(rows.every(row => row.kind === "solution"));
});

test("A held-out task stays separate across retries, normalized duplicates, SAGE roles and graph nodes", async t => {
  const store = await trainer(t);
  const traces = ["Fix A", "Fix B", "Fix C"].flatMap(task => [
    { id: task, task, answer: "Verified", passed: true },
    { id: task + "p", task, answer: "Plan", workflow: "sage", role: "sage:planner", passed: true },
    { id: task + "f", task: task.toUpperCase(), answer: "Incorrect", workflow: "sage", role: "Planner", passed: false },
    { id: task + "g", task, answer: "One", workflow: "neuromas", role: "L1P1", passed: true },
  ]);
  const { directory } = await store.run("project", traces);
  const heldOut = new Set((await data(directory, "holdout.jsonl")).map(item => item.group));
  assert.equal(heldOut.size, 1);
  const examples = await data(directory, "samples.jsonl");
  const feedback = await data(directory, "feedback.jsonl");
  assert.ok([...examples, ...feedback].every(item => !heldOut.has(item.group)));
  assert.ok(examples.some(item => item.adapter === "graph_1_1"));
  assert.ok(feedback.some(item => item.adapter === "sage_planner" && !item.passed));
  await assert.rejects(store.run("project", traces.slice(0, 4), "train"), /two distinct verified tasks/);
  await assert.rejects(store.run("project", traces, "train", AbortSignal.abort()), { name: "AbortError" });
});

test("An equal average pass rate cannot hide a lost case, a failed adapter control or an incomplete evaluation", () => {
  const lost = { exact: false, loss: 1.5 }, solved = { exact: true, loss: 0.1 };
  const before = [solved, lost];
  assert.equal(assessTraining({ before, after: [lost, solved] }, 2).accepted, false);
  assert.equal(assessTraining({ before, after: before }, 2).accepted, false);
  assert.equal(assessTraining({ before, after: [solved, solved] }, 2).accepted, true);
  assert.equal(assessTraining({ before: [lost], after: [{ exact: false, loss: 0.1 }] }, 1).accepted, false);
  assert.equal(assessTraining({ before: [...before, lost], after: [solved, solved, { exact: false, loss: 1.6 }],
    controls: ["sage_solver"] }, 2).accepted, false);
  assert.throws(() => assessTraining({ before, after: [solved] }, 2), /complete baseline/);
  assert.throws(() => assessTraining({ before, after: [solved, { exact: true, loss: NaN }] }, 2), /complete baseline/);
});

test("Coding checks require a paired gain even when reference answer loss improves", () => {
  const evidence = (solved, candidate = false) => ({
    runtime: "gguf", protocol: "0".repeat(64), adapter: candidate ? "a".repeat(64) : null,
    loaded: candidate ? [{scale: 1}] : [],
    runs: Array.from({length: 10}, (_, i) => ({
      id: "task" + i, passed: solved.includes(i), exit: solved.includes(i) ? 0 : 1, finish: "stop",
    })),
  });
  const prior = evidence([0, 1]);
  const evaluate = solved => assessTraining({before: [{exact: false, loss: 1}], after: [{exact: true, loss: 0.1}],
    coding: compareCoding(prior, evidence(solved, true))}, 1);
  assert.equal(evaluate([0, 1, 2]).accepted, true);
  assert.equal(evaluate([0, 1]).accepted, false);
  const regression = evaluate([0, 2, 3]);
  assert.equal(regression.accepted, false);
  assert.match(regression.summary, /Lost task1/);
  const after = evidence([0, 1, 2], true);
  assert.throws(() => compareCoding(prior, {...after, runs: after.runs.slice(1)}), /mismatched/);
  assert.throws(() => compareCoding(prior, {...after, protocol: "1".repeat(64)}), /mismatched/);
  assert.throws(() => compareCoding(prior, {...after, loaded: []}), /mismatched/);
  const ids = prior.runs.map(row => row.id);
  const dev = run => ({...run, runs: run.runs.slice(0, 6)});
  assert.deepEqual(compareCoding(dev(prior), dev(after), ids.slice(0, 6)).gained, ["task2"]);
  assert.throws(() => compareCoding(dev(prior), dev(after), ids), /mismatched/);
  assert.throws(() => compareCoding(dev(prior), dev(after), ids.slice(0, 6).reverse()), /mismatched/);
});

test("A Glimmer update preserves each PTE pass and proves the full adapter was loaded", () => {
  const run = (passed, sha) => ({
    runtime: "pte-mlx", protocol: "0".repeat(64), adapter: sha.repeat(64),
    loaded: [{ scale: 1, sha256: sha.repeat(64), pairs: 417 }],
    runs: ["first", "second"].map((id, index) =>
      ({id, passed: passed[index], exit: passed[index] ? 0 : 1, finish: "stop"})),
  });
  const prior = run([true, false], "a");
  const flat = run([true, false], "b");
  const compare = candidate => compareCoding(prior, candidate, ["first", "second"]);
  const text = {before: [{exact: true, loss: 0.2}], after: [{exact: true, loss: 0.1}]};
  assert.ok(assessTraining({...text, coding: compare(flat)}, 1, false).accepted);
  assert.equal(assessTraining({...text, coding: compare(flat)}, 1, true).accepted, false);
  assert.equal(assessTraining({...text, coding: compare(run([false, true], "c"))}, 1, false).accepted, false);
  assert.throws(() => compare({...flat, runtime: "gguf"}), /mismatched/);
  const half = {...flat, loaded: [{...flat.loaded[0], scale: 0.5}]};
  assert.throws(() => compare(half), /mismatched/);
  const off = {...prior, adapter: null, loaded: []};
  assert.equal(compareCoding(off, half, ["first", "second"]).candidate, 1);
  assert.throws(() => compareCoding(off, {...half, loaded: [{...half.loaded[0], scale: 0}]}, ["first", "second"]), /mismatched/);
  assert.throws(() => compare({...flat, loaded: [{ ...flat.loaded[0], pairs: 416 }]}), /mismatched/);
});
