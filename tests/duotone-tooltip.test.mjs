import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, test } from "node:test";
import { build } from "esbuild";
import { MessageChannel } from "node:worker_threads";
import { Window } from "happy-dom";

const directory = await mkdtemp(path.join(os.tmpdir(), "praxa-duotone-tooltip-"));
const output = path.join(directory, "duotone.cjs");
after(() => rm(directory, { recursive: true, force: true }));
await build({
  stdin: { contents: `
import { act, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DuotoneTooltipSurface, resolveDuotoneTooltipContent } from "./frontend/src/recovered/ui/duotone-tooltip.tsx";
import { SandTooltip } from "./frontend/src/recovered/ui/sand-floating-primitives.tsx";
import { TitleTooltipDelegate, readTitleTooltip, formatKeyShortcuts } from "./frontend/src/recovered/ui/title-tooltip-delegate.tsx";
export { act, createElement, resolveDuotoneTooltipContent, readTitleTooltip, formatKeyShortcuts };
export async function mountDelegate(children, { openDelay = 0 } = {}) {
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(createElement("div", { "data-platform": "darwin" }, createElement(TitleTooltipDelegate, { openDelay }), children)));
  return { container, async unmount() { await act(async () => root.unmount()); container.remove(); } };
}
export function renderSurface(props) { return renderToStaticMarkup(createElement(DuotoneTooltipSurface, props)); }
export async function mountTooltip(props) {
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const render = next => act(async () => root.render(createElement(SandTooltip, next, createElement("button", { type: "button", "aria-label": "Copy response" }, "Copy"))));
  await render(props);
  return { container, render, async unmount() { await act(async () => root.unmount()); container.remove(); } };
}
`, resolveDir: process.cwd(), sourcefile: "duotone-fixture.tsx", loader: "tsx" },
  outfile: output, bundle: true, format: "cjs", platform: "node", mainFields: ["module", "main"],
  target: "node22", jsx: "automatic", loader: { ".css": "empty", ".svg": "dataurl" },
});
const browser = new Window({ url: "https://tooltip.test" });
const channels = [];
class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
const globals = new Map();
for (const [name, value] of Object.entries({ window: browser, document: browser.document, navigator: browser.navigator, Node: browser.Node, Element: browser.Element, HTMLElement: browser.HTMLElement,
  ResizeObserver: browser.ResizeObserver, MutationObserver: browser.MutationObserver, getComputedStyle: browser.getComputedStyle.bind(browser),
  requestAnimationFrame: browser.requestAnimationFrame.bind(browser), cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
  MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true })) {
  globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}
const { renderSurface, resolveDuotoneTooltipContent, mountTooltip, mountDelegate, readTitleTooltip, formatKeyShortcuts, act, createElement } = await import(pathToFileURL(output).href);
after(async () => {
  await browser.happyDOM.close();
  for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
  for (const [name, descriptor] of globals) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name]; }
});

test("the duotone surface keeps two tones: band title above a card description, or a lip above a compact title", () => {
  const rich = renderSurface({ title: "Weekly summary", aside: "Last 7 days", description: "Visits grew 18%." });
  assert.match(rich, /class="duo-tooltip" data-variant="rich"/);
  assert.match(rich, /duo-tooltip__band[^>]*>.*duo-tooltip__title[^>]*>Weekly summary<.*duo-tooltip__aside[^>]*>Last 7 days</s);
  assert.match(rich, /duo-tooltip__card[^>]*>Visits grew 18%\.</);
  const compact = renderSurface({ title: "Copy" });
  assert.match(compact, /data-variant="compact"/);
  assert.match(compact, /duo-tooltip__band[^>]*>(?:(?!duo-tooltip__title).)*<\/div>/s, "a compact band holds no title");
  assert.match(compact, /duo-tooltip__card[^>]*>Copy</);
  assert.doesNotMatch(compact, /duo-tooltip__aside/);
});

test("legacy content maps onto the surface without losing the accessible name", () => {
  assert.deepEqual(resolveDuotoneTooltipContent({ content: "Reply" }), { title: "Reply", variant: "compact" });
  const rich = resolveDuotoneTooltipContent({ content: "https://example.com/a/very/long/path/that/keeps/going/and/going/forever", accessibleName: "Open link" });
  assert.equal(rich.variant, "rich"); assert.equal(rich.title, "Open link"); assert.equal(rich.description, "https://example.com/a/very/long/path/that/keeps/going/and/going/forever");
  const multiline = resolveDuotoneTooltipContent({ content: "Read by A\nRead by B", accessibleName: "Read 10:42" });
  assert.equal(multiline.variant, "rich"); assert.equal(multiline.description, "Read by A\nRead by B");
  assert.equal(resolveDuotoneTooltipContent({ title: "Branch", aside: "⌘⇧B" }).variant, "compact");
});

