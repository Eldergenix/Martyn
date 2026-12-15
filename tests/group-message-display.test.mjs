import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { build } from "esbuild";

let directory, display, model, summary, routerModule;
before(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "praxa-group-display-"));
  await build({
    entryPoints: {
      display: "source/shared/group-message-display.ts",
      model: "frontend/src/production/model.ts",
      summary: "source/host/extensions/session/session-projection.ts",
      router: "source/node-agent-coordinator/inference-router.ts",
    },
    outdir: directory, outExtension: { ".js": ".mjs" }, bundle: true, format: "esm", platform: "node",
  });
  [display, model, summary, routerModule] = await Promise.all(["display", "model", "summary", "router"].map(name => import(pathToFileURL(path.join(directory, `${name}.mjs`)).href)));
});
after(async () => { await rm(directory, { recursive: true, force: true }); });

const label = "[Group speaker: Ada; bot id: ada]";
const assistant = content => ({ kind: "send-message", id: "a1", author: { id: "ada", name: "Ada" }, message: { type: "text", content }, timestampMs: 1 });

test("assistant metadata is clean in old messages, copies and previews while user and quoted text stay literal", () => {
  const raw = assistant(`${label}\n[Group chat: "Team" - with Bea]\nReady.`);
  const projected = model.projectTranscriptEntry(raw, 0, "Team", "room");
  assert.equal(projected.text, "Ready.");
  assert.equal(projected.sendMessageText.message.content, "Ready.");
  assert.equal(projected.authorId, "ada");
  assert.deepEqual(summary.getLastEntryFromTranscript([raw]), { kind: "text", text: "Ready." });
  assert.deepEqual(summary.getLastMessageFromTranscript([raw]), { id: "a1", preview: "Ready." });
  const user = { kind: "message", id: "u1", role: "user", content: `${label}\nPlease fix this label.`, timestampMs: 2 };
  assert.equal(model.projectTranscriptEntry(user, 0, "Team").text, user.content);
  assert.equal(summary.getLastEntryFromTranscript([raw, user]).text, user.content);
  for (const text of [`Use ${label} for history.`, `\`${label}\``, `> ${label}\nA quote.`, `\`\`\`text\n${label}\n\`\`\``, `    ${label}\nAn indented example.`, `${label} is an internal label.`]) {
    assert.equal(model.projectTranscriptEntry(assistant(text), 0, "Team").text, text);
  }
  assert.equal(display.groupMessageDisplayText('[SAND_HIDDEN_PROMPT][Group chat: "Team"]\nReady.'), "Ready.");
  assert.equal(display.groupMessageDisplayText("[SAND_HIDDEN_PROMPT]\nAn unrelated literal."), "[SAND_HIDDEN_PROMPT]\nAn unrelated literal.");
});

test("partial metadata is buffered only during streaming and within a bounded prefix", () => {
  for (let end = 1; end <= label.length; end += 1) {
    const content = label.slice(0, end);
    const projected = model.projectTranscriptEntry({ ...assistant(content), streaming: true }, 0, "Team");
    assert.equal(projected.text, "", `prefix ${content}`);
  }
  assert.equal(display.groupMessageDisplayText(`${label}\nReady`, true), "Ready");
  assert.equal(display.groupMessageDisplayText("[Group speaker: interrupted"), "[Group speaker: interrupted");
  assert.equal(display.groupMessageDisplayText("[Group therapy]", true), "[Group therapy]");
  const long = `[Group speaker: ${"a".repeat(520)}`;
  assert.equal(display.groupMessageDisplayText(long, true), long);
});

test("routed groups retain one internal speaker label but stream, save and reopen only visible replies", async () => {
  const dataDir = await mkdtemp(path.join(directory, "router-data-"));
  await writeFile(path.join(dataDir, "settings.json"), JSON.stringify({ version: 1, inferenceProvider: "openrouter" }));
  const messages = [], events = [];
  const router = routerModule.createCoordinatorInferenceRouter({
    dataDir,
    postEvent: (family, event) => { if (family === "transcript") events.push(event); },
    dispatchRemote: async method => {
      if (method === "listAgents") return [{ id: "ada", name: "Ada" }, { id: "bea", name: "Bea" }, { id: "room", name: "Team", isGroup: true, memberIds: ["ada", "bea"] }];
      if (method === "getAgentTranscriptTail") return { entries: [] };
      if (method === "listRoutedMcpTools") return [];
      throw new Error(`Unexpected method ${method}`);
    },
    runProvider: async (_provider, history, options) => {
      messages.push(history);
      const name = options.instructions.includes("Your name is Ada") ? "Ada" : "Bea";
      const prefix = `[Group speaker: ${name}; bot id: ${name.toLowerCase()}]`;
      const body = options.instructions.includes("This is a follow-up") ? "(pass)" : `${name} is ready.`;
      for (const content of ["[Group spe", prefix, `${prefix}\n${body}`]) options.onTextDelta(content, content);
      return `${prefix}\n${body}`;
    },
  });
  try {
    await router.dispatch("sendPrompt", { agentId: "room", prompt: "Review", clientNonce: "clean-group" });
    const deadline = Date.now() + 3_000;
    while (router.isAgentBusy("room")) {
      assert.ok(Date.now() < deadline, "Group turn should finish");
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    const visible = events.filter(event => event.entry.kind === "send-message");
    assert.ok(visible.length > 0);
    assert.ok(visible.every(event => !event.entry.message.content.includes("[Group")));
    const saved = JSON.parse(await readFile(path.join(dataDir, "inference-router-transcript.json"), "utf8"));
    assert.deepEqual(saved.agents.room.filter(entry => entry.role === "assistant").map(entry => entry.content), ["Ada is ready.", "Bea is ready."]);
    assert.equal(messages[1].at(-1).content, `${label}\nAda is ready.`);
    const reopened = (await router.dispatch("getAgentTranscriptTail", { id: "room" })).value.entries;
    assert.deepEqual(reopened.filter(entry => entry.kind === "send-message").map(entry => entry.message.content), ["Ada is ready.", "Bea is ready."]);
    const old = { provider: "openrouter", role: "assistant", content: `${label}\nOld reply.`, author: { id: "ada", name: "Ada" }, id: "old", timestampMs: 1 };
    assert.equal(routerModule.projectInferenceRouterTranscriptEntry(old).message.content, "Old reply.");
  } finally { router.dispose(); }
});
