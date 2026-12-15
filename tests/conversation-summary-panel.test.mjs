import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { MessageChannel } from "node:worker_threads";
import { build } from "esbuild";
import { Window } from "happy-dom";

const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-summary-panel-"));
const output = path.join(temporary, "summary-panel.mjs");
await build({
  stdin: { contents: [
    'import { act, createElement as h, Fragment } from "react";',
    'export { act, h as createElement };',
    'export { createRoot } from "react-dom/client";',
    'import { ConversationSummaryPanel } from "./frontend/src/production/codex-workspace/ConversationSummaryPanel";',
    'import { SubagentSidePanel } from "./frontend/src/recovered/features/conversation/workspace/subagent-side-panel";',
    'export { ConversationSummaryPanel };',
    'export { createSubagentRosterProvider } from "./frontend/src/recovered/features/conversation/workspace/subagent-roster-provider";',
    'export { createConversationOutlineProvider } from "./frontend/src/recovered/features/conversation/workspace/conversation-outline-provider";',
    'export { ConversationOutlinePanel } from "./frontend/src/recovered/features/conversation/workspace/conversation-outline-view";',
    'export { conversationOutlineActivity } from "./frontend/src/recovered/features/conversation/workspace/conversation-outline-activity";',
    'export { createRawPortCoordinatorSession } from "./frontend/src/recovered/runtime/coordinator-source";',
    'export { createCoordinatorClient, CoordinatorCallError } from "./frontend/src/production/coordinator-client";',
    'export { SourceFailure, SOURCE_CAPABILITY_UNAVAILABLE, isCapabilityUnavailableFailure } from "./frontend/src/recovered/runtime/source-boundary";',
    'export { COORDINATOR_PROTOCOL_VERSION, COORDINATOR_CAPABILITY_UNAVAILABLE } from "./source/shared/rpc/coordinator-port";',
    'export function RosterViews({ ownerKey, parentAgentId, rosterProvider, outlineProvider, isVisible = true, onOpenSubagent }) {',
    '  return h(Fragment, null,',
    '    h("div", { "data-summary-view": "" }, h(ConversationSummaryPanel, {',
    '      ownerKey, agentId: parentAgentId, artifacts: [], provider: null, subagents: [], rosterProvider, isVisible,',
    '      onOpenArtifact() {}, onOpenSubagent,',
    '    })),',
    '    h("div", { "data-side-view": "" }, h(SubagentSidePanel, {',
    '      parentAgentId, subagents: [], provider: outlineProvider, rosterProvider, isVisible,',
    '    })),',
    '  );',
    '}',
  ].join("\n"), resolveDir: process.cwd(), sourcefile: "conversation-summary-panel-fixture.tsx", loader: "tsx" },
  outfile: output, bundle: true, format: "esm", platform: "node", mainFields: ["module", "main"],
  target: "node22", jsx: "automatic", loader: { ".css": "empty", ".svg": "dataurl" },
});

const browser = new Window({ url: "https://conversation-summary.test", settings: { disableCSSFileLoading: true, disableJavaScriptFileLoading: true } });
const globals = new Map(), channels = [], mounted = new Set();
class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
for (const [name, value] of Object.entries({ window: browser, document: browser.document, navigator: browser.navigator,
  localStorage: browser.localStorage, Node: browser.Node, Element: browser.Element, Text: browser.Text,
  HTMLElement: browser.HTMLElement, HTMLButtonElement: browser.HTMLButtonElement, HTMLDivElement: browser.HTMLDivElement,
  MutationObserver: browser.MutationObserver, ResizeObserver: browser.ResizeObserver,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  requestAnimationFrame: browser.requestAnimationFrame.bind(browser), cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
  MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true })) {
  globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}
const { act, createElement, createRoot, ConversationSummaryPanel, RosterViews, createSubagentRosterProvider,
  createConversationOutlineProvider, ConversationOutlinePanel, conversationOutlineActivity, createRawPortCoordinatorSession, SourceFailure, SOURCE_CAPABILITY_UNAVAILABLE,
  createCoordinatorClient, CoordinatorCallError, isCapabilityUnavailableFailure,
  COORDINATOR_PROTOCOL_VERSION, COORDINATOR_CAPABILITY_UNAVAILABLE } = await import(pathToFileURL(output).href);
