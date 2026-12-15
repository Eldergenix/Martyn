import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, test } from "node:test";
import { build } from "esbuild";
import { MessageChannel } from "node:worker_threads";
import { Window } from "happy-dom";

const directory = await mkdtemp(path.join(os.tmpdir(), "praxa-codex-thread-"));
const output = path.join(directory, "codex-thread.cjs");
after(() => rm(directory, { recursive: true, force: true }));
await build({
  stdin: { contents: `
import { act, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AssistantMessageContent, ConversationTranscript } from "./frontend/src/recovered/features/conversation/workspace/transcript.tsx";
export { responseActivityRows } from "./frontend/src/recovered/features/conversation/workspace/transcript-web-search.tsx";
export { projectTurnActivity } from "./frontend/src/recovered/features/conversation/workspace/turn-activity-disclosure.tsx";
export { act, createElement };
export function renderAssistant(props) { return renderToStaticMarkup(createElement(AssistantMessageContent, props)); }
export function renderTranscript(entries, props = {}) { return renderToStaticMarkup(createElement(ConversationTranscript, { conversationKey: "codex", entries, ...props })); }
export async function mountTranscript(props) {
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const render = next => act(async () => root.render(createElement(ConversationTranscript, { conversationKey: "codex", ...next })));
  await render(props);
  return { container, render, async unmount() { await act(async () => root.unmount()); container.remove(); } };
}
`, resolveDir: process.cwd(), sourcefile: "codex-thread-fixture.tsx", loader: "tsx" },
  outfile: output, bundle: true, format: "cjs", platform: "node", mainFields: ["module", "main"],
  target: "node22", jsx: "automatic", loader: { ".css": "empty", ".svg": "dataurl" },
});
const browser = new Window({ url: "https://codex-thread.test" });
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
const { renderAssistant, renderTranscript, mountTranscript, responseActivityRows, projectTurnActivity, act } = await import(pathToFileURL(output).href);
after(async () => {
  await browser.happyDOM.close();
  for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
  for (const [name, descriptor] of globals) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name]; }
});

test("web search metadata renders Codex activity rows above the answer and pills below it", () => {
  const metadata = { sources: [{ id: "url:https://example.com/docs/a", type: "url", title: "Example docs", url: "https://example.com/docs/a" }], citations: [],
    activities: [{ id: "ws_1", type: "web_search_call", status: "completed", label: "praxa minimap" }, { id: "ws_2", type: "web_search_call", status: "in_progress" }, { id: "fs_1", type: "file_search_call", status: "failed" }] };
  assert.deepEqual(responseActivityRows(metadata), [
    { id: "ws_1", kind: "web", state: "completed", detail: "praxa minimap" },
    { id: "ws_2", kind: "web", state: "active" },
    { id: "fs_1", kind: "documents", state: "failed" },
  ]);
  const markup = renderAssistant({ text: "Answer", responseMetadata: metadata });
  assert.ok(markup.indexOf('data-kind="web"') < markup.indexOf("Answer"), "activity rows precede the prose");
  assert.match(markup, /sand-activity-row[^>]*data-kind="web"[^>]*data-state="completed"[^>]*>.*Searched the web.*for praxa minimap/s);
  assert.match(markup, /data-state="active"[^>]*>.*Searching the web/s);
  assert.match(markup, /data-kind="documents"[^>]*data-state="failed"[^>]*>.*Document search failed/s);
  assert.match(markup, /sand-source-pill[^>]*href="https:\/\/example.com\/docs\/a"[^>]*>.*sand-source-pill__favicon.*example\.com/s);
  assert.doesNotMatch(markup, /sand-response-sources__activity|Sources<\/span>/);
});

