import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { MessageChannel } from "node:worker_threads";
import { build } from "esbuild";
import { Window } from "happy-dom";

const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-intelligent-ui-"));
const outfile = path.join(temporary, "fixture.mjs");
await build({ stdin: { contents: `
  export { act, createElement } from "react";
  export { createRoot } from "react-dom/client";
  export { IntelligentUiBlock } from "./frontend/src/recovered/features/conversation/workspace/intelligent-ui.tsx";
  export { AssistantMessageContent, UserMessageContent } from "./frontend/src/recovered/features/conversation/workspace/transcript.tsx";
  export * from "./source/shared/intelligent-ui.ts";
`, resolveDir: process.cwd(), loader: "tsx", sourcefile: "intelligent-ui-fixture.tsx" },
outfile, bundle: true, format: "esm", platform: "node", target: "node22", jsx: "automatic", loader: { ".css": "empty" } });

const browser = new Window({ url: "https://intelligent-ui.test", settings: { disableCSSFileLoading: true, disableJavaScriptFileLoading: true } });
const channels = [];
class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
const globals = new Map();
for (const [name, value] of Object.entries({
  window: browser, document: browser.document, navigator: browser.navigator,
  HTMLElement: browser.HTMLElement, Element: browser.Element, Node: browser.Node,
  MutationObserver: browser.MutationObserver, ResizeObserver: browser.ResizeObserver,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  requestAnimationFrame: browser.requestAnimationFrame.bind(browser), cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
  MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true,
})) {
  globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}
const { act, createElement, createRoot, IntelligentUiBlock, AssistantMessageContent, UserMessageContent,
  compileIntelligentUi, evaluateIntelligentUiExpression, INTELLIGENT_UI_MAX_COMPONENTS, INTELLIGENT_UI_MAX_SOURCE } = await import(pathToFileURL(outfile).href);
