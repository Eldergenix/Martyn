import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, test } from "node:test";
import { build } from "esbuild";
import { MessageChannel } from "node:worker_threads";
import { Window } from "happy-dom";

const directory = await mkdtemp(path.join(os.tmpdir(), "praxa-user-message-content-"));
const output = path.join(directory, "user-message.cjs");
after(() => rm(directory, { recursive: true, force: true }));
await build({
  stdin: { contents: `
import { act, createElement, useRef, useState } from "react";
import { useSentMessageEditing } from "./frontend/src/production/use-sent-message-editing.ts";
import { renderToStaticMarkup } from "react-dom/server";
import { AssistantMessageContent, ConversationTranscript, MessageContentProviders, TranscriptThinkingRow, TranscriptToolCallRow, UserMessageContent } from "./frontend/src/recovered/features/conversation/workspace/transcript.tsx";
import { PraxaThinkingOrb } from "./frontend/src/recovered/features/conversation/workspace/praxa-thinking-orb.tsx";
export { DARK_THINKING_DOTS, DARK_THINKING_EXIT_MS, darkThinkingDotsAt } from "./frontend/src/recovered/features/conversation/workspace/praxa-thinking-orb-model.ts";
import { ContextReferenceChip } from "./frontend/src/recovered/features/conversation/workspace/context-reference-chip.tsx";
import { NativeAppMessageReference } from "./frontend/src/recovered/features/conversation/workspace/native-app-message-reference.tsx";
import { NativePluginMessageReference } from "./frontend/src/recovered/features/conversation/workspace/native-plugin-message-reference.tsx";
export { isNativeAppMessageReference } from "./frontend/src/recovered/features/conversation/workspace/native-app-message-reference.tsx";
export { isNativePluginMessageReference } from "./frontend/src/recovered/features/conversation/workspace/native-plugin-message-reference.tsx";
import { WorkspaceNavigation } from "./frontend/src/production/codex-workspace/WorkspaceNavigation.tsx";
import { MessageCodeText } from "./frontend/src/recovered/features/conversation/workspace/message-code-block.tsx";
import { ToolResultCard } from "./frontend/src/recovered/features/conversation/tool-results/view.tsx";
import { TerminalAnsiText } from "./frontend/src/recovered/features/terminal/output/ansi-text-view.tsx";
export { terminalAnsiRuns, terminalDisplaySource } from "./frontend/src/recovered/features/terminal/output/ansi-text.ts";
export function renderTerminalAnsi(source) { return renderToStaticMarkup(createElement(TerminalAnsiText, { children: source })); }
import { useActivityDisclosureAnchor } from "./frontend/src/recovered/features/conversation/workspace/activity-disclosure.tsx";
import { ConversationOutlinePanel } from "./frontend/src/recovered/features/conversation/workspace/conversation-outline-view.tsx";
export async function mountLiveActivityReaders(props) {
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  let snapshot;
  const handle = { get: () => snapshot, subscribe: () => () => {} };
  const provider = { snapshotsFor: () => handle, retain: () => () => {}, refresh: async () => snapshot };
  const render = next => act(async () => {
    snapshot = { accountKey: "account", agentId: next.owner, generation: 1, status: "ready", items: next.outline, error: null };
    root.render(createElement("div", null,
      createElement("div", { "data-live-reader": "chat" }, createElement(ConversationTranscript, { conversationKey: next.owner, entries: next.entries, isAgentRunning: next.running })),
      createElement("div", { "data-live-reader": "outline" }, createElement(ConversationOutlinePanel, { agentId: next.owner, presentation: "embedded", provider, isAgentRunning: next.running }))));
  });
  await render(props);
  return { container, render, async unmount() { await act(async () => root.unmount()); container.remove(); } };
}
function ActivityAnchorReader({ name, generation }) {
  const viewport = useRef(null);
  const anchor = useActivityDisclosureAnchor(viewport);
  const [expanded, setExpanded] = useState(false);
  return createElement("div", { key: generation, ref: viewport, "data-activity-reader": name },
    createElement(TranscriptToolCallRow, {
      entry: { kind: "tool-call", id: "shared-anchor", name: "read_file", summary: "Read the project file", status: "completed", timestampMs: 1 },
      expanded,
      onToggle: (_id, trigger) => { anchor(trigger); setExpanded(value => !value); },
    }));
}
export async function mountActivityAnchorReaders() {
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const render = ({ readers = ["first", "second"], generation = 0 } = {}) => act(async () => root.render(
    createElement("div", null, ...readers.map(name => createElement(ActivityAnchorReader, { key: name, name, generation })) )));
  await render();
  return { container, render, async unmount() { await act(async () => root.unmount()); container.remove(); } };
}
export { act };
export { createClientSideToolResultMergeState, mergeClientSideToolResultUpdate } from "./frontend/src/recovered/features/conversation/tool-results/proto-adapter.ts";
export { toolCommandDisplay, toolShellLabel } from "./frontend/src/recovered/features/conversation/tool-results/presentation.ts";
export async function mountToolResult(props) {
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const render = next => act(async () => root.render(createElement(ToolResultCard, next)));
  await render(props);
  return { container, render, async unmount() { await act(async () => root.unmount()); container.remove(); } };
}
export { highlightMessageCode } from "./frontend/src/recovered/features/conversation/workspace/message-code-highlighter.ts";
export { messageCodeLanguage, MESSAGE_CODE_HIGHLIGHT_MAX_LENGTH } from "./frontend/src/recovered/features/conversation/workspace/message-code-model.ts";
export { thinkingBodyText } from "./frontend/src/recovered/features/conversation/workspace/transcript-thinking-content.ts";
export { projectTranscriptEntry } from "./frontend/src/production/model.ts";
export { createFindInChatController } from "./frontend/src/recovered/features/conversation/workspace/find-in-chat-controller.ts";
function MessageEditOwnerReader(props) {
  const editing = useSentMessageEditing(props);
  props.onState(editing);
  return createElement(ConversationTranscript, { conversationKey: props.scopeKey, entries: props.entries, messageEditing: editing.messageEditing });
}
export async function mountMessageEditOwner(props) {
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const render = next => act(async () => root.render(createElement(MessageEditOwnerReader, next)));
  await render(props);
  return { container, render, async unmount() { await act(async () => root.unmount()); container.remove(); } };
}
export function renderTranscript(entries, props = {}) {
  return renderToStaticMarkup(createElement(ConversationTranscript, { conversationKey: "hidden-prompt-owner", entries, ...props }));
}
export async function mountConnectionTranscript(props) {
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const render = next => act(async () => root.render(createElement(ConversationTranscript, next)));
  await render(props);
  return { container, render, async unmount() { await act(async () => root.unmount()); container.remove(); } };
}
export { agentActivityPresentation } from "./frontend/src/recovered/features/conversation/workspace/sidebar-agent-status.ts";
export function renderUserMessage(text, richText) {
  return renderToStaticMarkup(createElement(UserMessageContent, { text, richText }));
}
function UserMessageReader(props) {
  const [expanded, setExpanded] = useState(false);
  return createElement(UserMessageContent, { ...props, expanded, onExpandedChange: setExpanded });
}
export async function mountUserMessage(props) {
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(createElement(UserMessageReader, props)));
  return { container, async unmount() { await act(async () => root.unmount()); container.remove(); } };
}
export async function mountLinkedMessage(props) {
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const render = next => act(async () => root.render(createElement(MessageContentProviders, {
    referenceAgentId: next.referenceAgentId, onOpenExternal: next.onOpenExternal,
  }, createElement(next.role === "assistant" ? AssistantMessageContent : UserMessageContent, {
    text: next.text, richText: next.richText,
  }))));
  await render(props);
  return { container, render, async unmount() { await act(async () => root.unmount()); container.remove(); } };
}
export function renderAssistantMessage(text, isStreaming) {
  return renderToStaticMarkup(createElement(AssistantMessageContent, { text, isStreaming }));
}
export async function mountAssistantMessage(props) {
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const render = next => act(async () => root.render(createElement(AssistantMessageContent, next)));
  await render(props);
  return { container, render, async unmount() { await act(async () => root.unmount()); container.remove(); } };
}
export function renderActivityReaders(entry, { expanded = true, isActive = false, isPaused = false } = {}) {
  const Row = entry.kind === "thinking" ? TranscriptThinkingRow : TranscriptToolCallRow;
  const props = { entry, expanded, isActive, isPaused, onToggle: () => {} };
  return renderToStaticMarkup(createElement("div", null, createElement(Row, props), createElement(Row, props)));
}
export async function mountThinkingReaders(props) {
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const render = next => act(async () => root.render(createElement("div", null,
    createElement(TranscriptThinkingRow, { entry: next.entry, isActive: next.isActive, isPaused: next.isPaused, expanded: false, onToggle: () => {} }),
    next.peer ? createElement(PraxaThinkingOrb, next.peer) : null)));
  await render(props);
  return { container, render, async unmount() { await act(async () => root.unmount()); container.remove(); } };
}
export function renderCodeText(code, language, highlight) {
  return renderToStaticMarkup(createElement(MessageCodeText, { code, language, highlight }));
}
export function renderUserMessageInChat(text, richText, referenceAgentId) {
  return renderToStaticMarkup(createElement(MessageContentProviders, {
    referenceAgentId,
    renderContextReference: (attrs, sourceAgentId) => createElement("span", { "data-reference-owner": sourceAgentId }, createElement(ContextReferenceChip, { attrs })),
  }, createElement(UserMessageContent, { text, richText })));
}
export async function mountContextReferences(props) {
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const render = next => act(async () => root.render(createElement("div", null,
    ...next.references.map(({ attrs, interactive }, index) => createElement(ContextReferenceChip, { key: index, attrs, onActivate: interactive ? next.onActivate : undefined })),
    createElement(WorkspaceNavigation, { page: "home", onNavigate: next.onNavigate, onOpenSettings: () => {} }))));
  await render(props);
  return { container, render, async unmount() { await act(async () => root.unmount()); container.remove(); } };
}
export async function mountNativeAppReference(props) {
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const render = next => act(async () => root.render(createElement(NativeAppMessageReference, next)));
  await render(props);
  return { container, render, async unmount() { await act(async () => root.unmount()); container.remove(); } };
}
export async function mountNativePluginReference(props) {
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const render = next => act(async () => root.render(createElement(NativePluginMessageReference, next)));
  await render(props);
  return { container, render, async unmount() { await act(async () => root.unmount()); container.remove(); } };
}
`, resolveDir: process.cwd(), loader: "tsx" },
  outfile: output, bundle: true, format: "cjs", platform: "node", target: "node22", jsx: "automatic",
  mainFields: ["module", "main"],
  loader: { ".css": "empty", ".svg": "dataurl", ".png": "dataurl" },
});
const { act, mountMessageEditOwner, terminalAnsiRuns, terminalDisplaySource, renderTerminalAnsi, createClientSideToolResultMergeState, mergeClientSideToolResultUpdate, toolCommandDisplay, toolShellLabel, mountToolResult, mountAssistantMessage, mountActivityAnchorReaders, mountContextReferences, mountUserMessage, mountLinkedMessage, highlightMessageCode, messageCodeLanguage, MESSAGE_CODE_HIGHLIGHT_MAX_LENGTH, thinkingBodyText, projectTranscriptEntry, createFindInChatController, renderTranscript, renderCodeText, renderActivityReaders, renderAssistantMessage, renderUserMessage, renderUserMessageInChat } = await import(pathToFileURL(output).href);
const { mountThinkingReaders, DARK_THINKING_DOTS, DARK_THINKING_EXIT_MS, darkThinkingDotsAt } = await import(pathToFileURL(output).href);
const { mountLiveActivityReaders } = await import(pathToFileURL(output).href);
const { mountConnectionTranscript, agentActivityPresentation } = await import(pathToFileURL(output).href);
const { mountNativeAppReference } = await import(pathToFileURL(output).href);
const { mountNativePluginReference } = await import(pathToFileURL(output).href);
const { isNativeAppMessageReference, isNativePluginMessageReference } = await import(pathToFileURL(output).href);
const rich = content => JSON.stringify({ type: "doc", content });
const text = value => ({ type: "text", text: value });

const shellSnapshot = overrides => ({ kind: "shell", toolCallId: "tool:raw%one", status: "success", path: null,
  command: "/bin/zsh -lc 'printf retained'", workingDirectory: "/a directory", summary: "A retained summary",
  output: "<script>retained output</script>\n", diff: "", isStreaming: false, isBackground: false, ...overrides });

