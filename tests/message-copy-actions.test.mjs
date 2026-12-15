import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { MessageChannel } from "node:worker_threads";
import { build } from "esbuild";
import { Window } from "happy-dom";

test("message copy actions preserve exact source, outcome and feedback lifetime", async t => {
  const browser = new Window({ url: "https://message-copy.test" });
  const channels = [];
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  const globals = new Map();
  for (const [name, value] of Object.entries({
    window: browser, document: browser.document, navigator: browser.navigator,
    HTMLElement: browser.HTMLElement, HTMLButtonElement: browser.HTMLButtonElement,
    Element: browser.Element, Node: browser.Node, MessageChannel: TestMessageChannel,
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const originalSetTimeout = browser.setTimeout;
  const originalClearTimeout = browser.clearTimeout;
  const clipboard = browser.navigator.clipboard;
  const originalWriteText = clipboard.writeText;
  const writes = [];
  clipboard.writeText = text => {
    const receipt = deferred();
    writes.push({ text, receipt });
    return receipt.promise;
  };
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-message-copy-"));
  const mounted = new Set();
  t.after(async () => {
    try {
      for (const view of [...mounted]) await view.dispose();
    } finally {
      t.mock.timers.reset();
      browser.setTimeout = originalSetTimeout;
      browser.clearTimeout = originalClearTimeout;
      clipboard.writeText = originalWriteText;
      try {
        await browser.happyDOM.close();
      } finally {
        for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
        for (const [name, descriptor] of globals) {
          if (descriptor) Object.defineProperty(globalThis, name, descriptor);
          else delete globalThis[name];
        }
        await rm(temporary, { recursive: true, force: true });
      }
    }
  });
  const output = path.join(temporary, "message-copy.mjs");
  await build({
    stdin: { contents: `
      import { act, createElement } from "react";
      import { createRoot } from "react-dom/client";
      import { MessageCopyButton, MessageCopyFeedback, useMessageCopyAction }
        from "./frontend/src/recovered/features/conversation/cards/transcript-card/message-copy-action";
      export { act };
      function CopyView({ label = "Copy response", ...model }) {
        const action = useMessageCopyAction(model);
        return createElement("section", null,
          createElement(MessageCopyButton, { action, label }),
          createElement(MessageCopyFeedback, { action }));
      }
      export async function mount(props) {
        const container = document.createElement("div"); document.body.append(container);
        const root = createRoot(container);
        const render = next => act(async () => root.render(createElement(CopyView, next)));
        await render(props);
        let live = true;
        return { container, render, async unmount() {
          if (!live) return;
          live = false; await act(async () => root.unmount()); container.remove();
        } };
      }
    `, resolveDir: process.cwd(), sourcefile: "message-copy-fixture.tsx", loader: "tsx" },
    outfile: output, bundle: true, format: "esm", platform: "node", target: "node22",
    jsx: "automatic", loader: { ".css": "empty" },
  });
  const { act, mount } = await import(pathToFileURL(output).href);
  // Delegate only the hook's explicit window timeout to the existing node:test clock.
  // React's MessageChannel/setImmediate scheduling remains real.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  browser.setTimeout = (...args) => globalThis.setTimeout(...args);
  browser.clearTimeout = handle => globalThis.clearTimeout(handle);

  const originalText = "  Authored response\r\n\t[Source](https://example.test/report?a=1&b=2)\n";
  async function fixture(child, initial = {}) {
    let options = { ownerKey: "account-one:chat-one:message-one", text: originalText, enabled: true, ...initial };
    const calls = [];
    const model = () => {
      const { text, label = "Copy response", ...scope } = options;
      const sourceIdentity = Object.hasOwn(scope, "sourceIdentity") ? scope.sourceIdentity : text;
      return { ...scope, sourceIdentity, label, onCopy: () => {
        const promise = clipboard.writeText(text);
        calls.push({ ownerKey: scope.ownerKey, sourceIdentity, ...writes.at(-1) });
        return promise;
      } };
    };
    const render = await mount(model());
    const view = { ...render, calls,
      button() { return render.container.querySelector("button"); },
      feedback() { return render.container.querySelector('[role="status"]').textContent; },
      async update(next) { options = { ...options, ...next }; await render.render(model()); },
      async dispose() { await render.unmount(); mounted.delete(view); },
    };
    mounted.add(view);
    child.after(() => view.dispose());
    return view;
  }
  const click = view => act(() => view.button().click());
  const tick = milliseconds => act(() => t.mock.timers.tick(milliseconds));
  const assertReady = (view, label = "Copy response") => {
    assert.equal(view.button().getAttribute("aria-label"), label);
    assert.equal(view.button().getAttribute("aria-busy"), null);
    assert.equal(view.button().querySelector("svg").dataset.codexIcon, "message-copy");
    assert.equal(view.feedback(), "");
  };

  await t.test("one click starts the exact clipboard write and duplicate handlers cannot replay it", async child => {
    const view = await fixture(child);
    const button = view.button();
    const before = writes.length;
    await act(async () => {
      button.click();
      assert.equal(writes.length, before + 1, "Clipboard starts synchronously inside the click activation");
      button.click();
      assert.equal(view.calls.length, 1, "Two clicks before a React commit share one flight");
      view.calls[0].receipt.resolve(undefined);
      await Promise.resolve();
      button.click();
      assert.equal(view.calls.length, 1, "A still-attached old handler cannot replay after synchronous success settlement");
    });
    assert.equal(view.calls[0].text, originalText, "Copy preserves authored whitespace and source URL bytes");
    assert.equal(view.calls[0].ownerKey, "account-one:chat-one:message-one");
    assert.equal(button.getAttribute("aria-label"), "Copied");
    assert.equal(button.querySelector("svg").dataset.codexIcon, "message-copied");
    assert.equal(button.textContent, "", "Success replaces the glyph without inserting visible Copied text");
    assert.equal(view.feedback(), "Message copied");
    click(view);
    assert.equal(view.calls.length, 1, "The displayed success state does not repeat the clipboard operation");
  });

  await t.test("pending, false and rejected writes remain honest and permit an explicit retry", async child => {
    const view = await fixture(child);
    for (const outcome of ["false", "rejected"]) {
      click(view);
      const call = view.calls.at(-1);
      assert.equal(view.button().getAttribute("aria-busy"), "true");
      assert.equal(view.button().getAttribute("aria-disabled"), "true");
      const count = view.calls.length;
      click(view);
      assert.equal(view.calls.length, count);
      await act(async () => {
        if (outcome === "false") call.receipt.resolve(false);
        else call.receipt.reject(new Error("Clipboard permission denied"));
      });
      assert.equal(view.button().getAttribute("aria-label"), "Copy response");
      assert.equal(view.button().getAttribute("aria-busy"), null);
      assert.equal(view.button().querySelector("svg").dataset.codexIcon, "message-copy");
      assert.doesNotMatch(view.feedback(), /copied/i);
      assert.match(view.feedback(), /Could not copy/);
    }
    click(view);
    assert.equal(view.calls.length, 3);
    assert.ok(view.calls.every(call => call.text === originalText));
    await act(async () => view.calls[2].receipt.resolve(true));
    assert.equal(view.button().getAttribute("aria-label"), "Copied");
  });

  await t.test("owner, source and permission changes suppress an old operation's success", async child => {
    for (const change of [{ ownerKey: "account-two:chat-two:message-one" },
      { text: "Replacement source with a different citation\n" }, { enabled: false }]) {
      const view = await fixture(child);
      click(view);
      const old = view.calls[0];
      await view.update(change);
      assert.equal(view.button().getAttribute("aria-label"), "Copy response");
      assert.equal(view.feedback(), "");
      await act(async () => old.receipt.resolve(true));
      assertReady(view);
      assert.equal(old.text, originalText);
      assert.equal(old.ownerKey, "account-one:chat-one:message-one");
      click(view);
      if (change.enabled === false) {
        assert.equal(view.calls.length, 1, "A disabled current owner cannot start another write");
      } else {
        assert.equal(view.calls.length, 2);
        const current = view.calls[1];
        assert.equal(current.text, change.text ?? originalText);
        assert.equal(current.ownerKey, change.ownerKey ?? old.ownerKey);
        await act(async () => current.receipt.resolve(true));
        assert.equal(view.button().getAttribute("aria-label"), "Copied");
        await view.update({ ownerKey: `${current.ownerKey}:replacement` });
        assertReady(view);
      }
      await view.dispose();
    }
  });

  await t.test("settlement after unmount cannot change a new copy owner even with reused identities", async child => {
    const old = await fixture(child);
    click(old);
    const oldReceipt = old.calls[0].receipt;
    await old.dispose();
    assert.equal(old.container.isConnected, false);
    const current = await fixture(child);
    assertReady(current);
    click(current);
    await act(async () => oldReceipt.resolve(true));
    assert.equal(current.button().getAttribute("aria-busy"), "true");
    assert.equal(current.button().getAttribute("aria-label"), "Copy response");
    assert.equal(current.feedback(), "");
    assert.equal(current.calls.length, 1);
    await act(async () => current.calls[0].receipt.resolve(true));
    assert.equal(current.button().getAttribute("aria-label"), "Copied");
  });

  await t.test("assistant and user checks expire at their supplied feedback durations", async child => {
    const assistant = await fixture(child);
    const user = await fixture(child, { ownerKey: "account-one:chat-one:user-one", label: "Copy", copiedDuration: 1_500 });
    click(assistant); click(user);
    await act(async () => { assistant.calls[0].receipt.resolve(true); user.calls[0].receipt.resolve(true); });
    tick(1_499);
    assert.equal(assistant.button().getAttribute("aria-label"), "Copied");
    assert.equal(user.button().getAttribute("aria-label"), "Copied");
    tick(1);
    assertReady(user, "Copy");
    assert.equal(assistant.button().getAttribute("aria-label"), "Copied");
    tick(499);
    assert.equal(assistant.button().getAttribute("aria-label"), "Copied");
    tick(1);
    assertReady(assistant);
    click(user);
    assert.equal(user.calls.length, 2, "Expiration restores the real Copy action");
    await act(async () => user.calls[1].receipt.resolve(false));
  });
});

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test("approval detail copy retains exact bytes and guards receipt, source and disposal", async t => {
  const browser = new Window({ url: "https://approval-detail-copy.test" });
  const channels = [], globals = new Map();
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  for (const [name, value] of Object.entries({ window: browser, document: browser.document, navigator: browser.navigator,
    HTMLElement: browser.HTMLElement, Element: browser.Element, Node: browser.Node, MessageChannel: TestMessageChannel,
    IS_REACT_ACT_ENVIRONMENT: true })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-approval-detail-copy-"));
  let view;
  t.after(async () => {
    try { await view?.unmount(); }
    finally {
      t.mock.timers.reset();
      await browser.happyDOM.close();
      for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
      for (const [name, descriptor] of globals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
      }
      await rm(temporary, { recursive: true, force: true });
    }
  });
  const output = path.join(temporary, "approval-detail-copy.mjs");
  await build({ stdin: { contents: `
    import { act, createElement } from "react";
    import { createRoot } from "react-dom/client";
    import { ApprovalDetail } from "./frontend/src/recovered/features/permissions/approval-presentation";
    export { act };
    export async function mount(props) {
      const container = document.createElement("div"); document.body.append(container);
      const root = createRoot(container);
      const render = next => act(async () => root.render(createElement(ApprovalDetail, next)));
      await render(props);
      let live = true;
      return { container, render, async unmount() {
        if (!live) return; live = false;
        await act(async () => root.unmount()); container.remove();
      } };
    }
  `, resolveDir: process.cwd(), sourcefile: "approval-detail-copy-fixture.tsx", loader: "tsx" },
    outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", jsx: "automatic", loader: { ".css": "empty" } });
  const { act, mount } = await import(pathToFileURL(output).href);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  browser.setTimeout = (...args) => globalThis.setTimeout(...args);
  browser.clearTimeout = handle => globalThis.clearTimeout(handle);
  const writes = [];
  browser.navigator.clipboard.writeText = text => {
    const receipt = deferred(); writes.push({ text, receipt }); return receipt.promise;
  };
  const source = "  printf 'authored value'\r\n\t[URL](https://example.test/exact?owner=one)\n";
  const props = { label: "Exact saved command", children: source };
  view = await mount(props);
  const button = () => view.container.querySelector("button");
  const feedback = () => view.container.querySelector('[role="status"]').textContent;
  const click = () => act(() => button().click());
  const tick = milliseconds => act(() => t.mock.timers.tick(milliseconds));

  await act(async () => {
    button().click(); button().click();
    assert.equal(writes.length, 1, "duplicate events share one clipboard operation before React commits");
    assert.equal(writes[0].text, source);
    writes[0].receipt.resolve(); await Promise.resolve(); button().click();
    assert.equal(writes.length, 1, "a retained pre-settlement handler cannot repeat the successful write");
  });
  assert.match(feedback(), /copied to clipboard/);
  click(); tick(1_999); click();
  assert.equal(writes.length, 1, "the full two-second receipt suppresses repeated writes");
  tick(1); click();
  assert.equal(writes.length, 2, "the real copy action returns after its receipt expires");
  await act(async () => writes[1].receipt.reject(new Error("Clipboard unavailable")));
  assert.match(feedback(), /could not be copied/);
  click(); assert.equal(writes[2].text, source);
  const replacement = { label: "Complete saved UTF-8 file contents", children: "Replacement\n\tUTF-8 contents" };
  await view.render(replacement);
  await act(async () => writes[2].receipt.resolve());
  assert.equal(feedback(), "", "the retired command receipt cannot confirm replacement contents");
  click(); assert.equal(writes[3].text, replacement.children);
  const oldButton = button();
  await view.unmount();
  view = await mount(replacement);
  click();
  await act(async () => { writes[3].receipt.resolve(); oldButton.click(); });
  assert.equal(feedback(), "", "a disposed review cannot settle the replacement review’s copy");
  assert.equal(button().getAttribute("aria-busy"), "true");
  assert.equal(writes.length, 5, "a detached old control cannot create another clipboard write");
  await act(async () => writes[4].receipt.resolve());
  assert.match(feedback(), /^Complete saved UTF-8 file contents copied/);
  await view.render({ ...replacement, children: "" });
  assert.equal(button(), null, "an empty detail does not expose a copy action");
});
