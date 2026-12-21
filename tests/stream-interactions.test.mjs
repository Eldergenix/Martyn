import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const bundle = await build({ stdin: { resolveDir: process.cwd(), loader: "ts", contents: [
  "source/electron-main/nullwright/interaction.ts", "source/shared/activity.ts",
  "source/electron-main/nullwright/replyStream.ts",
].map(file => 'export * from "./' + file + '";').join("\n") }, platform: "node", bundle: true, write: false, format: "esm" });
const { Interactions, promptTools, approveInChat, withActor, applyActivity, settleActivity, codexStream } =
  await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));

const question = { questions: [
  { question: "Colors?", options: [{ label: "Blue" }, { label: "Red" }], multiSelect: true },
  { question: "Other notes?", options: [] },
] };
const approval = { message: "Run?", detail: "one test", label: "Run" };
const turn = () => new Promise(resolve => setImmediate(resolve));

test("parallel workers wait in order, one-shot answers cannot cross turns or grant absent scopes", async () => {
  let rows = [];
  const queue = new Interactions();
  await queue.run("a", event => { rows = applyActivity(rows, event); }, async () => {
    const input = withActor("Worker", () => promptTools().call("ask_user_question", question));
    const confirm = approveInChat(approval, "");
    await turn();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].request.actor, "Worker");
    const id = rows[0].id;
    assert.throws(() => queue.answer("b", id, { action: "dismiss" }));
    assert.throws(() => queue.answer("a", id, { action: "once" }));
    queue.answer("a", id, { action: "answer", answers: [["Red", "Blue"], []] });
    assert.throws(() => queue.answer("a", id, { action: "dismiss" }));
    const result = JSON.parse(await input);
    assert.equal(result[1].skipped, true);
    assert.deepEqual(result[0].answers, ["Red", "Blue"]);
    await turn();
    assert.equal(rows[1].request.kind, "approval");
    for (const action of ["session", "always"]) assert.throws(() => queue.answer("a", rows[1].id, { action }));
    queue.answer("a", rows[1].id, { action: "deny" });
    assert.equal(await confirm, "deny");
  });
  assert.deepEqual(rows.map(row => row.outcome), ["answered", "denied"]);
  assert.ok(settleActivity(rows).every(row => !row.request));
});

test("stopping a turn cancels current and queued prompts and rejects a late approval", async () => {
  let rows = [];
  const queue = new Interactions();
  await queue.run("a", event => { rows = applyActivity(rows, event); }, async () => {
    const current = approveInChat(approval, "");
    const next = approveInChat(approval, "");
    await turn();
    queue.cancel("a");
    assert.deepEqual(await Promise.all([current, next]), ["deny", "deny"]);
    assert.throws(() => queue.answer("a", rows[0].id, { action: "once" }));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].outcome, "stopped");
    assert.equal(rows[0].request, undefined);
  });
});

test("Codex separates public messages, suppresses repeats and requires a completed turn", () => {
  const shown = [];
  const stream = codexStream(value => shown.push(value), { thinking: () => {}, boundary: () => shown.push("|") });
  for (const [id, type, text] of [["1","reasoning","private"], ["2","agent_message","checking"],
    ["2","agent_message","checking"], ["3","agent_message","done"]])
    stream.line(JSON.stringify({ type: "item.completed", item: { id, type, text } }));
  assert.deepEqual(shown, ["checking", "|", "done"]);
  assert.equal(stream.final(), undefined);
  stream.line('{"type":"turn.completed"}');
  assert.equal(stream.final(), "done");
});
