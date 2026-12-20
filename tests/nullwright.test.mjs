import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build } from "esbuild";
import { draft, importReport, markdown } from "../frontend/src/bounty/reports.ts";
import { checkState, pullRequestURL } from "../source/electron-main/nullwright/pullRequest.ts";

const bundle = await build({
  entryPoints: ["source/electron-main/nullwright/providers.ts"],
  platform: "node", bundle: true, write: false, format: "esm",
});
const { Providers } = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));

test("Cantina and Immunefi reports keep local details separate from the edited summary", () => {
  for (const format of ["cantina", "immunefi"]) {
    const report = { ...draft(format), title: "Example", summary: "An existing report.", preamble: "<!-- form -->\n" };
    report.body += "## Appendix\n\nLocal notes only.\n";
    const text = markdown(report);
    const loaded = importReport(text.replaceAll("\n", "\r\n"));
    assert.equal(loaded.summary, report.summary);
    assert.equal(loaded.format, format);
    assert.equal(markdown(loaded), text);
  }
  assert.throws(() => importReport("# Other file\nNo sections."));
});

test("model catalog persists only protected keys, routes the chosen model and removes revoked routes", async t => {
  const path = await mkdtemp(join(tmpdir(), "nw-test-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  const key = "example-credential";
  const vault = {
    isEncryptionAvailable: () => true,
    encryptString(value) { assert.equal(value, key); return Buffer.from("sealed"); },
    decryptString(buffer) { assert.equal(buffer.toString(), "sealed"); return key; },
  };
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url, ...options });
    if (options.headers.Authorization !== "Bearer " + key) return new Response("", { status: 401 });
    if (url.endsWith("/chat/completions")) return Response.json({ choices: [{ message: { content: "Edited" } }] });
    if (url.endsWith("/credits")) return Response.json({ object: "credits" });
    if (url.endsWith("/models")) return Response.json({ data: [{ id: "writer" }, { id: "writer" }, { id: "embedding" }] });
    const endpoint = (name, host, state = "running") => ({
      name, status: { url: "https://" + host, state }, model: { repository: "org/text", task: "text-generation" },
    });
    if (url.includes("cursor=two")) return Response.json({ items: [endpoint("dedicated", "region.aws.endpoints.huggingface.cloud")] });
    return Response.json({ nextCursor: "two", items: [
      endpoint("wrong-host", "endpoints.huggingface.cloud.example.com"), endpoint("off", "off.endpoints.huggingface.cloud", "paused"),
    ] });
  });
  const store = new Providers(path, vault);
  await assert.rejects(store.configure("huggingface", key, "../wrong"), /organization/);
  for (const provider of ["abliteration", "notholy", "huggingface"]) {
    const response = await store.configure(provider, key, "Nex-T1");
    assert.equal(response.models.length, 1);
    assert.ok(!JSON.stringify(response).includes(key));
    assert.ok(!JSON.stringify(response).includes("https:"));
    const catalog = await new Providers(path, vault).refresh(provider);
    assert.deepEqual(catalog.models, response.models);
    const { id } = catalog.models[0];
    await assert.rejects(store.configure(provider, "invalid", "Nex-T1"), /denied/);
    assert.equal(await store.proofread(id, "A sample."), "Edited");
    const request = requests.at(-1);
    const site = { abliteration: "api.abliteration.ai", notholy: "api.notholy.com", huggingface: "region.aws.endpoints.huggingface.cloud" };
    assert.equal(request.url, "https://" + site[provider] + "/v1/chat/completions");
    const sent = JSON.parse(request.body);
    assert.equal(sent.model, provider === "huggingface" ? "org/text" : "writer");
    assert.deepEqual(JSON.parse(sent.messages[1].content), { summary: "A sample." });
    assert.equal(request.redirect, "error");
    assert.ok(!(await readFile(join(path, "provider-keys.json"), "utf8")).includes(key));
    await store.disconnect(provider);
    await assert.rejects(store.proofread(id, "Sample"), /unavailable/);
    assert.equal((await new Providers(path, vault).refresh(provider)).connected, false);
  }
  assert.equal(requests.filter(r => r.url.includes("/endpoint/Nex-T1?")).length, 5);
});

