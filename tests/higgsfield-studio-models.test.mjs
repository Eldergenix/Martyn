import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let temporary, api;
before(async () => {
  temporary = await mkdtemp(path.join(os.tmpdir(), "higgsfield-studio-models-"));
  const outfile = path.join(temporary, "studio.mjs");
  await build({ stdin: { contents: [
    'export * from "./source/electron-main/content-studio/providers.ts";',
    'export * from "./source/shared/content-studio-models.ts";',
    'export { createContentStudio } from "./source/electron-main/content-studio/service.ts";',
  ].join("\n"), resolveDir: root, sourcefile: "higgsfield-contracts.ts" }, outfile,
  bundle: true, format: "esm", platform: "node", target: "node22", logLevel: "silent" });
  api = await import(pathToFileURL(outfile).href);
});
after(async () => { await rm(temporary, { recursive: true, force: true }); });

const image = "https://cdn.example.com/product.png";
const modelPhoto = "https://cdn.example.com/model.png";
const video = "https://cdn.example.com/source.mp4";
const presetId = "12345678-1234-4234-9234-123456789abc";
const model = id => api.studioModel(`higgsfield/${id}`);
async function submit(id, overrides = {}, response = { status: "queued", request_id: "request-one" }) {
  const selected = model(id), calls = [];
  const result = await api.startStudioGeneration({ model: selected, prompt: "A campaign scene", aspectRatio: selected.aspectRatios[0] ?? "",
    duration: selected.durations[0] ?? null, referenceUrls: [], key: "fixture-id:fixture-secret", requestKey: "durable-request-one",
    assertCurrent: async () => {}, fetch: async (url, options) => { calls.push({ url, options, input: JSON.parse(options.body) }); return Response.json(response); }, ...overrides });
  return { result, ...calls[0] };
}

test("active catalog is Higgsfield-only and request bodies match each model's reference roles and controls", async () => {
  assert.ok(api.STUDIO_MODELS.length >= 6);
  assert.ok(api.STUDIO_MODELS.every(item => item.provider === "higgsfield"));
  const textVideo = await submit("kling-video/v3.0/pro/text-to-video", { duration: 15, aspectRatio: "9:16", settings: { sound: false } });
  assert.equal(textVideo.url, "https://api.higgsfield.ai/kling-video/v3.0/pro/text-to-video");
  assert.deepEqual(textVideo.input, { prompt: "A campaign scene", aspect_ratio: "9:16", duration: 15, sound: "off", cfg_scale: 0.5, multi_shots: false });
  assert.equal(textVideo.options.headers["Idempotency-Key"], "durable-request-one");
  const frames = await submit("kling-video/v3.0/pro/image-to-video", { referenceUrls: [image, modelPhoto] });
  assert.equal(frames.input.image_url, image); assert.equal(frames.input.last_image_url, modelPhoto);
  assert.equal("aspect_ratio" in frames.input, false); assert.equal("resolution" in frames.input, false);
  const campaign = await submit("marketing-studio/image", { settings: { resolution: "4k" }, referenceUrls: [image] });
  assert.deepEqual(campaign.input, { prompt: "A campaign scene", aspect_ratio: "auto", resolution: "4k", quality: "high", moderation: "auto", enhance_prompt: false, image_urls: [image] });
  const preset = await submit("marketing-studio/image", { settings: { presetId, productAssetId: "product-one", modelAssetId: "model-one" }, roleUrls: { product: image, model: modelPhoto } });
  assert.equal(preset.input.enhance_prompt, true); assert.equal(preset.input.preset_id, presetId);
  assert.deepEqual(preset.input.image_urls, [image, modelPhoto]);
  const character = await submit("higgsfield/ai-influencer", { prompt: "", referenceUrls: [image], settings: { identityAssetId: "model-one", influencer: { tier: "cats", seed: 42, variationIndex: 2, bodyColor: "#D9A066" } }, roleUrls: { identity: modelPhoto } });
  assert.deepEqual(character.input, { brief: "", tier: "cats", selection: {}, seed: 42, variation_index: 2, image_url: modelPhoto, item_image_urls: [image], body_color: "#D9A066" });
  const edit = await submit("higgsfield/genjutsu/restyle/v1.0", { prompt: "", settings: { presetId, sourceVideoAssetId: "video-one", resolution: "1080p" }, roleUrls: { sourceVideo: video }, referenceUrls: [image] });
  assert.deepEqual(edit.input, { prompt: "", video_url: video, preset_id: presetId, image_urls: [image], resolution: "1080p" });
  const seedance = await submit("bytedance/seedance-2.5/text-to-video", { prompt: "A cinematic scene at sunset" });
  assert.deepEqual(seedance.input, { prompt: "A cinematic scene at sunset", aspect_ratio: "16:9", duration: 5, resolution: "720p", generate_audio: true, output_format: "mp4" });
});

