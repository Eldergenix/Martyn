import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { build } from "esbuild";

async function load(entry) {
  const bundle = await build({ entryPoints: [entry], platform: "node", bundle: true, write: false, format: "esm" });
  return import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
}
const { Providers } = await load("source/electron-main/nullwright/providers.ts");
const { Obliterations } = await load("source/electron-main/nullwright/obliteratus.ts");
const { obliterationTarget } = await load("source/shared/nullwright.ts");

const vault = {
  isEncryptionAvailable: () => true,
  encryptString: value => Buffer.from("sealed:" + value),
  decryptString: buffer => buffer.toString().slice("sealed:".length),
};
async function folder(t) {
  const path = await mkdtemp(join(tmpdir(), "nw-obliteratus-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

const hinokiModels = { object: "list", data: [{
  id: "hinoki-offensive", object: "model", type: "model", name: "Hinoki Offensive One", context_window: 1048576,
  description: "A model for offensive security tasks",
  pricing: { currency: "usd", input_per_million_tokens: 0.8, output_per_million_tokens: 1.2 },
}] };

test("Hinoki loads its model with prices, and a developer key connects without being saved", async t => {
  const path = await folder(t);
  const seen = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    seen.push([url, options.headers.Authorization]);
    if (options.headers.Authorization !== "Bearer hnk_dev") return new Response("", { status: 401 });
    if (url === "https://inference.hinoki.security/v1/models") return Response.json(hinokiModels);
    if (url === "https://inference.hinoki.security/v1/chat/completions") {
      assert.equal(JSON.parse(options.body).model, "hinoki-offensive");
      return Response.json({ choices: [{ message: { content: "Hello there" }, finish_reason: "stop" }] });
    }
    return new Response("", { status: 404 });
  });

  const store = new Providers(path, vault, { hinoki: "hnk_dev" });
  const connection = await store.refresh("hinoki");
  assert.equal(connection.connected, true);
  assert.match(connection.detail, /Local test key · 1 model/);
  assert.deepEqual(connection.models.map(m => [m.id, m.label, m.inputPrice, m.outputPrice, m.context]),
    [["hinoki:hinoki-offensive", "Hinoki Offensive One", 0.8, 1.2, 1048576]]);
  const reply = await store.chat(crypto.randomUUID(), "hinoki:hinoki-offensive", [{ role: "user", content: "Hi" }], "");
  assert.equal(reply, "Hello there");
  await assert.rejects(readFile(join(path, "provider-keys.json")), { code: "ENOENT" });

  // Without the developer key, Hinoki is bring-your-own-key.
  const user = new Providers(path, vault);
  assert.equal((await user.refresh("hinoki")).connected, false);
  await assert.rejects(user.configure("hinoki", "wrong", ""), /Access denied/);
});

const catalog = [
  { id: "OBLITERATUS/Qwen3.6-27B-OBLITERATED", pipeline_tag: "text-generation", library_name: "transformers", tags: ["base_model:Qwen/Qwen3.6-27B"] },
  { id: "OBLITERATUS/Qwen4-35B-A3B-OBLITERATED-GGUF", pipeline_tag: "text-generation", library_name: "gguf", tags: [] },
  { id: "OBLITERATUS/Qwen3.8-27B-OBLITERATED", pipeline_tag: "text-generation", library_name: "mlx", tags: [] },
  { id: "OBLITERATUS/Kimi-K3-OBLITERATED-MXFP4-v1", pipeline_tag: "feature-extraction", tags: [] },
  { id: "OBLITERATUS/Hy4-OBLITERATED-BF16-v1", pipeline_tag: "image-text-to-text", tags: ["base_model:tencent/Hy4"] },
  { id: "someone/else", pipeline_tag: "text-generation", tags: [] },
];

test("Lysios lists OBLITERATUS chat checkpoints at the user's endpoint and narrows to served models", async t => {
  const path = await folder(t);
  let served = [];
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    if (String(url).startsWith("https://huggingface.co/api/models?author=OBLITERATUS")) return Response.json(catalog);
    if (url === "http://localhost:8000/v1/models") return Response.json({ data: served.map(id => ({ id })) });
    if (url === "https://endpoint.example/v1/models") {
      return options.headers.Authorization === "Bearer hf_user" ? Response.json({ data: [] }) : new Response("", { status: 401 });
    }
    if (url === "http://localhost:8000/v1/chat/completions") {
      assert.equal(JSON.parse(options.body).model, "OBLITERATUS/Qwen3.6-27B-OBLITERATED");
      assert.equal(options.headers.Authorization, undefined);
      return Response.json({ choices: [{ message: { content: "Local reply" } }] });
    }
    return new Response("", { status: 404 });
  });

  const store = new Providers(path, vault);
  await assert.rejects(store.configure("lysios", "", ""), /API base URL/);
  await assert.rejects(store.configure("lysios", "", "", { endpoint: "https://endpoint.example/v1" }), /API key/);
  await assert.rejects(store.configure("lysios", "bad", "", { endpoint: "https://endpoint.example/v1" }), /Access denied/);

  const remote = await store.configure("lysios", "hf_user", "", { endpoint: "https://endpoint.example/v1" });
  assert.deepEqual(remote.models.map(m => m.modelId),
    ["OBLITERATUS/Hy4-OBLITERATED-BF16-v1", "OBLITERATUS/Qwen3.6-27B-OBLITERATED"]);
  assert.ok(remote.models.every(m => m.provider === "lysios" && m.obliterated === true));
  assert.deepEqual(remote.models[0].features, ["Vision"]);
  assert.ok(!JSON.stringify(remote).includes("hf_user"));
  await store.disconnect("lysios");

  served = ["OBLITERATUS/Qwen3.6-27B-OBLITERATED", "unrelated"];
  const local = await store.configure("lysios", "", "", { endpoint: "http://localhost:8000/v1" });
  assert.deepEqual(local.models.map(m => m.id), ["lysios:OBLITERATUS/Qwen3.6-27B-OBLITERATED"]);
  assert.equal(await store.chat(crypto.randomUUID(), local.models[0].id, [{ role: "user", content: "Hi" }], ""), "Local reply");
  await assert.rejects(store.configure("lysios", "", "", { endpoint: "http://localhost:8000/v1", modelIds: ["someone/else"] }), /OBLITERATUS model IDs/);
});

