import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { build } from "esbuild";

const bundle = await build({
  stdin: {
    contents: `
      export * from "./source/electron-main/nullwright/providers.ts";
      export * from "./frontend/src/bounty/models/selection.ts";
      export { cliModels } from "./source/electron-main/nullwright/models.ts";
      export { requests } from "node:child_process";
    `, resolveDir: process.cwd(),
  },
  platform: "node", bundle: true, write: false, format: "esm",
  plugins: [{
    name: "offline-cli",
    setup(builder) {
      builder.onResolve({ filter: /^node:child_process$/ }, () => ({ path: "mock", namespace: "offline" }));
      builder.onLoad({ filter: /.*/, namespace: "offline" }, () => ({ contents: `
        export const requests = [];
        export function spawn() { throw new Error("Model discovery must not launch a local worker"); }
        export function execFile(provider, args, options, callback) {
          return { stdin: { on() { return this }, end(input) {
            requests.push({ provider, args, input });
            let result = "Response";
            if (args[0] === "auth") result = JSON.stringify({ loggedIn: true, authMethod: "claude.ai" });
            if (args[0] === "login") result = "Logged in using ChatGPT";
            if (args[0] === "debug") result = JSON.stringify({models:[
              {slug:"visible",display_name:"Visible",visibility:"list",supported_reasoning_levels:[{effort:"high"}]},
              {slug:"hidden",visibility:"hide"}
            ]});
            if (args.includes("--input-format")) result = JSON.stringify({
              type:"control_response",response:{request_id:JSON.parse(input).request_id,response:{
                account:{email:"private@example.org"},models:[
                  {value:"sonnet",resolvedModel:"claude-sonnet-test",displayName:"Sonnet",supportedEffortLevels:["medium"]}
                ]
              }}
            });
            callback(null,result,"");
          } } };
        }
      ` }));
    },
  }],
});
const { Providers, requests, currentModel, included, preferences, toggle, matchesModel, cliModels, visibleModels } =
  await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));

async function makeStore(t) {
  const folder = await mkdtemp(join(tmpdir(), "nw-models-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  return new Providers(folder, {
    isEncryptionAvailable: () => true,
    encryptString: () => Buffer.from("ciphertext"),
    decryptString: () => "mock",
  });
}

const messages = [{ role: "user", content: "Hello" }];

test("a moving default shows the reported name once and respects an explicitly selected model", () => {
  const models = [
    {value:"default", displayName:"Default", resolvedModel:"claude-opus-test"},
    {value:"opus", displayName:"Opus", description:"Opus 5.5 · General", resolvedModel:"claude-opus-test"},
    {value:"sonnet", displayName:"Sonnet", resolvedModel:"claude-sonnet-test"},
  ];
  const cli = cliModels("claude", JSON.stringify({type:"control_response", response:{request_id:"models",response:{models}}}));
  assert.equal(cli[0].label, "Opus 5.5");
  const hidden = toggle(cli[1], preferences(null, []));
  assert.deepEqual(cli.filter(m => included(m, hidden)).map(m => m.id), ["claude:sonnet"]);
  assert.equal(included({ ...cli[0], modelId: "claude-sonnet-test" }, hidden), true);
  assert.equal(included(cli[0], toggle(cli[1], hidden)), true);
  assert.deepEqual(visibleModels(cli, "claude:default").map(m => m.id), ["claude:default","claude:sonnet"]);
  assert.deepEqual(visibleModels(cli, "claude:opus").map(m => m.id), ["claude:opus","claude:sonnet"]);
  const codex = cliModels("codex", JSON.stringify([
    {slug:"other",displayName:"Other",visibility:"list"},
    {slug:"chosen",displayName:"Chosen",visibility:"list",isDefault:true},
  ]));
  assert.equal(codex.find(m => m.id === "codex:default").label, "Chosen");
  assert.equal(visibleModels(codex, "codex:default").length, 2);
});

test("CLI discovery retains defaults, routes known models and validates each model's effort", async t => {
  const store = await makeStore(t);
  const claude = await store.refresh("claude");
  const codex = await store.refresh("codex");
  assert.deepEqual(claude.models.map(m => m.id), ["claude:default", "claude:sonnet"]);
  assert.deepEqual(codex.models.map(m => m.id), ["codex:default", "codex:visible"]);
  assert.equal(claude.models[1].modelId, "claude-sonnet-test");
  assert.ok(!JSON.stringify(claude).includes("private@example.org"));
  await assert.rejects(store.chat(crypto.randomUUID(), "codex:hidden", messages, ""), /Refresh/);
  await assert.rejects(store.chat(crypto.randomUUID(), "claude:sonnet", messages, "", "high"), /effort/);
  const count = requests.length;
  for (const [id, level] of [["claude:sonnet", "medium"], ["codex:visible", "high"]]) {
    assert.equal(await store.chat(crypto.randomUUID(), id, messages, "", level), "Response");
    const { provider, args } = requests.at(-1);
    assert.equal(provider, id.split(":")[0]);
    assert.equal(args[args.indexOf("--model") + 1], id.split(":")[1]);
    if (provider === "codex") assert.ok(args.includes('model_reasoning_effort="high"'));
    else assert.equal(args[args.indexOf("--effort") + 1], "medium");
  }
  assert.equal(requests.length - count, 4); // Sign-in and inference only
  await store.proofread("codex:default", "Sample");
  assert.ok(!requests.at(-1).args.includes("--model"));
});

