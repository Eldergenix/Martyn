import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { MessageChannel } from "node:worker_threads";
import { build } from "esbuild";
import { Window } from "happy-dom";

test("saved approval shortcuts act only on the exact focused current request", async t => {
  const browser = new Window({ url: "https://approval-keyboard.test" });
  const channels = [];
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  const globals = new Map();
  for (const [name, value] of Object.entries({
    window: browser, document: browser.document, navigator: browser.navigator,
    HTMLElement: browser.HTMLElement, HTMLButtonElement: browser.HTMLButtonElement,
    HTMLDetailsElement: browser.HTMLDetailsElement, Element: browser.Element, Node: browser.Node,
    MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  browser.document.hasFocus = () => true;
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-approval-keyboard-"));
  const mounted = new Set();
  t.after(async () => {
    for (const view of mounted) await view.dispose();
    await browser.happyDOM.close();
    for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    await rm(temporary, { recursive: true, force: true });
  });
  const output = path.join(temporary, "approval-keyboard.mjs");
  await build({
    stdin: { contents: `
      import { act, createElement } from "react";
      import { createRoot } from "react-dom/client";
      import { PraxaApprovalPanel } from "./frontend/src/production/codex-workspace/PraxaApprovalPanel";
      export { parsePraxaApprovalSnapshot, parsePraxaApprovalView, parsePraxaApprovalReview } from "./source/shared/praxa-approvals";
      export { act };
      export async function mount(props) {
        const container = document.createElement("div"); document.body.append(container);
        const root = createRoot(container);
        const render = next => act(async () => root.render(createElement(PraxaApprovalPanel, next)));
        await render(props);
        let live = true;
        return { container, render, async unmount() {
          if (!live) return;
          live = false; await act(async () => root.unmount()); container.remove();
        } };
      }
    `, resolveDir: process.cwd(), sourcefile: "approval-keyboard-fixture.tsx", loader: "tsx" },
    outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", jsx: "automatic", loader: { ".css": "empty" },
  });
  const { act, mount, parsePraxaApprovalSnapshot, parsePraxaApprovalView, parsePraxaApprovalReview } = await import(pathToFileURL(output).href);
  const agentId = "desktop-one";
  const privateCommand = "printf '%s' 'private-saved-argument'";
  const pending = (id = "approval-one", overrides = {}) => {
    const item = {
      id, productId: "product-one", conversationId: "conversation-one", operationId: `operation-${id}`,
      revision: 7, state: "pending", expiresAt: new Date(Date.now() + 600_000).toISOString(),
      actionFingerprint: `action-${id}`, snapshotFingerprint: `snapshot-${id}`,
      summary: "Run the saved command on Praxa’s Computer",
      details: [{ label: "Action", value: "computer · exec" }, { label: "Computer", value: "computer-one" }, { label: "Generation", value: "generation-one" }],
      commandPreview: "printf [private values omitted]", previewRedacted: true, reviewKind: "exec", requiresReveal: true,
      reviewNotice: "Review the entire original command, including hidden content, before approving this saved action.",
      operationRevision: 11, operationState: "waiting_for_approval", canDecide: true, canApprove: true, canResume: false, canReconcile: false,
      ...overrides,
    };
    item.operationIdentity = createHash("sha256").update(JSON.stringify([
      item.operationId, item.conversationId, null,
      { kind: "computer", id: "computer-one", generation: "generation-one", revision: 1 },
      "computer", "exec", item.actionFingerprint, item.snapshotFingerprint, `original-key-${id}`,
      null, null, null, item.id, null,
    ])).digest("hex");
    assert.ok(parsePraxaApprovalView(item), "The actual renderer parser must accept the saved public projection");
    return item;
  };
  const args = item => ({ agentId, approvalId: item.id, operationId: item.operationId,
    expectedRevision: item.revision, expectedOperationRevision: item.operationRevision,
    actionFingerprint: item.actionFingerprint, snapshotFingerprint: item.snapshotFingerprint, operationIdentity: item.operationIdentity });
  const review = item => ({ approvalId: item.id, operationId: item.operationId, operationIdentity: item.operationIdentity,
    revision: item.revision, operationRevision: item.operationRevision, actionFingerprint: item.actionFingerprint,
    snapshotFingerprint: item.snapshotFingerprint, productId: item.productId, conversationId: item.conversationId,
    command: privateCommand, environmentKeys: [] });
  const settled = (item, decision) => ({ ...item, state: decision === "approve" ? "approved" : "denied",
    revision: item.revision + 1, operationRevision: item.operationRevision + 1,
    operationState: decision === "approve" ? "completed" : "cancelled", canDecide: false, canApprove: false, canResume: false, canReconcile: false });
  const deferred = () => {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  };
  const key = (target, value, extra = {}) => {
    const event = new browser.KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, ...extra });
    act(() => target.dispatchEvent(event));
    return event;
  };
  const focus = target => act(() => target.focus());
  const callsFor = (view, method) => view.calls.filter(call => call.method === method);
  async function fixture(t, initial = [pending()]) {
    let items = initial;
    const calls = [], listeners = new Set();
    const client = {
      call(method, payload, options) {
        const request = { method, payload, signal: options?.signal };
        calls.push(request);
        if (method === "getPraxaApprovals") {
          assert.deepEqual(payload, { agentId });
          const snapshot = { conversationId: items[0].conversationId, items: structuredClone(items) };
          assert.ok(parsePraxaApprovalSnapshot(snapshot));
          return Promise.resolve(snapshot);
        }
        assert.ok(["revealPraxaApproval", "decidePraxaApproval", "resumePraxaApprovedOperation", "reconcilePraxaApprovalOperation"].includes(method), `Unexpected approval RPC ${method}`);
        request.receipt = deferred();
        return request.receipt.promise;
      },
      subscribeTransport(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    };
    let props = { client, accountKey: "account-one:generation-one", agentId, connected: true, watch: false, showHistory: false };
    const mountedPanel = await mount(props);
    const view = { ...mountedPanel, calls,
      cards() { return [...mountedPanel.container.querySelectorAll("article")]; },
      async update(next, nextItems = items) { items = nextItems; props = { ...props, ...next }; await mountedPanel.render(props); },
      async disconnect() { await act(async () => { for (const listener of listeners) listener("down"); }); await view.update({ connected: false }); },
      async refresh(nextItems = items) {
        items = nextItems;
        const button = mountedPanel.container.querySelector('[aria-label="Refresh this saved action’s status"]')
          ?? mountedPanel.container.querySelector('[aria-label="Refresh saved approvals"]');
        await act(async () => button.click());
      },
      async dispose() { await mountedPanel.unmount(); mounted.delete(view); },
    };
    mounted.add(view); t.after(() => view.dispose());
    assert.equal(view.cards().length, initial.length);
    return view;
  }

  await t.test("Enter reveals once and only an exact matching review can enable one approval", async t => {
    const item = pending(), view = await fixture(t, [item]);
    const card = view.cards()[0]; focus(card);
    key(card, "Enter"); key(card, "Enter"); key(card, "Escape");
    assert.equal(callsFor(view, "revealPraxaApproval").length, 1, "The pending reveal cannot dispatch a second shortcut action");
    assert.equal(callsFor(view, "decidePraxaApproval").length, 0, "Enter must not approve a private preview");
    assert.deepEqual(callsFor(view, "revealPraxaApproval")[0].payload, args(item));
    assert.equal(card.getAttribute("aria-busy"), "true");
    const wrong = { ...review(item), snapshotFingerprint: "changed-private-snapshot" };
    assert.equal(parsePraxaApprovalReview(wrong, item), null);
    await act(async () => callsFor(view, "revealPraxaApproval")[0].receipt.resolve(wrong));
    focus(card); key(card, "Enter"); key(card, "Escape");
    assert.equal(callsFor(view, "decidePraxaApproval").length, 0, "A mismatched reveal leaves this action fenced until refresh");
    assert.equal(callsFor(view, "revealPraxaApproval").length, 1);
    await view.refresh();
    focus(card); key(card, "Enter");
    const exactReview = review(item); assert.ok(parsePraxaApprovalReview(exactReview, item));
    await act(async () => callsFor(view, "revealPraxaApproval")[1].receipt.resolve(exactReview));
    assert.match(view.container.querySelector('[aria-label="Exact saved action"]').textContent, /private-saved-argument/);
    const details = card.querySelector("details");
    await act(async () => {
      details.open = false;
      card.focus();
      card.dispatchEvent(new browser.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      assert.equal(callsFor(view, "decidePraxaApproval").length, 0, "Closing the exact review blocks approval before the queued toggle clears React state");
      await new Promise(resolve => browser.setTimeout(resolve, 0));
    });
    assert.equal(view.container.querySelector('[aria-label="Exact saved action"]'), null, "Closing Details invalidates the private review");
    focus(card); key(card, "Enter");
    assert.equal(callsFor(view, "revealPraxaApproval").length, 3, "A closed private review must be revealed again before approval");
    await act(async () => callsFor(view, "revealPraxaApproval")[2].receipt.resolve(exactReview));
    focus(card); key(card, "Enter"); key(card, "Enter");
    assert.equal(callsFor(view, "decidePraxaApproval").length, 1);
    assert.deepEqual(callsFor(view, "decidePraxaApproval")[0].payload, { ...args(item), decision: "approve" });
    await act(async () => callsFor(view, "decidePraxaApproval")[0].receipt.resolve(settled(item, "approve")));
    focus(card); key(card, "Enter"); key(card, "Escape");
    assert.equal(callsFor(view, "decidePraxaApproval").length, 1, "A settled approval cannot receive another decision");
    assert.equal(callsFor(view, "resumePraxaApprovedOperation").length, 0);
  });

  await t.test("focused Deny keeps native Enter activation and Escape denies only the other focused card", async t => {
    const first = pending(), second = pending("approval-two"), view = await fixture(t, [first, second]);
    const [firstCard, secondCard] = view.cards();
    const deny = firstCard.querySelector('[aria-label="Deny this saved action"]'); focus(deny);
    assert.equal(key(deny, "Enter").defaultPrevented, false, "The panel must leave Enter on a real Deny button alone");
    assert.equal(callsFor(view, "decidePraxaApproval").length, 0);
    // HappyDOM does not synthesize a button click from keydown; this is its native activation leg.
    act(() => deny.click());
    assert.deepEqual(callsFor(view, "decidePraxaApproval")[0].payload, { ...args(first), decision: "deny" });
    await act(async () => callsFor(view, "decidePraxaApproval")[0].receipt.resolve(settled(first, "deny")));
    focus(secondCard); key(secondCard, "Escape"); key(secondCard, "Escape");
    assert.equal(callsFor(view, "decidePraxaApproval").length, 2);
    assert.deepEqual(callsFor(view, "decidePraxaApproval")[1].payload, { ...args(second), decision: "deny" });
    assert.equal(callsFor(view, "revealPraxaApproval").length, 0, "Deny never reveals private contents");
    await act(async () => callsFor(view, "decidePraxaApproval")[1].receipt.resolve(settled(second, "deny")));
  });

  await t.test("IME, held keys, modifiers, editable fields, overlays and off-card focus cannot dispatch", async t => {
    const view = await fixture(t), card = view.cards()[0]; focus(card);
    for (const extra of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }, { ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }]) {
      for (const value of ["Enter", "Escape"]) key(card, value, extra);
    }
    for (const tag of ["input", "textarea", "div"]) {
      const editable = browser.document.createElement(tag);
      if (tag === "div") { editable.setAttribute("contenteditable", "true"); editable.tabIndex = 0; }
      card.append(editable); focus(editable); key(editable, "Enter"); key(editable, "Escape"); editable.remove();
    }
    for (const role of ["dialog", "menu"]) {
      const overlay = browser.document.createElement("div"); overlay.setAttribute("role", role);
      if (role === "dialog") { overlay.setAttribute("aria-modal", "true"); overlay.setAttribute("data-ui-dialog-root", ""); }
      else overlay.setAttribute("data-sand-floating-surface", "true");
      browser.document.body.append(overlay); overlay.append(view.container);
      focus(card); key(card, "Enter"); key(card, "Escape");
      browser.document.body.append(view.container); overlay.remove();
    }
    const outside = browser.document.createElement("input"); browser.document.body.append(outside); focus(outside);
    key(card, "Enter"); key(card, "Escape"); key(outside, "Enter"); key(outside, "Escape"); outside.remove();
    const header = view.container.querySelector('[aria-label="Refresh saved approvals"]'); focus(header); key(header, "Enter"); key(header, "Escape");
    assert.equal(view.calls.length, 1, "Only the initial read is allowed across every ignored keyboard target");
  });

  await t.test("fresh expiry and disconnection block shortcuts before the renderer can refresh its status", async t => {
    const item = pending(), view = await fixture(t, [item]), card = view.cards()[0];
    const previousNow = Date.now;
    try {
      Date.now = () => Date.parse(item.expiresAt) + 1;
      focus(card); key(card, "Enter"); key(card, "Escape");
      assert.equal(view.calls.length, 1, "Expiry is checked at dispatch, independently of the existing display timer");
    } finally { Date.now = previousNow; }
    await view.disconnect(); focus(card); key(card, "Enter"); key(card, "Escape");
    assert.equal(view.calls.length, 1, "Disconnected scope cannot reveal or decide");
  });

  await t.test("an unconfirmed decision requires saved-status recovery and never blindly replays", async t => {
    const item = pending(), view = await fixture(t, [item]), card = view.cards()[0]; focus(card);
    key(card, "Escape");
    assert.deepEqual(callsFor(view, "decidePraxaApproval")[0].payload, { ...args(item), decision: "deny" });
    await act(async () => callsFor(view, "decidePraxaApproval")[0].receipt.reject(new Error("Connection lost after decision dispatch")));
    focus(card); key(card, "Escape"); key(card, "Enter");
    assert.equal(callsFor(view, "decidePraxaApproval").length, 1);
    assert.equal(callsFor(view, "revealPraxaApproval").length, 0);
    assert.ok(view.container.querySelector('[aria-label="Refresh this saved action’s status"]'), "Recovery reads saved status rather than offering decision replay");
    const unknown = { ...item, state: "approved", revision: item.revision + 1, operationRevision: item.operationRevision + 1,
      operationState: "outcome_unknown", canDecide: false, canApprove: false, canReconcile: true };
    await view.refresh([unknown]); focus(card); key(card, "Enter"); key(card, "Escape");
    assert.equal(callsFor(view, "getPraxaApprovals").length, 2);
    assert.equal(callsFor(view, "decidePraxaApproval").length, 1);
    assert.equal(callsFor(view, "reconcilePraxaApprovalOperation").length, 0, "A pending-only shortcut cannot silently reconcile an uncertain operation");
  });

  await t.test("account and generation replacement aborts the old owner and ignores its late receipt", async t => {
    const previous = pending(), view = await fixture(t, [previous]), oldCard = view.cards()[0]; focus(oldCard); key(oldCard, "Escape");
    const oldDecision = callsFor(view, "decidePraxaApproval")[0];
    const replacement = pending(previous.id, { productId: "product-two", conversationId: "conversation-two", revision: 13, operationRevision: 19,
      actionFingerprint: "replacement-action", snapshotFingerprint: "replacement-snapshot" });
    await view.update({ accountKey: "account-two:generation-two" }, [replacement]);
    assert.equal(oldDecision.signal.aborted, true);
    assert.equal(oldCard.isConnected, false);
    await act(async () => oldDecision.receipt.resolve(settled(previous, "deny")));
    const card = view.cards()[0];
    assert.equal(card.dataset.state, "pending", "The old account receipt cannot settle its replacement request");
    focus(card); key(card, "Escape"); key(card, "Escape");
    assert.equal(callsFor(view, "decidePraxaApproval").length, 2);
    assert.deepEqual(callsFor(view, "decidePraxaApproval")[1].payload, { ...args(replacement), decision: "deny" });
    await act(async () => callsFor(view, "decidePraxaApproval")[1].receipt.resolve(settled(replacement, "deny")));
  });
});

test("local approval split choices and Escape retain the exact request and focus", async t => {
  const browser = new Window({ url: "https://local-approval-keyboard.test" });
  const channels = [];
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  const globals = new Map();
  for (const [name, value] of Object.entries({
    window: browser, document: browser.document, navigator: browser.navigator,
    HTMLElement: browser.HTMLElement, HTMLButtonElement: browser.HTMLButtonElement,
    HTMLInputElement: browser.HTMLInputElement, HTMLTextAreaElement: browser.HTMLTextAreaElement,
    HTMLSelectElement: browser.HTMLSelectElement, HTMLDetailsElement: browser.HTMLDetailsElement,
    Element: browser.Element, Node: browser.Node, KeyboardEvent: browser.KeyboardEvent,
    MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  browser.document.hasFocus = () => true;
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-local-approval-keyboard-"));
  const mounted = new Set();
  t.after(async () => {
    for (const view of mounted) await view.dispose();
    await browser.happyDOM.close();
    for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    await rm(temporary, { recursive: true, force: true });
  });
  const output = path.join(temporary, "local-approval-keyboard.mjs");
  await build({
    stdin: { contents: `
      import { act, createElement } from "react";
      import { createRoot } from "react-dom/client";
      import { LocalToolPermissionPrompt } from "./frontend/src/recovered/features/permissions/local-tool/view";
      import { TranscriptCardLeafProvider } from "./frontend/src/recovered/features/conversation/cards/transcript-card/views/shared";
      import { AutoReviewApprovalTranscriptCard } from "./frontend/src/recovered/features/conversation/cards/transcript-card/views/auto-review-approval";
      export { createAutoReviewApprovalActions } from "./frontend/src/recovered/features/conversation/cards/transcript-card/auto-review-actions";
      export { act };
      async function mountElement(renderElement, props) {
        const container = document.createElement("div"); document.body.append(container);
        const root = createRoot(container);
        const render = next => act(async () => root.render(renderElement(next)));
        await render(props);
        let live = true;
        return { container, render, async unmount() {
          if (!live) return;
          live = false; await act(async () => root.unmount()); container.remove();
        } };
      }
      export const mount = props => mountElement(next => createElement(LocalToolPermissionPrompt, next), props);
      export const mountReview = props => mountElement(next => createElement(TranscriptCardLeafProvider, { value: next.providers },
        createElement(AutoReviewApprovalTranscriptCard, { entry: next.entry })), props);
    `, resolveDir: process.cwd(), sourcefile: "local-approval-keyboard-fixture.tsx", loader: "tsx" },
    outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", jsx: "automatic", loader: { ".css": "empty" },
  });
  const { act, mount, mountReview, createAutoReviewApprovalActions } = await import(pathToFileURL(output).href);
  const deferred = () => {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  };
  const focus = target => act(() => target.focus());
  const click = target => act(async () => target.click());
  const key = (target, value, extra = {}) => {
    const event = new browser.KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, ...extra });
    act(() => target.dispatchEvent(event));
    return event;
  };
  const isDisabled = target => target.disabled === true || target.getAttribute("aria-disabled") === "true";
  let sequence = 0;
  async function fixture(t, overrides = {}) {
    const identity = ++sequence;
    const scopeKey = `account-local:computer-${identity}:generation-7`;
    const settings = [], records = [], resolutions = [];
    const permissionListeners = new Set(), ceilingListeners = new Set();
    let permission = { status: "ready", value: "ask" }, ceiling = { status: "ready", value: null };
    const store = {
      snapshots: { get: () => permission, subscribe(listener) { permissionListeners.add(listener); return () => permissionListeners.delete(listener); } },
      ceilingSnapshots: { get: () => ceiling, subscribe(listener) { ceilingListeners.add(listener); return () => ceilingListeners.delete(listener); } },
      load: () => Promise.resolve(), loadCeiling: () => Promise.resolve(), noteReconnect() {},
      setPermission(value) {
        settings.push({ scopeKey, value }); permission = { status: "ready", value };
        for (const listener of permissionListeners) listener();
        return Promise.resolve(value);
      },
      recordApproval(requestId, action, target) { records.push({ scopeKey, requestId, action, target }); return Promise.resolve(); },
      clearApprovals: () => Promise.resolve(),
      dispose() { permissionListeners.clear(); ceilingListeners.clear(); },
    };
    const ask = Object.freeze({ requestId: `local-request-${identity}`, status: "pending", action: "run-command",
      target: "  printf '%s' 'original ; quoted argument'\n", description: "Run the exact original local command." });
    let props = { entryId: `local-entry-${identity}`, agentId: `local-agent-${identity}`, ask, store, scopeKey,
      transportState: "connected", isEscapeTarget: true,
      resolveLocalToolPermission(payload) {
        const request = { scopeKey, payload, receipt: deferred() };
        resolutions.push(request); return request.receipt.promise;
      }, ...overrides };
    const mountedPrompt = await mount(props);
    const view = { ...mountedPrompt, settings, records, resolutions, scopeKey,
      get props() { return props; },
      card() { return view.container.querySelector(".sand-local-tool-permission-prompt"); },
      menu() { return browser.document.querySelector('[role="menu"]'); },
      async update(next) { props = { ...props, ...next }; await mountedPrompt.render(props); },
      async setCeiling(next) { await act(async () => { ceiling = next; for (const listener of ceilingListeners) listener(); }); },
      async dispose() { await mountedPrompt.unmount(); store.dispose(); mounted.delete(view); },
    };
    mounted.add(view); t.after(() => view.dispose());
    assert.ok(view.card(), "Mount the actual local permission prompt, not a copied action harness");
    return view;
  }
  const expectedResolution = (view, resolution) => ({ entryId: view.props.entryId, requestId: view.props.ask.requestId, agentId: view.props.agentId, resolution });
  async function options(view, primaryResolution = "allow-once") {
    const trigger = view.container.querySelector('[aria-label="Approval options"]');
    assert.ok(trigger && !isDisabled(trigger), "The actual split button must expose its supported approval options");
    focus(trigger); await click(trigger);
    const menu = view.menu(); assert.ok(menu);
    assert.equal(browser.document.getElementById(trigger.getAttribute("aria-controls")), menu, "The actual trigger controls the menu surface");
    assert.equal(browser.document.activeElement, menu, "Pointer opening focuses the menu surface before selecting a row");
    const items = [...menu.querySelectorAll('[role="menuitem"]')];
    assert.equal(items[0]?.dataset.resolution, primaryResolution, "The first ordinary menu action approves only this request");
    return { trigger, menu, items, choice: resolution => {
      const item = menu.querySelector(`[role="menuitem"][data-resolution="${resolution}"]`);
      assert.ok(item, `Missing supported local choice ${resolution}`); return item;
    } };
  }

  await t.test("Escape respects IME, held keys, editors and external surfaces before denying once", async t => {
    const view = await fixture(t), card = view.card(); focus(card);
    for (const extra of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }, { ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }]) key(card, "Escape", extra);
    for (const tag of ["input", "textarea", "select", "div"]) {
      const editable = browser.document.createElement(tag);
      if (tag === "div") { editable.setAttribute("contenteditable", "true"); editable.tabIndex = 0; }
      card.append(editable); focus(editable); key(editable, "Escape"); editable.remove();
    }
    for (const role of ["menu", "dialog"]) {
      const overlay = browser.document.createElement("div"); overlay.setAttribute("role", role); overlay.tabIndex = 0;
      browser.document.body.append(overlay); focus(card);
      assert.equal(key(card, "Escape").defaultPrevented, false, "A visible external surface owns Escape before the local prompt");
      focus(overlay); key(overlay, "Escape"); overlay.remove();
    }
    assert.equal(view.resolutions.length, 0);
    assert.equal(view.records.length, 0); assert.equal(view.settings.length, 0);
    focus(card);
    assert.equal(key(card, "Escape").defaultPrevented, true);
    key(card, "Escape");
    assert.deepEqual(view.resolutions.map(call => call.payload), [expectedResolution(view, "deny")]);
    assert.equal(card.getAttribute("aria-busy"), "true");
    await act(async () => view.resolutions[0].receipt.resolve(undefined));
    assert.equal(card.dataset.state, "denied");
    assert.equal(browser.document.activeElement, card);
    key(card, "Escape"); assert.equal(view.resolutions.length, 1);
  });

  await t.test("the own menu navigates without wrapping and Escape restores its real opener", async t => {
    const view = await fixture(t), { trigger, menu, items, choice } = await options(view);
    const pointer = (target, type, pointerType = "mouse", relatedTarget = null) => act(() => {
      target.dispatchEvent(new browser.PointerEvent(type, { bubbles: true, cancelable: true, pointerType, relatedTarget }));
    });
    await pointer(items[1], "pointermove");
    assert.equal(browser.document.activeElement, items[1], "Mouse hover enters the real enabled option");
    await pointer(items[1], "pointerout", "touch", menu);
    assert.equal(browser.document.activeElement, items[1], "Touch departure keeps keyboard focus intact");
    browser.document.hasFocus = () => false;
    try {
      await pointer(items[1], "pointerout", "mouse", menu);
      assert.equal(browser.document.activeElement, items[1], "An inactive document cannot reclaim menu focus");
    } finally { browser.document.hasFocus = () => true; }
    await pointer(items[1], "pointerout", "mouse", menu);
    assert.equal(browser.document.activeElement, menu, "Leaving a hovered row for menu padding returns focus to the surface");
    assert.equal(items.some(item => item.hasAttribute("data-focused")), false);
    key(menu, "Enter");
    assert.equal(view.resolutions.length, 0, "A departed hover cannot arm Enter from the menu surface");
    assert.equal(view.settings.length, 0); assert.equal(view.records.length, 0);
    key(menu, "ArrowDown");
    assert.equal(browser.document.activeElement, items[0], "ArrowDown re-enters the first exact enabled option");
    focus(items[0]); key(items[0], "ArrowUp"); assert.equal(browser.document.activeElement, items[0]);
    key(items[0], "ArrowDown"); assert.equal(browser.document.activeElement, items[1]);
    key(items[1], "End"); assert.equal(browser.document.activeElement, items.at(-1));
    key(items.at(-1), "ArrowDown"); assert.equal(browser.document.activeElement, items.at(-1));
    key(items.at(-1), "Home"); assert.equal(browser.document.activeElement, items[0]);
    key(items[0], "ArrowDown", { repeat: true }); assert.equal(browser.document.activeElement, items[1]);
    key(items[1], "Home");
    key(items[0], "Enter", { repeat: true }); assert.equal(view.resolutions.length, 0);
    key(items[0], "n"); assert.equal(browser.document.activeElement, choice("never"));
    key(choice("never"), "Home"); key(items[0], "N", { shiftKey: true });
    assert.equal(browser.document.activeElement, choice("never"), "Native typeahead accepts uppercase printable keys");
    assert.equal(key(choice("never"), "Tab").defaultPrevented, true);
    assert.equal(key(choice("never"), "Escape").defaultPrevented, true);
    assert.equal(menu.isConnected, false);
    assert.equal(browser.document.activeElement, trigger);
    assert.equal(view.card().dataset.state, "pending");
    assert.equal(view.resolutions.length, 0); assert.equal(view.settings.length, 0); assert.equal(view.records.length, 0);
    key(trigger, "ArrowDown");
    const keyboardMenu = view.menu(); assert.ok(keyboardMenu);
    const keyboardFirst = keyboardMenu.querySelector('[role="menuitem"]');
    assert.equal(browser.document.activeElement, keyboardFirst, "Keyboard opening enters the first enabled native menu choice");
    for (const letter of "Never allow") key(browser.document.activeElement, letter, letter === "N" ? { shiftKey: true } : {});
    assert.equal(view.resolutions.length, 0, "Space inside active typeahead must not dispatch a decision");
    assert.equal(view.settings.length, 0); assert.equal(view.records.length, 0);
    assert.equal(browser.document.activeElement.dataset.resolution, "never");
    key(browser.document.activeElement, "Escape");
    assert.equal(browser.document.activeElement, trigger); assert.equal(view.menu(), null);
    const beforeBlur = await options(view), detachedChoice = beforeBlur.choice("always");
    focus(detachedChoice);
    await act(async () => browser.dispatchEvent(new browser.Event("blur")));
    assert.equal(view.menu(), beforeBlur.menu, "The actual native dropdown preserves its owned menu when the window blurs");
    assert.equal(beforeBlur.menu.isConnected, true);
    assert.equal(browser.document.activeElement, detachedChoice, "Window blur does not move focus or make a permission decision");
    assert.equal(view.resolutions.length, 0);
    assert.equal(view.card().dataset.state, "pending");
    key(beforeBlur.menu, "Escape");
    assert.equal(view.menu(), null);
    await click(detachedChoice);
    assert.equal(view.resolutions.length, 0, "A detached choice cannot approve after its menu lease ends");
    assert.equal(view.settings.length, 0); assert.equal(view.records.length, 0);
    assert.equal(view.card().dataset.state, "pending");
    const reopened = await options(view);
    assert.notEqual(reopened.menu, beforeBlur.menu, "Returning to the current request obtains a new menu lease");
    key(reopened.menu, "Escape");
    assert.equal(browser.document.activeElement, trigger); assert.equal(view.menu(), null);
    const externalInput = browser.document.createElement("input"); browser.document.body.append(externalInput);
    try {
      const departed = await options(view);
      await pointer(departed.items[1], "pointermove");
      focus(externalInput);
      assert.equal(departed.menu.isConnected, false, "Outside focus dismisses the owned menu");
      await pointer(departed.items[1], "pointerout", "mouse", externalInput);
      assert.equal(browser.document.activeElement, externalInput, "A late pointer departure cannot steal outside input focus");
      const oldOwner = await options(view);
      await pointer(oldOwner.items[1], "pointermove");
      await view.update({ scopeKey: `${view.scopeKey}:replacement-generation` });
      assert.equal(oldOwner.menu.isConnected, false);
      const currentOwner = await options(view), currentFocus = browser.document.activeElement;
      await pointer(oldOwner.items[1], "pointerout", "mouse", currentOwner.menu);
      assert.equal(browser.document.activeElement, currentFocus, "A departed old owner cannot reclaim the replacement menu’s focus");
      assert.equal(view.menu(), currentOwner.menu);
      assert.equal(view.resolutions.length, 0); assert.equal(view.settings.length, 0); assert.equal(view.records.length, 0);
      key(currentOwner.menu, "Escape");
      assert.equal(view.menu(), null);
    } finally { externalInput.remove(); }
  });

  await t.test("once records original bytes and global choices retain their real policy and RPC scope", async t => {
    const view = await fixture(t), card = view.card(), original = view.props.ask;
    const { items } = await options(view); focus(items[0]); await click(items[0]);
    assert.deepEqual(view.records, [{ scopeKey: view.scopeKey, requestId: original.requestId, action: original.action, target: original.target }]);
    assert.equal(view.records[0].action, original.action); assert.equal(view.records[0].target, original.target);
    assert.deepEqual(view.resolutions.map(call => call.payload), [expectedResolution(view, "allow-once")]);
    assert.equal(view.settings.length, 0, "Allow once must not become a policy write or session grant");
    assert.equal(browser.document.activeElement, card, "Choosing a portaled menu action focuses its exact card before controls disable");
    await click(view.container.querySelector('[aria-label="Allow this request once"]')); key(card, "Escape");
    assert.equal(view.records.length, 1); assert.equal(view.resolutions.length, 1, "An in-flight choice cannot dispatch a second decision");
    await act(async () => view.resolutions[0].receipt.resolve(undefined));
    assert.equal(card.dataset.state, "allow-once"); assert.equal(browser.document.activeElement, card);
    await view.dispose();
    for (const resolution of ["always", "never"]) {
      const policyView = await fixture(t), { choice } = await options(policyView);
      focus(choice(resolution)); await click(choice(resolution));
      assert.deepEqual(policyView.settings, [{ scopeKey: policyView.scopeKey, value: resolution }]);
      assert.equal(policyView.records.length, 0);
      assert.deepEqual(policyView.resolutions.map(call => call.payload), [expectedResolution(policyView, resolution)]);
      const outside = browser.document.createElement("input"); browser.document.body.append(outside); focus(outside);
      await act(async () => policyView.resolutions[0].receipt.resolve(undefined));
      assert.equal(policyView.card().dataset.state, resolution);
      assert.equal(browser.document.activeElement, outside, "A late receipt must not take focus from another editor");
      outside.remove(); await policyView.dispose();
    }
  });

  await t.test("replacing a proposed rule with the same visible preview invalidates the old Auto-review menu", async t => {
    const inputs = [], writes = [], resolutions = [];
    let instructions = { isEnabled: true, allowInstructions: [], blockInstructions: [] };
    const providers = { scope: { accountSlot: "review-account", agentId: "review-agent" }, widgetInteractions: null, cloudAgents: null,
      autoReviewApproval(input) {
        inputs.push(input);
        return createAutoReviewApprovalActions(input, {
          resolver: { resolveAutoReviewApproval(payload) { resolutions.push(payload); return Promise.resolve("resolved"); } },
          instructions: { load: () => Promise.resolve(), snapshots: { get: () => ({ status: "ready", value: instructions }), subscribe: () => () => {} },
            setInstructions(value) { writes.push(value); instructions = value; return Promise.resolve(); } },
        });
      },
    };
    const rule = suffix => `Allow reading https://example.com/path?token=${suffix}-secret`;
    const entry = proposedRule => ({ kind: "send-message", id: "same-review-entry", message: { type: "auto-review-approval", approval: {
      requestId: "same-review-request", status: "pending", surface: "host_shell", summary: "Read the current directory", proposedRule,
    } } });
    const mountedReview = await mountReview({ providers, entry: entry(rule("old")) });
    const view = { ...mountedReview, menu: () => browser.document.querySelector('[role="menu"]'),
      async dispose() { await mountedReview.unmount(); mounted.delete(view); },
    };
    mounted.add(view); t.after(() => view.dispose());
    const previous = await options(view, "approved"), oldChoice = previous.choice("always");
    await view.render({ providers, entry: entry(rule("new")) });
    assert.equal(previous.menu.isConnected, false, "Exact intent ownership changes even when redacted rule text and request IDs are identical");
    await click(oldChoice); assert.equal(writes.length, 0); assert.equal(resolutions.length, 0);
    assert.deepEqual(inputs.map(input => input.proposedRule), [rule("old"), rule("new")]);
    assert.doesNotMatch(view.container.outerHTML, /old-secret|new-secret/, "Internal intent identity must not leak original rule values into DOM attributes");
    const current = await options(view, "approved"); await click(current.choice("always"));
    assert.deepEqual(writes, [{ isEnabled: true, allowInstructions: ["Allow reading https://example.com/path"], blockInstructions: [] }]);
    assert.deepEqual(resolutions, [{ agentId: "review-agent", entryId: "same-review-entry", requestId: "same-review-request", resolution: "approved" }]);
    assert.equal(view.container.querySelector(".sand-request-card").dataset.state, "always");
  });

  await t.test("replacement, disconnection, team policy and unconfirmed responses fence stale menu choices", async t => {
    const scopeChanged = await fixture(t), oldScope = await options(scopeChanged), oldScopeChoice = oldScope.choice("always");
    await scopeChanged.update({ scopeKey: `${scopeChanged.scopeKey}:new-account-generation` });
    assert.equal(oldScope.menu.isConnected, false); await click(oldScopeChoice);
    assert.equal(scopeChanged.resolutions.length, 0); assert.equal(scopeChanged.settings.length, 0);
    await scopeChanged.dispose();
    const intentChanged = await fixture(t), oldIntent = await options(intentChanged), oldIntentChoice = oldIntent.choice("always");
    const nextIntent = Object.freeze({ ...intentChanged.props.ask, action: "write-file", target: Object.freeze({ path: "/same request new action.txt", contents: "  replacement intent bytes\n" }) });
    await intentChanged.update({ ask: nextIntent });
    assert.equal(oldIntent.menu.isConnected, false, "Replacing the action under identical request IDs invalidates the old menu");
    await click(oldIntentChoice);
    assert.equal(intentChanged.resolutions.length, 0); assert.equal(intentChanged.settings.length, 0);
    const freshIntent = await options(intentChanged); await click(freshIntent.items[0]);
    assert.equal(intentChanged.records[0].action, nextIntent.action); assert.equal(intentChanged.records[0].target, nextIntent.target);
    assert.deepEqual(intentChanged.resolutions.map(call => call.payload), [expectedResolution(intentChanged, "allow-once")]);
    await act(async () => intentChanged.resolutions[0].receipt.resolve(undefined)); await intentChanged.dispose();
    const changed = await fixture(t), previous = await options(changed), oldChoice = previous.choice("always");
    const replacement = Object.freeze({ ...changed.props.ask, requestId: "replacement-local-request", action: "write-file", target: Object.freeze({ path: "/original file.txt", contents: "  exact replacement bytes\n" }) });
    await changed.update({ entryId: "replacement-local-entry", agentId: "replacement-agent", ask: replacement });
    assert.equal(previous.menu.isConnected, false); await click(oldChoice);
    assert.equal(changed.resolutions.length, 0); assert.equal(changed.settings.length, 0);
    const current = await options(changed); await click(current.items[0]);
    assert.equal(changed.records[0].action, replacement.action); assert.equal(changed.records[0].target, replacement.target);
    assert.deepEqual(changed.resolutions.map(call => call.payload), [expectedResolution(changed, "allow-once")]);
    await act(async () => changed.resolutions[0].receipt.resolve(undefined)); await changed.dispose();

    const disconnected = await fixture(t), open = await options(disconnected), staleChoice = open.choice("never");
    await disconnected.update({ transportState: "down" }); await click(staleChoice); key(disconnected.card(), "Escape");
    assert.equal(disconnected.resolutions.length, 0); assert.equal(disconnected.settings.length, 0); assert.equal(disconnected.records.length, 0);
    assert.equal(isDisabled(disconnected.container.querySelector('[aria-label="Approval options"]')), true);
    await disconnected.dispose();

    const admin = await fixture(t), beforePolicy = await options(admin), oldAlways = beforePolicy.choice("always");
    await admin.setCeiling({ status: "ready", value: "ask" }); await click(oldAlways);
    assert.equal(admin.resolutions.length, 0); assert.equal(admin.settings.length, 0);
    if (!admin.menu()) await options(admin);
    const blockedAlways = admin.menu().querySelector('[role="menuitem"][data-resolution="always"]');
    assert.ok(blockedAlways && isDisabled(blockedAlways)); await click(blockedAlways);
    assert.equal(admin.resolutions.length, 0); assert.equal(admin.settings.length, 0);
    await admin.dispose();

    const retry = await fixture(t), initial = await options(retry), previouslyOfferedNever = initial.choice("never");
    await click(initial.choice("always"));
    await act(async () => retry.resolutions[0].receipt.reject(new Error("Connection lost after policy write and response dispatch")));
    assert.match(retry.container.textContent, /Could not confirm/);
    await click(previouslyOfferedNever);
    const uncertain = await options(retry);
    for (const resolution of ["allow-once", "never"]) {
      const disabledChoice = uncertain.choice(resolution); assert.equal(isDisabled(disabledChoice), true); await click(disabledChoice);
    }
    const deny = retry.container.querySelector('[aria-label="Deny this request once"]'); assert.equal(isDisabled(deny), true); await click(deny);
    key(retry.card(), "Escape");
    assert.equal(retry.resolutions.length, 1); assert.equal(retry.settings.length, 1); assert.equal(retry.records.length, 0);
    assert.equal(isDisabled(uncertain.choice("always")), false);
    await click(uncertain.choice("always"));
    assert.deepEqual(retry.resolutions.map(call => call.payload), [expectedResolution(retry, "always"), expectedResolution(retry, "always")]);
    await act(async () => retry.resolutions[1].receipt.resolve(undefined));
    assert.equal(retry.card().dataset.state, "always");
  });
});

