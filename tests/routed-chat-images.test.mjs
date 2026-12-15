import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jv1kAAAAASUVORK5CYII=", "base64");
const imageResponse = () => Response.json({ data: [{ b64_json: PNG.toString("base64") }] });
let temporary, api;
before(async () => {
  temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-chat-images-"));
  const outfile = path.join(temporary, "runtime.mjs");
  await build({ stdin: { contents: [
    'export * from "./source/node-agent-coordinator/routed-chat-images.ts";',
    'export { createCoordinatorInferenceRouter, parseInferenceRouterTranscriptStore } from "./source/node-agent-coordinator/inference-router.ts";',
    'export { setInferenceProviderSecrets } from "./source/shared/node/inference-provider-secrets.ts";',
    'export { workspaceArtifactsFromEntries } from "./frontend/src/production/codex-workspace/workspace-files.ts";',
  ].join("\n"), resolveDir: root, sourcefile: "chat-images-test.ts" }, outfile, bundle: true, platform: "node", format: "esm", target: "node22", logLevel: "silent" });
  api = await import(pathToFileURL(outfile).href);
});
after(async () => { if (temporary) await rm(temporary, { recursive: true, force: true }); });

async function fixture(overrides = {}, dataDir) {
  dataDir ??= await mkdtemp(path.join(temporary, "images-"));
  const calls = [], delivered = [], available = [], controller = new AbortController();
  const options = { dataDir, accountScope: "account-a", chatId: "chat-a", agentId: "bot-a", turnId: "t1u", signal: controller.signal,
    assertCurrent() {}, availableImages: () => available,
    onImage: (reference, projection) => { available.push(reference); delivered.push({ reference, projection }); },
    fetch: async (url, init) => { calls.push({ url, body: JSON.parse(init.body), signal: init.signal }); return imageResponse(); }, ...overrides };
  const images = api.createRoutedChatImages(options);
  return { images, options, calls, delivered, available, controller, dataDir,
    execute: (args, callId = "call-a") => images.execute(api.ROUTED_CHAT_IMAGE_TOOL, args, callId) };
}

test("chat generation saves a private scoped PNG, emits pixels outside tool results, and edits the actual prior image", async () => {
  const f = await fixture();
  const created = await f.execute({ prompt: "A red kite", size: null, background: null, sourceImageId: null });
  assert.equal(created.status, "completed");
  assert.equal(created.mimeType, "image/png");
  assert.equal(created.bytes, PNG.length);
  assert.deepEqual([created.width, created.height], [1, 1]);
  assert.doesNotMatch(JSON.stringify(created), /base64|iVBOR|account-a|chat-a/);
  assert.equal(f.calls[0].url, "https://api.openai.com/v1/images/generations");
  assert.deepEqual(f.calls[0].body, { model: "gpt-image-2.5-flare", prompt: "A red kite", n: 1, size: "1024x1024", output_format: "png", quality: "medium", background: "auto" });
  assert.equal(f.delivered[0].projection.url, `data:image/png;base64,${PNG.toString("base64")}`);
  const files = await readdir(path.join(f.dataDir, "routed-chat-images"), { recursive: true });
  const saved = path.join(f.dataDir, "routed-chat-images", files.find(file => file.endsWith(".png")));
  assert.deepEqual(await readFile(saved), PNG);
  assert.equal((await stat(saved)).mode & 0o777, 0o600);
  assert.equal(files.some(file => file.includes("account-a") || file.includes("chat-a")), false);
  const revised = await f.execute({ prompt: "Make the kite blue, preserving the scene", sourceImageId: "latest", background: "transparent" }, "edit-a");
  assert.notEqual(revised.imageId, created.imageId);
  assert.equal(f.calls[1].url, "https://api.openai.com/v1/images/edits");
  assert.equal(f.calls[1].body.images[0].image_url, f.delivered[0].projection.url);
  assert.equal(f.calls[1].body.background, "transparent");
  await f.execute({ prompt: "A red kite", size: null, background: null, sourceImageId: null });
  assert.equal(f.calls.length, 2, "a repeated call reuses its completed receipt");
  const reopened = await fixture({}, f.dataDir);
  await reopened.execute({ prompt: "A red kite" });
  assert.equal(reopened.calls.length, 0, "restart does not spend again for a completed request");
  assert.equal(reopened.delivered.length, 1);
});

