import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { MessageChannel } from "node:worker_threads";
import { build } from "esbuild";
import { Window } from "happy-dom";

test("source controls retain exact bytes, native navigation settlement, pointer ownership, and persisted wrap", async t => {
  const browser = new Window({ url: "https://source-controls.test" });
  const formPrototype = browser.HTMLFormElement.prototype;
  const formContains = Object.getOwnPropertyDescriptor(formPrototype, "contains");
  const lineHeight = 20;
  const frames = new Map();
  let nextFrame = 0;
  const channels = [];
  class TestMessageChannel extends MessageChannel {
    constructor() { super(); channels.push(this); }
  }
  const globals = new Map();
  for (const [name, value] of Object.entries({
    window: browser, document: browser.document, Node: browser.Node,
    MessageChannel: TestMessageChannel,
    IntersectionObserver: undefined,
    ResizeObserver: class { observe() {} disconnect() {} },
    getComputedStyle: element => element.tagName === "PRE" ? { lineHeight: `${lineHeight}px`, fontSize: "12px" } : browser.getComputedStyle(element),
    requestAnimationFrame: callback => { const id = ++nextFrame; frames.set(id, callback); return id; },
    cancelAnimationFrame: id => { frames.delete(id); },
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-source-controls-"));
  let mounted;
  const preferences = new Set();
  t.after(async () => {
    mounted?.unmount();
    for (const preference of preferences) preference.unmount();
    frames.clear();
    if (formContains) Object.defineProperty(formPrototype, "contains", formContains);
    else delete formPrototype.contains;
    await browser.happyDOM.close();
    for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    await rm(temporary, { recursive: true, force: true });
  });
  // HappyDOM's form proxy binds methods to its underlying target, while its
  // parent-based NodeUtility walk encounters the proxy. Traverse actual child
  // nodes for this fixture; child-list identity also retains inclusive self.
  Object.defineProperty(formPrototype, "contains", { configurable: true, writable: true, value(node) {
    if (node == null) return false;
    const children = this.childNodes;
    if (node === this || node.childNodes === children) return true;
    const descendants = [...children];
    while (descendants.length > 0) {
      const child = descendants.pop();
      if (child === node) return true;
      descendants.push(...child.childNodes);
    }
    return false;
  } });
  const output = path.join(temporary, "source-controls.mjs");
  await build({
    stdin: { contents: `
      import { act, createElement } from "react";
      import { createRoot } from "react-dom/client";
      import { WorkspaceSourcePreview } from "./frontend/src/production/codex-workspace/WorkspaceSourcePreview";
      import { WORKSPACE_SOURCE_WRAP_KEY, useWorkspaceSourceWrapPreference } from "./frontend/src/production/codex-workspace/workspace-source-preferences";
      export { act, WORKSPACE_SOURCE_WRAP_KEY };
      export function mount(text) {
        const container = document.createElement("div");
        document.body.append(container);
        const root = createRoot(container);
        act(() => root.render(createElement(WorkspaceSourcePreview, {
          text, file: { name: "source.txt", mimeType: "text/plain" }, wrapped: false,
        })));
        return { container, unmount() { act(() => root.unmount()); container.remove(); } };
      }
      function WrapControl() {
        const [wrapped, setWrapped] = useWorkspaceSourceWrapPreference();
        return createElement("button", { "aria-pressed": wrapped, onClick: () => setWrapped(value => !value) }, "Wrap lines");
      }
      export function mountWrapPreference() {
        const container = document.createElement("div");
        document.body.append(container);
        const root = createRoot(container);
        act(() => root.render(createElement(WrapControl)));
        return { container, unmount() { act(() => root.unmount()); container.remove(); } };
      }
    `, resolveDir: process.cwd(), sourcefile: "source-controls-fixture.tsx", loader: "tsx" },
    outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", jsx: "automatic",
    loader: { ".css": "empty" },
    plugins: [{ name: "exclude-unrelated-grammar-assets", setup(build) {
      // Plain text never requests a grammar; this contract keeps the real text
      // and source controls without bundling unrelated lazy grammar assets.
      build.onLoad({ filter: /\/message-code-highlighter\.ts$/ }, () => ({ loader: "ts", contents: "export async function highlightMessageCode() { return null; }" }));
    } }],
  });
  const { act, mount, mountWrapPreference, WORKSPACE_SOURCE_WRAP_KEY } = await import(pathToFileURL(output).href);
  // Deliver only callbacks scheduled before this frame. Cancellation remains
  // effective, and callbacks scheduled during delivery belong to a later frame.
  const flushFrame = () => {
    const scheduled = [...frames];
    act(() => {
      for (const [id, callback] of scheduled) if (frames.delete(id)) callback(0);
    });
  };
  const text = "alpha\r\n\r\nbravo 😀\r\ncharlie\r\n";
  mounted = mount(text);
  const { container } = mounted;
  const host = container.querySelector('[role="region"]');
  const pre = container.querySelector("pre");
  const gutter = container.querySelector('[aria-label="Source line selection"]');
  const line = number => container.querySelector(`[aria-label="Select line ${number}"]`);
  const selected = () => [...gutter.querySelectorAll('[aria-pressed="true"]')].map(button => Number(button.textContent));
  assert.ok(host && pre && gutter);
  assert.equal(pre.querySelector("code").textContent, text);
  assert.equal(gutter.querySelectorAll("button").length, 5, "A terminal CRLF has a numbered empty final line");

  // Fixed logical-line geometry exercises routing and scroll restoration only.
  // It does not qualify browser pixels, font metrics, wrapping, or drag layout.
  Object.defineProperty(host, "clientHeight", { configurable: true, value: lineHeight });
  host.getBoundingClientRect = () => new browser.DOMRect(0, 0, 320, lineHeight);
  pre.getBoundingClientRect = () => new browser.DOMRect(0, -host.scrollTop, 320, 5 * lineHeight);
  const pointer = (target, type, pointerId, options = {}) => {
    const event = new browser.PointerEvent(type, { bubbles: true, cancelable: true, pointerId, isPrimary: true, pointerType: "mouse", button: 0, ...options });
    act(() => target.dispatchEvent(event));
    return event;
  };
  const key = (target, value, options = {}) => {
    const event = new browser.KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: value, ...options });
    act(() => target.dispatchEvent(event));
    return event;
  };
  const copy = target => {
    const values = new Map();
    const event = new browser.ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData: { setData: (type, value) => values.set(type, value) } });
    act(() => target.dispatchEvent(event));
    assert.equal(event.defaultPrevented, true, "Source selection supplies the original plain text");
    return values.get("text/plain");
  };
  const input = () => container.querySelector('[aria-label="Go to line"]');
  const editLine = value => {
    const field = input();
    assert.ok(field);
    act(() => {
      // Bypass React's value tracker as a native user edit does.
      Object.getOwnPropertyDescriptor(browser.HTMLInputElement.prototype, "value").set.call(field, value);
      field.dispatchEvent(new browser.Event("input", { bubbles: true }));
    });
  };
  const commitLine = () => {
    const field = input();
    key(field, "Enter");
    // HappyDOM does not perform implicit keyboard submission. Dispatch the
    // form submission generated by Enter; the real owner handles that event.
    act(() => field.form.requestSubmit());
  };

  pointer(line(2), "pointerdown", 1);
  pointer(line(2), "pointerup", 1);
  pointer(line(4), "pointerdown", 2, { shiftKey: true });
  pointer(line(4), "pointerup", 2);
  assert.deepEqual(selected(), [2, 3, 4]);
  assert.equal(copy(line(4)), "\r\nbravo 😀\r\ncharlie\r\n", "Shift range copy retains CRLF, an empty line, and Unicode");
  key(line(4), "End", { shiftKey: true });
  assert.deepEqual(selected(), [2, 3, 4, 5]);
  assert.equal(copy(line(5)), "\r\nbravo 😀\r\ncharlie\r\n", "The terminal empty line adds no bytes");
  key(line(5), "End");
  assert.deepEqual(selected(), [5]);
  assert.equal(copy(line(5)), "");
  key(line(5), "Home");
  key(line(1), "ArrowDown");
  key(line(2), "ArrowDown", { shiftKey: true });
  assert.deepEqual(selected(), [2, 3]);

  act(() => host.focus()); host.scrollTop = 17;
  assert.equal(key(host, "l", { metaKey: true }).defaultPrevented, true);
  assert.equal(browser.document.activeElement, input());
  editLine("-1");
  assert.deepEqual(selected(), [5], "Negative one previews the terminal empty line");
  assert.notEqual(host.scrollTop, 17);
  assert.equal(browser.document.activeElement, input(), "Typing previews a line without taking input focus");
  key(input(), "Escape");
  assert.equal(input(), null);
  assert.deepEqual(selected(), [2, 3], "Cancel restores the range from before Go to line");
  assert.equal(host.scrollTop, 17);
  assert.equal(browser.document.activeElement, host);
  assert.equal(copy(host), "\r\nbravo 😀\r\n");

  key(host, "l", { ctrlKey: true }); editLine("999"); commitLine();
  assert.equal(input(), null);
  assert.deepEqual(selected(), [5], "Commit clamps positive positions to EOF");
  assert.equal(browser.document.activeElement, host);
  assert.equal(copy(host), "");
  key(host, "l", { metaKey: true }); editLine("0"); commitLine();
  assert.equal(input().getAttribute("aria-invalid"), "true", "Zero cannot silently commit a different line");
  key(input(), "Escape");
  key(host, "l", { metaKey: true }); editLine("-999"); commitLine();
  assert.deepEqual(selected(), [1], "Commit clamps negative positions to the first line");
  assert.equal(copy(host), "alpha\r\n");

  const outside = browser.document.createElement("button");
  browser.document.body.append(outside);
  key(host, "l", { metaKey: true }); editLine("4");
  const previewScroll = host.scrollTop;
  pointer(outside, "pointerdown", 3);
  act(() => outside.focus());
  assert.ok(input() === null);
  assert.deepEqual(selected(), [4], "Outside dismissal keeps the live preview instead of rolling it back");
  assert.equal(host.scrollTop, previewScroll);
  assert.ok(browser.document.activeElement === outside, "Outside dismissal does not steal focus");

  act(() => host.focus());
  key(host, "l", { metaKey: true }); editLine("2");
  const field = input();
  const close = container.querySelector('[aria-label="Close go to line"]');
  act(() => close.focus());
  assert.ok(input() === field, "An internal form focus transition leaves Go to line open");
  act(() => field.focus());
  act(() => {
    field.dispatchEvent(new browser.FocusEvent("focusout", { bubbles: true, relatedTarget: null }));
  });
  flushFrame();
  assert.ok(input() === field, "A null-target blur is ignored when the input still owns focus");
  act(() => field.blur());
  assert.ok(input() === field, "Null-target blur defers dismissal until the next frame");
  flushFrame();
  assert.ok(input() === null, "A null-target blur closes after focus actually leaves the form");
  assert.deepEqual(selected(), [2], "Blur dismissal retains the previewed range");
  assert.ok(browser.document.activeElement !== host, "Blur dismissal does not refocus the source");

  act(() => host.focus()); host.scrollTop = 13;
  key(host, "l", { metaKey: true }); editLine("5");
  act(() => container.querySelector('[aria-label="Close go to line"]').click());
  assert.ok(input() === null);
  assert.deepEqual(selected(), [2], "Close explicitly cancels and restores the earlier range");
  assert.equal(host.scrollTop, 13);
  assert.ok(browser.document.activeElement === host);
  outside.remove();

  pointer(line(1), "pointerdown", 11);
  assert.equal(line(1).hasPointerCapture(11), true);
  pointer(line(5), "pointerdown", 12, { pointerType: "pen" });
  assert.deepEqual(selected(), [1], "A second primary device cannot replace the active gesture");
  assert.equal(line(5).hasPointerCapture(12), false);
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) pointer(line(1), type, 22);
  pointer(line(1), "pointermove", 11, { clientY: 2 * lineHeight + 1 });
  assert.deepEqual(selected(), [1, 2, 3], "Unrelated completion events leave the active pointer intact");
  pointer(line(1), "pointermove", 22, { clientY: 4 * lineHeight + 1 });
  assert.deepEqual(selected(), [1, 2, 3], "An unrelated pointer cannot extend the range");
  pointer(line(1), "pointercancel", 11);
  pointer(line(1), "pointermove", 11, { clientY: 4 * lineHeight + 1 });
  assert.deepEqual(selected(), [1, 2, 3], "Cancel preserves the last range and ends the gesture");
  pointer(line(4), "pointerdown", 13, { isPrimary: false, pointerType: "touch" });
  assert.deepEqual(selected(), [1, 2, 3], "A nonprimary pointer cannot begin a selection");
  assert.equal(line(4).hasPointerCapture(13), false);
  pointer(line(4), "pointerdown", 31);
  pointer(line(4), "pointermove", 31, { clientY: 4 * lineHeight + 1 });
  assert.deepEqual(selected(), [4, 5]);
  pointer(line(4), "lostpointercapture", 31);
  pointer(line(4), "pointermove", 31, { clientY: lineHeight + 1 });
  assert.deepEqual(selected(), [4, 5], "Lost capture preserves the range and ends the gesture");
  assert.equal(copy(line(4)), "charlie\r\n");
  pointer(line(3), "pointerdown", 41);
  pointer(line(3), "pointermove", 41, { clientY: 3 * lineHeight + 1 });
  pointer(line(3), "pointerup", 41);
  pointer(line(3), "pointermove", 41, { clientY: 4 * lineHeight + 1 });
  assert.deepEqual(selected(), [3, 4], "The matching Up ends the active gesture");
  assert.equal(browser.document.activeElement, line(4));
  assert.equal(copy(line(4)), "bravo 😀\r\ncharlie\r\n");
  assert.equal(pre.querySelector("code").textContent, text, "Interactions never rewrite the original source");
  const range = browser.document.createRange();
  range.selectNodeContents(pre.querySelector("code"));
  browser.document.getSelection().addRange(range);
  act(() => host.focus());
  assert.equal(copy(host), text, "Native source text selection takes precedence over an older gutter range");

  // Exercise the real preference hook used at FilePreview's source-only seam.
  // Provider/path owners and file bytes are never serialized into this setting.
  const mountPreference = () => { const fixture = mountWrapPreference(); preferences.add(fixture); return fixture; };
  const unmountPreference = fixture => { fixture.unmount(); preferences.delete(fixture); };
  const first = mountPreference(), second = mountPreference();
  const firstToggle = first.container.querySelector("button"), secondToggle = second.container.querySelector("button");
  assert.equal(firstToggle.getAttribute("aria-pressed"), "false");
  act(() => { firstToggle.click(); firstToggle.click(); });
  assert.equal(firstToggle.getAttribute("aria-pressed"), "false", "Rapid toggles read the current store before React rerenders");
  act(() => firstToggle.click());
  assert.equal(secondToggle.getAttribute("aria-pressed"), "true", "Mounted file tabs share the wrap preference");
  assert.equal(browser.localStorage.getItem(WORKSPACE_SOURCE_WRAP_KEY), "true");
  assert.equal(browser.localStorage.length, 1, "The preference stores only its boolean formatting value");
  unmountPreference(first); unmountPreference(second);
  const reopened = mountPreference(), reopenedToggle = reopened.container.querySelector("button");
  assert.equal(reopenedToggle.getAttribute("aria-pressed"), "true", "Wrapping survives independently keyed file preview remounts");
  act(() => {
    browser.localStorage.setItem(WORKSPACE_SOURCE_WRAP_KEY, "not-a-boolean");
    browser.dispatchEvent(new browser.StorageEvent("storage", { key: WORKSPACE_SOURCE_WRAP_KEY, newValue: "not-a-boolean", storageArea: browser.localStorage }));
  });
  assert.equal(reopenedToggle.getAttribute("aria-pressed"), "false", "Only an exact stored true enables wrapping");
  const setItem = browser.localStorage.setItem;
  let failedWrites = 0;
  try {
    // HappyDOM Storage's assignment proxy ignores method replacement; define
    // the method explicitly so this case exercises an actual write failure.
    Object.defineProperty(browser.localStorage, "setItem", { configurable: true, value: () => { failedWrites += 1; throw new Error("Storage unavailable"); } });
    act(() => reopenedToggle.click());
    assert.equal(failedWrites, 1);
    assert.equal(reopenedToggle.getAttribute("aria-pressed"), "true", "Wrapping remains usable in the current session if storage fails");
  } finally { Object.defineProperty(browser.localStorage, "setItem", { configurable: true, value: setItem }); }
});
