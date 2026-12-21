import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const bundle = await build({
  entryPoints: ["frontend/src/bounty/projects/projectRuntime.ts"],
  platform: "node", bundle: true, write: false, format: "esm",
});
const { projectTranscript, compactionPrompt, projectChannel } = await import("data:text/javascript;base64," +
  Buffer.from(bundle.outputFiles[0].contents).toString("base64"));

test("summary and latest request survive a provider switch and further compaction in an 8K worker", () => {
  const turns = [
    { status: "answered", prompt: "old instruction", response: "obsolete", checklist: [{ text: "old task", done: true }] },
    { status: "answered", prompt: "/compact focus", response: "Fruit count was 5.", compact: true },
    { status: "answered", prompt: "private", response: "local-only", learning: ["local memory"] },
    { status: "failed", prompt: "/compact", detail: "incomplete", compact: true },
  ];
  const request = "Return only FIG in uppercase. Use no tools.";
  for (const round of [0, 1]) {
    if (round) for (let i = 0; i < 40; i++)
      turns.push({ status: "answered", prompt: "Question " + i, response: "A".repeat(900) });
    const { messages, compacted } = projectTranscript({ turns }, request, 8192);
    assert.deepEqual(messages.at(-1), { role: "user", content: request });
    assert.equal(messages.length % 2, 1);
    assert.match(messages[1].content, /Fruit count was 5/);
    assert.doesNotMatch(JSON.stringify(messages), /obsolete|old instruction|local-only|\/compact/);
    assert.equal(compacted > 0, round === 1);
    assert.doesNotMatch(compactionPrompt({ turns }, "Keep the count"), /old task/);
  }
});

test("new project workers respect model and effort overrides while follow-ups keep their thread route", async () => {
  const project = { id: "p", name: "Research", modelId: "default" };
  const thread = { id: "p", coordinator: true, modelId: "selected", effort: "high" };
  const workers = [];
  const channel = projectChannel({
    project, thread, current: () => ({ status: "pending" }), patch() {},
    threads: () => workers,
    delegate: async worker => {
      workers.push({ ...worker });
      return "Done";
    },
  });
  const args = { title: "Notes", prompt: "Summarize the notes" };
  await channel.call("start_thread_session", args);
  project.threadModelId = "other";
  await channel.call("start_thread_session", args);
  project.threadEffort = "medium";
  await channel.call("start_thread_session", args);
  await channel.call("message_thread", { thread_id: workers[0].id, prompt: "Continue" });
  assert.deepEqual(workers.map(w => [w.modelId, w.effort]), [
    ["selected", "high"], ["other", ""], ["other", "medium"], ["selected", "high"],
  ]);
});
