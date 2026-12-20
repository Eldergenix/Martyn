import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build } from "esbuild";

const bundle = await build({ entryPoints: ["source/electron-main/nullwright/agentLearning.ts"],
  platform: "node", bundle: true, write: false, format: "esm" });
const { AgentLearning } = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));

async function profile(t) {
  const root = await mkdtemp(join(tmpdir(), "martyn-lessons-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, chat: (session, scope = "/repo") => new AgentLearning(root, scope, session) };
}
const original = { run: "r1", task: "Fix the export dialog", model: "local:one" };

test("a corrected proposal stays local until the approved model passes pinned cases, then rolls back on regression", async t => {
  const { chat } = await profile(t);
  const first = chat("one"), other = chat("two");
  const lesson = await first.propose({ ...original, kind: "workflow", text: "Private draft", reason: "Initial hypothesis" });
  const context = async store => (await store.context(original.task, "another:provider")).text;
  assert.equal(await context(first), "");
  await first.review(lesson.id, "accept", "Reopen the saved export to verify its contents.");
  assert.match(await context(chat("one")), /Reopen the saved export/);
  assert.equal(await context(other), "");
  await assert.rejects(other.review(lesson.id, "accept"), /Choose a lesson/);
  const evaluate = (action, infer) => first.review(lesson.id, action, undefined, infer, original.model);
  await assert.rejects(evaluate("promote", async () => "unused"), /Pin a regression/);
  const [pin] = await first.pin("Which file should be checked?", "report.md");
  const calls = [];
  const shared = await evaluate("promote", async (context, prompt) => {
    calls.push({ context, prompt });
    return context.includes("Reopen") ? "report.md\n" : "report.txt";
  });
  assert.deepEqual(calls.map(c => c.prompt), [pin.prompt, pin.prompt]);
  assert.equal(calls[0].context, "");
  assert.doesNotMatch(JSON.stringify(calls), /report\.md|Private draft/);
  assert.equal(shared.state, "shared");
  assert.equal(shared.evaluation.before, 0);
  assert.equal(shared.evaluation.after, 1);
  assert.match(await context(other), /Reopen/);
  assert.doesNotMatch(JSON.stringify(await other.list()), /Private draft|Initial hypothesis/);
  assert.equal(await context(chat("one", "/other")), "");
  await assert.rejects(other.unpin(pin.id), /Roll back/);
  const reverted = await other.review(lesson.id, "recheck", undefined, async hints =>
    hints.includes("Reopen") ? "report.txt" : "report.md", original.model);
  assert.equal(reverted.state, "rolled-back");
  assert.match(reverted.diff, /^- Reopen/);
  assert.equal(await context(chat("one")), "");
  assert.deepEqual((await first.list())[0].history.map(item => item.state), ["pending", "session", "shared", "rolled-back"]);
  assert.deepEqual(await first.unpin(pin.id), []);
});

test("verifier recovery, user feedback and adaptive advice survive reload without copying task and command text", async t => {
  const { root, chat } = await profile(t);
  const first = chat("one");
  const failed = { ...original, command: "npm test -- private_argument.js", exitCode: 1 };
  await first.observe(failed);
  await chat("one").observe({ ...failed, exitCode: 0 });
  const [item] = await first.list();
  assert.equal(item.history.length, 2);
  assert.match(item.reason, /passed after/);
  assert.match((await first.context(original.task, original.model)).text, /exit code 0/);
  await Promise.all([first.observe({ ...failed, run: "r2" }), chat("two").feedback("r3", false, "Use a fresh export folder.", original.task, original.model)]);
  const advice = await first.context(original.task, original.model);
  assert.equal(advice.samples, 3);
  assert.equal(advice.failures, 2);
  assert.equal(advice.difficulty, "hard");
  assert.equal(advice.verify, true);
  assert.equal(advice.advisor, true);
  assert.equal((await first.context("Rewrite README", original.model)).difficulty, "easy");
  assert.equal((await first.context(original.task, "other:model")).samples, 0);
  assert.doesNotMatch(advice.text, /fresh export/);
  assert.match((await chat("two").context(original.task, original.model)).text, /fresh export/);
  await first.review(item.id, "reject");
  await first.observe({ ...failed, run: "r4" });
  assert.equal((await first.context(original.task, original.model)).text, "");
  const dir = join(root, ".ide-agent", "learning");
  const file = join(dir, (await readdir(dir))[0]);
  const log = await readFile(file, "utf8");
  assert.doesNotMatch(log, /private_argument|Fix the export dialog/);
  if (process.platform !== "win32") assert.equal((await stat(file)).mode & 0o077, 0);
});

test("stale or failing evaluations cannot promote a proposal", async t => {
  const { chat } = await profile(t);
  const first = chat("one");
  const lesson = await first.propose({ ...original, kind: "skill", text: "Use the local format.", reason: "Existing project style." });
  await first.pin("Choose the format.", "csv");
  const evaluate = infer => first.review(lesson.id, "promote", undefined, infer, original.model);
  const result = await evaluate(async hints => hints ? "xml" : "csv");
  assert.equal(result.state, "pending");
  assert.equal((await chat("two").list()).length, 0);
  await assert.rejects(evaluate(async hints => {
    if (hints) await chat("one").review(lesson.id, "reject");
    return "csv";
  }), /Refresh/);
  assert.equal((await first.list())[0].state, "rejected");
  assert.deepEqual(await chat("two").list(), []);
});
