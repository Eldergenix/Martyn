import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { before, after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MessageChannel } from "node:worker_threads";
import { build } from "esbuild";
import { Window } from "happy-dom";

let temporary;
let filters;

before(async () => {
  temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-sidebar-agent-filters-"));
  const outfile = path.join(temporary, "filters.cjs");
  await build({
    stdin: {
      contents: `
        import { act, createElement } from "react";
        import { renderToStaticMarkup } from "react-dom/server";
        import { ConversationSidebar } from "./frontend/src/recovered/features/conversation/workspace/sidebar";
        import { WorkspaceSidebarHeader } from "./frontend/src/production/codex-workspace/WorkspaceNavigation";
        export * from "./frontend/src/recovered/features/conversation/workspace/sidebar-agent-filters";
        export { act };
        export function renderSidebarHeader(props) { return renderToStaticMarkup(createElement(WorkspaceSidebarHeader, props)); }
        export async function mountSidebar(props) {
          const { createRoot } = await import("react-dom/client");
          const container = document.createElement("div");
          document.body.append(container);
          const root = createRoot(container);
          await act(async () => root.render(createElement(ConversationSidebar, props)));
          return { container, async unmount() { await act(async () => root.unmount()); container.remove(); } };
        }
      `,
      resolveDir: fileURLToPath(new URL("..", import.meta.url)),
      sourcefile: "sidebar-agent-filters-fixture.tsx",
      loader: "tsx",
    },
    outfile,
    bundle: true,
    format: "cjs",
    platform: "node",
    target: "node22",
    jsx: "automatic",
    mainFields: ["module", "main"],
    loader: { ".css": "empty", ".svg": "dataurl", ".png": "dataurl", ".webp": "dataurl", ".glsl": "text" },
  });
  filters = await import(pathToFileURL(outfile).href);
});

after(async () => { if (temporary) await rm(temporary, { recursive: true, force: true }); });

const row = (id, updatedAt, state = {}) => ({ id, name: id, updatedAt, ...state });
const ids = rows => rows.map(item => item.id);
const settings = (statuses, ordering = "updated") => ({ statuses, ordering });

test("Unread retains matching nested chats and includes live work and requests for attention", () => {
  const owner = row("owner", 1);
  const hidden = row("hidden", 2);
  const unread = row("unread", 4, { hasUnread: true });
  const working = row("working", 5, { isRunning: true, currentActivity: { kind: "thinking" }, awaitingUserResponse: false });
  const attention = row("attention", 6, { waitingReason: "Waiting for approval" });
  const done = row("done", 9);
  const externalChildren = [row("pinned-child", 3)];
  const children = new Map([
    [owner.id, [done, unread, working, attention]],
    [hidden.id, [row("hidden-child", 8)]],
    ["pinned-owner", externalChildren],
  ]);

  const result = filters.projectAgentSidebarFolders([owner, hidden], children, settings(["unread"]), true);
  assert.deepEqual(ids(result.agents), ["owner"]);
  assert.deepEqual(ids(result.childrenByAgent.get(owner.id)), ["attention", "working", "unread"]);
  assert.equal(result.childrenByAgent.get("pinned-owner"), externalChildren, "Pins and custom-section owners retain their own children.");
  assert.deepEqual(ids(children.get(owner.id)), ["done", "unread", "working", "attention"], "Projection must not reorder the source list.");
});

test("Working uses current truthful activity and excludes disconnected last-known work", () => {
  const active = row("active", 1, { isRunning: true, currentActivity: { kind: "tool", tool: "Search" }, awaitingUserResponse: false });
  const blocked = row("blocked", 2, { isRunning: true, waitingReason: "Waiting for your answer" });
  const idle = row("idle", 3, { currentActivity: { kind: "thinking" } });
  const input = [active, blocked, idle];

  assert.deepEqual(ids(filters.projectAgentSidebarFolders(input, new Map(), settings(["working"]), true).agents), ["active"]);
  assert.deepEqual(filters.projectAgentSidebarFolders(input, new Map(), settings(["working"]), false).agents, []);
  assert.deepEqual(ids(filters.projectAgentSidebarFolders([active], new Map(), settings(["unread"]), false).agents), []);
});

test("status selections combine with OR and recognize unavailable and uncertain outcomes", () => {
  const unavailable = row("unavailable", 1, { currentActivity: "Operation status unconfirmed" });
  const uncertain = row("uncertain", 2, { currentActivity: "Operation needs reconciliation" });
  const draft = row("draft", 3, { draftPrompt: "Continue this draft" });
  const blankDraft = row("blank-draft", 4, { draftPrompt: "   " });
  const attention = row("attention", 5, { waitingReason: "Waiting for approval" });
  const children = new Map([["owner", [unavailable, uncertain, draft, blankDraft, attention]]]);

  const result = filters.projectAgentSidebarFolders([row("owner", 0)], children, settings(["error", "draft"]), true);
  assert.deepEqual(ids(result.agents), ["owner"]);
  assert.deepEqual(ids(result.childrenByAgent.get("owner")), ["draft", "uncertain", "unavailable"]);
});

