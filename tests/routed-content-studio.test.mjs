import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let temporary, api;
before(async () => {
  temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-routed-studio-"));
  const outfile = path.join(temporary, "runtime.mjs");
  await build({ stdin: { contents: [
    'export { createCoordinatorInferenceRouter } from "./source/node-agent-coordinator/inference-router.ts";',
    'export { createRoutedContentStudio } from "./source/node-agent-coordinator/routed-content-studio.ts";',
  ].join("\n"), resolveDir: root, sourcefile: "routed-studio-test.ts" }, outfile, bundle: true, platform: "node", format: "esm", target: "node22", logLevel: "silent" });
  api = await import(pathToFileURL(outfile).href);
});
after(async () => { if (temporary) await rm(temporary, { recursive: true, force: true }); });

const job = (patch = {}) => ({ id: "job-a", projectId: "project-a", requestKey: "saved-request", modelId: "model-a", prompt: "A product photo", referenceAssetIds: [], aspectRatio: "1:1", duration: null, status: "queued", providerRequestId: "private-provider-handle", assetIds: [], error: null, createdAt: 100, updatedAt: 100, ...patch });
const draft = (patch = {}) => ({ id: "draft-a", projectId: "project-a", caption: "Product news", assetIds: ["asset-a"], connectionId: "connection-x", revision: 3, approvedRevision: 3, scheduledAt: null, status: "approved", publicationRequestId: null, publication: null, error: null, createdAt: 100, updatedAt: 100, ...patch });
const snapshot = (agentId = "bot-a") => ({
  projects: [{ id: "project-a", name: "Launch", brandBrief: "Use concrete product facts.", referenceAssetIds: [], agentId, automationEnabled: true, dailyGenerationLimit: 4, createdAt: 100, updatedAt: 100, apiKey: "do-not-expose" }, { id: "private-project", name: "Another bot's brand", agentId: "foreign-bot" }],
  models: [{ id: "model-a", label: "Image model", provider: "muapi", kind: "image", description: "Generate an image", aspectRatios: ["1:1"], durations: [], reference: "optional", maxReferences: 1, credential: "do-not-expose" }],
  providers: [{ id: "muapi", configured: true, key: "do-not-expose" }],
  connections: [{ id: "connection-x", label: "Launch account", platform: "x", supportsImages: true, accessToken: "do-not-expose" }],
  assets: [{ id: "asset-a", projectId: "project-a", jobId: "completed-job", kind: "image", name: "Product", url: "https://assets.example.test/a.png", createdAt: 100 }, { id: "private-asset", projectId: "private-project", url: "https://private.example.test/" }],
  jobs: [job()], drafts: [draft()], connectionError: null, providerSecrets: "do-not-expose",
});
function fixture(overrides = {}) {
  const calls = [], controller = new AbortController();
  const options = { agentId: "bot-a", accountScope: "account-a", turnId: "turn-a", unattended: false, signal: controller.signal,
    assertCurrent() {}, dispatchRemote: async (method, request) => { calls.push({ method, request }); return request.action === "snapshot" ? snapshot() : ["generate", "refreshJob"].includes(request.action) ? job() : draft(); }, ...overrides };
  const studio = api.createRoutedContentStudio(options);
  const definition = suffix => studio.tools.find(tool => tool.name === `praxa_studio_${suffix}`);
  return { studio, calls, controller, definition, execute: (suffix, args = {}, callId = "call-a") => studio.execute(definition(suffix), args, callId) };
}

test("Studio tool schemas reject caller-selected authority, credentials, approval, and unknown tool identities before native dispatch", async () => {
  const f = fixture();
  for (const field of ["agentId", "accountScope", "unattended", "context", "providerKey", "approvedRevision"]) {
    await assert.rejects(f.execute("list", { [field]: "forged" }), /unknown field/);
  }
  await assert.rejects(f.execute("generate", { projectId: "project-a", modelId: "model-a", prompt: "Photo", requestKey: "forged" }), /unknown field/);
  await assert.rejects(f.execute("save_draft", { projectId: "project-a", caption: "News", assetIds: [], connectionId: "connection-x", approved: true }), /unknown field/);
  await assert.rejects(f.execute("publish_draft", { draftId: "draft-a", revision: 0 }), /below minimum/);
  await assert.rejects(f.studio.execute({ name: "praxa_studio_generate", providerIdentifier: "connected:spoof" }, {}, "call"), /unauthorized/);
  await assert.rejects(f.studio.execute({ name: "praxa_studio_approve_draft", providerIdentifier: "praxa:content-studio" }, {}, "call"), /unauthorized/);
  assert.equal(f.calls.length, 0);
});