test("unsupported settings fail before any submission and terminal outcomes never become completed assets", async () => {
  await assert.rejects(api.startStudioGeneration({ model: api.studioModel("muapi/nano-banana-2"), prompt: "Old model", aspectRatio: "1:1", duration: null,
    referenceUrls: [], key: "fixture", assertCurrent: async () => {}, fetch: async () => assert.fail("retired models cannot dispatch") }), /supported Studio model/);
  for (const [id, options, message] of [
    ["kling-video/v3.0/pro/text-to-video", { duration: 30 }, /duration/],
    ["kling-video/v3.0/pro/image-to-video", { referenceUrls: [image], aspectRatio: "16:9" }, /aspect ratio/],
    ["marketing-studio/image", { settings: { presetId } }, /product photo/],
    ["marketing-studio/image", { settings: { resolution: "8k" } }, /resolution/],
    ["higgsfield/ai-influencer", { settings: { influencer: { tier: "normal", variationIndex: 1 } } }, /Human/],
    ["higgsfield/genjutsu/restyle/v1.0", { settings: { presetId } }, /source video/],
  ]) await assert.rejects(submit(id, { ...options, fetch: async () => { assert.fail("invalid inputs must not dispatch"); } }), message);
  for (const [status, message] of [["failed", /failed/], ["canceled", /canceled/], ["nsfw", /content policy/], ["moderated", /content policy/]]) {
    const response = await submit("kling-video/v3.0/pro/text-to-video", {}, { status, request_id: "terminal-one" });
    assert.equal(response.result.status, "failed"); assert.deepEqual(response.result.outputs, []); assert.match(response.result.error, message);
  }
  const empty = await submit("kling-video/v3.0/pro/text-to-video", {}, { status: "completed", request_id: "empty-one" });
  assert.equal(empty.result.status, "failed"); assert.deepEqual(empty.result.outputs, []);
});

test("Higgsfield MP4 uploads send credentials only to the API and preserve video content type on signed storage", async () => {
  const requests = [], bytes = new Uint8Array(32);
  bytes.set([0x66, 0x74, 0x79, 0x70], 4);
  const result = await api.uploadStudioReference({ provider: "higgsfield", key: "fixture-id:fixture-secret", name: "Source clip", mimeType: "video/mp4", bytes,
    assertCurrent: async () => {}, fetch: async (url, options) => {
      requests.push({ url, options });
      return options.method === "POST" ? Response.json({ upload_url: "https://storage.example.com/signed-upload", public_url: video }) : new Response(null, { status: 200 });
    } });
  assert.equal(result, video); assert.equal(requests.length, 2);
  assert.deepEqual(JSON.parse(requests[0].options.body), { content_type: "video/mp4" });
  assert.equal(requests[0].options.headers.Authorization, "Key fixture-id:fixture-secret");
  assert.equal(requests[1].options.headers.Authorization, undefined); assert.equal(requests[1].options.headers["Content-Type"], "video/mp4");
  await assert.rejects(api.uploadStudioReference({ provider: "higgsfield", key: "fixture", name: "Wrong file", mimeType: "video/mp4", bytes: new Uint8Array(32), assertCurrent: async () => {}, fetch: async () => assert.fail("invalid video must not dispatch") }), /MP4/);
});