test("only routed Hugging Face open weights are OBLITERATUS targets", () => {
  assert.equal(obliterationTarget({ provider: "huggingface", modelId: "meta-llama/Llama-3.1-8B-Instruct", source: "router" }), "meta-llama/Llama-3.1-8B-Instruct");
  assert.equal(obliterationTarget({ provider: "huggingface", modelId: "org/model", source: "dedicated" }), undefined);
  assert.equal(obliterationTarget({ provider: "openrouter", modelId: "meta-llama/llama-3.1-8b-instruct" }), undefined);
  assert.equal(obliterationTarget({ provider: "huggingface", modelId: "--flag/x" }), undefined);
});

// A scripted stand-in for the OBLITERATUS CLI.
function fakeSpawn(script, calls) {
  return (command, args, options) => {
    calls.push({ command, args, env: options.env });
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => { child.killed = true; setImmediate(() => child.emit("close", null)); return true; };
    setImmediate(async () => {
      const step = await script(args, child);
      if (step === "hang") return;
      if (step === "missing") return child.emit("error", Object.assign(new Error("spawn"), { code: "ENOENT" }));
      if (step.output) child.stderr.write(step.output);
      child.emit("close", step.code);
    });
    return child;
  };
}
function settle(runs, repo) {
  return new Promise(resolve => {
    const check = () => {
      const run = runs.list().find(item => item.repo === repo);
      if (run && run.status !== "running") resolve(run); else setTimeout(check, 5);
    };
    check();
  });
}

