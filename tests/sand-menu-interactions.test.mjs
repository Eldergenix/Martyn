import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, test } from "node:test";
import { MessageChannel } from "node:worker_threads";
import { build } from "esbuild";
import { Window } from "happy-dom";

const directory = await mkdtemp(path.join(os.tmpdir(), "praxa-sand-menu-"));
const output = path.join(directory, "menus.cjs");
after(() => rm(directory, { recursive: true, force: true }));
await build({
  stdin: { contents: `
import { act, createElement } from "react";
import { SandContextMenu, SandMenuContent, SandMenuItem, SandMenuRoot, SandMenuTrigger } from "./frontend/src/recovered/ui/sand-floating-primitives.tsx";
import { ChatHeaderActionsMenu } from "./frontend/src/recovered/features/conversation/workspace/chat-header-menus.tsx";
import { AgentRowActions } from "./frontend/src/production/AgentRowActions.tsx";
export { act };
const items = [
  { index: 0, label: "Aardvark disabled", disabled: true },
  { index: 3, label: "Alpha" },
  { index: 7, label: "Alpine" },
  { index: 11, label: "Beta" },
  { index: 13, label: "Device unavailable", disabled: true, focusableWhenDisabled: true },
  { index: 21, label: "New side chat" },
  { index: 25, label: "Zebra" },
];
function menuItems(onSelect) {
  return items.map(item => createElement(SandMenuItem, { ...item, key: item.index, onSelect: () => onSelect(item.label) }, createElement("span", null, item.label)));
}
function PlainMenu(props) {
  return createElement("div", null,
    createElement("input", { "aria-label": "Editor" }),
    createElement(SandMenuRoot, {
      closeOnSelect: false, open: props.open, virtualFocus: props.virtualFocus,
      activeIndex: props.controlled ? props.activeIndex : undefined,
      onActiveIndexChange: props.onActiveIndexChange,
    },
      createElement(SandMenuTrigger, null, createElement("button", { type: "button" }, "Open plain menu")),
      createElement(SandMenuContent, { ariaLabel: "Plain menu" }, menuItems(props.onSelect))));
}
function PlainContext(props) {
  return createElement(SandContextMenu, { ariaLabel: "Plain context", closeOnSelect: false, content: menuItems(props.onSelect) },
    createElement("button", { type: "button" }, "Context target"));
}
function ManagedMenu(props) {
  return createElement("div", null,
    createElement("input", { "aria-label": "Editor" }),
    createElement(SandMenuRoot, { open: props.open, rovingFocus: false },
      createElement(SandMenuTrigger, null, createElement("button", { type: "button" }, "Open managed menu")),
      createElement(SandMenuContent, { ariaLabel: "Managed menu" },
        createElement("button", { role: "menuitem", type: "button", onKeyDown: props.onKeyDown }, "Owned action"))));
}
const components = { plain: PlainMenu, context: PlainContext, managed: ManagedMenu, header: ChatHeaderActionsMenu, agent: AgentRowActions };
export async function mountMenu(kind, props) {
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const render = (nextKind, nextProps) => act(async () => root.render(createElement(components[nextKind], nextKind === "agent"
    ? { ...nextProps, children: createElement("button", { type: "button" }, nextProps.agentName) }
    : nextProps)));
  await render(kind, props);
  return { container, render, async unmount() { await act(async () => root.unmount()); container.remove(); } };
}
`, resolveDir: process.cwd(), loader: "tsx", sourcefile: "sand-menu-interactions-fixture.tsx" },
  outfile: output, bundle: true, format: "cjs", platform: "node", target: "node22", jsx: "automatic",
  mainFields: ["module", "main"], loader: { ".css": "empty", ".svg": "dataurl", ".png": "dataurl" },
});
const { act, mountMenu } = await import(pathToFileURL(output).href);