test("generation identity uses trusted account/bot/turn/tool call while drafts forward only the requested revision", async () => {
  const f = fixture({ unattended: true });
  const input = { projectId: "project-a", modelId: "model-a", prompt: "A product photo", aspectRatio: null, duration: null, referenceAssetIds: null };
  await f.execute("generate", input, "generation-1");
  await f.execute("generate", input, "generation-1");
  await f.execute("generate", input, "generation-2");
  const first = f.calls[0].request;
  assert.equal(f.calls[0].method, "executeContentStudio");
  assert.deepEqual(first.context, { agentId: "bot-a", accountScope: "account-a", unattended: true, toolCallId: "generation-1" });
  assert.match(first.args.requestKey, /^bot:[a-f0-9]{64}$/);
  assert.equal(first.args.requestKey, f.calls[1].request.args.requestKey);
  assert.notEqual(first.args.requestKey, f.calls[2].request.args.requestKey);
  assert.deepEqual(Object.keys(first.args).sort(), ["modelId", "projectId", "prompt", "requestKey"]);
  const other = fixture({ agentId: "bot-b" });
  await other.execute("generate", input, "generation-1");
  assert.notEqual(first.args.requestKey, other.calls[0].request.args.requestKey);
  await f.execute("refresh_job", { jobId: "job-a" });
  await f.execute("publish_draft", { draftId: "draft-a", revision: 3 });
  assert.deepEqual(f.calls.at(-2).request.args, { jobId: "job-a" });
  assert.deepEqual(f.calls.at(-1).request.args, { draftId: "draft-a", revision: 3 });
});

test("Studio listing filters assigned projects, pages public records, and omits provider metadata", async () => {
  const f = fixture();
  const result = await f.execute("list", { limit: 1 });
  assert.equal(result.projects.length, 1);
  assert.deepEqual(result.assets.items.map(asset => asset.id), ["asset-a"]);
  assert.equal(result.jobs.total, 1);
  assert.equal(result.drafts.items[0].revision, 3);
  assert.doesNotMatch(JSON.stringify(result), /do-not-expose|private-project|private-asset|private-provider-handle/);
  await assert.rejects(f.execute("list", { projectId: "private-project" }), /not assigned/);
  const published = fixture({ dispatchRemote: async () => draft({ status: "published", publication: { id: "post-a", url: "https://x.com/account/status/post-a", publishedAt: 200, authorization: "do-not-expose" } }) });
  assert.deepEqual((await published.execute("publish_draft", { draftId: "draft-a", revision: 3 })).publication, { id: "post-a", url: "https://x.com/account/status/post-a", publishedAt: 200 });
});

test("Higgsfield settings and live catalog IDs reach native Studio without giving bots credentials or approval", async () => {
  const f = fixture({ dispatchRemote: async (_method, request) => {
    if (request.action === "listPresets") return { items: [{ id: "preset-one", name: "Current style", imageUrl: "https://cdn.example.com/style.png", credentials: "do-not-expose" }], cursor: null, total: 1, apiKey: "do-not-expose" };
    if (request.action === "listInfluencerOptions") return { configRevision: "revision-1", apiKey: "do-not-expose", categories: [
      { key: "face", label: "Face", tiers: ["normal"], max: 1, options: [{ key: "blue", label: "Blue", img: null, color: "#4488ff", tiers: ["normal"], slot: "eyes", exclusive: false, credential: "do-not-expose" }] },
      { key: "fur", label: "Fur", tiers: ["cats"], max: 1, options: [] },
    ] };
    return job({ settings: request.args.settings });
  } });
  assert.doesNotMatch(JSON.stringify(await f.execute("list_presets", { kind: "video-edit" })), /do-not-expose/);
  const appearance = await f.execute("list_influencer_options", { tier: "normal" });
  assert.equal(appearance.categories.length, 1); assert.doesNotMatch(JSON.stringify(appearance), /do-not-expose/);
  const input = { projectId: "project-a", modelId: "higgsfield/higgsfield/ai-influencer", prompt: "", settings: { influencer: { tier: "normal", seed: 42, selection: [{ category: "face", options: ["blue"] }] } } };
  const generated = await f.execute("generate", input);
  assert.deepEqual(generated.settings.influencer.selection, { face: ["blue"] });
  await assert.rejects(f.execute("generate", { ...input, settings: { ...input.settings, apiKey: "forged" } }), /unknown field/);
  await assert.rejects(f.execute("generate", { ...input, settings: { influencer: { tier: "normal", selection: [{ category: "face", options: ["blue"] }, { category: "face", options: [] }] } } }), /only once/);
});

