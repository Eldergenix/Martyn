import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { build } from "esbuild";
import { createGateway } from "../server/free-models/index.mjs";

const bundle = await build({
  entryPoints: ["source/electron-main/nullwright/sponsored.ts"], bundle: true, platform: "node",
  write: false, format: "esm",
});
const { sponsoredModels, sponsoredChat } = await import("data:text/javascript;base64," +
  Buffer.from(bundle.outputFiles[0].contents).toString("base64"));

const router = "https://openrouter.ai/api/v1";
const vercel = "https://ai-gateway.vercel.sh/v1";
const env = { NULLWRIGHT_FREE_OPENROUTER_KEY: "fixture-only" };
const model = {
  id: "org/chat:free", name: "Chat", pricing: { prompt: "0", completion: "0.00" },
  architecture: { input_modalities: ["text"], output_modalities: ["text"] },
};
const id = "sponsored:openrouter:" + model.id;
const messages = [{ role: "user", content: "Hello" }];
const reply = () => Response.json({ choices: [{ message: { content: "Hello back" } }] });

function setClient(t, url) {
  const original = process.env.NULLWRIGHT_FREE_GATEWAY_URL;
  t.after(() => {
    if (original === undefined) delete process.env.NULLWRIGHT_FREE_GATEWAY_URL;
    else process.env.NULLWRIGHT_FREE_GATEWAY_URL = original;
  });
  process.env.NULLWRIGHT_FREE_GATEWAY_URL = url;
}

async function gateway(t, config, upstream) {
  const server = createGateway(config, upstream);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const url = "http://127.0.0.1:" + server.address().port;
  setClient(t, url);
  return url;
}

test("unconfigured shared chat is absent and never falls back to personal providers", async t => {
  setClient(t, "");
  assert.deepEqual(await sponsoredModels(), []);
  await assert.rejects(sponsoredChat(id, messages), /not configured/);
  await assert.rejects(sponsoredChat("openrouter:org/chat", messages), /shared free model/);
  process.env.NULLWRIGHT_FREE_GATEWAY_URL = "http://example.invalid";
  await assert.rejects(sponsoredModels(), /HTTPS/);
});

test("desktop → gateway → OpenRouter rechecks the live price before every chat", async t => {
  const sent = [];
  let rows = [
    model,
    { ...model, id: "org/full" },
    { ...model, id: "org/paid:free", pricing: { ...model.pricing, request: "0.001" } },
    { ...model, id: "org/partial:free", pricing: { prompt: "0" } },
    { ...model, id: "org/malformed:free", pricing: { prompt: "0.0paid", completion: 0 } },
    { ...model, id: "org/unknown:free", pricing: { ...model.pricing, overrides: [] } },
    { ...model, id: "org/vision:free", architecture: { input_modalities: ["text"], output_modalities: ["image"] } },
    { ...model, id: "nvidia/example:free" },
    { ...model, id: "scaledown/toolcall:free" },
    { ...model, id: "org/disputed:free" },
    { ...model, id: "org/disputed:free", pricing: { prompt: "1", completion: "0" } },
  ];
  await gateway(t, env, (url, options) => {
    if (url === router + "/models") {
      assert.equal(options.headers, undefined);
      return Response.json({ data: rows });
    }
    sent.push({ url, options });
    return reply();
  });
  assert.deepEqual(await sponsoredModels(), [{
    id, provider: "openrouter", modelId: model.id, label: model.name, source: "sponsored", features: ["Free"],
  }]);
  assert.equal(await sponsoredChat(id, messages), "Hello back");
  assert.equal(sent[0].url, router + "/chat/completions");
  assert.equal(sent[0].options.headers.Authorization, "Bearer fixture-only");
  assert.equal(sent[0].options.redirect, "error");
  const body = JSON.parse(sent[0].options.body);
  assert.deepEqual(body.messages, messages);
  assert.equal(body.model, model.id);
  assert.deepEqual(body.provider.max_price, { prompt: 0, completion: 0, request: 0 });
  rows = [{ ...model, pricing: { ...model.pricing, completion: "0.00000001" } }];
  await assert.rejects(sponsoredChat(id, messages), /unavailable/);
  await assert.rejects(sponsoredChat("sponsored:openrouter:org/full", messages), /unavailable/);
  assert.deepEqual(await sponsoredModels(), []);
  assert.equal(sent.length, 1);
});

