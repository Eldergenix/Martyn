import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let moduleDirectory, createContentStudio;
before(async () => {
  moduleDirectory = await mkdtemp(path.join(os.tmpdir(), "praxa-studio-module-"));
  const output = path.join(moduleDirectory, "studio.mjs");
  await build({ entryPoints: [path.join(repoRoot, "source/electron-main/content-studio/service.ts")], outfile: output,
    bundle: true, format: "esm", platform: "node", target: "node22" });
  ({ createContentStudio } = await import(pathToFileURL(output).href));
});
after(async () => { await rm(moduleDirectory, { recursive: true, force: true }); });

async function fixture(t, overrides = {}) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "praxa-studio-fixture-"));
  const state = { account: "account-a", time: Date.UTC(2026, 9, 5, 14), requests: [], posts: [], agents: new Set(["agent-one", "agent-two"]) };
  const publisher = {
    async listConnections() { return [{ id: "praxa:twitter:fixture", label: "Fixture X", platform: "x", supportsImages: false }]; },
    async assertDraft(draft, assets) {
      if (!draft.connectionId) throw new Error("Choose a connected social account before approval.");
      if (assets.length) throw new Error("This connection does not support image uploads from Studio.");
    },
    async publish(input) {
      await input.assertCurrent(); state.posts.push(input);
      return { id: "123456789", url: "https://x.com/i/status/123456789" };
    },
    ...overrides.publisher,
  };
  const deps = {
    dataDir, getAccountKey: () => state.account, now: () => state.time,
    getProviderKey: async () => "SECRET-FIXTURE-KEY", setProviderKey: async () => {},
    assertAgentAccess: async id => { if (!state.agents.has(id)) throw new Error("Bot access denied."); }, publisher,
    fetch: async (url, options) => {
      state.requests.push({ url, options });
      return overrides.fetch ? overrides.fetch(url, options, state) : Response.json({ request_id: "provider-job-one", status: "queued" });
    },
  };
  const service = createContentStudio(deps);
  t.after(async () => { service.dispose(); await rm(dataDir, { recursive: true, force: true }); });
  const project = await service.dispatch("saveProject", { name: "Campaign", brandBrief: "Use our cobalt palette.", referenceAssetIds: [],
    agentId: "agent-one", automationEnabled: true, dailyGenerationLimit: 1 });
  const context = { agentId: "agent-one", accountScope: "account-a", unattended: false, toolCallId: "call-one" };
  const generation = { projectId: project.id, requestKey: "generation-one", modelId: "higgsfield/marketing-studio/image", prompt: "Product on a desk", referenceAssetIds: [] };
  const newDraft = (caption = "Campaign draft", assetIds = []) => service.dispatch("saveDraft", { projectId: project.id, caption, assetIds, connectionId: "praxa:twitter:fixture" });
  return { service, state, deps, dataDir, project, context, generation, newDraft };
}

test("bots need the assigned project grant; quota counts prior attempts and request keys bind payloads", async t => {
  const f = await fixture(t);
  await assert.rejects(f.service.dispatchForAgent("generate", f.generation, { ...f.context, agentId: "agent-two" }), /not available/i);
  await assert.rejects(f.service.dispatchForAgent("snapshot", undefined, { ...f.context, accountScope: "account-b" }), /another account/i);
  await assert.rejects(f.service.dispatchForAgent("setProviderKey", { provider: "muapi", key: "injected" }, f.context), /only you/i);
  await f.service.dispatch("saveProject", { ...f.project, automationEnabled: false });
  await assert.rejects(f.service.dispatchForAgent("generate", f.generation, f.context), /enable automated/i);
  assert.equal(f.state.requests.length, 0);
  await f.service.dispatch("saveProject", { ...f.project, automationEnabled: true });
  const first = await f.service.dispatchForAgent("generate", f.generation, f.context);
  assert.equal(first.status, "queued");
  assert.equal(first.modelId, "higgsfield/marketing-studio/image");
  assert.equal((await f.service.dispatchForAgent("generate", f.generation, f.context)).id, first.id);
  await assert.rejects(f.service.dispatchForAgent("generate", { ...f.generation, prompt: "Changed request" }, f.context), /different generation/i);
  await assert.rejects(f.service.dispatchForAgent("generate", { ...f.generation, requestKey: "generation-two" }, { ...f.context, unattended: true }), /daily generation limit/i);
  assert.equal(f.state.requests.length, 1);
  assert.match(JSON.parse(f.state.requests[0].options.body).prompt, /cobalt palette/);
  const snapshot = await f.service.dispatchForAgent("snapshot", undefined, f.context);
  assert.equal(snapshot.jobs.length, 1);
  assert.equal("fingerprint" in snapshot.jobs[0], false);
  assert.equal(JSON.stringify(snapshot).includes("SECRET-FIXTURE-KEY"), false);
  assert.equal((await f.service.dispatchForAgent("snapshot", undefined, { ...f.context, agentId: "agent-two" })).projects.length, 0);
  const restored = createContentStudio(f.deps);
  t.after(() => restored.dispose());
  assert.equal((await restored.dispatch("snapshot", undefined)).jobs[0].modelId, "higgsfield/marketing-studio/image");
});