test("unified search, selection persistence and the separate Hugging Face router path", async t => {
  const store = await makeStore(t);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, ...options });
    if (url.endsWith("/whoami-v2")) return Response.json({ name: "sample" });
    if (url.endsWith("/chat/completions")) return Response.json({ choices: [{ message: { content: "Hello" } }] });
    if (url.includes("openrouter.ai")) return Response.json({ data: [
      { id: "org/text", name: "Public text", tags: ["CVP"] },
      { id: "org/photo", architecture: { output_modalities: ["image"] } },
    ] });
    if (!url.includes("huggingface.co")) return Response.json({ data: [] });
    return Response.json({ data: [
      { id: "org/text", providers: [{ status: "live", provider: "example", context_length: 32768 }] },
      { id: "org/down", providers: [{ status: "error" }] },
    ] });
  });
  const { models } = await store.modelCatalog();
  assert.equal(models.length, 2);
  assert.ok(calls.every(call => !call.headers.Authorization));
  const hf = models.find(m => m.provider === "huggingface");
  const or = models.find(m => m.provider === "openrouter");
  assert.equal(or.cvp, true);
  assert.equal(matchesModel(or, "CVP"), false);
  const { hostedModel } = await import("../source/electron-main/nullwright/models.ts");
  const defense = hostedModel("openrouter", { id:"org/text", cvp:{tier:"Defense Access"} });
  assert.ok(matchesModel(defense, "cvp defense access"));
  assert.equal(hostedModel("openrouter", {id:"org/text", cvp:{tier:"Red Team Access"}}).defenseAccess, false);
  // NotHoly publishes per-million USD rates as decimal strings; other units or currencies are not read as prices.
  const nh = hostedModel("notholy", { id: "notholy-vector-1214", pricing: { input: "0.140000", output: "0.520000", currency: "USD", unit: "1M tokens" } });
  assert.equal(nh.inputPrice, 0.14); assert.equal(nh.outputPrice, 0.52);
  const other = hostedModel("notholy", { id: "notholy-x", pricing: { input: "1", output: "2", unit: "1K tokens" } });
  assert.equal(other.inputPrice, undefined);
  assert.equal(hf.cvp, false);
  assert.ok(matchesModel(or, "openrouter public"));
  assert.ok(matchesModel(hf, "hugging face org/text example"));
  assert.equal(hf.context, 32768);
  const chosen = preferences(JSON.stringify(toggle(hf, preferences(null, []))), []);
  assert.ok(included(hf, chosen) && !included(or, chosen));
  assert.equal(included(hf, toggle(hf, chosen)), false);
  await assert.rejects(store.chat(crypto.randomUUID(), hf.id, messages, ""), /available chat model/);
  const connected = await store.configure("huggingface", "mock", "");
  assert.equal(connected.models[0].id, hf.id);
  assert.equal(await store.chat(crypto.randomUUID(), hf.id, messages, ""), "Hello");
  const request = calls.at(-1);
  assert.equal(request.url, "https://router.huggingface.co/v1/chat/completions");
  assert.equal(request.headers.Authorization, "Bearer mock");
  assert.equal(JSON.parse(request.body).model, "org/text");
});

test("current subscription families and free gateway visibility follow the live catalog", () => {
  const row = (provider, modelId) => ({ id: provider + ":" + modelId, provider, modelId, label: modelId });
  for (const id of ["gpt-6.3-astra", "gpt-6.1", "gpt-6.1-astra", "gpt-6.2", "gpt-6.2-sol", "anthropic/claude-opus-5.5",
    "claude-sonnet-5-5", "haiku 5.5", "claude-mythos-5-2", "claude-fable-5-2", "local-chat"])
    assert.equal(currentModel(row("custom", id)), true, id);
  for (const id of ["openai/gpt-5.5", "gpt-6", "gpt-6.0", "claude-3-5-sonnet", "claude-opus-5-2", "claude-mythos-5-1"])
    assert.equal(currentModel(row("openrouter", id)), false, id);
  assert.equal(currentModel(row("codex", "default")), false);
  for (const id of ["gpt-6.1-terra", "openai/gpt-6.1-sol:free", "gpt-6.2-astra", "GPT 6.1 Terra", "GPT-6.1 Sol"]) {
    assert.equal(currentModel(row("openrouter", id)), false, id);
    assert.equal(currentModel({ ...row("custom", "proxy"), aliases: [id] }), false, id);
    assert.equal(currentModel(row("openrouter", id), true), true, id);
    assert.equal(currentModel(row("codex", id), true), true, id);
    assert.equal(currentModel({ ...row("custom", "proxy"), aliases: [id] }, true), true, id);
  }
  assert.equal(currentModel({ ...row("codex", "default"), modelId: "gpt-6.1", label: "GPT-6.1 Sol" }), false);
  const free = { ...row("openrouter","organization/chat:free"), source:"router", features:["Free"] };
  const prefs = preferences(null, []);
  assert.equal(included(free,prefs), true);
  assert.equal(included(free,toggle(free,prefs)), false);
  assert.equal(included({...free,features:[]},prefs), false);
});