test("SandTooltip renders the duotone surface in its popup and still describes the trigger", async t => {
  const view = await mountTooltip({ title: "Copy response", aside: "⌘C", open: true });
  t.after(() => view.unmount());
  const popup = document.querySelector('[data-component="tooltip-popup"]');
  assert.ok(popup, "the floating surface is portaled");
  assert.ok(popup.querySelector(".duo-tooltip[data-variant='compact'] .duo-tooltip__card"));
  assert.equal(popup.querySelector(".duo-tooltip__aside").textContent, "⌘C");
  const trigger = view.container.querySelector("button");
  assert.equal(trigger.getAttribute("aria-describedby"), popup.id);
  assert.equal(popup.classList.contains("ui-menu__tooltip"), true);
});

test("keyboard shortcut attributes become a glyph aside on macOS", () => {
  assert.equal(formatKeyShortcuts("Meta+Shift+B", "darwin"), "⌘⇧B");
  assert.equal(formatKeyShortcuts("Control+Alt+Delete", "darwin"), "⌃⌥⌦");
  assert.equal(formatKeyShortcuts("Control+K", "win32"), "Ctrl+K");
});

test("a native title becomes a duotone tooltip, keeps its accessible name and closes when the element goes away", async t => {
  const view = await mountDelegate(createElement("div", null,
    createElement("button", { type: "button", title: "Reply", "data-id": "reply" }, createElement("svg")),
    createElement("button", { type: "button", title: "Read by A: 10:42\nRead by B: 10:44", "data-id": "receipt" }, "Read 10:44")));
  t.after(() => view.unmount());
  const reply = view.container.querySelector('[data-id="reply"]');
  await act(async () => { reply.dispatchEvent(new window.PointerEvent("pointerover", { bubbles: true })); });
  assert.equal(reply.getAttribute("title"), null, "the native tooltip is suppressed");
  assert.equal(reply.getAttribute("aria-label"), "Reply", "an icon-only control keeps its name");
  let popup = document.querySelector('[data-component="tooltip-popup"]');
  assert.ok(popup, "a popup opened");
  assert.equal(popup.querySelector(".duo-tooltip").dataset.variant, "compact");
  assert.equal(popup.querySelector(".duo-tooltip__card").textContent, "Reply");
  assert.equal(reply.getAttribute("aria-describedby"), popup.id);
  await act(async () => { reply.dispatchEvent(new window.PointerEvent("pointerout", { bubbles: true })); });
  assert.equal(document.querySelector('[data-component="tooltip-popup"][data-sand-presence="open"]'), null, "pointer leave closes");
  assert.equal(reply.hasAttribute("aria-describedby"), false, "the description link is released");
  const receipt = view.container.querySelector('[data-id="receipt"]');
  await act(async () => { receipt.focus(); receipt.dispatchEvent(new window.FocusEvent("focusin", { bubbles: true })); });
  popup = document.querySelector('[data-component="tooltip-popup"][data-sand-presence="open"]');
  assert.ok(popup, "focus opens");
  assert.equal(popup.querySelector(".duo-tooltip").dataset.variant, "rich");
  assert.equal(popup.querySelector(".duo-tooltip__title").textContent, "Read 10:44");
  assert.match(popup.querySelector(".duo-tooltip__card").textContent, /Read by A: 10:42\nRead by B: 10:44/);
  await act(async () => { receipt.remove(); await new Promise(resolve => setTimeout(resolve, 0)); });
  assert.equal(document.querySelector('[data-component="tooltip-popup"][data-sand-presence="open"]'), null, "removal closes without throwing");
});

test("explicit data attributes and React tooltips are respected", async t => {
  const view = await mountDelegate(createElement("div", null,
    createElement("button", { type: "button", title: "Branch", "aria-keyshortcuts": "Meta+Shift+B", "data-tooltip-description": "Start a new chat from this reply", "data-id": "branch" }, "Branch"),
    createElement("button", { type: "button", title: "Managed", "data-base-ui-tooltip-trigger": "", "data-id": "managed" }, "Managed")));
  t.after(() => view.unmount());
  const branch = view.container.querySelector('[data-id="branch"]');
  await act(async () => { branch.dispatchEvent(new window.PointerEvent("pointerover", { bubbles: true })); });
  const popup = document.querySelector('[data-component="tooltip-popup"][data-sand-presence="open"]');
  assert.ok(popup);
  assert.equal(popup.querySelector(".duo-tooltip__title").textContent, "Branch");
  assert.equal(popup.querySelector(".duo-tooltip__aside").textContent, "⌘⇧B");
  assert.equal(popup.querySelector(".duo-tooltip__card").textContent, "Start a new chat from this reply");
  const managed = view.container.querySelector('[data-id="managed"]');
  await act(async () => { managed.dispatchEvent(new window.PointerEvent("pointerover", { bubbles: true })); });
  assert.equal(managed.getAttribute("title"), "Managed", "a React-managed trigger is left alone");
});

