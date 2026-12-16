import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build } from "esbuild";

const bundle = await build({
  entryPoints: ["source/electron-main/nullwright/providers.ts"],
  platform: "node", bundle: true, format: "esm", write: false,
});
const { Providers } = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));

async function setup(t, catalog = () => [{ id: "team/chat" }]) {
  const folder = await mkdtemp(join(tmpdir(), "nw-gateways-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const sealed = new Map();
  const vault = {
    isEncryptionAvailable: () => true,
    encryptString(value) {
      const ref = crypto.randomUUID();
      sealed.set(ref, value);
      return Buffer.from(ref);
    },
    decryptString: input => sealed.get(input.toString()),
  };
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, ...options });
    if (url.endsWith("/models")) return Response.json({ data: catalog(url) });
    if (url.endsWith("/chat")) return Response.json({ text: "Shared reply" });
    if (url.endsWith("/chat/completions")) return Response.json({ choices: [{ message: { content: "Answer" } }] });
    return new Response(null, { status: 404 });
  });
  const reopen = () => new Providers(folder, vault);
  return { store: reopen(), reopen, calls, file: join(folder, "provider-keys.json") };
}

const chat = (store, id) => store.chat(crypto.randomUUID(), id, [{ role: "user", content: "Good morning" }], "Short replies");

test("public catalogs keep text routes, price only verified free chat, and never authorize inference", async t => {
  const { store, calls } = await setup(t, url => {
    if (url.includes("vercel.sh")) return [
      { id: "lab/text", type: "language", context_window: 8192, tags: ["reasoning", "tool-use"],
        modalities: { input: ["text", "image"], output: ["text"] }, pricing: { input: "0", output: 0 } },
      { id: "lab/audio", type: "transcription" }, { id: "lab/video", type: "video" },
    ];
    if (url.includes("nvidia.com")) return [{ id: "lab/text" }, { id: "lab/embed-qa-4" }];
    if (url.includes("openrouter.ai")) return [
      { id: "~lab/alias:free", pricing: { prompt: "0", completion: "0" } },
      { id: "lab/incomplete:free", pricing: { prompt: "0" } },
      { id: "lab/paid", pricing: { prompt: "0", completion: "0", request: "0.2" } },
      { id: "lab/malformed", pricing: { prompt: "0 USD", completion: 0 } },
      { id: "lab/variable", pricing: { prompt: "0", completion: "0", overrides: [{ prompt: "0.1", completion: "0" }] } },
      { id: "lab/image", architecture: { output_modalities: ["image"] } },
    ];
    return [{ id: "lab/text", providers: [{ status: "live", is_free: true }, { status: "live", is_free: false }] }];
  });
  const { models, issues } = await store.modelCatalog();
  assert.deepEqual(issues, []);
  assert.equal(models.length, 8);
  assert.ok(calls.every(c => !c.headers.Authorization));
  assert.deepEqual(models.filter(m => m.features.includes("Free")).map(m => m.id).sort(),
    ["openrouter:~lab/alias:free", "vercel:lab/text"]);
  const vercel = models.find(m => m.id === "vercel:lab/text");
  assert.equal(vercel.context, 8192);
  assert.deepEqual(vercel.features, ["Vision", "Reasoning", "Tools", "Free"]);
  await assert.rejects(chat(store, vercel.id), /available chat model/);

  for (const [provider, host] of [["vercel", "ai-gateway.vercel.sh"], ["nvidia", "integrate.api.nvidia.com"]]) {
    const connection = await store.configure(provider, provider + "-test", "");
    assert.equal(connection.models.length, 1);
    assert.equal(await chat(store, connection.models[0].id), "Answer");
    const request = calls.at(-1);
    assert.equal(request.url, "https://" + host + "/v1/chat/completions");
    assert.equal(request.headers.Authorization, "Bearer " + provider + "-test");
    assert.equal(JSON.parse(request.body).model, "lab/text");
    assert.equal(request.redirect, "error");
  }
});