async function menuEnvironment(t, kind, props) {
  const browser = new Window({ url: "https://menus.test" });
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
  view = await mountMenu(kind, props);
  const dispatch = async (target, event) => {
    assert.ok(target, "The current event owner is mounted");
    await act(async () => {
      target.dispatchEvent(event);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    return event;
  };
  const key = (target, value, extra = {}) => dispatch(target, new browser.KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, ...extra }));
  const pointer = (target, type, extra = {}) => dispatch(target, new browser.PointerEvent(type, { pointerType: "mouse", pointerId: 1, bubbles: true, cancelable: true, ...extra }));
  const click = target => dispatch(target, new browser.MouseEvent("click", { detail: 1, button: 0, bubbles: true, cancelable: true }));
  const openWithPointer = async target => { await pointer(target, "pointerdown", { button: 0 }); await click(target); };
  const menu = label => browser.document.querySelector(`[role="menu"][aria-label="${label}"]`);
  const row = (surface, label) => [...surface.querySelectorAll('[role="menuitem"], [role="menuitemcheckbox"]')].find(item => item.textContent.trim() === label);
  const highlighted = surface => [...surface.querySelectorAll('[data-focused="true"]')];
  return { browser, view, dispatch, key, pointer, click, openWithPointer, menu, row, highlighted };
}

test("plain Sand menus preserve focus ownership, disabled navigation and buffered search", async t => {
  const selections = [];
  const props = { onSelect: label => selections.push(label) };
  const { browser, view, key, pointer, click, openWithPointer, menu, row, highlighted } = await menuEnvironment(t, "plain", props);
  const trigger = view.container.querySelector("button");
  await act(async () => trigger.focus());
  await openWithPointer(trigger);
  let surface = menu("Plain menu");
  assert.ok(surface);
  assert.equal(surface.tabIndex, 0);
  assert.equal(browser.document.activeElement, surface, "Pointer opening focuses the surface");
  assert.equal(highlighted(surface).length, 0);
  await key(surface, "Enter");
  assert.deepEqual(selections, [], "Enter from the surface never activates an arbitrary row");

  const expectFocus = label => {
    const expected = row(surface, label);
    assert.equal(browser.document.activeElement, expected, `Focus belongs to ${label}`);
    assert.deepEqual(highlighted(surface), [expected], "The registered row and highlight are the same owner");
    assert.equal(expected.tabIndex, 0);
    assert.equal(surface.querySelectorAll('[role^="menuitem"][tabindex="0"]').length, 1);
  };
  await key(surface, "ArrowDown"); expectFocus("Alpha");
  await key(browser.document.activeElement, "ArrowUp"); expectFocus("Alpha");
  await key(browser.document.activeElement, "PageDown"); expectFocus("Zebra");
  await key(browser.document.activeElement, "ArrowDown"); expectFocus("Zebra");
  await key(browser.document.activeElement, "PageUp"); expectFocus("Alpha");
  await key(browser.document.activeElement, "End"); expectFocus("Zebra");
  await key(browser.document.activeElement, "Home"); expectFocus("Alpha");
  await key(row(surface, "Alpha").firstElementChild, "ArrowDown"); expectFocus("Alpha");
  await key(browser.document.activeElement, "ArrowDown", { ctrlKey: true }); expectFocus("Alpha");
  await key(browser.document.activeElement, "ArrowDown"); expectFocus("Alpine");
  await key(browser.document.activeElement, "ArrowDown"); expectFocus("Beta");
  await key(browser.document.activeElement, "ArrowDown"); expectFocus("Device unavailable");
  await key(browser.document.activeElement, "Enter");
  await click(row(surface, "Device unavailable"));
  await click(row(surface, "Aardvark disabled"));
  assert.deepEqual(selections, [], "Focusable disabled and true disabled rows never select");
  assert.equal(row(surface, "Device unavailable").getAttribute("aria-disabled"), "true");
  assert.equal(row(surface, "Aardvark disabled").tabIndex, -1);

  await pointer(row(surface, "Beta"), "pointermove"); expectFocus("Beta");
  await pointer(row(surface, "Alpha"), "pointermove", { pointerType: "touch" }); expectFocus("Beta");
  await pointer(row(surface, "Alpine"), "pointermove", { pointerType: "pen" }); expectFocus("Beta");
  await pointer(row(surface, "Aardvark disabled"), "pointermove");
  assert.equal(browser.document.activeElement, surface, "Mouse movement over a disabled row leaves item focus");
  assert.equal(highlighted(surface).length, 0);
  await pointer(row(surface, "Alpine"), "pointermove"); expectFocus("Alpine");
  await pointer(row(surface, "Alpine"), "pointerout", { relatedTarget: surface });
  assert.equal(browser.document.activeElement, surface);
  assert.equal(highlighted(surface).length, 0, "Mouse leave clears the row highlight");
  assert.equal(surface.querySelectorAll('[role^="menuitem"][tabindex="0"]').length, 0);
  await key(surface, "ArrowUp"); expectFocus("Zebra");

  for (const character of ["N", "e", "w", " ", "s"]) {
    await key(browser.document.activeElement, character);
    expectFocus("New side chat");
  }
  assert.deepEqual(selections, [], "Space joins buffered multiword search without selecting");
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 1050)); });
  await key(browser.document.activeElement, "Home"); expectFocus("Alpha");
  await key(browser.document.activeElement, "A"); expectFocus("Alpine");
  await key(browser.document.activeElement, "A"); expectFocus("Alpha");
  await key(browser.document.activeElement, "Enter");
  assert.deepEqual(selections, ["Alpha"], "An enabled focused row selects exactly once");

  await view.render("plain", { ...props, controlled: true, activeIndex: null });
  assert.equal(highlighted(surface).length, 0, "Controlled null does not revive an old uncontrolled highlight");
  assert.equal(surface.querySelectorAll('[role^="menuitem"][tabindex="0"]').length, 0);
  await key(surface, "Escape");
  assert.equal(menu("Plain menu"), null);
  await act(async () => trigger.focus());
  await view.render("plain", props);
  await key(trigger, "ArrowDown");
  surface = menu("Plain menu");
  assert.ok(surface);
  expectFocus("Alpha");
});