test("submission is journaled before dispatch; account changes fence results and interrupted jobs are never replayed", async t => {
  let started, release;
  const dispatched = new Promise(resolve => { started = resolve; });
  const response = new Promise(resolve => { release = resolve; });
  const f = await fixture(t, { fetch: async () => { started(); await response; return Response.json({ request_id: "accepted-before-account-change", status: "queued" }); } });
  const generating = f.service.dispatchForAgent("generate", f.generation, f.context);
  await dispatched;
  const file = path.join(f.dataDir, "content-studio", (await readdir(path.join(f.dataDir, "content-studio"))).find(v => v.endsWith(".json")));
  const persisted = JSON.parse(await readFile(file, "utf8"));
  assert.equal(persisted.jobs[0].status, "submitting");
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  f.state.account = "account-b"; f.service.reset();
  assert.equal((await f.service.dispatch("snapshot", undefined)).projects.length, 0);
  release(); await assert.rejects(generating, /account changed/i);
  f.state.account = "account-a"; f.service.reset();
  const recovered = await f.service.dispatch("snapshot", undefined);
  assert.equal(recovered.jobs[0].status, "outcome_unknown");
  assert.equal((await f.service.dispatchForAgent("generate", f.generation, f.context)).id, recovered.jobs[0].id);
  await f.service.tick();
  assert.equal(f.state.requests.length, 1);
  assert.equal((await readFile(file, "utf8")).includes("SECRET-FIXTURE-KEY"), false);
});

test("known provider jobs refresh by GET after status outages without another paid submission", async t => {
  let reads = 0;
  const f = await fixture(t, { fetch: async (_url, options) => {
    if (options.method === "POST") return Response.json({ request_id: "known-job", status: "queued" });
    if (++reads === 1) throw new Error("transport SECRET-FIXTURE-KEY must not escape");
    return Response.json({ request_id: "known-job", status: "completed", images: [{ url: "https://cdn.example.com/generated.png" }] });
  } });
  const job = await f.service.dispatchForAgent("generate", f.generation, f.context);
  const waiting = await f.service.dispatchForAgent("refreshJob", { jobId: job.id }, f.context);
  assert.equal(waiting.status, "queued"); assert.doesNotMatch(waiting.error, /SECRET/);
  const done = await f.service.dispatchForAgent("refreshJob", { jobId: job.id }, f.context);
  assert.equal(done.status, "completed"); assert.equal(done.assetIds.length, 1);
  await f.service.dispatch("refreshJob", { jobId: job.id });
  assert.deepEqual(f.state.requests.map(v => v.options.method), ["POST", "GET", "GET"]);
  assert.match(f.state.requests[1].url, /requests\/known-job\/status$/);
  assert.equal((await f.service.dispatch("snapshot", undefined)).assets.length, 1);
});

test("approval binds a saved revision, unsupported image drafts remain saved, and scheduled posts claim once", async t => {
  const f = await fixture(t);
  const asset = await f.service.dispatch("addReference", { projectId: f.project.id, name: "Product", url: "https://cdn.example.com/product.png" });
  const imageDraft = await f.newDraft("Product launch", [asset.id]);
  const unassigned = await f.service.dispatchForAgent("saveDraft", { projectId: f.project.id, caption: "Review before choosing an account", assetIds: [asset.id], connectionId: "" }, f.context);
  assert.equal(unassigned.connectionId, "");
  await assert.rejects(f.service.dispatch("approveDraft", { draftId: unassigned.id, revision: 1 }), /choose a connected/i);
  await assert.rejects(f.service.dispatch("approveDraft", { draftId: imageDraft.id, revision: 1 }), /does not support image/i);
  assert.equal((await f.service.dispatch("snapshot", undefined)).drafts.find(v => v.id === imageDraft.id).status, "draft");
  let draft = await f.newDraft();
  await assert.rejects(f.service.dispatchForAgent("approveDraft", { draftId: draft.id, revision: 1 }, f.context), /only you/i);
  await f.service.dispatch("approveDraft", { draftId: draft.id, revision: 1 });
  draft = await f.service.dispatchForAgent("saveDraft", { ...draft, caption: "Revised campaign" }, f.context);
  assert.equal(draft.revision, 2); assert.equal(draft.approvedRevision, null);
  await assert.rejects(f.service.dispatch("publishDraft", { draftId: draft.id, revision: 1 }), /changed/i);
  await assert.rejects(f.service.dispatchForAgent("publishDraft", { draftId: draft.id, revision: 2 }, f.context), /approval/i);
  await f.service.dispatch("approveDraft", { draftId: draft.id, revision: 2, scheduledAt: f.state.time + 60_000 });
  await f.service.tick(); assert.equal(f.state.posts.length, 0);
  await assert.rejects(f.service.dispatchForAgent("publishDraft", { draftId: draft.id, revision: 2 }, f.context), /later time/i);
  f.state.time += 60_001;
  await Promise.all([f.service.tick(), f.service.tick()]);
  const published = await f.service.dispatch("publishDraft", { draftId: draft.id, revision: 2 });
  assert.equal(published.status, "published"); assert.equal(f.state.posts.length, 1);
  assert.equal(f.state.posts[0].draft.status, "publishing"); assert.ok(f.state.posts[0].attemptId);
  const restored = createContentStudio(f.deps); t.after(() => restored.dispose());
  await restored.tick(); assert.equal(f.state.posts.length, 1);
});

