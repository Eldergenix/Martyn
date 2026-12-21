import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { build } from "esbuild";

async function load(entry) {
  const bundle = await build({ entryPoints: [entry], platform: "node", bundle: true, format: "esm", write: false });
  return import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
}
const { LocalModels } = await load("source/electron-main/nullwright/localModels.ts");
const { Providers } = await load("source/electron-main/nullwright/providers.ts");
const { catalogEntry } = await load("source/shared/localModels.ts");

/** A home folder with Muse Glimmer 1.5 installed the way its installer does, and two Ollama models on disk. */
async function home(t, { finished = true } = {}) {
  const root = await mkdtemp(join(tmpdir(), "nw-local-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const app = join(root, "Applications", "Muse Glimmer 1.5", ".venv", "bin");
  await mkdir(app, { recursive: true });
  await writeFile(join(app, "muse-inference"), "#!/bin/sh\n");
  await mkdir(join(root, ".local", "bin"), { recursive: true });
  const launcher = join(root, ".local", "bin", "glimmer");
  await writeFile(launcher, "#!/bin/zsh\nexec .venv/bin/muse-inference serve --port 8000\n");
  await writeFile(join(root, ".local", "bin", "ollama"), "#!/bin/sh\n");
  await chmod(join(root, ".local", "bin", "ollama"), 0o755);
  const model = join(root, ".cache", "huggingface", "hub", "models--meta-models--Muse-Glimmer-1.5-30B-ExecuTorch");
  await mkdir(join(model, finished ? "snapshots/abc123" : "blobs"), { recursive: true });
  const manifests = join(root, ".ollama", "models", "manifests", "registry.ollama.ai", "library");
  await mkdir(join(manifests, "qwen3.6"), { recursive: true });
  await writeFile(join(manifests, "qwen3.6", "35b-a3b"), "{}");
  await mkdir(join(manifests, "gpt-oss"), { recursive: true });
  await writeFile(join(manifests, "gpt-oss", "20b"), "{}");
  return { root, launcher };
}

function fakeChild() {
  const child = new EventEmitter();
  child.stderr = new PassThrough();
  child.exitCode = null;
  child.kill = () => {
    child.exitCode = 0;
    child.emit("exit", 0);
    child.stderr.end();
    child.emit("close", 0);
    return true;
  };
  return child;
}

/** A Muse server that loads for `loading` health checks, then serves `served`. Nothing listens until it is launched. */
function museServer({ loading = 1, served = "glimmer_1_5", running = false } = {}) {
  const state = { running, checks: 0, spawned: [], requests: [] };
  const fetch = async (url, options = {}) => {
    state.requests.push({ url: String(url), ...options });
    // Muse serves on port 8000 only. Probes of other runtimes' ports find nothing.
    if (!state.running || !String(url).startsWith("http://127.0.0.1:8000/")) throw new TypeError("fetch failed");
    if (String(url).endsWith("/health")) return state.checks++ < loading ? Response.json({ status: "unavailable" }, { status: 503 }) : Response.json({ status: "ok" });
    if (String(url).endsWith("/v1/models")) return Response.json({ data: [{ id: served }] });
    if (String(url).endsWith("/v1/chat/completions")) return Response.json({ choices: [{ message: { content: "Local answer" } }] });
    return new Response(null, { status: 404 });
  };
  const spawn = (command, args) => {
    state.spawned.push([command, ...args]);
    state.running = true;
    return state.child = fakeChild();
  };
  return { state, fetch, spawn };
}

test("finds Muse Glimmer and Ollama models on disk before their runtimes run", async t => {
  const { root } = await home(t);
  const local = new LocalModels({ home: root, env: { PATH: "" }, fetch: async () => { throw new TypeError("fetch failed"); },
    run: async () => { throw new Error("no lms"); } });
  const { routes, runtimes } = await local.detect();
  assert.deepEqual(runtimes, ["muse", "ollama"]);
  const byId = Object.fromEntries(routes.map(route => [route.id, route]));
  assert.equal(byId["local:muse:glimmer_1_5"].label, "Muse Glimmer 1.5 (30B)");
  assert.equal(byId["local:muse:glimmer_1_5"].url, "http://127.0.0.1:8000/v1");
  assert.equal(byId["local:muse:glimmer_1_5"].provider, "local");
  assert.equal(byId["local:ollama:qwen3.6:35b-a3b"].label, "Qwen 3.6-35B-A3B · qwen3.6:35b-a3b");
  assert.equal(byId["local:ollama:qwen3.6:35b-a3b"].url, "http://127.0.0.1:11434/v1");
  assert.equal(byId["local:ollama:gpt-oss:20b"].label, "GPT-OSS 20B · gpt-oss:20b");
  assert.ok(routes.every(route => route.inputPrice === 0 && route.outputPrice === 0));
});

test("an unfinished Glimmer download is not offered", async t => {
  const { root } = await home(t, { finished: false });
  const local = new LocalModels({ home: root, env: { PATH: "" }, fetch: async () => { throw new TypeError("fetch failed"); }, run: async () => "[]" });
  const { routes } = await local.detect();
  assert.ok(!routes.some(route => route.id.startsWith("local:muse:")));
});

test("picking Glimmer starts it with the installer's launcher, waits for it to load, and stops it on quit", async t => {
  const { root, launcher } = await home(t);
  const server = museServer({ loading: 2 });
  const local = new LocalModels({ home: root, env: { PATH: "" }, fetch: server.fetch, spawn: server.spawn, run: async () => "[]" });
  await local.detect();
  const route = local.route("local:muse:glimmer_1_5");
  const status = [];
  await local.ensure(route, undefined, text => status.push(text));
  assert.deepEqual(server.state.spawned, [[launcher, "--server"]]);
  assert.deepEqual(status, ["Starting Muse Glimmer 1.5 (30B) on this computer…"]);
  // Already serving: no second launch.
  await local.ensure(route);
  assert.equal(server.state.spawned.length, 1);
  local.stopStarted();
  assert.equal(server.state.child.exitCode, 0);
});

test("native Glimmer uses the selected weights and restores the original launcher after rollback", async t => {
  const { root, launcher } = await home(t);
  const server = museServer({ loading: 0 });
  const local = new LocalModels({ home: root, env: { PATH: "" }, fetch: server.fetch, spawn: server.spawn, run: async () => "[]" });
  const path = join(root, "learned.pte");
  local.tuning = { path, interrupt() {} };
  await local.detect();
  const route = local.route("local:muse:glimmer_1_5");
  await local.ensure(route);
  assert.equal(basename(server.state.spawned[0][0]), "muse-inference");
  assert.deepEqual(server.state.spawned[0].slice(-2), ["--model", path]);
  server.state.child.once("exit", () => { server.state.running = false; });
  local.tuning.path = undefined;
  await local.ensure(route);
  assert.deepEqual(server.state.spawned[1], [launcher, "--server"]);
  local.stopStarted();
});

test("a server the user started is waited for, not launched again", async t => {
  const { root } = await home(t);
  const server = museServer({ loading: 2, running: true });
  const local = new LocalModels({ home: root, env: { PATH: "" }, fetch: server.fetch, spawn: server.spawn, run: async () => "[]" });
  await local.detect();
  await local.ensure(local.route("local:muse:glimmer_1_5"));
  assert.deepEqual(server.state.spawned, []);
  local.stopStarted();
});

test("another program on Muse's port is reported instead of used", async t => {
  const { root } = await home(t);
  const server = museServer({ loading: 0, served: "some-other-model", running: true });
  const local = new LocalModels({ home: root, env: { PATH: "" }, fetch: server.fetch, spawn: server.spawn, run: async () => "[]" });
  await local.detect();
  await assert.rejects(local.ensure(local.route("local:muse:glimmer_1_5")), /Another program is using port 8000, serving some-other-model/);
  assert.deepEqual(server.state.spawned, []);
});

test("a launch that exits while loading fails with its last error line", async t => {
  const { root } = await home(t);
  const state = { spawned: 0 };
  const local = new LocalModels({ home: root, env: { PATH: "" }, run: async () => "[]",
    fetch: async () => { throw new TypeError("fetch failed"); },
    spawn: () => {
      state.spawned++;
      const child = fakeChild();
      setTimeout(() => { child.stderr.write("loading\nNot enough memory for the model\n"); child.exitCode = 1; child.emit("exit", 1); }, 10);
      return child;
    } });
  await local.detect();
  await assert.rejects(local.ensure(local.route("local:muse:glimmer_1_5")), /Muse Inference stopped while starting: Not enough memory for the model/);
  assert.equal(state.spawned, 1);
});

test("a chat on a local model starts it and sends the conversation to it without a key", async t => {
  const { root } = await home(t);
  const folder = await mkdtemp(join(tmpdir(), "nw-local-store-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const server = museServer({ loading: 1 });
  t.mock.method(globalThis, "fetch", server.fetch);
  const localModels = new LocalModels({ home: root, env: { PATH: "" }, fetch: server.fetch, spawn: server.spawn, run: async () => "[]" });
  const vault = { isEncryptionAvailable: () => true, encryptString: value => Buffer.from(value), decryptString: input => input.toString() };
  const store = new Providers(folder, vault, {}, undefined, { localModels });
  const connection = await store.refresh("local");
  assert.equal(connection.provider, "local");
  assert.equal(connection.connected, true);
  assert.match(connection.detail, /^3 models installed · Muse Inference, Ollama$/);
  const activity = [];
  const reply = await store.chat(crypto.randomUUID(), "local:muse:glimmer_1_5", [{ role: "user", content: "Good morning" }], "",
    undefined, undefined, undefined, undefined, undefined, "Manual", undefined, event => activity.push(event));
  assert.equal(reply, "Local answer");
  assert.equal(server.state.spawned.length, 1);
  const sent = server.state.requests.find(r => r.url === "http://127.0.0.1:8000/v1/chat/completions");
  assert.ok(sent);
  assert.equal(sent.headers.Authorization, undefined);
  assert.equal(JSON.parse(sent.body).model, "glimmer_1_5");
  assert.deepEqual(activity.map(e => e.op === "add" ? e.item.title + " " + e.item.target : e.patch.status), ["Starting Muse Glimmer 1.5 (30B)", "done"]);
  localModels.stopStarted();
});

async function glimmerChat(t, answer, gate = {}, devKeys = {}) {
  const { root } = await home(t);
  const server = museServer({ loading: 0, running: true });
  const localModels = new LocalModels({ home: root, env: { PATH: "" }, fetch: server.fetch, run: async () => "[]" });
  await localModels.detect();
  const store = new Providers(root, { isEncryptionAvailable: () => false }, devKeys, undefined, { localModels, ...gate });
  const sent = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "http://127.0.0.1:8000/v1/chat/completions");
    sent.push(JSON.parse(options.body));
    return answer(sent.length);
  });
  const ask = (thread, write, activity) => store.chat(crypto.randomUUID(), "local:muse:glimmer_1_5",
    [{ role: "user", content: "Read sample.txt" }], "My notes", undefined, write, undefined, undefined,
    "thread-" + thread, "Manual", thread, activity);
  return { store, ask, sent, runtime: server.state };
}

test("Muse project background cannot become a standalone user turn or enter system instructions", async t => {
  const { store, sent } = await glimmerChat(t, () => Response.json({ choices: [{ message: { content: "Ready" } }] }));
  const thread = crypto.randomUUID();
  const scope = "project-" + crypto.randomUUID();
  const first = { role: "user", content: "Spell the word pear." };
  const next = { role: "user", content: "Now spell peach." };
  for (const messages of [[first], [first, { role: "assistant", content: "Pear" }, next]])
    await store.chat(crypto.randomUUID(), "local:muse:glimmer_1_5", messages, "", undefined, undefined, undefined, undefined,
      scope, "Manual", thread, () => {}, undefined, undefined, undefined, { coordinator: false, context: "Goal: APRICOT" });
  assert.deepEqual(sent[0].messages.map(m => m.role), ["system", "user"]);
  assert.doesNotMatch(sent[0].messages[0].content, /APRICOT/);
  assert.match(sent[0].messages[1].content, /APRICOT[\s\S]*Spell the word pear\.$/);
  assert.deepEqual(sent[1].messages.slice(1), [sent[0].messages[1], { role: "assistant", content: "Pear" }, next]);
});

test("project chat only recalls earlier answers with auto memory enabled and relevant evidence", async t => {
  const { AgentWiki } = await load("source/electron-main/nullwright/agentWiki.ts");
  const root = await mkdtemp(join(tmpdir(), "martyn-recall-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { store, sent } = await glimmerChat(t, () => Response.json({ choices: [{ message: { content: "Ready" } }] }));
  const scope = "project-" + crypto.randomUUID();
  const agents = { chatWiki: (key, thread, id, task) =>
    AgentWiki.start(root, key, { thread, id, task, notes: "", mode: "Chat" }) };
  const prompt = "Reply only PEAR. No tools.";
  for (const text of ["APRICOT", "The pear variety is Bartlett."]) {
    const wiki = agents.chatWiki(scope, crypto.randomUUID(), crypto.randomUUID(), prompt);
    wiki.report("Chat", text);
    wiki.finish("completed");
  }
  const learning = { memory: { enabled: true, recall: () => ({ label: "local", evidence: "Local example" }), used() {} }, used() {} };
  for (const autoMemory of [false, true])
    await store.chat(crypto.randomUUID(), "local:muse:glimmer_1_5", [{ role: "user", content: prompt }],
      "", undefined, undefined, undefined, undefined, scope, "Manual", crypto.randomUUID(), () => {},
      learning, undefined, agents, { coordinator: false, context: "Orchard", autoMemory });
  assert.match(sent[0].messages.at(-1).content, /Orchard[\s\S]*Reply only PEAR/);
  assert.doesNotMatch(JSON.stringify(sent[0]), /APRICOT|Bartlett|Local example/);
  assert.match(JSON.stringify(sent[1]), /Bartlett/);
  assert.match(JSON.stringify(sent[1]), /Local example/);
  assert.doesNotMatch(JSON.stringify(sent[1]), /APRICOT/);
});

test("Glimmer keeps recalled evidence and previous local answers outside the tool loop", async t => {
  const { store, sent } = await glimmerChat(t, n => Response.json({ choices: [{ message: {
    content: n === 1 ? "<load_tools/>" : "Ready",
  } }] }), {
    localTools: async () => ({
      tools: [{ name: "read_file", description: "Read a file", parameters: { type: "object" } }],
      instruction: "Folder rules.", timeoutMs: () => 1000, close: async () => {}, call: async () => "Sample",
    }),
  });
  const thread = crypto.randomUUID();
  const messages = [{ role: "user", content: "Old", localOnly: true }, { role: "assistant", content: "Private exchange", localOnly: true },
    { role: "user", content: "Read sample.txt" }];
  const memory = { enabled: true, recall: () => ({ label: "Source", evidence: "Local fact" }), used: () => assert.fail("tool reply") };
  await store.chat(crypto.randomUUID(), "local:muse:glimmer_1_5", messages, "", undefined, undefined, undefined, undefined,
    "thread-" + thread, "Manual", thread, () => {}, { memory, used: () => assert.fail("tool reply") });
  assert.match(JSON.stringify(sent[0].messages), /Local fact/);
  assert.match(JSON.stringify(sent[0].messages), /Private exchange/);
  assert.ok(sent.length > 1 && sent[1].tools);
  assert.doesNotMatch(JSON.stringify(sent.slice(1)), /Local fact|Private exchange/);
});

test("Glimmer streams only answer text and reuses a Muse session only within one chat and privacy mode", async t => {
  const events = [{ reasoning_content: "internal" }, { content: "Good " }, { content: "morning" }];
  const { store, ask, sent } = await glimmerChat(t, () => new Response(
    events.map(delta => "data: " + JSON.stringify({ choices: [{ delta }] }) + "\n\n").join("") + "data: [DONE]\n\n",
    { headers: { "content-type": "text/event-stream" } }));
  const thread = crypto.randomUUID(), text = [];
  assert.equal(await ask(thread, delta => text.push(delta)), "Good morning");
  assert.deepEqual(text, ["Good ", "morning"]);
  assert.equal(sent[0].stream, true);
  assert.equal(sent[0].reasoning_effort, "low");
  assert.ok(sent[0].session_id);
  await store.chatSettings.set({ localEffort: "high" });
  await ask(thread, () => {});
  assert.equal(sent[1].session_id, sent[0].session_id);
  assert.equal(sent[1].reasoning_effort, "high");
  await store.chatSettings.set({ localEffort: "model" });
  await ask(crypto.randomUUID(), () => {});
  assert.notEqual(sent[2].session_id, sent[0].session_id);
  assert.ok(!("reasoning_effort" in sent[2]));
  await store.chatSettings.set({ privateMode: true });
  await ask(thread, () => {});
  assert.notEqual(sent[3].session_id, sent[0].session_id);
});

test("a rapid Muse chat switch retries only the busy cache release", async t => {
  const { root } = await home(t);
  const server = museServer({ running: true, loading: 0 });
  const attempts = [];
  const local = new LocalModels({ home: root, env: { PATH: "" }, run: async () => "[]", fetch: async (url, options) => {
    if (options?.method !== "DELETE") return server.fetch(url, options);
    attempts.push(url);
    return new Response(null, { status: [429, 409, 200, 403][attempts.length - 1] });
  } });
  await local.detect();
  const route = local.route("local:muse:glimmer_1_5");
  const sent = [];
  const ask = id => route.withSession(id, undefined, async () => sent.push(id));
  await ask("first");
  await ask("second");
  await assert.rejects(ask("third"), /HTTP 403/);
  assert.deepEqual(sent, ["first", "second"]);
  assert.deepEqual(attempts.map(url => url.split("/").pop()), ["first", "first", "first", "second"]);
});

test("a single-slot Muse server keeps follow-ups warm and releases the previous cache before switching chats", async t => {
  let endFirst, started;
  const firstRequest = new Promise(resolve => { started = resolve; });
  const release = new Promise(resolve => { endFirst = resolve; });
  const released = () => runtime.requests.filter(r => r.method === "DELETE").map(r => r.url);
  const { store, ask, sent, runtime } = await glimmerChat(t, async n => {
    if (n === 1) { started(); await release; }
    return Response.json({ choices: [{ message: { content: "Ready" } }] });
  });
  const a = crypto.randomUUID(), b = crypto.randomUUID();
  const first = ask(a);
  await firstRequest;
  const follow = ask(a), other = ask(b);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(sent.length, 1);
  assert.deepEqual(released(), []);
  endFirst();
  await Promise.all([first, follow, other]);
  const url = session => "http://127.0.0.1:8000/v1/sessions/" + session;
  assert.deepEqual(released(), [url(sent[0].session_id)]);
  await store.proofread("local:muse:glimmer_1_5", "Example text");
  assert.deepEqual(released(), [url(sent[0].session_id), url(sent[2].session_id)]);
  assert.equal(sent[3].session_id, undefined);
});

test("Glimmer can answer without the full catalog and must get approval for the expanded request before using tools", async t => {
  const previews = [], calls = [];
  const answer = message => Response.json({ choices: [{ message }] });
  const tool = name => answer({ tool_calls: [{ id: "one", function: { name, arguments: "{}" } }] });
  const { ask, store, sent } = await glimmerChat(t, n => {
    if (n === 1) return answer({ content: "Hello" });
    if (n === 2 || n === 3) return tool("load_tools");
    if (n === 4) return tool("read_file");
    return answer({ content: "Complete" });
  }, {
    previewRequest: async preview => { previews.push(preview); return previews.length !== 3; },
    localTools: async () => ({
      tools: ["read_file", "bash"].map(name => ({ name, description: name, parameters: { type: "object" } })),
      instruction: "Folder rules.", timeoutMs: () => 1000, close: async () => {},
      call: async name => { calls.push(name); return "Sample"; },
    }),
  });
  await store.chatSettings.set({ privateMode: true, previewRequests: true });
  const thread = crypto.randomUUID();
  assert.equal(await ask(thread), "Hello");
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].tools.map(tool => tool.function.name), ["load_tools"]);
  assert.match(sent[0].tools[0].function.description, /read_file/);
  assert.doesNotMatch(sent[0].tools[0].function.description, /bash/);
  assert.match(sent[0].messages[0].content, /My notes/);
  await assert.rejects(ask(thread), /didn't send/);
  assert.equal(sent.length, 2);
  assert.deepEqual(calls, []);
  assert.equal(await ask(thread), "Complete");
  assert.equal(sent[3].messages[0].content, previews[4].system);
  assert.match(previews[4].system, /Folder rules/);
  assert.ok(previews[4].tools.some(tool => tool.name === "read_file"));
  assert.ok(!sent[3].tools.some(tool => tool.function.name === "bash"));
  assert.deepEqual(calls, ["read_file"]);
  assert.equal(sent[4].messages.at(-1).content, "Sample");
});

test("ordinary Muse replies do not wait for a configured remote tool service", async t => {
  const { ask, sent } = await glimmerChat(t, () => Response.json({ choices: [{ message: { content: "Hello" } }] }),
    {}, { notholy: "test-only" });
  assert.equal(await ask(crypto.randomUUID(), undefined, () => {}), "Hello");
  assert.equal(globalThis.fetch.mock.callCount(), 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].model, "glimmer_1_5");
});

test("Muse streams ordinary text with tools available and keeps a split tool request out of the chat", async t => {
  const previews = [], shown = [], calls = [];
  const stream = chunks => new Response(chunks.map((content, i) =>
    "data: " + JSON.stringify({ choices: [{ delta: { content }, finish_reason: i === chunks.length - 1 ? "stop" : null }] }) +
    "\n\n").join("") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
  const { ask, store, sent } = await glimmerChat(t, n => {
    if (n === 1) return stream(["<", "p>", "Hello</p>"]);
    if (n === 2) return stream(["\n<lo", "ad_tools", "/>\n", "<atem:function_calls>", "<atem:invoke name=\"bash\">"]);
    if (n === 3) return Response.json({ choices: [{ message: {
      tool_calls: [{ id: "one", function: { name: "read_file", arguments: "{}" } }],
    } }] });
    return stream(["Done"]);
  }, {
    previewRequest: async preview => { previews.push(preview); return true; },
    localTools: async () => ({
      tools: [{ name: "read_file", description: "Read a file", parameters: { type: "object" } }],
      instruction: "Folder rules.", timeoutMs: () => 1000, close: async () => {},
      call: async name => { calls.push(name); return "Sample"; },
    }),
  });
  await store.chatSettings.set({ privateMode: true, previewRequests: true });
  const thread = crypto.randomUUID();
  const activity = event => {
    if (event.op === "add" && event.item.type === "text") shown.push(event.item.text);
    if (event.op === "append") shown.push(event.text);
  };
  assert.equal(await ask(thread, undefined, activity), "<p>Hello</p>");
  assert.deepEqual(shown, ["<p>", "Hello</p>"]);
  assert.equal(sent.length, 1);
  assert.ok(!sent[0].tools && !sent[0].tool_choice);
  assert.equal(await ask(thread, undefined, activity), "Done");
  assert.deepEqual(shown, ["<p>", "Hello</p>", "Done"]);
  assert.deepEqual(calls, ["read_file"]);
  assert.equal(previews.length, 3);
  assert.match(previews[2].system, /Folder rules/);
  assert.equal(sent[2].messages[0].content, previews[2].system);
  assert.equal(sent[3].messages.at(-1).content, "Sample");
});

test("a removed local model asks for a refresh instead of starting anything", async t => {
  const { root } = await home(t);
  const folder = await mkdtemp(join(tmpdir(), "nw-local-store-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const server = museServer();
  const localModels = new LocalModels({ home: root, env: { PATH: "" }, fetch: server.fetch, spawn: server.spawn, run: async () => "[]" });
  const store = new Providers(folder, { isEncryptionAvailable: () => true }, {}, undefined, { localModels });
  await assert.rejects(store.startLocalModel("local:ollama:missing:1b"), /no longer installed/);
  await assert.rejects(store.startLocalModel("openrouter:lab/model"), /Select an available local model/);
  assert.deepEqual(server.state.spawned, []);
});

test("installed model names match their catalog entry", () => {
  assert.equal(catalogEntry("qwen3.6:35b-a3b")?.id, "qwen3.6-35b-a3b");
  assert.equal(catalogEntry("Qwen4-35B-A3B-Instruct-Q4_K_M")?.id, "qwen4-35b-a3b");
  assert.equal(catalogEntry("glimmer_1_5")?.id, "muse-glimmer-1.5-30b");
  assert.equal(catalogEntry("lmstudio-community/gemma-4-26b-a4b-it")?.id, "gemma-4-26b-a4b-it");
  assert.equal(catalogEntry("qwen3.5:4b")?.id, "qwen3.5-4b");
  assert.equal(catalogEntry("llama3:8b"), undefined);
  // A namespace that happens to contain a catalog name doesn't count.
  assert.equal(catalogEntry("gpt-oss-20b/llama3:8b"), undefined);
  assert.equal(catalogEntry("mlx-community/gemma-4-26b-a4b-it-4bit")?.id, "gemma-4-26b-a4b-it");
});

const shared = await load("source/shared/localModels.ts");
const bench = await load("source/electron-main/nullwright/benchmarks.ts");
const entry = id => shared.localCatalog.find(item => item.id === id);
const mac = (memoryGB, freeDiskGB = 500) => ({ memoryGB, freeDiskGB, platform: "darwin", arch: "arm64" });

test("Get is offered only when the weights and headroom fit this computer", () => {
  assert.deepEqual(shared.canRun(entry("qwen4-35b-a3b"), mac(36)), { ok: true });
  assert.deepEqual(shared.canRun(entry("qwen4-35b-a3b"), mac(16)), { ok: false, reason: "Needs 32 GB of memory. This computer has 16 GB." });
  // Every catalog model fits the 36 GB Mac the list is chosen for.
  assert.ok(shared.localCatalog.every(item => shared.canRun(item, mac(36)).ok));
  assert.equal(shared.canRun(entry("phi-4-reasoning-plus"), mac(16)).ok, true);
  assert.equal(shared.canRun(entry("gpt-oss-20b"), mac(16)).ok, false);
  assert.deepEqual(shared.canRun(entry("qwen3.5-4b"), mac(8.59)), { ok: true });
  // Models may download to another disk, so a full home disk warns but doesn't block Get.
  assert.deepEqual(shared.canRun(entry("gpt-oss-20b"), mac(36, 10)),
    { ok: true, note: "Needs about 14 GB where the model downloads. Your home folder's disk has 10 GB free." });
  // Glimmer's ExecuTorch builds need Metal on Apple silicon or CUDA on Linux.
  assert.equal(shared.canRun(entry("muse-glimmer-1.5-30b"), { ...mac(64), arch: "x64" }).ok, false);
  assert.equal(shared.canRun(entry("muse-glimmer-1.5-30b"), { memoryGB: 64, platform: "linux", arch: "x64", cuda: true }).ok, true);
  assert.equal(shared.canRun(entry("muse-glimmer-1.5-30b"), { memoryGB: 64, platform: "linux", arch: "x64", cuda: false }).ok, false);
  assert.equal(shared.canRun(entry("muse-glimmer-1.5-30b"), { memoryGB: 64, platform: "linux", arch: "x64" }).ok, false);
  // Other models don't need CUDA.
  assert.equal(shared.canRun(entry("qwen4-35b-a3b"), { memoryGB: 64, platform: "linux", arch: "x64" }).ok, true);
  assert.ok(shared.localCatalog.every(item => /^[\w.-]+\/[\w.-]+$/.test(item.repo) && item.license.url.startsWith("https://")));
});

test("catalog benchmarks come from BenchLM for the catalog slug, and only cited sources can be opened", async t => {
  const requested = [];
  t.mock.method(globalThis, "fetch", async url => {
    requested.push(String(url));
    return Response.json({
      lastUpdated: "2026-12-19",
      model: { model: "Qwen4-35B-A3B", slug: "qwen4-35b-a3b", publicScore: 57.7, publicRank: 76, publicRankTotal: 226, evidenceStatus: "supported" },
      categories: [{ label: "Coding", score: 61.8, rank: 54, total: 189 }, { label: "Multimodal", score: null }],
      benchmarks: [
        { name: "SWE-bench Verified", categoryLabel: "Coding", formatted: "70.1%", verificationLabel: "Reported by Alibaba",
          source: { label: "Qwen4 blog", url: "https://qwen.ai/blog/qwen4" } },
        { name: "Odd", categoryLabel: "Coding", formatted: "1%", source: { url: "javascript:alert(1)" } },
      ],
    });
  });
  const data = await bench.localBenchmarks("qwen4-35b-a3b");
  assert.deepEqual(requested, ["https://benchlm.ai/api/data/benchmarks?model=qwen4-35b-a3b"]);
  assert.deepEqual(data.rank, { position: 76, total: 226, score: 57.7, estimated: false });
  assert.deepEqual(data.categories, [{ name: "Coding", score: 61.8, rank: 54, total: 189 }]);
  assert.deepEqual(data.results[0].source, { label: "Qwen4 blog", url: "https://qwen.ai/blog/qwen4" });
  assert.equal(data.results[1].source, undefined);
  // Cached for the hour: Settings asks for every model each time it opens.
  await bench.localBenchmarks("qwen4-35b-a3b");
  assert.equal(requested.length, 1);
  assert.equal(bench.localLink("https://qwen.ai/blog/qwen4"), true);
  assert.equal(bench.localLink("https://huggingface.co/Qwen/Qwen4-35B-A3B"), true);
  assert.equal(bench.localLink("https://benchlm.ai/models/qwen4-35b-a3b"), true);
  assert.equal(bench.localLink("javascript:alert(1)"), false);
  assert.equal(bench.localLink("https://example.com/download"), false);
  await assert.rejects(bench.localBenchmarks("some-other-model"), /Unknown local model/);
});

test("a model BenchLM hasn't ranked shows its maker's published results without a request", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("no request expected"); });
  const data = await bench.localBenchmarks("nemotron-3.5-lightning");
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(data.rank, undefined);
  assert.equal(data.results.find(r => r.name === "SWE-bench Verified").value, "51.56");
  assert.equal(data.results[0].verification, "Reported by NVIDIA");
  assert.equal(bench.localLink("https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Lightning-30B-A3B-BF16"), true);
});

/** A home with llama.cpp and MLX installed, one GGUF in llama.cpp's cache and one MLX model in the Hugging Face cache. */
async function runtimesHome(t) {
  const root = await mkdtemp(join(tmpdir(), "nw-runtimes-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bin = join(root, ".local", "bin");
  await mkdir(bin, { recursive: true });
  for (const name of ["llama-server", "mlx_lm.server"]) { await writeFile(join(bin, name), "#!/bin/sh\n"); await chmod(join(bin, name), 0o755); }
  const cache = join(root, "llama-cache");
  await mkdir(cache, { recursive: true });
  for (const name of ["Qwen4-35B-A3B-Q4_K_M.gguf", "mmproj-Qwen4-F16.gguf", "big-00001-of-00002.gguf", "big-00002-of-00002.gguf"])
    await writeFile(join(cache, name), "GGUF");
  await mkdir(join(root, ".cache", "huggingface", "hub", "models--mlx-community--gemma-4-26b-a4b-it-4bit", "snapshots", "a1"), { recursive: true });
  return { root, env: { PATH: "", LLAMA_CACHE: cache } };
}

/** vLLM on port 8000 and Jan on port 1337, each serving one model, when `up` says so. */
function runningServers(up = { vllm: true, jan: true }) {
  return async url => {
    const text = String(url);
    if (up.vllm && text === "http://127.0.0.1:8000/v1/models") return Response.json({ data: [{ id: "Qwen/Qwen3.8-27B", owned_by: "vllm" }] });
    if (up.jan && text === "http://127.0.0.1:1337/v1/models") return Response.json({ data: [
      { id: "jan-nano-4b", owned_by: "llamacpp" }, { id: "gpt-5", owned_by: "openai" }, { id: "claude-sonnet", owned_by: "anthropic" }] });
    throw new TypeError("fetch failed");
  };
}

test("finds llama.cpp and MLX models on disk, and vLLM and Jan while they run", async t => {
  const { root, env } = await runtimesHome(t);
  const local = new LocalModels({ home: root, env, fetch: runningServers(), run: async () => "[]" });
  const { routes, runtimes } = await local.detect();
  assert.deepEqual(runtimes, ["llamacpp", "mlx", "vllm", "jan"]);
  const byId = Object.fromEntries(routes.map(route => [route.id, route]));
  // Vision projectors and later parts of a split model aren't offered.
  assert.deepEqual(routes.filter(r => r.id.startsWith("local:llamacpp:")).map(r => r.id).sort(),
    ["local:llamacpp:Qwen4-35B-A3B-Q4_K_M", "local:llamacpp:big-00001-of-00002"]);
  assert.equal(byId["local:llamacpp:Qwen4-35B-A3B-Q4_K_M"].url, "http://127.0.0.1:8080/v1");
  assert.equal(byId["local:llamacpp:Qwen4-35B-A3B-Q4_K_M"].label, "Qwen4-35B-A3B · Qwen4-35B-A3B-Q4_K_M");
  assert.equal(byId["local:mlx:mlx-community/gemma-4-26b-a4b-it-4bit"].url, "http://127.0.0.1:8081/v1");
  assert.equal(byId["local:vllm:Qwen/Qwen3.8-27B"].url, "http://127.0.0.1:8000/v1");
  assert.match(byId["local:vllm:Qwen/Qwen3.8-27B"].description, /Keep vLLM running to use it\.$/);
  assert.equal(byId["local:jan:jan-nano-4b"].url, "http://127.0.0.1:1337/v1");
  // Jan's cloud providers aren't local models.
  assert.deepEqual(routes.filter(r => r.id.startsWith("local:jan:")).map(r => r.id), ["local:jan:jan-nano-4b"]);
  // Muse's own server on port 8000 isn't taken for vLLM.
  const muse = new LocalModels({ home: root, env, run: async () => "[]",
    fetch: async url => String(url) === "http://127.0.0.1:8000/v1/models" ? Response.json({ data: [{ id: "glimmer_1_5", owned_by: "muse" }] }) : Promise.reject(new TypeError("fetch failed")) });
  assert.ok(!(await muse.detect()).routes.some(route => route.id.startsWith("local:vllm:")));
});

test("llama.cpp starts with the model's file and template, and Martyn's own server is replaced for another model", async t => {
  const { root, env } = await runtimesHome(t);
  const state = { serving: undefined, spawned: [] };
  const local = new LocalModels({ home: root, env, run: async () => "[]",
    fetch: async url => {
      if (String(url) !== "http://127.0.0.1:8080/v1/models" || !state.serving) throw new TypeError("fetch failed");
      return Response.json({ data: [{ id: state.serving }] });
    },
    spawn: (command, args) => {
      state.spawned.push([basename(command), ...args]);
      const child = fakeChild();
      state.serving = args[args.indexOf("--alias") + 1];
      const kill = child.kill;
      child.kill = () => { state.serving = undefined; return kill(); };
      return child;
    } });
  await local.detect();
  await local.ensure(local.route("local:llamacpp:Qwen4-35B-A3B-Q4_K_M"));
  assert.deepEqual(state.spawned[0], ["llama-server", "-m", join(env.LLAMA_CACHE, "Qwen4-35B-A3B-Q4_K_M.gguf"),
    "--alias", "Qwen4-35B-A3B-Q4_K_M", "--host", "127.0.0.1", "--port", "8080", "--jinja"]);
  await local.ensure(local.route("local:llamacpp:big-00001-of-00002"));
  assert.equal(state.spawned.length, 2);
  assert.equal(state.serving, "big-00001-of-00002");
  local.stopStarted();
  assert.equal(state.serving, undefined);
});

test("MLX starts on its own port without downloading, and vLLM and Jan are never launched", async t => {
  const { root, env } = await runtimesHome(t);
  const up = { vllm: true, jan: true, mlx: false };
  const servers = runningServers(up), spawned = [];
  const local = new LocalModels({ home: root, env, run: async () => "[]",
    fetch: async url => up.mlx && String(url) === "http://127.0.0.1:8081/v1/models" ? Response.json({ data: [] }) : servers(url),
    spawn: (command, args, options) => { spawned.push([basename(command), ...args, options.env.HF_HUB_OFFLINE]); up.mlx = true; return fakeChild(); } });
  await local.detect();
  await local.ensure(local.route("local:mlx:mlx-community/gemma-4-26b-a4b-it-4bit"));
  assert.deepEqual(spawned, [["mlx_lm.server", "--host", "127.0.0.1", "--port", "8081", "1"]]);
  up.vllm = false;
  await assert.rejects(local.ensure(local.route("local:vllm:Qwen/Qwen3.8-27B")), /^Error: vLLM isn't running\. Start it, then send again\.$/);
  await assert.rejects(local.ensure({ ...local.route("local:jan:jan-nano-4b"), id: "local:jan:other", model: "other" }),
    /Jan isn't serving other now\. Load it in Jan, then send again\./);
  assert.equal(spawned.length, 1);
  local.stopStarted();
});

test("Test model asks for one tool call and reports whether the model made it", async t => {
  const { root } = await home(t);
  const server = museServer({ loading: 0, running: true });
  let reply = { tool_calls: [{ id: "c1", type: "function", function: { name: "report_status", arguments: '{"status":"ready"}' } }] };
  const fetch = async (url, options) => String(url).endsWith("/chat/completions")
    ? (server.state.requests.push({ url: String(url), ...options }), Response.json({ choices: [{ message: reply }] })) : server.fetch(url, options);
  const local = new LocalModels({ home: root, env: { PATH: "" }, fetch, spawn: server.spawn, run: async () => "[]" });
  await local.detect();
  const route = local.route("local:muse:glimmer_1_5");
  const passed = await local.test(route);
  assert.equal(passed.tools, true);
  assert.equal(passed.detail, "Chat and tool calls work.");
  const sent = JSON.parse(server.state.requests.find(r => r.url.endsWith("/chat/completions")).body);
  assert.equal(sent.tools[0].function.name, "report_status");
  assert.equal(sent.messages.length, 2);
  reply = { content: "Status: ready." };
  const text = await local.test(route);
  assert.deepEqual([text.answered, text.tools], [true, false]);
  assert.match(text.detail, /answered in text instead of calling the tool.*It said: Status: ready\./);
  assert.deepEqual(server.state.spawned, []);
});

test("Ollama cloud models aren't offered as local models, whether listed by the server or found on disk", async t => {
  const { root } = await home(t);
  const manifests = join(root, ".ollama", "models", "manifests", "registry.ollama.ai", "library");
  await mkdir(join(manifests, "gpt-oss"), { recursive: true });
  await writeFile(join(manifests, "gpt-oss", "120b-cloud"), "{}");
  await mkdir(join(manifests, "kimi-k2"), { recursive: true });
  await writeFile(join(manifests, "kimi-k2", "cloud"), "{}");
  const offline = new LocalModels({ home: root, env: { PATH: "" }, fetch: async () => { throw new TypeError("fetch failed"); }, run: async () => "[]" });
  const onDisk = (await offline.detect()).routes.map(route => route.id).filter(id => id.startsWith("local:ollama:"));
  assert.deepEqual(onDisk.sort(), ["local:ollama:gpt-oss:20b", "local:ollama:qwen3.6:35b-a3b"]);
  const serving = new LocalModels({ home: root, env: { PATH: "" }, run: async () => "[]",
    fetch: async url => String(url) === "http://127.0.0.1:11434/api/tags" ? Response.json({ models: [
      { name: "gpt-oss:20b", size: 13 }, { name: "gpt-oss:120b-cloud" }, { name: "deepseek-v3.1:671b", remote_host: "https://ollama.com:443", remote_model: "deepseek-v3.1:671b" },
    ] }) : Promise.reject(new TypeError("fetch failed")) });
  assert.deepEqual((await serving.detect()).routes.map(route => route.id).filter(id => id.startsWith("local:ollama:")), ["local:ollama:gpt-oss:20b"]);
});

test("a second model on the same runtime waits for the first to start, then replaces it", async t => {
  const { root, env } = await runtimesHome(t);
  const state = { serving: undefined, spawned: [] };
  const local = new LocalModels({ home: root, env, run: async () => "[]",
    fetch: async url => {
      if (String(url) !== "http://127.0.0.1:8080/v1/models" || !state.serving) throw new TypeError("fetch failed");
      return Response.json({ data: [{ id: state.serving }] });
    },
    spawn: (command, args) => {
      state.spawned.push(args[args.indexOf("--alias") + 1]);
      const child = fakeChild(), alias = args[args.indexOf("--alias") + 1];
      // Loading takes a moment; a stopped server never comes up.
      setTimeout(() => { if (child.exitCode === null) state.serving = alias; }, 30);
      const kill = child.kill;
      child.kill = () => { if (state.serving === alias) state.serving = undefined; return kill(); };
      return child;
    } });
  await local.detect();
  const first = local.ensure(local.route("local:llamacpp:Qwen4-35B-A3B-Q4_K_M"));
  const second = local.ensure(local.route("local:llamacpp:big-00001-of-00002"));
  await first;
  await second;
  // The second request returns only once its own model serves, not when the first one does.
  assert.equal(state.serving, "big-00001-of-00002");
  assert.deepEqual(state.spawned, ["Qwen4-35B-A3B-Q4_K_M", "big-00001-of-00002"]);
  local.stopStarted();
});

test("Test model tells a dropped connection from a timeout", async t => {
  const { root } = await home(t);
  const server = museServer({ loading: 0, running: true });
  const fetch = async (url, options) => String(url).endsWith("/chat/completions") ? Promise.reject(new TypeError("fetch failed")) : server.fetch(url, options);
  const local = new LocalModels({ home: root, env: { PATH: "" }, fetch, spawn: server.spawn, run: async () => "[]" });
  await local.detect();
  const result = await local.test(local.route("local:muse:glimmer_1_5"));
  assert.equal(result.detail, "Lost the connection to Muse Inference while it answered.");
  // Stopping before the reply is a Stop, not a failed check.
  const stop = new AbortController();
  stop.abort();
  await assert.rejects(local.test(local.route("local:muse:glimmer_1_5"), stop.signal), /Stopped\./);
});

test("a benchmark source address longer than the limit is left out, not cut short", async t => {
  const long = "https://example.org/" + "a".repeat(200);
  t.mock.method(globalThis, "fetch", async () => Response.json({
    lastUpdated: "2026-12-19", model: { slug: "gemma-4-26b-a4b" }, categories: [],
    benchmarks: [{ name: "Long", categoryLabel: "Coding", formatted: "1%", source: { label: "Long", url: long } }],
  }));
  const data = await bench.localBenchmarks("gemma-4-26b-a4b-it");
  assert.equal(data.results[0].source, undefined);
  assert.equal(bench.localLink(long.slice(0, 180)), false);
});