test("picker requires authentication and the exact model before replacing a saved key", async t => {
  const path = await mkdtemp(join(tmpdir(), "nw-picker-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  const saved = [];
  const store = new Providers(path, {
    isEncryptionAvailable: () => true,
    encryptString(key) { saved.push(key); return Buffer.from("sealed"); },
    decryptString() { return saved.at(-1); },
  });
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url === "https://api.notholy.com/v1/credits") {
      const auth = options.headers.Authorization;
      if (auth === "Bearer rejected") return new Response(null, { status: 401 });
      return Response.json(auth === "Bearer malformed" ? {} : { object: "credits" });
    }
    assert.equal(url, "https://api.notholy.com/v1/models");
    // This public catalog responds even for invalid keys and lists another model first.
    return Response.json({ data: [{ id: "first" }, { id: "writer" }] });
  });
  const add = (key, target = "notholy:writer") => store.configure("notholy", key, "", undefined, target);
  const result = await add("test-key");
  assert.ok(result.models.some(m => m.id === "notholy:writer"));
  await assert.rejects(add("rejected"), /Access denied/);
  await assert.rejects(add("malformed"), /Could not verify/);
  await assert.rejects(add("wrong-model", "notholy:missing"), /did not return this model/);
  assert.deepEqual(saved, ["test-key"]);
  assert.deepEqual((await store.refresh("notholy")).models, result.models);
});

test("journal mode bypasses tool discovery and records only reported cache usage", async t => {
  const path = await mkdtemp(join(tmpdir(), "nw-reader-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  const requests = [], costs = [];
  let discoveries = 0;
  const store = new Providers(path, {}, {openrouter:"fixture", notholy:"unused"}, async () => { discoveries++; });
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push(url);
    if (url.endsWith("/key")) return Response.json({data:{}});
    if (url.endsWith("/models")) return Response.json({data:[{id:"lab/text",architecture:{input_modalities:["text"],output_modalities:["text"]}}]});
    const body = JSON.parse(options.body);
    assert.equal(body.tools, undefined);
    assert.match(body.messages[0].content,/You have no tools/);
    return Response.json({choices:[{message:{content:"A publication"}}],
      usage:{cost:0.02,prompt_tokens:1400,prompt_tokens_details:{cached_tokens:1024}}});
  });
  const {models} = await store.refresh("openrouter");
  const reply = await store.chat(crypto.randomUUID(),models[0].id,[{role:"user", content:"Journal record"}],"",
    undefined, undefined, value => costs.push(value), "journal");
  assert.equal(reply, "A publication");
  assert.equal(discoveries,0);
  assert.ok(requests.every(url => url.startsWith("https://openrouter.ai/")));
  assert.deepEqual(costs,[{kind:"reported",usd:0.02,tokens:{input:1400,cached:1024}}]);
});

test("OpenRouter validates before saving, routes text chats and cancels without replay", async t => {
  const path = await mkdtemp(join(tmpdir(), "nw-openrouter-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  const vault = {
    isEncryptionAvailable: () => true,
    encryptString: () => Buffer.from("ciphertext"),
    decryptString: () => "test-only",
  };
  const calls = [];
  let hold = false;
  const started = Promise.withResolvers();
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const endpoint = url.slice("https://openrouter.ai/api/v1".length);
    calls.push({ url, options });
    if (options.headers.Authorization !== "Bearer test-only") return new Response(null, { status: 401 });
    if (endpoint === "/key") return Response.json({ data: { label: "test" } });
    if (endpoint === "/models") return Response.json({ data: [
      { id: "lab/text:free", architecture: { input_modalities: ["text"], output_modalities: ["text"] } },
      { id: "lab/picture", architecture: { output_modalities: ["image"] } },
    ] });
    if (hold) {
      started.resolve();
      options.signal.throwIfAborted();
      return new Promise((_, reject) => options.signal.addEventListener("abort", () => reject(options.signal.reason)));
    }
    return Response.json({ choices: [{ message: { content: "Answer" } }], usage: { cost: 0 } });
  });
  const store = new Providers(path, vault);
  await assert.rejects(store.configure("openrouter", "bad", ""), /denied/);
  assert.deepEqual(calls.map(c => c.url), ["https://openrouter.ai/api/v1/key"]);
  assert.equal((await store.refresh("openrouter")).connected, false);
  const connection = await store.configure("openrouter", "test-only", "");
  assert.deepEqual(connection.models.map(m => m.label), ["lab/text:free"]);
  const id = connection.models[0].id;
  const messages = [{ role: "user", content: "First" }, { role: "assistant", content: "Hi" }, { role: "user", content: "Second" }];
  await assert.rejects(store.chat(crypto.randomUUID(), id, [{ role: "system", content: "X" }, ...messages], ""), /Invalid message/);
  const costs = [];
  assert.equal(await store.chat(crypto.randomUUID(), id, messages, "Short replies", undefined, undefined, entry => costs.push(entry)), "Answer");
  assert.deepEqual(costs, [{ kind: "reported", usd: 0 }]);
  const { url, options } = calls.at(-1);
  assert.equal(url, "https://openrouter.ai/api/v1/chat/completions");
  const sent = JSON.parse(options.body);
  assert.equal(sent.model, "lab/text:free");
  assert.equal(sent.usage.include, true);
  assert.match(sent.messages[0].content, /Short replies/);
  assert.deepEqual(sent.messages.slice(1), messages);
  assert.ok(!JSON.stringify(connection).includes("test-only"));
  hold = true;
  const requestId = crypto.randomUUID();
  const pending = store.chat(requestId, id, messages, "");
  await assert.rejects(store.chat(requestId, id, messages, ""), /duplicate/);
  await started.promise;
  store.stop(requestId);
  await assert.rejects(pending, /Stopped/);
  await store.disconnect("openrouter");
  await assert.rejects(store.chat(crypto.randomUUID(), id, messages, ""), /available chat model/);
  assert.equal(calls.filter(c => c.url === url).length, 2);
});