test("a title re-set by a re-render refreshes the open tooltip and keeps the native tooltip suppressed", async t => {
  const view = await mountDelegate(createElement("button", { type: "button", title: "Enable word wrap", "data-id": "wrap" }, createElement("svg")));
  t.after(() => view.unmount());
  const wrap = view.container.querySelector('[data-id="wrap"]');
  const card = () => document.querySelector('[data-component="tooltip-popup"][data-sand-presence="open"] .duo-tooltip__card')?.textContent;
  await act(async () => { wrap.dispatchEvent(new window.PointerEvent("pointerover", { bubbles: true })); });
  assert.equal(card(), "Enable word wrap");
  await act(async () => { wrap.setAttribute("title", "Disable word wrap"); await new Promise(resolve => setTimeout(resolve, 0)); });
  assert.equal(wrap.getAttribute("title"), null, "the native tooltip stays suppressed after React rewrites the label");
  assert.equal(wrap.getAttribute("data-tooltip-title"), "Disable word wrap");
  assert.equal(wrap.getAttribute("aria-label"), "Disable word wrap", "the injected accessible name follows the label");
  assert.equal(card(), "Disable word wrap", "the open tooltip shows the new label");
  await act(async () => { wrap.dispatchEvent(new window.PointerEvent("pointerout", { bubbles: true })); });
  await act(async () => { wrap.setAttribute("title", "Enable word wrap"); await new Promise(resolve => setTimeout(resolve, 0)); });
  assert.equal(wrap.getAttribute("title"), null, "a label rewritten while closed is adopted too");
  assert.equal(wrap.getAttribute("aria-label"), "Enable word wrap");
});

test("scrolling elsewhere leaves a delegated tooltip and its pending open alone; scrolling its own container closes it", async t => {
  const view = await mountDelegate(createElement("div", null,
    createElement("div", { "data-id": "thread" }, createElement("button", { type: "button", title: "Copy", "data-id": "copy" }, "Copy")),
    createElement("div", { "data-id": "sidebar" }, createElement("button", { type: "button", title: "Archive", "data-id": "archive" }, "Archive"))), { openDelay: 20 });
  t.after(() => view.unmount());
  const thread = view.container.querySelector('[data-id="thread"]');
  const copy = view.container.querySelector('[data-id="copy"]');
  const archive = view.container.querySelector('[data-id="archive"]');
  const open = () => document.querySelector('[data-component="tooltip-popup"][data-sand-presence="open"]');
  await act(async () => { archive.dispatchEvent(new window.PointerEvent("pointerover", { bubbles: true })); });
  await act(async () => { thread.dispatchEvent(new window.Event("scroll")); await new Promise(resolve => setTimeout(resolve, 40)); });
  assert.ok(open(), "a streaming thread's auto-scroll does not cancel a pending sidebar tooltip");
  await act(async () => { thread.dispatchEvent(new window.Event("scroll")); });
  assert.ok(open(), "nor close an open one");
  await act(async () => { archive.dispatchEvent(new window.PointerEvent("pointerout", { bubbles: true })); copy.dispatchEvent(new window.PointerEvent("pointerover", { bubbles: true })); await new Promise(resolve => setTimeout(resolve, 40)); });
  assert.equal(open()?.querySelector(".duo-tooltip__card").textContent, "Copy");
  await act(async () => { thread.dispatchEvent(new window.Event("scroll")); });
  assert.equal(open(), null, "scrolling the tooltip's own container closes it");
});

test("hovering a React-managed trigger inside an open titled ancestor hands over to its own tooltip", async t => {
  const view = await mountDelegate(createElement("div", { title: "Section", "data-id": "section" },
    createElement("span", { "data-id": "label" }, "Section"),
    createElement("button", { type: "button", "data-base-ui-tooltip-trigger": "", "data-id": "managed" }, "Managed")));
  t.after(() => view.unmount());
  const label = view.container.querySelector('[data-id="label"]');
  const managed = view.container.querySelector('[data-id="managed"]');
  const open = () => document.querySelector('[data-component="tooltip-popup"][data-sand-presence="open"]');
  await act(async () => { label.dispatchEvent(new window.PointerEvent("pointerover", { bubbles: true })); });
  assert.ok(open(), "the titled ancestor opens");
  // In a browser the pointerout to a descendant is ignored, so the pointerover on the managed trigger is the only hand-over signal.
  await act(async () => { managed.dispatchEvent(new window.PointerEvent("pointerover", { bubbles: true })); });
  assert.equal(open(), null, "the delegated tooltip yields to the managed trigger");
});