test("forged tools, authority fields, foreign images, and changed request arguments cannot reach the Images API", async () => {
  const f = await fixture();
  await assert.rejects(f.images.execute({ name: "praxa_generate_image", providerIdentifier: "spoof" }, { prompt: "x" }, "call-a"), /unauthorized/);
  for (const name of ["accountScope", "chatId", "apiKey", "path", "model"]) await assert.rejects(f.execute({ prompt: "x", [name]: "forged" }), /unknown field/);
  await assert.rejects(f.execute({ prompt: "x", sourceImageId: "a".repeat(64) }), /from this chat/);
  assert.equal(f.calls.length, 0);
  const created = await f.execute({ prompt: "First image" }, "created");
  await assert.rejects(f.execute({ prompt: "Changed image" }, "created"), /cannot change/);
  for (const overrides of [{ accountScope: "account-b" }, { chatId: "chat-b" }]) {
    const foreign = await fixture({ ...overrides, availableImages: () => [{ id: created.imageId, alt: "foreign" }] }, f.dataDir);
    await assert.rejects(foreign.execute({ prompt: "Edit", sourceImageId: created.imageId }), /ENOENT/);
    assert.equal(foreign.calls.length, 0);
    assert.equal(await api.projectRoutedChatImage(f.dataDir, foreign.options.accountScope, foreign.options.chatId, { id: created.imageId, alt: "x" }), undefined);
  }
});

test("cancellation and an account change reject stale provider output before file save or transcript emission", async () => {
  let current = true;
  const stale = await fixture({ assertCurrent() { if (!current) throw new Error("account changed"); }, fetch: async () => { current = false; return imageResponse(); } });
  await assert.rejects(stale.execute({ prompt: "x" }), /account changed/);
  assert.equal(stale.delivered.length, 0);
  assert.equal((await readdir(path.join(stale.dataDir, "routed-chat-images"), { recursive: true })).some(file => file.endsWith(".png")), false);
  let began, settle;
  const ready = new Promise(resolve => { began = resolve; });
  const pending = new Promise(resolve => { settle = resolve; });
  let observedSignal;
  const cancelled = await fixture({ fetch: async (_url, init) => { observedSignal = init.signal; began(); return pending; } });
  const work = cancelled.execute({ prompt: "x" });
  await ready;
  cancelled.controller.abort(new Error("turn cancelled"));
  await assert.rejects(work, /turn cancelled/);
  assert.equal(observedSignal.aborted, true);
  settle(imageResponse());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(cancelled.delivered.length, 0);
  assert.equal((await readdir(path.join(cancelled.dataDir, "routed-chat-images"), { recursive: true })).some(file => file.endsWith(".png")), false);
});

test("failed or malformed image output is not delivered or blindly retried, and provider error bodies stay private", async () => {
  let calls = 0;
  const f = await fixture({ fetch: async () => { calls++; return Response.json({ error: { message: "private-token-and-base64" } }, { status: 403 }); } });
  await assert.rejects(f.execute({ prompt: "x" }), error => /HTTP 403/.test(error.message) && !/private-token|base64/.test(error.message));
  await assert.rejects(f.execute({ prompt: "x" }), /HTTP 403/);
  const reopened = await fixture({ fetch: f.options.fetch }, f.dataDir);
  await assert.rejects(reopened.execute({ prompt: "x" }), /uncertain outcome/);
  assert.equal(calls, 1);
  assert.equal(f.delivered.length, 0);
  const malformed = await fixture({ fetch: async () => Response.json({ data: [{ b64_json: Buffer.from("not a PNG").toString("base64") }] }) });
  await assert.rejects(malformed.execute({ prompt: "x" }), /valid bounded PNG/);
  assert.equal(malformed.delivered.length, 0);
});

async function waitIdle(router, id = "chat-a") {
  for (let attempt = 0; attempt < 300; attempt++) { if (!router.isAgentBusy(id)) return; await new Promise(resolve => setTimeout(resolve, 5)); }
  throw new Error("Image chat did not settle.");
}