test("grouped transcript tools retain details, copy actions, scoped navigation and blocking visibility", async t => {
  const browser = new Window({ url: "https://grouped-tools.test" });
  const globals = new Map(), channels = [];
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }
  browser.ResizeObserver = TestResizeObserver;
  for (const [name, value] of Object.entries({ window: browser, document: browser.document, navigator: browser.navigator,
    HTMLElement: browser.HTMLElement, Element: browser.Element, Node: browser.Node, ResizeObserver: TestResizeObserver,
    MutationObserver: browser.MutationObserver, requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
    cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser), getComputedStyle: browser.getComputedStyle.bind(browser),
    MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  let view;
  t.after(async () => {
    try { await view?.unmount(); }
    finally {
      await browser.happyDOM.close();
      for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
      for (const [name, descriptor] of globals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
      }
    }
  });
  const identity = { nativeAgentId: "agent", nativeSubmissionId: "turn" };
  const command = { kind: "tool-call", id: "command", name: "exec_command", status: "done", timestampMs: 2,
    activity: { kind: "command", command: "printf retained" }, toolResult: shellSnapshot({ toolCallId: "command" }), ...identity };
  const read = { kind: "tool-call", id: "read", name: "read_file", status: "done", timestampMs: 3,
    activity: { kind: "read", target: "/project/file.ts" }, summary: "Retained file contents", ...identity };
  const approval = { kind: "tool-call", id: "approval", name: "integration", status: "done", timestampMs: 4, summary: "Waiting for approval.", ...identity };
  const failed = { kind: "tool-call", id: "failed", name: "exec_command", status: "failed", timestampMs: 5, summary: "Tool failed.", ...identity };
  const handle = { current: null };
  const props = { conversationKey: "group-owner", entries: [command, read, approval, failed], transcriptHandleRef: handle };
  view = await mountConnectionTranscript(props);
  const group = () => view.container.querySelector('[data-kind="tool-group"]');
  const toggle = () => group().querySelector(".sand-activity-disclosure__toggle");
  assert.match(group().textContent, /Read files, ran a command/);
  assert.equal(toggle().getAttribute("aria-expanded"), "false");
  assert.equal(group().querySelector('[data-kind="tool-call"]'), null, "collapsed groups lazily mount children");
  assert.ok(view.container.querySelector('[data-activity="approval"]'));
  assert.ok(view.container.querySelector('[data-activity="failed"]'));
  await act(async () => assert.equal(handle.current.scrollToEntryWithoutHighlight(command.id), true));
  assert.equal(toggle().getAttribute("aria-expanded"), "true", "navigation opens the containing group");
  const child = group().querySelector('[data-tool-entry-id="command"]');
  assert.equal(child.querySelector(".sand-activity-disclosure__toggle").getAttribute("aria-expanded"), "true", "navigation also exposes the original detail");
  assert.ok(child.querySelector('[data-tool-copy="command"]'));
  assert.ok(child.querySelector('[data-tool-copy="output"]'));
  assert.match(child.textContent, /retained output/);
  await act(async () => toggle().click());
  assert.equal(group().querySelector('[data-kind="tool-call"]'), null);
  await act(async () => toggle().click());
  assert.equal(group().querySelector('[data-tool-entry-id="command"] .sand-activity-disclosure__toggle').getAttribute("aria-expanded"), "true", "group toggles retain leaf choices");
  await view.render({ ...props, conversationKey: "other-owner" });
  assert.equal(toggle().getAttribute("aria-expanded"), "false", "another conversation owns its own disclosure choices");
  await view.render({ ...props, conversationKey: "singleton-owner", entries: [command] });
  assert.equal(group(), null, "native default returns an ordinary completed singleton to its original leaf");
  assert.equal(view.container.querySelector('[data-kind="tool-call"] .sand-activity-disclosure__toggle').getAttribute("aria-expanded"), "false");
  assert.equal(view.container.querySelectorAll(".sand-transcript-item").length, 1, "a standalone singleton has one measured virtual row");
  await act(async () => assert.equal(handle.current.scrollToEntryWithoutHighlight(command.id), true));
  assert.ok(view.container.querySelector('[data-tool-copy="output"]'), "singleton navigation retains original copy actions");
  await view.render({ ...props, conversationKey: "singleton-command-owner", isAgentRunning: true,
    entries: [{ ...command, status: "pending" }] });
  assert.match(group().querySelector(".sand-outline-item__label").textContent, /Running printf retained/);
  assert.equal(toggle().getAttribute("aria-expanded"), "false", "an unfinished singleton retains the native group disclosure");
  assert.match(toggle().getAttribute("aria-label"), /printf retained/, "the full active command is accessible");
  await view.render({ ...props, conversationKey: "singleton-read-owner", isAgentRunning: true,
    entries: [{ ...read, status: "pending" }] });
  assert.match(group().textContent, /Reading file\.ts/);
  assert.equal(group().querySelector(".sand-activity-disclosure__toggle"), null, "unfinished exploration never manufactures a disclosure body");
  assert.equal(group().querySelector(".sand-activity-disclosure__visibility"), null);
  assert.equal(group().querySelector('[data-kind="tool-call"]'), null);
  const opened = [], observationId = "praxa-child:" + "a".repeat(64);
  const childEntry = { kind: "tool-call", id: "child-call", name: "spawn_agent", status: "done", timestampMs: 6,
    subagent: { observationId, title: "Source reader", status: "running" }, ...identity };
  const childProps = { ...props, entries: [childEntry], onOpenSubagent: id => opened.push(id) };
  await view.render(childProps);
  const childRow = () => view.container.querySelector(".sand-subagent-activity");
  assert.match(childRow().textContent, /Source reader started working/);
  assert.equal(childRow().querySelector(".sand-activity-disclosure__toggle"), null, "reported children use a standalone sentence");
  await act(async () => childRow().querySelector("button").click());
  assert.deepEqual(opened, [observationId], "child navigation uses only the real reported address");
  for (const [status, sentence] of [["done", "finished"], ["error", "finished with errors"], ["aborted", "was interrupted"]]) {
    await view.render({ ...childProps, entries: [{ ...childEntry, subagent: { ...childEntry.subagent, status } }] });
    assert.equal(childRow().textContent, "Source reader " + sentence);
  }
  await view.render({ ...childProps, onOpenSubagent: undefined });
  assert.equal(childRow().querySelector("button"), null, "no host navigation callback produces plain reported text");
});

test("terminal chat connection notices retain work and bind recovery to the current reader", async t => {
  const browser = new Window({ url: "https://chat-connection.test" });
  const globals = new Map(), channels = [];
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }
  browser.ResizeObserver = TestResizeObserver;
  for (const [name, value] of Object.entries({ window: browser, document: browser.document, navigator: browser.navigator,
    HTMLElement: browser.HTMLElement, Element: browser.Element, Node: browser.Node, ResizeObserver: TestResizeObserver,
    MutationObserver: browser.MutationObserver, requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
    cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser), getComputedStyle: browser.getComputedStyle.bind(browser),
    MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  let view;
  t.after(async () => {
    try { await view?.unmount(); }
    finally {
      await browser.happyDOM.close();
      for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
      for (const [name, descriptor] of globals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete globalThis[name];
      }
    }
  });
  const identity = { nativeAgentId: "agent-one", nativeSubmissionId: "turn-one" };
  const prompt = { kind: "message", id: "user", role: "user", author: "You", text: "Continue", timestampMs: 1, ...identity };
  const thinking = { kind: "thinking", id: "thinking", text: "Checking the request", isStreaming: true, timestampMs: 2, ...identity };
  const reply = { kind: "message", id: "reply", role: "assistant", author: "Praxa", text: "Already received response", isStreaming: true, timestampMs: 3, ...identity };
  const notice = projectTranscriptEntry({ kind: "notice", id: "connection", content: "unsafe provider prose", timestampMs: 4,
    connectionFailure: { kind: "chat-connection", state: "unavailable", reason: "computer", agentId: identity.nativeAgentId, private: "private detail" }, outcome: "failed" });
  assert.equal(notice.outcome, undefined);
  assert.equal(notice.connectionFailure.private, undefined);
  assert.ok(!JSON.stringify(notice).includes("unsafe provider prose"));
  assert.equal(agentActivityPresentation({ currentActivity: notice.connectionFailure, isRunning: true }).phase, "unavailable");
  assert.equal(agentActivityPresentation({ currentActivity: notice.connectionFailure, isRunning: true }).active, false);
  let retried = 0, opened = 0, release;
  const retry = () => { retried += 1; return new Promise(resolve => { release = resolve; }); };
  let props = { conversationKey: "account-one:chat-one", entries: [prompt, thinking, reply, notice], isAgentRunning: true,
    onRetryConnection: retry, onOpenConnectionComputer: () => { opened += 1; } };
  view = await mountConnectionTranscript(props);
  const button = label => [...view.container.querySelectorAll("button")].find(node => node.textContent === label);
  assert.match(view.container.textContent, /Already received response/);
  assert.match(view.container.textContent, /Couldn't load messages/);
  assert.doesNotMatch(view.container.textContent, /unsafe provider prose|private detail|Thought|Responding/);
  assert.ok(view.container.querySelector('[aria-label="Response paused; chat updates unavailable"][data-paused="true"]'));
  assert.ok(view.container.querySelector('[data-kind="thinking"][data-paused="true"]'));
  const sibling = { ...reply, id: "other-agent-reply", nativeAgentId: "agent-two", nativeSubmissionId: "turn-two", text: "Another agent is responding" };
  await view.render({ ...props, entries: [prompt, thinking, reply, sibling, notice] });
  assert.ok(view.container.querySelector('[aria-label="Response is streaming"]'), "a denied source does not pause another agent's stream");
  assert.ok(view.container.querySelector('[aria-label="Response paused; chat updates unavailable"]'));
  assert.equal(opened, 0);
  const retryButton = button("Retry");
  await act(async () => { retryButton.click(); retryButton.click(); });
  assert.equal(retried, 1);
  assert.equal(button("Retrying…").disabled, true);
  await act(async () => button("Computer details").click());
  assert.equal(opened, 1);
  const reconnectingNotice = { ...notice, connectionFailure: { ...notice.connectionFailure, retrying: true } };
  assert.equal(agentActivityPresentation({ currentActivity: reconnectingNotice.connectionFailure, isRunning: true }).phase, "reconnecting");
  const unownedReply = { ...reply, id: "unowned-reply", nativeAgentId: undefined, nativeSubmissionId: undefined, text: "Unattributed retained text" };
  await view.render({ ...props, entries: [prompt, thinking, reply, sibling, unownedReply, reconnectingNotice] });
  await act(async () => release());
  assert.equal(button("Retrying…").disabled, true, "a returned cached read cannot clear the native retry state");
  assert.equal(view.container.querySelectorAll('[aria-label="Response paused while reconnecting"]').length, 2, "matching and unknown native owners stay paused while observing");
  assert.ok(view.container.querySelector('[aria-label="Response is streaming"]'), "a healthy known sibling keeps streaming");
  assert.ok(view.container.querySelector('[data-kind="thinking"][data-paused="true"]'));
  assert.doesNotMatch(view.container.textContent, /Thought/);
  const currentThinking = { ...thinking, id: "reconnecting-reasoning", timestampMs: 5, text: "**Reviewing**\n\nChecking the current request" };
  const previousThinking = { ...currentThinking, id: "previous-reasoning", nativeSubmissionId: "previous-turn" };
  const foreignThinking = { ...currentThinking, id: "foreign-reasoning", nativeAgentId: "agent-two" };
  const canonicalEntries = [previousThinking, prompt, reply, foreignThinking, currentThinking];
  const canonicalProps = { ...props, entries: canonicalEntries, isAgentRunning: false, isReadReconnecting: true };
  const reasoningRow = id => view.container.querySelector(`[data-transcript-entry-id="${id}"] [data-kind="thinking"]`);
  await view.render(canonicalProps);
  assert.equal(reasoningRow(currentThinking.id).dataset.status, "pending", "a lost busy flag cannot complete explicitly streaming current reasoning");
  assert.equal(reasoningRow(currentThinking.id).dataset.paused, "true");
  assert.match(reasoningRow(currentThinking.id).textContent, /^Thinking$/);
  assert.equal(reasoningRow(currentThinking.id).querySelector('[aria-label="Reasoning summary"]'), null, "paused reasoning does not keep revealing its body");
  assert.equal(reasoningRow(previousThinking.id).dataset.status, "completed", "a reconnect cannot revive reasoning before the current prompt");
  assert.equal(reasoningRow(foreignThinking.id).dataset.status, "completed", "the current native pair cannot revive a different agent's reasoning");
  assert.match(view.container.textContent, /Already received response/);
  assert.ok(view.container.querySelector('[aria-label="Response paused while reconnecting"][data-paused="true"]'));
  assert.equal(view.container.querySelector('[aria-label="Response is streaming"]'), null);
  const previousReceipt = { kind: "notice", id: "previous-receipt", text: "Earlier turn stopped", timestampMs: 6, outcome: "aborted", ...identity, nativeSubmissionId: "previous-turn" };
  await view.render({ ...canonicalProps, entries: [...canonicalEntries, previousReceipt] });
  assert.equal(reasoningRow(currentThinking.id).dataset.status, "pending", "an older native terminal receipt cannot settle the current reasoning");
  assert.ok(view.container.querySelector('[aria-label="Response paused while reconnecting"]'));
  await view.render({ ...canonicalProps, isReadReconnecting: false, isAgentRunning: true });
  assert.equal(reasoningRow(currentThinking.id).dataset.status, "pending");
  assert.equal(reasoningRow(currentThinking.id).hasAttribute("data-paused"), false, "only the current live observation resumes motion");
  assert.match(reasoningRow(currentThinking.id).querySelector('[aria-label="Reasoning summary"]').textContent, /Checking the current request/);
  assert.ok(view.container.querySelector('[aria-label="Response is streaming"]'));
  await view.render({ ...canonicalProps, isAgentRunning: true, entries: [prompt, reply, { ...currentThinking, durationMs: 0 }] });
  assert.equal(reasoningRow(currentThinking.id).dataset.status, "completed", "an actual zero duration settles reasoning despite a stale stream flag");
  assert.match(reasoningRow(currentThinking.id).textContent, /Thought for 0s/);
  await view.render({ ...canonicalProps, isAgentRunning: true, entries: [prompt, { ...reply, isStreaming: false }, { ...currentThinking, isStreaming: false }] });
  assert.equal(reasoningRow(currentThinking.id).dataset.status, "completed", "an explicit native settled stream wins over reconnect and busy presentation");
  assert.equal(view.container.querySelector('[aria-label="Response paused while reconnecting"]'), null);
  assert.equal(view.container.querySelector('[aria-label="Response is streaming"]'), null);
  const currentReceipt = { ...previousReceipt, id: "current-receipt", text: "Current turn stopped", ...identity };
  await view.render({ ...canonicalProps, isAgentRunning: true, entries: [...canonicalEntries, currentReceipt] });
  assert.equal(reasoningRow(currentThinking.id).dataset.status, "completed", "an exact native terminal receipt ends retained reasoning even before stale stream flags clear");
  assert.equal(view.container.querySelector('[aria-label="Response paused while reconnecting"]'), null);
  assert.equal(view.container.querySelector('[aria-label="Response is streaming"]'), null);
  await view.render({ ...canonicalProps, isAgentSettled: true, isAgentRunning: true });
  assert.equal(reasoningRow(currentThinking.id).dataset.status, "completed", "actual reported subagent settlement cannot be revived by reconnect recovery");
  assert.match(view.container.textContent, /Already received response/);
  assert.equal(view.container.querySelector('[aria-label="Response paused while reconnecting"]'), null, "reported lifecycle settlement stops retained response composition");
  assert.equal(view.container.querySelector('[aria-label="Response is streaming"]'), null);
  assert.doesNotMatch(view.container.textContent, /Responding|Working|Thought for/);
  const approval = { kind: "tool-call", id: "independent-approval", name: "write_file", status: "pending", summary: "Waiting for approval.", timestampMs: 7, ...identity };
  await view.render({ ...canonicalProps, isAgentSettled: true, entries: [...canonicalEntries, approval] });
  assert.equal(view.container.querySelector('[data-kind="tool-call"][data-activity="approval"]').dataset.status, "pending", "whole-agent settlement does not resolve independent approval or tool state");
  assert.match(view.container.textContent, /Waiting for approval/);
  assert.equal(approval.status, "pending");
  assert.equal(currentThinking.isStreaming, true);
  assert.equal(currentThinking.durationMs, undefined);
  assert.equal(reply.isStreaming, true, "presentation never rewrites the native response snapshot");
  const liveTool = { kind: "tool-call", id: "paused-invocation", name: "read_file", status: "running", summary: "Read the current project file", timestampMs: 8, ...identity };
  const historicalTool = { ...liveTool, id: "historical-invocation", nativeSubmissionId: "previous-turn" };
  const ownedToolProps = { ...props, entries: [historicalTool, prompt, liveTool], isAgentRunning: true };
  const toolHeader = id => view.container.querySelector(`[data-transcript-entry-id="${id}"] .sand-activity-disclosure`);
  const toolToggle = id => toolHeader(id).querySelector("button");
  await view.render(ownedToolProps);
  assert.equal(toolToggle(liveTool.id).getAttribute("aria-expanded"), "true");
  assert.equal(toolToggle(historicalTool.id).getAttribute("aria-expanded"), "false", "a historical invocation does not acquire a live disclosure");
  await view.render({ ...ownedToolProps, isReadReconnecting: true });
  assert.equal(toolToggle(liveTool.id).getAttribute("aria-expanded"), "true", "pausing observation preserves the owned live disclosure choice");
  assert.equal(toolHeader(liveTool.id).querySelector(".sand-agent-activity-label"), null, "the retained live body does not keep animating its title while paused");
  await act(async () => toolToggle(liveTool.id).click());
  assert.equal(toolToggle(liveTool.id).getAttribute("aria-expanded"), "false");
  await view.render(ownedToolProps);
  assert.equal(toolToggle(liveTool.id).getAttribute("aria-expanded"), "false", "a collapse while paused writes the live preference and survives resume");
  await view.render({ ...ownedToolProps, isTransportDown: true });
  await act(async () => toolToggle(liveTool.id).click());
  assert.equal(toolToggle(liveTool.id).getAttribute("aria-expanded"), "true");
  await view.render(ownedToolProps);
  assert.equal(toolToggle(liveTool.id).getAttribute("aria-expanded"), "true", "expanding while transport is paused also uses the same live preference");
  await view.render({ ...ownedToolProps, entries: [prompt, { ...liveTool, status: "done", summary: "Read completed." }] });
  assert.equal(toolToggle(liveTool.id).getAttribute("aria-expanded"), "false", "actual invocation completion selects its independent settled preference");
  await view.render({ ...ownedToolProps, isAgentRunning: false });
  assert.equal(toolToggle(liveTool.id).getAttribute("aria-expanded"), "false", "a running field without a current busy owner cannot acquire a live disclosure");
  await view.render({ ...ownedToolProps, entries: [prompt, approval] });
  assert.equal(toolToggle(approval.id).getAttribute("aria-expanded"), "false", "a pending approval is not promoted to live composition");
  assert.equal(liveTool.status, "running");
  props = { ...props, conversationKey: "account-two:chat-two", entries: [{ ...notice, id: "other-connection" }],
    onRetryConnection: () => { retried += 10; } };
  await view.render(props);
  assert.equal(button("Retry").disabled, false);
  await act(async () => release());
  assert.equal(button("Retry").disabled, false);
  assert.equal(retried, 1);
  await act(async () => button("Retry").click());
  assert.equal(retried, 11);
  await view.render({ ...props, entries: [{ ...reply, isStreaming: false }], isAgentRunning: false });
  assert.match(view.container.textContent, /Already received response/);
  assert.doesNotMatch(view.container.textContent, /Couldn't load messages|Updates unavailable|Retry/);
});

test("live tool disclosures keep independent reader and settled choices", async t => {
  const browser = new Window({ url: "https://live-tool-disclosure.test" });
  const globals = new Map(), channels = [];
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }
  browser.ResizeObserver = TestResizeObserver;
  for (const [name, value] of Object.entries({ window: browser, document: browser.document, navigator: browser.navigator,
    HTMLElement: browser.HTMLElement, Element: browser.Element, Node: browser.Node, ResizeObserver: TestResizeObserver,
    MutationObserver: browser.MutationObserver, requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
    cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser), getComputedStyle: browser.getComputedStyle.bind(browser),
    MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  let view;
  t.after(async () => {
    try { await view?.unmount(); }
    finally {
      await browser.happyDOM.close();
      for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
      for (const [name, descriptor] of globals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete globalThis[name];
      }
    }
  });
  const identity = { nativeAgentId: "native-agent", nativeSubmissionId: "native-turn" };
  const prompt = { kind: "message", id: "prompt", role: "user", author: "You", text: "Read the file", timestampMs: 1, ...identity };
  const call = { kind: "tool-call", id: "call", name: "read_file", status: "pending", summary: "Reading the file", timestampMs: 2, ...identity };
  let props = { owner: "chat-one", running: true, entries: [prompt, call], outline: [{ kind: "user", id: prompt.id, text: prompt.text, ...identity }, call] };
  view = await mountLiveActivityReaders(props);
  const row = reader => view.container.querySelector('[data-live-reader="' + reader + '"] [data-kind="tool-call"]');
  const toggle = reader => row(reader).querySelector(".sand-activity-disclosure__toggle");
  const shown = reader => row(reader).querySelector(".sand-activity-disclosure__visibility").getAttribute("aria-hidden") === "false";
  for (const reader of ["chat", "outline"]) assert.equal(shown(reader), true, reader + " opens current invocation details");
  await act(async () => toggle("chat").click());
  assert.equal(shown("chat"), false);
  assert.equal(shown("outline"), true, "one reader's live choice does not alter another reader");
  const settled = { ...call, status: "done", summary: "Tool completed." };
  props = { ...props, running: false, entries: [prompt, settled], outline: [props.outline[0], settled] };
  await view.render(props);
  for (const reader of ["chat", "outline"]) {
    assert.equal(shown(reader), false, reader + " returns to its independent settled choice");
    assert.equal(row(reader).querySelector(".sand-outline-item__preview"), null, reader + " suppresses duplicate terminal boilerplate");
  }
  await act(async () => toggle("chat").click());
  assert.equal(shown("chat"), true);
  assert.equal(shown("outline"), false);
  assert.match(row("chat").querySelector(".sand-outline-item__detail-text").textContent, /Tool completed\./, "original detail remains available");
  props = { ...props, running: true, entries: [prompt, call], outline: [props.outline[0], call] };
  await view.render(props);
  assert.equal(shown("chat"), false, "resuming the same invocation retains its live-collapse choice");
  assert.equal(shown("outline"), true);
  props = { ...props, running: false, entries: [prompt, settled], outline: [props.outline[0], settled] };
  await view.render(props);
  assert.equal(shown("chat"), true, "settled expansion is separate from the live-collapse choice");
  await view.render({ ...props, owner: "chat-two" });
  for (const reader of ["chat", "outline"]) assert.equal(shown(reader), false, "another owner starts with its own settled choice");
  await view.render(props);
  for (const reader of ["chat", "outline"]) assert.equal(shown(reader), false, "returning does not revive an older owner incarnation");
});

test("thinking readers retain paused presence, resume their origin and recover the same GPU canvas", async t => {
  const browser = new Window({ url: "https://thinking-lifecycle.test" });
  const channels = [], globals = new Map(), frames = new Map(), timers = new Map(), observers = [];
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  class TestIntersectionObserver {
    constructor(callback) { this.callback = callback; observers.push(this); }
    observe(target) { this.target = target; }
    disconnect() { this.target = null; }
  }
  let now = 100_000, nextHandle = 0, hidden = false;
  const requestFrame = callback => { const id = ++nextHandle; frames.set(id, callback); return id; };
  const cancelFrame = id => frames.delete(id);
  for (const [name, value] of Object.entries({ window: browser, document: browser.document, navigator: browser.navigator,
    HTMLElement: browser.HTMLElement, Element: browser.Element, Node: browser.Node, MutationObserver: browser.MutationObserver,
    IntersectionObserver: TestIntersectionObserver, requestAnimationFrame: requestFrame, cancelAnimationFrame: cancelFrame,
    MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  Object.defineProperty(browser.document, "hidden", { configurable: true, get: () => hidden });
  browser.requestAnimationFrame = requestFrame; browser.cancelAnimationFrame = cancelFrame;
  browser.setTimeout = (callback, delay) => { const id = ++nextHandle; timers.set(id, { callback, at: now + delay }); return id; };
  browser.clearTimeout = id => timers.delete(id);
  const originalNow = Date.now, originalContext = browser.HTMLCanvasElement.prototype.getContext;
  Date.now = () => now;
  const gpuCanvases = [], surfaces = new WeakMap();
  const programs = [], buffers = [], shaders = [], deletedPrograms = [], deletedBuffers = [], deletedShaders = [];
  let failCompile = false, lastDraw;
  const uniforms = {};
  const gl = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4, ARRAY_BUFFER: 5, STATIC_DRAW: 6, FLOAT: 7, TRIANGLES: 8,
    createProgram() { const value = {}; programs.push(value); return value; },
    createBuffer() { const value = {}; buffers.push(value); return value; },
    createShader() { const value = {}; shaders.push(value); return value; },
    deleteProgram(value) { deletedPrograms.push(value); }, deleteBuffer(value) { deletedBuffers.push(value); }, deleteShader(value) { deletedShaders.push(value); },
    shaderSource() {}, compileShader() {}, attachShader() {}, linkProgram() {}, useProgram() {}, bindBuffer() {}, bufferData() {},
    enableVertexAttribArray() {}, vertexAttribPointer() {}, viewport() {},
    getShaderParameter() { return !failCompile; }, getProgramParameter() { return true; }, getAttribLocation() { return 0; },
    getUniformLocation(_program, name) { return { name }; },
    uniform2f() {}, uniform1f(location, value) { uniforms[location.name] = value; },
    uniform4fv(location, value) { uniforms[location.name] = [...value]; },
    drawArrays() { lastDraw = { opacity: uniforms.opacity, dots: [...uniforms["dots[0]"]] }; },
  };
  browser.HTMLCanvasElement.prototype.getContext = function (type) {
    if (type === "webgl") { if (!gpuCanvases.includes(this)) gpuCanvases.push(this); return gl; }
    if (type !== "2d") return null;
    if (!surfaces.has(this)) surfaces.set(this, { clearRect() {}, drawImage() { this.draw = lastDraw; },
      createImageData(width, height) { return { data: new Uint8ClampedArray(width * height * 4) }; },
      putImageData(pixels) { this.software = pixels; } });
    return surfaces.get(this);
  };
  let view;
  t.after(async () => {
    try { await view?.unmount(); }
    finally {
      Date.now = originalNow; browser.HTMLCanvasElement.prototype.getContext = originalContext;
      await browser.happyDOM.close();
      for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
      for (const [name, descriptor] of globals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete globalThis[name];
      }
    }
  });
  const expected = time => [...darkThinkingDotsAt(time, new Float32Array(24))];
  const entry = { kind: "thinking", id: "retained-thinking", text: "", timestampMs: now - 1_200 };
  let props = { entry, isActive: true, isPaused: true, peer: { paused: true, origin: entry.timestampMs } };
  const render = async changes => { props = { ...props, ...changes }; await view.render(props); };
  const step = async milliseconds => {
    now += milliseconds;
    await act(async () => {
      const pending = [...frames.values()]; frames.clear();
      for (const callback of pending) callback(now);
      for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); timer.callback(); }
    });
  };
  view = await mountThinkingReaders(props);
  const rowCanvas = view.container.querySelector(".sand-thinking-row canvas");
  assert.ok(rowCanvas, "an initially paused active row retains its orb");
  assert.equal(view.container.querySelectorAll("canvas").length, 2);
  assert.equal(gpuCanvases.length, 1, "multiple visible owners share one GPU context");
  assert.equal(frames.size, 0);
  assert.equal(surfaces.get(rowCanvas).draw.opacity, 1);
  assert.deepEqual(surfaces.get(rowCanvas).draw.dots, expected(DARK_THINKING_DOTS.stillTime));

  await render({ isPaused: false });
  assert.equal(frames.size, 1);
  await step(200);
  assert.deepEqual(surfaces.get(rowCanvas).draw.dots, expected((now - entry.timestampMs) / 1000));
  await render({ isPaused: true });
  assert.equal(frames.size, 0, "pausing cancels the pending shared frame");
  await step(1_000);
  assert.equal(view.container.querySelector(".sand-thinking-row canvas"), rowCanvas);
  assert.equal(timers.size, 0, "a paused turn never starts the completion timeout");
  assert.equal(surfaces.get(rowCanvas).draw.opacity, 1);
  await render({ isPaused: false, peer: { ...props.peer, paused: false } });
  assert.equal(frames.size, 1, "two moving owners retain one clock");
  assert.deepEqual(surfaces.get(rowCanvas).draw.dots, expected((now - entry.timestampMs) / 1000));

  for (const observer of observers.filter(observer => observer.target)) observer.callback([{ isIntersecting: false }]);
  assert.equal(frames.size, 0);
  await step(100);
  for (const observer of observers.filter(observer => observer.target)) observer.callback([{ isIntersecting: true }]);
  assert.equal(frames.size, 1);
  hidden = true; browser.document.dispatchEvent(new browser.Event("visibilitychange"));
  assert.equal(frames.size, 0);
  assert.deepEqual(surfaces.get(rowCanvas).draw.dots, expected(DARK_THINKING_DOTS.stillTime));
  await step(100);
  hidden = false; browser.document.dispatchEvent(new browser.Event("visibilitychange"));
  assert.deepEqual(surfaces.get(rowCanvas).draw.dots, expected((now - entry.timestampMs) / 1000));
  await act(async () => { browser.document.documentElement.dataset.praxaReduceMotion = "on"; });
  assert.equal(frames.size, 0);
  assert.deepEqual(surfaces.get(rowCanvas).draw.dots, expected(DARK_THINKING_DOTS.stillTime));
  await act(async () => { browser.document.documentElement.dataset.praxaReduceMotion = "off"; });
  assert.equal(frames.size, 1);

  const gpuCanvas = gpuCanvases[0];
  const lose = () => {
    const event = new browser.Event("webglcontextlost", { cancelable: true }); gpuCanvas.dispatchEvent(event);
    assert.equal(event.defaultPrevented, true);
  };
  lose();
  assert.equal(frames.size, 0);
  assert.equal(deletedPrograms.includes(programs[0]), true);
  assert.equal(deletedBuffers.includes(buffers[0]), true);
  assert.ok(surfaces.get(rowCanvas).software.data.some((value, index) => index % 4 === 3 && value > 0), "loss keeps a visible software pose");
  failCompile = true;
  gpuCanvas.dispatchEvent(new browser.Event("webglcontextrestored"));
  assert.equal(gpuCanvases.length, 1);
  assert.equal(programs.length, 2);
  assert.equal(deletedPrograms.includes(programs[1]), true, "failed recovery releases its program");
  assert.equal(deletedBuffers.includes(buffers[1]), true, "failed recovery releases its buffer");
  assert.deepEqual(deletedShaders, shaders, "every initialization shader is retired");
  gpuCanvas.dispatchEvent(new browser.Event("webglcontextrestored"));
  assert.equal(programs.length, 2, "an unsolicited duplicate restoration cannot rebuild a live owner");
  lose(); failCompile = false;
  gpuCanvas.dispatchEvent(new browser.Event("webglcontextrestored"));
  assert.equal(gpuCanvases.length, 1, "successful restoration reuses the original canvas and context");
  assert.equal(programs.length, 3);
  assert.equal(frames.size, 1);
  assert.deepEqual(surfaces.get(rowCanvas).draw.dots, expected((now - entry.timestampMs) / 1000));

  await render({ isActive: false, peer: null });
  assert.equal(timers.size, 1);
  await step(DARK_THINKING_EXIT_MS / 2);
  assert.equal(surfaces.get(rowCanvas).draw.opacity, 0.25, "only real completion owns the mobile out-quadratic fade");
  await step(DARK_THINKING_EXIT_MS / 2);
  assert.equal(view.container.querySelector(".praxa-thinking-orb"), null);
  assert.equal(frames.size, 0);
});

test("tool result readers retain output beside summaries, single diffs and truthful terminal exits", () => {
  const snapshot = shellSnapshot();
  const entry = { kind: "tool-call", id: "terminal", name: "run_terminal_command", status: "completed", timestampMs: 1, toolResult: snapshot };
  const markup = renderActivityReaders(entry);
  assert.equal((markup.match(/A retained summary/g) ?? []).length, 2);
  assert.equal((markup.match(/&lt;script&gt;retained output&lt;\/script&gt;/g) ?? []).length, 2);
  assert.doesNotMatch(markup, /<details|<script|>Success</);
  assert.equal((markup.match(/Exit code unknown/g) ?? []).length, 2);
  const patch = "--- a/a.ts\n+++ b/a.ts\n+retained patch";
  const file = renderActivityReaders({ ...entry, toolResult: { ...snapshot, kind: "file-edit", path: "a.ts", command: null, output: "", summary: "", diff: patch } });
  assert.equal((file.match(/data-tool-result-diff/g) ?? []).length, 2);
  assert.equal((file.match(/retained patch/g) ?? []).length, 2);
  const running = renderActivityReaders({ ...entry, toolResult: shellSnapshot({ output: " \n", status: "running", isStreaming: true }) });
  assert.doesNotMatch(running, /No output|Exit code|>Success</);
  assert.match(renderActivityReaders({ ...entry, toolResult: shellSnapshot({ output: " \n" }) }), /No output/);

  const call = { tool: 15, toolCallId: snapshot.toolCallId, params: { case: "runTerminalCommandV2Params", value: { command: snapshot.command, cwd: snapshot.workingDirectory, isBackground: false } } };
  const admitted = mergeClientSideToolResultUpdate(createClientSideToolResultMergeState(), { kind: "call", sequence: 1, value: call });
  const result = extra => ({ tool: 15, toolCallId: snapshot.toolCallId, result: { case: "runTerminalCommandV2Result", value: { output: "", outputRaw: snapshot.output, exitCode: 0, endedReason: 1, poppedOutIntoBackground: false, isRunningInBackground: false, ...extra } } });
  const settle = extra => mergeClientSideToolResultUpdate(admitted, { kind: "result", sequence: 2, value: result(extra) });
  const unknown = settle({});
  assert.equal(unknown.snapshot.exitCode, null, "a default legacy scalar zero is not proof of success");
  assert.equal(unknown.snapshot.command, snapshot.command);
  assert.equal(unknown.snapshot.workingDirectory, snapshot.workingDirectory);
  const success = settle({ exitCodeV2: 0 });
  assert.equal(success.snapshot.exitCode, 0);
  assert.match(renderActivityReaders({ ...entry, toolResult: success.snapshot }), /data-codex-icon="terminal-success"[^>]*width="12"/);
  const failed = settle({ exitCodeV2: 7 });
  assert.equal(failed.snapshot.status, "error");
  assert.match(renderActivityReaders({ ...entry, toolResult: failed.snapshot }), /Exit code 7/);
  assert.match(renderActivityReaders({ ...entry, toolResult: settle({ endedReason: 2, exitCodeV2: 0 }).snapshot }), /Stopped/);
  assert.equal(settle({ exitCodeV2: Number.NaN }).snapshot.exitCode, null);
  assert.equal(mergeClientSideToolResultUpdate(failed, { kind: "result", sequence: 2, value: result({ exitCodeV2: 0 }) }), failed);
  assert.equal(mergeClientSideToolResultUpdate(admitted, { kind: "result", sequence: 3, value: { ...result({ exitCodeV2: 0 }), toolCallId: "another-owner" } }).snapshot, admitted.snapshot);
});

test("tool result copy and command expansion preserve the exact current owner", async t => {
  const browser = new Window({ url: "https://tool-results.test" });
  const channels = [];
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  const globals = new Map();
  for (const [name, value] of Object.entries({ window: browser, document: browser.document, navigator: browser.navigator,
    HTMLElement: browser.HTMLElement, Element: browser.Element, Node: browser.Node, MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const clipboard = browser.navigator.clipboard;
  const originalWrite = clipboard.writeText;
  const writes = [];
  clipboard.writeText = value => new Promise((resolve, reject) => writes.push({ value, resolve, reject }));
  let view;
  t.after(async () => {
    try { await view?.unmount(); }
    finally {
      clipboard.writeText = originalWrite;
      await browser.happyDOM.close();
      for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
      for (const [name, descriptor] of globals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete globalThis[name];
      }
    }
  });
  const first = shellSnapshot();
  view = await mountToolResult({ expanded: true, snapshot: first });
  const commandLine = () => view.container.querySelector(".sand-tool-result__command-line");
  const copy = part => view.container.querySelector(`[data-tool-copy="${part}"]`);
  assert.equal(toolCommandDisplay(first.command), "printf retained");
  assert.equal(toolCommandDisplay('$ "bash -lc \'printf retained\'"'), "printf retained");
  assert.equal(toolShellLabel('"C:\\Program Files\\PowerShell\\pwsh.exe" -Command echo'), "PowerShell");
  assert.equal(toolShellLabel("printf zsh"), "Shell", "content does not identify the shell");
  const key = (value, extra = {}) => new browser.KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, ...extra });
  await act(async () => commandLine().dispatchEvent(key("Enter", { ctrlKey: true })));
  assert.equal(commandLine().getAttribute("aria-expanded"), "false");
  const space = key(" ");
  await act(async () => commandLine().dispatchEvent(space));
  assert.equal(space.defaultPrevented, true);
  assert.equal(commandLine().getAttribute("aria-expanded"), "true");
  await act(async () => { copy("command").click(); copy("command").click(); });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].value, "printf retained");
  await act(async () => writes[0].resolve());
  assert.equal(copy("command").dataset.copyStatus, "copied");
  assert.equal(copy("output").dataset.copyStatus, "idle");
  await act(async () => copy("output").click());
  assert.equal(writes[1].value, first.output, "output copy retains source, including literal markup and whitespace");
  const next = shellSnapshot({ toolCallId: "tool:raw%two", command: "printf next", output: "next output\n" });
  await view.render({ expanded: true, snapshot: next });
  assert.equal(commandLine().getAttribute("aria-expanded"), "false");
  await act(async () => writes[1].resolve());
  assert.equal(copy("output").dataset.copyStatus, "idle", "late completion belongs to the old source only");
  await act(async () => copy("output").click());
  assert.equal(writes[2].value, next.output);
  await act(async () => writes[2].reject(new Error("clipboard unavailable")));
  assert.equal(copy("output").dataset.copyStatus, "failed");
  assert.match(copy("output").getAttribute("aria-label"), /Could not copy/);
  await view.render({ expanded: true, snapshot: shellSnapshot({ output: "" }) });
  assert.match(view.container.textContent, /No output/);
  await act(async () => copy("output").click());
  assert.equal(writes[3].value, "", "the display placeholder is never copied as output");
  await act(async () => writes[3].resolve());
  const rawOutput = "\x1b[32mABCDE\r\x1b[31mXY\x1b[K\x1b[0m\n<script>literal</script>";
  const rawCommand = "printf '\x1b[34mretained\x1b[0m'";
  await view.render({ expanded: true, snapshot: shellSnapshot({ command: rawCommand, output: rawOutput }) });
  assert.equal(view.container.querySelector("[data-tool-result-output]").textContent, "XY\n<script>literal</script>");
  assert.ok(view.container.querySelector('[data-tool-result-output] [data-ansi-foreground="red"]'));
  assert.equal(view.container.querySelector("script"), null, "terminal content cannot inject markup");
  await act(async () => copy("output").click());
  assert.equal(writes[4].value, rawOutput, "display overwrites and ANSI colors never rewrite clipboard output");
  await act(async () => writes[4].resolve());
  await act(async () => copy("command").click());
  assert.equal(writes[5].value, toolCommandDisplay(rawCommand), "command copy retains the normalized source before ANSI presentation");
  await act(async () => writes[5].resolve());
});

test("terminal ANSI display follows native progress, resets and partial stream semantics", () => {
  const visible = source => terminalAnsiRuns(source).map(run => run.text).join("");
  for (const [source, expected] of [
    ["ABCDE\rXY", "XYCDE"], ["ABCDE\rXY\x1b[K", "XY"], ["ABCDE\r\x1b[2KXY", "XY"],
    ["line\r\r\nnext", "line\nnext"], ["abcdef\b\bXY", "abcdXY"], ["\n\bkeep", "\n\bkeep"],
    ["prefix\x1b[", "prefix"], ["\x1b[31", "31"], ["\x1b[31;", "31;"], ["prefix\x1b", "prefix\x1b"],
    ["\x1b[31m", ""], ["trailing\r", "trailing\r"],
  ]) assert.equal(visible(source), expected);
  const decorated = terminalAnsiRuns("\x1b[31mred\x1b[1;4munderlined\x1b[24mbold\x1b[39;22mplain");
  assert.deepEqual(decorated.map(({ text, foreground, decoration }) => [text, foreground, decoration]), [
    ["red", "red", null], ["underlined", "red", "underline"], ["bold", "red", "bold"], ["plain", null, null]
  ]);
  assert.deepEqual(terminalAnsiRuns("\x1b[7mreverse"), [{ text: "reverse", foreground: "black", background: "white", decoration: "reverse" }]);
  assert.equal(terminalAnsiRuns("\x1b[1;1;22mstill bold")[0].decoration, "bold", "Native resets remove one occurrence of each active decoration");
  assert.equal(terminalAnsiRuns("\x1b[38;5;9mbright")[0].foreground, "bright-red");
  assert.equal(terminalAnsiRuns("\x1b[31mred\x1b[38;5;196mextended")[1].foreground, "extended");
  assert.equal(terminalAnsiRuns("\x1b[38;2;4;8;12mtruecolor")[0].foreground, "extended");
  assert.equal(terminalAnsiRuns("\x1b[31mred\x1b[2Kneutral")[1].foreground, null, "non-SGR CSI does not create a terminal screen or styled action");
  assert.equal(terminalAnsiRuns("\x1b[31mred\x1b[31")[1].foreground, null, "an incomplete suffix remains neutral until its next full source render");
  assert.equal(terminalAnsiRuns("plain")[0].foreground, null, "style state does not leak into another source");
  assert.equal(terminalDisplaySource("\x1b[31mABCDE\r\x1b[32mXY"), "\x1b[31m\x1b[32mXY\x1b[0m\x1b[31mCDE");
  const markup = renderTerminalAnsi("\x1b[1;4m<script onclick=\"hostile()\">literal</script>\x1b[0m https://example.com \x1b]8;;https://example.com\x07label");
  assert.match(markup, /text-decoration-line:underline/);
  assert.doesNotMatch(markup, /font-weight|<script|<a\b|<[^>]+\sonclick=/);
  assert.match(markup, /&lt;script onclick=&quot;hostile\(\)&quot;&gt;literal&lt;\/script&gt;/);
});

test("hidden prompts preserve their native identity without visible rows or Find matches", () => {
  const raw = { kind: "user", id: "hidden-dispatch", text: "PRIVATE_DISPATCH_TEXT", hidden: true,
    richText: rich([{ type: "paragraph", content: [text("PRIVATE_DISPATCH_RICH_TEXT")] }]),
    nativeAgentId: "agent:%raw/main", nativeSubmissionId: "submission:%raw/hidden", timestampMs: 1 };
  const hidden = projectTranscriptEntry(raw, 0, "Agent");
  assert.equal(hidden.hidden, true);
  assert.equal(hidden.nativeAgentId, raw.nativeAgentId);
  assert.equal(hidden.nativeSubmissionId, raw.nativeSubmissionId);
  for (const value of [false, "true", undefined]) {
    assert.equal(projectTranscriptEntry({ ...raw, hidden: value }, 0, "Agent").hidden, undefined);
  }
  assert.equal(projectTranscriptEntry({ ...raw, role: "assistant" }, 0, "Agent").hidden, undefined);
  const entries = [
    projectTranscriptEntry({ kind: "user", id: "visible-user", text: "Visible request", timestampMs: 1 }, 0, "Agent"),
    hidden,
    projectTranscriptEntry({ role: "assistant", id: "visible-answer", text: "Visible response", timestampMs: 2 }, 2, "Agent"),
  ];
  const markup = renderTranscript(entries);
  assert.doesNotMatch(markup, /PRIVATE_DISPATCH|hidden-dispatch/);
  assert.deepEqual([...markup.matchAll(/aria-posinset="(\d+)" aria-setsize="(\d+)"/g)].map(match => [Number(match[1]), Number(match[2])]), [[1, 2], [2, 2]]);
  assert.match(markup, /data-transcript-entry-id="visible-user"/);
  assert.match(markup, /data-transcript-entry-id="visible-answer"/);
  assert.equal((renderTranscript([hidden]).match(/role="listitem"/g) ?? []).length, 0);

  const navigated = [];
  const find = createFindInChatController({ onNavigate: match => navigated.push(match.entryId) });
  try {
    find.replaceEntries(entries);
    find.setQuery("PRIVATE_DISPATCH");
    assert.deepEqual(find.getSnapshot().matches, []);
    assert.equal(find.step(1), null);
    find.setQuery("Visible");
    assert.deepEqual(find.getSnapshot().matches.map(match => match.entryId), ["visible-user", "visible-answer"]);
    find.step(1); find.step(1);
    assert.deepEqual(navigated, ["visible-user", "visible-answer"]);
  } finally { find.dispose(); }
});

test("streamed assistant display defers pending links without changing sent user content", () => {
  const pending = "See [Open](https://partial";
  const streaming = renderAssistantMessage(pending, true);
  assert.match(streaming, />See <\/span>/);
  assert.doesNotMatch(streaming, /https:\/\/partial|\[Open\]/);
  const authored = renderUserMessage(pending);
  const completed = renderAssistantMessage(pending, false);
  const paragraphBody = markup => /<p\b[^>]*class="sand-markdown-paragraph"[^>]*>([\s\S]*?)<\/p>/.exec(markup)?.[1];
  assert.equal(paragraphBody(completed), paragraphBody(authored));
  for (const settled of [completed, authored]) {
    // The unchanged authored renderer auto-links the URL inside this literal tail.
    assert.match(settled, /See \[Open\]\(/);
    assert.match(settled, /href="https:\/\/partial"/);
    assert.match(settled, /class="cw-context-chip__label">https:\/\/partial<\/span>/);
    assert.doesNotMatch(settled, /sand-message-reveal-segment/);
  }
  const complete = "See **bold** [Open](https://example.com/a_(b)) `literal [bracket`";
  const ready = renderAssistantMessage(complete, true);
  assert.match(ready, /<strong\b[^>]*><span\b[^>]*>bold<\/span><\/strong>/);
  const link = /<a\b[^>]*href="https:\/\/example\.com\/a_\(b\)"[^>]*>([\s\S]*?)<\/a>/.exec(ready);
  assert.ok(link, "a completed streamed link is navigable");
  assert.match(link[1], /class="sand-message-reveal-segment"[^>]*>Open<\/span>/);
  assert.match(ready, /<code\b[^>]*>literal \[bracket<\/code>/);
  const user = renderUserMessage(complete);
  assert.match(user, /href="https:\/\/example\.com\/a_\(b\)"/);
  assert.doesNotMatch(user, /sand-message-reveal-segment/);
});

test("streamed markup shares decoration timing and settles only its own words", async t => {
  const browser = new Window({ url: "https://streamed-markup.test" });
  const channels = [];
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  const globals = new Map();
  for (const [name, value] of Object.entries({ window: browser, document: browser.document, navigator: browser.navigator,
    HTMLElement: browser.HTMLElement, Element: browser.Element, Node: browser.Node, MutationObserver: browser.MutationObserver, MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  let view;
  t.after(async () => {
    try { await view?.unmount(); }
    finally {
      await browser.happyDOM.close();
      for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
      for (const [name, descriptor] of globals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete globalThis[name];
      }
    }
  });
  const text = "First [linked words](https://example.test/original)\n\n- Bullet words\n- [x] Task words\n\n> Quote\n\n---\n\n| Header |\n| --- |\n| Cell |";
  view = await mountAssistantMessage({ text, isStreaming: true });
  const linked = view.container.querySelector('a[href="https://example.test/original"]');
  assert.equal(linked.querySelectorAll("a").length, 0);
  assert.equal(linked.querySelectorAll(".sand-message-reveal-segment").length, 2);
  const list = view.container.querySelector(".sand-markdown-list");
  const bullet = list.querySelector("li:not([data-task])"), task = list.querySelector('li[data-task="true"]');
  assert.ok(bullet.classList.contains("sand-message-reveal-list-marker"));
  assert.equal(bullet.style.getPropertyValue("--fade-delay"), bullet.querySelector(".sand-message-reveal-segment").style.getPropertyValue("--fade-delay"));
  const checkbox = task.querySelector('[role="checkbox"]');
  assert.equal(checkbox.getAttribute("aria-disabled"), "true");
  assert.ok(checkbox.classList.contains("sand-message-reveal-segment"));
  assert.equal(checkbox.style.getPropertyValue("--fade-delay"), task.querySelector(".sand-markdown-task-content .sand-message-reveal-segment").style.getPropertyValue("--fade-delay"));
  for (const node of view.container.querySelectorAll("blockquote, hr, tr")) assert.ok(node.classList.contains("sand-message-reveal-block"));

  const words = [...view.container.querySelectorAll(".sand-message-reveal-segment")];
  assert.ok(words.every(word => word.style.getPropertyValue("--fade-delay") === "0ms"), "all received words appear without a scheduled delay");
  const before = new WeakMap(words.map(word => [word, word.style.getPropertyValue("--fade-delay")]));
  // Icons do not settle the checkbox's segment through a bubbled animation.
  await act(async () => checkbox.querySelector("svg").dispatchEvent(new browser.Event("animationend", { bubbles: true })));
  await act(async () => bullet.querySelector(".sand-message-reveal-segment").dispatchEvent(new browser.Event("animationend", { bubbles: true })));
  const source = linked.querySelector(".sand-message-reveal-segment");
  await act(async () => source.dispatchEvent(new browser.Event("animationend", { bubbles: true })));
  await view.render({ text: text.replace("original", "updated") + "\n\nAppended", isStreaming: true });
  const updated = view.container.querySelector('a[href="https://example.test/updated"]');
  assert.equal(updated.querySelector(".sand-message-reveal-segment")?.textContent, "words");
  assert.ok([...view.container.querySelectorAll(".sand-message-reveal-segment")].some(word => word.textContent === "Appended"));
  assert.equal(view.container.querySelector('li:not([data-task])').classList.contains("sand-message-reveal-list-marker"), false, "the marker shares the completed first word");
  assert.ok(view.container.querySelector('[role="checkbox"]').classList.contains("sand-message-reveal-segment"), "a child's animation never settles its checkbox owner");
  for (const word of view.container.querySelectorAll(".sand-message-reveal-segment")) {
    if (before.has(word)) assert.equal(word.style.getPropertyValue("--fade-delay"), before.get(word), "retained words keep their original fade");
    assert.ok(parseFloat(word.style.getPropertyValue("--fade-delay")) <= 0, "new or remounted words never wait in a reveal queue");
  }

  await act(async () => { browser.document.documentElement.dataset.praxaReduceMotion = "on"; });
  await view.render({ text: text + "\n\nReduced", isStreaming: true });
  assert.equal(view.container.querySelector('[class*="sand-message-reveal-"]'), null);
  await act(async () => { browser.document.documentElement.dataset.praxaReduceMotion = "off"; });
  await view.render({ text: text + "\n\nReduced", isStreaming: false });
  assert.equal(view.container.querySelector(".sand-message-reveal-segment, .sand-message-reveal-list-marker"), null, "words received during reduced motion never replay");
  assert.equal(view.container.textContent.includes("Reduced"), true);
});

test("activity disclosures target their own reader and omit empty details from keyboard navigation", async t => {
  const tool = { kind: "tool-call", id: "shared-tool", name: "read_file", summary: "Read the project file", status: "completed", timestampMs: 1 };
  const thinking = { kind: "thinking", id: "shared-thinking", text: "Reviewing the project", timestampMs: 1, durationMs: 1200 };
  for (const entry of [tool, thinking]) {
    const markup = renderActivityReaders(entry);
    const targets = [...markup.matchAll(/aria-controls="([^"]+)"/g)].map(match => match[1]);
    assert.equal(targets.length, 2);
    assert.equal(new Set(targets).size, 2);
    for (const target of targets) assert.equal(markup.split(`id="${target}"`).length - 1, 1);
    assert.equal((markup.match(/aria-expanded="true"/g) ?? []).length, 2);
    assert.equal((markup.match(/aria-label="[^"]*, hide /g) ?? []).length, 2);
  }
  for (const entry of [{ ...tool, summary: "", toolResult: null }, { ...thinking, text: "  " }]) {
    const markup = renderActivityReaders(entry);
    assert.doesNotMatch(markup, /<button|aria-expanded|aria-controls|sand-outline-item__detail/);
  }
  // A later response can coexist with real parallel invocations. Only this
  // visible, reachable prompt's unfinished calls own the animated tool title.
  const old = { nativeAgentId: "native-agent", nativeSubmissionId: "previous-turn" };
  const current = { nativeAgentId: "native-agent", nativeSubmissionId: "current-turn" };
  const user = (id, identity, hidden = false) => ({ kind: "message", role: "user", author: "You", id, text: "Request", timestampMs: 1, ...identity, ...(hidden ? { hidden: true } : {}) });
  const invocation = (id, name, status, identity, summary = "Waiting for tool result.") => ({ kind: "tool-call", id, name, status, timestampMs: 1, summary, ...identity });
  const entries = [
    user("old-prompt", old), invocation("old-tool", "read_old", "pending", old),
    user("current-prompt", current, true),
    invocation("late-tool", "read_late", "running", old),
    invocation("foreign-tool", "read_foreign", "pending", { ...current, nativeAgentId: "another-agent" }),
    invocation("current-first", "read_first", "pending", current),
    invocation("current-second", "read_second", "running", current),
    invocation("provider-operation", "read_provider", "done", current, "Waiting for provider."),
    invocation("pending-operation", "read_operation", "done", current, "Operation pending."),
    { kind: "message", role: "assistant", author: "Agent", id: "response", text: "Current response", timestampMs: 2, isStreaming: true, ...current },
  ];
  const browser = new Window({ url: "https://activity-label.test" });
  const globals = new Map();
  const channels = [];
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  for (const [name, value] of Object.entries({ window: browser, document: browser.document, navigator: browser.navigator,
    HTMLElement: browser.HTMLElement, Element: browser.Element, Node: browser.Node, MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  let mounted;
  t.after(async () => {
    try { await mounted?.unmount(); }
    finally {
      await browser.happyDOM.close();
      for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
      for (const [name, descriptor] of globals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete globalThis[name];
      }
    }
  });
  const rendered = markup => {
    const container = browser.document.createElement("div");
    container.innerHTML = markup;
    return container;
  };
  for (const status of ["running", "completed", "failed"]) {
    const owner = rendered(renderActivityReaders({ ...tool, status }));
    for (const row of owner.querySelectorAll(".sand-outline-item")) {
      const summary = row.querySelector(".sand-activity-disclosure__summary");
      const accessory = row.querySelector(".sand-activity-disclosure__accessory");
      assert.equal(summary.querySelector(".sand-outline-item__status"), null);
      assert.equal(accessory.querySelector(".sand-outline-item__status").dataset.state, row.dataset.activity);
      assert.equal(accessory.nextElementSibling.className, "sand-activity-disclosure__chevron");
    }
  }
  const activeTitles = markup => [...rendered(markup).querySelectorAll(".sand-outline-item__label.sand-agent-activity-label")].map(label => {
    const accessible = label.cloneNode(true);
    for (const hidden of accessible.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
    return accessible.textContent;
  });
  const renderLive = (values = entries, props = {}) => renderTranscript(values, { isAgentRunning: true, ...props });
  assert.deepEqual(activeTitles(renderLive()), ["Read first", "Read second"]);
  assert.deepEqual(activeTitles(renderLive(entries, { isTransportDown: true })), [], "reconnection pauses the retained invocation titles");
  assert.deepEqual(activeTitles(renderLive(entries, { isVisible: false })), [], "a retained hidden reader owns no title animation");
  assert.deepEqual(activeTitles(renderLive(entries, { isAgentRunning: false })), [], "a stopped reader does not revive pending history");
  const settled = entries.map(entry => entry.kind === "tool-call" && entry.nativeSubmissionId === current.nativeSubmissionId && entry.nativeAgentId === current.nativeAgentId && (entry.status === "pending" || entry.status === "running")
    ? { ...entry, status: "done", summary: "Tool completed." } : entry);
  assert.deepEqual(activeTitles(renderLive(settled)), [], "finished invocations stay static beside pending external operations");
  assert.deepEqual(activeTitles(renderLive([...entries, { kind: "notice", id: "stopped-turn", text: "Stopped", timestampMs: 3, outcome: "aborted", ...current }])), [], "an exact terminal receipt ends only its own invocation animation");
  const reasoning = [user("reasoning-prompt", current, true), { ...thinking, text: "**Reviewing**\n\nLive reasoning body", durationMs: undefined, isStreaming: true, ...current }];
  const hiddenReasoning = renderLive(reasoning, { isVisible: false });
  const hiddenReader = rendered(hiddenReasoning);
  assert.equal(hiddenReader.querySelector('[data-kind="thinking"]').dataset.status, "pending");
  assert.equal(hiddenReader.querySelector('[data-kind="thinking"]').dataset.paused, "true");
  assert.deepEqual(activeTitles(hiddenReasoning), []);
  assert.equal(hiddenReader.querySelector('.sand-thinking-row__viewport'), null, "Hidden live reasoning is removed rather than merely painted transparent");
  assert.doesNotMatch(hiddenReader.textContent, /Thought|Live reasoning body/);
  const resumedReasoning = renderLive(reasoning, { isVisible: true });
  const resumedReader = rendered(resumedReasoning);
  assert.deepEqual(activeTitles(resumedReasoning), ["Thinking"]);
  assert.match(resumedReader.querySelector('[aria-label="Reasoning summary"]').textContent, /Live reasoning body/);
  assert.equal(resumedReader.querySelector('[data-kind="thinking"]').dataset.status, "pending");
  assert.equal(resumedReader.querySelector('[data-kind="thinking"]').hasAttribute("data-paused"), false);
  assert.doesNotMatch(resumedReader.textContent, /Thought/);
  const waitingForOutput = [user("working-prompt", current, true)];
  assert.doesNotMatch(renderLive(waitingForOutput, { isVisible: false }), /sand-working-indicator/);
  assert.match(renderLive(waitingForOutput, { isVisible: true }), /sand-working-indicator[^>]*data-state="working"/);

  const frames = new Map(), timers = new Map(), observers = [];
  let nextCallbackId = 0;
  browser.requestAnimationFrame = callback => { const id = ++nextCallbackId; frames.set(id, callback); return id; };
  browser.cancelAnimationFrame = id => frames.delete(id);
  browser.setTimeout = (callback, delay) => { const id = ++nextCallbackId; timers.set(id, { callback, delay }); return id; };
  browser.clearTimeout = id => timers.delete(id);
  browser.ResizeObserver = class {
    constructor(callback) { this.callback = callback; this.targets = new Set(); observers.push(this); }
    observe(target) { this.targets.add(target); }
    disconnect() { this.targets.clear(); }
  };
  mounted = await mountActivityAnchorReaders();
  const reader = name => mounted.container.querySelector(`[data-activity-reader="${name}"]`);
  const toggle = name => reader(name).querySelector(".sand-activity-disclosure__toggle");
  const row = name => reader(name).querySelector(".sand-outline-item");
  const activeObserver = name => observers.find(observer => observer.targets.has(row(name)));
  const shift = { first: 0, second: 0 };
  for (const name of ["first", "second"]) {
    reader(name).scrollTop = name === "first" ? 10 : 60;
    toggle(name).getBoundingClientRect = () => ({ top: 100 + shift[name] - reader(name).scrollTop });
  }
  const resize = observer => act(async () => observer.callback([{ target: [...observer.targets][0], contentRect: { height: 80 }, borderBoxSize: [{ blockSize: 80 }] }]));
  await act(async () => toggle("first").click());
  const originalObserver = activeObserver("first");
  assert.ok(originalObserver, "the clicked reader observes its activity while the body changes height");
  assert.deepEqual([...timers.values()].map(timer => timer.delay), [350]);
  shift.first += 45;
  await resize(originalObserver);
  assert.equal(reader("first").scrollTop, 55, "a later height transition keeps the clicked header at its captured top");
  assert.equal(reader("second").scrollTop, 60, "a second mounted reader of the same entry is independent");
  const retiredFrame = [...frames.values()][0];
  await act(async () => reader("first").dispatchEvent(new browser.WheelEvent("wheel", { bubbles: true })));
  shift.first += 20;
  await resize(originalObserver);
  await act(async () => retiredFrame(1));
  assert.equal(reader("first").scrollTop, 55, "wheel input relinquishes the anchor even if a retired observer reports late");
  assert.equal(frames.size, 0); assert.equal(timers.size, 0);

  await act(async () => toggle("first").click());
  const keyboardObserver = activeObserver("first");
  await act(async () => reader("first").dispatchEvent(new browser.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
  shift.first += 10;
  await resize(keyboardObserver);
  assert.equal(reader("first").scrollTop, 55, "keyboard input owns subsequent scrolling");
  assert.equal(frames.size, 0); assert.equal(timers.size, 0);

  await act(async () => toggle("first").click());
  const expiredObserver = activeObserver("first");
  const [timeoutId, timeout] = [...timers.entries()][0];
  timers.delete(timeoutId);
  await act(async () => timeout.callback());
  shift.first += 10;
  await resize(expiredObserver);
  assert.equal(reader("first").scrollTop, 55, "the bounded anchor ends after the transition window");
  assert.equal(frames.size, 0); assert.equal(timers.size, 0);

  await act(async () => toggle("first").click());
  const replacedObserver = activeObserver("first");
  const obsoleteReader = reader("first");
  await mounted.render({ generation: 1 });
  await resize(replacedObserver);
  assert.equal(obsoleteReader.scrollTop, 55);
  assert.equal(reader("first").scrollTop, 0, "replacement viewport is not written by an earlier header");
  assert.equal(frames.size, 0); assert.equal(timers.size, 0);

  toggle("first").getBoundingClientRect = () => ({ top: 100 - reader("first").scrollTop });
  await act(async () => toggle("first").click());
  const removedObserver = activeObserver("first");
  const preservedSecond = reader("second");
  await mounted.render({ readers: ["second"], generation: 1 });
  await resize(removedObserver);
  assert.equal(reader("first"), null);
  assert.equal(reader("second"), preservedSecond, "unmounting one reader retains its sibling owner");
  assert.equal(frames.size, 0); assert.equal(timers.size, 0);
});

test("thinking disclosure previews unfinished content automatically and keeps pauses separate from settlement", () => {
  const entry = { kind: "thinking", id: "reasoning", text: "**Reviewing the change**\n\nChecking [the file](https://example.com/file).", isStreaming: true, timestampMs: 1 };
  const active = renderActivityReaders(entry, { expanded: false, isActive: true });
  assert.equal((active.match(/aria-label="Reasoning summary"/g) ?? []).length, 2);
  assert.match(active, /data-streaming="true"/);
  assert.match(active, /href="https:\/\/example.com\/file"/);
  assert.doesNotMatch(active, /Reviewing the change|aria-expanded|aria-controls|Elapsed|Responding/);
  const paused = renderActivityReaders(entry, { expanded: true, isActive: true, isPaused: true });
  assert.match(paused, /data-paused="true"/);
  assert.match(paused, />Thinking<\/span>/);
  assert.doesNotMatch(paused, /Reasoning summary|aria-expanded|aria-controls|Thought|Checking/);
  const settled = { ...entry, isStreaming: false, durationMs: 0 };
  const collapsed = renderActivityReaders(settled, { expanded: false });
  assert.equal((collapsed.match(/aria-expanded="false"/g) ?? []).length, 2);
  assert.match(collapsed, />Thought for 0s<\/span>/);
  assert.doesNotMatch(collapsed, /aria-label="Reasoning summary"|aria-controls|Checking|Reviewing the change/);
  const expanded = renderActivityReaders(settled, { expanded: true });
  assert.equal((expanded.match(/aria-expanded="true"/g) ?? []).length, 2);
  assert.match(expanded, /Checking/);
  assert.doesNotMatch(expanded, /Reviewing the change|data-streaming="true"/);
  for (const text of ["**Only the title**", "### Only the title", "  "]) {
    assert.doesNotMatch(renderActivityReaders({ ...settled, text }, { expanded: true }), /<button|aria-expanded|Reasoning summary/);
  }
});

test("thinking disclosure strips native summary titles without discarding authored body content", () => {
  const body = "A body with __emphasis__ and a [link](https://example.com).\r\n\r\n";
  assert.equal(thinkingBodyText(`  **Summary**\r\n\r\n${body}`, true), body);
  assert.equal(thinkingBodyText("**Summary still streaming", true), "");
  assert.equal(thinkingBodyText("__Title__\n\nBody", true), "__Title__\n\nBody");
  for (const title of ["**Summary**", "__Summary__", "# Summary", "###### **Summary**", "Summary\n==="]) {
    assert.equal(thinkingBodyText(`${title}\r\n\r\n${body}`, false), body.trim());
  }
  for (const text of ["Plain **emphasis** stays.", "\\# Authored text\n\nBody", "```md\n# Code heading\n```", "__Summary__ and authored body", "[plan]: https://example.com\n\n# Authored heading\n\n[Plan][plan]"]) {
    assert.equal(thinkingBodyText(text, false), text);
  }
  assert.equal(thinkingBodyText("__Summary__\r\rBody", false), "Body");
});

test("collapsed user input retains whole code and clips keyboard targets in both axes", async t => {
  const browser = new Window({ url: "https://collapsed-input.test" });
  const channels = [], resizes = [], mutations = [], intersections = [], globals = new Map();
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  class Resize {
    constructor(callback) { this.callback = callback; this.targets = new Set(); this.disconnected = false; resizes.push(this); }
    observe(target) { this.targets.add(target); }
    disconnect() { this.disconnected = true; }
  }
  class Mutation extends Resize { constructor(callback) { super(callback); mutations.push(this); } }
  class Intersection extends Resize {
    constructor(callback, options) { super(callback); this.options = options; intersections.push(this); }
    unobserve(target) { this.targets.delete(target); }
  }
  const computed = browser.getComputedStyle.bind(browser);
  for (const [name, value] of Object.entries({ window: browser, document: browser.document, navigator: browser.navigator,
    HTMLElement: browser.HTMLElement, Element: browser.Element, Node: browser.Node, MessageChannel: TestMessageChannel,
    ResizeObserver: Resize, MutationObserver: Mutation, IntersectionObserver: Intersection, IS_REACT_ACT_ENVIRONMENT: true,
    getComputedStyle(element) { return element.classList.contains("sand-user-message-content__viewport") ? { fontSize: "13px", lineHeight: "20px" } : computed(element); } })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  let view;
  t.after(async () => {
    try { await view?.unmount(); assert.ok(resizes.every(observer => observer.disconnected), "The reader releases all of its observers"); }
    finally {
      await browser.happyDOM.close();
      for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
      for (const [name, descriptor] of globals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete globalThis[name];
      }
    }
  });
  const prompt = "[Visible](https://source.test/visible) [Partial](https://source.test/partial) [Outside](https://source.test/outside)\n\n"
    + "```private-fixture-language\n" + "retained code line\n".repeat(35) + "```\n\n[Below](https://source.test/below)";
  view = await mountUserMessage({ text: prompt });
  const viewport = view.container.querySelector(".sand-user-message-content__viewport"), body = view.container.querySelector(".sand-user-message-content__body");
  const code = body.querySelector('[data-markdown-copy="code-block"]');
  const link = name => body.querySelector(`a[href="https://source.test/${name}"]`);
  const visible = link("visible"), partial = link("partial"), outside = link("outside"), below = link("below");
  const wrap = code.querySelector('[aria-label="Enable word wrap"]'), copy = code.querySelector('[aria-label="Copy code"]');
  assert.ok(copy && wrap && visible && partial && outside && below);
  let outsideX = 450, wrapX = 400;
  const rect = (x, y, width, height) => new browser.DOMRect(x, y, width, height);
  Object.defineProperty(body, "clientWidth", { configurable: true, value: 170 });
  Object.defineProperty(body, "scrollHeight", { configurable: true, value: 600 });
  Object.defineProperty(viewport, "offsetHeight", { configurable: true, get: () => Number.parseFloat(viewport.style.maxHeight) || 600 });
  viewport.getBoundingClientRect = () => rect(100, 100, 340, viewport.offsetHeight * 2);
  code.getBoundingClientRect = () => rect(100, 500, 340, 560);
  visible.getBoundingClientRect = () => rect(120, 120, 90, 24);
  partial.getBoundingClientRect = () => rect(430, 160, 90, 24);
  outside.getBoundingClientRect = () => rect(outsideX, 200, 90, 24);
  below.getBoundingClientRect = () => rect(120, 1120, 90, 24);
  wrap.getBoundingClientRect = () => rect(wrapX, 520, 80, 28);
  copy.getBoundingClientRect = () => rect(300, 520, 28, 28);
  code.querySelector('[role="region"]').getBoundingClientRect = code.getBoundingClientRect;
  visible.setAttribute("aria-hidden", "false");
  const ownedElsewhere = browser.document.createElement("button");
  ownedElsewhere.setAttribute("inert", ""); ownedElsewhere.setAttribute("aria-hidden", "false"); body.append(ownedElsewhere);
  await act(async () => { for (const observer of resizes.filter(observer => !observer.disconnected && !observer.options && !mutations.includes(observer))) observer.callback([]); });
  assert.equal(viewport.style.maxHeight, "480px", "A scaled code block crossing the nineteen-line cut remains intact");
  const toggle = () => view.container.querySelector(".sand-user-message-content__toggle");
  assert.equal(toggle().textContent, "Show more");
  assert.equal(toggle().getAttribute("aria-controls"), viewport.id);
  const visibility = intersections.find(observer => observer.options.root === viewport && !observer.disconnected);
  assert.ok(visibility);
  assert.equal(visibility.targets.has(ownedElsewhere), false, "A pre-existing inert owner is left alone");
  await act(async () => visibility.callback([...visibility.targets].map(target => ({ target,
    isIntersecting: target !== outside && target !== below,
    intersectionRatio: target === partial ? .15 : target === wrap ? .6 : target === outside || target === below ? 0 : 1,
  }))));
  assert.equal(visible.hasAttribute("inert"), false); assert.equal(visible.getAttribute("aria-hidden"), "false");
  assert.equal(partial.hasAttribute("inert"), false, "A partially visible link retains keyboard access");
  assert.equal(outside.hasAttribute("inert"), true); assert.equal(below.hasAttribute("inert"), true);
  assert.equal(wrap.hasAttribute("inert"), true, "An action requires its complete surface to be visible");
  assert.equal(copy.hasAttribute("inert"), false);
  const media = browser.document.createElement("video"); media.controls = true; media.setAttribute("aria-hidden", "false");
  media.getBoundingClientRect = () => rect(120, 1100, 100, 100); body.append(media);
  await act(async () => { for (const observer of mutations.filter(observer => !observer.disconnected)) observer.callback([]); });
  assert.equal(visibility.targets.has(media), true, "Later media controls share the same clipping owner");
  await act(async () => visibility.callback([{ target: media, isIntersecting: true, intersectionRatio: .5 }]));
  assert.equal(media.hasAttribute("inert"), true);
  await act(async () => toggle().click());
  assert.equal(viewport.style.maxHeight, "");
  assert.equal(visible.getAttribute("aria-hidden"), "false");
  assert.equal(outside.hasAttribute("inert"), false); assert.equal(wrap.hasAttribute("inert"), false);
  assert.equal(media.getAttribute("aria-hidden"), "false"); assert.equal(media.hasAttribute("inert"), false);
  assert.equal(ownedElsewhere.hasAttribute("inert"), true);
  await act(async () => visibility.callback([{ target: visible, isIntersecting: false, intersectionRatio: 0 }]));
  assert.equal(visible.hasAttribute("inert"), false, "An expanded reader rejects a queued callback from its prior clip owner");
  globalThis.IntersectionObserver = undefined;
  await act(async () => toggle().click());
  assert.equal(outside.hasAttribute("inert"), true); assert.equal(below.hasAttribute("inert"), true);
  assert.equal(partial.hasAttribute("inert"), false); assert.equal(wrap.hasAttribute("inert"), true);
  outsideX = 180; wrapX = 300;
  await act(async () => code.querySelector('[role="region"]').dispatchEvent(new browser.Event("scroll")));
  assert.equal(outside.hasAttribute("inert"), false, "The fallback observes horizontal scrolling inside the prompt");
  assert.equal(wrap.hasAttribute("inert"), false);
  assert.equal(below.hasAttribute("inert"), true);
  await act(async () => toggle().click());
  assert.equal(visible.getAttribute("aria-hidden"), "false"); assert.equal(media.getAttribute("aria-hidden"), "false");
});

test("authored Markdown retains chips inside aligned tables without changing saved identities", () => {
  const source = rich([
    { type: "paragraph", content: [text("| Reference | Details |\n| :--- | ---: |\n| "),
      { type: "workflowReference", attrs: { id: "mcp:server-a", label: "Drive", iconId: "extensions" } },
      text(" | escaped \\| pipe |\n\n[Open](https://example.com/a_(b))") ] },
  ]);
  const markup = renderUserMessage("saved prompt", source);
  assert.match(markup, /data-id="mcp:server-a"/);
  assert.match(markup, /data-type="workflow-reference"/);
  assert.match(markup, /<td[^>]*text-align:left/);
  assert.match(markup, /<td[^>]*text-align:right/);
  assert.match(markup, /escaped \| pipe/);
  assert.match(markup, /href="https:\/\/example\.com\/a_\(b\)"/);
  assert.doesNotMatch(markup, /\uE000cw\d+:/);
});

test("mixed editable code retains one authored Markdown flow and exact reference owners", () => {
  const code = "const value: string = `<safe>\r\n```\r\n`;\r\n\r\n";
  const source = rich([
    { type: "paragraph", content: [text("## Plan for "),
      { type: "contextReference", attrs: { kind: "plugin", id: "plugin:/opaque%tool", label: "Private plugin", href: "plugin://private@example?mode=read" } },
      text("\n\n[Open][plan]")] },
    { type: "codeBlock", attrs: { language: "ts", autoDetectLanguage: false }, content: [text(code)] },
    { type: "paragraph", content: [text("| Reference | Details |\n| :--- | ---: |\n| "),
      { type: "workflowReference", attrs: { id: "skill:/opaque%workflow", label: "Private skill" } },
      text(" | escaped \\| pipe |\n\n- [x] **Finished**\n\n[plan]: https://example.com/a_(b) \"Plan\"")] },
  ]);
  const markup = renderUserMessageInChat("saved code prompt", source, "mixed-source-chat");
  assert.match(markup, /<h2\b/);
  assert.match(markup, /data-id="plugin:\/opaque%tool"/);
  assert.match(markup, /data-href="plugin:\/\/private@example\?mode=read"/);
  assert.equal((markup.match(/data-reference-owner="mixed-source-chat"/g) ?? []).length, 2);
  assert.match(markup, /href="https:\/\/example\.com\/a_\(b\)" title="Plan"/);
  assert.match(markup, /<td[^>]*text-align:left/);
  assert.match(markup, /<td[^>]*text-align:right/);
  assert.match(markup, /data-id="skill:\/opaque%workflow"/);
  assert.match(markup, /escaped \| pipe/);
  assert.match(markup, /aria-checked="true" aria-disabled="true"/);
  assert.match(markup, /<strong\b[^>]*>Finished<\/strong>/);
  const renderedCode = /<code class="language-typescript">([\s\S]*?)<\/code>/.exec(markup)?.[1];
  assert.equal(renderedCode, code.replaceAll("<", "&lt;").replaceAll(">", "&gt;"));
  assert.match(markup, /aria-label="Copy code"/);
  assert.doesNotMatch(markup, /\uE000cw\d+:|\[plan\]:|<safe>/);
});

test("native code nodes retain auto and explicit language semantics beside authored links", () => {
  for (const codeType of ["codeBlock", "code_block"]) {
    const source = rich([
      { type: codeType, attrs: { language: "plaintext", autoDetectLanguage: true }, content: [text("first\n")] },
      { type: "paragraph", content: [text("[Open](https://example.com/plan)")] },
      { type: codeType, attrs: { language: "plaintext", autoDetectLanguage: false }, content: [text("second")] },
    ]);
    const markup = renderUserMessage("saved code prompt", source);
    assert.match(markup, />Code<\/span>/);
    assert.match(markup, />Plain text<\/span>/);
    assert.match(markup, /href="https:\/\/example\.com\/plan"/);
    assert.match(markup, />first\n<\/code>/);
    assert.match(markup, />second<\/code>/);
    assert.equal((markup.match(/aria-label="Copy code"/g) ?? []).length, 2);
  }
});

test("imported rich-text tables retain marks and opaque reference attributes outside the editing schema", () => {
  const source = rich([{ type: "table", content: [{ type: "tableRow", content: [
    { type: "tableHeader", content: [{ type: "paragraph", content: [text("Reference")] }] },
    { type: "tableCell", attrs: { colspan: 2, textAlign: "center" }, content: [{ type: "paragraph", content: [
      { type: "contextReference", attrs: { kind: "file", id: "opaque-file", label: "Plan", sourceAgentId: "source-agent", entryId: "entry-a", providerId: "indexed-files" } },
      { type: "text", text: " bold", marks: [{ type: "bold" }] },
    ] }] },
  ] }] }]);
  const markup = renderUserMessage("saved prompt", source);
  assert.match(markup, /<table\b[^>]*><tbody><tr><th\b/);
  assert.match(markup, /colSpan="2"|colspan="2"/);
  assert.match(markup, /data-sourceagentid="source-agent"/);
  assert.match(markup, /data-entryid="entry-a"/);
  assert.match(markup, /<strong> bold<\/strong>/);
});

test("malformed rich text falls back safely and image Markdown keeps an authored link", () => {
  const markup = renderUserMessage('![diagram](https://example.com/chart.png) <script>bad()</script> [unsafe](javascript:alert(1))', '{"type":"doc","content":"invalid"}');
  assert.match(markup, /!<a[^>]*href="https:\/\/example\.com\/chart\.png"/);
  assert.match(markup, /&lt;script&gt;bad\(\)&lt;\/script&gt;/);
  assert.doesNotMatch(markup, /<img|<script|href="javascript:/);
  assert.match(markup, /\[unsafe\]\(javascript:alert\(1\)\)/);
});

test("native plugin metadata keeps its loading state and details owner separate", async t => {
  const window = new Window({ url: "https://plugin-reference.test" });
  const channels = [], globals = new Map();
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  for (const [name, value] of Object.entries({ window, document: window.document, navigator: window.navigator,
    HTMLElement: window.HTMLElement, Element: window.Element, Node: window.Node, MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  let view;
  t.after(async () => {
    try { await view?.unmount(); }
    finally {
      await window.happyDOM.close();
      for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
      for (const [name, descriptor] of globals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete globalThis[name];
      }
    }
  });
  const native = (name, path) => JSON.stringify({ family: "plugin", attributes: { "plugin-mention-name": name, "plugin-mention-path": path } });
  const attrs = Object.freeze({ kind: "plugin", id: "foreign-saved-id", label: "app-mail", href: "plugin://app-mail@bundle", nativeMetadata: native("app-mail", "plugin://app-mail@bundle") });
  const savedAttrs = JSON.stringify(attrs), listeners = new Set(), opened = [], resolved = [];
  let snapshot = Object.freeze({ scopeKey: "account-a:1:local", status: "loading", entries: Object.freeze([]) });
  const catalog = { subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); }, getSnapshot: () => snapshot };
  const publish = async (status, entries = snapshot.entries) => act(async () => {
    snapshot = Object.freeze({ ...snapshot, status, entries: Object.freeze(entries) });
    for (const listener of listeners) listener();
  });
  let owner = "account-a:1:local";
  const props = { attrs, catalog, scopeKey: owner, sourceAgentId: "source-chat",
    resolveNavigation: (reference, sourceAgentId) => {
      resolved.push({ reference, sourceAgentId });
      const receiptOwner = owner;
      return reference.href ? { ownerKey: receiptOwner, open: () => opened.push(receiptOwner) } : undefined;
    } };
  const chip = () => view.container.querySelector('.cw-context-chip[data-kind="plugin"]');
  const status = () => chip().querySelector('[role="status"]');
  view = await mountNativePluginReference(props);
  assert.equal(status().getAttribute("aria-label"), "Loading app");
  assert.equal(chip().getAttribute("role"), "button", "pending display metadata does not erase a valid details route");
  await act(async () => { chip().focus(); chip().dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  assert.deepEqual(opened, [owner]);
  assert.deepEqual(resolved.at(-1), { reference: attrs, sourceAgentId: "source-chat" });
  await publish("failed");
  assert.equal(status(), null); assert.equal(chip().textContent, "app-mail");
  await publish("loading");
  const ordinary = Object.freeze({ ...attrs, label: "Calendar", href: "plugin://calendar@bundle", nativeMetadata: native("Calendar", "plugin://calendar@bundle") });
  await view.render({ ...props, attrs: ordinary });
  assert.equal(status(), null, "ordinary missing metadata has no app-loading placeholder");
  assert.equal(chip().textContent, "Calendar");
  await view.render(props);
  await publish("ready", [{ id: "wrong-id", name: "app-mail", displayName: "Borrowed name", iconUrl: "https://wrong.test/icon.png" }]);
  assert.equal(chip().textContent, "app-mail", "an explicit URI cannot borrow a same-name record");
  assert.equal(chip().querySelector("img"), null);
  const metadata = Object.freeze({ id: "app-mail@bundle", name: "app-mail", displayName: "Mail app", iconUrl: "https://registered.test/mail.png" });
  await publish("ready", [metadata]);
  assert.equal(chip().textContent, "Mail app"); assert.equal(chip().querySelector("img").getAttribute("src"), metadata.iconUrl);
  await publish("failed");
  assert.equal(chip().textContent, "Mail app", "failed refresh retains same-owner catalog metadata");
  assert.equal(window.document.querySelector('[role="tooltip"]'), null);
  await act(async () => chip().dispatchEvent(new window.KeyboardEvent("keydown", { key: " ", bubbles: true })));
  owner = "account-b:2:e2b";
  await view.render({ ...props, scopeKey: owner });
  assert.equal(chip().textContent, "app-mail"); assert.equal(chip().querySelector("img"), null);
  await act(async () => chip().dispatchEvent(new window.KeyboardEvent("keyup", { key: " ", bubbles: true })));
  assert.deepEqual(opened, ["account-a:1:local"], "a held press cannot transfer into another catalog scope");
  const namelessPath = Object.freeze({ ...attrs, href: "", label: "mail APP", nativeMetadata: native("mail APP", "") });
  await view.render({ ...props, attrs: namelessPath });
  assert.equal(chip().textContent, "Mail app", "an empty path uses native case-insensitive display-name matching");
  assert.equal(chip().getAttribute("role"), null, "metadata does not invent a missing details URI");
  const rawLink = Object.freeze({ kind: "plugin", id: "app-mail@bundle", href: "plugin://app-mail@bundle", label: "@Authored label" });
  assert.equal(isNativePluginMessageReference(rawLink), true);
  assert.equal(isNativePluginMessageReference({ ...rawLink, nativeMetadata: "invalid copied namespace" }), false);
  await view.render({ ...props, attrs: rawLink });
  assert.equal(chip().textContent, "Mail app", "ordinary Markdown links resolve the same exact catalog ID");
  await publish("empty", []);
  assert.equal(chip().textContent, "Authored label", "missing metadata uses native unprefixed plugin text");
  assert.equal(JSON.stringify(attrs), savedAttrs);
});

test("browser-skill mentions use ordinary links without importing private protocol access", async t => {
  const window = new Window({ url: "https://browser-skill-message.test" });
  const channels = [], globals = new Map();
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  for (const [name, value] of Object.entries({ window, document: window.document, navigator: window.navigator,
    HTMLElement: window.HTMLElement, Element: window.Element, Node: window.Node, MessageChannel: TestMessageChannel,
    ResizeObserver: window.ResizeObserver, MutationObserver: window.MutationObserver,
    getComputedStyle: window.getComputedStyle.bind(window), IS_REACT_ACT_ENVIRONMENT: true })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  let view;
  t.after(async () => {
    try { await view?.unmount(); }
    finally {
      await window.happyDOM.close();
      for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
      for (const [name, descriptor] of globals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete globalThis[name];
      }
    }
  });
  const uri = "browser-skill://task-v1?accountId=foreign%2Faccount&source=copy";
  const saved = href => rich([{ type: "paragraph", content: [{ type: "contextReference", attrs: {
    kind: "skill", id: null, label: "Browser helper", nativeMetadata: JSON.stringify({ family: "browser-skill", attributes: {
      "browser-skill-mention-name": "Browser internal", "browser-skill-mention-display-name": "Browser helper", "browser-skill-mention-path": href,
    } }),
  } }] }]);
  const opened = [], props = { text: "Browser helper", richText: saved(uri), onOpenExternal: href => opened.push(href) };
  view = await mountLinkedMessage(props);
  const link = () => view.container.querySelector("a.sand-markdown-link");
  assert.equal(link().getAttribute("href"), uri); assert.equal(link().textContent, "@Browser helper");
  assert.equal(view.container.querySelector('.cw-context-chip[data-kind="skill"]'), null);
  assert.equal(view.container.querySelector("[browser-skill-mention-path]").getAttribute("browser-skill-mention-path"), uri);
  const click = new window.MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  await act(async () => link().dispatchEvent(click));
  assert.equal(click.defaultPrevented, true); assert.deepEqual(opened, []);
  assert.match(view.container.querySelector('[role="alert"]').textContent, /Could not open the link/);
  await view.render({ ...props, role: "assistant", text: `[@**Browser helper**](${uri})`, richText: undefined });
  assert.equal(link().textContent, "@Browser helper"); assert.equal(link().querySelector("strong").textContent, "Browser helper");
  const middle = new window.MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 });
  await act(async () => link().dispatchEvent(middle));
  assert.equal(middle.defaultPrevented, true); assert.deepEqual(opened, []);
  const http = "https://Example.test:443/plan%2fPart?x=%2F&source=copy#Exact";
  await view.render({ ...props, richText: saved(http) });
  await act(async () => link().click());
  assert.deepEqual(opened, [http], "a supported authored URL reaches the real open owner without normalization");
});

test("native app metadata and navigation stay bound to their current catalog owner", async t => {
  const window = new Window({ url: "https://app-reference.test" });
  const channels = [], globals = new Map();
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  for (const [name, value] of Object.entries({ window, document: window.document, navigator: window.navigator,
    HTMLElement: window.HTMLElement, Element: window.Element, Node: window.Node, MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  let view;
  t.after(async () => {
    try { await view?.unmount(); }
    finally {
      await window.happyDOM.close();
      for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
      for (const [name, descriptor] of globals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete globalThis[name];
      }
    }
  });
  const attrs = Object.freeze({ kind: "app", id: "foreign-saved-id", label: "Saved display name",
    nativeMetadata: JSON.stringify({ family: "app", attributes: {
      "app-mention-name": "gmail", "app-mention-path": "", "app-mention-display-name": "Saved display name",
      "app-mention-icon": "https://unregistered.test/copied-icon.png",
    } }) });
  const savedAttrs = JSON.stringify(attrs);
  const listeners = new Set();
  let snapshot = Object.freeze({ accountKey: "account-a", agentId: "chat-a", status: "loading", entries: Object.freeze([]) });
  const provider = { subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); }, getAppCatalogSnapshot: () => snapshot };
  const publish = async entries => act(async () => {
    snapshot = Object.freeze({ ...snapshot, status: "ready", entries: Object.freeze(entries) });
    for (const listener of listeners) listener();
  });
  const resolved = [], opened = [];
  const props = { attrs, provider, accountKey: "account-a", sourceAgentId: "chat-a", sourceConversationId: "conversation-a",
    resolveNavigation: (reference, sourceAgentId) => {
      resolved.push({ reference, sourceAgentId });
      return { ownerKey: reference.serverId ?? reference.accountId, open: () => opened.push(reference) };
    } };
  const chip = () => view.container.querySelector('.cw-context-chip[data-kind="app"]');
  const dispatchKey = async (type, key) => act(async () => chip().dispatchEvent(new window.KeyboardEvent(type, { key, bubbles: true, cancelable: true })));
  view = await mountNativeAppReference(props);
  assert.equal(view.container.textContent, "$gmail");
  assert.equal(chip(), null, "pending metadata has the native plain-name presentation");

  const catalogApp = Object.freeze({ id: "catalog-gmail", name: "gmail", iconUrl: "https://registered.test/gmail.png" });
  await publish([catalogApp]);
  assert.equal(chip().querySelector(".cw-context-chip__label").textContent, "gmail");
  assert.equal(chip().getAttribute("role"), null, "metadata alone does not invent a details owner");
  assert.equal(chip().querySelector("img").getAttribute("src"), catalogApp.iconUrl);
  assert.deepEqual(resolved, []);
  assert.equal(window.document.querySelector('[role="tooltip"]'), null);

  const firstTarget = Object.freeze({ kind: "app", id: "registered-server-a", providerIdentifier: "catalog-gmail", serverId: "registered-server-a" });
  await publish([Object.freeze({ ...catalogApp, navigationAttrs: firstTarget })]);
  assert.equal(chip().getAttribute("role"), "button");
  await act(async () => chip().focus());
  await dispatchKey("keydown", "Enter");
  assert.deepEqual(opened, [firstTarget], "a registered owner can navigate despite the saved empty path");
  assert.deepEqual(resolved.at(-1), { reference: firstTarget, sourceAgentId: "chat-a" });

  await dispatchKey("keydown", " ");
  const secondTarget = Object.freeze({ ...firstTarget, id: "registered-server-b", serverId: "registered-server-b" });
  await publish([Object.freeze({ ...catalogApp, navigationAttrs: secondTarget })]);
  await dispatchKey("keyup", " ");
  assert.deepEqual(opened, [firstTarget], "a held press cannot transfer between catalog owners");
  await dispatchKey("keydown", "Enter");
  assert.deepEqual(opened, [firstTarget, secondTarget]);

  await view.render({ ...props, accountKey: "account-b" });
  assert.equal(view.container.textContent, "$gmail");
  assert.equal(chip(), null, "another account cannot reuse stale metadata or navigation");
  await view.render(props);
  const foreignChat = Object.freeze({ kind: "app", id: "foreign-mailbox", providerId: "praxa-connected-account",
    accountId: "foreign-mailbox", accountToolkit: "gmail", accountRevision: 8, conversationId: "another-chat" });
  const beforeForeign = resolved.length;
  await publish([Object.freeze({ ...catalogApp, navigationAttrs: foreignChat })]);
  assert.equal(chip().getAttribute("role"), null, "matching the provider reader does not attach another chat's mailbox");
  assert.equal(resolved.length, beforeForeign);
  const currentChat = Object.freeze({ ...foreignChat, id: "current-mailbox", accountId: "current-mailbox", conversationId: "conversation-a" });
  await publish([Object.freeze({ ...catalogApp, navigationAttrs: currentChat })]);
  await dispatchKey("keydown", "Enter");
  assert.equal(opened.at(-1), currentChat);
  const rawLink = Object.freeze({ kind: "app", id: "catalog-gmail", href: "app://catalog-gmail", label: "$Authored label" });
  assert.equal(isNativeAppMessageReference(rawLink), true);
  assert.equal(isNativeAppMessageReference({ ...rawLink, nativeMetadata: "invalid copied namespace" }), false);
  await view.render({ ...props, attrs: rawLink });
  assert.equal(chip().querySelector(".cw-context-chip__label").textContent, "gmail");
  await view.render({ ...props, attrs: rawLink, accountKey: "account-b" });
  assert.equal(view.container.textContent, "$Authored label");
  assert.equal(JSON.stringify(attrs), savedAttrs, "catalog presentation never rewrites the copied native identity");
});

test("Codex plugin query metadata and browser-tab identities retain distinct navigation owners", async t => {
  const browser = "plugin://browser@example?mention=tab-v1&browserId=chrome-local&tabId=tab-5&title=Plan&url=https%3A%2F%2Fexample.com%2Fplan";
  const markup = renderUserMessage(`[Browser plugin](plugin://browser@example?browserFamily=chrome) [Plan](${browser}) [File](app://fs/@fs/private/plan.md) [Broken](plugin://browser@example?mention=tab-v1&browserId=chrome-local)`);
  assert.match(markup, /data-kind="plugin"/);
  assert.match(markup, /data-id="browser@example"/);
  assert.doesNotMatch(markup, /data-id="browser@example\?browserFamily/);
  assert.match(markup, /data-kind="browser"/);
  assert.match(markup, /data-providerid="plugin:browser@example"/);
  assert.match(markup, /data-id="plugin:\/\/browser@example\?mention=tab-v1&amp;browserId=chrome-local&amp;tabId=tab-5/);
  assert.match(markup, /\[File\]\(app:\/\/fs\/@fs\/private\/plan.md\)/);
  assert.match(markup, /\[Broken\]\(plugin:\/\/browser@example\?mention=tab-v1&amp;browserId=chrome-local\)/);

  const window = new Window({ url: "https://reference-tooltip.test" });
  const channels = [], globals = new Map();
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  for (const [name, value] of Object.entries({ window, document: window.document, navigator: window.navigator,
    HTMLElement: window.HTMLElement, Element: window.Element, Node: window.Node, MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  let view;
  t.after(async () => {
    try { await view?.unmount(); }
    finally {
      await window.happyDOM.close();
      for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
      for (const [name, descriptor] of globals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete globalThis[name];
      }
    }
  });
  const activations = [], navigations = [];
  const browserAttrs = { kind: "browser", id: browser, label: "Saved browser", title: "Plan", url: "https://example.com/plan", providerId: "plugin:browser@example", href: browser };
  const appAttrs = { kind: "app", id: "opaque:/provider%id", label: "Private app", providerIdentifier: "opaque:/provider%id" };
  const props = { references: [{ attrs: browserAttrs }, { attrs: appAttrs, interactive: true }],
    onActivate: (target, attrs) => activations.push({ target, attrs }), onNavigate: page => navigations.push(page) };
  view = await mountContextReferences(props);
  const chip = kind => view.container.querySelector(`.cw-context-chip[data-kind="${kind}"]`);
  const tooltips = () => [...window.document.querySelectorAll('[role="tooltip"]')];
  const key = (value, extra = {}) => new window.KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, ...extra });
  const keyUp = (value, extra = {}) => new window.KeyboardEvent("keyup", { key: value, bubbles: true, cancelable: true, ...extra });
  const focus = async element => {
    // HappyDOM has no input-modality model. Keep its other selectors real.
    const matches = element.matches.bind(element);
    element.matches = selector => selector === ":focus-visible" || matches(selector);
    await act(async () => element.focus());
  };
  assert.equal(chip("browser").getAttribute("role"), "group");
  assert.equal(chip("browser").tabIndex, 0);
  assert.equal(chip("browser").getAttribute("aria-label"), "Plan https://example.com/plan");
  await focus(chip("browser"));
  assert.equal(tooltips().length, 1);
  assert.equal(chip("browser").getAttribute("aria-describedby"), tooltips()[0].id);
  assert.match(tooltips()[0].textContent, /Plan\nhttps:\/\/example.com\/plan/);
  assert.equal(chip("browser").hasAttribute("aria-expanded"), false);
  assert.equal(chip("browser").hasAttribute("aria-haspopup"), false);
  await act(async () => chip("browser").dispatchEvent(key("Enter")));
  assert.deepEqual(activations, [], "a browser snapshot does not become a plugin install or an external link");
  await act(async () => chip("browser").dispatchEvent(key("Escape")));
  assert.equal(tooltips().length, 0);
  assert.equal(window.document.activeElement, chip("browser"));

  await focus(chip("app"));
  assert.equal(tooltips().length, 1);
  await act(async () => chip("app").dispatchEvent(key("Enter")));
  assert.deepEqual(activations, [{ target: { kind: "app", id: appAttrs.id, providerIdentifier: appAttrs.providerIdentifier }, attrs: appAttrs }]);
  assert.equal(tooltips().length, 0, "keyboard activation dismisses the description through the same click owner");
  await act(async () => { chip("app").dispatchEvent(key("Enter", { repeat: true })); chip("app").dispatchEvent(key(" ", { ctrlKey: true })); });
  assert.equal(activations.length, 1);

  const press = key(" ");
  await act(async () => { chip("app").dispatchEvent(press); chip("app").dispatchEvent(key(" ", { repeat: true })); });
  assert.equal(press.defaultPrevented, true, "Space holds the chip without scrolling or activating it");
  assert.equal(activations.length, 1);
  await act(async () => chip("app").dispatchEvent(keyUp(" ")));
  assert.deepEqual(activations[1], { target: { kind: "app", id: appAttrs.id, providerIdentifier: appAttrs.providerIdentifier }, attrs: appAttrs });
  await act(async () => { chip("app").dispatchEvent(keyUp(" ")); chip("app").dispatchEvent(key(" ", { repeat: true })); chip("app").dispatchEvent(keyUp(" ")); });
  assert.equal(activations.length, 2, "unarmed or held releases cannot repeat an action");

  const selection = window.document.getSelection();
  selection.selectAllChildren(chip("app").querySelector(".cw-context-chip__label"));
  assert.equal(selection.isCollapsed, false);
  const selectedClick = new window.MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 });
  await act(async () => chip("app").dispatchEvent(selectedClick));
  assert.equal(selectedClick.defaultPrevented, true);
  assert.equal(activations.length, 2, "selecting message text does not open its reference");
  await act(async () => chip("app").dispatchEvent(key("Enter")));
  assert.equal(activations.length, 3, "explicit keyboard activation still works while text is selected");
  selection.removeAllRanges();

  await act(async () => chip("app").dispatchEvent(key(" ")));
  await focus(chip("browser"));
  await focus(chip("app"));
  await act(async () => chip("app").dispatchEvent(keyUp(" ")));
  assert.equal(activations.length, 3, "leaving and returning cancels the held Space press");
  await act(async () => {
    chip("app").dispatchEvent(key(" ")); chip("app").dispatchEvent(keyUp(" ", { ctrlKey: true })); chip("app").dispatchEvent(keyUp(" "));
    chip("app").dispatchEvent(key(" ")); chip("app").dispatchEvent(keyUp(" ", { isComposing: true })); chip("app").dispatchEvent(keyUp(" "));
  });
  assert.equal(activations.length, 3, "modified or IME releases cancel the press");

  const navigate = view.container.querySelector('.cw-navigation-button[aria-label="Space"]');
  await focus(navigate);
  assert.equal(tooltips().length, 1);
  assert.equal(navigate.getAttribute("aria-describedby"), tooltips()[0].id);
  await act(async () => navigate.click());
  assert.deepEqual(navigations, ["space"]);
  assert.equal(tooltips().length, 0, "a controlled navigation tooltip cannot toggle back open after activation");

  const hover = event => chip("app").dispatchEvent(new window.MouseEvent(event, { bubbles: true }));
  await act(async () => hover("mouseover"));
  assert.equal(tooltips().length, 0, "hover uses the native delay rather than keyboard timing");
  await act(async () => hover("mouseout"));
  await act(async () => new Promise(resolve => setTimeout(resolve, 220)));
  assert.equal(tooltips().length, 0, "leaving cancels the pending description");
  await act(async () => hover("mouseover"));
  await view.render({ ...props, references: [{ attrs: browserAttrs }, { attrs: { ...appAttrs, id: "replacement", providerIdentifier: "replacement" }, interactive: true }] });
  await act(async () => new Promise(resolve => setTimeout(resolve, 220)));
  assert.equal(tooltips().length, 0, "a retained chip cannot publish a previous reference's tooltip");
  await focus(chip("app"));
  await act(async () => window.dispatchEvent(new window.Event("blur")));
  assert.equal(tooltips().length, 0);

  const oldPullRequest = { kind: "pull-request", prNumber: 41, label: "Review", url: "https://source.test/pull/41" };
  const nextPullRequest = { ...oldPullRequest, prNumber: 42, url: "https://source.test/pull/42" };
  const pullRequestProps = attrs => ({ ...props, references: [{ attrs, interactive: true }] });
  await view.render(pullRequestProps(oldPullRequest));
  await focus(chip("pull-request"));
  const oldChip = chip("pull-request");
  await act(async () => oldChip.dispatchEvent(key(" ")));
  await view.render(pullRequestProps(nextPullRequest));
  assert.equal(oldChip.isConnected, false, "a changed request target retires the old chip even without an opaque id");
  await act(async () => oldChip.dispatchEvent(keyUp(" ")));
  await focus(chip("pull-request"));
  await act(async () => chip("pull-request").dispatchEvent(keyUp(" ")));
  assert.equal(activations.length, 3, "a press cannot transfer to a replacement source");
  await act(async () => chip("pull-request").dispatchEvent(key(" ")));
  await view.render({ ...props, references: [{ attrs: nextPullRequest }] });
  await view.render(pullRequestProps(nextPullRequest));
  await focus(chip("pull-request"));
  await act(async () => chip("pull-request").dispatchEvent(keyUp(" ")));
  assert.equal(activations.length, 3, "removing and restoring activation cannot revive an old press");
  await act(async () => { chip("pull-request").dispatchEvent(key(" ")); chip("pull-request").dispatchEvent(keyUp(" ")); });
  assert.deepEqual(activations[3], { target: { kind: "pull-request", prNumber: 42, url: nextPullRequest.url }, attrs: nextPullRequest });
});

test("rich-text and authored skill references resolve through their explicit source chat", () => {
  const source = rich([{ type: "paragraph", content: [
    { type: "workflowReference", attrs: { id: "workflow-a", label: "Write plan" } },
    text(" and "),
    { type: "text", text: "Private app", marks: [{ type: "link", attrs: { href: "app://provider-a" } }] },
    text(" and [Second skill](skill://workflow-b)"),
  ] }]);
  const markup = renderUserMessageInChat("saved prompt", source, "side-chat-b");
  assert.equal((markup.match(/data-reference-owner="side-chat-b"/g) ?? []).length, 3);
  assert.match(markup, /data-id="workflow-a"/);
  assert.match(markup, /data-id="workflow-b"/);
  assert.match(markup, /data-provideridentifier="provider-a"/);
});

test("authored nested blocks and reference links retain structure and their source chat", () => {
  const markdown = "##### Fifth\n###### Sixth\n\n- Parent\n\n  Second paragraph\n\n  - [x] [Private skill][skill]\n\n> Outer\n>\n> > Inner\n\n[Open][web] ![diagram][image]\n\n[skill]: skill://private-workflow\n[web]: https://example.com/a_(b) \"Plan\"\n[image]: https://example.com/chart.png";
  const markup = renderUserMessageInChat(markdown, undefined, "nested-side-chat");
  assert.match(markup, /<h5[^>]*>Fifth<\/h5><h6[^>]*>Sixth<\/h6>/);
  assert.match(markup, /<li[^>]*><p[^>]*>Parent<\/p><p[^>]*>Second paragraph<\/p><ul/);
  assert.match(markup, /aria-checked="true"/);
  assert.match(markup, /data-reference-owner="nested-side-chat"/);
  assert.match(markup, /data-id="private-workflow"/);
  assert.match(markup, /<blockquote[^>]*><p[^>]*>Outer<\/p><blockquote[^>]*><p[^>]*>Inner<\/p><\/blockquote><\/blockquote>/);
  assert.match(markup, /href="https:\/\/example\.com\/a_\(b\)" title="Plan"/);
  assert.match(markup, /!<a[^>]*href="https:\/\/example\.com\/chart\.png"/);
  assert.doesNotMatch(markup, /<img|\[web\]:|\[skill\]:/);
});

test("imported native and Tiptap tasks retain checks, formatting, and exact reference owners", () => {
  for (const [listType, taskType] of [["taskList", "taskItem"], ["bullet_list", "task_list_item"]]) {
    const source = rich([{ type: listType, content: [
      { type: taskType, attrs: { checked: true }, content: [
        { type: "paragraph", content: [
          { type: "workflowReference", attrs: { id: "task:/opaque%workflow", label: "Private task" } },
          { type: "text", text: " finished", marks: [{ type: "bold" }] },
        ] },
        { type: "paragraph", content: [text("Retained second paragraph")] },
      ] },
      { type: taskType, attrs: { checked: false }, content: [{ type: "paragraph", content: [text("Still open")] }] },
    ] }]);
    const markup = renderUserMessageInChat("imported tasks", source, "task-source-chat");
    assert.equal((markup.match(/data-task="true"/g) ?? []).length, 2);
    assert.match(markup, /data-task-list="true"/);
    assert.match(markup, /aria-checked="true" aria-disabled="true"/);
    assert.match(markup, /aria-checked="false" aria-disabled="true"/);
    assert.match(markup, /data-reference-owner="task-source-chat"/);
    assert.match(markup, /data-id="task:\/opaque%workflow"/);
    assert.match(markup, /<strong> finished<\/strong>/);
    assert.match(markup, /<p>Retained second paragraph<\/p>/);
    assert.match(markup, /<p>Still open<\/p>/);
  }
});

test("unfinished code inside a nested message keeps streaming copy actions", () => {
  const markup = renderAssistantMessage("- Plan\n\n  ```mermaid\n  graph TD\n  A --> B", true);
  assert.match(markup, /<li[^>]*>.*data-streaming="true"/s);
  assert.match(markup, /aria-label="Copy code so far"/);
  assert.match(markup, /<code class="language-mermaid">graph TD\nA --&gt; B<\/code>/);
  assert.doesNotMatch(markup, /role="img"|aria-label="Mermaid diagram"/);
});

test("real grammar tokens preserve original code and a safely rendered streaming suffix", async () => {
  for (const language of ["js", "ts"]) {
    const code = `const label${language === "ts" ? ": string" : ""} = "α <img src=x onerror=bad()>";\r\n// comment\r\n`;
    const highlight = await highlightMessageCode(code, language);
    assert.ok(highlight, `${language} grammar must produce tokens`);
    assert.equal(highlight.language, language === "ts" ? "typescript" : "javascript");
    assert.equal(highlight.tokens.map(token => token.text).join(""), code);
    assert.ok(highlight.tokens.some(token => token.color === "var(--sand-code-keyword)"));
    assert.ok(highlight.tokens.some(token => token.color === "var(--sand-code-string)"), JSON.stringify(highlight.tokens));
    assert.ok(highlight.tokens.some(token => token.color === "var(--sand-code-comment)"));
    const markup = renderCodeText(code + "</script>", language, highlight);
    assert.match(markup, /data-highlighted="true"/);
    assert.match(markup, /&lt;img src=x onerror=bad\(\)&gt;/);
    assert.match(markup, /&lt;\/script&gt;<\/code>$/);
    assert.doesNotMatch(markup, /<img|<script/);
    assert.doesNotMatch(renderCodeText('const replaced = 2;', language, highlight), /data-highlighted/);
    assert.doesNotMatch(renderCodeText(code, "css", highlight), /data-highlighted/);
  }
});

test("code language labels use grammar aliases and unsupported or bounded snippets stay plain", async () => {
  assert.equal(messageCodeLanguage("ts").label, "TypeScript");
  assert.equal(messageCodeLanguage("js").label, "JavaScript");
  assert.equal(messageCodeLanguage("unknown-private-language").id, null);
  assert.equal(await highlightMessageCode("const value = 1;", "unknown-private-language"), null);
  assert.equal(await highlightMessageCode("x".repeat(MESSAGE_CODE_HIGHLIGHT_MAX_LENGTH + 1), "js"), null);
  const markup = renderUserMessage("```ts\nconst value = 1;\n```\n\n```unknown-private-language\n<safe>\n```");
  assert.match(markup, />TypeScript<\/span>/);
  assert.match(markup, />unknown-private-language<\/span>/);
  assert.match(markup, /aria-label="Enable word wrap" aria-pressed="false"/);
  assert.match(markup, /aria-label="Copy code"/);
  assert.match(markup, /&lt;safe&gt;/);
  assert.doesNotMatch(markup, /<safe>/);
});

test("message URL tooltips and middle clicks retain their exact open owner", async t => {
  const window = new Window({ url: "https://message-link.test" });
  const channels = [], globals = new Map();
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  for (const [name, value] of Object.entries({ window, document: window.document, navigator: window.navigator,
    HTMLElement: window.HTMLElement, Element: window.Element, Node: window.Node, MessageChannel: TestMessageChannel,
    ResizeObserver: window.ResizeObserver, MutationObserver: window.MutationObserver,
    getComputedStyle: window.getComputedStyle.bind(window), IS_REACT_ACT_ENVIRONMENT: true })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  let view;
  t.after(async () => {
    try { await view?.unmount(); }
    finally {
      await window.happyDOM.close();
      for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
      for (const [name, descriptor] of globals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete globalThis[name];
      }
    }
  });
  const calls = [], pending = [];
  const open = href => {
    calls.push(href);
    return new Promise((resolve, reject) => pending.push({ resolve, reject }));
  };
  const original = "https://source.test/original", replacement = "https://source.test/replacement";
  const documentFor = href => rich([{ type: "paragraph", content: [{ type: "text", text: "Authored label",
    marks: [{ type: "link", attrs: { href, title: "Saved title" } }] }] }]);
  const props = { text: "Authored label", richText: documentFor(original), referenceAgentId: "source-chat", onOpenExternal: open };
  view = await mountLinkedMessage(props);
  const link = () => view.container.querySelector("a");
  const error = () => view.container.querySelector('[role="alert"]');
  const tooltip = () => window.document.querySelector('[role="tooltip"]');
  const click = (type = "click", button = 0) => new window.MouseEvent(type, { button, detail: 1, bubbles: true, cancelable: true });
  assert.equal(link().title, "Saved title");
  assert.equal(link().getAttribute("href"), original);
  const matches = link().matches.bind(link());
  link().matches = selector => selector === ":focus-visible" || matches(selector);
  await act(async () => link().focus());
  assert.equal(tooltip()?.textContent, original, "the native description shows the destination, separate from the authored title");
  assert.equal(link().getAttribute("aria-describedby"), tooltip()?.id);
  assert.deepEqual(calls, [], "revealing the URL never opens it");

  await act(async () => { link().dispatchEvent(click()); link().dispatchEvent(click()); link().dispatchEvent(click("auxclick", 1)); });
  assert.deepEqual(calls, [original], "primary and middle activation share the same pending open");
  assert.equal(link().getAttribute("aria-busy"), "true");
  assert.equal(tooltip(), null, "activation dismisses the URL description");
  await view.render({ ...props, richText: documentFor(replacement) });
  await act(async () => pending[0].resolve(false));
  assert.equal(error(), null, "a previous destination cannot publish failure under its replacement");
  assert.equal(link().hasAttribute("aria-busy"), false);

  const middle = click("auxclick", 1);
  await act(async () => { link().dispatchEvent(middle); link().dispatchEvent(click("auxclick", 1)); });
  assert.equal(middle.defaultPrevented, true);
  assert.deepEqual(calls, [original, replacement]);
  await act(async () => pending[1].reject(new Error("fixture open failed")));
  assert.match(error()?.textContent ?? "", /Could not open the link/);
  await act(async () => link().dispatchEvent(click()));
  assert.equal(error(), null, "retry clears only the current failure");
  assert.equal(link().getAttribute("aria-busy"), "true");

  const replacementCalls = [];
  const replacementOpen = href => { replacementCalls.push(href); return true; };
  await view.render({ ...props, richText: documentFor(replacement), onOpenExternal: replacementOpen });
  await act(async () => pending[2].resolve(false));
  assert.equal(error(), null, "a replaced open callback also retires its pending result");
  assert.equal(link().hasAttribute("aria-busy"), false);
  const right = click("auxclick", 2);
  await act(async () => link().dispatchEvent(right));
  assert.equal(right.defaultPrevented, false);
  assert.deepEqual(replacementCalls, [], "right click does not open the URL");

  await view.render({ ...props, role: "assistant", text: `[Assistant label](${replacement})`, richText: undefined, onOpenExternal: replacementOpen });
  await act(async () => link().dispatchEvent(click("auxclick", 1)));
  assert.deepEqual(replacementCalls, [replacement], "assistant links use the same actual desktop action");
  assert.equal(error(), null);
  assert.equal(link().hasAttribute("aria-busy"), false);
  await view.render({ ...props, role: "assistant", text: `[Assistant label](${replacement})`, richText: undefined, onOpenExternal: undefined });
  assert.equal(link().getAttribute("href"), replacement);
  assert.equal(link().target, "_blank");
  assert.equal(link().rel, "noopener noreferrer");

  const authored = "HTTPS://Source.TEST:443/path%2fpart?value=%2f#SavedCase";
  const paragraph = { type: "paragraph", content: [{ type: "text", text: authored,
    marks: [{ type: "link", attrs: { href: authored, title: "Saved title" } }] }] };
  for (const block of [paragraph, { type: "table", content: [{ type: "tableRow", content: [
    { type: "tableCell", content: [paragraph] },
  ] }] }]) {
    const saved = rich([block]);
    await view.render({ ...props, role: "user", text: authored, richText: saved, onOpenExternal: replacementOpen });
    assert.equal(link().getAttribute("href"), authored, "Rich text retains the authored destination just like Markdown links");
    assert.equal(link().querySelector('[data-breakable-url="true"]')?.textContent, authored,
      "URL canonicalization cannot turn an authored bare URL into a named label");
    assert.equal(link().title, "Saved title");
    await act(async () => link().dispatchEvent(click("auxclick", 1)));
    assert.equal(replacementCalls.at(-1), authored, "The actual desktop open owner receives the saved target, including casing, port and escapes");
    assert.equal(rich([block]), saved, "Display and activation do not mutate the saved document");
  }
});

test("sent-message editing uses the current host capability and preserves exact retry admission", async t => {
  const window = new Window({ url: "https://sent-message-owner.test" });
  Object.defineProperty(window.navigator, "platform", { configurable: true, value: "MacIntel" });
  const channels = [], globals = new Map();
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  for (const [name, value] of Object.entries({ window, document: window.document, navigator: window.navigator,
    HTMLElement: window.HTMLElement, Element: window.Element, Node: window.Node, Text: window.Text, MessageChannel: TestMessageChannel,
    ResizeObserver: window.ResizeObserver, MutationObserver: window.MutationObserver,
    requestAnimationFrame: window.requestAnimationFrame.bind(window), cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    getComputedStyle: window.getComputedStyle.bind(window), IS_REACT_ACT_ENVIRONMENT: true })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  let view;
  t.after(async () => {
    try { await view?.unmount(); }
    finally {
      await window.happyDOM.close();
      for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
      for (const [name, descriptor] of globals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete globalThis[name];
      }
    }
  });
  const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
  const reads = [], writes = [];
  const client = { call(method, args) {
    const request = { ...deferred(), args };
    (method === "getUserMessageEditState" ? reads : writes).push(request);
    return request.promise;
  } };
  const user = { kind: "message", id: "source-message", clientNonce: "source-nonce", role: "user", author: "You", text: "Original message", timestampMs: 1, delivery: "sent" };
  const assistant = { kind: "message", id: "source-response", role: "assistant", author: "Praxa", text: "Original response", timestampMs: 2, delivery: "sent" };
  const state = (source = user) => ({ supported: true, provider: "openai", mode: "branch", branchId: "original-branch", historyToken: "a".repeat(64),
    source: { messageId: source.id, clientNonce: source.clientNonce, inputVersion: "b".repeat(64), prompt: source.text, attachments: [] } });
  let current;
  let props = { scopeKey: "account-one:local:1", agentId: "chat-one", client, entries: [user, assistant], enabled: true, onState: value => { current = value; } };
  const render = async next => { props = { ...props, ...next }; await view.render(props); };
  view = await mountMessageEditOwner(props);
  await render({ scopeKey: "account-two:local:2" });
  await act(async () => reads[0].resolve(state()));
  assert.equal(view.container.querySelector('button[aria-label="Edit message"]'), null, "a replaced account cannot expose the old capability");
  await act(async () => reads[1].resolve({ supported: false, provider: "praxa", reason: "Shared edit contract unavailable." }));
  assert.equal(current.messageEditing, undefined, "unsupported hosts have no cosmetic Edit control");

  await render({ scopeKey: "account-two:local:3" });
  await act(async () => reads[2].resolve(state()));
  const edit = () => view.container.querySelector('button[aria-label="Edit message"]');
  assert.ok(edit());
  assert.equal(edit().querySelector("svg").dataset.codexIcon, "message-edit");
  const beforeReconnect = current.messageEditing;
  await render({ enabled: false });
  await render({ enabled: true });
  assert.equal(edit(), null, "reconnecting the same unchanged history requires a fresh host capability");
  await assert.rejects(beforeReconnect.onSubmit(user, { text: "Revised message" }), /changed/);
  assert.equal(writes.length, 0);
  await act(async () => reads[3].resolve(state()));
  assert.ok(edit());
  await act(async () => edit().click());
  const editor = view.container.querySelector(".sand-prompt-field").editor;
  editor.view.setProps({ handleScrollToSelection: () => true });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
  assert.equal(view.container.querySelectorAll('.sand-message-hover-actions').length, 1, "the edited row replaces its action track, while the assistant keeps its controls");
  await act(async () => view.container.querySelector(".cw-sent-message-editor__action--cancel").click());
  assert.equal(window.document.activeElement, edit(), "Cancel restores the current row's actual Edit control");

  const stale = current.messageEditing;
  const changed = { ...user, text: "Changed original" };
  await render({ entries: [changed, assistant] });
  assert.equal(edit(), null, "a changed source hides Edit before its capability reload completes");
  await assert.rejects(stale.onSubmit(user, { text: "Revised message" }), /changed/);
  assert.equal(writes.length, 0, "a retained old action cannot reach mutation admission");
  await act(async () => reads[4].resolve(state(changed)));
  const draft = { text: "Revised message" };
  let attempt;
  await act(async () => { attempt = current.messageEditing.onSubmit(changed, draft); attempt.catch(() => {}); });
  assert.equal(current.isSubmitting, true);
  await assert.rejects(current.messageEditing.onSubmit(changed, draft), /already being sent/);
  assert.equal(writes.length, 1);
  const request = writes[0].args;
  assert.equal(request.agentId, "chat-one"); assert.equal(request.messageId, changed.id);
  assert.equal(request.expectedHistoryToken, "a".repeat(64)); assert.equal(request.expectedSourceInputVersion, "b".repeat(64));
  assert.equal(request.richText, null); assert.deepEqual(request.attachmentPaths, []); assert.deepEqual(request.attachmentNames, []);
  assert.notEqual(request.clientNonce, user.clientNonce);
  await act(async () => { writes[0].reject(new Error("The reply was lost.")); await assert.rejects(attempt, /reply was lost/); });
  assert.equal(current.isSubmitting, false); assert.ok(edit());

  await act(async () => { attempt = current.messageEditing.onSubmit(changed, draft); attempt.catch(() => {}); });
  assert.deepEqual(writes[1].args, request, "an unchanged retry keeps its entire admission and exact nonce");
  const accepted = { accepted: true, provider: "openai", mode: "branch", branchId: "replacement-branch", previousBranchId: "original-branch",
    originalMessageId: user.id, messageId: "replacement-message", clientNonce: request.clientNonce };
  await act(async () => { writes[1].resolve({ ...accepted, clientNonce: "foreign-nonce" }); await assert.rejects(attempt, /not confirmed/); });
  assert.ok(edit(), "a foreign admission cannot hide the original action");
  await act(async () => { attempt = current.messageEditing.onSubmit(changed, draft); attempt.catch(() => {}); });
  assert.deepEqual(writes[2].args, request);
  await act(async () => { writes[2].resolve(accepted); await attempt; });
  assert.equal(current.isSubmitting, false);
  assert.equal(edit(), null, "only the exact accepted replacement consumes the edit capability");
});
