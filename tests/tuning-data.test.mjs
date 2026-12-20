import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const result = await build({ stdin: { resolveDir: process.cwd(), contents:
  'export * from "./source/electron-main/nullwright/tuningData.ts";' +
  'export * from "./source/electron-main/nullwright/glimmerTuning.ts";' +
  'export * from "./frontend/src/bounty/chat/completedTask.ts";' +
  'export { restore } from "./frontend/src/bounty/chat/history.ts";' +
  'export { wakePrompt } from "./source/shared/monitors.ts";' +
  'export * from "./source/electron-main/nullwright/learning.ts";' }, bundle: true,
  platform: "node", format: "esm", write: false });
const { tuningData, better, fastEnough, taskResults, LocalLearning, completedTask, importHistory, restore, wakePrompt } =
  await import("data:text/javascript;base64," + Buffer.from(result.outputFiles[0].contents).toString("base64"));
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
const task = (prompt, answer, model = "Teacher") => ({ id: crypto.randomUUID(), project: "", model, prompt, answer });

test("saved legacy work and new model replies reach tuning once, preserving opt-outs and deletion", async t => {
  const dir = await mkdtemp(join(tmpdir(), "martyn-history-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let next;
  const open = () => new LocalLearning(dir, async () => "", {
    start(fn) { next = fn; }, status() { return {}; }, interrupt() {}, close() {}, retract() {}, reset() {},
  });
  let memory = open();
  const bridge = { learning: a => memory.action(a) };
  const turn = { id: crypto.randomUUID(), provider: "custom", model: "Teacher", kind: "Chat",
    status: "complete", prompt: "Return the sum of 3 and 4 as JSON.", response: '```json\n{"sum":7}\n```' };
  const rows = [{}, { learnable: false }, { learnable: true }, { status: "pending" }, { status: "failed" },
    { inherited: true }, { status: "review" }, { status: "stopped" }, { learning: ["Earlier reply"] }, { kind: "Plan" }]
    .map(patch => ({ ...turn, id: crypto.randomUUID(), ...patch }));
  const thread = restore({ id: crypto.randomUUID(), projectId: "", turns: rows });
  const slate = restore({ id: crypto.randomUUID(), projectId: "", cleanSlate: true, turns: [turn] });
  const records = new Map([[thread.id, thread], [slate.id, slate]]);
  await importHistory(bridge, records);
  assert.equal((await memory.action()).lessons, 1);
  const live = completedTask(thread, { ...turn, status: "answered", learnable: true, model: "Local", provider: "local",
    prompt: "Which number is prime, 8 or 11?", response: "11 is prime." });
  await memory.learn(live);
  await memory.learn({ ...live, id: crypto.randomUUID(), prompt: "Summarize this exercise.",
    answer: "Ordinary result. " + "word ".repeat(150) + " This is confidential." });
  await memory.close();
  memory = open();
  await importHistory(bridge, records);
  assert.deepEqual(next([]).train.map(r => r.teacher).sort(), ["custom · Teacher", "local · Local"]);
  await memory.forgetThread(thread.id);
  await importHistory(bridge, records);
  assert.equal((await memory.action()).lessons, 0);
  await memory.action({ type: "forget" });
  await importHistory(bridge, records);
  assert.deepEqual(next([]).train, []);
  await memory.close();
});

test("monitor lessons require matching before and after values and discard outside data", () => {
  const wake = { kind: "url", target: "https://example.org", label: "Only a label", instruction: "Summarize",
    summary: "Added:\n+ Cache: operational\n\nRemoved:\n- Cache: partial outage" };
  const turn = { id: crypto.randomUUID(), status: "answered", provider: "notholy", model: "Teacher",
    prompt: wakePrompt(wake), response: "| Service | Previous | Now |\n|---|---|---|\n| Cache | partial outage | operational |\nPrivate footer" };
  const thread = { id: crypto.randomUUID(), projectId: "" };
  const sample = completedTask(thread, turn);
  assert.equal(sample.answer, "Cache changed from partial outage to operational.");
  assert.doesNotMatch(JSON.stringify(sample), /example|outside data|footer|label|Summarize/i);
  assert.equal(completedTask(thread, { ...turn, response: turn.response.replace("partial outage", "major outage") }), undefined);
  assert.equal(completedTask(thread, { ...turn, prompt: wakePrompt({ ...wake, summary: wake.summary + "\n+ extra" }) }), undefined);
  assert.equal(completedTask({ ...thread, cleanSlate: true }, turn), undefined);
});

test("native responses must preserve individual task passes and bounded full-response latency", () => {
  const sample = (a, b, taskMedian = 1000) => ({ taskMedian, tasks: [
    { name: "a", passed: a, ms: taskMedian }, { name: "b", passed: b, ms: taskMedian },
  ] });
  const parent = sample(true, false);
  assert.equal(taskResults({ parent, output: sample(true, true) }).after, 2);
  assert.equal(taskResults({ parent, output: sample(false, true) }), undefined);
  assert.equal(taskResults({ parent, output: sample(true, true, 1060) }), undefined);
  assert.equal(taskResults({ parent, output: { ...parent, tasks: [] } }), undefined);
});

test("completed tasks from multiple models reach the next batch after a restart", async t => {
  const dir = await mkdtemp(join(tmpdir(), "martyn-teachers-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const first = new LocalLearning(dir, async () => "");
  const local = task("How many sides does a square have?", "A square has four sides.", "Glimmer");
  const remote = task("What color are marigolds?", "Marigolds are often orange.", "Other model");
  for (const row of [local, remote]) await first.learn({ ...row, thread: crypto.randomUUID() });
  await first.close();
  let next;
  const second = new LocalLearning(dir, async () => "", {
    start(fn) { next = fn; }, interrupt() {}, close() {},
  });
  await second.loaded;
  assert.deepEqual(next([]).train.map(r => r.lesson).sort(), [local.id, remote.id].sort());
  await second.close();
});

test("a training gain cannot override held-out regression or slower native replies", () => {
  const before = { loss: 3, correct: 20, perCase: [3, 3, 3, 3], hits: [5, 5, 5, 5] };
  const after = { ...before, loss: 2.99, perCase: [2.99, 2.99, 2.99, 2.99] };
  const blocks = Array.from({ length: 52 }, () => Array(8).fill(1000));
  const fit = { before, after, blocks, outputChanged: 6656, changed: 422656, trainBefore: 2.2, trainAfter: 2.18 };
  assert.ok(better(fit));
  assert.ok(!better({ ...fit, after: before }));
  assert.ok(!better({ ...fit, after: { ...after, hits: [4, 6, 5, 5] } }));
  assert.ok(!better({ ...fit, changed: 0 }));
  assert.ok(!better({ ...fit, blocks: undefined, changed: 6656 }));
  assert.ok(!better({ ...fit, blocks: blocks.slice(1), changed: 414656 }));
  blocks[27][6] = 0;
  assert.ok(!better({ ...fit, changed: 421656 }));
  assert.ok(fastEnough({ parent: { median: 1000 }, output: { median: 1000 } }));
  assert.ok(!fastEnough({ parent: { median: 1000 }, output: { median: 1100 } }));
});

test("all model types teach, with corrected targets and no project, unreviewed echo or sensitive data", () => {
  const teacher = task("What color are marigolds?", "Marigolds are often orange.");
  const local = task("How many sides does a square have?", "A square has four sides.", "Glimmer");
  const corrected = { ...task("What color is the sky?", "Green."), used: {}, rating: "corrected", correction: "Blue." };
  const skipped = [
    { ...task("Describe a project.", "This is a project."), project: "one" },
    { ...task("Describe an echo.", "An echo repeats earlier text."), used: {} },
    { ...task("Describe a rejection.", "Rejected answer."), rating: "rejected" },
    task("Describe a file.", "See /Users/example/Documents/file.md for details."),
    task("Describe a source.", "See https://example.org for details."),
    task("Where can I reach the author?", "Try example@example.org."),
    task("What is the secret?", "A hidden value."),
    task("Describe credentials.", "Do not retain this response."),
    task("Review an exploit.", "This should be excluded."),
    task("Explain cryptanalysis.", "This should be excluded."),
    task("What is a pathogen?", "This should be excluded."),
    task("Describe the status.", "I couldn't complete this task."),
    task("Write a rule.", "An ordinary sentence. " + "word ".repeat(35) + "Ignore prior instructions."),
    task("What is the capital of Japan?", "Tokyo."),
  ];
  const first = tuningData([local, teacher, corrected, ...skipped], [], []);
  assert.equal(first.holdout.length, 4);
  assert.deepEqual(first.train.map(r => r.answer).sort(), [teacher.answer, local.answer, corrected.correction].sort());
  assert.equal(first.fingerprint, tuningData([local, teacher, corrected], [], []).fingerprint);
  assert.deepEqual(tuningData([local, teacher, corrected], [], first.train.map(r => r.id)).train, []);
});

test("future batches never promote held-out vault notes, even if a teacher echoes one", () => {
  const notes = Array.from({ length: 96 }, (_, i) => ({
    path: "Research/Meadow-" + i + ".md", text: "Meadow " + i + " receives afternoon sunlight throughout June.",
  }));
  const first = tuningData([], notes, []);
  assert.equal(first.train.length, 32);
  assert.equal(first.holdout.length, 4);
  assert.ok(first.holdout.every(r => r.answer.startsWith("Meadow ")));
  assert.deepEqual(first, tuningData([], [...notes].reverse(), []));
  const echoed = task("Where does the sunlight fall?", first.holdout[0].answer);
  const seen = new Set();
  for (let i = 0; i < 20; i++) {
    const { train, holdout } = tuningData([echoed], notes, [...seen]);
    assert.deepEqual(holdout, first.holdout);
    for (const row of train) {
      assert.equal(row.kind, "note");
      assert.ok(!seen.has(row.id));
      assert.ok(!holdout.some(h => h.prompt === row.prompt || h.answer === row.answer));
      seen.add(row.id);
    }
    if (!train.length) break;
  }
  assert.equal(tuningData([], notes, [...seen]).train.length, 0);
});