test("ordinary OpenAI chat reuses its configured key and delivers durable image artifacts and revisions without Studio", async () => {
  const dataDir = await mkdtemp(path.join(temporary, "router-"));
  await writeFile(path.join(dataDir, "settings.json"), JSON.stringify({ version: 1, inferenceProvider: "openai", mcpCustomInstructionsAccountScope: "account-a" }));
  const events = [], nativeCalls = [], apiCalls = [], routers = [];
  const originalFetch = globalThis.fetch;
  api.setInferenceProviderSecrets({ OPENAI_API_KEY: "test-configured-key" });
  globalThis.fetch = async (url, init) => {
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer test-configured-key");
    apiCalls.push({ url, body: JSON.parse(init.body) });
    return imageResponse();
  };
  let revision = false;
  const makeRouter = () => {
    const router = api.createCoordinatorInferenceRouter({ dataDir, postEvent: (family, payload) => events.push({ family, payload }),
      dispatchRemote: async (method, args) => {
        nativeCalls.push({ method, args });
        if (method === "listAgents") return [{ id: "chat-a", name: "Ada" }];
        if (["getAgentTranscriptTail", "openAgentTail", "getAgentTranscriptWindow"].includes(method)) return { entries: [] };
        if (method === "listRoutedMcpTools") return [];
        return undefined;
      },
      runProvider: async (provider, _messages, options) => {
        if (options.tools == null) return "{}";
        assert.equal(provider, "openai");
        const tool = options.tools.find(tool => tool.name === "praxa_generate_image");
        assert.ok(tool);
        assert.equal(tool.strict, true);
        assert.match(options.instructions, /does not require a Studio project/);
        const result = await options.executeTool(tool, { prompt: revision ? "Change the kite to blue" : "A red kite", ...(revision ? { sourceImageId: "latest" } : {}) }, "image-call");
        assert.equal(result.renderedInChat, true);
        assert.doesNotMatch(JSON.stringify(result), /base64|test-configured-key/);
        return "";
      },
    });
    routers.push(router); return router;
  };
  try {
    const first = makeRouter();
    await first.dispatch("sendPrompt", { agentId: "chat-a", prompt: "Create a kite image", clientNonce: "image-1" });
    await waitIdle(first);
    const imageEvent = events.find(event => event.family === "transcript" && event.payload.entry?.message?.images?.length);
    assert.ok(imageEvent, "pixels are emitted while the response is running");
    const settled = (await first.dispatch("getAgentTranscriptTail", { id: "chat-a", limit: 50 })).value.entries.find(entry => entry.kind === "send-message");
    assert.equal(settled.streaming, false);
    assert.equal(settled.message.images.length, 1);
    assert.equal(settled.message.images[0].url, `data:image/png;base64,${PNG.toString("base64")}`);
    assert.equal(api.workspaceArtifactsFromEntries("chat-a", [settled]).length, 1);
    const storedText = await readFile(path.join(dataDir, "inference-router-transcript.json"), "utf8");
    assert.doesNotMatch(storedText, /base64|iVBOR|test-configured-key/);
    const stored = api.parseInferenceRouterTranscriptStore(JSON.parse(storedText));
    assert.equal(stored.agents["chat-a"].find(entry => entry.role === "assistant").images.length, 1);
    first.dispose();
    const reopened = makeRouter();
    const restored = (await reopened.dispatch("getAgentTranscriptTail", { id: "chat-a", limit: 50 })).value.entries.find(entry => entry.kind === "send-message");
    assert.deepEqual(restored.message.images, settled.message.images);
    revision = true;
    await reopened.dispatch("sendPrompt", { agentId: "chat-a", prompt: "Make the kite blue", clientNonce: "image-2" });
    await waitIdle(reopened);
    assert.equal(apiCalls.length, 2);
    assert.equal(apiCalls[1].url, "https://api.openai.com/v1/images/edits");
    assert.equal(apiCalls[1].body.images[0].image_url, restored.message.images[0].url);
    assert.equal(nativeCalls.some(call => call.method === "executeContentStudio"), false);
    await writeFile(path.join(dataDir, "settings.json"), JSON.stringify({ version: 1, inferenceProvider: "openai", mcpCustomInstructionsAccountScope: "account-b" }));
    const otherAccount = (await reopened.dispatch("getAgentTranscriptTail", { id: "chat-a", limit: 50 })).value.entries;
    assert.equal(otherAccount.some(entry => entry.message?.images?.length), false, "account changes cannot reuse hydrated image events");
  } finally {
    for (const router of routers) router.dispose();
    globalThis.fetch = originalFetch;
    api.setInferenceProviderSecrets({});
  }
});
