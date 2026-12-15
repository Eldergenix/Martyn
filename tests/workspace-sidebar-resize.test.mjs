import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { MessageChannel } from "node:worker_threads";
import { build } from "esbuild";
import { Window } from "happy-dom";

test("sidebar resizing commits current widths and releases the active pointer on every exit", async t => {
  const browser = new Window({ url: "https://workspace.test" });
  const channels = [];
  class TestMessageChannel extends MessageChannel {
    constructor() { super(); channels.push(this); }
  }
  const globals = new Map();
  for (const [name, value] of Object.entries({ window: browser, document: browser.document, MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-sidebar-resize-"));
  let mounted;
  t.after(async () => {
    mounted?.unmount();
    await browser.happyDOM.close();
    for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    await rm(temporary, { recursive: true, force: true });
  });
  const output = path.join(temporary, "sidebar-resize.mjs");
  await build({
    stdin: { contents: `
      import { act, createElement, useRef, useState } from "react";
      import { createRoot } from "react-dom/client";
      import { WorkspaceSidebarResizeHandle } from "./frontend/src/production/codex-workspace/WorkspaceSidebarResizeHandle";
      export { act };
      export function mount() {
        const container = document.createElement("div");
        document.body.append(container);
        const root = createRoot(container);
        const record = { preview: 288, persisted: 288, previews: [], commits: [] };
        function Owner() {
          const [width, setWidth] = useState(288);
          // The shell persists its current preview onResizeEnd, including when
          // preview and commit occur during the same keyboard or pointer event.
          const currentWidth = useRef(width);
          return createElement(WorkspaceSidebarResizeHandle, {
            width,
            onResize(next) {
              currentWidth.current = next;
              record.preview = next;
              record.previews.push(next);
              setWidth(next);
            },
            onResizeEnd() {
              record.persisted = currentWidth.current;
              record.commits.push(currentWidth.current);
            },
          });
        }
        act(() => root.render(createElement(Owner)));
        let live = true;
        return { container, record, unmount() {
          if (!live) return;
          live = false;
          act(() => root.unmount());
          container.remove();
        } };
      }
    `, resolveDir: process.cwd(), loader: "tsx", sourcefile: "workspace-sidebar-resize-fixture.tsx" },
    outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", jsx: "automatic",
  });
  const { act, mount } = await import(pathToFileURL(output).href);
  mounted = mount();
  const handle = mounted.container.querySelector('[role="separator"]');
  assert.ok(handle, "The real sidebar separator mounted");
  const record = mounted.record;
  const dispatch = (target, event) => { act(() => target.dispatchEvent(event)); return event; };
  const key = (value, extra = {}) => dispatch(handle, new browser.KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, ...extra }));
  const pointer = (target, type, pointerId, clientX = 100, extra = {}) => dispatch(target, new browser.PointerEvent(type, { pointerId, clientX, button: 0, isPrimary: true, bubbles: true, cancelable: true, ...extra }));
  const assertCommitted = (width, message) => {
    assert.equal(record.preview, width, message);
    assert.equal(record.persisted, width, "The commit owner must read the latest preview");
    assert.equal(Number(handle.getAttribute("aria-valuenow")), width, "Accessible width tracks the same committed value");
  };

  act(() => handle.focus());
  for (const [value, width] of [["ArrowRight", 298], ["ArrowLeft", 288], ["Home", 238], ["ArrowLeft", 238], ["End", 468], ["ArrowRight", 468]]) {
    assert.equal(key(value).defaultPrevented, true, `${value} is handled by the separator`);
    assertCommitted(width, `${value} respects the step or bound`);
  }
  const commitsBeforeIgnoredKeys = [...record.commits];
  for (const extra of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { isComposing: true }]) {
    assert.equal(key("ArrowLeft", extra).defaultPrevented, false);
  }
  assert.deepEqual(record.commits, commitsBeforeIgnoredKeys, "Modified or composing keys cannot persist a resize");
  assertCommitted(468);
  dispatch(handle, new browser.MouseEvent("dblclick", { detail: 2, bubbles: true, cancelable: true }));
  assertCommitted(288, "Double-click restores the shared sidebar default");
  assert.deepEqual(record.commits, [298, 288, 238, 238, 468, 468, 288]);

  browser.document.body.style.cursor = "crosshair";
  browser.document.body.style.userSelect = "text";
  const assertReleased = (pointerId) => {
    assert.equal(handle.hasPointerCapture(pointerId), false, "The separator releases capture");
    assert.equal(browser.document.body.style.cursor, "crosshair", "Existing body cursor is restored");
    assert.equal(browser.document.body.style.userSelect, "text", "Existing selection behavior is restored");
  };
  pointer(handle, "pointerdown", 1, 100, { button: 2 });
  pointer(handle, "pointerdown", 2, 100, { isPrimary: false });
  assertReleased(1);
  assertReleased(2);

  const exits = [
    ["pointer cancellation", id => pointer(browser, "pointercancel", id)],
    ["lost capture", id => {
      handle.releasePointerCapture(id);
      pointer(handle, "lostpointercapture", id);
    }],
    ["Escape", () => key("Escape")],
    ["window blur", () => dispatch(browser, new browser.Event("blur"))],
  ];
  for (const [index, [label, exit]] of exits.entries()) {
    const id = 10 + index;
    const startWidth = record.preview;
    const previewsBefore = record.previews.length;
    const commitsBefore = record.commits.length;
    pointer(handle, "pointerdown", id);
    assert.equal(handle.hasPointerCapture(id), true);
    pointer(browser, "pointermove", 99, 400);
    pointer(browser, "pointercancel", 99);
    pointer(browser, "pointerup", 99, 400);
    assert.equal(record.previews.length, previewsBefore, "Another pointer cannot resize this drag");
    assert.equal(record.commits.length, commitsBefore, "Another pointer cannot finish this drag");
    assert.equal(handle.hasPointerCapture(id), true);
    pointer(browser, "pointermove", id, 115);
    assert.equal(record.preview, startWidth + 15);
    assert.equal(record.commits.length, commitsBefore, "Dragging previews without persisting each move");
    assert.equal(browser.document.body.style.cursor, "col-resize");
    assert.equal(browser.document.body.style.userSelect, "none");
    exit(id);
    assertCommitted(startWidth + 15, `${label} commits the current preview`);
    assert.equal(record.commits.length, commitsBefore + 1, `${label} commits once`);
    assertReleased(id);
    const previewsAfter = record.previews.length;
    pointer(browser, "pointermove", id, 150);
    pointer(browser, "pointerup", id, 150);
    assert.equal(record.previews.length, previewsAfter, `${label} removes the old drag listeners`);
    assert.equal(record.commits.length, commitsBefore + 1);
  }

  const startWidth = record.preview;
  const commitsBeforeUp = record.commits.length;
  pointer(handle, "pointerdown", 20);
  pointer(browser, "pointermove", 20, 110);
  assert.equal(record.preview, startWidth + 10);
  pointer(browser, "pointerup", 20, 130);
  assertCommitted(startWidth + 30, "Pointer-up commits its final coordinate, beyond the last move");
  assert.equal(record.commits.length, commitsBeforeUp + 1);
  assertReleased(20);

  // A CSS-zoomed shell reports pointer positions in rendered coordinates while
  // its persisted sidebar width remains in layout units. Viewport zoom alone
  // leaves this ratio at one, as in the preceding drags.
  const offsetWidth = Object.getOwnPropertyDescriptor(handle, "offsetWidth");
  const boundingRect = Object.getOwnPropertyDescriptor(handle, "getBoundingClientRect");
  Object.defineProperty(handle, "offsetWidth", { configurable: true, value: 16 });
  Object.defineProperty(handle, "getBoundingClientRect", { configurable: true, value: () => new browser.DOMRect(0, 0, 20, 100) });
  try {
    const beforeZoomedDrag = record.preview;
    const commitsBeforeZoomedDrag = record.commits.length;
    pointer(handle, "pointerdown", 22, 100);
    pointer(browser, "pointermove", 22, 125);
    assert.equal(record.preview, beforeZoomedDrag + 20, "Rendered displacement is converted to layout width");
    pointer(browser, "pointerup", 22, 150);
    assertCommitted(beforeZoomedDrag + 40, "The final pointer coordinate persists in the same layout units");
    assert.equal(record.commits.length, commitsBeforeZoomedDrag + 1);
    assertReleased(22);
    key("ArrowLeft");
    assertCommitted(beforeZoomedDrag + 30, "Keyboard resizing retains its ten layout-unit step under zoom");
  } finally {
    if (offsetWidth) Object.defineProperty(handle, "offsetWidth", offsetWidth);
    else delete handle.offsetWidth;
    if (boundingRect) Object.defineProperty(handle, "getBoundingClientRect", boundingRect);
    else delete handle.getBoundingClientRect;
  }

  const beforeUnmount = record.preview;
  const commitsBeforeUnmount = record.commits.length;
  pointer(handle, "pointerdown", 21);
  pointer(browser, "pointermove", 21, 120);
  mounted.unmount();
  assert.equal(record.persisted, beforeUnmount + 20, "Unmount settles the pending preview");
  assert.equal(record.commits.length, commitsBeforeUnmount + 1);
  assertReleased(21);
  const previewsAfterUnmount = record.previews.length;
  pointer(browser, "pointermove", 21, 150);
  pointer(browser, "pointerup", 21, 150);
  assert.equal(record.previews.length, previewsAfterUnmount, "Unmount removes drag listeners");
  assert.equal(record.commits.length, commitsBeforeUnmount + 1);
});