test("virtual and manually managed menus keep the editor's actual focus", async t => {
  const selections = [];
  const props = { open: false, virtualFocus: true, onSelect: label => selections.push(label) };
  const { browser, view, key, pointer, menu, row, highlighted } = await menuEnvironment(t, "plain", props);
  let editor = view.container.querySelector('[aria-label="Editor"]');
  await act(async () => editor.focus());
  await view.render("plain", { ...props, open: true });
  let surface = menu("Plain menu");
  assert.equal(browser.document.activeElement, editor);
  await key(surface, "ArrowDown");
  assert.deepEqual(highlighted(surface), [row(surface, "Alpha")]);
  await key(surface, "ArrowDown");
  assert.deepEqual(highlighted(surface), [row(surface, "Alpine")]);
  await pointer(row(surface, "Beta"), "pointermove");
  assert.deepEqual(highlighted(surface), [row(surface, "Beta")]);
  assert.equal(browser.document.activeElement, editor, "Virtual navigation and hover never transfer DOM focus");
  await key(surface, "Enter");
  assert.deepEqual(selections, []);

  const managedKeys = [];
  await view.render("managed", { open: false, onKeyDown: event => managedKeys.push(event.key) });
  editor = view.container.querySelector('[aria-label="Editor"]');
  await act(async () => editor.focus());
  await view.render("managed", { open: true, onKeyDown: event => managedKeys.push(event.key) });
  surface = menu("Managed menu");
  assert.equal(browser.document.activeElement, editor, "A manually managed root keeps its caller's focus on opening");
  const ownedAction = row(surface, "Owned action");
  await act(async () => ownedAction.focus());
  const event = await key(ownedAction, "ArrowDown");
  assert.equal(event.defaultPrevented, false, "Shared navigation does not intercept a manually managed action");
  assert.deepEqual(managedKeys, ["ArrowDown"]);
  assert.equal(browser.document.activeElement, ownedAction);
});

