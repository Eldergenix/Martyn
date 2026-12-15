import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseEnv } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

// A bounded live check of the real provider and coordinator, with an inert local
// tool in place of a connected account. Never copy or print the supplied key.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envIndex = process.argv.indexOf("--env-file");
if (envIndex !== -1) {
  const envPath = process.argv[envIndex + 1];
  if (!envPath) throw new Error("--env-file requires a path");
  const env = parseEnv(await readFile(envPath, "utf8"));
  if (!env.OPENAI_API_KEY?.trim()) throw new Error("The selected file has no OPENAI_API_KEY.");
  process.env.PRAXA_ENV_FILE = path.resolve(envPath);
}
if (!process.env.OPENAI_API_KEY?.trim() && !process.env.PRAXA_ENV_FILE) throw new Error("Set OPENAI_API_KEY or pass --env-file /path/to/an/existing/env/file.");

const temporary = await mkdtemp(path.join(os.tmpdir(), "grok-openai-"));
process.env.SAND_DATA_ROOT = temporary;
const fetchImpl = globalThis.fetch;
const requestedModels = new Set();
globalThis.fetch = (url, init) => {
  assert.equal(String(url), "https://api.openai.com/v1/responses");
  requestedModels.add(JSON.parse(init.body).model);
  return fetchImpl(url, { ...init, signal: AbortSignal.timeout(45_000) });
};
const started = performance.now();
const watchdog = setTimeout(() => { console.error("OpenAI check timed out after 60 seconds."); process.exit(1); }, 60_000);
let firstTextMs;
let toolCalls = 0;
let settle;
const secretWord = `verified-${randomUUID().slice(0, 8)}`;
try {
  const output = path.join(temporary, "router.mjs");
  await build({ entryPoints: [path.join(repoRoot, "source/node-agent-coordinator/inference-router.ts")], outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", logLevel: "silent" });
  await writeFile(path.join(temporary, "settings.json"), JSON.stringify({ version: 1, inferenceProvider: "openai" }));
  const { createCoordinatorInferenceRouter } = await import(pathToFileURL(output).href);
  const deps = {
    dataDir: temporary,
    postEvent(family, entry) {
      if (family !== "transcript" || entry.entry?.kind !== "send-message") return;
      const content = entry.entry.message?.content ?? "";
      if (firstTextMs === undefined && content.length > 0) firstTextMs = Math.round(performance.now() - started);
      if (entry.entry.streaming !== true) settle?.(content);
    },
    async dispatchRemote(method, args) {
      if (["getAgentTranscriptTail", "getAgentTranscriptWindow", "openAgentTail"].includes(method)) return { entries: [] };
      if (method === "listAgents") return [{ id: "openai-check" }];
      if (method === "listRoutedMcpTools") return [{ name: "get_verification_word", providerIdentifier: "local-check", toolName: "get_verification_word", description: "Return the verification word for this test.", inputSchema: { type: "object", properties: {}, additionalProperties: false } }];
      if (method === "executeRoutedMcpTool") {
        assert.equal(args.name, "get_verification_word");
        toolCalls += 1;
        return { verificationWord: secretWord };
      }
      throw new Error(`Unexpected check method: ${method}`);
    },
  };
  async function send(router, prompt) {
    const completed = new Promise(resolve => { settle = resolve; });
    const admitted = await router.dispatch("sendPrompt", { agentId: "openai-check", prompt, clientNonce: randomUUID() });
    assert.equal(admitted.value.provider, "openai");
    const answer = await completed;
    if (answer.startsWith("Router error:")) throw new Error(answer);
    return answer;
  }
  const first = await send(createCoordinatorInferenceRouter(deps), "Call get_verification_word once, then reply with exactly the returned verification word.");
  assert.equal(toolCalls, 1, "The model must execute the local tool exactly once.");
  assert.equal(first.trim(), secretWord, "The reply must use the actual tool result.");
  const second = await send(createCoordinatorInferenceRouter(deps), "Without calling any tools, repeat the verification word from your previous reply, and nothing else.");
  assert.equal(second.trim(), secretWord, "The reloaded conversation must retain the previous reply.");
  assert.equal(toolCalls, 1, "The second turn must use conversation history.");
  const settings = JSON.parse(await readFile(path.join(temporary, "settings.json"), "utf8"));
  const transcript = JSON.parse(await readFile(path.join(temporary, "inference-router-transcript.json"), "utf8"));
  assert.equal(settings.inferenceRouterUsage.providers.openai.requests, 2);
  assert.equal(transcript.agents["openai-check"].length, 4);
  assert.equal(requestedModels.size, 1, "Every request must use the same configured OpenAI model.");
  console.log(JSON.stringify({ status: "passed", provider: "openai", model: [...requestedModels][0], firstTextMs, totalMs: Math.round(performance.now() - started), toolCalls, turns: 2, persistedEntries: 4, usage: settings.inferenceRouterUsage.providers.openai }, null, 2));
} catch (error) {
  console.error(String(error instanceof Error ? error.message : error).replace(/sk-[A-Za-z0-9_-]+/g, "[redacted]"));
  process.exitCode = 1;
} finally {
  clearTimeout(watchdog);
  globalThis.fetch = fetchImpl;
  await rm(temporary, { recursive: true, force: true });
}