test("a run succeeds only after the checkpoint is saved and verified", async t => {
  const path = await folder(t);
  const calls = [];
  const events = [];
  const runs = new Obliterations({
    folder: path, emit: run => events.push(run.status), token: async () => "hf_token",
    spawn: fakeSpawn(async args => {
      if (args[0] === "obliterate") {
        const output = args[args.indexOf("--output-dir") + 1];
        await mkdir(output, { recursive: true });
        await writeFile(join(output, "abliteration_metadata.json"), "{}");
        return { code: 0 };
      }
      return { code: 0 };
    }, calls),
  });
  const started = runs.start("Qwen/Qwen3-4B");
  assert.equal(started.status, "running");
  assert.throws(() => runs.start("Qwen/Qwen3-4B"), /already running/);
  const done = await settle(runs, "Qwen/Qwen3-4B");
  assert.equal(done.status, "succeeded");
  assert.deepEqual(calls.map(call => call.args[0]), ["obliterate", "verify-checkpoint"]);
  assert.deepEqual(calls[0].args.slice(0, 4), ["obliterate", "Qwen/Qwen3-4B", "--method", "advanced"]);
  assert.ok(calls[0].args.includes("--record-reference"));
  assert.ok(!calls[0].args.includes("--contribute"));
  assert.equal(calls[0].env.HF_TOKEN, "hf_token");
  assert.deepEqual(events, ["running", "running", "succeeded"]);
  const saved = JSON.parse(await readFile(join(path, "obliterations.json"), "utf8"));
  assert.equal(saved["Qwen/Qwen3-4B"].status, "succeeded");
  assert.throws(() => runs.start("not a repo"), /open-weight/);
  assert.throws(() => runs.start("-x/model"), /open-weight/);
});

test("failed, missing, unverified, cancelled and interrupted runs are reported as failures", async t => {
  const path = await folder(t);
  const outcomes = {
    "org/crash": { code: 1, output: "Traceback\nRuntimeError: CUDA out of memory\n" },
    "org/missing": "missing",
    "org/nosave": { code: 0 },
  };
  const runs = new Obliterations({
    folder: path, emit: () => undefined,
    spawn: fakeSpawn(async args => {
      const repo = args[1];
      if (args[0] === "verify-checkpoint") return { code: 3 };
      if (repo === "org/unverified") {
        const output = args[args.indexOf("--output-dir") + 1];
        await mkdir(output, { recursive: true });
        await writeFile(join(output, "abliteration_metadata.json"), "{}");
        return { code: 0 };
      }
      if (repo === "org/slow") return "hang";
      return outcomes[repo];
    }, []),
  });
  for (const repo of [...Object.keys(outcomes), "org/unverified", "org/slow"]) runs.start(repo);
  assert.match((await settle(runs, "org/crash")).detail, /CUDA out of memory/);
  assert.match((await settle(runs, "org/missing")).detail, /not installed/);
  assert.match((await settle(runs, "org/nosave")).detail, /without saving/);
  assert.match((await settle(runs, "org/unverified")).detail, /failed verification/);
  await new Promise(resolve => setTimeout(resolve, 20));
  runs.cancel("org/slow");
  assert.equal((await settle(runs, "org/slow")).detail, "Cancelled.");

  // A run still marked running in a previous session cannot have finished.
  const saved = JSON.parse(await readFile(join(path, "obliterations.json"), "utf8"));
  saved["org/ghost"] = { repo: "org/ghost", status: "running", startedAt: 1, detail: "x" };
  saved["../escape"] = { repo: "../escape", status: "succeeded", startedAt: 1, detail: "x" };
  await writeFile(join(path, "obliterations.json"), JSON.stringify(saved));
  const restored = new Obliterations({ folder: path, emit: () => undefined });
  const ghost = restored.list().find(run => run.repo === "org/ghost");
  assert.equal(ghost.status, "failed");
  assert.ok(!restored.list().some(run => run.repo === "../escape"));
});