test("context and real chat action menus dispatch only the current row's callbacks", async t => {
  const selections = [];
  const { browser, view, dispatch, key, pointer, click, openWithPointer, menu, row, highlighted } = await menuEnvironment(t, "context", { onSelect: label => selections.push(label) });
  let trigger = view.container.querySelector("button");
  await act(async () => trigger.focus());
  await dispatch(trigger, new browser.MouseEvent("contextmenu", { button: 2, clientX: 40, clientY: 60, bubbles: true, cancelable: true }));
  let surface = menu("Plain context");
  assert.ok(surface, "Plain SandMenuItems open inside their context-menu provider without throwing");
  assert.equal(browser.document.activeElement, surface);
  await click(row(surface, "Alpha"));
  assert.deepEqual(selections, ["Alpha"]);
  await key(surface, "Escape");
  await act(async () => trigger.focus());
  await key(trigger, "F10", { shiftKey: true });
  surface = menu("Plain context");
  assert.equal(browser.document.activeElement, row(surface, "Alpha"), "Keyboard context opening enters the first enabled row");
  await key(browser.document.activeElement, "Escape");

  const actions = [];
  const header = {
    mutationDisabled: true, exportDisabled: true, isChannelsOpen: true,
    onRename: () => actions.push("rename"), onTogglePin: () => actions.push("pin"),
    onFind: () => actions.push("find"), onCopyId: () => actions.push("copy"),
    onExport: () => actions.push("export"), onChannels: () => actions.push("channels"),
    onHide: () => actions.push("hide"), onDelete: () => actions.push("delete"),
  };
  await view.render("header", header);
  trigger = view.container.querySelector('[aria-label="Chat actions"]');
  await act(async () => trigger.focus());
  await openWithPointer(trigger);
  surface = menu("Chat actions");
  assert.equal(browser.document.activeElement, surface);
  assert.equal(highlighted(surface).length, 0);
  await key(surface, "Enter");
  await click(row(surface, "Rename"));
  await click(row(surface, "Export"));
  await click(row(surface, "Delete"));
  assert.deepEqual(actions, [], "The real header's disabled callbacks and surface cannot select");
  await key(surface, "Escape");
  await act(async () => trigger.focus());
  await key(trigger, "ArrowDown");
  surface = menu("Chat actions");
  assert.equal(browser.document.activeElement, row(surface, "Pin"), "Controlled header opening skips disabled Rename");
  await key(browser.document.activeElement, "End");
  assert.equal(browser.document.activeElement, row(surface, "Hide from sidebar"));
  await key(browser.document.activeElement, "ArrowDown");
  assert.equal(browser.document.activeElement, row(surface, "Hide from sidebar"), "Disabled Delete is not an end or wrap target");
  await pointer(row(surface, "Copy chat ID"), "pointermove");
  await pointer(row(surface, "Copy chat ID"), "pointerout", { relatedTarget: surface });
  assert.equal(highlighted(surface).length, 0, "Mouse leave clears the real header's controlled active index");
  assert.equal(surface.querySelectorAll('[role^="menuitem"][tabindex="0"]').length, 0);
  assert.equal(row(surface, "Channels").getAttribute("role"), "menuitemcheckbox");
  assert.equal(row(surface, "Channels").getAttribute("aria-checked"), "true");
  await click(row(surface, "Channels"));
  assert.deepEqual(actions, ["channels"]);
  assert.equal(menu("Chat actions"), null);

  const rowActions = [];
  const agent = {
    agentId: "agent:one/raw", agentName: "First agent",
    onCopyConversationId: id => rowActions.push(["copy", id]),
    onHideFromSidebar: id => rowActions.push(["hide", id]),
  };
  await view.render("agent", agent);
  trigger = view.container.querySelector("button");
  await act(async () => trigger.focus());
  await key(trigger, "F10", { shiftKey: true });
  surface = menu("Agent actions");
  assert.ok(surface, "The real AgentRowActions context consumer opens with its role-based buttons");
  const copy = surface.querySelector('[role="menuitem"][aria-label="Copy conversation ID"]');
  assert.ok(copy);
  assert.equal(browser.document.activeElement, copy);
  await click(copy);
  assert.deepEqual(rowActions, [["copy", "agent:one/raw"]]);
  assert.equal(menu("Agent actions"), null);
  await dispatch(trigger, new browser.MouseEvent("contextmenu", { button: 2, clientX: 70, clientY: 90, bubbles: true, cancelable: true }));
  surface = menu("Agent actions");
  assert.ok(surface);
  await view.render("agent", { ...agent, agentId: "agent:two/raw", agentName: "Second agent" });
  await click(surface.querySelector('[role="menuitem"][aria-label="Copy conversation ID"]'));
  assert.deepEqual(rowActions, [["copy", "agent:one/raw"], ["copy", "agent:two/raw"]], "An open row's action uses the exact current opaque ID after its owner changes");
  assert.equal(menu("Agent actions"), null);
});
