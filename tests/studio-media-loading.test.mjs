import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { Window } from "happy-dom";

test("video thumbnails wait for visibility while opened previews remain playable", async t => {
  const browser = new Window({ url: "https://studio.test" });
  const observers = [];
  class Observer {
    targets = new Set();
    constructor(callback) { this.callback = callback; observers.push(this); }
    observe(target) { this.targets.add(target); }
    unobserve(target) { this.targets.delete(target); }
    disconnect() { this.targets.clear(); }
    intersect(target, visible) { this.callback([{ target, isIntersecting: visible }]); }
  }
  const globals = new Map();
  for (const [name, value] of Object.entries({ window: browser, document: browser.document, IntersectionObserver: Observer, IS_REACT_ACT_ENVIRONMENT: true })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-studio-media-"));
  let mounted;
  t.after(async () => {
    mounted?.unmount();
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    await browser.happyDOM.close();
    await rm(temporary, { recursive: true, force: true });
  });
  const output = path.join(temporary, "media.mjs");
  await build({ stdin: { contents: `
    import { act, createElement } from "react";
    import { createRoot } from "react-dom/client";
    import { StudioAssetPreview } from "./frontend/src/production/codex-workspace/StudioMedia";
    export { act };
    export function mount() {
      const container = document.createElement("div");
      const root = createRoot(container);
      return { container, render(props) { act(() => root.render(createElement(StudioAssetPreview, props))); }, unmount() { act(() => root.unmount()); } };
    }
  `, resolveDir: process.cwd(), loader: "tsx", sourcefile: "studio-media-fixture.tsx" }, outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", jsx: "automatic" });
  const { mount, act } = await import(pathToFileURL(output).href);
  mounted = mount();
  const asset = { id: "clip", projectId: "campaign", jobId: null, kind: "video", name: "Campaign clip", url: "https://assets.test/clip.mp4", createdAt: 1 };
  mounted.render({ asset });
  const video = mounted.container.querySelector("video");
  assert.equal(video.getAttribute("src"), null, "Offscreen thumbnails must not fetch video metadata");
  act(() => observers[0].intersect(video, false));
  assert.equal(video.getAttribute("src"), null);
  act(() => observers[0].intersect(video, true));
  assert.equal(video.getAttribute("src"), asset.url);
  act(() => observers[0].intersect(video, false));
  assert.equal(video.getAttribute("src"), asset.url, "Keep the first frame when the user scrolls back");
  assert.equal(observers[0].targets.size, 0, "Loaded thumbnails stop observing");

  const replacement = { ...asset, url: "https://assets.test/replacement.mp4" };
  mounted.render({ asset: replacement });
  assert.equal(mounted.container.querySelector("video").getAttribute("src"), null, "A different clip waits for its own visibility");
  mounted.render({ asset: replacement, controls: true });
  const opened = mounted.container.querySelector("video");
  assert.equal(opened.getAttribute("src"), replacement.url);
  assert.equal(opened.hasAttribute("controls"), true);
  assert.ok(observers.every(observer => !observer.targets.size), "Unmounted thumbnails release their observers");
});
