import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { MessageChannel } from "node:worker_threads";
import { build } from "esbuild";
import { Window } from "happy-dom";

const directory = await mkdtemp(path.join(os.tmpdir(), "praxa-sent-message-editor-case-"));
const outfile = path.join(directory, "editor.mjs");
await build({ stdin: { contents: `
export { act, createElement } from "react";
export { createRoot } from "react-dom/client";
export { SentMessageEditor, canEditSentMessageDraft } from "./frontend/src/recovered/features/conversation/workspace/sent-message-editor.tsx";
export { initializeComposerPreferences, saveComposerPreferences } from "./frontend/src/recovered/features/settings/overlay/composer-preferences.ts";
`, resolveDir: process.cwd(), loader: "tsx", sourcefile: "sent-message-editor-fixture.tsx" }, outfile, bundle: true,
  format: "esm", platform: "node", mainFields: ["module", "main"], target: "node22", jsx: "automatic", loader: { ".css": "empty" } });

const browser = new Window({ url: "https://sent-message.test", settings: { disableCSSFileLoading: true, disableJavaScriptFileLoading: true } });
Object.defineProperty(browser.navigator, "platform", { configurable: true, value: "MacIntel" });
const globals = new Map(), channels = [];
class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
for (const [name, value] of Object.entries({ window: browser, document: browser.document, navigator: browser.navigator,
  Node: browser.Node, HTMLElement: browser.HTMLElement, Element: browser.Element, Text: browser.Text,
  MutationObserver: browser.MutationObserver, getComputedStyle: browser.getComputedStyle.bind(browser),
  requestAnimationFrame: browser.requestAnimationFrame.bind(browser), cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
  MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true })) {
  globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}
const { act, createElement, createRoot, SentMessageEditor, canEditSentMessageDraft, initializeComposerPreferences, saveComposerPreferences } = await import(pathToFileURL(outfile).href);
after(async () => {
  await browser.happyDOM.close();
  for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
  for (const [name, descriptor] of globals) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name]; }
  await rm(directory, { recursive: true, force: true });
});

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; }
const doc = (...content) => ({ type: "doc", content });
const paragraph = (...content) => ({ type: "paragraph", content });
const text = value => ({ type: "text", text: value });

