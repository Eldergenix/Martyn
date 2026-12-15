import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { build } from "esbuild";

let directory, settings, models, secrets, store, runtime;
before(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "praxa-provider-settings-"));
  await build({ entryPoints: { settings: "source/shared/node/inference-provider-settings.ts", models: "source/shared/inference-provider-models.ts", secrets: "source/shared/node/inference-provider-secrets.ts", store: "source/shared/node/settings/sand-settings-store.ts" }, outdir: directory, outExtension: { ".js": ".mjs" }, bundle: true, platform: "node", format: "esm" });
  [settings, models, secrets, store] = await Promise.all(["settings", "models", "secrets", "store"].map(name => import(pathToFileURL(path.join(directory, `${name}.mjs`)).href)));
  const runtimeFile = path.join(directory, "runtime.cjs");
  await build({ stdin: { contents: 'export { configuredOpenAIModel, createProviderPromptSession, runRoutedProviderText } from "./source/host/extensions/inference/provider-session.ts"; export { createMainEdgeHandlers } from "./source/electron-main/main-edge.ts";', resolveDir: process.cwd(), loader: "ts" }, outfile: runtimeFile, bundle: true, platform: "node", format: "cjs", logLevel: "silent" });
  runtime = createRequire(import.meta.url)(runtimeFile);
});
after(async () => { await rm(directory, { recursive: true, force: true }); });

test("explicit provider model preferences override environment without changing the CLI configuration", async () => {
  const codexHome = path.join(directory, "codex");
  await mkdir(codexHome);
  const config = 'model = "local-model"\nmodel_reasoning_effort = "high"\n';
  await writeFile(path.join(codexHome, "config.toml"), config);
  const env = { CODEX_HOME: codexHome, SAND_OPENAI_MODEL: "env-openai" };
  assert.deepEqual(settings.resolveInferenceModel("codex", {}, env), { model: "local-model", source: "local-config" });
  assert.deepEqual(settings.resolveInferenceModel("codex", { codex: "chosen-model" }, env), { model: "chosen-model", source: "settings" });
  assert.deepEqual(settings.resolveInferenceModel("openai", {}, env), { model: "gpt-6-luna", source: "managed" });
  assert.deepEqual(settings.resolveInferenceModel("openai", { openai: "chosen-openai" }, env), { model: "gpt-6-luna", source: "managed" });
  assert.deepEqual(settings.resolveInferenceModel("claude-code", {}, env), { model: null, source: "default" });
  assert.equal(await readFile(path.join(codexHome, "config.toml"), "utf8"), config);
});

test("provider models survive persistence while malformed IDs and unsupported fields cannot enter requests", () => {
  const location = path.join(directory, "preferences.json");
  const preferences = new store.SandSettingsStore(location);
  preferences.setInferenceProviderModels({ openai: "gpt-example", openrouter: "vendor/model:free", codex: "bad\nmodel", "claude-code": "sonnet", cursor: "ignored" });
  assert.deepEqual(new store.SandSettingsStore(location).getInferenceProviderModels(), { openrouter: "vendor/model:free", "claude-code": "sonnet" });
  preferences.setInferenceProviderModels({});
  assert.deepEqual(preferences.getInferenceProviderModels(), {});
  assert.equal(models.isInferenceModelId("x".repeat(201)), false);
});

test("legacy OpenAI overrides are ignored and direct model-changing RPC calls are rejected", async () => {
  const location = path.join(directory, "legacy-preferences.json");
  await writeFile(location, JSON.stringify({ version: 1, inferenceProvider: "openai", inferenceProviderModels: { openai: "legacy-model", codex: "codex-choice" } }));
  const preferences = new store.SandSettingsStore(location);
  assert.deepEqual(preferences.getInferenceProviderModels(), { codex: "codex-choice" });
  let synced = false;
  const handlers = runtime.createMainEdgeHandlers({ settingsStore: preferences, syncHostSettingsToBox: async () => { synced = true; } });
  await assert.rejects(handlers.setInferenceRouter({ provider: "openai", model: "other-model" }), /OpenAI uses gpt-6-luna/);
  assert.equal(synced, false);
  assert.deepEqual(preferences.getInferenceProviderModels(), { codex: "codex-choice" });
});

test("OpenAI chat, computer continuations, and host sessions all send the managed model", async () => {
  const dataDir = path.join(directory, "runtime-data");
  await mkdir(dataDir);
  await writeFile(path.join(dataDir, "settings.json"), JSON.stringify({ version: 1, inferenceProviderModels: { openai: "legacy-model" } }));
  const previousEnv = Object.fromEntries(["SAND_DATA_ROOT", "SAND_OPENAI_MODEL", "OPENAI_API_KEY", "PRAXA_ENV_FILE"].map(key => [key, process.env[key]]));
  const previousFetch = globalThis.fetch;
  const requests = [];
  let captures = 0;
  try {
    Object.assign(process.env, { SAND_DATA_ROOT: dataDir, SAND_OPENAI_MODEL: "env-override", OPENAI_API_KEY: "test-only-key" });
    delete process.env.PRAXA_ENV_FILE;
    globalThis.fetch = async (url, init) => {
      assert.equal(String(url), "https://api.openai.com/v1/responses");
      requests.push(JSON.parse(init.body));
      const output = requests.length === 1 ? [{ type: "computer_call", call_id: "capture-1", actions: [{ type: "screenshot" }] }] : [{ type: "message", role: "assistant", content: [] }];
      const events = [...(requests.length === 1 ? [] : [{ type: "response.output_text.delta", delta: "OK" }]), { type: "response.completed", response: { id: `response-${requests.length}`, output } }];
      return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
    };
    const answer = await runtime.runRoutedProviderText("openai", [{ role: "user", content: "Inspect the screen." }], { computer: async () => {
      captures += 1;
      return { imageUrl: "data:image/png;base64,iVBORw0KGgo=" };
    } });
    assert.equal(answer, "OK");
    assert.equal(captures, 1);
    const session = runtime.createProviderPromptSession("openai");
    assert.equal(session.getModelId(), "gpt-6-luna");
    const response = session.getExecutor([{ role: "user", content: "Hello" }]).stream(null, "host-turn");
    for await (const _event of response.fullStream) {}
    assert.equal((await response.response).modelId, "gpt-6-luna");
    assert.deepEqual(requests.map(request => request.model), ["gpt-6-luna", "gpt-6-luna", "gpt-6-luna"]);
    assert.equal(requests[1].input.at(-1).type, "computer_call_output");
  } finally {
    globalThis.fetch = previousFetch;
    for (const [key, value] of Object.entries(previousEnv)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
});

test("trusted key synchronization replaces keys and removal cannot restore a stale persisted key", () => {
  const stale = () => ({ OPENAI_API_KEY: "old-key" });
  assert.equal(secrets.inferenceProviderSecret("OPENAI_API_KEY", stale), "old-key");
  secrets.setInferenceProviderSecrets({ OPENAI_API_KEY: " new-key ", UNRELATED_SECRET: "not retained" });
  assert.equal(secrets.inferenceProviderSecret("OPENAI_API_KEY", stale), "new-key");
  secrets.setInferenceProviderSecrets({});
  assert.equal(secrets.inferenceProviderSecret("OPENAI_API_KEY", stale), undefined);
});
