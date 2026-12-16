import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { contextLimit, turnLimit } from "../source/shared/nullwright.ts";

const bundle = await build({
  entryPoints: ["frontend/src/bounty/chat/council.ts"], bundle: true, write: false, format: "esm",
});
const { runCouncil } = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
const models = [
  { id: "claude:default", provider: "claude", label: "Default" },
  { id: "codex:default", provider: "codex", label: "Default" },
];
const question = [{ role: "user", content: "Suggest a title for the annual review." }];

test("council keeps opinions independent, blinds reviews and gives both rankings to the chair", async () => {
  const replies = ["A New Year", "Our Year in Review", "B > A. More specific.", "A > B. Shorter.", "Our Year"];
  const calls = [];
  const result = await runCouncil(models, question, "Concise", async (id, lines, notes) => {
    calls.push({ id, lines, notes });
    return replies[calls.length - 1];
  }, () => {});
  assert.deepEqual(calls.map(c => c.id), [models[0].id, models[1].id, models[0].id, models[1].id, models[0].id]);
  assert.ok(calls.every(c => c.notes === "Concise"));
  assert.deepEqual(calls.slice(0, 2).map(c => c.lines), [question, question]);
  for (const review of calls.slice(2, 4)) {
    const input = JSON.stringify(review.lines);
    assert.doesNotMatch(input, /claude|codex|more specific|shorter/i);
    assert.ok(input.includes(replies[0]) && input.includes(replies[1]));
  }
  const synthesis = JSON.stringify(calls.at(-1).lines);
  for (const text of replies.slice(0, 4)) assert.ok(synthesis.includes(text));
  assert.equal(result.response, replies[4]);
  assert.deepEqual(result.records.map(r => r.text), replies.slice(0, 4));
});

test("long peer outputs fit the bridge alongside a full-length question, even with escaping", async () => {
  const members = [...models,
    { id: "openrouter:one", provider: "openrouter", label: "One" },
    { id: "huggingface:two", provider: "huggingface", label: "Two" },
  ];
  const messages = Array.from({ length: 59 }, (_, i) =>
    ({ role: i % 2 ? "assistant" : "user", content: i === 58 ? "Q".repeat(turnLimit) : "history" }));
  let call = 0;
  const { records } = await runCouncil(members, messages, "", async (_, lines) => {
    call++;
    assert.ok(lines.length <= 60);
    assert.ok(lines.reduce((n, line) => n + line.content.length, 0) <= contextLimit);
    assert.ok(lines.some(line => line.content === messages.at(-1).content));
    assert.ok(lines.every((line, i) => line.role === (i % 2 ? "assistant" : "user")));
    if (call > 4) {
      const input = lines.at(-2).content;
      for (let i = 1; i <= (call === 9 ? 8 : 4); i++) assert.ok(input.includes("result-" + i));
    }
    return "result-" + call + "\u0001".repeat(16000);
  }, () => {});
  assert.equal(call, 9);
  assert.ok(records.every(r => r.text.length > 16000));
});

test("invalid selection sends nothing and interruption stops subsequent council calls", async () => {
  let calls = 0;
  async function request() {
    if (++calls === 3) throw new Error("Stopped by user.");
    return "Answer";
  }
  await assert.rejects(runCouncil([models[0], models[0]], question, "", request, () => {}), /different chat models/);
  assert.equal(calls, 0);
  await assert.rejects(runCouncil(models, question, "", request, () => {}), /Review.*Claude Code.*Stopped by user/);
  assert.equal(calls, 3);
});