test("source pills keep their native link role; the list wraps each pill in its own item", () => {
  const metadata = { sources: [{ id: "url:https://example.com/docs/a", type: "url", title: "Example docs", url: "https://example.com/docs/a" }], citations: [], activities: [] };
  const markup = renderAssistant({ text: "Answer", responseMetadata: metadata });
  const [pillTag] = markup.match(/<a[^>]*sand-source-pill"[^>]*>/) ?? [];
  assert.ok(pillTag, "the url source renders as a link");
  assert.doesNotMatch(pillTag, /\brole=/, "a link pill must not override its native role");
  assert.match(markup, /role="list"[^>]*>\s*<span[^>]*role="listitem"[^>]*>\s*<a[^>]*sand-source-pill"/s, "each pill sits inside its own list item");
});

test("the thinking row keeps the Praxa orb beside Codex's shimmer label and chevron", () => {
  const active = renderTranscript([{ kind: "message", id: "u", role: "user", author: "You", text: "Go", timestampMs: 1 },
    { kind: "thinking", id: "r", text: "**Planning**\n\nLooking at files.", isStreaming: true, timestampMs: 2 }], { isAgentRunning: true });
  assert.match(active, /sand-thinking-row[^>]*data-status="pending"/);
  assert.match(active, /sand-thinking-row__label[^>]*>Thinking</);
  assert.match(active, /sand-outline-item__icon[^>]*>.*praxa-thinking-orb/s, "an active row renders the orb in its icon slot");
  assert.match(active, /sand-thinking-row__viewport[^>]*data-streaming="true"/);
  const settled = renderTranscript([{ kind: "message", id: "u", role: "user", author: "You", text: "Go", timestampMs: 1 },
    { kind: "thinking", id: "r", text: "**Planning**\n\nLooked at files.", isStreaming: false, durationMs: 12_000, timestampMs: 2 }]);
  assert.match(settled, /sand-thinking-row__label[^>]*>Thought for 12s</);
  assert.match(settled, /sand-activity-disclosure__chevron/);
});

test("an empty streaming answer shows the Responding orb slot and a streaming answer keeps its trailing orb", () => {
  const empty = renderAssistant({ text: "", isStreaming: true });
  assert.match(empty, /sand-message-typing[^>]*>.*praxa-thinking-orb.*Responding…/s);
  const streaming = renderAssistant({ text: "Hello", isStreaming: true });
  assert.match(streaming, /sand-response-streaming[^>]*>.*praxa-thinking-orb.*Responding…/s);
  assert.doesNotMatch(streaming, /sand-response-announcement/);
});

const turn = (suffix, extra = {}) => [
  { kind: "message", id: `u${suffix}`, role: "user", author: "You", text: `Prompt ${suffix}`, timestampMs: 1000 },
  { kind: "thinking", id: `r${suffix}`, text: "Plan", isStreaming: false, durationMs: 2000, timestampMs: 1500 },
  { kind: "tool-call", id: `t${suffix}`, name: "read_file", status: "done", summary: "Read a.ts", timestampMs: 3000 },
  { kind: "message", id: `a${suffix}`, role: "assistant", author: "Agent", text: `Answer ${suffix}`, timestampMs: 73_500, ...extra },
];

test("completed turns collapse their activity behind Worked for; running or failed turns stay expanded", () => {
  const completed = projectTurnActivity(turn("1"), { isAgentRunning: false, terminalOutcomes: new Map() });
  assert.deepEqual(completed.get("u1"), { turnId: "u1", activityIds: ["r1", "t1"], collapsible: true, workedForMs: 72_500, dividerAfterId: "t1" });
  const running = projectTurnActivity(turn("2", { isStreaming: true }), { isAgentRunning: true, terminalOutcomes: new Map() });
  assert.equal(running.get("u2").collapsible, false);
  const failed = projectTurnActivity([...turn("3").slice(0, 3), { kind: "notice", id: "n3", text: "Failed", outcome: "failed", timestampMs: 4000 }], { isAgentRunning: false, terminalOutcomes: new Map() });
  assert.equal(failed.get("u3").collapsible, false);
  const unanswered = projectTurnActivity(turn("5").slice(0, 3), { isAgentRunning: false, terminalOutcomes: new Map() });
  assert.equal(unanswered.get("u5").collapsible, false, "a turn with no answer yet stays expanded");
  const markup = renderTranscript(turn("4"));
  assert.match(markup, /sand-turn-disclosure[^>]*>.*Worked for 1m 12s/s);
  assert.match(markup, /sand-turn-divider/);
  assert.match(markup, /sand-turn-activity[^>]*data-collapsed="true"[^>]*hidden=""[^>]*inert=""/, "collapsed activity is hidden and inert");
  assert.ok(markup.indexOf("sand-turn-disclosure") < markup.indexOf("Answer 4"), "the divider precedes the answer");
  assert.match(markup, /data-turn-key="u4"/);
});

test("grouped tool rows use Codex's connector column without an inner scroll bound", async t => {
  const identity = { nativeAgentId: "a", nativeSubmissionId: "s" };
  const view = await mountTranscript({ isAgentRunning: true, entries: [
    { kind: "message", id: "u", role: "user", author: "You", text: "Go", timestampMs: 1 },
    { kind: "tool-call", id: "t1", name: "read_file", status: "done", summary: "Read a.ts", timestampMs: 2, ...identity },
    { kind: "tool-call", id: "t2", name: "read_file", status: "done", summary: "Read b.ts", timestampMs: 3, ...identity },
  ] });
  t.after(() => view.unmount());
  const group = view.container.querySelector(".sand-tool-group");
  assert.ok(group, "two reads of one submission form a Codex activity group");
  await act(async () => { group.querySelector(".sand-activity-disclosure__toggle").click(); });
  const items = view.container.querySelector(".sand-tool-group__items");
  assert.ok(items);
  const entries = [...items.querySelectorAll(".sand-activity-entry")];
  assert.equal(entries.length, 2);
  assert.equal(entries[0].hasAttribute("data-first"), true);
  assert.equal(entries[1].hasAttribute("data-last"), true);
  assert.ok(entries[0].querySelector(".sand-activity-entry__column"), "each entry carries the connector column");
  assert.ok(entries[0].querySelector(".sand-activity-entry__content .sand-outline-item"), "the row renders inside the content column");
});

test("thread styles use Cursor tokens, never literal colours", async () => {
  const files = ["frontend/src/production/codex-workspace/dot-messages.css", "frontend/src/recovered/features/conversation/workspace/response-sources.css",
    "frontend/src/recovered/features/conversation/workspace/transcript-tool-content.css", "frontend/src/recovered/features/conversation/workspace/transcript-thinking-content.css",
    "frontend/src/recovered/features/conversation/workspace/activity-disclosure.css", "frontend/src/recovered/features/conversation/workspace/streaming-message-reveal.css",
    "frontend/src/recovered/features/conversation/cards/transcript-card/message-action-ui.css",
    "frontend/src/recovered/ui/duotone-tooltip.css", "frontend/src/recovered/features/conversation/workspace/conversation-minimap.css"];
  const literal = /#(?:[0-9a-f]{3,8})\b|\b(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch|color)\(|(?<![\w-])(?:white|black|red|green|blue|gray|grey|silver|orange|yellow|purple|pink)(?![\w-])/gi;
  for (const file of files) {
    // Mask gradients carry alpha stops, not theme colours (Codex's edge fades); everything else must be a token.
    const css = (await readFile(file, "utf8")).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(?:-webkit-)?mask(?:-image)?\s*:[^;]*;/g, "");
    assert.deepEqual(css.match(literal) ?? [], [], `${file} must derive colours from tokens`);
  }
});

test("a hidden prompt keeps its turn boundary; waiting or uncertain tools never collapse, failed ones do once answered", () => {
  const options = { isAgentRunning: false, terminalOutcomes: new Map() };
  const hidden = projectTurnActivity([...turn("1"), { kind: "message", id: "h2", role: "user", author: "You", text: "(routed)", hidden: true, timestampMs: 80_000 },
    { kind: "tool-call", id: "t2", name: "read_file", status: "done", summary: "Read b.ts", timestampMs: 81_000 },
    { kind: "message", id: "a2", role: "assistant", author: "Agent", text: "Answer 2", timestampMs: 90_000 }], options);
  assert.deepEqual(hidden.get("u1").activityIds, ["r1", "t1"], "the visible turn stops at the hidden prompt");
  assert.deepEqual(hidden.get("h2")?.activityIds, ["t2"], "the hidden prompt owns the activity that follows it");
  const withTool = tool => [...turn("3").slice(0, 2), { kind: "tool-call", id: "t3", name: "run", status: "done", timestampMs: 3000, ...tool }, turn("3")[3]];
  for (const summary of ["Waiting for approval", "Waiting for device", "Waiting for provider", "Operation needs reconciliation", "Operation status unconfirmed", "Operation pending"])
    assert.equal(projectTurnActivity(withTool({ summary }), options).get("u3").collapsible, false, `${summary} keeps the turn open`);
  assert.equal(projectTurnActivity(withTool({ status: "failed", summary: "Operation failed." }), options).get("u3").collapsible, true, "a failed tool in an answered turn collapses like Codex");
  assert.equal(projectTurnActivity(withTool({ status: "done", toolResult: { status: "denied" } }), options).get("u3").collapsible, true, "a denied tool in an answered turn collapses");
  assert.equal(projectTurnActivity(withTool({ status: "aborted", summary: "Operation cancelled." }), options).get("u3").collapsible, true);
});

test("streaming words are readable at the start of a brief arrival fade", async () => {
  const css = await readFile("frontend/src/recovered/features/conversation/workspace/streaming-message-reveal.css", "utf8");
  assert.match(css, /\.sand-message-reveal-segment\s*\{[^}]*animation:\s*sand-message-reveal\s+80ms\s+ease-out/);
  assert.match(css, /@keyframes sand-message-reveal\s*\{\s*from\s*\{\s*opacity:\s*\.8/);
});
