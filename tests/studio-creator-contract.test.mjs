import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let directory, renderCreator, renderCalendar;
before(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "praxa-studio-controls-"));
  const output = path.join(directory, "controls.cjs");
  await build({ stdin: { contents: `
    import { createElement } from "react";
    import { renderToStaticMarkup } from "react-dom/server";
    import { StudioCreator } from "./frontend/src/production/codex-workspace/StudioCreator";
    import { StudioCalendar } from "./frontend/src/production/codex-workspace/StudioCalendar";
    import { STUDIO_MODELS } from "./source/shared/content-studio-models";
    const no = () => {};
    export function renderCreator(id, overrides = {}) {
      const model = STUDIO_MODELS.find(item => item.id === id);
      if (!model) throw new Error("Fixture requires a current model");
      return renderToStaticMarkup(createElement(StudioCreator, {
        bridge: { dispatch: async () => { throw new Error("Rendering must not submit a request"); } },
        models: STUDIO_MODELS, model, assets: [], prompt: "Campaign direction", aspectRatio: model.aspectRatios[0] ?? "",
        duration: model.durations[0] ?? null, references: [], settings: {}, presetMode: false,
        disabled: false, providerReady: true, submitting: false, uncertain: false,
        onModel: no, onPrompt: no, onAspectRatio: no, onDuration: no, onReferences: no, onSettings: no,
        onPresetMode: no, onUpload: no, onAddUrl: no, onProvider: no, onGenerate: no, ...overrides,
      }));
    }
    export function renderCalendar(drafts) {
      return renderToStaticMarkup(createElement(StudioCalendar, { drafts, assets: [], connections: [], onOpenDraft: no, onNewDraft: no }));
    }
  `, resolveDir: root, loader: "tsx", sourcefile: "studio-controls.tsx" }, outfile: output, bundle: true, format: "cjs", platform: "node", target: "node22", jsx: "automatic", loader: { ".css": "empty" } });
  ({ renderCreator, renderCalendar } = await import(pathToFileURL(output).href));
});
after(async () => { if (directory) await rm(directory, { recursive: true, force: true }); });

function generationDisabled(markup) {
  const button = markup.match(/<button\b[^>]*class="[^"]*cw-studio-generate[^"]*"[^>]*>/)?.[0];
  assert.ok(button, "Generation action must exist");
  return /\bdisabled(?:=|\s|>)/.test(button);
}

test("Kling image-to-video requires its start frame and does not expose unsupported aspect ratios", () => {
  const id = "higgsfield/kling-video/v3.0/pro/image-to-video";
  const empty = renderCreator(id);
  assert.equal(generationDisabled(empty), true);
  assert.match(empty, /Start frame/);
  assert.match(empty, /End frame/);
  assert.doesNotMatch(empty, />Aspect ratio</);
  assert.equal(generationDisabled(renderCreator(id, { references: ["start-frame"] })), false);
  assert.equal(generationDisabled(renderCreator(id, { references: ["start-frame"], providerReady: false })), true);
});

test("Marketing presets require distinct product and preset roles rather than generic image inputs", () => {
  const id = "higgsfield/marketing-studio/image";
  const props = { presetMode: true, references: ["unassigned-image"] };
  assert.equal(generationDisabled(renderCreator(id, props)), true);
  assert.equal(generationDisabled(renderCreator(id, { ...props, settings: { presetId: "campaign-look" } })), true);
  const ready = renderCreator(id, { ...props, settings: { presetId: "campaign-look", productAssetId: "product" } });
  assert.equal(generationDisabled(ready), false);
  assert.match(ready, /value="4k"/);
  assert.match(ready, /Model reference/);
  assert.equal(generationDisabled(renderCreator(id, { ...props, prompt: "", settings: { presetId: "campaign-look", productAssetId: "product" } })), true);
});

test("Influencer permits an optional brief while animal controls stay out of human requests", () => {
  const id = "higgsfield/higgsfield/ai-influencer";
  const human = renderCreator(id, { prompt: "", settings: { influencer: { tier: "normal" } } });
  assert.equal(generationDisabled(human), false);
  assert.match(human, /Identity photo/);
  assert.match(human, /Clothing &amp; item references/);
  assert.doesNotMatch(human, /Body color/);
  const animal = renderCreator(id, { prompt: "", settings: { influencer: { tier: "cats", variationIndex: 1 } } });
  assert.match(animal, /Body color/);
  assert.match(animal, />Variation</);
});

test("Video restyling requires a source clip and preset without invented duration or framing controls", () => {
  const id = "higgsfield/higgsfield/genjutsu/restyle/v1.0";
  assert.equal(generationDisabled(renderCreator(id, { prompt: "", settings: { sourceVideoAssetId: "clip" } })), true);
  const ready = renderCreator(id, { prompt: "", settings: { sourceVideoAssetId: "clip", presetId: "look" } });
  assert.equal(generationDisabled(ready), false);
  assert.doesNotMatch(ready, />Duration<|>Aspect ratio</);
  assert.match(ready, /first 30 seconds/);
});

test("Calendar leaves unscheduled drafts in review instead of assigning their creation dates as publication dates", () => {
  const now = Date.now();
  const base = { projectId: "campaign", assetIds: [], connectionId: "", revision: 1, approvedRevision: null, publication: null, publicationRequestId: null, error: null, createdAt: now, updatedAt: now };
  const markup = renderCalendar([{ ...base, id: "draft", caption: "Unscheduled fixture", status: "draft", scheduledAt: null }, { ...base, id: "scheduled", caption: "Scheduled fixture", status: "scheduled", scheduledAt: now }]);
  const queueStart = markup.indexOf('class="cw-studio-calendar-queue"');
  assert.ok(queueStart >= 0, "Undated review queue exists");
  assert.equal(markup.slice(0, queueStart).includes("Unscheduled fixture"), false);
  assert.match(markup.slice(queueStart), /Unscheduled fixture/);
  assert.match(markup.slice(0, queueStart), /Scheduled fixture/);
});
