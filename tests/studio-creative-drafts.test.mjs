import assert from "node:assert/strict";
import test from "node:test";
import { creationFingerprint, creativeDraftStorageKey, parseCreativeDrafts, restoreCreativeDraft } from "../frontend/src/production/codex-workspace/studio-creative-drafts.ts";
import { STUDIO_MODELS } from "../source/shared/content-studio-models.ts";

const projectId = "campaign-a";
const draft = (overrides = {}) => ({ id: "draft-a", projectId, name: "Product reveal", modelId: "higgsfield/kling-video/v3.0/pro/image-to-video", prompt: "A slow product reveal", aspectRatio: "", duration: 5, references: ["start", "end"], settings: { sound: true }, presetMode: false, updatedAt: 1780000000000, ...overrides });
const asset = (id, project = projectId, kind = "image") => ({ id, projectId: project, kind, name: id, jobId: null, url: `https://example.com/${id}`, createdAt: 1 });

test("restoring a creative draft cannot cross campaigns or promote a missing start frame", () => {
  assert.match(restoreCreativeDraft(draft(), "campaign-b", STUDIO_MODELS, []).error, /different campaign/);
  const restored = restoreCreativeDraft(draft(), projectId, STUDIO_MODELS, [asset("start", "campaign-b"), asset("end")]);
  assert.deepEqual(restored.creation.references, []);
  assert.match(restored.notices.join(" "), /references are unavailable/);
  const ready = restoreCreativeDraft(draft(), projectId, STUDIO_MODELS, [asset("start"), asset("end")]);
  assert.deepEqual(ready.creation.references, ["start", "end"]);
  assert.equal(ready.creation.settings.sound, true);
});

test("restoring a campaign preset keeps valid roles and resets unsupported format controls", () => {
  const saved = draft({ modelId: "higgsfield/marketing-studio/image", presetMode: true, aspectRatio: "4:5", duration: 900, references: [], settings: { presetId: "look-a", resolution: "8k", productAssetId: "product", modelAssetId: "wrong-kind", sourceVideoAssetId: "clip", sound: true } });
  const restored = restoreCreativeDraft(saved, projectId, STUDIO_MODELS, [asset("product"), asset("wrong-kind", projectId, "video"), asset("clip", projectId, "video")]);
  assert.equal(restored.creation.presetMode, true);
  assert.equal(restored.creation.settings.presetId, "look-a");
  assert.equal(restored.creation.settings.productAssetId, "product");
  assert.equal(restored.creation.settings.modelAssetId, undefined);
  assert.equal(restored.creation.settings.sourceVideoAssetId, undefined);
  assert.equal(restored.creation.settings.sound, undefined);
  assert.equal(restored.creation.settings.resolution, "2k");
  assert.equal(restored.creation.aspectRatio, "auto");
  assert.equal(restored.creation.duration, null);
  assert.equal(restored.notices.length, 2);
  assert.match(restoreCreativeDraft(draft({ modelId: "removed-model" }), projectId, STUDIO_MODELS, []).error, /no longer available/);
});

test("local draft records isolate accounts and never restore request authority or arbitrary settings", () => {
  assert.notEqual(creativeDraftStorageKey("account-a"), creativeDraftStorageKey("account-b"));
  const [parsed] = parseCreativeDrafts(JSON.stringify({ version: 1, drafts: [draft({ requestKey: "do-not-replay", approvedRevision: 3, settings: { sound: true, credentials: "unexpected-field", request_id: "provider-request" } }), draft({ id: "invalid-date", updatedAt: Number.MAX_SAFE_INTEGER })] }));
  assert.equal(parsed.requestKey, undefined);
  assert.equal(parsed.approvedRevision, undefined);
  assert.deepEqual(parsed.settings, { sound: true });
  assert.equal(parseCreativeDrafts(JSON.stringify({ version: 1, drafts: [draft({ updatedAt: Number.MAX_SAFE_INTEGER })] })).length, 0);
  assert.throws(() => parseCreativeDrafts('{"version":2,"drafts":[]}'));
  const { modelId, prompt, aspectRatio, duration, references, settings, presetMode } = parsed;
  assert.equal(creationFingerprint(parsed), creationFingerprint({ settings, references, duration, aspectRatio, prompt, modelId, presetMode }));
});