test("Status ordering prioritizes action, then recency within the same status", () => {
  const rows = [
    row("done", 100),
    row("working", 90, { isRunning: true }),
    row("draft", 80, { draftPrompt: "Saved draft" }),
    row("unread", 70, { hasUnread: true }),
    row("error", 60, { currentActivity: "Status unavailable" }),
    row("older-attention", 10, { awaitingUserResponse: true }),
    row("newer-attention", 20, { waitingReason: "Waiting for approval" }),
  ];
  const all = filters.AGENT_SIDEBAR_STATUSES.map(({ value }) => value);
  const statusResult = filters.projectAgentSidebarFolders(rows, new Map(), settings(all, "status"), true);
  const expected = ["newer-attention", "older-attention", "error", "unread", "working", "draft", "done"];
  assert.deepEqual(ids(statusResult.agents), expected);
  const childResult = filters.projectAgentSidebarFolders([row("container", 0)], new Map([["container", rows]]), settings(all, "status"), true);
  assert.deepEqual(ids(childResult.childrenByAgent.get("container")), expected);

  const updatedResult = filters.projectAgentSidebarFolders(rows, new Map(), filters.DEFAULT_AGENT_SIDEBAR_SETTINGS, true);
  assert.deepEqual(ids(updatedResult.agents), ["done", "working", "draft", "unread", "error", "newer-attention", "older-attention"]);
});

test("folder ordering reflects urgent nested chats and their latest update", () => {
  const idle = row("idle-owner", 100);
  const urgent = row("urgent-owner", 1);
  const children = [row("approval-child", 2, { waitingReason: "Waiting for approval" }), row("latest-child", 200)];
  const nested = new Map([[urgent.id, children]]);
  const all = filters.AGENT_SIDEBAR_STATUSES.map(({ value }) => value);

  const statusResult = filters.projectAgentSidebarFolders([idle, urgent], nested, settings(all, "status"), true);
  assert.deepEqual(ids(statusResult.agents), [urgent.id, idle.id]);
  const updatedResult = filters.projectAgentSidebarFolders([idle, urgent], nested, filters.DEFAULT_AGENT_SIDEBAR_SETTINGS, true);
  assert.deepEqual(ids(updatedResult.agents), [urgent.id, idle.id]);
  assert.equal(statusResult.agents[0], urgent, "Folder projection retains the original owner object.");
  assert.deepEqual(ids(children), ["approval-child", "latest-child"], "Sorting does not mutate the original child list.");
});

test("toggling the last selected status restores all statuses without changing ordering", () => {
  const input = settings(["error"], "status");
  const result = filters.toggleAgentSidebarStatus(input, "error");
  assert.deepEqual(result, settings(filters.AGENT_SIDEBAR_STATUSES.map(({ value }) => value), "status"));
  assert.deepEqual(input, settings(["error"], "status"));
  assert.deepEqual(filters.toggleAgentSidebarStatus(input, "draft"), settings(["error", "draft"], "status"));
});

test("persisted settings recover invalid data and retain valid selections", () => {
  for (const serialized of [null, "not-json", "null", "[]", "{}", '{"statuses":[]}', '{"statuses":["unknown"]}']) {
    assert.deepEqual(filters.parseAgentSidebarSettings(serialized), filters.DEFAULT_AGENT_SIDEBAR_SETTINGS, String(serialized));
  }
  assert.deepEqual(filters.parseAgentSidebarSettings(JSON.stringify({ statuses: ["error", "unknown", "error", null], ordering: "status" })), settings(["error"], "status"));
  assert.deepEqual(filters.parseAgentSidebarSettings(JSON.stringify({ statuses: ["draft"], ordering: "invalid" })), settings(["draft"]));
  const saved = settings(["unread"], "status");
  assert.deepEqual(filters.parseAgentSidebarSettings(JSON.stringify(saved)), saved);
});

