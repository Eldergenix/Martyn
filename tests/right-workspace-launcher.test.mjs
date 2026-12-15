import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { MessageChannel } from "node:worker_threads";
import { build } from "esbuild";
import { Window } from "happy-dom";

test("page insights keep portal content and actions within the selected page and account", async t => {
  const browser = new Window({ url: "https://page-insights.test" });
  const channels = [];
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  const globals = new Map();
  for (const [name, value] of Object.entries({ window: browser, document: browser.document,
    Node: browser.Node, Element: browser.Element, HTMLElement: browser.HTMLElement,
    MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-page-insights-"));
  let mounted, act;
  t.after(async () => {
    if (mounted) await act(async () => mounted.unmount());
    await browser.happyDOM.close();
    for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    await rm(temporary, { recursive: true, force: true });
  });
  const output = path.join(temporary, "page-insights.mjs");
  await build({ stdin: { contents: `
    import { act, createElement as h, Fragment, useState } from "react";
    import { createRoot } from "react-dom/client";
    import { PageInsights, PageInsightsFrame, PageInsightsProvider } from "./frontend/src/production/codex-workspace/PageInsights";
    import { AgentPageInsights } from "./frontend/src/production/codex-workspace/AgentsPage";
    import OrgChartWorkspaceView from "./frontend/src/recovered/features/org-chart/workspace/view";
    export { getAgentActivity, isMidTurn } from "./frontend/src/recovered/features/org-chart/workspace/model";
    export { act };
    function Producer({ pageId, ownerKey, record, observed }) {
      const [count, setCount] = useState(0);
      return h(PageInsights, { pageId, title: pageId, status: "ready" },
        h("p", { "data-record": pageId }, record),
        h("button", { type: "button", "data-page-action": pageId, onClick() {
          observed.push({ ownerKey, pageId, record }); setCount(current => current + 1);
        } }, "Open " + pageId + " " + count));
    }
    function NetworkOwner({ ownerKey, agents, observed, rosterStatus, rosterError, isRetrying, onRetry }) {
      const [selectedAgentId, onSelectAgent] = useState(null);
      const onOpenAgent = agentId => observed.push({ ownerKey, pageId: "org-chart", agentId });
      return h(Fragment, null,
        h(OrgChartWorkspaceView, { params: {}, agents, selectedAgentId, onSelectAgent, onOpenAgent,
          rosterStatus, rosterError, isRetrying, onRetry }),
        h(AgentPageInsights, { pageId: "org-chart", agents, selectedAgentId, onSelectAgent, onOpenAgent,
          rosterStatus, rosterError }));
    }
    export function mount(observed) {
      const container = document.createElement("div"); document.body.append(container);
      const root = createRoot(container);
      let state = { ownerKey: "account:%a/one", pageId: "calendar", record: "A event" };
      const render = () => root.render(h(PageInsightsProvider, state,
        state.pageId === "org-chart"
          ? h(NetworkOwner, { ...state, observed })
          : h(Fragment, null, h(Producer, { ...state, pageId: "calendar", observed }),
              h(Producer, { ...state, pageId: "space", observed })), h(PageInsightsFrame)));
      render();
      return { container, update(patch) { state = { ...state, ...patch }; render(); },
        unmount() { root.unmount(); container.remove(); } };
    }
  `, resolveDir: process.cwd(), sourcefile: "page-insights-fixture.tsx", loader: "tsx" },
    outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", jsx: "automatic", loader: { ".css": "empty" } });
  const fixture = await import(pathToFileURL(output).href);
  act = fixture.act;
  const observed = [];
  await act(async () => { mounted = fixture.mount(observed); });
  const content = () => mounted.container.querySelector(".cw-page-insights");
  const action = () => content()?.querySelector("[data-page-action]");
  const update = patch => act(async () => mounted.update(patch));
  assert.equal(mounted.container.querySelectorAll(".cw-page-insights").length, 1, "Only the active page owns a portal");
  assert.equal(content().dataset.pageId, "calendar");
  const calendarAction = action();
  await act(async () => calendarAction.click());
  assert.deepEqual(observed, [{ ownerKey: "account:%a/one", pageId: "calendar", record: "A event" }]);
  await update({ record: "Updated event" });
  assert.ok(action() === calendarAction, "A page data update retains the same action owner");
  assert.equal(action().textContent, "Open calendar 1");
  await act(async () => action().click());
  assert.equal(observed.at(-1).record, "Updated event", "The visible action uses current page data");
  await update({ pageId: "space", record: "A file" });
  assert.equal(mounted.container.querySelectorAll(".cw-page-insights").length, 1);
  assert.equal(content().dataset.pageId, "space");
  assert.equal(calendarAction.isConnected, false);
  await act(async () => action().click());
  assert.deepEqual(observed.at(-1), { ownerKey: "account:%a/one", pageId: "space", record: "A file" });
  const oldAccountAction = action();
  await update({ ownerKey: "account:%b/two", record: "B file" });
  assert.equal(oldAccountAction.isConnected, false, "Account change releases the earlier portal and page-local actions");
  assert.equal(action().textContent, "Open space 0", "The new owner starts fresh page-local state");
  assert.doesNotMatch(content().textContent, /A file|A event|Updated event/);
  const callsBeforeOldClick = observed.length;
  await act(async () => oldAccountAction.click());
  assert.equal(observed.length, callsBeforeOldClick, "A removed earlier-account DOM action cannot dispatch through the current reader");
  await act(async () => action().click());
  assert.deepEqual(observed.at(-1), { ownerKey: "account:%b/two", pageId: "space", record: "B file" });
  await update({ ownerKey: null });
  assert.equal(content(), null);
  assert.match(mounted.container.textContent, /Sign in to view details/);
  await update({ ownerKey: "account:%b/two", pageId: null });
  assert.equal(content(), null);
  assert.match(mounted.container.textContent, /Open a page/);

  const agent = (id, name) => ({ id, name, isGroup: false, memberIds: [], conversationPartnerIds: [],
    awaitingUserResponse: null, isRunning: false, updatedAt: 1791388800000,
    description: `${name} details`, lastMessage: `${name} latest activity` });
  const alpha = agent("agent:%raw/one?scope=A", "Alpha");
  const beta = agent("agent:%raw/two?scope=A", "Beta");
  alpha.awaitingUserResponse = false;
  assert.equal(fixture.isMidTurn({ ...alpha, isRunning: true }), true, "A false native pending flag does not suppress live edge activity");
  assert.equal(fixture.getAgentActivity(alpha, () => false, () => true), "working");
  assert.equal(fixture.isMidTurn({ ...alpha, isRunning: true, awaitingUserResponse: { reason: "Waiting for your approval" } }), false);
  assert.equal(fixture.getAgentActivity({ ...alpha, awaitingUserResponse: true }, () => true, () => true), "waiting", "An actual pending request still takes priority over work");
  const retries = [];
  const networkView = () => mounted.container.querySelector(".sand-org-chart");
  await update({ ownerKey: "account:%a/one", pageId: "org-chart", agents: [], rosterStatus: "loading",
    onRetry() { retries.push("account:%a/one"); } });
  assert.match(networkView().querySelector('[role="status"]').textContent, /loading/i);
  assert.doesNotMatch(networkView().textContent, /0 agents|No agents yet/, "An unknown roster is not a verified empty roster");
  assert.equal(content().querySelector(".cw-page-insights__stats"), null, "Insights cannot report zero agents before the roster is known");
  await update({ rosterStatus: "ready" });
  assert.match(networkView().textContent, /0 agents/);
  assert.match(networkView().textContent, /No agents yet/, "A verified empty roster can show the genuine empty state");
  await update({ agents: [alpha, beta] });
  const graphNode = id => [...mounted.container.querySelectorAll(".sand-org-chart-network__node")].find(node => node.dataset.agentId === id);
  const insightsRow = name => [...content().querySelectorAll(".cw-page-insights__row")].find(row => row.querySelector(".cw-page-insights__row-title").textContent === name);
  const inspector = () => mounted.container.querySelector('[aria-label="Org chart details"]');
  const insightsOpen = () => [...content().querySelectorAll("button")].find(button => button.textContent === "Open conversation");
  const click = node => act(async () => node.click());
  const networkCallCount = observed.length;
  assert.equal(graphNode(alpha.id).dataset.phase, "idle");
  assert.equal(graphNode(alpha.id).querySelector("small"), null, "False pending flags cannot fabricate a waiting caption");
  assert.equal(inspector(), null);
  assert.equal(insightsOpen(), undefined, "An explicit null selection does not silently pick the first agent");
  const scene = mounted.container.querySelector(".sand-org-chart-network__scene");
  const network = mounted.container.querySelector(".sand-org-chart-network");
  const initialTransform = scene.style.transform;
  const wheel = new browser.WheelEvent("wheel", { deltaY: -120, bubbles: true, cancelable: true });
  await act(async () => network.dispatchEvent(wheel));
  assert.equal(wheel.defaultPrevented, true, "Blank viewport margins belong to graph zoom, including outside the scaled scene");
  assert.notEqual(scene.style.transform, initialTransform);
  assert.equal(inspector(), null);
  assert.equal(observed.length, networkCallCount, "Zoom never opens or selects an agent");
  await act(async () => network.dispatchEvent(new browser.MouseEvent("dblclick", { bubbles: true, cancelable: true })));
  assert.equal(scene.style.transform, initialTransform, "Double-clicking a blank viewport resets graph zoom");
  // HappyDOM has no native pointer capture. Model only capture ownership and
  // the completed click target; dispatch through the real bubbling handlers.
  let capturedPointerId = null;
  Object.assign(network, {
    setPointerCapture(id) { capturedPointerId = id; },
    hasPointerCapture(id) { return capturedPointerId === id; },
    releasePointerCapture(id) { if (capturedPointerId === id) capturedPointerId = null; },
  });
  const pointer = (target, type, pointerId, clientX = 0) => act(async () => target.dispatchEvent(new browser.PointerEvent(type, {
    pointerId, pointerType: "mouse", button: 0, clientX, bubbles: true, cancelable: true,
  })));
  await pointer(network, "pointerdown", 41);
  assert.equal(capturedPointerId, 41, "Blank canvas gestures still acquire capture");
  await pointer(network, "pointermove", 41, 12);
  await pointer(network, "pointerup", 41, 12);
  assert.equal(capturedPointerId, null);
  assert.equal(inspector(), null);
  assert.equal(observed.length, networkCallCount, "Panning never selects or opens an agent");
  const nodeLabel = graphNode(alpha.id).querySelector("strong");
  await pointer(nodeLabel, "pointerdown", 42);
  const completedTarget = capturedPointerId === 42 ? network : nodeLabel;
  await pointer(completedTarget, "pointerup", 42);
  await act(async () => completedTarget.dispatchEvent(new browser.MouseEvent("click", { button: 0, detail: 1, bubbles: true, cancelable: true })));
  assert.equal(graphNode(alpha.id).getAttribute("aria-pressed"), "true");
  assert.equal(insightsRow(alpha.name).getAttribute("aria-pressed"), "true");
  assert.equal(inspector().querySelector("h2").textContent, alpha.name);
  assert.match(content().textContent, /Alpha latest activity/);
  assert.equal(content().dataset.pageId, "org-chart");
  assert.equal(observed.length, networkCallCount, "Ordinary node selection keeps the network open");
  const selectedNode = graphNode(alpha.id), selectedInspector = inspector();
  await update({ rosterStatus: "error", rosterError: "Agent roster request failed" });
  assert.equal(graphNode(alpha.id), selectedNode, "A failed refresh retains the current graph");
  assert.equal(inspector(), selectedInspector, "A failed refresh retains the selected inspector");
  assert.match(networkView().querySelector('[role="alert"]').textContent, /Agent roster request failed/);
  const retry = () => [...networkView().querySelectorAll("button")].find(button => /retry|refresh/i.test(button.textContent));
  assert.ok(retry());
  await click(retry());
  assert.deepEqual(retries, ["account:%a/one"], "Retry calls the roster action separately from opening a chat");
  assert.equal(observed.length, networkCallCount);
  await update({ isRetrying: true });
  assert.equal(retry().disabled, true);
  await click(retry());
  assert.deepEqual(retries, ["account:%a/one"], "An active retry cannot dispatch again");
  await update({ rosterStatus: "ready", rosterError: null, isRetrying: false });
  await click(insightsRow(beta.name));
  assert.equal(graphNode(alpha.id).getAttribute("aria-pressed"), "false");
  assert.equal(graphNode(beta.id).getAttribute("aria-pressed"), "true");
  assert.equal(inspector().querySelector("h2").textContent, beta.name);
  assert.match(content().textContent, /Beta latest activity/);
  assert.equal(observed.length, networkCallCount, "Insights selection also stays on the network");
  await click([...inspector().querySelectorAll("button")].find(button => button.textContent === "Open chat"));
  assert.equal(observed.length, networkCallCount + 1);
  assert.deepEqual(observed.at(-1), { ownerKey: "account:%a/one", pageId: "org-chart", agentId: beta.id });
  await click(insightsOpen());
  assert.equal(observed.length, networkCallCount + 2);
  assert.deepEqual(observed.at(-1), { ownerKey: "account:%a/one", pageId: "org-chart", agentId: beta.id }, "Insights Open uses the same exact raw chat ID");

  const removedNode = graphNode(beta.id), removedAction = insightsOpen();
  await update({ agents: [alpha] });
  assert.equal(inspector(), null);
  assert.equal(insightsOpen(), undefined, "Removing the selected agent cannot redirect Open to a different agent");
  assert.equal(graphNode(alpha.id).getAttribute("aria-pressed"), "false");
  assert.equal(insightsRow(alpha.name).getAttribute("aria-pressed"), "false");
  assert.doesNotMatch(content().textContent, /Beta details|Beta latest activity/);
  const beforeRemovedClick = observed.length;
  await click(removedNode); await click(removedAction);
  assert.equal(observed.length, beforeRemovedClick, "Detached removed-agent actions cannot reach the current owner");

  await click(graphNode(alpha.id));
  const oldNetworkNode = graphNode(alpha.id), oldNetworkAction = insightsOpen();
  await update({ ownerKey: "account:%b/two", agents: [agent(alpha.id, "Other account alpha")] });
  assert.equal(oldNetworkNode.isConnected, false);
  assert.equal(oldNetworkAction.isConnected, false);
  assert.equal(inspector(), null);
  assert.equal(insightsOpen(), undefined, "The same raw ID in another account does not retain the earlier selection");
  assert.equal(graphNode(alpha.id).getAttribute("aria-pressed"), "false");
  assert.doesNotMatch(content().textContent, /Alpha details|Alpha latest activity/);
  const beforeOldNetworkClick = observed.length;
  await click(oldNetworkNode); await click(oldNetworkAction);
  assert.equal(observed.length, beforeOldNetworkClick);
  await click(graphNode(alpha.id)); await click(insightsOpen());
  assert.deepEqual(observed.at(-1), { ownerKey: "account:%b/two", pageId: "org-chart", agentId: alpha.id });
});

test("workspace controls preserve tab owners, launcher focus and the active resize pointer", async t => {
  const browser = new Window({ url: "https://workspace-launcher.test" });
  Object.defineProperty(browser.navigator, "platform", { configurable: true, value: "MacIntel" });
  // Supply only the tab-strip measurements consumed by the controller. These
  // callbacks and style states do not assert a browser's physical layout.
  let stripAvailableWidth = 480;
  Object.defineProperty(browser.HTMLElement.prototype, "clientWidth", { configurable: true, get() {
    if (this.classList.contains("cw-right-workspace__tab-group")) return stripAvailableWidth + 34;
    if (this.classList.contains("cw-right-workspace__add-wrap")) return 34;
    if (this.classList.contains("cw-right-workspace__tab-scroller")) return Math.min(stripAvailableWidth, parseFloat(this.style.width) || stripAvailableWidth);
    return 0;
  } });
  Object.defineProperty(browser.HTMLElement.prototype, "scrollWidth", { configurable: true, get() {
    if (!this.classList.contains("cw-right-workspace__tab-scroller")) return 0;
    const inner = this.querySelector(".cw-right-workspace__tab-strip");
    const content = [...inner.children].reduce((sum, tab) => sum + parseFloat(tab.style.width), 0) + (parseFloat(inner.style.paddingInlineStart) || 0);
    return Math.max(content, parseFloat(inner.style.minWidth) || 0);
  } });
  const channels = [];
  class TestMessageChannel extends MessageChannel {
    constructor() { super(); channels.push(this); }
  }
  const globals = new Map();
  for (const [name, value] of Object.entries({ window: browser, document: browser.document, navigator: browser.navigator,
    Node: browser.Node, Element: browser.Element, HTMLElement: browser.HTMLElement,
    HTMLButtonElement: browser.HTMLButtonElement, HTMLInputElement: browser.HTMLInputElement,
    ResizeObserver: browser.ResizeObserver, getComputedStyle: browser.getComputedStyle.bind(browser),
    requestAnimationFrame: browser.requestAnimationFrame.bind(browser), cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
    MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-workspace-launcher-"));
  let mounted, act;
  t.after(async () => {
    if (mounted) await act(async () => mounted.unmount());
    await browser.happyDOM.close();
    for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    await rm(temporary, { recursive: true, force: true });
  });
  const output = path.join(temporary, "workspace-launcher.mjs");
  await build({
    stdin: { contents: `
      import { act, createElement, useState } from "react";
      import { createRoot } from "react-dom/client";
      import { RightWorkspacePanel } from "./frontend/src/production/codex-workspace/RightWorkspacePanel";
      export { act };
      export function mount(initialTabs, calls) {
        const container = document.createElement("div");
        // HappyDOM supplies no physical layout. This is the resize owner's
        // available parent width, not a CSS or native-rendering assertion.
        Object.defineProperty(container, "clientWidth", { value: 1200, configurable: true });
        document.body.append(container);
        const root = createRoot(container);
        function Owner() {
          const [tabs, setTabs] = useState(initialTabs);
          const [activeId, setActiveId] = useState(initialTabs[0]?.id ?? null);
          const [width, setWidth] = useState(500);
          const [widthMode, setWidthMode] = useState("unified");
          const [isHidden, setHidden] = useState(false);
          return createElement(RightWorkspacePanel, {
            tabs, activeId, width, widthMode, isHidden, minWidth: 320, maxWidth: 800,
            availableKinds: ["files", "chat", "subagents", "browser"],
            onSelect(id) { calls.selects.push(id); setActiveId(id); },
            onAdd(kind) {
              calls.adds.push(kind);
              const id = "added:%raw/" + kind;
              setTabs(current => [...current, { id, label: "Added " + kind, kind }]);
              setActiveId(id);
            },
            onCloseTab(id) {
              calls.closes.push(id);
              setTabs(current => current.filter(tab => tab.id !== id));
              setActiveId(current => current === id ? tabs.find(tab => tab.id !== id)?.id ?? null : current);
              if (calls.hideOnClose) setHidden(true);
            },
            onMoveTab(id, side) { calls.moves.push({ id, side }); },
            onRenameTab(id, title) { calls.renames.push({ id, title }); },
            onClosePanel() { calls.panels.push("close"); },
            onResize(width) { calls.widths.push(width); setWidth(width); },
            onWidthModeChange(mode) { calls.modes.push(mode); setWidthMode(mode); },
            renderTab(tab) { return createElement("div", { "data-fixture-owner": tab.id }, tab.label); },
          });
        }
        root.render(createElement(Owner));
        return { container, unmount() { root.unmount(); container.remove(); } };
      }
    `, resolveDir: process.cwd(), sourcefile: "workspace-launcher-fixture.tsx", loader: "tsx" },
    outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", jsx: "automatic",
    loader: { ".css": "empty" },
  });
  const fixture = await import(pathToFileURL(output).href);
  act = fixture.act;
  const browserId = "browser:%raw/owned?scope=one", filesId = "files:%raw/owned?scope=two";
  const calls = { adds: [], selects: [], closes: [], moves: [], renames: [], panels: [], widths: [], modes: [] };
  await act(async () => { mounted = fixture.mount([
    { id: browserId, label: "Owned browser", kind: "browser" },
    { id: filesId, label: "Owned files", kind: "files" },
  ], calls); });
  const container = mounted.container;
  const plus = container.querySelector('[aria-label="New tab"]');
  assert.ok(plus);
  const ownerNodes = [...container.querySelectorAll("[data-fixture-owner]")];
  const tab = label => [...container.querySelectorAll('[role="tab"]')].find(node => node.getAttribute("aria-label") === label);
  const menu = () => browser.document.querySelector('[role="menu"]');
  const item = label => [...(menu()?.querySelectorAll('[role="menuitem"]') ?? [])].find(node => node.querySelector("[data-menu-label]")?.textContent === label);
  const dispatch = async (target, event) => { await act(async () => target.dispatchEvent(event)); return event; };
  const key = (target, value, options = {}) => dispatch(target, new browser.KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, ...options }));
  const click = target => dispatch(target, new browser.MouseEvent("click", { button: 0, detail: 1, bubbles: true, cancelable: true }));
  const pointer = (target, type, pointerId, clientX) => dispatch(target, new browser.PointerEvent(type, { pointerId, pointerType: "mouse", clientX, button: 0, bubbles: true, cancelable: true }));
  const assertOwners = () => {
    for (const node of ownerNodes) assert.equal(container.querySelector(`[data-fixture-owner="${node.dataset.fixtureOwner}"]`), node, "Menu interactions retain the mounted content for each raw tab owner");
    assert.deepEqual(calls.closes, []);
    assert.deepEqual(calls.renames, []);
    assert.deepEqual(calls.panels, []);
    assert.deepEqual(calls.widths, []);
    assert.deepEqual(calls.modes, []);
  };

  // HappyDOM has no macOS native menu synthesis. Deliver the Control-click
  // browser event sequence to the real handlers, including a possible click
  // after contextmenu, rather than claiming a native desktop observation.
  await act(async () => plus.focus());
  await dispatch(plus, new browser.PointerEvent("pointerdown", { pointerId: 1, pointerType: "mouse", button: 0, ctrlKey: true, bubbles: true }));
  await dispatch(plus, new browser.MouseEvent("mousedown", { button: 0, ctrlKey: true, bubbles: true, cancelable: true }));
  const context = await dispatch(plus, new browser.MouseEvent("contextmenu", { button: 0, ctrlKey: true, bubbles: true, cancelable: true }));
  await dispatch(plus, new browser.MouseEvent("mouseup", { button: 0, ctrlKey: true, bubbles: true }));
  await dispatch(plus, new browser.MouseEvent("click", { button: 0, detail: 1, ctrlKey: true, bubbles: true, cancelable: true }));
  assert.equal(context.defaultPrevented, true);
  assert.ok(menu());
  assert.equal(browser.document.activeElement, menu(), "Pointer opening focuses the menu without choosing an action");
  assert.deepEqual(calls.adds, [], "Mac Control-click cannot also create Browser");
  assertOwners();
  await key(menu(), "Escape");
  assert.equal(menu(), null);
  assert.equal(browser.document.activeElement, plus);

  assert.equal((await key(plus, "ArrowDown")).defaultPrevented, true);
  assert.equal(browser.document.activeElement, item("Files"));
  await key(item("Files"), "s");
  assert.equal(browser.document.activeElement, item("Side chat"));
  await key(item("Side chat"), "u");
  assert.equal(browser.document.activeElement, item("Subagents"), "A longer prefix selects the matching row");
  await key(item("Subagents"), "Escape");
  assert.equal(browser.document.activeElement, plus);
  assert.equal(menu(), null);
  assert.equal((await key(plus, "ArrowUp")).defaultPrevented, true);
  assert.equal(browser.document.activeElement, item("Browser"));
  await key(item("Browser"), "ArrowDown");
  assert.equal(browser.document.activeElement, item("Browser"), "Native menu arrows stop at the boundary");
  assert.equal((await key(item("Browser"), "Tab")).defaultPrevented, true);
  assert.equal(browser.document.activeElement, item("Browser"));
  assert.deepEqual(calls.adds, []);

  const outside = browser.document.createElement("input");
  browser.document.body.append(outside);
  await act(async () => outside.focus());
  assert.equal(menu(), null, "Moving focus outside dismisses the launcher");
  assert.equal(browser.document.activeElement, outside, "Dismissal preserves the outside input's focus");
  assert.equal(tab("Owned browser").getAttribute("aria-selected"), "true");
  assert.deepEqual(calls.selects, [], "Opening and dismissing a launcher never selects a different existing tab");
  assertOwners();

  await act(async () => tab("Owned files").focus());
  await key(tab("Owned files"), "ContextMenu");
  assert.equal(browser.document.activeElement, item("Rename"));
  await key(item("Rename"), "m");
  assert.equal(browser.document.activeElement, item("Move to left pane"));
  await click(item("Move to left pane"));
  assert.equal(menu(), null);
  assert.deepEqual(calls.moves, [{ id: filesId, side: "left" }], "Context actions receive the exact original tab owner");
  assertOwners();

  await act(async () => plus.focus());
  await key(plus, "ArrowDown");
  await key(item("Files"), "b");
  assert.equal(browser.document.activeElement, item("Browser"));
  await click(item("Browser"));
  assert.equal(menu(), null);
  assert.deepEqual(calls.adds, ["browser"], "Only explicit selection dispatches the supported add callback once");
  assert.equal(tab("Added browser").getAttribute("aria-selected"), "true");
  assert.ok(container.querySelector('[data-fixture-owner="added:%raw/browser"]'));
  assertOwners();
  outside.remove();

  // Exercise the actual panel separator and its controlled width callbacks.
  // A foreign pointer cannot replace capture or choose collapse/full mode.
  const resize = container.querySelector('[role="separator"][aria-label="Resize workspace panes"]');
  assert.ok(resize);
  await pointer(resize, "pointerdown", 10, 100);
  assert.equal(resize.hasPointerCapture(10), true);
  await pointer(resize, "pointerdown", 11, 700);
  await pointer(resize, "pointermove", 11, 900);
  await pointer(resize, "pointerup", 11, -1000);
  assert.equal(resize.hasPointerCapture(10), true);
  assert.equal(resize.hasPointerCapture(11), false);
  assert.deepEqual(calls.widths, []);
  assert.deepEqual(calls.panels, []);
  assert.deepEqual(calls.modes, []);
  await pointer(resize, "pointermove", 10, 120);
  await pointer(resize, "pointerup", 10, 150);
  assert.deepEqual(calls.widths, [480, 450], "Release applies its final coordinate beyond the last move");
  assert.equal(resize.hasPointerCapture(10), false);

  await pointer(resize, "pointerdown", 20, 100);
  await pointer(resize, "pointermove", 20, 180);
  await pointer(resize, "pointercancel", 99, -1000);
  assert.equal(resize.hasPointerCapture(20), true, "Foreign cancellation cannot release the owner");
  await pointer(resize, "pointercancel", 20, 1000);
  assert.deepEqual(calls.widths, [480, 450, 370], "Cancellation keeps the last live width instead of applying its coordinate");
  assert.equal(resize.hasPointerCapture(20), false);
  await pointer(resize, "pointermove", 20, 400);
  await pointer(resize, "pointerup", 20, -1000);
  assert.deepEqual(calls.widths, [480, 450, 370], "Cancelled pointer events cannot settle again");
  assert.deepEqual(calls.panels, []);
  assert.deepEqual(calls.modes, []);

  await pointer(resize, "pointerdown", 30, 100);
  await pointer(resize, "pointermove", 30, 150);
  await pointer(resize, "pointerup", 30, 410);
  assert.deepEqual(calls.widths.slice(3), [320, 320]);
  assert.deepEqual(calls.panels, ["close"], "The release position crosses the collapse threshold");
  assert.deepEqual(calls.modes, []);
  assert.equal(resize.hasPointerCapture(30), false);

  await pointer(resize, "pointerdown", 40, 100);
  await pointer(resize, "pointermove", 40, -450);
  assert.deepEqual(calls.modes, [], "A clamped live width alone does not enter full mode");
  await pointer(resize, "pointerup", 40, -680);
  assert.deepEqual(calls.widths.slice(5), [800, 800]);
  assert.deepEqual(calls.modes, ["full"], "The final release position crosses the full-width threshold");
  assert.equal(resize.hasPointerCapture(40), false);
  assert.deepEqual(calls.closes, []);
  assert.deepEqual(calls.renames, []);
  assert.deepEqual(calls.moves, [{ id: filesId, side: "left" }]);
  assert.deepEqual(calls.adds, ["browser"]);
  for (const node of ownerNodes) assert.equal(container.querySelector(`[data-fixture-owner="${node.dataset.fixtureOwner}"]`), node, "Resizing preserves the existing raw tab owners");

  // Repeated pointer closes retain the measured strip while a pointer re-enters
  // its close band. Keyboard/cancel release it without replacing kept readers.
  const toolbar = container.querySelector(".cw-right-workspace__toolbar");
  Object.defineProperty(toolbar, "offsetHeight", { configurable: true, value: 44 });
  toolbar.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 480, bottom: 44, width: 480, height: 44 });
  const rowWidth = node => parseFloat(node.closest(".cw-right-workspace__tab").style.width);
  await click(container.querySelector('[aria-label="Close Owned files tab"]'));
  assert.deepEqual(calls.closes, [filesId]);
  assert.equal(container.querySelector(`[data-fixture-owner="${filesId}"]`), null);
  const keptBrowser = tab("Owned browser");
  assert.equal(rowWidth(keptBrowser), 160, "Removing an interior tab keeps the rendered close-target width");
  assert.equal(container.querySelector(".cw-right-workspace__tab-strip").style.minWidth, "480px");
  await dispatch(browser.document, new browser.PointerEvent("pointerout", { pointerType: "mouse", relatedTarget: null, bubbles: true }));
  await dispatch(keptBrowser, new browser.PointerEvent("pointerover", { pointerType: "mouse", clientX: 20, clientY: 10, bubbles: true }));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 340)); });
  assert.equal(rowWidth(keptBrowser), 160, "Pointer entry cancels the pending width release");
  await dispatch(browser.document, new browser.PointerEvent("pointercancel", { pointerType: "mouse", bubbles: true }));
  assert.equal(rowWidth(keptBrowser), 240, "Cancellation outside the toolbar releases the measured strip");
  assert.equal(container.querySelector(`[data-fixture-owner="${browserId}"]`), ownerNodes[0]);
  await act(async () => keptBrowser.focus());
  const selections = calls.selects.length;
  keptBrowser.addEventListener("keydown", event => event.preventDefault(), { once: true });
  assert.equal((await key(keptBrowser, "ArrowRight")).defaultPrevented, true);
  assert.equal(calls.selects.length, selections, "An already handled key cannot select a second tab");
  await key(keptBrowser, "Home");
  assert.equal(calls.selects.length, selections, "Home on the first focused tab has no repeated activation");
  await key(keptBrowser, "ArrowRight");
  assert.equal(calls.selects.at(-1), "added:%raw/browser");

  await act(async () => { mounted.unmount(); });
  stripAvailableWidth = 190;
  const narrowCalls = { adds: [], selects: [], closes: [], moves: [], renames: [], panels: [], widths: [], modes: [], hideOnClose: false };
  await act(async () => { mounted = fixture.mount([
    { id: "narrow:%first", label: "Protected first", kind: "browser", canClose: false },
    { id: "narrow:%second", label: "Second reader", kind: "files" },
    { id: "narrow:%last", label: "Last reader", kind: "chat" },
  ], narrowCalls); });
  const narrow = mounted.container, scroller = narrow.querySelector(".cw-right-workspace__tab-scroller");
  scroller.scrollLeft = 80;
  const second = narrow.querySelector('[role="tab"][aria-label="Second reader"]');
  const retainedReader = narrow.querySelector('[data-fixture-owner="narrow:%second"]');
  await click(narrow.querySelector('[aria-label="Close Last reader tab"]'));
  assert.deepEqual(narrowCalls.closes, ["narrow:%last"]);
  assert.equal(rowWidth(second), 90);
  assert.equal(narrow.querySelector(".cw-right-workspace__tab-strip").style.paddingInlineStart, "90px", "Closing the overflowing last tab retains its preceding scroll space");
  assert.equal(narrow.querySelector('[data-fixture-owner="narrow:%second"]'), retainedReader);
  const protectedFirst = narrow.querySelector('[role="tab"][aria-label="Protected first"]');
  await act(async () => protectedFirst.focus());
  assert.equal((await key(protectedFirst, "Delete")).defaultPrevented, false);
  assert.deepEqual(narrowCalls.closes, ["narrow:%last"], "A protected tab cannot be closed from the keyboard");
  narrowCalls.hideOnClose = true;
  await act(async () => second.focus());
  await key(second, "Delete");
  const outsideEditor = browser.document.createElement("input"); browser.document.body.append(outsideEditor);
  await act(async () => { outsideEditor.focus(); await new Promise(resolve => browser.requestAnimationFrame(resolve)); });
  assert.deepEqual(narrowCalls.closes, ["narrow:%last", "narrow:%second"]);
  assert.equal(narrow.querySelector(".cw-right-workspace").hasAttribute("inert"), true);
  assert.equal(browser.document.activeElement, outsideEditor, "A close receipt cannot restore focus into a concealed panel");

  await act(async () => { mounted.unmount(); });
  const emptyCalls = { adds: [], selects: [], closes: [], moves: [], renames: [], panels: [], widths: [], modes: [] };
  await act(async () => { mounted = fixture.mount([], emptyCalls); });
  const launcher = mounted.container.querySelector('[aria-label="Workspace tools"]');
  assert.ok(launcher, "Opening a pane with no tabs presents the available tools");
  assert.deepEqual(emptyCalls.adds, [], "Displaying the default launcher never creates a tab implicitly");
  await click(launcher.querySelector('[aria-label="Files"]'));
  assert.deepEqual(emptyCalls.adds, ["files"], "A tool opens its actual tab exactly once");
  assert.equal(mounted.container.querySelector('[aria-label="Workspace tools"]'), null);
  assert.equal(mounted.container.querySelector('[role="tab"]').getAttribute("aria-selected"), "true");
  assert.equal(mounted.container.querySelector('[data-fixture-owner="added:%raw/files"]').textContent, "Added files");
});