after(async () => {
  for (const view of [...mounted]) await view.dispose();
  await browser.happyDOM.close();
  for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
  for (const [name, descriptor] of globals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
  await rm(temporary, { recursive: true, force: true });
});

function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

async function mount(t, Component, initialProps) {
  const container = browser.document.createElement("div");
  browser.document.body.append(container);
  const root = createRoot(container);
  let props = initialProps, live = true;
  const view = { container,
    async update(patch) { props = { ...props, ...patch }; await act(async () => root.render(createElement(Component, props))); },
    async dispose() {
      if (!live) return;
      live = false;
      await act(async () => root.unmount());
      container.remove(); mounted.delete(view);
    },
  };
  mounted.add(view);
  t.after(() => view.dispose());
  await view.update({});
  return view;
}

function artifactProvider(scopeKey) {
  const requests = [];
  const unexpected = async () => { assert.fail("The summary may not browse or read an artifact merely by opening"); };
  return { requests, provider: { scopeKey, label: scopeKey,
    listDirectory: unexpected, readText: unexpected, readBytes: unexpected, resolveMedia: unexpected,
    listArtifacts(cursor) { const request = { cursor, ...deferred() }; requests.push(request); return request.promise; },
  } };
}

const artifact = (agentId, index, name = "Output " + index) => ({ id: agentId + ":output:" + index, agentId,
  entryId: agentId + ":entry:" + index, kind: "file", path: "/workspace/output-" + index + ".txt", name, timestampMs: 10_000 - index });
const summaryProps = extra => ({ ownerKey: "account-a:session-one", agentId: "parent:%raw/one", artifacts: [], provider: null,
  subagents: [], onOpenArtifact() {}, onOpenSubagent() {}, ...extra });
const section = (container, label) => [...container.querySelectorAll(".cw-conversation-summary__section")]
  .find(node => node.querySelector(".cw-conversation-summary__section-toggle span")?.textContent === label) ?? null;
const listRows = (container, label) => [...(container.querySelector('ul[aria-label="' + label + '"]')?.querySelectorAll("li > button") ?? [])];
const pagination = container => {
  const controls = [...container.querySelectorAll(".cw-conversation-summary__pagination")];
  assert.equal(controls.length, 1, "One control owns revealing, loading and collapsing the output list");
  return controls[0];
};
const click = node => act(async () => { assert.ok(node); node.click(); });
const resolvePage = (request, page) => act(async () => { assert.ok(request); request.resolve(page); await request.promise; });
const rejectPage = (request, error) => act(async () => { assert.ok(request); request.reject(error); await request.promise.catch(() => {}); });

test("summary output pagination keeps one focus owner and retained pages through single-flight retries", async t => {
  browser.localStorage.clear();
  const source = artifactProvider("account-a:computer-a"), parent = "parent:%raw/one";
  const view = await mount(t, ConversationSummaryPanel, summaryProps({ provider: source.provider,
    artifacts: Array.from({ length: 10 }, (_, index) => artifact(parent, 50 + index)) }));
  assert.deepEqual(source.requests.map(request => request.cursor), [undefined]);
  await resolvePage(source.requests[0], { items: Array.from({ length: 50 }, (_, index) => artifact(parent, index)), nextCursor: "older:%first" });
  const rows = () => listRows(view.container, "Conversation outputs");
  assert.equal(rows().length, 6);
  const firstRow = rows()[0], toggle = pagination(view.container);
  assert.equal(toggle.textContent, "Show 50 more");
  await act(async () => { toggle.focus(); toggle.click(); });
  assert.equal(rows().length, 56, "A reveal increases the native initial limit by fifty");
  assert.equal(source.requests.length, 1, "Fifty-four hidden loaded outputs do not fetch a page");
  assert.equal(pagination(view.container), toggle);
  assert.equal(browser.document.activeElement, toggle);

  await act(async () => { toggle.click(); toggle.click(); });
  assert.deepEqual(source.requests.map(request => request.cursor), [undefined, "older:%first"], "Two same-event activations share one exact page request");
  assert.equal(pagination(view.container), toggle);
  assert.equal(toggle.disabled, true);
  assert.equal(toggle.getAttribute("aria-busy"), "true");
  assert.equal(rows().length, 60);
  await rejectPage(source.requests[1], new Error("The page failed."));
  assert.equal(rows().length, 60, "A failed continuation keeps every loaded output");
  assert.equal(rows()[0], firstRow);
  assert.equal(pagination(view.container), toggle);
  assert.equal(toggle.disabled, false);
  const retry = [...view.container.querySelectorAll("button")].find(node => node.textContent.includes("Couldn’t load all outputs"));
  assert.ok(retry);
  assert.equal(retry.title, "The page failed.");
  await act(async () => { retry.click(); retry.click(); });
  assert.deepEqual(source.requests.map(request => request.cursor), [undefined, "older:%first", "older:%first"]);
  assert.ok(retry.isConnected, "The retry keeps its action owner while awaiting the same cursor");
  assert.equal(retry.disabled, true);
  assert.equal(retry.getAttribute("aria-busy"), "true");
  assert.match(retry.textContent, /Loading…/u);
  assert.equal(rows().length, 60);
  await resolvePage(source.requests[2], { items: [
    ...Array.from({ length: 5 }, (_, index) => artifact(parent, 60 + index)),
    artifact("other-parent", 999, "Foreign output"),
  ] });
  assert.equal(rows().length, 65);
  assert.doesNotMatch(view.container.textContent, /Foreign output/u);
  assert.equal(retry.isConnected, false);
  assert.equal(pagination(view.container), toggle);
  assert.equal(toggle.textContent, "Show less", "Only the fully visible final page offers collapse");
  await act(async () => { toggle.focus(); toggle.click(); });
  assert.equal(rows().length, 6);
  assert.equal(pagination(view.container), toggle);
  assert.equal(browser.document.activeElement, toggle);
  assert.equal(toggle.textContent, "Show 50 more");
  assert.equal(source.requests.length, 3);
});

test("summary artifact results are fenced by closing, session owner, account and parent replacements", async t => {
  browser.localStorage.clear();
  const first = artifactProvider("same-display-provider"), second = artifactProvider("account-b:computer-b");
  const parentA = "parent:%raw/one", parentB = "parent:%raw/two";
  const view = await mount(t, ConversationSummaryPanel, summaryProps({ provider: first.provider }));
  await view.update({ isVisible: false });
  await resolvePage(first.requests[0], { items: [artifact(parentA, 0, "Closed late result")] });
  assert.doesNotMatch(view.container.textContent, /Closed late result/u);
  await view.update({ isVisible: true });
  assert.equal(first.requests.length, 2);
  await view.update({ ownerKey: "account-a:session-two" });
  assert.equal(first.requests.length, 3, "A new session reads afresh even with the same agent, provider object and display scope");
  await resolvePage(first.requests[1], { items: [artifact(parentA, 1, "Prior session late result")] });
  assert.doesNotMatch(view.container.textContent, /Prior session late result/u);
  await view.update({ ownerKey: "account-b:session-one", provider: second.provider });
  assert.equal(second.requests.length, 1);
  await resolvePage(first.requests[2], { items: [artifact(parentA, 2, "Prior account late result")] });
  assert.doesNotMatch(view.container.textContent, /Prior account late result/u);
  await resolvePage(second.requests[0], { items: [artifact(parentA, 3, "Current account output")], nextCursor: "older:%b" });
  assert.match(view.container.textContent, /Current account output/u);
  await click(pagination(view.container));
  assert.equal(second.requests[1].cursor, "older:%b");
  await view.update({ agentId: parentB });
  assert.equal(second.requests.length, 3);
  await resolvePage(second.requests[1], { items: [artifact(parentA, 4, "Prior parent late result")] });
  assert.doesNotMatch(view.container.textContent, /Prior parent late result|Current account output/u);
  await resolvePage(second.requests[2], { items: [artifact(parentB, 5, "Current parent output")] });
  assert.deepEqual(listRows(view.container, "Conversation outputs").map(row => row.title), ["Current parent output"]);
});

function productionPortSession(frames) {
  const listeners = new Map();
  const port = { postMessage: frame => frames.push(frame), start() {}, close() {},
    addEventListener: (type, listener) => listeners.set(type, listener) };
  const client = createCoordinatorClient({ claim: consumer => ({ request: () => consumer.onPort(port), release() {} }) });
  assert.ok(client);
  return { ready: client.ready, handleMessage: frame => listeners.get("message")({ data: frame }), dispose: () => client.dispose(),
    source: { getSubagents: (args, options) => client.call("getSubagents", args, options),
      subscribe: families => {
        const disposers = Object.entries(families).map(([family, listener]) => client.subscribe(family, listener));
        return () => disposers.forEach(dispose => dispose());
      },
      subscribeTransportState: listener => client.subscribeTransport(listener) } };
}

for (const clientKind of ["raw", "production"]) test(`${clientKind}-port roster failures remain honest in both views and retries retain only the current parent owner`, async t => {
  browser.localStorage.clear();
  const frames = [], polls = new Map(), openedChildren = [];
  const session = clientKind === "raw"
    ? createRawPortCoordinatorSession({ post: frame => frames.push(frame), close() {} })
    : productionPortSession(frames);
  session.handleMessage({ kind: "lifecycle", phase: "ready", protocolVersion: COORDINATOR_PROTOCOL_VERSION });
  await session.ready;
  const events = { subscribe: (family, listener) => session.source.subscribe({ [family]: listener }),
    subscribeTransportState: listener => session.source.subscribeTransportState(listener) };
  const scheduler = { setInterval(callback, intervalMs) { const handle = {}; polls.set(handle, { callback, intervalMs }); return handle; },
    clearInterval(handle) { polls.delete(handle); } };
  const roster = createSubagentRosterProvider({ accountKey: "account-a", coordinator: session.source, events, scheduler });
  const outline = createConversationOutlineProvider({ accountKey: "account-a", coordinator: session.source, events, scheduler });
  t.after(async () => { await act(async () => { roster.dispose(); outline.dispose(); session.dispose(); }); assert.equal(polls.size, 0); });
  const parent = "parent:%raw/roster", childA = "child:%raw/alpha", childB = "child:%raw/beta";
  const child = (subagentId, title) => ({ subagentId, title, subagentType: "actual-roster", status: "done" });
  const view = await mount(t, RosterViews, { ownerKey: "account-a:session-one", parentAgentId: parent,
    rosterProvider: roster, outlineProvider: outline, onOpenSubagent: id => openedChildren.push(id) });
  const summary = () => view.container.querySelector("[data-summary-view]");
  const side = () => view.container.querySelector("[data-side-view]");
  const requests = () => frames.filter(frame => frame.kind === "request");
  const lastRequest = () => requests().at(-1);
  const reply = (request, outcome) => act(async () => {
    assert.ok(request); session.handleMessage({ kind: "reply", requestId: request.requestId, outcome });
  });
  const fail = (request, code, message) => reply(request, { status: "failed", failure: { code, message } });
  const summaryFeedback = () => summary().querySelector(".cw-conversation-summary__feedback");
  const sideFeedback = () => side().querySelector(".praxa-subagent-panel__feedback");
  const summaryRows = () => listRows(summary(), "Reported subagents");
  const sideRows = () => [...side().querySelectorAll("button[data-subagent-id]")];
  const parentRequestsOnly = () => {
    assert.ok(requests().every(request => request.method === "getSubagents" && request.args.id === parent), "Opening or retrying either roster never reads a child transcript");
    assert.deepEqual(openedChildren, []);
  };

  assert.equal(requests().length, 1, "Summary and side panel share the same retained roster flight");
  parentRequestsOnly();
  let releasePolling;
  await act(async () => { releasePolling = roster.retain(parent, { pollIntervalMs: 2000 }); });
  t.after(() => releasePolling());
  assert.equal(polls.size, 1);
  const priorPoll = [...polls.values()][0].callback;
  await fail(lastRequest(), COORDINATOR_CAPABILITY_UNAVAILABLE, "This host does not expose subagents.");
  const unavailable = roster.snapshotsFor(parent).get();
  if (clientKind === "raw") {
    assert.ok(unavailable.error instanceof SourceFailure);
    assert.equal(unavailable.error.failure.code, SOURCE_CAPABILITY_UNAVAILABLE);
    assert.equal(unavailable.error.failure.retry, null);
  } else {
    assert.ok(unavailable.error instanceof CoordinatorCallError);
    assert.equal(unavailable.error.code, COORDINATOR_CAPABILITY_UNAVAILABLE);
  }
  assert.equal(isCapabilityUnavailableFailure(unavailable.error), true, "Both actual client envelopes retain the explicit capability classification");
  assert.ok(section(summary(), "Subagents"), "Failure cannot masquerade as a successfully empty hidden summary section");
  for (const feedback of [summaryFeedback(), sideFeedback()]) {
    assert.ok(feedback);
    assert.match(feedback.textContent, /Subagents aren’t available for this chat\./u);
    assert.equal(feedback.querySelector("button"), null, "An unsupported capability offers no futile retry");
  }
  assert.doesNotMatch(view.container.textContent, /No active subagents|No subagents yet/u);
  assert.equal(requests().length, 1);
  assert.equal(polls.size, 0, "An unsupported capability stops its automatic polling");
  await act(async () => { priorPoll(); await roster.refresh(parent); });
  await view.update({ isVisible: false });
  await view.update({ isVisible: true });
  assert.equal(requests().length, 1, "An old poll, refresh, or reopened view cannot retry the same unsupported contract");
  assert.equal(polls.size, 0);

  await act(async () => session.handleMessage({ kind: "event", family: "subagents",
    payload: { parentAgentId: parent, subagents: [child(childA, "Alpha finding")] } }));
  assert.equal(polls.size, 1, "A real roster update restores the retained polling contract");
  assert.equal(summaryFeedback(), null);
  assert.equal(sideFeedback(), null);
  const originalSummaryRow = summaryRows()[0], originalSideRow = sideRows()[0];
  assert.equal(originalSummaryRow.title, "Alpha finding · actual-roster");
  assert.equal(originalSideRow.dataset.subagentId, childA);
  await act(async () => { void roster.refresh(parent).catch(() => {}); });
  await fail(lastRequest(), "temporarily-unavailable", "The roster read failed.");
  for (const feedback of [summaryFeedback(), sideFeedback()]) assert.match(feedback.textContent, /Showing the last reported roster\./u);
  assert.equal(summaryRows()[0], originalSummaryRow);
  assert.equal(sideRows()[0], originalSideRow);
  const summaryRetry = summaryFeedback().querySelector("button"), panelRetry = sideFeedback().querySelector("button");
  const beforeRetry = requests().length;
  await act(async () => { summaryRetry.click(); summaryRetry.click(); panelRetry.click(); });
  assert.equal(requests().length, beforeRetry + 1, "Both retry controls share one scoped flight");
  assert.equal(summaryFeedback().querySelector("button"), summaryRetry);
  assert.equal(sideFeedback().querySelector("button"), panelRetry);
  for (const retry of [summaryRetry, panelRetry]) {
    assert.ok(retry.isConnected); assert.equal(retry.disabled, true); assert.equal(retry.getAttribute("aria-busy"), "true");
    assert.equal(retry.textContent, "Loading…");
  }
  assert.equal(summaryRows()[0], originalSummaryRow);
  assert.equal(sideRows()[0], originalSideRow);
  await reply(lastRequest(), { status: "ok", value: [child(childA, "Alpha finding"), child(childB, "Beta finding")] });
  assert.equal(summaryFeedback(), null);
  assert.equal(sideFeedback(), null);
  assert.equal(summaryRows()[0], originalSummaryRow);
  assert.equal(sideRows()[0], originalSideRow);

  await act(async () => { void roster.refresh(parent).catch(() => {}); });
  await fail(lastRequest(), "temporarily-unavailable", "The earlier account failed.");
  const oldRetry = summaryFeedback().querySelector("button");
  await click(oldRetry);
  const staleRequest = lastRequest();
  await act(async () => {
    roster.setAccount("account-b"); outline.setAccount("account-b");
    await view.update({ ownerKey: "account-b:session-one" });
  });
  const currentRequest = lastRequest();
  assert.notEqual(currentRequest.requestId, staleRequest.requestId);
  assert.ok(frames.some(frame => frame.kind === "cancel" && frame.requestId === staleRequest.requestId));
  assert.equal(oldRetry.isConnected, false);
  assert.equal(summaryRows().length, 0);
  assert.equal(sideRows().length, 0);
  await fail(staleRequest, COORDINATOR_CAPABILITY_UNAVAILABLE, "The earlier account is unsupported.");
  assert.doesNotMatch(view.container.textContent, /Alpha finding|Beta finding|Showing the last reported roster|Subagents aren’t available/u);
  assert.equal(roster.snapshotsFor(parent).get().error, null);
  await reply(currentRequest, { status: "ok", value: [] });
  const empty = roster.snapshotsFor(parent).get();
  assert.equal(empty.status, "ready"); assert.equal(empty.hasSnapshot, true); assert.equal(empty.error, null);
  assert.equal(section(summary(), "Subagents"), null, "Only authoritative empty success hides the empty summary section");
  assert.match(side().textContent, /No active subagents/u);
  parentRequestsOnly();
});

test("outline inspector recovery retains streamed work and fences pending and replaced read owners", async t => {
  browser.localStorage.clear();
  const requests = [], listeners = new Set(), polls = new Map();
  const provider = createConversationOutlineProvider({ accountKey: "inspector-account-a",
    coordinator: { getConversationOutline(args, options) {
      const request = { ...deferred(), id: args.id, signal: options?.signal }; requests.push(request); return request.promise;
    } },
    events: { subscribe(family, listener) { assert.equal(family, "outline"); listeners.add(listener); return () => listeners.delete(listener); },
      subscribeTransportState() { return () => {}; } },
    scheduler: { setInterval(callback, intervalMs) { const handle = {}; polls.set(handle, { callback, intervalMs }); return handle; },
      clearInterval(handle) { polls.delete(handle); } },
  });
  t.after(() => { provider.dispose(); assert.equal(polls.size, 0); });
  const parent = "desktop-parent:%one", child = "desktop-child:%selected", computerOpens = [];
  const view = await mount(t, ConversationOutlinePanel, { agentId: parent, agentName: "Parent", isAgentRunning: true,
    provider, presentation: "embedded", subagents: [{ subagentId: child, title: "Child task", subagentType: "Actual child", status: "running" }],
    onOpenConnectionComputer: () => computerOpens.push("current-computer") });
  const parentNative = { nativeAgentId: "native-parent", nativeSubmissionId: "native-parent-current" };
  const parentThinking = { kind: "thinking", id: "parent-reasoning", text: "# Parent reasoning retained", isStreaming: true, ...parentNative };
  const foreignThinking = { ...parentThinking, id: "foreign-reasoning", text: "# Earlier reasoning", nativeSubmissionId: "native-parent-earlier" };
  const parentEntries = [{ kind: "user", id: "parent-prompt", text: "Current parent task", ...parentNative }, parentThinking, foreignThinking];
  await resolvePage(requests[0], parentEntries);
  const parentReasoning = () => [...view.container.querySelectorAll('.sand-outline-item[data-kind="thinking"]')]
    .find(item => item.querySelector(".sand-outline-item__preview")?.title === "Parent reasoning retained");
  const retainedParentRow = parentReasoning();
  const emitParent = items => act(async () => { for (const listener of listeners) listener({ type: "snapshot", agentId: parent, items }); });
  await view.update({ isAgentRunning: false, isHostReachable: false });
  assert.equal(requests.length, 1, "A known unreachable reader cannot start another history read before its provider transport event arrives");
  assert.equal(polls.size, 0);
  assert.equal(parentReasoning(), retainedParentRow, "Losing reachability and busy state preserves the reasoning reader");
  assert.equal(parentReasoning().querySelector(".sand-outline-item__label").title, "Thinking");
  assert.ok(parentReasoning().querySelector(".praxa-thinking-orb"), "An explicit unfinished stream keeps its paused orb without a busy roster bit");
  const earlierReasoning = [...view.container.querySelectorAll('.sand-outline-item[data-kind="thinking"]')]
    .find(item => item.querySelector(".sand-outline-item__preview")?.title === "Earlier reasoning");
  assert.equal(earlierReasoning.querySelector(".sand-outline-item__label").title, "Thought", "A different native submission cannot acquire the current reader's paused state");
  const parentWarning = { kind: "assistant-text", id: "parent-connection", text: "Private connection detail", ...parentNative,
    connectionFailure: { kind: "chat-connection", state: "unavailable", reason: "connection", agentId: parentNative.nativeAgentId } };
  // Reacquire observation before delivering new native evidence; an offline
  // reader retains its cache but does not subscribe to fresh source events.
  await view.update({ isHostReachable: true });
  assert.deepEqual(requests.map(request => request.id), [parent, parent], "Restoring availability reacquires the exact parent observation");
  await resolvePage(requests[1], [...parentEntries, parentWarning]);
  assert.equal(parentReasoning(), retainedParentRow);
  assert.equal(parentReasoning().querySelector(".sand-outline-item__label").title, "Thinking");
  await emitParent([...parentEntries, parentWarning, { kind: "assistant-text", id: "late-earlier-receipt", text: "Earlier turn stopped", outcome: "aborted", ...parentNative, nativeSubmissionId: "native-parent-earlier" }]);
  assert.equal(parentReasoning().querySelector(".sand-outline-item__label").title, "Thinking", "A receipt from another native turn cannot settle retained current reasoning");
  await emitParent([parentEntries[0], { ...parentThinking, durationMs: 0 }, parentWarning]);
  assert.equal(parentReasoning().querySelector(".sand-outline-item__label").title, "Thought for 0s", "A reported zero duration is real settlement even if a stale stream bit remains");
  await emitParent([parentEntries[0], { ...parentThinking, isStreaming: false }, parentWarning]);
  assert.equal(parentReasoning().querySelector(".sand-outline-item__label").title, "Thought");
  await emitParent([...parentEntries, parentWarning, { kind: "assistant-text", id: "parent-terminal", text: "Current turn stopped", outcome: "aborted", ...parentNative }]);
  assert.equal(parentReasoning().querySelector(".sand-outline-item__label").title, "Thought");
  assert.equal(parentReasoning().querySelector(".praxa-thinking-orb"), null, "An exact native receipt settles the retained thinking indicator");
  await view.update({ isAgentRunning: true });
  assert.equal(requests.length, 2, "A busy update cannot retry an unavailable native read automatically");
  await emitParent([]);
  const childTab = [...view.container.querySelectorAll('[role="tab"]')].find(tab => tab.textContent.includes("Child task"));
  await click(childTab);
  assert.deepEqual(requests.map(request => request.id), [parent, parent, child]);
  const childRead = requests.at(-1);
  const native = (nativeAgentId, nativeSubmissionId) => ({ nativeAgentId, nativeSubmissionId });
  const a = native("native-healthy", "native-current"), b = native("native-observed", "native-observed-turn"), old = native("native-old", "native-stopped-turn");
  const thinkingA = { kind: "thinking", id: "reasoning-a", text: "# Healthy reasoning", isStreaming: true, ...a };
  const thinkingB = { kind: "thinking", id: "reasoning-b", text: "# Retained observed reasoning", isStreaming: true, ...b };
  const toolA = { kind: "tool-call", id: "tool-a", name: "HealthyReadToolCall", status: "pending", summary: "Healthy invocation retained", ...a };
  const toolB = { kind: "tool-call", id: "tool-b", name: "ObservedReadToolCall", status: "pending", summary: "Observed invocation retained", ...b };
  const approval = { kind: "tool-call", id: "actual-approval", name: "ApprovalToolCall", status: "done", summary: "Waiting for approval.", ...b };
  const stoppedTool = { kind: "tool-call", id: "actual-stopped-tool", name: "StoppedReadToolCall", status: "pending", summary: "Earlier invocation stopped", ...old };
  const received = [{ kind: "user", id: "actual-prompt", text: "Actual child task", ...a }, thinkingA, thinkingB, toolA, toolB,
    { kind: "tool-call", id: "unknown-owner", name: "UnknownReadToolCall", status: "pending", summary: "Unknown invocation retained" },
    approval, stoppedTool, { kind: "assistant-text", id: "actual-stopped", text: "Runtime stopped this turn.", outcome: "aborted", ...old }];
  const warning = { kind: "assistant-text", id: "observed-connection", text: "Unsafe provider details must never render", outcome: "failed", ...b,
    connectionFailure: { kind: "chat-connection", state: "unavailable", reason: "computer", agentId: b.nativeAgentId } };
  const activity = conversationOutlineActivity([...received, warning], true, false);
  assert.equal(activity.currentTerminalOutcome, null);
  assert.equal(activity.terminalOutcomeByItem.get(thinkingB), undefined, "An observation marker wins over a conflicting outcome field");
  assert.equal(activity.terminalOutcomeByItem.get(stoppedTool), "aborted", "An actual native receipt keeps its exact settlement owner");
  assert.equal(activity.activity.phase, "approval", "A read warning cannot settle a real pending approval");
  await resolvePage(childRead, [...received, warning]);
  const emit = items => act(async () => { for (const listener of listeners) listener({ type: "snapshot", agentId: child, items }); });
  const notice = () => view.container.querySelector(".sand-chat-connection-notice");
  const row = title => [...view.container.querySelectorAll(".sand-outline-item")].find(item => item.querySelector(".sand-outline-item__preview")?.title === title);
  const activeTool = title => row(title)?.querySelector('.sand-outline-item__icon[data-active="true"]') != null;
  const thinkingLabel = title => row(title)?.querySelector(".sand-outline-item__label")?.title;
  const refresh = view.container.querySelector('button[aria-label="Refresh conversation activity"]');
  const recoveryButton = text => [...(notice()?.querySelectorAll("button") ?? [])].find(button => button.textContent === text);
  const healthyToggle = row("Healthy invocation retained").querySelector("button[aria-expanded]");
  assert.equal(activeTool("Healthy invocation retained"), true, "The known healthy sibling keeps its actual live invocation");
  assert.equal(activeTool("Observed invocation retained"), false);
  assert.equal(activeTool("Unknown invocation retained"), false, "Missing native ownership pauses conservatively");
  assert.equal(thinkingLabel("Retained observed reasoning"), "Thinking");
  assert.equal(row("Waiting for approval.").dataset.activity, "approval");
  assert.equal(row("Earlier invocation stopped").dataset.activity, "stopped");
  assert.equal(healthyToggle.getAttribute("aria-expanded"), "true");
  assert.doesNotMatch(view.container.textContent, /Unsafe provider details|Response failed/u);
  await view.update({ subagents: [{ subagentId: child, title: "Child task", subagentType: "Actual child", status: "done" }] });
  assert.equal(thinkingLabel("Retained observed reasoning"), "Thought", "A real child lifecycle settlement cannot be treated as a missing busy flag");
  await view.update({ subagents: [{ subagentId: child, title: "Child task", subagentType: "Actual child", status: "running" }] });
  await click(recoveryButton("Computer details"));
  assert.deepEqual(computerOpens, ["current-computer"]);

  const externallyPendingRetry = recoveryButton("Retry"), beforeExternalRead = requests.length;
  await act(async () => { void provider.refresh(child).catch(() => {}); });
  assert.equal(requests.length, beforeExternalRead + 1);
  assert.equal(provider.snapshotsFor(child).get().items.find(item => item.id === warning.id).connectionFailure.retrying, undefined,
    "The retained typed observation is unchanged while a separate provider read is pending");
  assert.equal(recoveryButton("Retrying…"), externallyPendingRetry);
  assert.equal(externallyPendingRetry.disabled, true, "A refresh begun outside the notice still disables its exact Retry control");
  assert.equal(refresh.disabled, true);
  await rejectPage(requests.at(-1), new Error("Sensitive read failure text must never render"));
  assert.equal(provider.snapshotsFor(child).get().status, "error");
  assert.equal(view.container.querySelectorAll(".sand-chat-connection-notice").length, 1, "An untyped failed read reuses the visible typed recovery notice");
  assert.equal(view.container.querySelector(".sand-outline-feedback"), null);
  assert.equal(activeTool("Healthy invocation retained"), false, "Unknown read ownership masks healthy rows without fabricating a native agent");
  assert.equal(thinkingLabel("Healthy reasoning"), "Thinking");
  assert.equal(healthyToggle.getAttribute("aria-expanded"), "true", "A failed read keeps the native live disclosure owner");
  await click(healthyToggle);
  assert.equal(healthyToggle.getAttribute("aria-expanded"), "false");
  const retry = recoveryButton("Retry"), beforeRetry = requests.length;
  await act(async () => { retry.focus(); retry.click(); retry.click(); });
  assert.equal(requests.length, beforeRetry + 1);
  assert.equal(requests.at(-1).id, child, "Retry observes the exact selected desktop address, not its native agent ID");
  assert.equal(recoveryButton("Retrying…"), retry);
  assert.equal(browser.document.activeElement, retry);
  assert.equal(retry.disabled, true);
  assert.ok(provider.snapshotsFor(child).get().error, "Loading retains the actual failed read until current success");
  assert.equal(healthyToggle.getAttribute("aria-expanded"), "false");
  assert.equal(thinkingLabel("Retained observed reasoning"), "Thinking");
  assert.doesNotMatch(view.container.textContent, /Sensitive read failure text/u);

  await resolvePage(requests.at(-1), [...received, { ...warning, connectionFailure: { ...warning.connectionFailure, retrying: true } }]);
  assert.equal(provider.snapshotsFor(child).get().status, "ready", "A cached native retry can be ready while observation remains unavailable");
  assert.equal(recoveryButton("Retrying…"), retry);
  assert.equal(retry.disabled, true);
  assert.equal(refresh.disabled, true, "Refresh cannot reset a ready cached SDK retry");
  assert.match(refresh.textContent, /Refreshing…/u);
  assert.equal(activeTool("Healthy invocation retained"), true);
  assert.equal(activeTool("Observed invocation retained"), false);
  assert.equal(thinkingLabel("Retained observed reasoning"), "Thinking");
  const pendingRequestCount = requests.length;
  await act(async () => { refresh.click(); retry.click(); });
  assert.equal(requests.length, pendingRequestCount);
  await emit(received);
  assert.equal(notice(), null);
  assert.equal(refresh.disabled, false);
  assert.equal(healthyToggle.getAttribute("aria-expanded"), "false", "Manual collapse during recovery survives a real resumed stream");
  assert.equal(row("Waiting for approval.").dataset.activity, "approval");
  assert.equal(row("Earlier invocation stopped").dataset.activity, "stopped");

  await click(refresh);
  await rejectPage(requests.at(-1), new Error("Another sensitive read failure"));
  assert.equal(view.container.querySelectorAll(".sand-chat-connection-notice").length, 1, "An untyped error without a marker creates exactly one safe fallback notice");
  assert.match(notice().textContent, /Couldn't load messages/u);
  assert.doesNotMatch(view.container.textContent, /Another sensitive read failure/u);
  await emit([...received, warning]);
  await click(recoveryButton("Retry"));
  const priorRead = requests.at(-1), staleRetry = recoveryButton("Retrying…"), staleComputer = recoveryButton("Computer details"), priorCount = requests.length;
  await act(async () => { provider.setAccount("inspector-account-b"); staleComputer.click(); staleRetry.click(); });
  assert.equal(priorRead.signal.aborted, true);
  assert.equal(requests.length, priorCount, "An account change fences old connected controls before their render is replaced");
  assert.deepEqual(computerOpens, ["current-computer"]);
  await view.dispose();
  await resolvePage(priorRead, [{ kind: "assistant-text", id: "late-prior-owner", text: "Prior account must stay invisible" }]);
  assert.deepEqual(provider.snapshotsFor(child).get().items, []);
  assert.equal(view.container.textContent, "");
});

test("summary completed-section automation waits thirty seconds and respects saved expansion and manual ownership", async t => {
  browser.localStorage.clear();
  const nativeSetTimeout = browser.setTimeout.bind(browser), nativeClearTimeout = browser.clearTimeout.bind(browser);
  const timers = new Map();
  let now = 0, nextTimer = 900_000;
  browser.setTimeout = (callback, delay, ...args) => {
    if (delay !== 30_000) return nativeSetTimeout(callback, delay, ...args);
    const handle = ++nextTimer; timers.set(handle, { at: now + delay, callback: () => callback(...args) }); return handle;
  };
  browser.clearTimeout = handle => { if (!timers.delete(handle)) nativeClearTimeout(handle); };
  const advance = milliseconds => {
    now += milliseconds;
    for (const [handle, timer] of [...timers]) if (timer.at <= now) { timers.delete(handle); timer.callback(); }
  };
  const parent = "parent:%timer/saved", childId = "child:%timer/exact", opened = [];
  const savedKey = "praxa:conversation-summary:unavailable:" + encodeURIComponent(parent) + ":subagents";
  browser.localStorage.setItem(savedKey, "true");
  const child = status => ({ subagentId: childId, title: "Completed finding", subagentType: "timer-test", status });
  let view;
  try {
    view = await mount(t, ConversationSummaryPanel, summaryProps({ ownerKey: "timer-owner", agentId: parent,
      subagents: [child("done")], onOpenSubagent: id => opened.push(id) }));
    const header = () => section(view.container, "Subagents").querySelector(".cw-conversation-summary__section-toggle");
    const expanded = () => header().getAttribute("aria-expanded");
    assert.equal(expanded(), "true", "Completed rows begin with the saved expanded state");
    assert.equal(timers.size, 1);
    await act(async () => advance(29_999));
    assert.equal(expanded(), "true");
    await act(async () => advance(1));
    assert.equal(expanded(), "false");
    assert.equal(browser.localStorage.getItem(savedKey), "true", "Automation never overwrites manual expansion");
    await view.update({ subagents: [child("running")] });
    assert.equal(expanded(), "true", "Working again clears the automatic collapse and restores saved expansion");
    await view.update({ subagents: [child("done")] });
    await act(async () => advance(30_000));
    assert.equal(expanded(), "false");
    await click(header());
    assert.equal(expanded(), "true", "Clicking the automatically collapsed section reopens it");
    await view.update({ subagents: [child("running")] });
    await view.update({ subagents: [child("done")] });
    await act(async () => advance(60_000));
    assert.equal(expanded(), "true", "That section interaction cancels future automatic collapse");
    assert.equal(timers.size, 0);

    await view.update({ agentId: "parent:%timer/manual", subagents: [child("done")] });
    assert.equal(timers.size, 1);
    await click(header());
    assert.equal(expanded(), "false");
    assert.equal(timers.size, 0, "Manual toggling cancels the pending automatic timer");
    await view.update({ subagents: [child("running")] });
    assert.equal(expanded(), "false", "Activity cannot override a manually saved collapse");
    await view.update({ subagents: [child("done")] });
    await act(async () => advance(60_000));
    assert.equal(expanded(), "false");
    await click(header());
    assert.equal(expanded(), "true");

    await view.update({ agentId: "parent:%timer/row", subagents: [child("done")] });
    assert.equal(timers.size, 1);
    await click(listRows(view.container, "Reported subagents")[0]);
    assert.deepEqual(opened, [childId], "A real row keeps its exact child callback while canceling automation");
    assert.equal(timers.size, 0);
    await act(async () => advance(60_000));
    assert.equal(expanded(), "true");

    await view.dispose();
    view = await mount(t, ConversationSummaryPanel, summaryProps({ ownerKey: "timer-owner", agentId: "parent:%timer/row",
      subagents: [child("done")], onOpenSubagent: id => opened.push(id) }));
    assert.equal(expanded(), "true");
    assert.equal(timers.size, 0, "Reopening the same popup owner preserves its canceled automation");
    await act(async () => advance(60_000));
    assert.equal(expanded(), "true");
    await view.update({ ownerKey: "timer-owner:new-session" });
    assert.equal(timers.size, 1, "A new account/session owner starts fresh pending automation");
    assert.equal(expanded(), "true");
    await act(async () => advance(29_999));
    assert.equal(expanded(), "true");
    await act(async () => advance(1));
    assert.equal(expanded(), "false");
  } finally {
    await view?.dispose();
    browser.setTimeout = nativeSetTimeout; browser.clearTimeout = nativeClearTimeout;
  }
});

test("summary image previews read only intersecting current output owners and fence disabled or replaced rows", async t => {
  browser.localStorage.clear();
  const previousObserver = Object.getOwnPropertyDescriptor(globalThis, "IntersectionObserver");
  const previousWindowObserver = Object.getOwnPropertyDescriptor(browser, "IntersectionObserver");
  const imagePrototype = browser.HTMLImageElement.prototype;
  const previousImageDispatch = Object.getOwnPropertyDescriptor(imagePrototype, "dispatchEvent");
  const dispatchImageEvent = imagePrototype.dispatchEvent;
  const queuedImageEvents = new Map();
  const observers = [], requests = [], opened = [];
  class Observer {
    targets = new Set();
    constructor(callback) { this.callback = callback; observers.push(this); }
    observe(target) { this.targets.add(target); }
    unobserve(target) { this.targets.delete(target); }
    disconnect() { this.targets.clear(); }
    intersect(target, visible = true) { this.callback([{ target, isIntersecting: visible }], this); }
  }
  Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, writable: true, value: Observer });
  Object.defineProperty(browser, "IntersectionObserver", { configurable: true, writable: true, value: Observer });
  // HappyDOM synchronously loads inline data images despite lazy/async. Hold
  // initial dispatch only; native replay recursively dispatches each event phase.
  Object.defineProperty(imagePrototype, "dispatchEvent", { configurable: true, writable: true, value(event) {
    if (event.eventPhase === 0 && (event.type === "load" || event.type === "error")) {
      const queued = queuedImageEvents.get(this) ?? []; queued.push(event); queuedImageEvents.set(this, queued);
      return true;
    }
    return dispatchImageEvent.call(this, event);
  } });
  const parent = "parent:%summary/images";
  const image = (index, name) => ({ ...artifact(parent, index, name), path: "/workspace/image-" + index + ".png", mimeType: "image/png", modifiedAt: 1 });
  let current = image(0, "Current image.png");
  const second = image(1, "Second image.png"), seventh = image(6, "Seventh image.png");
  const otherFiles = [
    artifact(parent, 2, "Notes.txt"),
    { ...artifact(parent, 3, "Report.pdf"), path: "/workspace/report.pdf", mimeType: "application/pdf" },
    { ...artifact(parent, 4, "Clip.mp4"), path: "/workspace/clip.mp4", mimeType: "video/mp4" },
    { ...artifact(parent, 5, "Audio.mp3"), path: "/workspace/audio.mp3", mimeType: "audio/mpeg" },
  ];
  const outputs = () => [current, second, ...otherFiles, seventh];
  const resolveMedia = value => {
    const request = { artifact: value, ...deferred() }; requests.push(request); return request.promise;
  };
  const media = label => ({ kind: "image", width: 1, height: 1,
    dataUrl: "data:image/svg+xml;base64," + Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><title>${label}</title><path fill="black" d="M0 0h1v1H0z"/></svg>`).toString("base64") });
  let view;
  try {
    view = await mount(t, ConversationSummaryPanel, summaryProps({ ownerKey: "image-account-a:session-one", agentId: parent,
      artifacts: outputs(), onResolveArtifactMedia: resolveMedia, onOpenArtifact: value => opened.push(value) }));
    const rows = () => listRows(view.container, "Conversation outputs");
    const rowFor = value => { const row = rows().find(node => node.title === value.name); assert.ok(row); return row; };
    const observationFor = value => {
      const row = rowFor(value);
      const matches = observers.flatMap(observer => [...observer.targets].filter(target => row.contains(target)).map(target => ({ observer, target })));
      assert.equal(matches.length, 1, "A current image owns one visibility observer");
      return matches[0];
    };
    const intersect = observation => act(async () => observation.observer.intersect(observation.target));
    const paintedSources = () => rows().flatMap(row => [...row.querySelectorAll("img")].map(node => node.getAttribute("src")));
    const previewFor = value => { const preview = rowFor(value).querySelector(".cw-artifact-thumbnail"); assert.ok(preview); return preview; };
    const outputToggle = () => section(view.container, "Outputs").querySelector(".cw-conversation-summary__section-toggle");
    const loadEvent = node => act(async () => {
      const queued = queuedImageEvents.get(node), index = queued?.findIndex(event => event.type === "load") ?? -1;
      assert.ok(index >= 0, "The inline image's native decoder completion is held until explicitly delivered");
      dispatchImageEvent.call(node, queued.splice(index, 1)[0]);
    });
    const oldImageEvents = node => act(async () => {
      const queued = queuedImageEvents.get(node), index = queued?.findIndex(event => event.type === "load") ?? -1;
      dispatchImageEvent.call(node, index < 0 ? new browser.Event("load") : queued.splice(index, 1)[0]);
      dispatchImageEvent.call(node, new browser.Event("error"));
    });

    assert.equal(rows().length, 6);
    assert.equal(requests.length, 0, "Opening Outputs does not read offscreen images");
    assert.equal(observers.filter(observer => observer.targets.size > 0).length, 2, "Non-image outputs and unrevealed rows never observe or resolve media");
    const offscreen = observationFor(current);
    await act(async () => offscreen.observer.intersect(offscreen.target, false));
    assert.equal(requests.length, 0);

    for (const gate of [
      { name: "hidden summary", disable: () => view.update({ isVisible: false }), enable: () => view.update({ isVisible: true }) },
      { name: "collapsed Outputs", disable: () => click(outputToggle()), enable: () => click(outputToggle()) },
      { name: "disconnected host", disable: () => view.update({ isHostReachable: false }), enable: () => view.update({ isHostReachable: true }) },
    ]) {
      const loading = observationFor(current), idle = observationFor(second), before = requests.length;
      await intersect(loading);
      assert.equal(requests.length, before + 1);
      assert.equal(requests.at(-1).artifact, current, "The resolver receives the exact displayed artifact");
      const pending = requests.at(-1), blocked = media(gate.name);
      await gate.disable();
      assert.equal(loading.observer.targets.size, 0);
      assert.equal(idle.observer.targets.size, 0);
      await act(async () => {
        // Deliver callbacks already queued before disconnect, including a never-read row.
        idle.observer.intersect(idle.target); loading.observer.intersect(loading.target);
        pending.resolve(blocked); await pending.promise;
      });
      assert.equal(requests.length, before + 1, gate.name + " cannot start a read from an old intersection callback");
      assert.ok(!paintedSources().includes(blocked.dataUrl), gate.name + " cannot publish a delayed read");
      await gate.enable();
      await intersect(idle);
      assert.equal(requests.length, before + 1, "Reopening cannot revive an earlier row's observer");
      observationFor(current); observationFor(second);
    }

    const idleMetadataObservation = observationFor(current), beforeMetadata = requests.length;
    current = { ...current, reference: "project-file:first-revision", modifiedAt: 2 };
    await view.update({ artifacts: outputs() });
    await intersect(idleMetadataObservation);
    assert.equal(requests.length, beforeMetadata, "An intersection queued for old metadata cannot start a replacement read");
    await intersect(observationFor(current));
    const priorMetadataRead = requests.at(-1), priorMetadata = current;
    current = { ...current, path: "/workspace/revised-image.png", reference: "project-file:revised-image", size: 128, modifiedAt: 3 };
    await view.update({ artifacts: outputs() });
    const metadataLate = media("old metadata");
    await resolvePage(priorMetadataRead, metadataLate);
    assert.equal(priorMetadataRead.artifact, priorMetadata);
    assert.ok(!paintedSources().includes(metadataLate.dataUrl), "Same-ID metadata replacement fences the earlier file read");
    const beforeRevisedRead = requests.length;
    await intersect(observationFor(current));
    assert.equal(requests.length, beforeRevisedRead + 1);
    assert.equal(requests.at(-1).artifact, current);
    const sameSource = media("current actual image");
    await resolvePage(requests.at(-1), sameSource);
    const oldMetadataImage = rowFor(current).querySelector("img");
    assert.ok(oldMetadataImage); assert.equal(previewFor(current).getAttribute("aria-busy"), "true", "Resolved bytes wait for their own image load");
    current = { ...current, entryId: parent + ":new-message", timestampMs: current.timestampMs + 1, modifiedAt: 4 };
    await view.update({ artifacts: outputs() });
    await intersect(observationFor(current));
    await resolvePage(requests.at(-1), sameSource);
    const metadataImage = rowFor(current).querySelector("img");
    assert.ok(metadataImage); assert.equal(previewFor(current).getAttribute("aria-busy"), "true");
    await oldImageEvents(oldMetadataImage);
    assert.equal(rowFor(current).querySelector("img"), metadataImage);
    assert.equal(previewFor(current).getAttribute("aria-busy"), "true", "Old load or error events cannot settle the replacement even when its data URL is identical");
    await loadEvent(metadataImage);
    assert.equal(previewFor(current).hasAttribute("aria-busy"), false);

    await click(pagination(view.container));
    const idleOwnerObservation = observationFor(seventh), oldOwnerObservation = observationFor(second);
    await intersect(oldOwnerObservation);
    const priorOwnerRead = requests.at(-1), beforeOwner = requests.length;
    await view.update({ ownerKey: "image-account-b:session-two" });
    assert.equal(requests.length, beforeOwner, "A new account/session waits for its own intersection");
    const ownerLate = media("prior account session");
    await act(async () => {
      idleOwnerObservation.observer.intersect(idleOwnerObservation.target);
      oldOwnerObservation.observer.intersect(oldOwnerObservation.target);
      priorOwnerRead.resolve(ownerLate); await priorOwnerRead.promise;
    });
    assert.equal(requests.length, beforeOwner, "An old account's never-read row cannot start a read from its queued intersection");
    assert.ok(!paintedSources().includes(ownerLate.dataUrl));
    assert.ok(!paintedSources().includes(sameSource.dataUrl), "The old account's ready preview is not retained in the new owner");
    await intersect(observationFor(current));
    assert.equal(requests.at(-1).artifact, current);
    await resolvePage(requests.at(-1), sameSource);
    const ownerImage = rowFor(current).querySelector("img");
    assert.ok(ownerImage); assert.equal(previewFor(current).getAttribute("aria-busy"), "true");
    await oldImageEvents(metadataImage);
    assert.equal(rowFor(current).querySelector("img"), ownerImage);
    assert.equal(previewFor(current).getAttribute("aria-busy"), "true", "An old account's image events cannot settle the current owner");
    await loadEvent(ownerImage);
    assert.equal(previewFor(current).hasAttribute("aria-busy"), false);
    await click(rowFor(current));
    assert.equal(opened.length, 1);
    assert.equal(opened[0], current, "A loaded current image opens the exact current artifact");

    const beforeReveal = requests.length;
    assert.ok(!requests.some(request => request.artifact.id === seventh.id));
    await click(pagination(view.container));
    assert.equal(rows().length, 7);
    assert.equal(requests.length, beforeReveal, "Revealing another image still waits for its visibility");
    await intersect(observationFor(seventh));
    assert.equal(requests.length, beforeReveal + 1);
    assert.equal(requests.at(-1).artifact, seventh);
    await resolvePage(requests.at(-1), media("seventh actual image"));
    assert.ok(requests.every(request => [current.id, second.id, seventh.id].includes(request.artifact.id)), "No text, PDF, audio or video row resolves image media");
  } finally {
    try { await view?.dispose(); }
    finally {
      if (previousObserver) Object.defineProperty(globalThis, "IntersectionObserver", previousObserver);
      else delete globalThis.IntersectionObserver;
      if (previousWindowObserver) Object.defineProperty(browser, "IntersectionObserver", previousWindowObserver);
      else delete browser.IntersectionObserver;
      if (previousImageDispatch) Object.defineProperty(imagePrototype, "dispatchEvent", previousImageDispatch);
      else delete imagePrototype.dispatchEvent;
      queuedImageEvents.clear();
    }
    assert.ok(observers.every(observer => observer.targets.size === 0), "Every summary image observer is released");
  }
});