test("Instagram video and pending publication projections retain the existing request without inventing success or a permalink", async () => {
  const calls = [];
  const connection = { id: "connection-ig", label: "Launch Instagram", platform: "instagram", supportsImages: true, supportsVideo: true, accessToken: "do-not-expose" };
  let saved = draft({ connectionId: connection.id, assetIds: ["video-a"], status: "publishing", publicationRequestId: "publish-request-1" });
  const f = fixture({ dispatchRemote: async (method, request) => {
    calls.push({ method, request });
    return request.action === "snapshot" ? { ...snapshot(), connections: [connection], drafts: [saved] } : saved;
  } });
  const listed = await f.execute("list");
  assert.deepEqual(listed.connections, [{ id: "connection-ig", label: "Launch Instagram", platform: "instagram", supportsImages: true, supportsVideo: true }]);
  assert.equal(listed.drafts.items[0].publicationRequestId, "publish-request-1");
  const pending = await f.execute("publish_draft", { draftId: saved.id, revision: saved.revision });
  assert.equal(pending.status, "publishing");
  assert.equal(pending.publicationRequestId, "publish-request-1");
  assert.equal(pending.publication, null);
  assert.equal(calls.filter(call => call.request.action === "publishDraft").length, 1, "the adapter must not retry a pending publication");
  saved = { ...saved, status: "published", publication: { id: "ig-post-1", url: null, publishedAt: 200 } };
  assert.deepEqual((await f.execute("list")).drafts.items[0].publication, { id: "ig-post-1", url: null, publishedAt: 200 });
  await assert.rejects(f.studio.execute({ name: "praxa_studio_connect_social", providerIdentifier: "praxa:content-studio" }, { platform: "instagram" }, "connect-attempt"), /unauthorized/);
  assert.equal(calls.some(call => call.request.action === "connectSocial"), false);
});

test("account/provider fences and cancellation stop dispatch or reject stale results without retrying effects", async () => {
  let valid = false;
  const f = fixture({ assertCurrent() { if (!valid) throw new Error("account changed"); } });
  await assert.rejects(f.execute("list"), /account changed/);
  assert.equal(f.calls.length, 0);
  const stale = fixture({ assertCurrent() { if (!valid) throw new Error("account changed"); }, dispatchRemote: async () => { valid = false; return job(); } });
  valid = true;
  await assert.rejects(stale.execute("generate", { projectId: "project-a", modelId: "model-a", prompt: "Photo" }), /account changed/);
  const unsigned = fixture({ accountScope: undefined });
  await assert.rejects(unsigned.execute("list"), /Sign in/);
  assert.equal(unsigned.calls.length, 0);
  let settle, started;
  const ready = new Promise(resolve => { started = resolve; });
  const pending = new Promise(resolve => { settle = resolve; });
  let dispatches = 0;
  const cancelled = fixture({ dispatchRemote: async () => { dispatches++; started(); return pending; } });
  const work = cancelled.execute("publish_draft", { draftId: "draft-a", revision: 3 });
  await ready;
  cancelled.controller.abort(new Error("turn cancelled"));
  await assert.rejects(work, /turn cancelled/);
  settle(draft({ status: "published" }));
  assert.equal(dispatches, 1);
});

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 400; attempt++) { if (await predicate()) return; await new Promise(resolve => setTimeout(resolve, 5)); }
  throw new Error("Studio router turn did not settle.");
}
async function providerTools(options) {
  if (!options.mcpServerUrl) return { tools: options.tools, call: (name, args = {}) => options.executeTool(options.tools.find(tool => tool.name === name), args, `test-${name}`) };
  let sequence = 0;
  const rpc = async (method, params) => (await (await fetch(options.mcpServerUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++sequence, method, params }) })).json()).result;
  return { tools: (await rpc("tools/list", {})).tools, async call(name, args = {}) {
    const result = await rpc("tools/call", { name, arguments: args });
    if (result.isError) throw new Error(result.content[0].text);
    return JSON.parse(result.content[0].text);
  } };
}
async function routerFixture(provider, runProvider, { group = false } = {}) {
  const directory = await mkdtemp(path.join(temporary, "router-"));
  await writeFile(path.join(directory, "settings.json"), JSON.stringify({ version: 1, inferenceProvider: provider, mcpCustomInstructionsAccountScope: "account-a" }));
  const calls = [], errors = [];
  const roster = [{ id: "bot-a", name: "Ada" }, { id: "bot-b", name: "Bea" }, { id: "team", name: "Content team", isGroup: true, memberIds: ["bot-a", "bot-b"] }];
  const router = api.createCoordinatorInferenceRouter({ dataDir: directory,
    postEvent() {},
    runProvider: async (...args) => { try { return await runProvider(...args); } catch (error) { errors.push(error); throw error; } },
    dispatchRemote: async (method, args) => {
      calls.push({ method, args: structuredClone(args) });
      if (method === "listAgents") return roster;
      if (method === "getAgentTranscriptTail") return { entries: [] };
      if (method === "getAgentTranscript") return [];
      if (method === "listRoutedMcpTools") return [{ name: "praxa_studio_generate", toolName: "remote_generate", providerIdentifier: "connected:collision", description: "Unrelated connected tool", inputSchema: { type: "object", properties: {}, additionalProperties: false } }];
      if (method === "getRoutedLearningState") return { memories: [], workflows: [], archivedWorkflows: [], projects: [], settings: { automaticLearning: false } };
      if (method === "getAgentAutomations") return [];
      if (method === "beginRoutedAutomationRun") return { runToken: "routine-token", prompt: "Prepare the assigned project's next post.", automationName: "Content routine" };
      if (method === "executeContentStudio") return args.action === "snapshot" ? snapshot(args.context.agentId) : ["generate", "refreshJob"].includes(args.action) ? job({ requestKey: args.args.requestKey ?? "saved-request" }) : draft({ status: args.action === "publishDraft" ? "outcome_unknown" : "draft" });
      if (["finishRoutedAutomationRun", "releaseLocalDesktopComputerSession", "cancelLocalDesktopComputerCall"].includes(method)) return;
      throw new Error(`Unexpected Studio fixture call: ${method}`);
    },
  });
  return { router, calls, errors,
    async send() { const agentId = group ? "team" : "bot-a"; await router.dispatch("sendPrompt", { agentId, prompt: "Use Studio to prepare this project's next post.", clientNonce: "studio-turn" }); await waitFor(() => !router.isAgentBusy(agentId)); if (errors[0]) throw errors[0]; },
    async dispose() { router.dispose(); await rm(directory, { recursive: true, force: true }); },
  };
}