test("inline activation requires the chosen route before saving or replacing a provider key", async t => {
  const { store, reopen, calls } = await setup(t);
  const target = "vercel:team/chat";
  const connection = await store.configure("vercel", "first-test-key", "", undefined, target);
  assert.equal(connection.models[0].id, target);
  await assert.rejects(store.configure("vercel", "replacement-test-key", "", undefined, "vercel:other/model"),
    /did not return this model/);
  const restored = await reopen().refresh("vercel");
  assert.equal(restored.models[0].id, target);
  assert.equal(calls.at(-1).headers.Authorization, "Bearer first-test-key");
  assert.ok(calls.every(call => call.url.endsWith("/models")));
});

test("manual IDs survive restart, retain keys only on the same endpoint and revoke replaced routes", async t => {
  const { store, calls, reopen, file } = await setup(t);
  const endpoint = "https://example.org/tenant/v1";
  const result = await store.configure("custom", "example-secret", "", {
    endpoint: endpoint + "/chat/completions/", modelIds: ["a/chat", "b/chat", " a/chat "],
  });
  assert.deepEqual(result.gateway, { endpoint, modelIds: ["a/chat", "b/chat"] });
  assert.ok(!JSON.stringify(result).includes("example-secret"));
  const serialized = await readFile(file, "utf8");
  assert.ok(!serialized.includes("example-secret"));
  const restored = reopen();
  assert.deepEqual((await restored.refresh("custom")).models, result.models);
  await restored.configure("custom", "", "", { modelIds: ["c/chat"] });
  await assert.rejects(chat(restored, "custom:a/chat"), /available chat model/);
  await assert.rejects(restored.configure("custom", "", "", { endpoint: "https://example.org/other" }), /Re-enter/);
  assert.equal(calls.length, 0);
  assert.equal(await chat(restored, "custom:c/chat"), "Answer");
  assert.equal(calls[0].url, endpoint + "/chat/completions");
  assert.equal(calls[0].headers.Authorization, "Bearer example-secret");
  const changed = JSON.parse(serialized);
  changed.custom.gateway = { endpoint: "https://other.example/v1", modelIds: [] };
  await writeFile(file, JSON.stringify(changed));
  assert.deepEqual((await reopen().refresh("custom")).models, []);
  assert.equal(calls.length, 1);
  await restored.disconnect("custom");
  await assert.rejects(chat(restored, "custom:c/chat"), /available chat model/);
  assert.equal((await reopen().refresh("custom")).connected, false);
});

test("local LiteLLM and custom servers allow keyless loopback while remote routes require secure bases and keys", async t => {
  const { store, calls, reopen } = await setup(t, () => [
    { id: "team/chat" }, { id: "team/no-text", type: "image" }, { id: "team/picture", mode: "image_generation" },
  ]);
  for (const endpoint of ["http://localhost.example/v1", "https://user:secret@example.org", "https://example.org?x=y",
    "http://127.0.0.1.example.org/v1", "file:///v1", "https://example.org/v1#token"]) {
    await assert.rejects(store.configure("custom", "test", "", { endpoint }));
  }
  await assert.rejects(store.configure("litellm", "", "", { endpoint: "https://example.org/v1" }), /API key/);
  await assert.rejects(store.configure("vercel", "test", "", { endpoint: "https://other.example/v1" }), /built-in/);
  await assert.rejects(store.configure("nvidia", "test", "", { modelIds: ["bad id"] }), /model IDs/);
  await assert.rejects(store.configure("litellm", "", "", { modelIds: null }), /model IDs/);
  assert.equal(calls.length, 0);
  for (const [provider, endpoint] of [["litellm", "http://localhost:4000/v1"], ["custom", "http://[::1]:8000/v1"]]) {
    await store.configure(provider, "", "", provider === "custom" ? { endpoint } : {});
    const restored = reopen();
    const connection = await restored.refresh(provider);
    assert.deepEqual(connection.models.map(model => model.modelId), ["team/chat"]);
    assert.equal(calls.at(-1).url, endpoint + "/models");
    assert.equal(await chat(restored, connection.models[0].id), "Answer");
    assert.equal(calls.at(-1).url, endpoint + "/chat/completions");
  }
  assert.ok(calls.every(c => !c.headers.Authorization));
});

