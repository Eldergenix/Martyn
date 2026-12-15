import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, test } from "node:test";
import { build } from "esbuild";
import { MessageChannel } from "node:worker_threads";
import { Window } from "happy-dom";

const directory = await mkdtemp(path.join(os.tmpdir(), "praxa-conversation-minimap-"));
const output = path.join(directory, "minimap.cjs");
after(() => rm(directory, { recursive: true, force: true }));
await build({
  stdin: { contents: `
import { act, createElement } from "react";
import { ConversationTranscript } from "./frontend/src/recovered/features/conversation/workspace/transcript.tsx";
import * as minimap from "./frontend/src/recovered/features/conversation/workspace/conversation-minimap.tsx";
export { projectMinimapTurns, minimapCurrentRange, createMinimapProjectionCache, MINIMAP_MIN_TURNS } from "./frontend/src/recovered/features/conversation/workspace/conversation-minimap-model.ts";
export const flashUserRow = (...args) => minimap.flashUserRow(...args);
export { act, createElement };
export async function mountTranscript({ hostWidth = 900, ...props }) {
  const { createRoot } = await import("react-dom/client");
  const host = document.createElement("div"); host.className = "sand-chat-stage";
  host.getBoundingClientRect = () => ({ x: 0, y: 0, top: 0, left: 0, right: hostWidth, bottom: 800, width: hostWidth, height: 800 });
  document.body.append(host);
  const view = { host, flashes: [] };
  // Navigation is observed through its visible effect: the 1s bubble flash on the target row.
  const recorder = new MutationObserver(records => { for (const record of records) if (record.target.hasAttribute("data-minimap-flash")) view.flashes.push(record.target.closest("[data-entry-id]")?.dataset.entryId ?? null); });
  recorder.observe(host, { attributes: true, subtree: true, attributeFilter: ["data-minimap-flash"] });
  view.flashed = () => host.querySelector("[data-minimap-flash]")?.closest("[data-entry-id]")?.dataset.entryId ?? null;
  const root = createRoot(host);
  view.render = next => act(async () => root.render(createElement(ConversationTranscript, { conversationKey: "rail", ...props, ...next })));
  view.unmount = async () => { recorder.disconnect(); await act(async () => root.unmount()); host.remove(); };
  await view.render({});
  return view;
}
`, resolveDir: process.cwd(), sourcefile: "minimap-fixture.tsx", loader: "tsx" },
  outfile: output, bundle: true, format: "cjs", platform: "node", mainFields: ["module", "main"],
  target: "node22", jsx: "automatic", loader: { ".css": "empty", ".svg": "dataurl" },
});
const browser = new Window({ url: "https://minimap.test" });
const channels = [];
class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
const globals = new Map();
for (const [name, value] of Object.entries({ window: browser, document: browser.document, navigator: browser.navigator, Node: browser.Node, Element: browser.Element, HTMLElement: browser.HTMLElement,
  ResizeObserver: browser.ResizeObserver, MutationObserver: browser.MutationObserver, getComputedStyle: browser.getComputedStyle.bind(browser),
  requestAnimationFrame: browser.requestAnimationFrame.bind(browser), cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
  CustomEvent: browser.CustomEvent, MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true })) {
  globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}
const { projectMinimapTurns, minimapCurrentRange, createMinimapProjectionCache, MINIMAP_MIN_TURNS, mountTranscript, flashUserRow, act } = await import(pathToFileURL(output).href);
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
after(async () => {
  await browser.happyDOM.close();
  for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
  for (const [name, descriptor] of globals) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name]; }
});

const user = (n, text = `Question ${n}`) => ({ kind: "message", id: `u${n}`, role: "user", author: "You", text, timestampMs: n * 10 });
const agent = (n, text = `Answer ${n}`) => ({ kind: "message", id: `a${n}`, role: "assistant", author: "Agent", text, timestampMs: n * 10 + 5 });
const thread = count => Array.from({ length: count }, (_, i) => [user(i + 1), agent(i + 1)]).flat();