test("permission selector keeps native menu focus and exact Full access receipts", async t => {
  const browser = new Window({ url: "https://permission-selector.test" });
  const channels = [];
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  const globals = new Map();
  for (const [name, value] of Object.entries({
    window: browser, document: browser.document, navigator: browser.navigator,
    HTMLElement: browser.HTMLElement, HTMLButtonElement: browser.HTMLButtonElement,
    HTMLInputElement: browser.HTMLInputElement, Element: browser.Element, Node: browser.Node,
    MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  browser.document.hasFocus = () => true;
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-permission-selector-"));
  const resources = [];
  let view;
  t.after(async () => {
    await view?.unmount();
    for (const resource of resources) resource.dispose();
    await browser.happyDOM.close();
    for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    await rm(temporary, { recursive: true, force: true });
  });
  const output = path.join(temporary, "permission-selector.mjs");
  await build({
    stdin: { contents: `
      import { act, createElement } from "react";
      import { createRoot } from "react-dom/client";
      import { LocalToolPermissionSelector } from "./frontend/src/recovered/features/permissions/local-tool/selector";
      export { createLocalPermissionPolicyResource } from "./frontend/src/recovered/features/permissions/local-tool/policy";
      export { act };
      export async function mount(props) {
        const container = document.createElement("div"); document.body.append(container);
        const root = createRoot(container);
        const render = next => act(async () => root.render(createElement(LocalToolPermissionSelector, next)));
        await render(props);
        let live = true;
        return { container, render, async unmount() {
          if (!live) return;
          live = false; await act(async () => root.unmount()); container.remove();
        } };
      }
    `, resolveDir: process.cwd(), sourcefile: "permission-selector-fixture.tsx", loader: "tsx" },
    outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", jsx: "automatic", loader: { ".css": "empty" },
  });
  const { act, mount, createLocalPermissionPolicyResource } = await import(pathToFileURL(output).href);
  const deferred = () => {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  };
  const receipt = (overrides = {}) => ({
    scopeId: "account-a:remote:7", scope: "local", runtime: "remote", choice: "ask", effectivePermission: "ask", ceiling: null,
    localEffect: "applied", canonicalApprovalPolicy: "server-managed", reviewerAvailable: false,
    hostSync: { status: "unconfirmed", permission: null }, ...overrides,
  });
  const reads = [], writes = [];
  let isCurrent = true;
  const resource = createLocalPermissionPolicyResource({
    policy() { const flight = deferred(); reads.push(flight); return flight.promise; },
    setPolicy(permission, scopeId) { const flight = deferred(); writes.push({ permission, scopeId, ...flight }); return flight.promise; },
  }, { isCurrent: () => isCurrent });
  resources.push(resource);
  view = await mount({ policy: resource });
  const trigger = () => view.container.querySelector('[aria-haspopup="menu"]');
  const menu = () => browser.document.querySelector('[role="menu"][aria-label="Permissions on this Mac"]');
  const dialog = () => browser.document.querySelector('[role="dialog"]');
  const option = label => [...menu().querySelectorAll('[role="menuitemradio"]')]
    .find(item => item.querySelector(".sand-permission-mode-option__copy > span").textContent === label);
  const focus = target => act(() => target.focus());
  const key = (target, value, extra = {}) => {
    const event = new browser.KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, ...extra });
    act(() => target.dispatchEvent(event)); return event;
  };
  const releaseRead = value => act(async () => reads.at(-1).resolve(value));
  const pointerOpen = async () => {
    focus(trigger());
    await act(async () => trigger().dispatchEvent(new browser.MouseEvent("click", { detail: 1, button: 0, bubbles: true, cancelable: true })));
    assert.ok(menu());
  };
  const submit = () => act(async () => dialog().querySelector("form").dispatchEvent(new browser.Event("submit", { bubbles: true, cancelable: true })));
  await releaseRead(receipt());

  for (const extra of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }, { ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }]) {
    focus(trigger()); key(trigger(), "Enter", extra);
  }
  assert.equal(menu(), null); assert.equal(reads.length, 1);
  await pointerOpen();
  assert.equal(browser.document.activeElement, menu(), "Pointer entry owns the surface while its policy read is pending");
  assert.equal(trigger().getAttribute("aria-controls"), menu().id);
  await releaseRead(receipt());
  assert.equal(browser.document.activeElement, menu(), "A pointer-open refresh must not choose or focus a permission row");
  const full = option("Full access"); focus(full);
  await act(async () => { void resource.refresh(); });
  assert.equal(full.getAttribute("aria-disabled"), "true");
  await releaseRead(receipt());
  assert.equal(browser.document.activeElement, full, "Refreshing the same policy preserves the user's chosen focus instead of returning to Ask");
  const refresh = [...menu().querySelectorAll("button")].find(button => button.textContent === "Refresh status");
  focus(refresh); key(refresh, "Enter"); await act(async () => {});
  assert.equal(browser.document.activeElement, menu(), "A refresh row hands off its focus before loading removes the row");
  await releaseRead(receipt());
  assert.equal(browser.document.activeElement, menu()); focus(full);
  const reviewer = option("Approve for me");
  assert.equal(reviewer.getAttribute("aria-disabled"), "true");
  await act(async () => reviewer.click());
  for (const extra of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }, { ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }]) {
    key(full, "Enter", extra); key(full, "Escape", extra);
  }
  assert.ok(menu()); assert.equal(dialog(), null); assert.deepEqual(writes, []);
  key(full, "F", { shiftKey: true }); key(full, "u"); key(full, "l"); key(full, "l"); key(full, " ");
  assert.equal(dialog(), null, "Space continues active multiword typeahead without selecting Full access");
  assert.equal(key(full, "Tab").defaultPrevented, true);
  key(full, "Escape");
  assert.equal(menu(), null); assert.equal(browser.document.activeElement, trigger());

  key(trigger(), "ArrowDown"); await act(async () => {}); await releaseRead(receipt());
  assert.equal(browser.document.activeElement, option("Ask for approval"), "Keyboard entry focuses the first eligible row after the fresh receipt");
  key(option("Ask for approval"), "ArrowDown", { repeat: true });
  assert.equal(browser.document.activeElement, option("Approve for me"), "Held navigation may inspect a genuinely unavailable option");
  key(option("Approve for me"), "ArrowDown", { repeat: true });
  assert.equal(browser.document.activeElement, option("Full access"));
  key(option("Full access"), "Enter");
  assert.equal(menu(), null); assert.ok(dialog()); assert.deepEqual(writes, [], "Selecting Full access only opens its explicit confirmation");
  assert.equal(browser.document.activeElement.textContent, "Cancel");
  await act(async () => [...dialog().querySelectorAll("button")].find(button => button.textContent === "Cancel").click());
  assert.equal(dialog(), null); assert.equal(browser.document.activeElement, trigger());

  await pointerOpen(); await releaseRead(receipt());
  focus(option("Full access")); key(option("Full access"), "Enter");
  await act(async () => { void resource.refresh(); dialog().querySelector("form").dispatchEvent(new browser.Event("submit", { bubbles: true, cancelable: true })); });
  assert.deepEqual(writes, [], "A read beginning before React renders checking still fences the form's old ready handler");
  const changed = receipt({ scopeId: "account-a:remote:8" }); await releaseRead(changed);
  assert.equal(dialog().querySelector('button[type="submit"]').disabled, true);
  assert.match(dialog().textContent, /account, computer, or permission policy changed/, "Current confirmation feedback supersedes an earlier checking error");
  await submit(); assert.deepEqual(writes, [], "A new scope receipt cannot confirm the old reviewed Full access intent");
  await act(async () => [...dialog().querySelectorAll("button")].find(button => button.textContent === "Cancel").click());

  await pointerOpen(); await releaseRead(changed);
  focus(option("Full access")); key(option("Full access"), "Enter");
  await submit();
  assert.deepEqual(writes.map(({ permission, scopeId }) => ({ permission, scopeId })), [{ permission: "always", scopeId: changed.scopeId }]);
  assert.equal(dialog(), null); assert.equal(trigger().getAttribute("aria-busy"), "true");
  assert.match(trigger().getAttribute("aria-label"), /Ask for approval/, "The trigger reflects only the acknowledged policy, never the requested grant");
  const confirmed = receipt({ scopeId: changed.scopeId, choice: "always", effectivePermission: "always", hostSync: { status: "confirmed", permission: "always" } });
  await act(async () => writes[0].resolve(confirmed));
  assert.match(trigger().getAttribute("aria-label"), /Full access/);
  assert.equal(resource.snapshots.get().value.canonicalApprovalPolicy, "server-managed");
  assert.equal(resource.snapshots.get().value.reviewerAvailable, false);

  await pointerOpen(); await releaseRead(confirmed);
  const outside = browser.document.createElement("input"); browser.document.body.append(outside); focus(outside);
  assert.equal(menu(), null); assert.equal(browser.document.activeElement, outside, "Outside focus closes the menu without moving focus back to its trigger");
  outside.remove();
  await pointerOpen();
  isCurrent = false;
  const replacement = createLocalPermissionPolicyResource({ policy: async () => receipt({ scopeId: "account-b:remote:9", ceiling: "ask" }), setPolicy: async () => assert.fail("A replacement account cannot inherit a stale open choice") }, { isCurrent: () => true });
  resources.push(replacement);
  await view.render({ policy: replacement });
  await releaseRead(confirmed);
  assert.equal(menu(), null, "The old account's late read cannot retain or reopen its menu");
  await pointerOpen();
  assert.equal(option("Full access").getAttribute("aria-disabled"), "true");
  await act(async () => option("Full access").click());
  assert.equal(dialog(), null); assert.equal(writes.length, 1);
});