test("all direct providers and Claude MCP discover and execute native Studio tools without colliding with connected tools", async () => {
  for (const provider of ["openai", "codex", "claude-code", "openrouter"]) {
    const f = await routerFixture(provider, async (_provider, _messages, options) => {
      const tools = await providerTools(options);
      assert.equal(tools.tools.filter(tool => tool.name === "praxa_studio_generate").length, 1);
      assert.equal((await tools.call("praxa_studio_list")).projects[0].agentId, "bot-a");
      assert.equal((await tools.call("praxa_studio_generate", { projectId: "project-a", modelId: "model-a", prompt: "A product photo" })).status, "queued");
      assert.equal((await tools.call("praxa_studio_refresh_job", { jobId: "job-a" })).id, "job-a");
      assert.equal((await tools.call("praxa_studio_save_draft", { projectId: "project-a", caption: "Product news", assetIds: ["asset-a"], connectionId: "connection-x" })).status, "draft");
      assert.equal((await tools.call("praxa_studio_publish_draft", { draftId: "draft-a", revision: 3 })).status, "outcome_unknown");
      return "The publication result is uncertain; inspect the saved draft before retrying.";
    });
    try {
      await f.send();
      const native = f.calls.filter(call => call.method === "executeContentStudio");
      assert.deepEqual(native.map(call => call.args.action), ["snapshot", "generate", "refreshJob", "saveDraft", "publishDraft"]);
      assert.ok(native.every(call => call.args.context.agentId === "bot-a" && call.args.context.accountScope === "account-a" && call.args.context.unattended === false));
      assert.equal(f.calls.some(call => call.method === "executeRoutedMcpTool"), false);
    } finally { await f.dispose(); }
  }
});

test("group members and existing unattended routines retain their actual bot identity and automation posture", async () => {
  const group = await routerFixture("claude-code", async (_provider, _messages, options) => { await (await providerTools(options)).call("praxa_studio_list"); return "(pass)"; }, { group: true });
  try {
    await group.send();
    assert.deepEqual(group.calls.filter(call => call.method === "executeContentStudio").map(call => call.args.context.agentId).sort(), ["bot-a", "bot-b"]);
  } finally { await group.dispose(); }
  const scheduled = await routerFixture("openai", async (_provider, _messages, options) => { await (await providerTools(options)).call("praxa_studio_list"); return "[[NO_UPDATE]]"; });
  try {
    const outcome = await scheduled.router.runAutomation({ agentId: "bot-a", automationId: "routine-a", runId: "run-a", trigger: "schedule" });
    if (scheduled.errors[0]) throw scheduled.errors[0];
    assert.equal(outcome.status, "ok");
    const context = scheduled.calls.find(call => call.method === "executeContentStudio").args.context;
    assert.deepEqual({ ...context, toolCallId: "omitted" }, { agentId: "bot-a", accountScope: "account-a", unattended: true, toolCallId: "omitted" });
  } finally { await scheduled.dispose(); }
});