test("turns project one rail item per visible prompt with plain-text titles and reply previews", () => {
  assert.equal(MINIMAP_MIN_TURNS, 4);
  const turns = projectMinimapTurns([user(1, "# Fix **the** bug\nmore"), { kind: "thinking", id: "r", text: "", timestampMs: 11 }, agent(1, "> Sure, *done*."),
    { ...user(2), hidden: true }, agent(2), user(3, "x".repeat(300)), { kind: "message", id: "a3", role: "assistant", author: "Agent", text: "", timestampMs: 36, attachments: [{ id: "f", path: "/f.png", name: "f.png" }] }]);
  assert.equal(turns.length, 2);
  assert.deepEqual(turns[0], { id: "u1", entryId: "u1", index: 0, title: "Fix the bug", description: "Sure, done.", attachmentCount: 0 }, "the title is the prompt's first line");
  assert.equal(turns[1].title.length, 200);
  assert.equal(turns[1].attachmentCount, 1);
  assert.equal(turns[1].description, undefined);
});

test("the current range spans first to last visible turn and survives a viewport with no prompt", () => {
  const order = ["u1", "u2", "u3", "u4", "u5"];
  assert.deepEqual(minimapCurrentRange(new Set(["u2", "u4"]), order, []), ["u2", "u3", "u4"]);
  assert.deepEqual(minimapCurrentRange(new Set(), order, ["u3"]), ["u3"]);
});

test("the rail appears from four turns, marks the current turn, navigates, and scrubs", async t => {
  const view = await mountTranscript({ entries: thread(3) });
  t.after(() => view.unmount());
  assert.equal(document.querySelector(".sand-minimap"), null, "three turns stay quiet");
  await view.render({ entries: thread(6) });
  const rail = document.querySelector(".sand-minimap");
  assert.ok(rail, "four or more turns show the rail");
  assert.equal(rail.getAttribute("aria-label"), "User messages");
  assert.equal(rail.querySelectorAll(".sand-minimap__item").length, 6);
  assert.equal(rail.querySelector('.sand-minimap__item[aria-current="true"]').dataset.turnId, "u6", "a fresh thread follows the latest turn");
  assert.equal(rail.querySelector('[data-direction="next"]').disabled, true);
  assert.equal(rail.querySelector('[data-direction="previous"]').disabled, false);
  await act(async () => { rail.querySelector('.sand-minimap__item[data-turn-id="u2"]').click(); });
  assert.equal(view.flashed(), "u2", "activating a marker flashes its prompt");
  await act(async () => { rail.querySelector('[data-direction="previous"]').click(); });
  assert.equal(view.flashed(), "u5", "previous moves one turn up from the first current turn");
  const item4 = rail.querySelector('.sand-minimap__item[data-turn-id="u4"]');
  await act(async () => { item4.dispatchEvent(new window.PointerEvent("pointerdown", { bubbles: true, button: 0, buttons: 1, pointerId: 1 })); });
  assert.equal(rail.querySelector(".sand-minimap__list").dataset.scrubbing, "true");
  assert.equal(view.flashed(), "u4", "pressing a marker lands on its turn");
  await act(async () => { item4.dispatchEvent(new window.PointerEvent("pointerup", { bubbles: true, pointerId: 1 })); });
  assert.equal(rail.querySelector(".sand-minimap__list").dataset.scrubbing, undefined);
});

test("the rail hides when the gutter beside the 736px column is narrower than 48px", async t => {
  const view = await mountTranscript({ entries: thread(5), hostWidth: 800 });
  t.after(() => view.unmount());
  assert.equal(document.querySelector(".sand-minimap"), null);
});

test("a scrub releases on the final marker and a plain click navigates once", async t => {
  const view = await mountTranscript({ entries: thread(6) });
  t.after(() => view.unmount());
  const rail = document.querySelector(".sand-minimap");
  const item = id => rail.querySelector(`.sand-minimap__item[data-turn-id="${id}"]`);
  const pointer = (target, type, init = {}) => act(async () => { target.dispatchEvent(new window.PointerEvent(type, { bubbles: true, button: 0, buttons: 1, pointerId: 1, ...init })); });
  await pointer(item("u3"), "pointerdown"); await pointer(item("u3"), "pointerup", { buttons: 0 }); await act(async () => { item("u3").click(); });
  await settle();
  assert.deepEqual(view.flashes.splice(0), ["u3"], "pointerdown, pointerup and the trailing click navigate once");
  document.elementFromPoint = () => item("u5");
  t.after(() => { delete document.elementFromPoint; });
  await pointer(item("u2"), "pointerdown");
  await pointer(rail.querySelector(".sand-minimap__list"), "pointermove", { clientY: 50 });
  await pointer(item("u2"), "pointerup", { buttons: 0 }); await act(async () => { item("u2").click(); });
  await settle();
  assert.deepEqual(view.flashes.splice(0), ["u2", "u5"], "release keeps the final marker; the captured click does not jump back");
  assert.equal(view.flashed(), "u5");
  await act(async () => { item("u1").dispatchEvent(new window.KeyboardEvent("keydown", { bubbles: true, key: "Enter" })); item("u1").click(); });
  await settle();
  assert.deepEqual(view.flashes.splice(0), ["u1"], "keyboard activation still navigates");
});