test("the Agents filter menu changes mounted folder rows and keeps Create independent", async t => {
  const browser = new Window({ url: "https://sidebar.test" });
  const channels = [];
  class TestMessageChannel extends MessageChannel {
    constructor() { super(); channels.push(this); }
  }
  class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }
  browser.ResizeObserver = TestResizeObserver;
  const globals = new Map();
  for (const [name, value] of Object.entries({
    window: browser, document: browser.document, navigator: browser.navigator,
    HTMLElement: browser.HTMLElement, HTMLInputElement: browser.HTMLInputElement,
    HTMLButtonElement: browser.HTMLButtonElement, Element: browser.Element, Node: browser.Node,
    ResizeObserver: TestResizeObserver, MutationObserver: browser.MutationObserver,
    requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
    cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
    getComputedStyle: browser.getComputedStyle.bind(browser),
    MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true,
  })) {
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
  let created = 0;
  view = await filters.mountSidebar({
    agents: [
      row("Owner", 100, { entityKind: "agent" }),
      row("Idle owner", 90, { entityKind: "agent" }),
      row("Live owner", 30, { entityKind: "agent", isRunning: true }),
      row("Working child", 20, { entityKind: "chat", ownerAgentId: "Owner", isRunning: true }),
      row("Done child", 40, { entityKind: "chat", ownerAgentId: "Owner" }),
    ],
    activeAgentId: "",
    onNewChat() {},
    onOpenAgent() {},
    onCreateAgent() { created += 1; },
    isHostReachable: true,
    isPreviewEnabled: false,
  });
  const dispatch = async (target, event) => {
    assert.ok(target, "The interaction target is mounted");
    await filters.act(async () => {
      target.dispatchEvent(event);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
  };
  const click = target => dispatch(target, new browser.MouseEvent("click", { detail: 1, button: 0, bubbles: true, cancelable: true }));
  const trigger = () => view.container.querySelector('[aria-label="Filter agents"]');
  const menu = () => browser.document.querySelector('[role="menu"][aria-label="Filter agents"]');
  const menuRow = label => [...menu().querySelectorAll('[role^="menuitem"]')].find(item => item.textContent.trim() === label);
  const openMenu = async () => {
    if (menu()) return;
    await dispatch(trigger(), new browser.PointerEvent("pointerdown", { pointerType: "mouse", pointerId: 1, button: 0, bubbles: true, cancelable: true }));
    await click(trigger());
    assert.ok(menu());
  };
  const displayed = () => [...view.container.querySelectorAll('[aria-label="Agents"] .sand-agent-item')].map(item => item.getAttribute("aria-label"));
  assert.deepEqual(displayed(), ["Owner", "Done child", "Working child", "Idle owner", "Live owner"]);

  await openMenu();
  for (const label of ["Needs attention", "Error", "Unread", "Draft", "Done"]) {
    await openMenu();
    await click(menuRow(label));
  }
  assert.deepEqual(displayed(), ["Owner", "Working child", "Live owner"]);
  assert.equal(trigger().getAttribute("data-active"), "true");
  await openMenu();
  await click(menuRow("Status"));
  assert.deepEqual(displayed(), ["Owner", "Working child", "Live owner"]);
  await openMenu();
  await click(menuRow("Reset"));
  assert.deepEqual(displayed(), ["Owner", "Working child", "Done child", "Live owner", "Idle owner"]);
  assert.equal(trigger().getAttribute("data-active"), null);
  await openMenu();
  assert.equal(menuRow("Status").getAttribute("aria-checked"), "true", "Reset restores filters while preserving the chosen ordering.");
  assert.deepEqual(JSON.parse(browser.localStorage.getItem("praxa/agentSidebarSettings")), settings(filters.AGENT_SIDEBAR_STATUSES.map(({ value }) => value), "status"));
  await dispatch(menu(), new browser.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  await click(view.container.querySelector('[aria-label="New Praxa agent"]'));
  assert.equal(created, 1);
});

test("the sidebar's new-chat button says New chat and the Agents filter icon carries the Cursor accent", async t => {
  const browser = new Window({ url: "https://sidebar.test" });
  const channels = [];
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }
  const globals = new Map();
  for (const [name, value] of Object.entries({
    window: browser, document: browser.document, navigator: browser.navigator, HTMLElement: browser.HTMLElement, HTMLInputElement: browser.HTMLInputElement,
    HTMLButtonElement: browser.HTMLButtonElement, Element: browser.Element, Node: browser.Node, ResizeObserver: TestResizeObserver, MutationObserver: browser.MutationObserver,
    requestAnimationFrame: browser.requestAnimationFrame.bind(browser), cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser), getComputedStyle: browser.getComputedStyle.bind(browser),
    MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true,
  })) { globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name)); Object.defineProperty(globalThis, name, { configurable: true, writable: true, value }); }
  let view;
  t.after(async () => {
    try { await view?.unmount(); }
    finally {
      await browser.happyDOM.close();
      for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
      for (const [name, descriptor] of globals) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name]; }
    }
  });
  const owner = { id: "Owner", name: "Owner", updatedAt: 100, entityKind: "agent", isGroup: false, isHidden: false, memberIds: [], conversationPartnerIds: [], lastEntry: null, awaitingUserResponse: null, raw: {} };
  view = await filters.mountSidebar({ agents: [owner], activeAgentId: "", onNewChat() {}, onOpenAgent() {}, onCreateAgent() {}, isHostReachable: true, isPreviewEnabled: false });
  const button = view.container.querySelector(".sand-agents-sidebar__new");
  assert.ok(button, "the new-chat button is mounted");
  assert.equal(button.getAttribute("aria-label"), "New chat");
  assert.equal(button.getAttribute("title"), "New chat", "the icon button's tooltip says New chat");
  const header = filters.renderSidebarHeader({ page: "home", onNewChat() {}, onSearch() {}, onCreateAgent() {} });
  assert.match(header, /cw-sidebar-new[^>]*>.*<span>New chat<\/span>/s, "the visible sidebar button says New chat");
  const css = await readFile("frontend/src/recovered/features/conversation/workspace/sidebar-codex.css", "utf8");
  assert.match(css, /\.praxa-chat-sidebar \.praxa-sidebar-heading__filter\s*\{[^}]*color:\s*var\(--cursor-(?:text-)?accent/, "the filter icon uses the Cursor accent token");
});
