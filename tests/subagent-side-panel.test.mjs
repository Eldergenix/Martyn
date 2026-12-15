import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { MessageChannel } from "node:worker_threads";
import { build } from "esbuild";
import { Window } from "happy-dom";

test("subagent overview keeps readonly child transcripts, references and Back focus within their reported scope", async t => {
  const browser = new Window({ url: "https://workspace.test" });
  const channels = [];
  class TestMessageChannel extends MessageChannel {
    constructor() { super(); channels.push(this); }
  }
  const globals = new Map();
  const clocks = new Map();
  const dom = { window: browser, document: browser.document, Element: browser.Element, Node: browser.Node,
    HTMLElement: browser.HTMLElement, HTMLDivElement: browser.HTMLDivElement,
    MutationObserver: browser.MutationObserver, ResizeObserver: browser.ResizeObserver,
    requestAnimationFrame: browser.requestAnimationFrame.bind(browser), cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
    getComputedStyle: browser.getComputedStyle.bind(browser), MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true,
    setInterval(callback, intervalMs) { const handle = {}; clocks.set(handle, { callback, intervalMs }); return handle; },
    clearInterval(handle) { clocks.delete(handle); } };
  for (const [name, value] of Object.entries(dom)) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-subagent-panel-"));
  let mounted, provider, act;
  t.after(async () => {
    if (mounted) await act(async () => mounted.unmount());
    assert.equal(clocks.size, 0, "Unmount releases the overview clock");
    provider?.dispose();
    await browser.happyDOM.close();
    for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    await rm(temporary, { recursive: true, force: true });
  });
  const output = path.join(temporary, "subagent-panel.mjs");
  await build({
    stdin: { contents: `
      import { act, createElement } from "react";
      import { createRoot } from "react-dom/client";
      import { SubagentSidePanel } from "./frontend/src/recovered/features/conversation/workspace/subagent-side-panel";
      import { createConversationOutlineProvider } from "./frontend/src/recovered/features/conversation/workspace/conversation-outline-provider";
      import { ContextReferenceChip } from "./frontend/src/recovered/features/conversation/workspace/context-reference-chip";
      import { projectConversationOutlineSubagents, subagentCompletionTime, subagentStatusPreview } from "./frontend/src/recovered/features/conversation/workspace/subagent-roster-presentation";
      export { act, createConversationOutlineProvider, projectConversationOutlineSubagents, subagentCompletionTime, subagentStatusPreview };
      export { createSubagentRuntime } from "./source/host/runner/subagent-runtime";
      export { createSubagentRosterProvider } from "./frontend/src/recovered/features/conversation/workspace/subagent-roster-provider";
      export function mount(initialProps, observed) {
        const container = document.createElement("div");
        document.body.append(container);
        const root = createRoot(container);
        let props = { ...initialProps, selectedAgentId: initialProps.parentAgentId };
        const render = () => root.render(createElement(SubagentSidePanel, {
          ...props,
          onSelectAgentId(agentId) {
            observed.selections.push(agentId);
            props = { ...props, selectedAgentId: agentId };
            render();
          },
          onOpenExternal(url) { observed.links.push(url); },
          onReviewParentActions(parentAgentId) { observed.approvals.push(parentAgentId); },
          renderContextReference(attrs, sourceAgentId) {
            return createElement(ContextReferenceChip, { attrs,
              onActivate(target, currentAttrs) { observed.references.push({ target, attrs: currentAttrs, sourceAgentId }); }
            });
          },
        }));
        render();
        let live = true;
        return { container, update(patch) { props = { ...props, ...patch }; render(); }, unmount() {
          if (!live) return;
          live = false;
          root.unmount();
          container.remove();
        } };
      }
    `, resolveDir: process.cwd(), loader: "tsx", sourcefile: "subagent-side-panel-fixture.tsx" },
    outfile: output, bundle: true, format: "esm", platform: "node", mainFields: ["module", "main"],
    target: "node22", jsx: "automatic", loader: { ".css": "empty", ".svg": "dataurl" },
  });
  const fixture = await import(pathToFileURL(output).href);
  act = fixture.act;
  const requests = [], polls = new Map(), listeners = new Set();
  provider = fixture.createConversationOutlineProvider({
    accountKey: "fixture-account-a",
    coordinator: { getConversationOutline({ id }, { signal } = {}) {
      let resolve, reject;
      const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
      requests.push({ id, signal, promise, resolve, reject });
      return promise;
    } },
    events: {
      subscribe(family, listener) {
        assert.equal(family, "outline");
        listeners.add(listener);
        return { dispose() { listeners.delete(listener); } };
      },
      subscribeTransportState() { return { dispose() {} }; },
    },
    scheduler: {
      setInterval(callback, intervalMs) { const handle = {}; polls.set(handle, { callback, intervalMs }); return handle; },
      clearInterval(handle) { polls.delete(handle); },
    },
  });
  const parent = "parent:%raw/main", childA = "child:%raw/alpha?scope=one", childB = "child:%raw/beta?scope=two";
  const child = (subagentId, title, status = "running") => ({ subagentId, title, status, subagentType: "fixture" });
  const active = [child(childA, "Alpha"), child(childB, "Beta"), ...Array.from({ length: 3 }, (_, i) => child(`active-${i}`, `Active ${i}`))];
  const done = Array.from({ length: 12 }, (_, i) => child(`done-${i}`, `Done ${i}`, "done"));
  const reportedAt = Date.now();
  const statusSummary = "# Reviewing **actual** [reference](https://reference.test)\n\n- [x] Sources checked";
  Object.assign(active[0], { statusSummary, startedAtMs: reportedAt - 4000 });
  Object.assign(active[1], { startedAtMs: reportedAt - 3000 });
  Object.assign(done[0], { statusSummary: "**Compared** the actual findings.", startedAtMs: reportedAt - 600000, completedAtMs: reportedAt - 180000 });
  const observed = { selections: [], links: [], references: [], approvals: [] };
  await act(async () => { mounted = fixture.mount({ parentAgentId: parent, parentName: "Fixture parent", provider, subagents: fixture.projectConversationOutlineSubagents([...active, ...done]) }, observed); });
  const container = mounted.container;
  const button = label => {
    const found = [...container.querySelectorAll("button")].find(node => node.getAttribute("aria-label") === label);
    assert.ok(found, `Expected ${label} button`);
    return found;
  };
  const row = id => {
    const found = [...container.querySelectorAll("button[data-subagent-id]")].find(node => node.dataset.subagentId === id);
    assert.ok(found, `Expected reported row ${id}`);
    return found;
  };
  const click = async (node, focus = false) => act(async () => { if (focus) node.focus(); node.click(); });
  const update = patch => act(async () => mounted.update(patch));
  const reply = (request, items) => act(async () => { request.resolve(items); await request.promise; });
  const append = (agentId, ...items) => act(async () => {
    for (const item of items) for (const listener of listeners) listener({ type: "appended", agentId, item });
  });
  const textItem = (id, text) => ({ kind: "assistant-text", id, text });
  const log = () => container.querySelector('[role="log"][aria-label="Conversation transcript"]');
  const assertReadonly = () => {
    assert.equal(container.querySelector('textarea, form, [contenteditable="true"]'), null, "The reader has no composer or editable surface");
    for (const node of container.querySelectorAll("button")) {
      assert.doesNotMatch(`${node.getAttribute("aria-label") ?? ""} ${node.textContent}`, /\b(edit|fork|send|reply|thread)\b/iu, "Readonly child actions cannot mutate or fork a chat");
    }
  };

  const groups = [...container.querySelectorAll('section[aria-labelledby]')];
  assert.deepEqual(groups.map(group => group.querySelector("h2")?.textContent), ["Active · 5", "Done · 12"]);
  assert.deepEqual(groups.map(group => group.querySelectorAll('[role="listitem"]').length), [4, 10]);
  assert.equal(row(childA).querySelector(".praxa-subagent-panel__preview").textContent, "Reviewing actual reference Sources checked");
  assert.match(row(childA).getAttribute("aria-label"), /Reviewing actual reference Sources checked/u);
  assert.equal(row("done-0").querySelector("time").getAttribute("datetime"), new Date(done[0].completedAtMs).toISOString());
  assert.equal(row("done-0").querySelector("time").textContent, "3m ago");
  assert.equal(row("done-1").querySelector("time"), null, "A missing completion receipt never becomes the current time");
  assert.deepEqual([...clocks.values()].map(clock => clock.intervalMs), [1000], "Two live rows share one overview clock");
  await update({ isVisible: false });
  assert.equal(clocks.size, 0);
  assert.match(row(childA).textContent, /Reviewing actual reference Sources checked/u);
  await update({ isHostReachable: false, isVisible: true });
  assert.equal(clocks.size, 0, "A disconnected overview does not advance elapsed time");
  assert.match(row(childA).textContent, /Last reported: Reviewing actual reference Sources checked/u);
  await update({ isHostReachable: true });
  assert.deepEqual([...clocks.values()].map(clock => clock.intervalMs), [1000]);
  assert.equal(container.querySelector('[role="tablist"], [role="tab"]'), null);
  await act(async () => {
    row(childA).focus();
    for (const key of ["ArrowRight", "Escape"]) {
      const event = new browser.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      row(childA).dispatchEvent(event);
      assert.equal(event.defaultPrevented, false, "Ordinary rows do not acquire custom tab or Escape shortcuts");
    }
  });
  assert.equal(requests.length, 0, "The overview does not retain or read a child");
  const moreActive = button("Show 1 more active subagents");
  const moreDone = button("Show 2 more completed subagents");
  assert.equal(moreActive.textContent, "Show 1 more");
  assert.equal(moreDone.textContent, "Show 2 more");
  await click(moreActive, true);
  await click(moreDone, true);
  assert.deepEqual(groups.map(group => group.querySelectorAll('[role="listitem"]').length), [5, 12]);
  const lessActive = button("Show fewer active subagents");
  const lessDone = button("Show fewer completed subagents");
  assert.ok(lessActive === moreActive && lessDone === moreDone, "Expansion keeps the same native toggle controls");
  assert.equal(lessActive.textContent, "Show less");
  assert.equal(lessDone.textContent, "Show less");
  assert.ok(browser.document.activeElement === lessDone, "Expanding the completed list retains its keyboard owner");
  await click(lessActive, true);
  assert.deepEqual(groups.map(group => group.querySelectorAll('[role="listitem"]').length), [4, 12], "Each group restores its own native limit");
  assert.ok(browser.document.activeElement === moreActive, "Collapsing does not remove the focused toggle");
  await click(lessDone, true);
  assert.deepEqual(groups.map(group => group.querySelectorAll('[role="listitem"]').length), [4, 10]);
  assert.ok(browser.document.activeElement === moreDone);
  await click(moreActive);
  await click(moreDone);
  assert.deepEqual(groups.map(group => group.querySelectorAll('[role="listitem"]').length), [5, 12]);
  assert.equal(requests.length, 0, "Pagination reads only the reported roster and never retains a child");
  assert.equal(polls.size, 0);

  await click(row(childA), true);
  assert.equal(clocks.size, 0, "A selected transcript releases its overview clock");
  assert.equal(observed.selections.at(-1), childA, "Selection preserves the reported raw child ID");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].id, childA);
  assert.equal(browser.document.activeElement, button("Back to subagents"));
  assert.equal(polls.size, 1, "Only the selected running child is retained");
  const connectorHref = "app://provider:%raw";
  const referenceUrl = "https://reference.test/report?child=opaque%2Fid";
  const markdown = ["# Fixture child finding", "", `**Fixture bold finding** and [Reference](${referenceUrl}).`, "",
    "| Evidence | Value |", "| --- | --- |", `| [Connector](${connectorHref}) | 12 |`, "",
    "```text", "const childOnly = 'opaque';", "```"].join("\n");
  await reply(requests[0], [{ kind: "user", id: "hidden-initial-alpha", text: "PRIVATE_INITIAL_CHILD_DISPATCH", hidden: true,
    nativeAgentId: childA, nativeSubmissionId: "submission:%initial/alpha" }]);
  assert.equal(log(), null, "A hidden dispatch alone cannot create an empty selectable transcript");
  assert.match(container.textContent, /No conversation activity yet/u);
  assert.doesNotMatch(container.textContent, /PRIVATE_INITIAL_CHILD_DISPATCH/u);
  await append(childA, { kind: "user", id: "request-a", text: "Fixture request **emphasis**" }, textItem("answer-a", markdown));
  assert.ok(log(), "The selected reader mounts the shared transcript");
  assert.equal(log().querySelector("h1")?.textContent, "Fixture child finding");
  assert.ok([...log().querySelectorAll("strong")].some(node => node.textContent === "Fixture bold finding"));
  assert.deepEqual([...log().querySelectorAll("th")].map(node => node.textContent), ["Evidence", "Value"]);
  assert.ok([...log().querySelectorAll("td")].some(node => node.textContent === "12"));
  assert.match(log().querySelector("pre code")?.textContent ?? "", /const childOnly = 'opaque';/u);
  button("Copy code");
  button("Copy table");
  await click(button("Enable word wrap"));
  assert.equal(button("Disable word wrap").getAttribute("aria-pressed"), "true");
  const chip = log().querySelector('[data-type="context-reference"][data-kind="app"][role="button"]');
  assert.ok(chip, "The table renders the shared actionable context chip");
  await click(chip);
  assert.equal(observed.references.at(-1).sourceAgentId, childA, "Reference activation belongs to the exact selected child");
  assert.equal(observed.references.at(-1).target.id, "provider:%raw");
  const link = [...log().querySelectorAll("a")].find(node => node.getAttribute("href") === referenceUrl);
  assert.ok(link);
  await click(link);
  assert.deepEqual(observed.links, [referenceUrl], "The external link uses its supplied owner");
  await click(button("More message actions"));
  const messageMenu = browser.document.querySelector('[role="menu"][aria-label="More message actions"]');
  assert.ok(messageMenu, "The shared message menu opens in its document portal");
  assert.deepEqual([...messageMenu.querySelectorAll('[role="menuitem"]')].map(node => node.textContent), ["Copy"]);
  const menuCopy = messageMenu.querySelector('[role="menuitem"]');
  const menuTrigger = button("More message actions");
  assert.equal(browser.document.activeElement, menuCopy, "The positioned visible popup receives initial focus");
  const keydown = async (target, key, options = {}) => {
    const event = new browser.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options });
    await act(async () => target.dispatchEvent(event));
    return event;
  };
  for (const [key, options] of [["Escape", { isComposing: true }], ["Escape", { keyCode: 229 }],
    ["Escape", { ctrlKey: true }], ["Tab", { metaKey: true }], ["ArrowDown", { altKey: true }], ["Escape", { shiftKey: true }]]) {
    assert.equal((await keydown(menuCopy, key, options)).defaultPrevented, false, "Composition and modified commands keep their own handling");
    assert.equal(browser.document.querySelector('[role="menu"][aria-label="More message actions"]'), messageMenu);
  }
  const ownEscape = event => event.preventDefault();
  menuCopy.addEventListener("keydown", ownEscape);
  await keydown(menuCopy, "Escape");
  menuCopy.removeEventListener("keydown", ownEscape);
  assert.equal(browser.document.activeElement, menuCopy, "A descendant's handled Escape cannot dismiss its parent popup");
  assert.equal(browser.document.querySelector('[role="menu"][aria-label="More message actions"]'), messageMenu);
  assert.equal((await keydown(menuCopy, "ArrowLeft")).defaultPrevented, false, "A vertical action menu does not consume horizontal controls");
  assert.equal((await keydown(menuCopy, "c")).defaultPrevented, true, "Native typeahead selects an actual available action without invoking it");
  assert.equal(browser.document.activeElement, menuCopy);
  for (const [key, options] of [["ArrowDown", {}], ["ArrowUp", {}], ["Home", {}], ["End", {}], ["Tab", {}], ["Tab", { shiftKey: true }]]) {
    assert.equal((await keydown(menuCopy, key, options)).defaultPrevented, true);
    assert.equal(browser.document.activeElement, menuCopy, "A one-item menu retains its native tab stop and non-looping boundary");
  }
  const contextMenu = new browser.MouseEvent("contextmenu", { bubbles: true, cancelable: true });
  await act(async () => menuCopy.dispatchEvent(contextMenu));
  assert.equal(contextMenu.defaultPrevented, false, "Popup context events do not reopen the message's context menu through the React portal");
  let pageEscapes = 0;
  const pageKeyboard = event => { if (event.key === "Escape") pageEscapes += 1; };
  browser.document.addEventListener("keydown", pageKeyboard);
  try {
    assert.equal((await keydown(menuCopy, "Escape")).defaultPrevented, true);
    assert.equal(pageEscapes, 0, "Owned Escape closes the popup before an outer page can consume it");
  } finally {
    browser.document.removeEventListener("keydown", pageKeyboard);
  }
  assert.equal(browser.document.querySelector('[role="menu"][aria-label="More message actions"]'), null);
  assert.equal(browser.document.activeElement, menuTrigger, "Owned Escape restores the actual trigger");
  const unrelatedInput = browser.document.createElement("input");
  browser.document.body.append(unrelatedInput);
  await click(menuTrigger);
  await act(async () => unrelatedInput.focus());
  assert.equal(browser.document.querySelector('[role="menu"][aria-label="More message actions"]'), null, "Moving focus outside dismisses the popup without taking it back");
  for (const key of ["Escape", "Tab"]) {
    assert.equal((await keydown(unrelatedInput, key)).defaultPrevented, false);
    assert.equal(browser.document.activeElement, unrelatedInput, "Another control keeps keyboard and focus ownership");
  }
  await click(menuTrigger);
  const pointerMenu = browser.document.querySelector('[role="menu"][aria-label="More message actions"]');
  const insidePointer = new browser.PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerType: "mouse" });
  await act(async () => pointerMenu.querySelector('[role="menuitem"]').dispatchEvent(insidePointer));
  assert.equal(browser.document.querySelector('[role="menu"][aria-label="More message actions"]'), pointerMenu, "A portal-owned pointer press keeps its menu open");
  const outsidePointer = new browser.PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerType: "mouse" });
  await act(async () => unrelatedInput.dispatchEvent(outsidePointer));
  assert.equal(outsidePointer.defaultPrevented, false, "Outside dismissal preserves the clicked control's native focus activation");
  assert.equal(browser.document.querySelector('[role="menu"][aria-label="More message actions"]'), null);
  assert.notEqual(browser.document.activeElement, menuTrigger, "Outside press does not return focus to the message footer");
  unrelatedInput.remove();
  assertReadonly();

  const oldAlpha = { nativeAgentId: childA, nativeSubmissionId: "submission:%old/alpha" };
  const currentAlpha = { ...oldAlpha, nativeSubmissionId: "submission:%current/alpha" };
  await append(childA,
    { kind: "user", id: "hidden-old-alpha", text: "PRIVATE_OLD_CHILD_DISPATCH", hidden: true, ...oldAlpha },
    { kind: "thinking", id: "old-alpha-reasoning", text: "**Old internal summary**\n\nOld reasoning body.", isStreaming: true, ...oldAlpha },
    { kind: "tool-call", id: "old-alpha-approval", name: "browser", status: "done", summary: "Waiting for approval.", ...oldAlpha });
  const review = [...container.querySelectorAll("button")].find(node => node.textContent === "Review parent chat actions");
  assert.ok(review, "A structured child approval routes through the reported parent");
  await click(review);
  assert.deepEqual(observed.approvals, [parent]);
  await append(childA,
    { kind: "user", id: "hidden-current-alpha", text: "PRIVATE_CURRENT_CHILD_DISPATCH", hidden: true, ...currentAlpha },
    { kind: "thinking", id: "current-alpha-reasoning", text: "**Current summary**\n\nCurrent child reasoning body.", isStreaming: true, ...currentAlpha });
  assert.match(log().textContent, /Current child reasoning body/u, "The genuine hidden prompt excludes older waiting actions from the new turn");
  assert.equal([...container.querySelectorAll("button")].some(node => node.textContent === "Review parent chat actions"), false);
  assert.doesNotMatch(container.textContent, /PRIVATE_OLD_CHILD_DISPATCH|PRIVATE_CURRENT_CHILD_DISPATCH/u, "Hidden dispatch prompts retain boundaries without visible or selectable content");
  await append(childA, { kind: "assistant-text", id: "current-alpha-response", text: "CURRENT_ALPHA_RESPONSE", isStreaming: true, ...currentAlpha });
  assert.match(log().textContent, /CURRENT_ALPHA_RESPONSE/u);
  assert.ok(log().querySelector('[aria-label="Response is streaming"]'), "The current child response uses the shared streaming state");
  assertReadonly();

  await click(button("Back to subagents"), true);
  assert.equal(log(), null);
  assert.equal(observed.selections.at(-1), parent);
  assert.equal(polls.size, 0, "Back releases the selected reader");
  assert.equal(browser.document.activeElement, row(childA), "Back restores the selecting row");
  await provider.refresh(childA);
  assert.equal(requests.length, 1, "A released reader cannot dispatch a refresh");

  await click(row(childA), true);
  const cancelledByBack = requests.at(-1);
  const outside = browser.document.createElement("input");
  browser.document.body.append(outside);
  outside.focus();
  await click(button("Back to subagents"));
  assert.equal(browser.document.activeElement, outside, "Back does not steal focus from another input");
  assert.equal(cancelledByBack.signal.aborted, true);
  assert.equal(polls.size, 0);
  await reply(cancelledByBack, [textItem("late-back", "STALE_AFTER_BACK")]);
  assert.equal(log(), null);
  const countBeforeForeign = requests.length;
  await update({ selectedAgentId: "foreign:%unreported" });
  assert.equal(log(), null);
  assert.equal(requests.length, countBeforeForeign, "A requested unreported child cannot acquire a reader");

  await update({ selectedAgentId: childA });
  const oldChildRead = requests.at(-1);
  await update({ selectedAgentId: childB });
  const currentChildRead = requests.at(-1);
  assert.equal(oldChildRead.id, childA);
  assert.equal(oldChildRead.signal.aborted, true);
  assert.equal(currentChildRead.id, childB);
  assert.doesNotMatch(container.textContent, /Fixture child finding|STALE_AFTER_BACK/u);
  await reply(oldChildRead, [textItem("late-alpha", "STALE_CHILD_ALPHA")]);
  assert.doesNotMatch(container.textContent, /STALE_CHILD_ALPHA/u);
  await reply(currentChildRead, [textItem("answer-b", `CURRENT_CHILD_BETA [Connector](${connectorHref})`)]);
  assert.match(log().textContent, /CURRENT_CHILD_BETA/u);
  await act(async () => {
    for (const listener of listeners) {
      listener({ type: "updated", agentId: childA, item: textItem("late-alpha", "STALE_ALPHA_EVENT") });
      listener({ type: "updated", agentId: childB, item: textItem("answer-b", `UPDATED_CHILD_BETA [Connector](${connectorHref})`) });
    }
  });
  assert.match(log().textContent, /UPDATED_CHILD_BETA/u);
  assert.doesNotMatch(container.textContent, /STALE_ALPHA_EVENT|STALE_CHILD_ALPHA/u);
  await click(log().querySelector('[data-type="context-reference"][role="button"]'));
  assert.equal(observed.references.at(-1).sourceAgentId, childB);
  assertReadonly();

  const betaTurn = { nativeAgentId: childB, nativeSubmissionId: "submission:%current/beta" };
  const betaPrompt = { kind: "user", id: "hidden-beta-dispatch", text: "PRIVATE_BETA_DISPATCH", hidden: true, ...betaTurn };
  const betaReasoning = { kind: "thinking", id: "beta-reasoning", text: "**Checking child state**\n\nObserved live reasoning.", isStreaming: true, ...betaTurn };
  await append(childB, betaPrompt, betaReasoning);
  const thought = () => log().querySelector('[data-kind="thinking"]');
  assert.equal(thought()?.getAttribute("data-status"), "pending");
  assert.match(thought()?.textContent ?? "", /Observed live reasoning/u);
  const thoughtBody = thought().querySelector(".sand-activity-disclosure__visibility");
  assert.equal(thoughtBody.getAttribute("aria-hidden"), "false");
  assert.equal(thoughtBody.hasAttribute("inert"), false);
  await update({ isHostReachable: false });
  assert.equal(polls.size, 0, "Disconnection pauses the existing provider poll");
  assert.equal(thought()?.getAttribute("data-status"), "pending", "A disconnected thought is still unfinished");
  assert.equal(thought()?.getAttribute("data-paused"), "true");
  assert.doesNotMatch(thought()?.textContent ?? "", /Thought|Observed live reasoning/u);
  assert.ok(thought().querySelector(".sand-activity-disclosure__visibility") === thoughtBody, "A pause collapses the existing motion owner");
  assert.equal(thoughtBody.getAttribute("aria-hidden"), "true");
  assert.equal(thoughtBody.hasAttribute("inert"), true);
  assert.equal(thoughtBody.querySelector(".sand-thinking-row__viewport"), null, "Paused reasoning is removed immediately, not merely painted transparent");
  await update({ isVisible: false });
  await update({ isHostReachable: true });
  assert.equal(polls.size, 0, "A hidden reader cannot restart a child poll");
  assert.equal(thought()?.getAttribute("data-status"), "pending");
  assert.equal(thought()?.getAttribute("data-paused"), "true", "Visibility pauses presentation independently of host recovery");
  await update({ isVisible: true });
  const resumedRead = requests.at(-1);
  assert.equal(resumedRead.id, childB);
  assert.equal(polls.size, 1, "Resuming retains one selected child poll");
  await reply(resumedRead, [textItem("answer-b", `UPDATED_CHILD_BETA [Connector](${connectorHref})`), betaPrompt, betaReasoning]);
  assert.equal(thought()?.getAttribute("data-paused"), null);
  assert.match(thought()?.textContent ?? "", /Observed live reasoning/u);
  assert.ok(thought().querySelector(".sand-activity-disclosure__visibility") === thoughtBody, "Resume reuses this reader's motion owner");
  assert.equal(thoughtBody.hasAttribute("inert"), false);

  // A failed observation pauses presentation, without settling or replacing
  // the selected child's reported turn or routing an action to its parent.
  const retainedBetaItems = provider.snapshotsFor(childB).get().items;
  const privateReadError = Object.assign(new Error("PRIVATE_CHILD_READ_DETAILS"), { status: 403 });
  const notice = () => log().querySelector(".sand-chat-connection-notice");
  const retryButton = () => {
    const found = [...notice().querySelectorAll("button")].find(node => /^Retry(?:ing…)?$/u.test(node.textContent));
    assert.ok(found, "The readonly child exposes its injected observation Retry");
    return found;
  };
  const captureOwnedRetry = node => {
    const key = Object.keys(node).find(key => key.startsWith("__reactFiber$"));
    for (let fiber = node[key]; fiber; fiber = fiber.return) {
      const props = fiber.memoizedProps;
      if (props?.entry?.id === notice().dataset.entryId && typeof props.onRetry === "function") return props.onRetry;
    }
    assert.fail("Expected the actual mounted connection notice's injected Retry owner");
  };
  const refuseRead = async (read, request) => act(async () => {
    request.reject(privateReadError);
    await assert.rejects(read, error => error === privateReadError);
  });
  let failedRead;
  await act(async () => { failedRead = provider.refresh(childB); });
  await refuseRead(failedRead, requests.at(-1));
  const unavailableNotice = notice();
  const unavailableId = unavailableNotice.dataset.entryId;
  assert.equal(unavailableNotice.dataset.presentation, "compact");
  assert.equal(unavailableNotice.getAttribute("role"), "alert");
  assert.match(log().textContent, /UPDATED_CHILD_BETA/u, "The failed read preserves the readonly transcript");
  assert.doesNotMatch(container.textContent, /PRIVATE_CHILD_READ_DETAILS/u);
  assert.equal(thought()?.getAttribute("data-status"), "pending");
  assert.equal(thought()?.getAttribute("data-paused"), "true");
  assert.equal(provider.snapshotsFor(childB).get().items.find(item => item.id === betaReasoning.id).isStreaming, true);
  assert.equal(polls.size, 0, "A terminal read failure stops automatic polling");
  assert.equal(retryButton().disabled, false);
  const retiredReadRetry = captureOwnedRetry(retryButton());
  const parentEffects = { selections: observed.selections.length, approvals: observed.approvals.length };

  // This read starts outside the notice's own pending state, so the disabled
  // control proves that the retained untyped error gained retrying:true.
  let retainedErrorRetry;
  await act(async () => { retainedErrorRetry = provider.refresh(childB); });
  const retainedErrorRead = requests.at(-1);
  assert.equal(provider.snapshotsFor(childB).get().status, "loading");
  assert.equal(provider.snapshotsFor(childB).get().error, privateReadError);
  assert.ok(notice() === unavailableNotice);
  assert.equal(notice().dataset.entryId, unavailableId);
  assert.equal(retryButton().disabled, true);
  const readsWhileRetrying = requests.length;
  await act(async () => { await retiredReadRetry(); retryButton().click(); });
  assert.equal(requests.length, readsWhileRetrying, "An already retrying owned read cannot start another request");
  assert.equal(thought()?.getAttribute("data-status"), "pending");
  assert.equal(thought()?.getAttribute("data-paused"), "true");
  await refuseRead(retainedErrorRetry, retainedErrorRead);
  assert.equal(notice().dataset.entryId, unavailableId);
  assert.equal(retryButton().disabled, false);

  const readsBeforeClick = requests.length;
  const retry = retryButton();
  await act(async () => { retry.click(); retry.click(); });
  assert.equal(requests.length, readsBeforeClick + 1, "Repeated explicit Retry starts one observation read");
  const explicitRetryRead = requests.at(-1);
  assert.equal(explicitRetryRead.id, childB, "Retry preserves the exact raw child address");
  assert.equal(notice().dataset.entryId, unavailableId);
  assert.equal(retryButton().disabled, true);
  const nativeRetryMarker = { kind: "assistant-text", id: "native-read-marker:%beta", text: "PRIVATE_NATIVE_READ_DETAILS",
    outcome: "aborted", connectionFailure: { kind: "chat-connection", state: "unavailable", reason: "session", agentId: "native:%retained-source/beta", retrying: true } };
  await reply(explicitRetryRead, [...retainedBetaItems, nativeRetryMarker]);
  assert.equal(notice().dataset.entryId, nativeRetryMarker.id, "The reported marker replaces the view-only fallback");
  assert.equal(retryButton().disabled, true, "Resolving the RPC does not finish a reported native retry");
  assert.equal(thought()?.getAttribute("data-status"), "pending", "A connection marker cannot become a terminal child receipt");
  assert.equal(thought()?.getAttribute("data-paused"), null, "A scoped native failure does not pause another exact reported source");
  assert.match(thought()?.textContent ?? "", /Observed live reasoning/u);
  assert.doesNotMatch(container.textContent, /PRIVATE_NATIVE_READ_DETAILS/u);

  let nativeReadFailure;
  await act(async () => { nativeReadFailure = provider.refresh(childB); });
  await refuseRead(nativeReadFailure, requests.at(-1));
  assert.equal(log().querySelectorAll(".sand-chat-connection-notice").length, 1, "A typed marker wins over a retained untyped read error");
  assert.equal(notice().dataset.entryId, nativeRetryMarker.id);
  assert.equal(retryButton().disabled, true);
  assert.match(notice().textContent, /account session needs to be refreshed/u);
  assert.equal(thought()?.getAttribute("data-status"), "pending");
  assert.equal(thought()?.getAttribute("data-paused"), "true", "A whole-reader failure pauses all retained sources despite a cached scoped notice");
  assert.equal(provider.snapshotsFor(childB).get().items.find(item => item.id === betaReasoning.id).isStreaming, true);
  assert.equal(provider.snapshotsFor(childB).get().items.find(item => item.id === nativeRetryMarker.id).outcome, undefined);
  await act(async () => {
    for (const listener of listeners) listener({ type: "updated", agentId: childB,
      item: { ...nativeRetryMarker, connectionFailure: { ...nativeRetryMarker.connectionFailure, retrying: undefined } } });
  });
  assert.equal(retryButton().disabled, false, "Only the reported terminal read marker enables Retry again");
  assert.equal(provider.snapshotsFor(childB).get().error, null);
  assert.equal(thought()?.getAttribute("data-paused"), null, "A new observed receipt retires the whole-reader failure mask");
  // A retained typed terminal marker cannot hide a provider-owned read flight.
  let terminalReadFailure;
  await act(async () => { terminalReadFailure = provider.refresh(childB); });
  assert.equal(retryButton().disabled, true, "A pending history read disables Retry before a native retry marker arrives");
  await refuseRead(terminalReadFailure, requests.at(-1));
  let terminalReadRetry;
  await act(async () => { terminalReadRetry = provider.refresh(childB); });
  assert.equal(notice().dataset.entryId, nativeRetryMarker.id);
  assert.equal(retryButton().disabled, true, "The existing typed notice stays disabled during a whole-reader retry");
  assert.equal(thought()?.getAttribute("data-paused"), "true");
  await refuseRead(terminalReadRetry, requests.at(-1));
  assert.equal(retryButton().disabled, false);
  const retiredNativeRetry = captureOwnedRetry(retryButton());
  await act(async () => {
    for (const listener of listeners) listener({ type: "snapshot", agentId: childB, items: retainedBetaItems });
  });
  assert.equal(notice(), null, "A matching live snapshot removes the observation failure");
  assert.equal(thought()?.getAttribute("data-status"), "pending");
  assert.equal(thought()?.getAttribute("data-paused"), null);
  assert.match(thought()?.textContent ?? "", /Observed live reasoning/u);
  assert.ok(thought().querySelector(".sand-activity-disclosure__visibility") === thoughtBody);
  assert.equal(provider.snapshotsFor(childB).get().items.find(item => item.id === betaReasoning.id).isStreaming, true);
  assert.deepEqual({ selections: observed.selections.length, approvals: observed.approvals.length }, parentEffects);
  assertReadonly();
  const focusedLiveReasoning = thoughtBody.querySelector(".sand-thinking-row__viewport");
  await act(async () => focusedLiveReasoning.focus());
  assert.ok(browser.document.activeElement === focusedLiveReasoning, "The live reasoning viewport receives focus");
  await append(childB, { kind: "assistant-text", id: "beta-terminal", text: "Stopped child reasoning.", outcome: "aborted", ...betaTurn });
  assert.equal(thought()?.getAttribute("data-status"), "completed", "Only the matching structured receipt settles an unfinished turn");
  assert.doesNotMatch(thought()?.textContent ?? "", /Observed live reasoning/u);
  const settledToggle = thought().querySelector(".sand-activity-disclosure__toggle");
  assert.equal(settledToggle.getAttribute("aria-expanded"), "false");
  assert.ok(browser.document.activeElement === settledToggle, "Settlement returns removed live-content focus to its newly mounted disclosure");
  await click(settledToggle);
  const focusedSettledReasoning = thought().querySelector(".sand-thinking-row__viewport");
  await act(async () => focusedSettledReasoning.focus());
  await act(async () => settledToggle.click());
  assert.equal(thought().querySelector(".sand-thinking-row__viewport"), null);
  assert.ok(browser.document.activeElement === settledToggle, "Manual collapse returns focus only to this reader's owning toggle");
  assert.match(log().textContent, /Stopped child reasoning/u);
  assert.doesNotMatch(container.textContent, /PRIVATE_BETA_DISPATCH/u);
  assertReadonly();

  let oldScopeRefresh;
  await act(async () => { oldScopeRefresh = provider.refresh(childB); });
  const oldScopeRead = requests.at(-1);
  const childC = "child:%raw/new-account";
  await act(async () => {
    provider.setAccount("fixture-account-b");
    mounted.update({ parentAgentId: "new-parent:%raw", selectedAgentId: childC, subagents: [child(childC, "Gamma")] });
  });
  const newScopeRead = requests.at(-1);
  assert.equal(oldScopeRead.signal.aborted, true);
  assert.equal(newScopeRead.id, childC);
  assert.doesNotMatch(container.textContent, /UPDATED_CHILD_BETA/u);
  const readsAfterAccountChange = requests.length;
  await act(async () => { await retiredReadRetry(); await retiredNativeRetry(); });
  assert.equal(requests.length, readsAfterAccountChange, "Retired child/account callbacks cannot refresh either old or new readers");
  assert.deepEqual(observed.approvals, [parent], "Reader recovery never invokes a parent approval action");
  await reply(newScopeRead, [textItem("answer-c", "CURRENT_CHILD_GAMMA")]);
  await act(async () => { oldScopeRead.resolve([textItem("late-scope", "STALE_OLD_SCOPE")]); await oldScopeRefresh; });
  assert.match(log().textContent, /CURRENT_CHILD_GAMMA/u);
  assert.doesNotMatch(container.textContent, /STALE_OLD_SCOPE|UPDATED_CHILD_BETA|STALE_CHILD_ALPHA/u);
  assert.equal(provider.snapshotsFor(childC).get().accountKey, "fixture-account-b");
  assert.equal(polls.size, 1);
  assertReadonly();
  assert.ok(requests.every(request => [childA, childB, childC].includes(request.id)), "All reads target reported children, never a parent or foreign ID");
  outside.remove();

  await t.test("reported metadata reaches the same panel projection only at genuine settlement", async () => {
    const deferred = () => {
      let resolve, reject;
      const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
      return { promise, resolve, reject };
    };
    let clock = reportedAt, activity = ["Earlier activity", "**Checking** [the report](https://reference.test)", "  "];
    const changes = [], completions = [], steers = [];
    const runtime = fixture.createSubagentRuntime({ getConversationId: () => parent, resolveBoxId: () => "fixture-box",
      computerUse: { freeWindow() {} }, emitAsyncTasksChanged() {}, now: () => clock });
    runtime.setSubagentEventHandler(event => changes.push(event));
    runtime.setBackgroundSubagentHandler(event => completions.push(event));
    const first = deferred(), continued = deferred();
    const runner = (overrides = {}) => ({
      run(prompt, options) { steers.push({ prompt, options }); return continued.promise; }, interrupt() {},
      getResolvedOutline: async () => [], getObservedToolCallCount: () => 0,
      getActivitySnapshot: () => activity, getTranscriptPath: () => null, ...overrides,
    });
    const dispatch = turn => runtime.dispatchBackgroundSubagent({ subagentAgentId: childA, subagentType: "fixture", toolCallId: "task:%raw/call",
      prompt: "A private dispatch directive ".repeat(100), run: () => turn.promise });
    const record = () => runtime.listSubagents()[0];
    const projected = () => fixture.projectConversationOutlineSubagents(runtime.listSubagents())[0];
    runtime.sessions.set(childA, runner()); dispatch(first);
    assert.equal(projected().subagentId, childA);
    assert.equal(fixture.subagentStatusPreview(projected()), "Checking the report");
    assert.equal(Object.hasOwn(record(), "objective"), false, "Metadata does not introduce full hidden dispatch prompts");
    assert.equal(Object.hasOwn(record(), "completedAtMs"), false);
    activity.push("Actual latest activity");
    assert.equal(projected().statusSummary, "Actual latest activity");
    assert.equal(runtime.steerSubagent(childA, "A private steering directive"), "ok");
    clock += 1000; first.resolve({ text: "", aborted: true });
    await runtime.drainBackgroundSubagents();
    assert.equal(steers.length, 1);
    assert.equal(projected().status, "running");
    assert.equal(Object.hasOwn(projected(), "completedAtMs"), false, "A pending steer is not completion");
    assert.equal(completions.length, 0);
    const result = "x".repeat(510) + "😀" + "result ".repeat(100);
    clock += 6000; continued.resolve({ text: result, aborted: false });
    await runtime.drainBackgroundSubagents();
    assert.equal(projected().status, "done"); assert.equal(projected().completedAtMs, clock);
    assert.equal(record().statusSummary, "x".repeat(510) + "…", "The bounded source does not split a surrogate pair");
    assert.equal(fixture.subagentStatusPreview(projected()), "x".repeat(59) + "…");
    assert.equal(completions[0].result, result.trim(), "The existing full result callback retains its original whitespace normalization");
    assert.equal(changes.at(-1).subagents[0].completedAtMs, clock);

    activity = [];
    const stopped = deferred();
    runtime.sessions.set(childA, runner()); clock += 1000; dispatch(stopped);
    assert.equal(projected().status, "running");
    assert.equal(Object.hasOwn(projected(), "statusSummary"), false);
    assert.equal(Object.hasOwn(projected(), "completedAtMs"), false, "Redispatch clears the preceding terminal metadata");
    assert.equal(runtime.abortSubagent(childA), "ok");
    assert.equal(Object.hasOwn(projected(), "completedAtMs"), false, "A stop request itself does not settle the child");
    clock += 3000; stopped.resolve({ text: "Late result", aborted: false });
    await runtime.drainBackgroundSubagents();
    assert.equal(projected().status, "aborted"); assert.equal(projected().completedAtMs, clock);
    assert.equal(projected().statusSummary, "Stopped by the parent agent.");
    assert.equal(completions.length, 1, "A stopped child retains the existing completion suppression");

    const failed = deferred();
    runtime.sessions.set(childA, runner({ getActivitySnapshot() { throw new Error("Unavailable optional metadata"); } }));
    clock += 1000; dispatch(failed);
    assert.equal(projected().status, "running"); assert.equal(Object.hasOwn(projected(), "statusSummary"), false);
    clock += 2000; failed.reject(new Error("Actual reported task failure"));
    await runtime.drainBackgroundSubagents();
    assert.equal(projected().status, "error"); assert.equal(projected().completedAtMs, clock);
    assert.equal(fixture.subagentStatusPreview(projected()), "Actual reported task failure");
    runtime.reset(); assert.deepEqual(runtime.listSubagents(), []);
  });

  await t.test("completion labels use native compact calendar units and reject unsupported metadata", () => {
    const now = new Date(2026, 9, 8, 12).getTime();
    for (const [age, expected] of [[0, "1m ago"], [59 * 60000, "59m ago"], [3600000, "1h ago"],
      [86400000, "1d ago"], [7 * 86400000, "1w ago"], [30 * 86400000, "1mo ago"], [365 * 86400000, "1y ago"]]) {
      assert.equal(fixture.subagentCompletionTime(now - age, now), expected);
    }
    assert.equal(fixture.subagentCompletionTime(new Date(2026, 2, 7, 23, 30).getTime(), new Date(2026, 2, 9, 0, 30).getTime()), "2d ago");
    assert.equal(fixture.subagentCompletionTime(NaN, now), null);
    const base = { subagentId: childA, subagentType: "fixture", title: "Reported child", startedAtMs: now - 1000 };
    const rows = fixture.projectConversationOutlineSubagents([
      { ...base, status: "running", completedAtMs: now, statusSummary: 42 },
      { ...base, status: "done", completedAtMs: now - 2000 },
      { ...base, status: "error", completedAtMs: Infinity },
    ]);
    assert.ok(rows.every(row => !Object.hasOwn(row, "completedAtMs")), "Running, reversed and invalid timestamps cannot create completion labels");
    assert.equal(Object.hasOwn(rows[0], "statusSummary"), false);
    assert.equal(fixture.subagentStatusPreview({ ...base, status: "running", statusSummary: " \n " }), "Working");
  });

  await t.test("the actual panel receives scoped roster events and reads without retaining every child", async t => {
    const reads = [], rosterPolls = new Map(), readerPolls = new Map(), readerReads = [];
    let rosterListener, transportListener, secondary;
    const rosterProvider = fixture.createSubagentRosterProvider({ accountKey: null,
      coordinator: { getSubagents(args, options) {
        let resolve;
        const promise = new Promise(done => { resolve = done; });
        reads.push({ args, signal: options.signal, promise, resolve }); return promise;
      } },
      events: {
        subscribe(family, listener) { assert.equal(family, "subagents"); rosterListener = listener; return () => { rosterListener = null; }; },
        subscribeTransportState(listener) { transportListener = listener; return () => { transportListener = null; }; },
      },
      scheduler: {
        setInterval(callback, intervalMs) { const handle = {}; rosterPolls.set(handle, { callback, intervalMs }); return handle; },
        clearInterval(handle) { rosterPolls.delete(handle); },
      },
    });
    const reader = fixture.createConversationOutlineProvider({ accountKey: "roster-account-a",
      coordinator: { getConversationOutline(args) { readerReads.push(args); return Promise.resolve([]); } },
      events: { subscribe() { return () => {}; }, subscribeTransportState() { return () => {}; } },
      scheduler: { setInterval(callback, intervalMs) { const handle = {}; readerPolls.set(handle, { callback, intervalMs }); return handle; }, clearInterval(handle) { readerPolls.delete(handle); } },
    });
    t.after(async () => { if (secondary) await act(async () => secondary.unmount()); rosterProvider.dispose(); reader.dispose(); });
    const props = { parentAgentId: parent, parentName: "Reported parent", provider: reader, rosterProvider, subagents: [] };
    const mountSecondary = (patch = {}) => fixture.mount({ ...props, ...patch }, { selections: [], links: [], references: [], approvals: [] });
    await act(async () => { secondary = mountSecondary({ isVisible: false }); });
    assert.equal(reads.length, 0, "An initially hidden unauthenticated panel cannot request a roster");
    await act(async () => rosterProvider.setAccount("roster-account-a"));
    assert.equal(reads.length, 0, "Account binding preserves the hidden panel's lack of a read lease");
    await act(async () => secondary.update({ isVisible: true }));
    assert.deepEqual(reads[0].args, { id: parent });
    assert.match(secondary.container.textContent, /Loading subagents/u);
    const live = { ...child(childA, "Reported Alpha"), startedAtMs: reportedAt - 2000, statusSummary: "**Reading** the reported source" };
    await act(async () => rosterListener({ parentAgentId: "foreign:%unreported", subagents: [live] }));
    assert.equal(secondary.container.querySelector("[data-subagent-id]"), null);
    await act(async () => rosterListener({ parentAgentId: parent, subagents: [live] }));
    assert.match(secondary.container.textContent, /Reported Alpha.*Reading the reported source/su);
    assert.deepEqual([...rosterPolls.values()].map(poll => poll.intervalMs), [2000]);
    await act(async () => { reads[0].resolve([]); await reads[0].promise; });
    assert.match(secondary.container.textContent, /Reported Alpha/u, "An older empty read cannot overwrite a newer lifecycle event");
    assert.equal(readerReads.length, 0, "The overview reads only the parent roster, never every child transcript");
    let pending;
    await act(async () => { pending = rosterProvider.refresh(parent); });
    const released = reads.at(-1);
    await act(async () => secondary.update({ isVisible: false }));
    assert.equal(released.signal.aborted, true);
    assert.equal(rosterPolls.size, 0);
    await act(async () => { released.resolve([{ ...live, title: "STALE_RELEASED_ROSTER" }]); await pending; });
    assert.doesNotMatch(secondary.container.textContent, /STALE_RELEASED_ROSTER/u);
    await act(async () => secondary.update({ isVisible: true }));
    const beforeDown = reads.at(-1);
    await act(async () => transportListener("down"));
    assert.equal(beforeDown.signal.aborted, true);
    assert.equal(rosterPolls.size, 0, "Transport loss immediately pauses parent metadata polling");
    await act(async () => { beforeDown.resolve([]); await beforeDown.promise; });
    assert.match(secondary.container.textContent, /Reported Alpha/u);
    assert.equal(rosterProvider.snapshotsFor(parent).get().status, "error", "A disconnected read cannot clear the transport error");
    await act(async () => transportListener("connected"));
    const afterReconnect = reads.at(-1);
    await act(async () => { afterReconnect.resolve([]); await afterReconnect.promise; });
    assert.equal(secondary.container.querySelector("[data-subagent-id]"), null, "An authoritative empty roster clears its prior children through refresh");
    assert.equal(rosterPolls.size, 0, "A terminal or empty roster retains lifecycle events without polling");
    await act(async () => { pending = rosterProvider.refresh(parent); });
    const oldAccountRead = reads.at(-1);
    await act(async () => { secondary.unmount(); rosterProvider.setAccount("roster-account-b"); reader.setAccount("roster-account-b"); secondary = mountSecondary(); });
    const newAccountRead = reads.at(-1);
    assert.equal(oldAccountRead.signal.aborted, true);
    await act(async () => { oldAccountRead.resolve([{ ...live, title: "STALE_ACCOUNT_ROSTER" }]); await pending; });
    assert.doesNotMatch(secondary.container.textContent, /STALE_ACCOUNT_ROSTER|Reported Alpha/u);
    const finished = { ...child(childB, "Reported Beta", "done"), statusSummary: "**Finished** the current report", completedAtMs: Date.now() - 120000 };
    await act(async () => { newAccountRead.resolve([finished]); await newAccountRead.promise; });
    assert.match(secondary.container.textContent, /Reported Beta.*Finished the current report/su);
    assert.equal(rosterProvider.snapshotsFor(parent).get().accountKey, "roster-account-b");
    assert.equal(rosterPolls.size, 0);
    const beforeLeases = reads.length;
    let releaseSlow, releaseFast;
    await act(async () => {
      releaseSlow = rosterProvider.retain(parent, { pollIntervalMs: 4000 });
      releaseFast = rosterProvider.retain(parent, { pollIntervalMs: 2000 });
    });
    assert.equal(reads.length, beforeLeases + 1, "Two visible parent readers share one in-flight read");
    assert.deepEqual([...rosterPolls.values()].map(poll => poll.intervalMs), [2000]);
    const sharedRead = reads.at(-1);
    await act(async () => releaseFast());
    assert.deepEqual([...rosterPolls.values()].map(poll => poll.intervalMs), [4000]);
    await act(async () => releaseSlow());
    assert.equal(rosterPolls.size, 0, "A remaining terminal overview lease does not retain another reader's polling");
    await act(async () => { sharedRead.resolve([finished]); await sharedRead.promise; });
    assert.ok(reads.every(read => read.args.id === parent), "All roster requests retain the exact raw parent ID");
    assert.equal(readerReads.length, 0);
  });
});