test("a navigation flash waits for a windowed row to mount", async () => {
  const viewport = document.createElement("div"); document.body.append(viewport);
  const cancel = flashUserRow(viewport, "u9", { deadlineMs: 500 });
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(viewport.querySelector("[data-minimap-flash]"), null);
  viewport.innerHTML = '<div class="sand-message-row" data-role="user" data-entry-id="u9"><div class="sand-message" data-role="user"></div></div>';
  await new Promise(resolve => setTimeout(resolve, 80));
  assert.ok(viewport.querySelector('.sand-message[data-minimap-flash]'), "the bubble flashes once its row exists");
  cancel(); viewport.remove();
});

test("replacing the transcript clears the preview and scrub state", async t => {
  const view = await mountTranscript({ entries: thread(6) });
  t.after(() => view.unmount());
  const rail = document.querySelector(".sand-minimap");
  await act(async () => { rail.querySelector('.sand-minimap__item[data-turn-id="u3"]').dispatchEvent(new window.PointerEvent("pointerdown", { bubbles: true, button: 0, buttons: 1, pointerId: 3 })); });
  assert.ok(document.querySelector('[data-component="tooltip-popup"]'), "pressing a marker opens its preview");
  assert.equal(rail.querySelector(".sand-minimap__list").dataset.scrubbing, "true");
  const other = Array.from({ length: 5 }, (_, i) => [{ ...user(i + 1), id: `v${i + 1}` }, { ...agent(i + 1), id: `b${i + 1}` }]).flat();
  await view.render({ entries: other });
  assert.equal(document.querySelector('[data-component="tooltip-popup"]'), null, "no preview survives a replaced transcript");
  assert.equal(document.querySelector(".sand-minimap__list").dataset.scrubbing, undefined);
  assert.equal(document.querySelectorAll(".sand-minimap__item").length, 5);
});

test("streaming updates keep the turn projection and the scroll-spy observers stable", async t => {
  let constructed = 0;
  class CountingObserver { constructor() { constructed += 1; } observe() {} unobserve() {} disconnect() {} }
  const previous = Object.getOwnPropertyDescriptor(globalThis, "IntersectionObserver");
  Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, writable: true, value: CountingObserver });
  t.after(() => { if (previous) Object.defineProperty(globalThis, "IntersectionObserver", previous); else delete globalThis.IntersectionObserver; });
  const streaming = text => [...thread(5), user(6), { ...agent(6, text), isStreaming: true }];
  const view = await mountTranscript({ entries: streaming("Answer 6 begins") });
  t.after(() => view.unmount());
  assert.equal(constructed, 1);
  for (let i = 0; i < 3; i += 1) await view.render({ entries: streaming(`Answer 6 begins ${"and grows ".repeat(i + 1)}`) });
  assert.equal(constructed, 1, "no observer churn while a reply streams");
  const cache = createMinimapProjectionCache();
  const first = projectMinimapTurns(streaming("Answer 6"), cache);
  const second = projectMinimapTurns(streaming("Answer 6 and more"), cache);
  assert.equal(second[0], first[0], "untouched turns keep their identity across updates");
  assert.notEqual(second[5], first[5], "the streaming turn is re-projected");
  assert.equal(projectMinimapTurns(streaming("Answer 6 and more"), cache), second, "an unchanged thread keeps the same turn list");
});

test("the preview card clamps its description to three lines", async () => {
  const css = await readFile("frontend/src/recovered/features/conversation/workspace/conversation-minimap.css", "utf8");
  assert.match(css, /\.sand-minimap__preview[^{]*\.duo-tooltip__card[^{]*\{[^}]*-webkit-line-clamp:\s*3\b/);
});
