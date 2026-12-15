import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { Window } from "happy-dom";

test("appearance choices load on disclosure or search and preserve current selection rules", async t => {
  const browser = new Window({ url: "https://studio.test" });
  const globals = new Map();
  for (const [name, value] of Object.entries({ window: browser, document: browser.document, IS_REACT_ACT_ENVIRONMENT: true })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-studio-appearance-"));
  let mounted;
  t.after(async () => {
    mounted?.unmount();
    await browser.happyDOM.close();
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    await rm(temporary, { recursive: true, force: true });
  });
  const output = path.join(temporary, "appearance.mjs");
  await build({ stdin: { contents: `
    import { act, createElement, useState } from "react";
    import { createRoot } from "react-dom/client";
    import { StudioAppearanceCatalog } from "./frontend/src/production/codex-workspace/StudioAppearanceCatalog";
    export function mount(categories) {
      const container = document.createElement("div");
      const root = createRoot(container);
      let current;
      function Editor({ query = "", tier = "normal", disabled = false }) {
        const [selection, setSelection] = useState({});
        current = selection;
        return createElement(StudioAppearanceCatalog, { categories, tier, selection, query, disabled, onSelection: setSelection });
      }
      return {
        container, get selection() { return current; },
        render(props = {}) { act(() => root.render(createElement(Editor, props))); },
        toggle(index, open) { act(() => { const details = container.querySelectorAll("details")[index]; details.open = open; details.dispatchEvent(new window.Event("toggle")); }); },
        choose(label) { act(() => container.querySelector('button[title="' + label + '"]').click()); },
        unmount() { act(() => root.unmount()); },
      };
    }
  `, resolveDir: process.cwd(), loader: "tsx", sourcefile: "studio-appearance-fixture.tsx" }, outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", jsx: "automatic" });
  const { mount } = await import(pathToFileURL(output).href);
  const option = (key, label, extra = {}) => ({ key, label, img: "https://assets.test/option.webp", color: null, tiers: null, slot: null, exclusive: false, ...extra });
  let catalogReads = 0;
  const features = [option("smile", "Smile", { slot: "mouth" }), option("grin", "Grin", { slot: "mouth" }), option("freckles", "Freckles"), option("bold", "Bold", { exclusive: true }), option("whiskers", "Whiskers", { tiers: ["cats"] })];
  const categories = [{ key: "face", label: "Face", tiers: ["normal", "cats"], max: 2, get options() { catalogReads++; return features; } }, { key: "hair", label: "Hair", tiers: ["normal"], max: 1, options: [option("brown", "Brown hair")] }];
  mounted = mount(categories);
  mounted.render();
  assert.equal(mounted.container.querySelectorAll("details").length, 2);
  assert.equal(mounted.container.querySelectorAll("button, img").length, 0, "Closed categories must not construct option buttons or image requests");
  mounted.toggle(0, true);
  assert.equal(mounted.container.querySelectorAll("button").length, 4, "Only compatible options mount when opened");
  mounted.choose("Smile"); mounted.choose("Freckles");
  assert.deepEqual(mounted.selection.face, ["smile", "freckles"]);
  mounted.choose("Grin");
  assert.deepEqual(mounted.selection.face, ["freckles", "grin"], "A facial slot replaces its earlier option");
  mounted.choose("Bold");
  assert.deepEqual(mounted.selection.face, ["bold"], "Exclusive choices clear their category");
  mounted.choose("Freckles");
  mounted.toggle(1, true); mounted.choose("Brown hair");
  assert.deepEqual(mounted.selection, { face: ["freckles"], hair: ["brown"] }, "New choices merge the latest selections across categories");
  const beforeTyping = catalogReads;
  mounted.render({ unrelatedPrompt: "Another word" });
  assert.equal(catalogReads, beforeTyping, "Unrelated editor rerenders must not revisit the option catalog");
  mounted.toggle(0, false); mounted.toggle(1, false);
  assert.equal(mounted.container.querySelectorAll("button, img").length, 0);
  mounted.render({ query: "freckle" });
  assert.equal(mounted.container.querySelectorAll("button").length, 1);
  assert.equal(mounted.container.querySelector("details").open, true);
  assert.equal(mounted.container.querySelector("button").getAttribute("aria-pressed"), "true");
  mounted.render({ query: "whisker" });
  assert.match(mounted.container.textContent, /No matching appearance options/);
  mounted.render({ query: "whisker", tier: "cats", disabled: true });
  assert.equal(mounted.container.querySelectorAll("button").length, 1);
  mounted.choose("Whiskers");
  assert.deepEqual(mounted.selection.face, ["freckles"], "Disabled option buttons cannot change selection");
});
