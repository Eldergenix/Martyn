import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build } from "esbuild";

const result = await build({ stdin: { resolveDir: process.cwd(), contents:
  'export { LocalLearning } from "./source/electron-main/nullwright/learning.ts";' +
  'export { transcript } from "./frontend/src/bounty/chat/history.ts";' },
  bundle: true, platform: "node", format: "esm", write: false });
const { LocalLearning, transcript } = await import("data:text/javascript;base64," + Buffer.from(result.outputFiles[0].contents).toString("base64"));
const task = (prompt, answer, model = "Teacher") => ({ thread: crypto.randomUUID(), id: crypto.randomUUID(), project: "", model, prompt, answer });
async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), "glimmer-learn-"));
  const memory = new LocalLearning(dir, async () => "");
  await memory.loaded;
  t.after(async () => { await memory.close(); await rm(dir, { recursive: true, force: true }); });
  return { memory, dir };
}

test("Glimmer reuses a different model's lesson, credits feedback once and does not learn unreviewed echoes", async t => {
  const { memory, dir } = await setup(t);
  const teacher = task("Which color was picked for Juniper Lantern?", "The approved color is vermilion.");
  await memory.learn(teacher);
  const prompt = "What color was picked for Juniper Lantern?";
  assert.equal(memory.recall(prompt, crypto.randomUUID()), undefined);
  assert.equal(memory.recall("Hi", ""), undefined);
  const hit = memory.recall(prompt, "");
  assert.match(hit.evidence, /vermilion/);
  const echo = task(prompt, "This should never teach the next answer", "Local Glimmer");
  memory.used(echo.id, hit);
  await memory.learn(echo);
  assert.doesNotMatch(memory.recall(prompt, "").evidence, /never teach/);
  const feedback = { type: "feedback", id: echo.id, rating: "approved" };
  await memory.action(feedback);
  assert.equal((await memory.action(feedback)).helpful, 1);
  await memory.action({ ...feedback, rating: "corrected", correction: "Use lilac." });
  assert.match(memory.recall(prompt, "").evidence, /lilac/);
  const { exportPath } = await memory.action({ type: "export" });
  const jsonl = await readFile(exportPath, "utf8");
  assert.equal(JSON.parse(jsonl).messages[1].content, "Use lilac.");
  assert.equal((await stat(exportPath)).mode & 0o777, 0o600);
  const reload = new LocalLearning(dir);
  await reload.loaded;
  assert.match(reload.recall(prompt, "").evidence, /lilac/);
  await reload.forgetThread(echo.thread);
  assert.match(reload.recall(prompt, "").evidence, /vermilion/);
  await reload.action({ type: "forget" });
  assert.equal(reload.recall(prompt, ""), undefined);
  await reload.close();
});

test("vault opt-in, replacement, privacy and local-only history", async t => {
  const { memory, dir } = await setup(t);
  await writeFile(join(dir, "Juniper Lantern.md"), "The Juniper Lantern program uses ultramarine blue.");
  await memory.action({ type: "chooseVault" }, async () => dir);
  while ((await memory.action()).scanning) await new Promise(resolve => setTimeout(resolve, 5));
  assert.match(memory.recall("Juniper Lantern", "").evidence, /ultramarine/);
  await memory.action({ type: "vault", enabled: false });
  assert.equal(memory.recall("Juniper Lantern", ""), undefined);
  await memory.learn(task("Juniper Lantern", "password = do-not-save"));
  await memory.action({ type: "enabled", enabled: false });
  await memory.learn(task("Juniper Lantern", "A paused answer"));
  assert.equal((await memory.action()).lessons, 0);
  const turns = [{ prompt: "Previous", response: "Hidden", learning: ["secret label"], status: "answered" }];
  assert.deepEqual(transcript({ turns }, "Follow-up"), [{ role: "user", content: "Follow-up" }]);
  assert.equal(transcript({ turns }, "Follow-up", true)[1].localOnly, true);
});

test("daily strategy selection uses fresh, pre-feedback scores once and allows rollback", async t => {
  const { memory } = await setup(t);
  for (let i = 0; i < 6; i++) {
    const prompt = "Juniper" + i + " lantern";
    await memory.learn(task(prompt + " instruction set", "Choose the correct hue."));
    const hit = memory.recall(prompt, "");
    const child = task(prompt, "A mistaken answer.", "Glimmer");
    memory.used(child.id, hit);
    await memory.learn(child);
    await memory.action({ type: "feedback", id: child.id, rating: "rejected" });
    assert.equal(memory.recall(prompt, ""), undefined);
  }
  const changed = await memory.action({ type: "evaluate" });
  assert.equal(changed.policy, "Selective");
  assert.equal(changed.canRollback, true);
  assert.equal((await memory.action({ type: "rollback" })).policy, "Balanced");
  assert.match((await memory.action({ type: "evaluate" })).lastEvaluation, /0\/6/);
});
