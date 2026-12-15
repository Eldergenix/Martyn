import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { MessageChannel } from "node:worker_threads";
import { build } from "esbuild";
import { Window } from "happy-dom";

const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-widget-interactions-"));
const output = path.join(temporary, "widget.mjs");
await build({ stdin: { contents: [
  'import { act, createElement } from "react";',
  'import { createRoot } from "react-dom/client";',
  'import { WidgetTranscriptCard } from "./frontend/src/recovered/features/conversation/cards/transcript-card/views/widget.tsx";',
  'import { TranscriptCardLeafProvider } from "./frontend/src/recovered/features/conversation/cards/transcript-card/views/shared.tsx";',
  'import { createWidgetInteractionAdapter } from "./frontend/src/recovered/features/conversation/cards/transcript-card/widget-interactions.ts";',
  'export { sandWidgetSchema } from "./source/shared/sand-widgets.ts";',
  'export { sendMessageParameters } from "./source/host/runner/tools/send-message-schema.ts";',
  'export { zodToJsonSchema } from "zod-to-json-schema";',
  'export { act, createWidgetInteractionAdapter };',
  'export async function mountWidget(entry, scope, transport) {',
  '  const container = document.createElement("div");',
  '  document.body.append(container);',
  '  const root = createRoot(container);',
  '  const adapter = createWidgetInteractionAdapter({ scope, transport });',
  '  let currentEntry = entry, currentScope = scope, stale = false;',
  '  adapter.replaceEntries([currentEntry]);',
  '  const render = () => root.render(createElement(TranscriptCardLeafProvider, {',
  '    value: { scope: currentScope, widgetInteractions: adapter, cloudAgents: null },',
  '  }, createElement(WidgetTranscriptCard, { entry: currentEntry, isStale: stale, isKeyboardTarget: true })));',
  '  await act(async () => render());',
  '  return {',
  '    container, adapter,',
  '    async refresh() { await act(async () => adapter.replaceEntries([currentEntry])); },',
  '    async update(next) {',
  '      await act(async () => {',
  '        if (next.scope != null) { currentScope = next.scope; adapter.setScope(currentScope); }',
  '        if (next.entry != null) currentEntry = next.entry;',
  '        if (next.stale != null) stale = next.stale;',
  '        adapter.replaceEntries([currentEntry]);',
  '        render();',
  '      });',
  '    },',
  '    async remount() { await act(async () => root.render(null)); await act(async () => render()); },',
  '    async dispose() { await act(async () => root.unmount()); adapter.dispose(); container.remove(); },',
  '  };',
  '}',
].join("\n"), resolveDir: process.cwd(), loader: "tsx", sourcefile: "widget-interaction-fixture.tsx" },
outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", jsx: "automatic", loader: { ".css": "empty" } });

const browser = new Window({ url: "https://widget.test" });
const channels = [];
class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
const globals = new Map();
for (const [name, value] of Object.entries({
  window: browser, document: browser.document, navigator: browser.navigator,
  HTMLElement: browser.HTMLElement, Element: browser.Element, Node: browser.Node,
  MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true,
})) {
  globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}
// This fixture represents a foreground document; focus outside the card must still be preserved.
browser.document.hasFocus = () => true;
const { act, mountWidget, createWidgetInteractionAdapter, sandWidgetSchema, sendMessageParameters, zodToJsonSchema } = await import(pathToFileURL(output).href);
after(async () => {
  await browser.happyDOM.close();
  for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
  for (const [name, descriptor] of globals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
  await rm(temporary, { recursive: true, force: true });
});

const scope = { accountSlot: "account-a", agentId: "agent-a" };
const question = (id = "question-a", overrides = {}) => ({
  kind: "send-message", id, replyToId: "turn-a",
  message: { type: "widget", widget: {
    prompt: "How should I continue?", helpText: "Choose one response.",
    options: [
      { label: "Use defaults (Recommended)", value: "choice-default", description: "Keep the existing settings.", style: "primary" },
      { label: "Ask first", value: "choice-review", description: "Review the next step." },
    ], allowCustom: true,
  } }, ...overrides,
});
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function fixture(t, entry = question()) {
  const answers = [], dismissals = [], requests = [];
  const view = await mountWidget(entry, scope, {
    respondToWidget(args) { const next = deferred(); answers.push(next); requests.push({ method: "respond", args }); return next.promise; },
    dismissWidget(args) { const next = deferred(); dismissals.push(next); requests.push({ method: "dismiss", args }); return next.promise; },
  });
  t.after(() => view.dispose());
  return Object.assign(view, {
    answers, dismissals, requests,
    getCard() { return view.container.querySelector("section"); },
    choices() { return [...view.container.querySelectorAll('[role="radio"]')]; },
  });
}
async function choose(view, index = 1) {
  const button = view.choices()[index];
  await act(async () => { button.focus(); button.click(); button.click(); });
  assert.equal(view.getCard().getAttribute("aria-busy"), "true");
  assert.ok(view.choices().every(button => button.disabled));
  await act(async () => delay(200));
}
function key(target, value, extra = {}) {
  const event = new browser.KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, ...extra });
  act(() => target.dispatchEvent(event));
  return event;
}
function typeCustom(input, value) {
  act(() => {
    Object.getOwnPropertyDescriptor(browser.HTMLTextAreaElement.prototype, "value").set.call(input, value);
    input.dispatchEvent(new browser.Event("input", { bubbles: true }));
  });
}

test("platform questionnaire fences compatibility failures and retains focus when saved controls resolve", async t => {
  const entry = question("platform-question:review", {
    message: { type: "widget", widget: { prompt: "Review the choice", options: [], allowCustom: true,
      platformQuestionnaire: { revision: 0, questions: [
        { id: "choice", question: "Which option?", allowMultiple: false, allowFreeform: true, options: [{ id: "one", label: "One" }] },
      ] } } },
  });
  await t.test("a throwing idle compatibility adapter cannot dispatch the answer twice", async t => {
    const view = await fixture(t, entry);
    let calls = 0;
    view.adapter.respond = async () => { calls += 1; throw new Error("Unconfirmed transport result"); };
    const custom = view.container.querySelector("textarea");
    typeCustom(custom, "My answer");
    await act(async () => {
      custom.focus();
      const form = view.container.querySelector("form");
      form.dispatchEvent(new browser.Event("submit", { bubbles: true, cancelable: true }));
      form.dispatchEvent(new browser.Event("submit", { bubbles: true, cancelable: true }));
    });
    assert.equal(calls, 1);
    assert.equal(view.adapter.getSnapshot(entry.id).state, "idle", "the compatibility adapter did not supply an uncertainty fence");
    assert.equal(view.getCard().dataset.state, "unconfirmed");
    assert.ok(view.container.querySelector("fieldset").disabled, "the fieldset disables all answer controls");
    assert.ok(view.container.querySelector('button[type="submit"]').disabled);
    await act(async () => view.container.querySelector("form").dispatchEvent(
      new browser.Event("submit", { bubbles: true, cancelable: true }),
    ));
    assert.equal(calls, 1);
    assert.ok(browser.document.activeElement === view.getCard(), `focus remains on ${browser.document.activeElement?.tagName}`);
  });
  await t.test("saved skipped state removes controls and restores focus inside the card", async t => {
    const view = await fixture(t, entry);
    view.container.querySelector("textarea").focus();
    await view.update({ entry: { ...entry, widgetSkipped: true } });
    assert.equal(view.getCard().dataset.state, "skipped");
    assert.equal(view.container.querySelector("form"), null);
    assert.match(view.container.textContent, /Skipped/);
    assert.ok(browser.document.activeElement === view.getCard(), `focus remains on ${browser.document.activeElement?.tagName}`);
    assert.equal(view.requests.length, 0);
  });
});

test("widget response cards preserve acknowledged actions and fence uncertain or replaced requests", async t => {
  await t.test("custom-only questions retain producer fields, focus their input and settle one real submission", async t => {
    const customOnly = { prompt: "What should the next step be?", options: [], allowCustom: true };
    assert.equal(sandWidgetSchema.safeParse(customOnly).success, true);
    const produced = sendMessageParameters.safeParse({ type: "widget", widget: customOnly });
    assert.equal(produced.success, true);
    for (const allowCustom of [false, undefined]) {
      const unanswerable = { prompt: customOnly.prompt, options: [], ...(allowCustom == null ? {} : { allowCustom }) };
      assert.equal(sandWidgetSchema.safeParse(unanswerable).success, false);
      assert.equal(sendMessageParameters.safeParse({ type: "widget", widget: unanswerable }).success, false);
    }
    const exported = zodToJsonSchema(sendMessageParameters);
    const properties = exported.properties.widget.properties;
    assert.equal(properties.prompt.type, "string");
    assert.equal(properties.prompt.minLength, 1);
    assert.equal(properties.options.type, "array");
    assert.equal(properties.options.maxItems, 6);
    assert.equal(properties.allowCustom.type, "boolean");
    assert.ok(exported.properties.widget.required.includes("prompt"));
    assert.ok(exported.properties.widget.required.includes("options"));

    const view = await fixture(t, question("question-custom", { message: { type: "widget", widget: produced.data.widget } }));
    const input = view.container.querySelector("textarea");
    assert.equal(view.choices().length, 0);
    assert.equal(browser.document.activeElement, input, "An available custom-only question focuses its actual answer field");
    typeCustom(input, " \t\n ");
    key(input, "Enter");
    assert.equal(view.requests.length, 0, "Whitespace alone cannot send a response");
    typeCustom(input, "  An authored answer \n");
    key(input, "Enter");
    key(input, "Enter");
    assert.deepEqual(view.requests, [{ method: "respond", args: { entryId: "question-custom", value: "An authored answer", agentId: "agent-a" } }]);
    assert.equal(view.getCard().getAttribute("aria-busy"), "true");
    await act(async () => view.answers[0].resolve({ accepted: true }));
    assert.equal(view.getCard().dataset.state, "answered");
    assert.equal(view.container.querySelector('[aria-label="Your answer"]').textContent, "An authored answer");
    assert.equal(view.container.querySelector("textarea"), null);
  });

  await t.test("duplicate choices stay pending through refresh and resolve without a new transcript projection", async t => {
    const view = await fixture(t);
    assert.equal(browser.document.activeElement, view.getCard(), "A current available question focuses its own card once");
    await choose(view);
    assert.deepEqual(view.requests, [{ method: "respond", args: { entryId: "question-a", value: "choice-review", agentId: "agent-a" } }]);
    assert.match(view.getCard().textContent, /Sending answer/);
    await view.refresh();
    assert.equal(view.adapter.getSnapshot("question-a").state, "pending");
    assert.ok(view.choices().every(button => button.disabled));
    await view.remount();
    assert.equal(view.choices()[1].getAttribute("aria-busy"), "true", "Remounts retain the actual pending choice");
    assert.equal(view.choices()[1].getAttribute("aria-checked"), "true");
    const outside = browser.document.createElement("input");
    browser.document.body.append(outside);
    outside.focus();
    await act(async () => view.answers[0].resolve({ accepted: true }));
    assert.equal(view.getCard().dataset.state, "answered");
    assert.equal(view.choices().length, 0);
    assert.match(view.container.querySelector('[aria-label="Your answer"]').textContent, /Ask first/);
    assert.equal(browser.document.activeElement, outside, "Settlement must not move focus from another input");
    await view.refresh();
    assert.equal(view.getCard().dataset.state, "answered", "An unresolved transcript refresh cannot erase a confirmed answer");
    await view.update({ entry: question("question-next") });
    assert.equal(browser.document.activeElement, outside, "An incoming question must not steal focus from an existing input");
    assert.equal(view.requests.length, 1);
    outside.remove();
  });

  await t.test("dismissal uses the real acknowledged path and cannot dispatch twice", async t => {
    const view = await fixture(t);
    const button = view.container.querySelector('[aria-label="Dismiss question without answering"]');
    await act(async () => { button.focus(); button.click(); button.click(); });
    assert.equal(view.requests.length, 1);
    assert.equal(view.requests[0].method, "dismiss");
    assert.equal(view.getCard().getAttribute("aria-busy"), "true");
    assert.match(view.getCard().textContent, /Dismissing question/);
    assert.equal(browser.document.activeElement, view.getCard(), "Removed or disabled controls retain focus within their own card");
    await act(async () => view.dismissals[0].resolve({ accepted: true }));
    assert.equal(view.getCard().dataset.state, "dismissed");
    assert.equal(view.choices().length, 0);
    await view.refresh();
    assert.equal(view.getCard().dataset.state, "dismissed");
  });

  await t.test("lost confirmation remains blocked after refresh/remount until authoritative settlement", async t => {
    const view = await fixture(t);
    await choose(view);
    await act(async () => view.answers[0].reject(new Error("Response lost after possible acceptance")));
    assert.equal(view.getCard().dataset.state, "unconfirmed");
    assert.ok(view.choices().every(button => button.disabled));
    assert.match(view.container.querySelector('[role="alert"]').textContent, /Could not confirm/);
    assert.ok(![...view.container.querySelectorAll("button")].some(button => /retry/i.test(button.textContent)));
    await view.refresh();
    await view.remount();
    assert.equal(view.getCard().dataset.state, "unconfirmed");
    assert.ok(view.choices().every(button => button.disabled));
    key(view.getCard(), "1");
    const second = await view.adapter.respond("question-a", "choice-default");
    assert.equal(second.kind, "ignored");
    assert.equal(view.requests.length, 1);
    await view.update({ entry: question("question-a", { respondedValue: "choice-review" }) });
    assert.equal(view.getCard().dataset.state, "answered");
  });

  await t.test("explicit negative acknowledgment gives honest feedback and allows another choice", async t => {
    const view = await fixture(t);
    await choose(view);
    await act(async () => view.answers[0].resolve({ accepted: false }));
    assert.equal(view.getCard().dataset.state, "rejected");
    assert.match(view.container.querySelector('[role="alert"]').textContent, /not accepted/);
    assert.ok(view.choices().every(button => !button.disabled));
    await choose(view, 0);
    assert.equal(view.requests.length, 2);
    assert.equal(view.requests[1].args.value, "choice-default", "The recommended label never replaces an explicit server value");
    await act(async () => view.answers[1].resolve({ accepted: true }));
    assert.equal(view.getCard().dataset.state, "answered");
  });

  await t.test("canonical answer, dismissal or skip supersedes a delayed local receipt", async t => {
    for (const authoritative of [{ respondedValue: "choice-default" }, { widgetDismissed: true }, { widgetSkipped: true }]) {
      const view = await fixture(t);
      await choose(view);
      await view.update({ entry: question("question-a", authoritative) });
      const expected = authoritative.widgetSkipped ? "skipped" : authoritative.widgetDismissed ? "dismissed" : "answered";
      assert.equal(view.getCard().dataset.state, expected);
      await act(async () => view.answers[0].resolve({ accepted: true }));
      assert.equal(view.getCard().dataset.state, expected);
      assert.equal(view.adapter.getSnapshot("question-a").state, expected);
      if (authoritative.respondedValue != null) assert.equal(view.adapter.getSnapshot("question-a").value, "choice-default");
    }
  });

  await t.test("changed request and account owners ignore old receipts", async t => {
    for (const replacement of ["question", "reply", "account"]) {
      const view = await fixture(t);
      await choose(view);
      if (replacement === "account") await view.update({ scope: { accountSlot: "account-b", agentId: "agent-b" } });
      else if (replacement === "reply") await view.update({ entry: question("question-a", { replyToId: "turn-b" }) });
      else {
        const next = question();
        next.message.widget.prompt = "A different question";
        await view.update({ entry: next });
      }
      assert.equal(view.getCard().dataset.state, "idle");
      await act(async () => view.answers[0].resolve({ accepted: true }));
      assert.equal(view.getCard().dataset.state, "idle");
      assert.equal(view.adapter.getSnapshot("question-a").state, "idle");
      assert.equal(view.container.querySelector('[aria-label="Your answer"]'), null);
      assert.ok(view.choices().every(button => !button.disabled));
    }
  });

  await t.test("numeric/custom keyboard handling respects IME, editable targets, overlays and stale history", async t => {
    const view = await fixture(t);
    key(view.getCard(), "1", { isComposing: true });
    key(view.getCard(), "1", { repeat: true });
    const outside = browser.document.createElement("textarea");
    browser.document.body.append(outside);
    outside.focus();
    key(outside, "1");
    const menu = browser.document.createElement("div");
    menu.setAttribute("role", "menu");
    menu.dataset.state = "open";
    browser.document.body.append(menu);
    view.getCard().focus();
    key(view.getCard(), "1");
    menu.remove();
    await act(async () => delay(200));
    assert.equal(view.requests.length, 0);
    const custom = view.container.querySelector("textarea");
    key(view.getCard(), "3");
    assert.equal(browser.document.activeElement, custom, "The next number focuses the explicit custom-answer field");
    typeCustom(custom, "  My own answer  ");
    assert.ok(view.container.querySelector('button[type="submit"]'), "The real input event exposes a custom submission");
    key(custom, "Enter", { isComposing: true });
    key(custom, "Enter", { shiftKey: true });
    assert.equal(view.requests.length, 0);
    key(custom, "Enter");
    assert.equal(view.requests.length, 1);
    assert.equal(view.requests[0].args.value, "My own answer");
    await act(async () => view.answers[0].resolve({ accepted: true }));
    assert.equal(view.getCard().dataset.state, "answered");
    await view.update({ entry: question("question-stale"), stale: true });
    assert.equal(view.getCard().dataset.state, "stale");
    assert.ok(view.choices().every(button => button.disabled));
    key(view.getCard(), "1");
    assert.equal(view.requests.length, 1);
    outside.remove();
  });

  await t.test("a scope change during pending notification prevents any transport dispatch", async () => {
    let calls = 0, changed = false;
    const adapter = createWidgetInteractionAdapter({ scope, transport: {
      respondToWidget: async () => { calls += 1; return { accepted: true }; },
      dismissWidget: async () => { calls += 1; return { accepted: true }; },
    } });
    adapter.replaceEntries([question()]);
    const unsubscribe = adapter.subscribe(() => {
      if (!changed && adapter.getSnapshot("question-a").state === "pending") {
        changed = true;
        adapter.setScope({ accountSlot: "account-b", agentId: "agent-b" });
      }
    });
    const result = await adapter.respond("question-a", "choice-default");
    assert.equal(result.kind, "stale");
    assert.equal(calls, 0);
    unsubscribe();
    adapter.dispose();
  });
});