test("Cloudflare account and compatibility endpoints use manually selected IDs", async t => {
  const { store, calls } = await setup(t);
  const account = "https://api.cloudflare.com/client/v4/accounts/account/ai/v1";
  const compat = "https://gateway.ai.cloudflare.com/v1/account/team/compat";
  await assert.rejects(store.configure("cloudflare", "test", "", { endpoint: account }), /at least one/);
  await assert.rejects(store.configure("cloudflare", "test", "", { endpoint: "https://other.example", modelIds: ["org/model"] }), /Cloudflare/);
  for (const [endpoint, model] of [[account, "@cf/org/model"], [compat, "openai/model"]]) {
    await store.configure("cloudflare", "test", "", { endpoint, modelIds: [model] });
    assert.equal(await chat(store, "cloudflare:" + model), "Answer");
    const request = calls.at(-1);
    assert.equal(request.url, endpoint + "/chat/completions");
    assert.equal(request.headers["cf-aig-gateway-id"], endpoint === account ? "default" : undefined);
    assert.equal(request.headers.Authorization, "Bearer test");
    assert.equal(JSON.parse(request.body).model, model);
  }
  assert.equal(calls.length, 2);
});

test("shared chats and edits do not borrow a saved API key, even for a matching model ID", async t => {
  const { store, calls } = await setup(t);
  const original = process.env.NULLWRIGHT_FREE_GATEWAY_URL;
  process.env.NULLWRIGHT_FREE_GATEWAY_URL = "https://shared.example";
  t.after(() => {
    if (original === undefined) delete process.env.NULLWRIGHT_FREE_GATEWAY_URL;
    else process.env.NULLWRIGHT_FREE_GATEWAY_URL = original;
  });
  await store.configure("vercel", "example-secret", "", { modelIds: ["lab/text"] });
  const id = "sponsored:vercel:lab/text";
  assert.equal(await chat(store, id), "Shared reply");
  assert.match(JSON.parse(calls[0].body).messages[0].content, /Short replies.*\s+Good morning/s);
  assert.equal(await store.proofread(id, "My text."), "Shared reply");
  assert.match(JSON.parse(calls[1].body).messages[0].content, /Copyedit/);
  assert.ok(calls.every(c => c.url === "https://shared.example/chat" && !c.headers.Authorization));
});

test("custom endpoints publishing the same model keep independent keys, routes and histories", async t => {
  const { store, reopen, calls } = await setup(t);
  const [left,right] = await Promise.all(["east","west"].map(name =>
    store.configure("custom@" + crypto.randomUUID(), name, "", {
      endpoint: "https://" + name + ".example/v1", modelIds: ["shared-model"],
    })));
  const saved = reopen();
  assert.equal(saved.customAccounts().length, 2);
  const a = (await saved.refresh(left.account)).models[0].id;
  const b = (await saved.refresh(right.account)).models[0].id;
  assert.notEqual(a, b);
  assert.equal(a, left.models[0].id);
  await chat(saved, a);
  assert.equal(calls.at(-1).url, "https://east.example/v1/chat/completions");
  assert.equal(calls.at(-1).headers.Authorization, "Bearer east");
  await saved.disconnect(left.account);
  await assert.rejects(chat(saved, a), /available chat model/);
  await saved.proofread(b, "Edit me");
  assert.equal(calls.at(-1).url, "https://west.example/v1/chat/completions");
  assert.equal(calls.at(-1).headers.Authorization, "Bearer west");
});