test("command approval preview retains only its expander focus as wrapping or text changes", async t => {
  const browser = new Window({ url: "https://approval-preview.test" });
  const channels = [];
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  const geometry = { width: 160, height: 90 };
  const observers = new Set();
  class PreviewResizeObserver {
    constructor(callback) { this.callback = callback; }
    observe(element) { this.element = element; observers.add(this); }
    disconnect() { observers.delete(this); }
  }
  // HappyDOM has no layout. Supply only the rendered text bounds consumed by
  // the real preview's ResizeObserver; focus and React commits remain real.
  for (const [name, dimension] of [["clientWidth", "width"], ["scrollHeight", "height"]]) {
    Object.defineProperty(browser.HTMLElement.prototype, name, { configurable: true, get() {
      return this.classList.contains("sand-approval-command-preview__text") ? geometry[dimension] : 0;
    } });
  }
  const globals = new Map();
  for (const [name, value] of Object.entries({ window: browser, document: browser.document, navigator: browser.navigator,
    HTMLElement: browser.HTMLElement, Element: browser.Element, Node: browser.Node,
    ResizeObserver: PreviewResizeObserver, MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  browser.document.hasFocus = () => true;
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-approval-preview-"));
  let view;
  t.after(async () => {
    await view?.unmount();
    await browser.happyDOM.close();
    for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    await rm(temporary, { recursive: true, force: true });
  });
  const output = path.join(temporary, "approval-preview.mjs");
  await build({ stdin: { contents: `
    import { act, createElement } from "react";
    import { createRoot } from "react-dom/client";
    import { ApprovalCommandPreview } from "./frontend/src/recovered/features/permissions/approval-presentation";
    export { act };
    export async function mount(props) {
      const container = document.createElement("div"); document.body.append(container);
      const root = createRoot(container);
      const render = next => act(async () => root.render(createElement(ApprovalCommandPreview, next)));
      await render(props);
      let live = true;
      return { container, render, async unmount() {
        if (!live) return;
        live = false; await act(async () => root.unmount()); container.remove();
      } };
    }
  `, resolveDir: process.cwd(), sourcefile: "approval-preview-fixture.tsx", loader: "tsx" },
  outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", jsx: "automatic" });
  const { act, mount } = await import(pathToFileURL(output).href);
  const first = "  printf '\tfirst command'\nnext line\nthird line\nfourth line  ";
  view = await mount({ command: first, label: "Requested command" });
  const region = () => view.container.querySelector('[role="region"][aria-label="Requested command"]');
  const toggle = () => view.container.querySelector("button");
  const text = () => view.container.querySelector(".sand-approval-command-preview__text");
  const focus = element => act(() => element.focus());
  const resize = next => act(() => {
    Object.assign(geometry, next);
    for (const observer of observers) observer.callback([{ target: observer.element, contentRect: { width: geometry.width } }]);
  });
  assert.equal(text().textContent, first, "Display retains the exact supplied command, including tabs and whitespace");
  assert.equal(toggle().getAttribute("aria-controls"), text().id);
  assert.equal(toggle().getAttribute("aria-expanded"), "false");
  assert.equal(region().tabIndex, -1);
  focus(toggle()); act(() => toggle().click());
  assert.equal(toggle().getAttribute("aria-expanded"), "true");
  assert.equal(region().tabIndex, 0, "Expanded command content has a named keyboard scroll target");
  focus(region()); assert.equal(browser.document.activeElement, region());

  focus(toggle());
  const survivingRegion = region();
  resize({ width: 640, height: 36 });
  assert.equal(toggle(), null);
  assert.equal(region(), survivingRegion);
  assert.equal(browser.document.activeElement, survivingRegion, "Removing the focused expander preserves focus in its own preview");
  assert.equal(region().tabIndex, -1);

  resize({ width: 160, height: 90 });
  focus(toggle());
  assert.equal(toggle().getAttribute("aria-expanded"), "true", "The same command retains its expansion when wrapping becomes long again");
  const second = "  printf '\treplacement command'\nsecond line\nthird line\nfourth line  ";
  await view.render({ command: second, label: "Requested command" });
  assert.equal(text().textContent, second);
  assert.equal(toggle().getAttribute("aria-expanded"), "false", "A different command cannot inherit the old command's expansion");
  assert.equal(browser.document.activeElement, region(), "Replacing the focused old expander restores only the current preview owner");

  const outside = browser.document.createElement("input"); browser.document.body.append(outside);
  focus(outside); resize({ width: 640, height: 36 });
  assert.equal(toggle(), null); assert.equal(browser.document.activeElement, outside, "A wrapping change cannot take focus from a newer draft or overlay");
  resize({ width: 160, height: 90 });
  await view.render({ command: "a different pending command", label: "Requested command" });
  assert.equal(browser.document.activeElement, outside, "A replacement command cannot autofocus the preview");
  outside.remove();
});

test("Full access dialog focuses real help or Cancel without granting access", async t => {
  const browser = new Window({ url: "https://full-access-dialog.test" });
  const channels = [];
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  const globals = new Map();
  for (const [name, value] of Object.entries({ window: browser, document: browser.document, navigator: browser.navigator,
    HTMLElement: browser.HTMLElement, HTMLButtonElement: browser.HTMLButtonElement, Element: browser.Element, Node: browser.Node,
    MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  browser.document.hasFocus = () => true;
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-full-access-dialog-"));
  let view, resource;
  t.after(async () => {
    await view?.unmount();
    resource?.dispose();
    await browser.happyDOM.close();
    for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    await rm(temporary, { recursive: true, force: true });
  });
  const output = path.join(temporary, "full-access-dialog.mjs");
  await build({ stdin: { contents: `
    import { act, createElement } from "react";
    import { createRoot } from "react-dom/client";
    import { LocalToolPermissionSelector } from "./frontend/src/recovered/features/permissions/local-tool/selector";
    export { createLocalPermissionPolicyResource } from "./frontend/src/recovered/features/permissions/local-tool/policy";
    export { act };
    export async function mount(props) {
      const container = document.createElement("div"); document.body.append(container);
      const root = createRoot(container);
      const render = next => act(async () => root.render(createElement(LocalToolPermissionSelector, next)));
      await render(props);
      let live = true;
      return { container, render, async unmount() {
        if (!live) return;
        live = false; await act(async () => root.unmount()); container.remove();
      } };
    }
  `, resolveDir: process.cwd(), sourcefile: "full-access-dialog-fixture.tsx", loader: "tsx" },
  outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", jsx: "automatic", loader: { ".css": "empty" } });
  const { act, mount, createLocalPermissionPolicyResource } = await import(pathToFileURL(output).href);
  const deferred = () => {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  };
  const receipt = (overrides = {}) => ({
    scopeId: "account-dialog:remote:7", scope: "local", runtime: "remote", choice: "ask", effectivePermission: "ask", ceiling: null,
    localEffect: "applied", canonicalApprovalPolicy: "server-managed", reviewerAvailable: false,
    hostSync: { status: "confirmed", permission: "ask" }, ...overrides,
  });
  const reads = [], writes = [];
  resource = createLocalPermissionPolicyResource({
    policy() { const flight = deferred(); reads.push(flight); return flight.promise; },
    setPolicy(permission, scopeId) { const flight = deferred(); writes.push({ permission, scopeId, ...flight }); return flight.promise; },
  }, { isCurrent: () => true });
  let learned = 0;
  view = await mount({ policy: resource, onLearnMore: () => { learned += 1; } });
  const trigger = () => view.container.querySelector('[aria-haspopup="menu"]');
  const dialog = () => browser.document.querySelector('[role="dialog"]');
  const button = label => [...dialog().querySelectorAll("button")].find(item => item.textContent === label);
  const openConfirmation = async () => {
    await act(async () => { trigger().focus(); trigger().click(); });
    await act(async () => reads.at(-1).resolve(receipt()));
    const menu = browser.document.querySelector('[role="menu"][aria-label="Permissions on this Mac"]');
    const full = [...menu.querySelectorAll('[role="menuitemradio"]')]
      .find(item => item.querySelector(".sand-permission-mode-option__copy > span").textContent === "Full access");
    await act(async () => full.click());
    assert.ok(dialog());
    assert.equal(browser.document.querySelector('[role="menu"]'), null);
    assert.deepEqual(writes, [], "Opening the dialog and focusing its first control never grants access");
  };
  await act(async () => reads[0].resolve(receipt()));

  await openConfirmation();
  assert.equal(browser.document.activeElement, button("Learn more"), "The real help route is the first native focus target");
  assert.equal(button("Learn more").type, "button", "Help cannot implicitly submit the grant form");
  await act(async () => button("Learn more").click());
  assert.equal(learned, 1);
  assert.equal(dialog(), null, "The existing help owner closes the confirmation before opening its settings route");
  assert.equal(browser.document.activeElement, trigger());
  assert.deepEqual(writes, [], "Learning about access does not change the actual policy");

  await openConfirmation();
  await act(async () => button("Learn more").dispatchEvent(new browser.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  assert.equal(dialog(), null); assert.equal(browser.document.activeElement, trigger());
  assert.equal(learned, 1); assert.deepEqual(writes, []);

  await view.render({ policy: resource });
  await openConfirmation();
  assert.equal(button("Learn more"), undefined, "Unavailable help has no fabricated action");
  assert.equal(browser.document.activeElement, button("Cancel"), "Cancel is the safe first focus target without a real help route");
  await act(async () => button("Cancel").click());
  assert.equal(dialog(), null); assert.equal(browser.document.activeElement, trigger());
  assert.deepEqual(writes, []);

  await openConfirmation();
  await act(async () => dialog().querySelector("form").dispatchEvent(new browser.Event("submit", { bubbles: true, cancelable: true })));
  assert.deepEqual(writes.map(({ permission, scopeId }) => ({ permission, scopeId })), [{ permission: "always", scopeId: receipt().scopeId }], "Only explicit Confirm submits the reviewed choice to its exact host scope");
  assert.equal(dialog(), null); assert.equal(trigger().getAttribute("aria-busy"), "true");
  assert.match(trigger().getAttribute("aria-label"), /Ask for approval/, "The pending grant is not presented as acknowledged Full access");
  await act(async () => writes[0].resolve(receipt({ choice: "always", effectivePermission: "always", hostSync: { status: "confirmed", permission: "always" } })));
  assert.match(trigger().getAttribute("aria-label"), /Full access/);
  assert.equal(resource.snapshots.get().value.canonicalApprovalPolicy, "server-managed");
  assert.equal(resource.snapshots.get().value.reviewerAvailable, false);
});