test("uncertain posts cannot be automatically retried and reference uploads reject local URLs or mismatched bytes", async t => {
  let attempts = 0;
  const f = await fixture(t, { publisher: { async publish(input) {
    await input.assertCurrent(); attempts += 1;
    const error = new Error("The post response was lost. Check the connected account."); error.name = "PublicationError"; error.outcomeUnknown = true; throw error;
  } } });
  const draft = await f.newDraft();
  await f.service.dispatch("approveDraft", { draftId: draft.id, revision: draft.revision });
  assert.equal((await f.service.dispatch("publishDraft", { draftId: draft.id, revision: draft.revision })).status, "outcome_unknown");
  await f.service.tick();
  await assert.rejects(f.service.dispatch("publishDraft", { draftId: draft.id, revision: draft.revision }), /approval/i);
  await assert.rejects(f.service.dispatch("approveDraft", { draftId: draft.id, revision: draft.revision }), /cannot be approved/i);
  assert.equal(attempts, 1);
  for (const url of ["https://127.0.0.1/image.png", "https://user:password@example.com/a.png", "http://example.com/a.png", "https://printer.local/a.png"]) {
    await assert.rejects(f.service.dispatch("addReference", { projectId: f.project.id, name: "Unsafe", url }), /public HTTPS/i);
  }
  await assert.rejects(f.service.dispatch("uploadReference", { projectId: f.project.id, name: "Wrong file", provider: "muapi", mimeType: "image/png", base64: Buffer.from("not an image at all").toString("base64") }), /file contents/i);
  assert.equal(f.state.requests.length, 0);
});

test("asynchronous social publication persists its request ID and resumes only status reads after restart", async t => {
  let posts = 0, reads = 0;
  const f = await fixture(t, { publisher: {
    async publish(input) { await input.assertCurrent(); posts += 1; return { requestId: "social-request-one" }; },
    async refreshPublication(input) {
      await input.assertCurrent(); reads += 1;
      assert.equal(input.draft.publicationRequestId, "social-request-one");
      return reads === 1 ? { pending: true } : { id: "instagram-media-one", url: null };
    },
  } });
  const draft = await f.newDraft("A scheduled Instagram post");
  await f.service.dispatch("approveDraft", { draftId: draft.id, revision: 1 });
  const pending = await f.service.dispatch("publishDraft", { draftId: draft.id, revision: 1 });
  assert.equal(pending.status, "publishing");
  assert.equal(pending.publicationRequestId, "social-request-one");
  assert.equal((await f.service.dispatchForAgent("publishDraft", { draftId: draft.id, revision: 1 }, f.context)).status, "publishing");
  assert.equal(posts, 1);
  f.service.dispose();
  const restored = createContentStudio(f.deps); t.after(() => restored.dispose());
  assert.equal((await restored.dispatch("snapshot", undefined)).drafts[0].status, "publishing");
  await restored.tick();
  assert.equal((await restored.dispatch("snapshot", undefined)).drafts[0].status, "publishing");
  await restored.tick();
  const completed = (await restored.dispatch("snapshot", undefined)).drafts[0];
  assert.equal(completed.status, "published"); assert.equal(completed.publication.url, null);
  assert.equal(posts, 1); assert.equal(reads, 2);
});

test("native queue publishes due drafts before polling media and rotates through waiting jobs", async t => {
  let submitted = 0;
  const events = [];
  const f = await fixture(t, { fetch: async (url, options, state) => {
    if (options.method === "POST") return Response.json({ request_id: `provider-${++submitted}`, status: "queued" });
    events.push(url.match(/requests\/(.*?)\/status/)[1]); state.time += 1;
    return Response.json({ status: "queued" });
  }, publisher: { async publish(input) {
    await input.assertCurrent(); events.push("post");
    return { id: "111", url: "https://x.com/i/status/111" };
  } } });
  for (let index = 0; index < 6; index += 1) {
    f.state.time += 1;
    await f.service.dispatch("generate", { ...f.generation, requestKey: `fairness-${index}` });
  }
  const draft = await f.newDraft();
  await f.service.dispatch("approveDraft", { draftId: draft.id, revision: 1, scheduledAt: f.state.time + 1 });
  f.state.time += 2;
  await f.service.tick();
  assert.deepEqual(events, ["post", "provider-1", "provider-2", "provider-3", "provider-4", "provider-5"]);
  await f.service.tick();
  assert.equal(events[6], "provider-6");
  assert.equal(submitted, 6);
});