test("sent-message editor retains rich identity, fences submission and owners, and blocks lossy preference changes", async () => {
  const persistence = { async read() { return JSON.stringify({ schemaVersion: 1, enterBehavior: "enter", plainText: false, spellcheck: false }); }, async write() {} };
  await initializeComposerPreferences(persistence, true);
  const source = doc(paragraph(
    text("  Read "),
    { type: "contextReference", attrs: { kind: "plugin", id: "opaque-plugin-owner", label: "Plugin", href: "plugin://opaque-plugin-owner?accountId=actual-owner" } },
    text(" and "),
    { type: "text", text: "Docs", marks: [{ type: "link", attrs: { href: "https://docs.test/exact?owner=one", title: "Saved title", sourceAppId: "exact-source", literalMarkdownOccurrenceId: "exact-occurrence", literalMarkdownSource: "[Docs](https://docs.test/exact?owner=one)" } }] },
    text("  "),
  ));
  const initialText = "  Read @Plugin and Docs  ", initialRichText = JSON.stringify(source, null, 2);
  assert.equal(canEditSentMessageDraft(initialText, initialRichText), true);
  assert.equal(canEditSentMessageDraft(initialText, initialRichText, true), false, "Plain Text cannot discard retained link marks/destinations");
  assert.equal(canEditSentMessageDraft("Bold", JSON.stringify(doc(paragraph({ ...text("Bold"), marks: [{ type: "bold" }] })))), false);
  assert.equal(canEditSentMessageDraft("Table", JSON.stringify(doc({ type: "table", content: [] }))), false);
  assert.equal(canEditSentMessageDraft(initialText, JSON.stringify({ ...source, sourceOwner: "must-not-disappear" })), false);
  assert.equal(canEditSentMessageDraft(initialText, JSON.stringify(doc(paragraph({ ...source.content[0].content[1], attrs: { ...source.content[0].content[1].attrs, unsupportedOwner: "must-not-disappear" } })))), false);
  assert.equal(canEditSentMessageDraft(initialText, "{invalid"), false);
  assert.equal(canEditSentMessageDraft("plain"), true);

  const host = browser.document.createElement("div"); browser.document.body.append(host);
  const root = createRoot(host), submissions = [], cancellations = [];
  let next = deferred();
  let props = { ownerKey: "chat:message:revision-one", initialText, initialRichText,
    onSubmit(draft) { submissions.push(draft); return next.promise; }, onCancel() { cancellations.push("one"); } };
  const render = async extra => {
    props = { ...props, ...extra };
    await act(async () => root.render(createElement(SentMessageEditor, props)));
    const editor = host.querySelector(".sand-prompt-field")?.editor;
    editor?.view.setProps({ handleScrollToSelection: () => true });
    return editor;
  };
  const form = () => host.querySelector("form");
  const send = () => host.querySelector('button[type="submit"]');
  const cancel = () => host.querySelector('button[type="button"]');
  const submit = element => element.dispatchEvent(new browser.Event("submit", { bubbles: true, cancelable: true }));
  const press = (element, key, extra = {}) => element.dispatchEvent(new browser.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra }));
  try {
    let editor = await render();
    await act(async () => { await delay(30); });
    assert.equal(browser.document.activeElement, editor.view.dom, "the inline editor autofocuses");
    act(() => { submit(form()); submit(form()); });
    assert.equal(submissions.length, 1, "synchronous form events share one in-flight operation");
    assert.deepEqual(submissions[0], { text: initialText, richText: initialRichText }, "untouched author text and raw rich JSON are submitted exactly");
    assert.equal(Object.isFrozen(submissions[0]), true);
    assert.equal(send().disabled, true); assert.equal(cancel().disabled, true);
    act(() => { press(form(), "Escape"); cancel().click(); });
    assert.deepEqual(cancellations, [], "a pending host operation cannot be dismissed or replayed");
    await act(async () => { next.reject(new Error("The host rejected this revision.")); await next.promise.catch(() => {}); });
    assert.equal(host.querySelector('[role="alert"]').textContent, "The host rejected this revision.");
    assert.equal(send().disabled, false);
    assert.equal(editor.getJSON().content[0].content[1].attrs.href, source.content[0].content[1].attrs.href);

    next = deferred();
    act(() => submit(form()));
    assert.deepEqual(submissions[1], submissions[0], "failed submission retains the exact retry draft");
    await act(async () => { next.resolve(); await next.promise; });
    assert.ok(form(), "the host callback owns successful projection and closure");
    assert.deepEqual(cancellations, []);
    act(() => editor.commands.insertContent({ type: "text", text: "More" }));
    const editedRichText = JSON.stringify(editor.getJSON());
    assert.equal(host.querySelector('[role="alert"]'), null);
    assert.equal(editor.getJSON().content[0].content[1].attrs.id, "opaque-plugin-owner");
    assert.equal(editor.getJSON().content[0].content.find(node => node.marks?.length)?.marks[0].attrs.literalMarkdownOccurrenceId, "exact-occurrence");

    await act(async () => saveComposerPreferences(persistence, { plainText: true }));
    assert.equal(host.querySelector(".sand-prompt-field"), null, "lossy mode never mounts an editable projected document");
    assert.equal(send().disabled, true);
    assert.match(host.querySelector('[role="status"]').textContent, /Turn off Plain Text/);
    act(() => submit(form()));
    assert.equal(submissions.length, 2);
    await act(async () => saveComposerPreferences(persistence, { plainText: false }));
    editor = host.querySelector(".sand-prompt-field").editor;
    editor.view.setProps({ handleScrollToSelection: () => true });
    assert.equal(JSON.stringify(editor.getJSON()), editedRichText, "returning to the supported mode restores the exact serialized structure and original source identities");
    assert.equal(send().disabled, false);

    next = deferred(); const retiredOperation = next;
    act(() => { press(editor.view.dom, "Enter"); submit(form()); });
    assert.equal(submissions.length, 3, "the actual editor's Enter action uses the same single-flight fence");
    assert.equal(submissions[2].richText, editedRichText);
    const retiredForm = form();
    editor = await render({ ownerKey: "chat:other-message:revision-two", initialText: "Other message", initialRichText: undefined, onCancel() { cancellations.push("two"); } });
    assert.equal(send().disabled, false);
    act(() => submit(retiredForm));
    assert.equal(submissions.length, 3, "detached old form cannot use the new message's callback");
    await act(async () => { retiredOperation.reject(new Error("Retired message failed.")); await retiredOperation.promise.catch(() => {}); });
    assert.equal(host.querySelector('[role="alert"]'), null, "late failure cannot change the replacement owner's editor");
    assert.equal(editor.getText(), "Other message");

    editor = await render({ ownerKey: "chat:empty-message", initialText: " \t ", initialRichText: undefined });
    assert.equal(send().disabled, true);
    act(() => submit(form()));
    assert.equal(submissions.length, 3);
    act(() => press(editor.view.dom, "Escape"));
    assert.deepEqual(cancellations, ["two"], "Escape invokes the real cancellation once");
    const emptyCode = JSON.stringify(doc({ type: "codeBlock", attrs: { language: null, autoDetectLanguage: true }, content: [text(" \t\n")] }));
    await render({ ownerKey: "chat:empty-code", initialText: "```\n \t\n\n```", initialRichText: emptyCode });
    assert.equal(send().disabled, true, "code fences and language chrome alone do not constitute a message");
    act(() => submit(form()));
    assert.equal(submissions.length, 3);
  } finally {
    await act(async () => { root.unmount(); await delay(5); }); host.remove();
  }
});