test("Cloudflare and LiteLLM use only the configured OpenRouter pass-through", async t => {
  const sent = [];
  await gateway(t, {
    ...env, NULLWRIGHT_FREE_CF_ACCOUNT_ID: "account", NULLWRIGHT_FREE_CF_GATEWAY_ID: "gateway",
    NULLWRIGHT_FREE_CF_TOKEN: "cf-fixture", NULLWRIGHT_FREE_LITELLM_URL: "https://proxy.invalid",
    NULLWRIGHT_FREE_LITELLM_KEY: "proxy-fixture",
  }, (url, options) => {
    if (url === router + "/models") return Response.json({ data: [model] });
    sent.push({ url, ...options });
    return reply();
  });
  const models = await sponsoredModels();
  assert.deepEqual(models.map(row => row.provider).sort(), ["cloudflare", "litellm", "openrouter"]);
  for (const provider of ["cloudflare", "litellm"]) {
    assert.equal(await sponsoredChat(`sponsored:${provider}:${model.id}`, messages), "Hello back");
  }
  assert.equal(sent[0].url, "https://gateway.ai.cloudflare.com/v1/account/gateway/openrouter/chat/completions");
  assert.equal(sent[0].headers["cf-aig-authorization"], "Bearer cf-fixture");
  assert.equal(sent[1].url, "https://proxy.invalid/nullwright-openrouter");
  assert.equal(sent[1].headers.Authorization, "Bearer proxy-fixture");
  assert.ok(!JSON.stringify(sent[1]).includes("Bearer fixture-only"));
  assert.equal(sent[0].body, sent[1].body);
});

test("Vercel requires operator approval, zero model and endpoint rates, and restricts provider routing", async t => {
  const row = { id: "org/chat", name: "Chat", type: "language", pricing: { input: 0, output: "0" },
    modalities: { input: ["text"], output: ["text"] } };
  const endpoint = { provider_name: "org", pricing: { prompt: 0, completion: "0", discount: 0 } };
  const sent = [];
  await gateway(t, { NULLWRIGHT_FREE_VERCEL_KEY: "vercel-fixture", NULLWRIGHT_FREE_VERCEL_MODELS: row.id },
    (url, options) => {
      if (url === vercel + "/models") return Response.json({ data: [row, { ...row, id: "org/unapproved" }] });
      if (url === vercel + "/models/org/chat/endpoints") return Response.json({ data: { id: row.id, endpoints: [endpoint] } });
      sent.push({ url, ...options });
      return reply();
    });
  const selected = "sponsored:vercel:org/chat";
  assert.deepEqual((await sponsoredModels()).map(m => m.id), [selected]);
  await sponsoredChat(selected, messages);
  assert.equal(sent[0].url, vercel + "/chat/completions");
  assert.deepEqual(JSON.parse(sent[0].body).providerOptions.gateway.only, ["org"]);
  endpoint.pricing.input_cache_read = "0.0001";
  await assert.rejects(sponsoredChat(selected, messages), /unavailable/);
  await assert.rejects(sponsoredChat("sponsored:vercel:org/unapproved", messages), /unavailable/);
  assert.equal(sent.length, 1);
});

test("gateway rejects additional parameters, limits requests and hides upstream failures", async t => {
  let sent = 0;
  const url = await gateway(t, env, (url) => {
    if (url === router + "/models") return Response.json({ data: [model] });
    sent++;
    return new Response("private provider error", { status: 500 });
  });
  async function post(body) {
    return fetch(url + "/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  }
  assert.equal((await post({ id, messages, model: "other" })).status, 400);
  assert.equal((await post({ id, messages: [{ ...messages[0], tools: [] }] })).status, 400);
  assert.equal((await post({ id, messages: [{ role: "system", content: "Hi" }] })).status, 400);
  assert.equal((await post({ id, messages: [{ role: "user", content: "a".repeat(300_000) }] })).status, 413);
  for (let i = 0; i < 5; i++) {
    const result = await post({ id, messages });
    assert.equal(result.status, 502);
    assert.doesNotMatch(await result.text(), /private|fixture/);
  }
  await assert.rejects(sponsoredChat(id, messages), /limit/);
  assert.equal(sent, 5);
});

test("desktop cancellation interrupts in-flight upstream work", { timeout: 3000 }, async t => {
  const started = Promise.withResolvers();
  await gateway(t, env, async (url, { signal }) => {
    if (url === router + "/models") return Response.json({ data: [model] });
    started.resolve(signal);
    await once(signal, "abort");
    throw signal.reason;
  });
  const controller = new AbortController();
  const pending = sponsoredChat(id, messages, controller.signal);
  const upstream = await started.promise;
  const stopped = once(upstream, "abort");
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  await stopped;
});