test("live catalogs retain current IDs and appearance validation enforces tier, exclusive and facial-slot constraints", async () => {
  const calls = [];
  const access = { key: "fixture-id:fixture-secret", assertCurrent: async () => {}, fetch: async (url) => {
    calls.push(url); return Response.json({ items: [{ id: presetId, name: "Current preset", preview_url: image }], cursor: "next/page", total: 2 });
  } };
  const page = await api.listStudioPresets({ ...access, kind: "marketing", cursor: "previous/page" });
  assert.match(calls[0], /size=50&cursor=previous%2Fpage$/); assert.equal(page.cursor, "next/page"); assert.equal(page.items[0].imageUrl, image);
  await api.listStudioPresets({ ...access, kind: "video-edit" });
  assert.equal(calls[1], "https://api.higgsfield.ai/models/higgsfield/genjutsu/restyle/v1.0/presets");
  const catalog = { configRevision: "revision-2", categories: [{ key: "face", tiers: ["normal"], max: 2, options: [
    { key: "plain", tiers: null, slot: null, exclusive: true }, { key: "blue", tiers: ["normal"], slot: "eyes", exclusive: false }, { key: "green", tiers: ["normal"], slot: "eyes", exclusive: false },
  ] }] };
  assert.throws(() => api.validateInfluencerSelection({ influencer: { tier: "cats", selection: { face: ["blue"] } } }, catalog), /character type/);
  assert.throws(() => api.validateInfluencerSelection({ influencer: { tier: "normal", selection: { face: ["plain", "blue"] } } }, catalog), /compatible/);
  assert.throws(() => api.validateInfluencerSelection({ influencer: { tier: "normal", selection: { face: ["blue", "green"] } } }, catalog), /facial feature/);
  api.validateInfluencerSelection({ influencer: { tier: "normal", selection: { face: ["blue"] } } }, catalog);
});

test("campaign settings and owned reference roles persist; retired jobs poll while new legacy submissions are refused", async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "studio-higgsfield-state-")), requests = [];
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const deps = { dataDir, getAccountKey: () => "account-one", getProviderKey: async () => "fixture-id:fixture-secret", setProviderKey: async () => {}, assertAgentAccess: async () => {},
    publisher: { listConnections: async () => [], assertDraft: async () => {}, publish: async () => ({ id: "none", url: null }) },
    fetch: async (url, options) => { requests.push({ url, options }); return Response.json(options.method === "POST" ? { status: "queued", request_id: "native-request" } : { status: "completed", outputs: [image], request_id: "native-request" }); } };
  const studio = api.createContentStudio(deps); t.after(() => studio.dispose());
  const base = { name: "Launch", brandBrief: "", referenceAssetIds: [], agentId: null, automationEnabled: false, dailyGenerationLimit: 2 };
  const campaign = await studio.dispatch("saveProject", { ...base, objective: "Introduce the collection", status: "active", startsAt: 100, endsAt: 200 });
  const foreign = await studio.dispatch("saveProject", { ...base, name: "Other campaign" });
  const foreignAsset = await studio.dispatch("addReference", { projectId: foreign.id, name: "Identity", url: modelPhoto });
  const input = { projectId: campaign.id, requestKey: "character-one", modelId: "higgsfield/higgsfield/ai-influencer", prompt: "", referenceAssetIds: [] };
  await assert.rejects(studio.dispatch("generate", { ...input, settings: { identityAssetId: foreignAsset.id } }), /not in this Studio project/);
  const accepted = await studio.dispatch("generate", { ...input, settings: { influencer: { tier: "dogs", seed: 31 } } });
  assert.equal(accepted.status, "queued"); assert.equal(accepted.settings.influencer.seed, 31);
  await assert.rejects(studio.dispatch("generate", { ...input, settings: { influencer: { tier: "dogs", seed: 32 } } }), /different generation/);
  await assert.rejects(studio.dispatch("generate", { ...input, modelId: "muapi/nano-banana-2" }), /existing job status only/);
  assert.equal(requests.length, 1);
  studio.dispose();
  const directory = path.join(dataDir, "content-studio"), file = path.join(directory, (await readdir(directory)).find(name => name.endsWith(".json")));
  const saved = JSON.parse(await readFile(file, "utf8"));
  assert.equal(saved.projects[0].objective, "Introduce the collection");
  saved.jobs[0].modelId = "muapi/nano-banana-2";
  delete saved.projects[1].status; delete saved.projects[1].objective; delete saved.projects[1].startsAt; delete saved.projects[1].endsAt;
  await writeFile(file, JSON.stringify(saved));
  const restored = api.createContentStudio(deps); t.after(() => restored.dispose());
  const legacy = await restored.dispatch("refreshJob", { jobId: accepted.id });
  assert.equal(legacy.status, "completed"); assert.equal(requests[1].options.method, "GET");
  assert.match(requests[1].url, /api\.muapi\.ai\/api\/v1\/predictions\/native-request\/result$/);
  const snapshot = await restored.dispatch("snapshot", undefined);
  assert.equal(snapshot.projects[1].status, "planning"); assert.equal(snapshot.projects[1].startsAt, null);
  assert.equal("roleUrls" in snapshot.jobs[0], false);
});