test("thread PR links restrict the destination and distinguish missing checks from passing checks", () => {
  assert.equal(pullRequestURL("https://github.com/example/app/pull/29/").number, 29);
  for (const invalid of ["https://github.com.evil.example/a/b/pull/1", "https://github.com/a/../pull/1", "https://github.com/a/b/pull/1?token=x"])
    assert.throws(() => pullRequestURL(invalid));
  const status = { total_count: 0, state: "pending" };
  const success = { total_count: 1, check_runs: [{ status: "completed", conclusion: "success" }] };
  assert.equal(checkState({ total_count: 0, check_runs: [] }, status), "none");
  assert.equal(checkState(success, status), "passing");
  assert.equal(checkState(success, { total_count: 1, state: "failure" }), "failed");
  assert.equal(checkState({ ...success, total_count: 101 }, status), "unknown");
  assert.equal(checkState(undefined, status), "unknown");
});

test("history keeps archives separate, searches replies, and resumes only complete turns", async () => {
  const result = await build({ entryPoints: ["frontend/src/bounty/chat/history.ts"], bundle: true, write: false, format: "esm" });
  const { searchHistory, transcript, restore, outcomeLabel, received, checkSavedDocument, forkThread } = await import("data:text/javascript;base64," + Buffer.from(result.outputFiles[0].contents).toString("base64"));
  const thread = { title: "Draft", projectId: "one", archived: false, pinned: false, updated: 2, turns: [
    { status: "complete", prompt: "First", response: "a".repeat(48000) },
    { status: "complete", prompt: "Next", response: "Decision" },
    { status: "pending", prompt: "Interrupted" },
  ] };
  const recovered = restore(thread);
  assert.throws(() => forkThread(thread), /Wait for the reply/);
  const fork = forkThread({ ...recovered, id: "original", unread: "manual", pinned: true, pr: { number: 29 } });
  assert.equal(fork.parentId, "original");
  assert.notEqual(fork.id, fork.parentId);
  assert.equal(fork.projectId, thread.projectId);
  assert.equal(fork.pinned, false);
  assert.equal(fork.unread, undefined);
  assert.equal(fork.pr, undefined);
  assert.deepEqual(transcript(fork, "Next"), transcript(recovered, "Next"));
  assert.equal(recovered.turns.at(-1).status, "failed");
  assert.equal(outcomeLabel(recovered.turns.at(-1)), "Interrupted");
  assert.equal(outcomeLabel(recovered.turns[1]), "Reply received");
  assert.equal(received({ kind: "Research", sources: [{}], response: "Notes [2]" }).status, "review");
  assert.equal(received({ kind: "Chat", response: "Done!" }).status, "answered");
  const output = received({ id: "doc", kind: "Artifact", requiredSections: ["Decisions", "Next steps"],
    response: "# Meeting minutes\n\n## Decisions\nKeep Monday.\n\n## Next steps\nPrint the agenda." });
  assert.equal(output.status, "answered");
  assert.equal(checkSavedDocument(output, undefined).status, "review");
  assert.equal(checkSavedDocument(output, { ...output, response: output.response + "!" }).status, "review");
  assert.equal(checkSavedDocument(output, { ...output, id: "other" }).status, "review");
  assert.equal(checkSavedDocument(output, output).status, "verified");
  assert.equal(restore({ ...thread, turns: [output] }).turns[0].status, "verified");
  for (const response of ["I'll draft this.", "# Title", "# Title\n## Decisions\n## Next steps\nPrint.",
    "# Title\n## Decisions\nKeep Monday.\n```md\n## Next steps\nFake heading.\n```", output.response + "\n```text\nPartial"]) {
    const incomplete = { ...output, response };
    assert.equal(checkSavedDocument(incomplete, incomplete).status, "review");
  }
  assert.deepEqual(transcript(recovered, "Continue"), [
    { role: "user", content: "Next" }, { role: "assistant", content: "Decision" }, { role: "user", content: "Continue" },
  ]);
  const archived = { ...thread, archived: true };
  const pinned = { ...thread, pinned: true, updated: 1 };
  const rows = [thread, archived, { ...thread, projectId: "two" }, pinned];
  assert.deepEqual(searchHistory(rows, "decision", false, "one"), [pinned, thread]);
  assert.deepEqual(searchHistory(rows, "Draft", true), [archived]);
});
