import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { MessageChannel } from "node:worker_threads";
import { build } from "esbuild";
import { Window } from "happy-dom";
import { STUDIO_MODELS } from "../source/shared/content-studio-models.ts";

test("prompt editing skips the media canvas while refreshed results and actions stay current", async t => {
  const browser = new Window({ url: "https://studio.test" });
  const probe = { canvasRenders: 0, creator: null };
  // React's ESM-bundled async act fallback creates MessageChannels; close their
  // Node ports with this fixture, as a browser would when its document closes.
  const channels = [];
  class TestMessageChannel extends MessageChannel {
    constructor() { super(); channels.push(this); }
  }
  const globals = new Map();
  for (const [name, value] of Object.entries({ window: browser, document: browser.document, localStorage: browser.localStorage, MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true, __studioRenderProbe: probe })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-studio-updates-"));
  let mounted;
  t.after(async () => {
    mounted?.unmount();
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    await browser.happyDOM.close();
    for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
    await rm(temporary, { recursive: true, force: true });
  });
  const output = path.join(temporary, "studio.mjs");
  await build({
    stdin: { contents: `
      import { act, createElement } from "react";
      import { createRoot } from "react-dom/client";
      import { StudioPage } from "./frontend/src/production/codex-workspace/StudioPage";
      export { act };
      export async function mount(bridge) {
        const container = document.createElement("div");
        document.body.append(container);
        const root = createRoot(container);
        await act(async () => root.render(createElement(StudioPage, {
          bridge, accountKey: "render-test", agents: [],
          onAutomate: async () => {}, onOpenAgent: () => {},
          onOpenConnections: () => {}, onOpenExternal: async () => {},
        })));
        return { container, unmount() { act(() => root.unmount()); container.remove(); } };
      }
    `, resolveDir: process.cwd(), loader: "tsx", sourcefile: "studio-updates-fixture.tsx" },
    outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", jsx: "automatic", loader: { ".css": "empty" },
    plugins: [{ name: "observe-studio-render-boundary", setup(build) {
      // Drive the real page's prompt state without depending on synthetic input
      // support in the DOM shim; the media canvas itself is not replaced.
      build.onLoad({ filter: /\/StudioCreator\.tsx$/ }, () => ({ loader: "tsx", contents: `export function StudioCreator(props) { globalThis.__studioRenderProbe.creator = props; return null; }` }));
      build.onLoad({ filter: /\/StudioCreationCanvas\.tsx$/ }, async ({ path: filename }) => {
        const source = await readFile(filename, "utf8");
        const signature = /function CreationCanvas\([^\n]+\) \{\n/;
        assert.match(source, signature);
        return { loader: "tsx", resolveDir: path.dirname(filename), contents: source.replace(signature, match => `${match}  globalThis.__studioRenderProbe.canvasRenders++;\n`) };
      });
    } }],
  });
  const { act, mount } = await import(pathToFileURL(output).href);
  const model = STUDIO_MODELS.find(model => model.family === "image");
  const project = { id: "campaign", name: "Campaign", brandBrief: "", referenceAssetIds: [], agentId: null, automationEnabled: false, dailyGenerationLimit: 3, createdAt: 1, updatedAt: 1 };
  const assets = Array.from({ length: 80 }, (_, index) => ({ id: `asset-${index}`, projectId: project.id, jobId: `job-${index}`, kind: "image", name: `Result ${index}`, url: `https://assets.test/${index}.png`, createdAt: index + 1 }));
  const jobs = assets.map(asset => ({ id: asset.jobId, projectId: project.id, modelId: model.id, prompt: "Original direction", referenceAssetIds: [], aspectRatio: "auto", duration: null, settings: { resolution: "2k" }, status: "completed", providerRequestId: "test", assetIds: [asset.id], error: null, createdAt: asset.createdAt, updatedAt: 1 }));
  let snapshot = { projects: [project], assets, jobs, drafts: [], models: STUDIO_MODELS, providers: [{ id: "higgsfield", configured: true }], connections: [], connectionError: null };
  mounted = await mount({ dispatch: async action => {
    assert.equal(action, "snapshot", "Editing and preview actions must not submit provider requests");
    return snapshot;
  } });
  const button = label => [...mounted.container.querySelectorAll("button")].find(node => node.textContent.trim() === label);
  await act(async () => button("Create").click());
  const before = probe.canvasRenders;
  assert.ok(before > 0, "The real media canvas mounted");
  for (let index = 0; index < 24; index++) act(() => probe.creator.onPrompt(`An edited direction ${index}`));
  assert.equal(probe.creator.prompt, "An edited direction 23");
  assert.equal(probe.canvasRenders, before, "Prompt keystrokes and autosave status must not rerender 80 result cards");

  snapshot = { ...snapshot, jobs: jobs.map(job => ({ ...job, prompt: "Refreshed direction", updatedAt: 2 })) };
  await act(async () => mounted.container.querySelector('[aria-label="Refresh Studio"]').click());
  assert.ok(probe.canvasRenders > before, "Changed generation records must reach the canvas");
  await act(async () => button("Use settings").click());
  assert.equal(probe.creator.prompt, "Refreshed direction", "Stable callbacks must use current snapshot data");
});