after(async () => {
  await browser.happyDOM.close();
  for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
  for (const [name, descriptor] of globals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
  await rm(temporary, { recursive: true, force: true });
});

async function mount(t, Component, initialProps) {
  const container = browser.document.createElement("div");
  browser.document.body.append(container);
  const root = createRoot(container);
  let props = initialProps;
  const render = () => root.render(createElement(Component, props));
  await act(async () => render());
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  return {
    container,
    async update(next) { props = { ...props, ...next }; await act(async () => render()); },
    async reload() { await act(async () => root.render(null)); await act(async () => render()); },
  };
}
function setNumber(input, value) {
  act(() => {
    Object.getOwnPropertyDescriptor(browser.HTMLInputElement.prototype, "value").set.call(input, String(value));
    input.dispatchEvent(new browser.Event("input", { bubbles: true }));
    input.dispatchEvent(new browser.Event("change", { bubbles: true }));
  });
}
function key(target, key) {
  act(() => target.dispatchEvent(new browser.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const stateScope = (name, accountKey = "experience-account") => ({ accountKey, conversationId: `conversation-${name}`, messageId: `message-${name}`, blockId: "block-0" });
const buttonNamed = (container, name) => [...container.querySelectorAll("button")].find(button => button.textContent.trim() === name);
const calculator = {
  id: "bill", type: "calculator", title: "Bill splitter",
  inputs: [
    { id: "amount", label: "Bill amount", value: 120, min: 0, max: 1000, step: 1 },
    { id: "people", label: "People", value: 4, min: 1, max: 30, step: 1 },
  ],
  outputs: [{ label: "Each person pays", expression: "amount / people", prefix: "$", precision: 2 }],
};
const checklist = { id: "plan", type: "checklist", title: "Dinner plan", items: [{ id: "reserve", label: "Choose a restaurant", checked: false }] };
const line = component => JSON.stringify(component);
const fence = source => "```praxa-ui\n" + source + "\n```";

test("complete records work during streaming and preserve controls until the answer finishes", async t => {
  const first = line(calculator), second = line(checklist);
  const view = await mount(t, IntelligentUiBlock, { source: first + "\n" + second.slice(0, 35), streaming: true });
  assert.match(view.container.textContent, /Bill splitter/);
  assert.equal(view.container.querySelectorAll('input[type="checkbox"]').length, 0, "An incomplete record must not create controls");
  const amount = view.container.querySelector('input[type="number"]');
  assert.ok(amount, "The first complete record is interactive before stream completion");
  assert.match(view.container.querySelector("output").textContent, /\$30\.00/);
  amount.focus();
  setNumber(amount, 200);
  assert.match(view.container.querySelector("output").textContent, /\$50\.00/);

  await view.update({ source: first + "\n" + second });
  assert.equal(view.container.querySelector('input[type="number"]'), amount, "Appending a record must not remount previous controls");
  assert.equal(browser.document.activeElement, amount);
  assert.equal(amount.value, "200");
  assert.match(view.container.querySelector("output").textContent, /\$50\.00/);
  const checkbox = view.container.querySelector('input[type="checkbox"]');
  assert.ok(checkbox, "The next complete record renders while the stream is still open");
  assert.equal(checkbox.checked, false);
  act(() => checkbox.click());
  assert.equal(checkbox.checked, true);
  await view.update({ streaming: false });
  assert.equal(view.container.querySelector('input[type="checkbox"]'), checkbox);
  assert.equal(checkbox.checked, true);
  assert.equal(amount.value, "200");

  await view.reload();
  assert.match(view.container.textContent, /Bill splitter/);
  assert.match(view.container.textContent, /Dinner plan/);
  assert.equal(view.container.querySelector('input[type="number"]').value, "120", "Reload restores authored payload defaults; interaction state stays local");
  assert.equal(view.container.querySelector('input[type="checkbox"]').checked, false);
});

test("invalid records remain readable and model-authored markup or code never executes", async t => {
  const unsafe = { ...calculator, outputs: [{ label: "Unsafe", expression: "globalThis.__intelligentUiExecuted = 1" }] };
  const unknown = { id: "remote", type: "html", title: "Remote", html: '<script>globalThis.__intelligentUiExecuted = 1</script>' };
  const markup = { id: "literal", type: "card", title: "Literal text", body: '<img src=x onerror="globalThis.__intelligentUiExecuted = 1">' };
  const extraAction = { ...checklist, onSubmit: "https://example.test/action" };
  const malformed = '{not JSON <script>globalThis.__intelligentUiExecuted = 1</script>';
  const source = [line(unsafe), line(unknown), line(markup), line(extraAction), malformed].join("\n");
  const view = await mount(t, IntelligentUiBlock, { source, streaming: true });
  assert.equal(view.container.querySelectorAll("script, img, form, iframe").length, 0, "Streaming source text cannot inject markup");
  assert.ok(!view.container.textContent.includes(malformed), "The incomplete final record waits for stream completion");
  await view.update({ streaming: false });
  assert.ok(view.container.querySelector('[role="alert"], [role="status"]'), "Invalid payloads need a readable error state");
  assert.ok(!view.container.textContent.includes(line(unsafe)), "Invalid protocol bytes are not presented as the answer by default");
  const preservedSource = compileIntelligentUi(source).filter(segment => segment.kind === "source").map(segment => segment.source);
  for (const invalid of [line(unsafe), line(unknown), line(extraAction), malformed]) assert.ok(preservedSource.includes(invalid), "The compiler retains rejected records for safe source inspection");
  assert.ok(view.container.textContent.includes(markup.body));
  assert.equal(view.container.querySelectorAll("script, img, form, iframe").length, 0);
  assert.equal(view.container.querySelectorAll("input").length, 0);
  assert.equal(globalThis.__intelligentUiExecuted, undefined);
  for (const expression of ["amount.constructor", "amount.toString()", "globalThis.__intelligentUiExecuted = 1", "Math.max(amount, 2)", "missing + 1"]) {
    assert.equal(evaluateIntelligentUiExpression(expression, { amount: 120 }), null);
  }
  assert.equal(evaluateIntelligentUiExpression("(amount + 20) / 4", { amount: 120 }), 35);
  assert.equal(evaluateIntelligentUiExpression("amount / 0", { amount: 120 }), null);
});

test("bounded parsing prevents duplicate identity and oversized payloads from creating controls", () => {
  const valid = { id: "summary", type: "card", title: "Summary", body: "Text" };
  const duplicates = compileIntelligentUi(line(valid) + "\n" + line(valid));
  assert.deepEqual(duplicates.map(segment => segment.kind), ["component", "source"]);
  assert.equal(duplicates[1].source, line(valid));
  const components = Array.from({ length: INTELLIGENT_UI_MAX_COMPONENTS + 1 }, (_, index) => ({ ...valid, id: `item_${index}` }));
  const limited = compileIntelligentUi(components.map(line).join("\n"));
  assert.equal(limited.filter(segment => segment.kind === "component").length, INTELLIGENT_UI_MAX_COMPONENTS);
  assert.equal(limited.at(-1).kind, "source");
  const oversized = "x".repeat(INTELLIGENT_UI_MAX_SOURCE + 1);
  assert.deepEqual(compileIntelligentUi(oversized, true).map(segment => segment.kind), ["source"]);
  assert.equal(compileIntelligentUi(oversized, true)[0].source, oversized);
  const wideLine = line({ ...valid, body: "x".repeat(17_000) });
  assert.equal(compileIntelligentUi(wideLine)[0].kind, "source");
  assert.equal(compileIntelligentUi(line({ ...calculator, inputs: [{ ...calculator.inputs[0], min: 120, max: 120 }] }))[0].kind, "source");
  assert.equal(compileIntelligentUi(line({ id: "bad_table", type: "table", title: "Bad table", columns: ["A", "B"], rows: [["Only one cell"]] }))[0].kind, "source");
});

test("assistant transcript renders streamed UI between Markdown while user messages stay literal", async t => {
  const source = line(calculator);
  const prefix = "Before **the calculation**.\n\n```praxa-ui\n";
  const view = await mount(t, AssistantMessageContent, { text: prefix + source, isStreaming: true, showStreamingIndicator: false });
  assert.equal(view.container.querySelector("strong").textContent, "the calculation");
  assert.ok(view.container.querySelector('input[type="number"]'), "The real assistant renderer consumes an open UI fence");
  const amount = view.container.querySelector('input[type="number"]');
  amount.focus();
  setNumber(amount, 200);
  const storedAnswer = JSON.parse(JSON.stringify("Before **the calculation**.\n\n" + fence(source) + "\n\nAfter *the result*."));
  await view.update({ text: storedAnswer, isStreaming: false });
  assert.equal(view.container.querySelector('input[type="number"]'), amount);
  assert.equal(browser.document.activeElement, amount);
  assert.match(view.container.querySelector("output").textContent, /\$50\.00/);
  assert.equal(view.container.querySelector("em").textContent, "the result");
  await view.reload();
  assert.ok(view.container.querySelector('input[type="number"]'));
  assert.match(view.container.querySelector("output").textContent, /\$30\.00/);

  const user = await mount(t, UserMessageContent, { text: fence(source), expanded: true });
  assert.equal(user.container.querySelectorAll("input, output").length, 0, "User-authored examples cannot create interactive assistant UI");
  assert.ok(user.container.textContent.includes(source));
});

test("composed calculator controls immediately update their linked chart", async t => {
  const adjustable = { ...calculator, inputs: calculator.inputs.map(input => input.id === "amount" ? { ...input, control: "slider" } : input) };
  const chart = { id: "projection", type: "chart", title: "Cost per person", unit: "dollars", calculatorId: "bill", data: [{ label: "Each person", value: 30, expression: "amount / people" }] };
  const group = { id: "scenario", type: "group", title: "Explore dinner costs", children: ["layout"] };
  const grid = { id: "layout", type: "grid", title: "Your scenario", columns: 2, children: ["bill", "projection"] };
  const source = [group, grid, adjustable, chart].map(line).join("\n");
  const view = await mount(t, IntelligentUiBlock, { source, stateScope: stateScope("linked", "account-linked") });
  const scenario = view.container.querySelector('[data-ui-id="scenario"]');
  assert.ok(scenario.querySelector('[data-ui-id="layout"] [data-ui-id="bill"]'), "Layout references compose real controls under their parent");
  assert.equal(view.container.querySelectorAll('[data-ui-id="bill"]').length, 1, "A referenced component must not also render as a root");
  const amount = scenario.querySelector('input[type="number"]'), slider = scenario.querySelector('input[type="range"]');
  assert.ok(slider, "The slider has a synchronized numeric field");
  const chartView = () => scenario.querySelector('[data-ui-id="projection"] [role="img"]');
  assert.match(chartView().getAttribute("aria-label"), /Each person, 30/);
  setNumber(slider, 200);
  assert.equal(amount.value, "200");
  assert.match(scenario.querySelector("output").textContent, /\$50\.00/);
  assert.match(chartView().getAttribute("aria-label"), /Each person, 50/);
  setNumber(amount, 240);
  assert.equal(slider.value, "240");
  assert.match(chartView().getAttribute("aria-label"), /Each person, 60/);
});

test("keyboard tabs retain hidden controls and scoped drafts survive remount without crossing accounts", async t => {
  const tabs = { id: "dinner", type: "tabs", title: "Dinner workspace", selectedId: "calc", items: [
    { id: "calc", label: "Calculator", children: ["bill"] },
    { id: "plan", label: "Plan", children: ["plan"] },
  ] };
  const source = [tabs, calculator, checklist].map(line).join("\n");
  const scope = stateScope("tabs", "account-tabs-a");
  const view = await mount(t, IntelligentUiBlock, { source, stateScope: scope });
  const [calcTab, planTab] = [...view.container.querySelectorAll('[role="tab"]')];
  const amount = view.container.querySelector('input[type="number"]');
  setNumber(amount, 200);
  calcTab.focus();
  key(calcTab, "ArrowRight");
  assert.equal(browser.document.activeElement, planTab);
  assert.equal(planTab.getAttribute("aria-selected"), "true");
  assert.equal(calcTab.getAttribute("aria-selected"), "false");
  assert.equal(amount.closest('[role="tabpanel"]').hidden, true);
  assert.equal(view.container.querySelector('input[type="number"]'), amount, "A hidden tab retains its mounted controls");
  const checkbox = view.container.querySelector('input[type="checkbox"]');
  act(() => checkbox.click());
  key(planTab, "Home");
  assert.equal(browser.document.activeElement, calcTab);
  assert.equal(amount.closest('[role="tabpanel"]').hidden, false);
  assert.equal(amount.value, "200");
  await view.reload();
  assert.equal(view.container.querySelector('input[type="number"]').value, "200");
  assert.equal(view.container.querySelector('input[type="checkbox"]').checked, true);

  const otherAccount = await mount(t, IntelligentUiBlock, { source, stateScope: { ...scope, accountKey: "account-tabs-b" } });
  assert.equal(otherAccount.container.querySelector('input[type="number"]').value, "120", "An identical message identity in another account cannot restore this account's draft");
  assert.equal(otherAccount.container.querySelector('input[type="checkbox"]').checked, false);
});

test("revision updates preserve focused edits and apply the latest validated calculation", async t => {
  const create = { version: 1, event: "create", revision: 1, component: calculator };
  const revised = { ...calculator, description: "Includes a shared charge", outputs: [{ ...calculator.outputs[0], expression: "(amount + 20) / people" }] };
  const update = { version: 1, event: "update", revision: 2, component: revised };
  const view = await mount(t, IntelligentUiBlock, { source: line(create), streaming: true, stateScope: stateScope("revision", "account-revision") });
  const amount = view.container.querySelector('input[type="number"]');
  amount.focus();
  setNumber(amount, 200);
  await view.update({ source: line(create) + "\n" + line(update) });
  assert.equal(view.container.querySelector('input[type="number"]'), amount);
  assert.equal(browser.document.activeElement, amount);
  assert.equal(amount.value, "200");
  assert.match(view.container.querySelector("output").textContent, /\$55\.00/);
  assert.match(view.container.textContent, /Includes a shared charge/);
  const complete = { version: 1, event: "complete", revision: 3, id: calculator.id };
  await view.update({ source: [create, update, complete].map(line).join("\n"), streaming: false });
  assert.equal(view.container.querySelector('input[type="number"]'), amount);
  assert.equal(browser.document.activeElement, amount);
  assert.match(view.container.querySelector("output").textContent, /\$55\.00/);
});

test("only explicit validated user submission reaches the agent and pending delivery cannot dispatch twice", async t => {
  const snapshots = [], pending = deferred();
  const view = await mount(t, IntelligentUiBlock, {
    source: line({ ...calculator, submitLabel: "Use these values" }), stateScope: stateScope("submit", "account-submit"),
    onSubmit(snapshot) { snapshots.push(snapshot); return pending.promise; },
  });
  const amount = view.container.querySelector('input[type="number"]');
  const submit = buttonNamed(view.container, "Use these values");
  assert.ok(submit, "The agent feedback control is explicit");
  setNumber(amount, 1200);
  assert.equal(amount.getAttribute("aria-invalid"), "true");
  const descriptionIds = (amount.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
  assert.ok(descriptionIds.some(id => browser.document.getElementById(id)?.textContent.trim()), "The field's error is associated with its input");
  assert.equal(submit.disabled, true);
  act(() => submit.click());
  assert.equal(snapshots.length, 0, "Invalid values never reach agent submission");
  setNumber(amount, 200);
  assert.notEqual(amount.getAttribute("aria-invalid"), "true");
  assert.equal(snapshots.length, 0, "Local exploration does not send messages");
  assert.equal(submit.disabled, false);
  await act(async () => { submit.click(); submit.click(); });
  assert.deepEqual(snapshots, [{ componentId: "bill", title: "Bill splitter", type: "calculator", values: { amount: 200, people: 4 } }]);
  assert.equal(submit.disabled, true);
  assert.ok(view.container.querySelector('[aria-busy="true"]'), "Pending submission is exposed to assistive technology");
  await act(async () => pending.reject(new Error("Delivery unavailable")));
  assert.ok(view.container.querySelector('[role="alert"]')?.textContent.trim(), "A delivery error is visible to the user");
  assert.equal(snapshots.length, 1, "A failed promise cannot automatically resubmit the user's values");
  await view.update({ submitDisabled: true });
  const disabledSubmit = buttonNamed(view.container, "Use these values");
  assert.equal(disabledSubmit.disabled, true);
  act(() => disabledSubmit.click());
  assert.equal(snapshots.length, 1);
});
