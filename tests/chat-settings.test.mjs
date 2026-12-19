import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build } from "esbuild";

async function load(entry) {
  const bundle = await build({ entryPoints: [entry], platform: "node", bundle: true, format: "esm", write: false });
  return import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
}
const { ChatSettingsStore } = await load("source/electron-main/nullwright/chatSettings.ts");
const { Providers } = await load("source/electron-main/nullwright/providers.ts");
const { LocalModels } = await load("source/electron-main/nullwright/localModels.ts");

async function folder(t) {
  const path = await mkdtemp(join(tmpdir(), "nw-chat-settings-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

test("settings persist, reject bad values, and a damaged file turns Private mode and preview on", async t => {
  const dir = await folder(t);
  const store = new ChatSettingsStore(dir);
  assert.deepEqual(store.get(), { privateMode: false, previewRequests: false, localEffort: "default" });
  await store.set({ privateMode: true, localEffort: "high" });
  assert.deepEqual(new ChatSettingsStore(dir).get(), { privateMode: true, previewRequests: false, localEffort: "high" });
  await assert.rejects(store.set({ privateMode: "yes" }), /Invalid setting/);
  await assert.rejects(store.set({ localEffort: "max" }), /Invalid setting/);
  await assert.rejects(store.set({ somethingElse: true }), /Invalid setting/);
  assert.equal(JSON.parse(await readFile(join(dir, "chat-settings.json"), "utf8")).localEffort, "high");
  await writeFile(join(dir, "chat-settings.json"), "{not json");
  assert.deepEqual(new ChatSettingsStore(dir).get(), { privateMode: true, previewRequests: true, localEffort: "default" });
});

/** Providers with Ollama's model on disk, serving answers from `answer`, which sees each request body. */
async function setup(t, answer, gate = {}) {
  const dir = await folder(t);
  const home = join(dir, "home");
  const manifests = join(home, ".ollama", "models", "manifests", "registry.ollama.ai", "library", "gpt-oss");
  await mkdir(manifests, { recursive: true });
  await writeFile(join(manifests, "20b"), "{}");
  await mkdir(join(home, ".local", "bin"), { recursive: true });
  await writeFile(join(home, ".local", "bin", "ollama"), "#!/bin/sh\n", { mode: 0o755 });
  const bodies = [];
  const fetch = async (url, options = {}) => {
    const text = String(url);
    if (text === "http://127.0.0.1:11434/v1/models") return Response.json({ data: [{ id: "gpt-oss:20b" }] });
    if (text === "http://127.0.0.1:11434/v1/chat/completions") {
      const body = JSON.parse(options.body);
      bodies.push(body);
      return answer(body);
    }
    throw new TypeError("fetch failed");
  };
  t.mock.method(globalThis, "fetch", fetch);
  const localModels = new LocalModels({ home, env: { PATH: "" }, fetch, run: async () => "[]" });
  await localModels.detect();
  const vault = { isEncryptionAvailable: () => true, encryptString: value => Buffer.from(value), decryptString: input => input.toString() };
  const store = new Providers(join(dir, "profile"), vault, {}, undefined, { localModels, ...gate });
  return { store, bodies };
}
const ask = (store, model, content = "Hello", scope) => store.chat(crypto.randomUUID(), model, [{ role: "user", content }], "", undefined,
  undefined, undefined, undefined, scope, "Manual");
const answered = () => Response.json({ choices: [{ message: { content: "Local answer" } }] });

test("Private mode refuses every model that isn't on this computer, before anything is sent", async t => {
  const { store, bodies } = await setup(t, answered);
  await store.chatSettings.set({ privateMode: true });
  await assert.rejects(ask(store, "openrouter:lab/model"), /Private mode is on/);
  await assert.rejects(ask(store, "sponsored:any"), /Private mode is on/);
  await assert.rejects(ask(store, "claude:sonnet"), /Private mode is on/);
  await assert.rejects(store.proofread("openai:gpt", "A summary."), /Private mode is on/);
  assert.equal(bodies.length, 0);
  assert.equal(await ask(store, "local:ollama:gpt-oss:20b"), "Local answer");
});

test("Private mode leaves out the shell from a chat folder's tools", async t => {
  const calls = [];
  const folderTools = {
    tools: [{ name: "read_file", description: "Read", parameters: { type: "object" } }, { name: "bash", description: "Run", parameters: { type: "object" } }],
    instruction: "Folder tools.", timeoutMs: () => 1000, close: async () => undefined,
    call: async name => { calls.push(name); return "ran"; },
  };
  const { store, bodies } = await setup(t, answered, { localTools: async () => folderTools });
  await store.chatSettings.set({ privateMode: true });
  await ask(store, "local:ollama:gpt-oss:20b", "List the files", "thread-" + crypto.randomUUID());
  const offered = bodies[0].tools.map(tool => tool.function.name);
  assert.ok(offered.includes("read_file"));
  assert.ok(!offered.includes("bash"));
  assert.match(bodies[0].messages[0].content, /you can't run commands/);
});

test("local reasoning effort is sent in the runtime's form, and dropped once if the server rejects it", async t => {
  const { store, bodies } = await setup(t, body => "reasoning_effort" in body
    ? Response.json({ error: "unknown field reasoning_effort" }, { status: 400 }) : answered());
  await store.chatSettings.set({ localEffort: "high" });
  assert.equal(await ask(store, "local:ollama:gpt-oss:20b"), "Local answer");
  assert.deepEqual(bodies.map(body => body.reasoning_effort), ["high", undefined]);
  await store.chatSettings.set({ localEffort: "default" });
  await ask(store, "local:ollama:gpt-oss:20b");
  assert.equal("reasoning_effort" in bodies.at(-1), false);
});

test("request preview shows the exact request, and nothing is sent until the user sends it", async t => {
  const previews = [];
  let send = false;
  const { store, bodies } = await setup(t, answered, { previewRequest: async preview => { previews.push(preview); return send; } });
  await store.chatSettings.set({ previewRequests: true, localEffort: "low" });
  await assert.rejects(ask(store, "local:ollama:gpt-oss:20b", "Secret plan"), /You didn't send this request\. Nothing reached the model\./);
  assert.equal(bodies.length, 0);
  const [shown] = previews;
  assert.equal(shown.destination, "http://127.0.0.1:11434/v1/chat/completions");
  assert.equal(shown.model, "gpt-oss:20b");
  assert.deepEqual(shown.fields, { reasoning_effort: "low" });
  assert.match(shown.system, /^You are Martyn/);
  assert.deepEqual(shown.messages, [{ role: "user", content: "Secret plan" }]);
  assert.match(shown.id, /^[0-9a-f-]{36}$/);
  send = true;
  assert.equal(await ask(store, "local:ollama:gpt-oss:20b", "Secret plan"), "Local answer");
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0].messages.at(-1).content, previews[1].messages.at(-1).content);
  // With preview on and no window to show it, nothing is sent.
  const { store: headless, bodies: none } = await setup(t, answered);
  await headless.chatSettings.set({ previewRequests: true });
  await assert.rejects(ask(headless, "local:ollama:gpt-oss:20b"), /no window to show the request/);
  assert.equal(none.length, 0);
});

test("a setting that can't be saved doesn't take effect, and an unreadable file turns protection on", async t => {
  const dir = await folder(t);
  // Starts from the defaults, then a file where the profile folder should be makes every write fail.
  const store = new ChatSettingsStore(join(dir, "profile"));
  await writeFile(join(dir, "profile"), "not a folder");
  await assert.rejects(store.set({ privateMode: true }));
  assert.equal(store.get().privateMode, false);
  // A settings file that exists but can't be read as a file.
  await mkdir(join(dir, "odd", "chat-settings.json"), { recursive: true });
  assert.deepEqual(new ChatSettingsStore(join(dir, "odd")).get(), { privateMode: true, previewRequests: true, localEffort: "default" });
});

test("a server that rejects the request without its optional fields too isn't asked again", async t => {
  const { store, bodies } = await setup(t, () => Response.json({ error: "bad request" }, { status: 400 }));
  await store.chatSettings.set({ localEffort: "high" });
  await assert.rejects(ask(store, "local:ollama:gpt-oss:20b"), /HTTP 400/);
  assert.deepEqual(bodies.map(body => body.reasoning_effort), ["high", undefined]);
});
