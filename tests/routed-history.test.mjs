import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

let temporary, module;
before(async () => {
  temporary = await mkdtemp(path.join(os.tmpdir(), "grok-routed-history-"));
  const outfile = path.join(temporary, "router.mjs");
  await build({ entryPoints: [fileURLToPath(new URL("../source/node-agent-coordinator/inference-router.ts", import.meta.url))], outfile, bundle: true, platform: "node", format: "esm", target: "node22" });
  module = await import(pathToFileURL(outfile).href);
});
after(async () => { await rm(temporary, { recursive: true, force: true }); });

async function waitFor(predicate) {
  const deadline = Date.now() + 3_000;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("Conversation did not settle");
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

const legacy = [
  { kind: "message", id: "t0u", role: "user", content: "Our project is named Orion", timestampMs: 1 },
  { kind: "send-message", id: "t0s0", message: { type: "text", content: "I will use Orion." }, timestampMs: 2 },
];

test("an old native conversation continues with its history after routed sends and a restart", async () => {
  const dataDir = await mkdtemp(path.join(temporary, "continue-"));
  await writeFile(path.join(dataDir, "settings.json"), JSON.stringify({ version: 1, inferenceProvider: "openrouter" }));
  const calls = [];
  const options = {
    dataDir, postEvent() {},
    dispatchRemote: async method => {
      if (method === "listAgents") return [{ id: "a", name: "Ada" }];
      if (["getAgentTranscriptTail", "openAgentTail"].includes(method)) return { entries: legacy };
      if (method === "listRoutedMcpTools") return [];
      throw new Error(`Unexpected ${method}`);
    },
    runProvider: async (_provider, messages) => { calls.push(messages); return `Orion reply ${calls.length}`; },
  };
  let router = module.createCoordinatorInferenceRouter(options);
  try {
    await router.dispatch("sendPrompt", { agentId: "a", prompt: "Continue our project", clientNonce: "first" });
    await waitFor(() => calls.length === 1 && !router.isAgentBusy("a"));
    assert.deepEqual(calls[0].map(message => message.content), ["Our project is named Orion", "I will use Orion.", "Continue our project"]);
    router.dispose();
    router = module.createCoordinatorInferenceRouter(options);
    await router.dispatch("sendPrompt", { agentId: "a", prompt: "What did we decide?", clientNonce: "follow-up" });
    await waitFor(() => calls.length === 2 && !router.isAgentBusy("a"));
    assert.deepEqual(calls[1].map(message => message.content), ["Our project is named Orion", "I will use Orion.", "Continue our project", "Orion reply 1", "What did we decide?"]);
    const snapshot = await router.projectTranscriptEvent({ type: "snapshot", activeAgentId: "a", entries: legacy });
    assert.deepEqual(snapshot.entries.map(entry => entry.id), ["t0u", "t0s0", "t1u", "t1s0", "t2u", "t2s0"]);
    const reopened = (await router.dispatch("openAgentTail", { id: "a", limit: 200 })).value;
    assert.deepEqual(reopened.entries, snapshot.entries);
  } finally { router.dispose(); }
});

test("a native activation snapshot retains the reply that is currently streaming", async () => {
  const dataDir = await mkdtemp(path.join(temporary, "snapshot-"));
  let finish, started = false;
  const router = module.createCoordinatorInferenceRouter({
    dataDir, postEvent() {},
    dispatchRemote: async method => {
      if (method === "listAgents") return [{ id: "a", name: "Ada" }];
      if (["getAgentTranscriptTail", "openAgentTail"].includes(method)) return { entries: legacy };
      if (method === "listRoutedMcpTools") return [];
      throw new Error(`Unexpected ${method}`);
    },
    runProvider: async (_provider, _messages, options) => {
      options.onTextDelta("Working", "Working on Orion");
      started = true;
      return new Promise(resolve => { finish = resolve; });
    },
  });
  try {
    await router.dispatch("sendPrompt", { agentId: "a", prompt: "Continue", clientNonce: "stream" });
    await waitFor(() => started);
    const snapshot = await router.projectTranscriptEvent({ type: "snapshot", activeAgentId: "a", entries: legacy });
    assert.equal(snapshot.entries.at(-1).message.content, "Working on Orion");
    assert.equal(snapshot.entries.at(-1).streaming, true);
    const reopened = (await router.dispatch("openAgentTail", { id: "a", limit: 200 })).value;
    assert.equal(reopened.entries.at(-1).message.content, "Working on Orion");
    assert.equal(reopened.entries.at(-1).streaming, true);
    finish("Orion complete");
    await waitFor(() => !router.isAgentBusy("a"));
    const complete = await router.projectTranscriptEvent({ type: "snapshot", activeAgentId: "a", entries: legacy });
    assert.equal(complete.entries.at(-1).message.content, "Orion complete");
    assert.equal(complete.entries.at(-1).streaming, false);
  } finally { finish?.("Finished"); router.dispose(); }
});

test("older pages preserve the native boundary and never repeat routed entries", async () => {
  const dataDir = await mkdtemp(path.join(temporary, "pages-"));
  const local = Array.from({ length: 8 }, (_, index) => ({ provider: "openai", role: "user", content: `Local ${index}`, id: `t${index + 1}u`, timestampMs: index + 3 }));
  await writeFile(path.join(dataDir, "inference-router-transcript.json"), JSON.stringify({ schemaVersion: 2, agents: { a: local } }));
  const oldest = { kind: "message", id: "oldest", role: "user", content: "The original project", timestampMs: 0 };
  const nativeRequests = [];
  const router = module.createCoordinatorInferenceRouter({
    dataDir, postEvent() {},
    dispatchRemote: async (_method, args) => {
      nativeRequests.push(args);
      return args.beforeSeq === 55 ? { entries: [oldest] } : { entries: legacy, nextBeforeSeq: 55 };
    },
  });
  try {
    let page = (await router.dispatch("openAgentTail", { id: "a", limit: 2 })).value;
    let entries = [...page.entries];
    while (page.nextBeforeSeq != null) {
      page = (await router.dispatch("getAgentTranscriptTail", { id: "a", limit: 2, beforeSeq: page.nextBeforeSeq })).value;
      entries = [...page.entries, ...entries];
    }
    assert.deepEqual(entries.map(entry => entry.id), [oldest, ...legacy, ...local].map(entry => entry.id));
    assert.equal(new Set(entries.map(entry => entry.id)).size, entries.length);
    assert.deepEqual(nativeRequests, [{ id: "a", limit: 2 }, { id: "a", limit: 2, beforeSeq: 55 }]);
  } finally { router.dispose(); }
});

test("sending beyond 200 stored messages retains the complete conversation archive", async () => {
  const dataDir = await mkdtemp(path.join(temporary, "archive-"));
  const local = Array.from({ length: 205 }, (_, index) => ({ provider: "openai", role: "user", content: `Message ${index}`, id: `t${index}u`, timestampMs: index }));
  await writeFile(path.join(dataDir, "inference-router-transcript.json"), JSON.stringify({ schemaVersion: 2, agents: { a: local } }));
  let contextSize;
  const router = module.createCoordinatorInferenceRouter({
    dataDir, postEvent() {},
    dispatchRemote: async method => {
      if (method === "listAgents") return [{ id: "a", name: "Ada" }];
      if (method === "getAgentTranscriptTail") return { entries: [] };
      if (method === "listRoutedMcpTools") return [];
      throw new Error(`Unexpected ${method}`);
    },
    runProvider: async (_provider, messages) => { contextSize = messages.length; return "Continued"; },
  });
  try {
    await router.dispatch("sendPrompt", { agentId: "a", prompt: "Next", clientNonce: "long-history" });
    await waitFor(() => contextSize != null && !router.isAgentBusy("a"));
    const saved = JSON.parse(await readFile(path.join(dataDir, "inference-router-transcript.json"), "utf8"));
    assert.equal(saved.agents.a.length, 207);
    assert.equal(saved.agents.a[0].content, "Message 0");
    assert.equal(saved.agents.a.at(-1).content, "Continued");
    assert.equal(contextSize, 200);
  } finally { router.dispose(); }
});
