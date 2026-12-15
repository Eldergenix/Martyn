import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { Window } from "happy-dom";
import { MessageChannel } from "node:worker_threads";

const directory = await mkdtemp(path.join(os.tmpdir(), "praxa-editable-code-"));
const outfile = path.join(directory, "editor.mjs");
await build({ stdin: { contents: `
export { Editor } from "@tiptap/core";
export { TextSelection } from "@tiptap/pm/state";
export { act, createElement } from "react";
export { createRoot } from "react-dom/client";
export { PromptRichTextEditor, createPromptEditorExtensions, promptEditorContent, promptEditorText, findContextMentionMatch } from "./frontend/src/recovered/features/conversation/workspace/rich-text-editor.tsx";
export { composerCodeMarkdown, composerCodePaste, projectComposerCodeDocument, composerHasSendableText } from "./frontend/src/recovered/features/conversation/workspace/composer-code-block-model.ts";
export { detectComposerCodeLanguage, highlightEditableComposerCode } from "./frontend/src/recovered/features/conversation/workspace/composer-code-detection.ts";
export { contextReferenceTarget } from "./frontend/src/recovered/features/conversation/workspace/context-reference-model.ts";
export { createComposerContextMenu } from "./frontend/src/recovered/features/conversation/workspace/composer-context-menu.ts";
export { isComposerDraftEmpty } from "./frontend/src/recovered/features/conversation/workspace/model.ts";
`, resolveDir: process.cwd(), loader: "tsx", sourcefile: "editable-code-fixture.tsx" }, outfile, bundle: true, format: "esm", platform: "node", mainFields: ["module", "main"], target: "node22", jsx: "automatic", loader: { ".css": "empty" } });
const browser = new Window({ url: "https://composer.test", settings: { disableCSSFileLoading: true, disableJavaScriptFileLoading: true } });
Object.defineProperty(browser.navigator, "platform", { configurable: true, value: "MacIntel" });
const globals = new Map();
const channels = [];
class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
for (const [name, value] of Object.entries({ window: browser, document: browser.document, navigator: browser.navigator,
  Node: browser.Node, HTMLElement: browser.HTMLElement, Element: browser.Element, Text: browser.Text,
  MutationObserver: browser.MutationObserver, getComputedStyle: browser.getComputedStyle.bind(browser),
  requestAnimationFrame: browser.requestAnimationFrame.bind(browser), cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
  MessageChannel: TestMessageChannel,
  IS_REACT_ACT_ENVIRONMENT: true })) {
  globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}
const module = await import(pathToFileURL(outfile).href);
const { Editor, TextSelection, act, createElement, createRoot, PromptRichTextEditor, createPromptEditorExtensions,
  promptEditorContent, promptEditorText, composerCodeMarkdown, composerCodePaste, projectComposerCodeDocument,
  composerHasSendableText, isComposerDraftEmpty, detectComposerCodeLanguage, highlightEditableComposerCode, contextReferenceTarget, findContextMentionMatch, createComposerContextMenu } = module;
after(async () => {
  await browser.happyDOM.close();
  for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
  for (const [name, descriptor] of globals) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name]; }
  await rm(directory, { recursive: true, force: true });
});
const doc = (...content) => ({ type: "doc", content });
const paragraph = text => ({ type: "paragraph", ...(text ? { content: [{ type: "text", text }] } : {}) });
const codeBlock = (text, language = null, autoDetectLanguage = true) => ({ type: "codeBlock", attrs: { language, autoDetectLanguage }, ...(text ? { content: [{ type: "text", text }] } : {}) });
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
function editorFixture(content, plainText = false) {
  const host = browser.document.createElement("div"); browser.document.body.append(host);
  let editor;
  act(() => { editor = new Editor({ element: host, content, extensions: createPromptEditorExtensions("Prompt", undefined, plainText), editorProps: { handleScrollToSelection: () => true } }); });
  return { editor, async dispose() { await act(async () => editor.destroy()); host.remove(); } };
}
function select(editor, from, to = from) { act(() => editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from, to)))); }
function key(editor, key, extra = {}) {
  const event = new browser.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra });
  act(() => editor.view.dom.dispatchEvent(event));
  return event;
}
function type(editor, text) {
  let consumed = false;
  act(() => editor.view.someProp("handleTextInput", handler => {
    if (handler(editor.view, editor.state.selection.from, editor.state.selection.to, text)) { consumed = true; return true; }
    return false;
  }));
  if (!consumed) act(() => editor.commands.insertContent({ type: "text", text }));
  return consumed;
}

test("controlled draft fences reject stale documents but accept repeated paste and fresh scoped typing", async () => {
  const host = browser.document.createElement("div"); browser.document.body.append(host);
  const root = createRoot(host), changes = [], repeated = "Repeat this exact prompt";
  let props = { prompt: repeated, scopeKey: "account:chat-a", clearGeneration: 0, placeholder: "Prompt", canSubmit: true,
    onChange(value) { changes.push(value); }, onSubmit() {}, onEscape() {}, onPasteFiles() {} };
  const render = async extra => {
    props = { ...props, ...extra }; await act(async () => root.render(createElement(PromptRichTextEditor, props)));
    const editor = host.querySelector(".sand-prompt-field").editor;
    editor.view.setProps({ handleScrollToSelection: () => true }); return editor;
  };
  try {
    const editor = await render(), sentDocument = editor.getJSON();
    await render({ prompt: "", clearGeneration: 1 });
    assert.equal(promptEditorText(editor), "");
    act(() => editor.commands.setContent(sentDocument));
    assert.equal(changes.length, 0, "a queued sent document cannot resurrect the cleared draft");
    act(() => editor.commands.setContent(promptEditorContent(""), { emitUpdate: false }));

    const paste = new browser.Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", { value: { items: [], getData: type => type === "text/plain" ? repeated : "" } });
    act(() => editor.view.dom.dispatchEvent(paste));
    assert.equal(changes.at(-1)?.prompt, repeated, "fresh paste may intentionally repeat the sent text");
    await render(changes.at(-1));

    const oldScopeDocument = editor.getJSON(), accepted = changes.length;
    await render({ prompt: "", richText: undefined, scopeKey: "account:chat-b" });
    act(() => editor.commands.setContent(oldScopeDocument));
    assert.equal(changes.length, accepted, "old chat projection cannot populate the new chat draft");
    act(() => editor.commands.setContent(promptEditorContent(""), { emitUpdate: false }));
    type(editor, "Fresh typing");
    assert.equal(changes.at(-1)?.prompt, "Fresh typing", "native text input need not carry paste uiEvent metadata");
    await render(changes.at(-1));

    const beforeClear = editor.getJSON(), beforeStale = changes.length;
    await render({ prompt: "", richText: undefined, clearGeneration: 2 });
    act(() => editor.view.someProp("handleTextInput", handler => handler(editor.view, 1, 1, "unused")));
    await Promise.resolve();
    act(() => editor.commands.setContent(beforeClear));
    assert.equal(changes.length, beforeStale, "unused input evidence expires before a later programmatic transaction");
  } finally { await act(async () => root.unmount()); host.remove(); }
});

test("composer reference clicks preserve drafts and dispatch only current scoped navigation", async () => {
  const host = browser.document.createElement("div"); browser.document.body.append(host);
  const root = createRoot(host), opened = [], failures = [], changes = [];
  let submitted = 0, navigationAccount = "account-a:incarnation-1", settle;
  const app = { kind: "app", id: "gmail-canonical", label: "Gmail", providerId: "praxa-connected-account",
    providerIdentifier: "gmail-canonical", accountId: "gmail-canonical", accountToolkit: "gmail",
    accountRevision: 0, conversationId: "side-chat", provenance: "work@example.test" };
  const page = { kind: "page", id: "issued-page", providerId: "local-workspace", label: "Plan" };
  const foreign = { kind: "file", id: "/private/foreign.md", label: "Foreign file", href: "/private/foreign.md" };
  const content = doc({ type: "paragraph", content: [
    { type: "text", text: "Read " }, { type: "contextReference", attrs: app },
    { type: "text", text: " and " }, { type: "contextReference", attrs: page },
    { type: "text", text: " beside " }, { type: "contextReference", attrs: foreign },
  ] });
  let props = { prompt: "Read @Gmail and @Plan beside @Foreign file", richText: JSON.stringify(content),
    scopeKey: "account-a:side-chat", clearGeneration: 0, placeholder: "Prompt", canSubmit: true,
    onChange(value) { changes.push(value); }, onSubmit() { submitted += 1; }, onEscape() {}, onPasteFiles() {},
    resolveContextReferenceNavigation(attrs) {
      if (attrs.kind !== "app" && attrs.kind !== "page") return;
      return { ownerKey: `${navigationAccount}:${attrs.kind}:${attrs.id}`, open() {
        opened.push({ ...attrs });
        return new Promise((resolve, reject) => { settle = { resolve, reject }; }).catch(cause => failures.push(cause));
      } };
    },
  };
  const render = async extra => {
    props = { ...props, ...extra }; await act(async () => root.render(createElement(PromptRichTextEditor, props)));
    const editor = host.querySelector(".sand-prompt-field").editor;
    editor.view.setProps({ handleScrollToSelection: () => true }); return editor;
  };
  const chip = kind => host.querySelector(`.cw-context-chip[data-kind="${kind}"]`);
  const click = (element, extra = {}) => {
    const event = new browser.MouseEvent("click", { button: 0, bubbles: true, cancelable: true, detail: 1, ...extra });
    element.dispatchEvent(event); return event;
  };
  try {
    let editor = await render();
    const saved = JSON.stringify(editor.getJSON()), changeCount = changes.length;
    browser.document.getSelection()?.removeAllRanges();
    assert.equal(chip("app").getAttribute("data-interactive"), "true");
    assert.equal(chip("app").hasAttribute("role"), false);
    assert.equal(chip("app").hasAttribute("tabindex"), false, "generic editor atoms do not acquire link keyboard activation");
    act(() => chip("app").dispatchEvent(new browser.MouseEvent("mousedown", { button: 0, bubbles: true, cancelable: true })));
    assert.deepEqual(opened, [], "press alone cannot navigate");
    await act(async () => { click(chip("app").querySelector(".cw-context-chip__label")); click(chip("app")); });
    assert.equal(opened.length, 1, "repeated completed clicks share the same pending navigation");
    assert.deepEqual(contextReferenceTarget(opened[0]), contextReferenceTarget(app));
    assert.equal(chip("app").getAttribute("aria-busy"), "true");
    assert.equal(JSON.stringify(editor.getJSON()), saved);
    assert.equal(changes.length, changeCount); assert.equal(submitted, 0);
    await act(async () => settle.resolve());
    assert.equal(chip("app").hasAttribute("aria-busy"), false);

    assert.equal(chip("app").querySelector(".cw-context-chip__label").textContent, "Gmail", "navigation preserves the rendered saved label");
    const selected = editor.view.dom.ownerDocument.getSelection();
    selected.selectAllChildren(editor.view.dom);
    assert.equal(selected.isCollapsed, false, "the authored prompt is selected before its release click");
    await act(async () => click(chip("app")));
    assert.equal(opened.length, 1, "selecting authored reference text cannot navigate on release");
    selected.removeAllRanges();
    await act(async () => { click(chip("app"), { button: 2 }); click(chip("app"), { ctrlKey: true }); click(chip("file")); });
    assert.equal(opened.length, 1, "context menus, modified clicks and unsupported foreign paths retain normal editor behavior");

    act(() => { click(chip("page")); navigationAccount = "account-a:incarnation-2"; });
    await act(async () => {});
    assert.equal(opened.length, 1, "a replaced account incarnation fences a queued click even with an unchanged display scope");
    assert.equal(chip("page").hasAttribute("aria-busy"), false);
    await act(async () => click(chip("page")));
    assert.equal(opened.length, 2); assert.equal(opened[1].id, page.id);
    const oldNavigation = settle, oldChip = chip("page");
    editor = await render({ scopeKey: "account-b:other-chat" });
    assert.equal(oldChip.hasAttribute("aria-busy"), false);
    await act(async () => click(chip("page")));
    assert.equal(opened.length, 3);
    const currentNavigation = settle;
    await act(async () => oldNavigation.resolve());
    assert.equal(chip("page").getAttribute("aria-busy"), "true", "retired settlement cannot release a newer navigation");
    await act(async () => currentNavigation.reject(new Error("Current view unavailable")));
    assert.equal(failures.length, 1); assert.equal(chip("page").hasAttribute("aria-busy"), false);

    act(() => { click(chip("app")); editor.commands.setContent(doc(paragraph("Replacement draft"))); });
    await act(async () => {});
    assert.equal(opened.length, 3, "a removed or rewritten schema occurrence cannot dispatch its queued navigation");
    editor = await render({ scopeKey: "account-c:chat", prompt: props.prompt, richText: JSON.stringify(content), disabled: true });
    await act(async () => click(chip("app")));
    assert.equal(opened.length, 3, "disabled editors cannot activate references");
    editor = await render({ disabled: false });
    act(() => { click(chip("page")); root.unmount(); });
    await act(async () => {});
    assert.equal(opened.length, 3, "disposing the editor fences navigation before it reaches the parent owner");
    assert.equal(submitted, 0);
  } finally { await act(async () => { root.unmount(); await delay(5); }); host.remove(); }
});

test("canonical app account metadata survives editor HTML copy and paste without coercing malformed revisions", async () => {
  const attrs = { kind: "app", id: "gmail-canonical", label: "Gmail", providerId: "praxa-connected-account",
    providerIdentifier: "gmail-canonical", accountId: "gmail-canonical", accountToolkit: "gmail",
    accountRevision: 0, conversationId: "canonical-chat", provenance: "work@example.test" };
  const original = editorFixture(doc({ type: "paragraph", content: [{ type: "contextReference", attrs }, { type: "text", text: " give me an email brief" }] }));
  const references = editor => { const found = []; editor.state.doc.descendants(node => {
    if (node.type.name === "contextReference") found.push(node.attrs);
  }); return found; };
  try {
    const html = original.editor.getHTML();
    assert.match(html, /data-accountrevision="0"/);
    const pasted = editorFixture(html);
    try {
      assert.deepEqual(contextReferenceTarget(references(pasted.editor)[0]), contextReferenceTarget(attrs));
      assert.equal(promptEditorText(pasted.editor), "@Gmail give me an email brief");
      for (const revision of ["", "-1", "1.5", "1e2", "9007199254740992"]) {
        act(() => pasted.editor.commands.setContent(html.replace('data-accountrevision="0"', `data-accountrevision="${revision}"`)));
        assert.equal(contextReferenceTarget(references(pasted.editor)[0]), null, `${revision || "empty"} cannot create an account binding`);
      }
    } finally { await pasted.dispose(); }
  } finally { await original.dispose(); }
});

test("editable code serialization and plain-mode restoration retain exact code and context identities", async () => {
  const code = "  \tconst source = `x`;\n\n`````\n ";
  const reference = { type: "contextReference", attrs: { kind: "plugin", id: "opaque-owner", label: "A plugin", href: "plugin://opaque-owner?accountId=foreign" } };
  const authored = doc(paragraph("Before"), codeBlock(code, "plaintext", false), { type: "paragraph", content: [reference] });
  const f = editorFixture(authored);
  try {
    const fenced = composerCodeMarkdown(code, "plaintext", false);
    assert.equal(fenced, "``````plaintext\n" + code + "\n``````");
    assert.equal(promptEditorText(f.editor), `Before\n${fenced}\n@A plugin`);
    const richText = JSON.stringify(f.editor.getJSON());
    const plain = promptEditorContent(promptEditorText(f.editor), richText, true);
    assert.equal(plain.content.some(node => node.type === "codeBlock"), false);
    const restored = promptEditorContent("ignored fallback", JSON.stringify(plain), false);
    assert.equal(restored.content[1].content[0].text, code);
    assert.equal(restored.content.at(-1).content[0].attrs.href, reference.attrs.href);
    assert.equal(restored.content.at(-1).content[0].attrs.id, reference.attrs.id);
    assert.equal(restored.content[1].attrs.autoDetectLanguage, false);
    assert.deepEqual(projectComposerCodeDocument(doc(paragraph("```js"), paragraph("unfinished")), false), doc(paragraph("```js"), paragraph("unfinished")));
    assert.equal(composerCodeMarkdown("body", "plaintext", true), "```\nbody\n```");
    assert.equal(composerCodePaste("\tline\r\n next\r\n\r\n"), "\tline\n next");
    const emptyCodePrompt = composerCodeMarkdown(" \t\n", null, true), emptyCodeRichText = JSON.stringify(doc(codeBlock(" \t\n")));
    assert.equal(composerHasSendableText(emptyCodePrompt, emptyCodeRichText), false);
    assert.equal(isComposerDraftEmpty({ prompt: emptyCodePrompt, richText: emptyCodeRichText, attachments: [] }), true);
    assert.equal(isComposerDraftEmpty({ prompt: emptyCodePrompt, richText: emptyCodeRichText, attachments: [{ path: "staged:x", name: "file" }] }), false);
    assert.equal(composerHasSendableText(`${emptyCodePrompt}\nAdded Studio context`, emptyCodeRichText), true, "a newer plain prompt cannot be rejected using an older empty code draft");
    assert.equal(composerHasSendableText("new context", JSON.stringify(doc(paragraph("")))), true);
    assert.equal(composerHasSendableText("@A plugin", JSON.stringify(doc({ type: "paragraph", content: [reference] }))), true);
    assert.equal(composerHasSendableText("```js\nx\n```", JSON.stringify(doc(codeBlock("x")))), true);
  } finally { await f.dispose(); }
});

test("editable code keyboard commands indent logical lines, select code first and exit at native boundaries", async () => {
  const f = editorFixture(doc(codeBlock("one\n  two\nthree", "plaintext", false), paragraph("after")));
  const { editor } = f;
  try {
    select(editor, 2, 11); // End is immediately after the second LF: exclude line three.
    assert.equal(key(editor, "Tab").defaultPrevented, true);
    assert.equal(editor.state.doc.firstChild.textContent, "\tone\n\t  two\nthree");
    assert.equal(key(editor, "Tab", { shiftKey: true }).defaultPrevented, true);
    assert.equal(editor.state.doc.firstChild.textContent, "one\n  two\nthree");
    select(editor, 7);
    key(editor, "Tab", { shiftKey: true });
    assert.equal(editor.state.doc.firstChild.textContent, "one\ntwo\nthree");
    key(editor, "a", { metaKey: true });
    assert.deepEqual([editor.state.selection.from, editor.state.selection.to], [1, 14]);
    key(editor, "a", { metaKey: true });
    assert.equal(editor.state.selection.to, editor.state.doc.content.size);
    select(editor, 4); key(editor, "ArrowDown");
    assert.equal(editor.state.selection.from, 8);
    key(editor, "ArrowUp"); assert.equal(editor.state.selection.from, 4);
    select(editor, 14); key(editor, "ArrowDown");
    assert.equal(editor.state.selection.$from.parent.type.name, "paragraph");
    assert.equal(editor.state.doc.childCount, 2, "reuse the following paragraph");
    act(() => editor.commands.setContent(doc(codeBlock("end\n", "plaintext", false))));
    select(editor, 5); key(editor, "Backspace");
    assert.equal(editor.state.doc.firstChild.textContent, "end");
    assert.equal(editor.state.doc.lastChild.type.name, "paragraph");
    act(() => editor.commands.setContent(doc(codeBlock("", "plaintext", false))));
    select(editor, 1); key(editor, "Backspace");
    assert.equal(editor.state.doc.firstChild.type.name, "paragraph");
  } finally { await f.dispose(); }
});

test("editable code fence typing preserves paragraph prefixes and closes on the third final backtick", async () => {
  const f = editorFixture(doc(paragraph("Explain ``")));
  const { editor } = f;
  try {
    select(editor, 11); assert.equal(type(editor, "`"), true);
    assert.equal(editor.state.doc.firstChild.textContent, "Explain ");
    assert.equal(editor.state.doc.lastChild.type.name, "codeBlock");
    act(() => editor.commands.insertContent({ type: "text", text: "code\n``" }));
    assert.equal(type(editor, "`"), true);
    assert.equal(editor.state.doc.child(1).textContent, "code");
    assert.equal(editor.state.selection.$from.parent.type.name, "paragraph");
    act(() => editor.commands.setContent(doc(paragraph("  ``"))));
    select(editor, 5); assert.equal(type(editor, "`"), true);
    assert.equal(editor.state.doc.childCount, 1);
    assert.equal(editor.state.doc.firstChild.type.name, "codeBlock");
    act(() => editor.commands.setContent(doc(codeBlock("@plugin", "plaintext", false))));
    select(editor, 8);
    assert.equal(findContextMentionMatch({ $position: editor.state.selection.$from }), null);
  } finally { await f.dispose(); }
});

test("editable code and native clipboard atoms parse without promoting forged local owner attributes", async () => {
  const f = editorFixture(doc(paragraph("")));
  try {
    act(() => f.editor.commands.setContent('<pre><code class="language-js">  const x = 1;\n\tconsole.log(x);\n</code></pre>'));
    assert.equal(f.editor.state.doc.firstChild.type.name, "codeBlock");
    assert.equal(f.editor.state.doc.firstChild.textContent, "  const x = 1;\n\tconsole.log(x);\n");
    assert.equal(f.editor.state.doc.firstChild.attrs.language, "js");
    assert.equal(f.editor.state.doc.firstChild.attrs.autoDetectLanguage, false);
    assert.equal(f.editor.view.dom.querySelector("pre > code").textContent, f.editor.state.doc.firstChild.textContent);
    act(() => f.editor.commands.setContent('<p><span at-mention-label="notes.md" at-mention-path="app://fs/native-id" at-mention-fs-path="/foreign/notes.md" data-id="spoofed-id" data-sourceagentid="local-chat" data-entryid="local-entry" data-providerid="local-files">notes.md</span> <span plugin-mention-name="Visible name" plugin-mention-path="plugin://opaque-owner?accountId=foreign" data-id="wrong-name">Visible name</span></p>'));
    const file = f.editor.state.doc.firstChild.child(0), plugin = f.editor.state.doc.firstChild.lastChild;
    assert.equal(file.type.name, "contextReference");
    assert.equal(file.attrs.id, "app://fs/native-id");
    assert.equal(file.attrs.sourceAgentId, null); assert.equal(file.attrs.entryId, null);
    assert.equal(file.attrs.providerId, null);
    assert.equal(contextReferenceTarget({ nodeType: "contextReference", ...file.attrs }), null);
    assert.equal(plugin.attrs.id, "opaque-owner");
    assert.equal(plugin.attrs.href, "plugin://opaque-owner?accountId=foreign");
    assert.equal(plugin.attrs.label, "Visible name");
    const nativeAtoms = [
      { family: "agent", kind: "agent", label: "Design reviewer", href: "agent://opaque-child?accountId=foreign%2Faccount&userId=user%3Aone",
        prompt: "[@Design reviewer](agent://opaque-child?accountId=foreign%2Faccount&userId=user%3Aone)", clipboard: "@Design reviewer", attributes: {
        "agent-mention-name": "internal-agent-name", "agent-mention-path": "agent://opaque-child?accountId=foreign%2Faccount&userId=user%3Aone",
        "agent-mention-display-name": "Design reviewer", "agent-mention-conversation-id": "foreign-agent-conversation/%2F:one",
      } },
      { family: "agent", kind: "chat", label: "Thread review", href: "thread://opaque-thread_123?hostId=remote%3Ahost.one",
        prompt: "[@Thread review](thread://opaque-thread_123?hostId=remote%3Ahost.one)", clipboard: "@Thread review", attributes: {
        "agent-mention-name": "internal-thread-name", "agent-mention-path": "thread://opaque-thread_123?hostId=remote%3Ahost.one",
        "agent-mention-display-name": "Thread review", "agent-mention-conversation-id": "foreign-thread-conversation/%2F:two",
      } },
      { family: "resource", kind: "resource", label: "Catalog & notes", href: "mcp-resource://remote%2Fcatalog%3Aserver%2Fone/mcp%3A%2F%2Fforeign%2Fkey%3Fpart%3D%252F%26next%3Done?connector_id=connector%3Aopaque%2Fid&link_id=link%3Aopaque%2Fid",
        prompt: "[Catalog & notes](mcp-resource://remote%2Fcatalog%3Aserver%2Fone/mcp%3A%2F%2Fforeign%2Fkey%3Fpart%3D%252F%26next%3Done?connector_id=connector%3Aopaque%2Fid&link_id=link%3Aopaque%2Fid)", clipboard: "Catalog & notes", attributes: {
        "resource-mention-resource-uri": "mcp://foreign/key?part=%2F&next=one", "resource-mention-server": "remote/catalog:server/one", "resource-mention-title": "Catalog & notes",
        "resource-mention-connector-id": "connector:opaque/id", "resource-mention-link-id": "link:opaque/id", "resource-mention-brand-color": "#34A853",
        "resource-mention-icon": '{"kind":"connector","id":"opaque:calendar"}',
      } },
      { family: "conversation", kind: "chat", label: "Copied chat & notes", href: "https://chatgpt.com/c/opaque?accountId=foreign%2Faccount&source=copy",
        prompt: "[Copied chat & notes](https://chatgpt.com/c/opaque?accountId=foreign%2Faccount&source=copy)", clipboard: "Copied chat & notes", attributes: {
        "chatgpt-conversation-mention-conversation-id": "foreign-conversation/%2F:123", "chatgpt-conversation-mention-path": "https://chatgpt.com/c/opaque?accountId=foreign%2Faccount&source=copy",
        "chatgpt-conversation-mention-title": "Copied chat & notes",
      } },
      { family: "page", kind: "page", label: "Page & plan", href: "https://chatgpt.com/codex/app/space/opaque-page_01?account=foreign%2Faccount#section_one",
        prompt: "[Page & plan](https://chatgpt.com/codex/app/space/opaque-page_01?account=foreign%2Faccount#section_one)", clipboard: "Page & plan", attributes: {
        "page-reference-mention-path": "https://chatgpt.com/codex/app/space/opaque-page_01?account=foreign%2Faccount#section_one", "page-reference-mention-title": "Page & plan",
        "page-reference-mention-project-id": "project:opaque/one", "page-reference-mention-space-id": "space:opaque/two",
      }, forged: true },
      { family: "page-task", kind: "reference", label: "Pinned task", href: "task:8e31cdf0-49b3-4c5b-86da-c73678ccbc0f?owner=foreign-owner&name=Pinned%20task&source=page",
        prompt: "[@ChatGPT](task:8e31cdf0-49b3-4c5b-86da-c73678ccbc0f?owner=foreign-owner&name=Pinned%20task&source=page)", clipboard: "@ChatGPT", attributes: {
        "page-task-mention-path": "task:8e31cdf0-49b3-4c5b-86da-c73678ccbc0f?owner=foreign-owner&name=Pinned%20task&source=page",
      } },
      { family: "page-task", kind: "reference", label: "Orbit task", href: "task:8e31cdf0-49b3-4c5b-86da-c73678ccbc0f?owner=foreign-owner&name=Orbit%20task&source=comment&orbit=bb3f74e6-e3e8-4b73-9c61-1f5dc71fd838",
        prompt: "[@ChatGPT](task:8e31cdf0-49b3-4c5b-86da-c73678ccbc0f?owner=foreign-owner&name=Orbit%20task&source=comment&orbit=bb3f74e6-e3e8-4b73-9c61-1f5dc71fd838)", clipboard: "@dot", attributes: {
        "page-task-mention-path": "task:8e31cdf0-49b3-4c5b-86da-c73678ccbc0f?owner=foreign-owner&name=Orbit%20task&source=comment&orbit=bb3f74e6-e3e8-4b73-9c61-1f5dc71fd838",
      } },
      { family: "site", kind: "site", label: "Studio site", href: "sites-project://project_opaque?accountId=foreign%2Faccount&revision=one%3Atwo",
        prompt: "[Studio site](sites-project://project_opaque?accountId=foreign%2Faccount&revision=one%3Atwo)", clipboard: "Studio site", attributes: {
        "sites-project-mention-path": "sites-project://project_opaque?accountId=foreign%2Faccount&revision=one%3Atwo", "sites-project-mention-title": "Studio site",
      } },
      { family: "site", kind: "site", label: String.raw`A\B](C]`, href: String.raw`sites-project://project_escape?path=one\segment&next=two)`,
        prompt: String.raw`[A\\B\]\(C\]](sites-project://project_escape?path=one\\segment&next=two\))`, clipboard: String.raw`A\B](C]`, attributes: {
        "sites-project-mention-path": String.raw`sites-project://project_escape?path=one\segment&next=two)`, "sites-project-mention-title": String.raw`A\B](C]`,
      } },
    ];
    const copiedNativeHTML = nativeAtoms.map(item => {
      const span = browser.document.createElement("span");
      for (const [attribute, value] of Object.entries(item.attributes)) span.setAttribute(attribute, value);
      span.textContent = item.label;
      if (item.forged) for (const [attribute, value] of Object.entries({
        "data-type": "context-reference", "data-kind": "page", "data-id": "local-page", "data-label": "Forged local label", "data-href": "page://local-page",
        "data-providerid": "local-workspace", "data-provideridentifier": "local-provider", "data-serverid": "local-server",
        "data-sourceagentid": "local-chat", "data-entryid": "local-entry", "data-accountid": "local-account", "data-accounttoolkit": "gmail",
        "data-accountrevision": "0", "data-conversationid": "local-conversation",
        "data-nativemetadata": JSON.stringify({ family: "site", attributes: { "sites-project-mention-path": "site://forged-project", "sites-project-mention-title": "Forged site" } }),
      })) span.setAttribute(attribute, value);
      return span.outerHTML;
    }).join(" ");
    act(() => f.editor.commands.setContent(`<p>${copiedNativeHTML}</p>`));
    const nativeReferences = () => {
      const references = [];
      f.editor.state.doc.descendants(node => { if (node.type.name === "contextReference") references.push(node); });
      return references;
    };
    const assertNativeIdentities = () => {
      const references = nativeReferences();
      assert.equal(references.length, nativeAtoms.length);
      references.forEach((node, index) => {
        const expected = nativeAtoms[index];
        assert.equal(node.attrs.kind, expected.kind);
        assert.equal(node.attrs.id, expected.href); assert.equal(node.attrs.href, expected.href);
        assert.equal(node.attrs.label, expected.label);
        assert.equal(node.attrs.nativeMetadata, JSON.stringify({ family: expected.family, attributes: expected.attributes }));
        for (const owner of ["sourceAgentId", "entryId", "providerId", "providerIdentifier", "serverId", "accountId", "accountToolkit", "accountRevision", "conversationId"]) {
          assert.equal(node.attrs[owner], null, `${expected.family} preserves native fields without assigning ${owner}`);
        }
        assert.equal(contextReferenceTarget({ nodeType: "contextReference", ...node.attrs }), null);
      });
      const displayed = [...f.editor.view.dom.querySelectorAll(".cw-context-chip__label")].map(label => label.textContent);
      assert.equal(displayed[0], "@Design reviewer", "ordinary native agent display includes its authored mention prefix");
      assert.equal(displayed[1], "Thread review", "a native thread remains a chat label");
      assert.equal(promptEditorText(f.editor), nativeAtoms.map(item => item.prompt).join(" "));
    };
    assertNativeIdentities();
    const nativeDocument = f.editor.getJSON(), nativeHTML = f.editor.getHTML();
    const serialized = browser.document.createElement("div"); serialized.innerHTML = nativeHTML;
    const exportedAtoms = [...serialized.querySelectorAll('span[data-type="context-reference"]')];
    assert.equal(exportedAtoms.length, nativeAtoms.length);
    exportedAtoms.forEach((element, index) => {
      const expected = nativeAtoms[index];
      assert.equal(element.getAttribute("data-id"), expected.href); assert.equal(element.getAttribute("data-href"), expected.href);
      assert.equal(element.getAttribute("data-nativemetadata"), JSON.stringify({ family: expected.family, attributes: expected.attributes }));
      for (const [attribute, value] of Object.entries(expected.attributes)) assert.equal(element.getAttribute(attribute), value);
      assert.equal(element.hasAttribute("data-providerid"), false, "copying cannot reintroduce a forged local owner");
    });
    act(() => f.editor.commands.setContent(nativeHTML));
    assertNativeIdentities();
    assert.deepEqual(f.editor.getJSON(), nativeDocument, "real editor HTML copy/paste retains each native serializer envelope exactly");
    const clipboardSelectionText = (editor = f.editor) => {
      let text;
      const chosen = editor.view.someProp("clipboardTextSerializer", serializer => {
        text = serializer(editor.state.selection.content(), editor.view); return true;
      });
      assert.equal(chosen, true, "the current view selects its configured clipboard text serializer");
      return text;
    };
    const expectedPrompt = nativeAtoms.map(item => item.prompt).join(" "), expectedClipboard = nativeAtoms.map(item => item.clipboard).join(" ");
    select(f.editor, 1, f.editor.state.doc.content.size - 1);
    assert.equal(clipboardSelectionText(), expectedClipboard, "clipboard labels remain distinct from authored Markdown destinations");
    const nativePositions = new Map();
    f.editor.state.doc.descendants((node, position) => { if (node.type.name === "contextReference") nativePositions.set(node.attrs.id, position); });
    const orbit = nativeAtoms[6], escaped = nativeAtoms.at(-1);
    select(f.editor, nativePositions.get(orbit.href), nativePositions.get(orbit.href) + 1);
    assert.equal(clipboardSelectionText(), "@dot", "an isolated orbit task copies its participant while its prompt still names ChatGPT");
    select(f.editor, nativePositions.get(escaped.href) - 1, nativePositions.get(escaped.href) + 1);
    assert.equal(clipboardSelectionText(), String.raw` A\B](C]`, "a partial prompt selection copies the complete atom label without prompt escaping or other atoms");
    assert.equal(promptEditorText(f.editor), expectedPrompt, "copy selection cannot rewrite the saved prompt projection");
    const plainContent = promptEditorContent(expectedPrompt, JSON.stringify(nativeDocument), true);
    const plain = editorFixture(plainContent, true);
    try {
      assert.deepEqual(plain.editor.getJSON(), nativeDocument, "plain mode retains the original native envelopes");
      assert.equal(promptEditorText(plain.editor), expectedPrompt);
      select(plain.editor, 1, plain.editor.state.doc.content.size - 1);
      assert.equal(clipboardSelectionText(plain.editor), expectedClipboard, "plain mode keeps the selected native clipboard projection");
      act(() => f.editor.commands.setContent(promptEditorContent(expectedPrompt, JSON.stringify(plain.editor.getJSON()), false)));
      assertNativeIdentities();
    } finally { await plain.dispose(); }
    const resourceNode = nativeDocument.content[0].content.find(node => node.type === "contextReference" && node.attrs.id === nativeAtoms[2].href);
    const pageNode = nativeDocument.content[0].content.find(node => node.type === "contextReference" && node.attrs.id === nativeAtoms[4].href);
    act(() => f.editor.commands.setContent(doc(
      { type: "paragraph", content: [{ type: "text", text: "First " }, resourceNode] },
      { type: "paragraph", content: [{ type: "text", text: "Next " }, pageNode, { type: "text", text: " tail" }] },
    )));
    const firstParagraphSize = f.editor.state.doc.firstChild.nodeSize;
    select(f.editor, firstParagraphSize - 2, firstParagraphSize + 7);
    assert.equal(clipboardSelectionText(), "Catalog & notes\nNext Page & plan", "a partial selection across paragraphs uses one native newline and excludes unselected prose");
    const originalNativeAtoms = [
      { family: "app", kind: "app", id: "gmail-canonical", label: "Work mail", href: "app://gmail-canonical?accountId=foreign%2Faccount&userId=foreign%3Auser",
        prompt: "[$Gmail](app://gmail-canonical?accountId=foreign%2Faccount&userId=foreign%3Auser)", clipboard: "Work mail", target: { kind: "app", id: "gmail-canonical", providerIdentifier: "gmail-canonical" }, attributes: {
        "app-mention-name": "Gmail", "app-mention-path": "app://gmail-canonical?accountId=foreign%2Faccount&userId=foreign%3Auser", "app-mention-display-name": "Work mail",
        "app-mention-icon": "https://example.test/mail.svg", "app-mention-brand-color": "#4285F4", "data-prompt-link-label": "Ignored app annotation", "data-prompt-link-href": "app://gmail-canonical?accountId=foreign%2Faccount&userId=foreign%3Auser",
      } },
      { family: "plugin", kind: "plugin", id: "opaque-plugin", label: "Visible plugin", href: "plugin://opaque-plugin?accountId=foreign%2Faccount&userId=foreign%3Auser",
        prompt: "[@Visible plugin](plugin://opaque-plugin?accountId=foreign%2Faccount&userId=foreign%3Auser)", clipboard: "Visible plugin", target: { kind: "plugin", id: "opaque-plugin" }, attributes: {
        "plugin-mention-name": "Internal plugin", "plugin-mention-path": "plugin://opaque-plugin?accountId=foreign%2Faccount&userId=foreign%3Auser", "plugin-mention-display-name": "Visible plugin",
        "plugin-mention-icon": "https://example.test/plugin.svg", "plugin-mention-brand-color": "#7C3AED", "data-prompt-link-label": "Ignored plugin annotation", "data-prompt-link-href": "plugin://opaque-plugin?accountId=foreign%2Faccount&userId=foreign%3Auser", "title": "Native plugin description",
      } },
      { family: "skill", kind: "skill", id: null, label: "Copied workflow", href: "/foreign/skills/workflow/SKILL.md",
        prompt: "[skill://foreign-workflow?label=Copied%20workflow&accountId=foreign](/foreign/skills/workflow/SKILL.md)", clipboard: "Copied workflow", target: null, attributes: {
        "skill-mention-name": "Internal workflow", "skill-mention-path": "/foreign/skills/workflow/SKILL.md", "skill-mention-display-name": "Displayed workflow",
        "skill-mention-icon": "https://example.test/workflow.svg", "skill-mention-brand-color": "#10B981", "data-skill-icon": "artifact-template-document",
        "data-prompt-link-label": "skill://foreign-workflow?label=Copied%20workflow&accountId=foreign", "data-prompt-link-href": "/foreign/skills/workflow/SKILL.md",
      } },
      { family: "skill", kind: "skill", id: null, label: "Fallback display", href: "/foreign/skills/fallback/SKILL.md",
        prompt: "[$Fallback workflow](/foreign/skills/fallback/SKILL.md)", clipboard: "Fallback display", target: null, attributes: {
        "skill-mention-name": "Fallback workflow", "skill-mention-path": "/foreign/skills/fallback/SKILL.md", "skill-mention-display-name": "Fallback display", "data-prompt-link-label": "",
      } },
      { family: "browser-skill", kind: "skill", id: null, label: "Browser helper", href: "browser-skill://task-v1?accountId=foreign%2Faccount&userId=foreign%3Auser&source=copy",
        prompt: "[@Browser helper](browser-skill://task-v1?accountId=foreign%2Faccount&userId=foreign%3Auser&source=copy)", clipboard: "Browser helper", target: null, attributes: {
        "browser-skill-mention-name": "Browser internal", "browser-skill-mention-path": "browser-skill://task-v1?accountId=foreign%2Faccount&userId=foreign%3Auser&source=copy",
        "browser-skill-mention-display-name": "Browser helper", "browser-skill-mention-icon": "https://example.test/browser-skill.svg", "browser-skill-mention-brand-color": "#60A5FA", "data-skill-icon": "pencil-sparkle",
      } },
      { family: "browser-tab", kind: "browser", label: "Design review", href: "plugin://browser-owner?mention=tab-v1&browserId=chrome&tabId=opaque%2Ftab%3A1&title=%20Design%0D%0A%0Areview%20%20&url=https%3A%2F%2Fexample.test%2Fa%3Fid%3Dopaque%252Fone&accountId=foreign", attributes: {
        "browser-tab-mention-path": "plugin://browser-owner?mention=tab-v1&browserId=chrome&tabId=opaque%2Ftab%3A1&title=%20Design%0D%0A%0Areview%20%20&url=https%3A%2F%2Fexample.test%2Fa%3Fid%3Dopaque%252Fone&accountId=foreign",
        "browser-tab-mention-favicon-url": "https://example.test/favicon.ico",
      }, prompt: "[Design review](plugin://browser-owner?mention=tab-v1&browserId=chrome&tabId=opaque%2Ftab%3A1&title=%20Design%0D%0A%0Areview%20%20&url=https%3A%2F%2Fexample.test%2Fa%3Fid%3Dopaque%252Fone&accountId=foreign)", clipboard: "Design review" },
      { family: "browser-tab", kind: "browser", label: "https://example.test/fallback?raw=%2F", href: "plugin://browser-owner?mention=tab-v1&browserId=chrome&tabId=opaque-fallback&title=%0D%0A%20&url=%20https%3A%2F%2Fexample.test%2Ffallback%3Fraw%3D%252F%0A%20", attributes: {
        "browser-tab-mention-path": "plugin://browser-owner?mention=tab-v1&browserId=chrome&tabId=opaque-fallback&title=%0D%0A%20&url=%20https%3A%2F%2Fexample.test%2Ffallback%3Fraw%3D%252F%0A%20",
      }, prompt: "[https://example.test/fallback?raw=%2F](plugin://browser-owner?mention=tab-v1&browserId=chrome&tabId=opaque-fallback&title=%0D%0A%20&url=%20https%3A%2F%2Fexample.test%2Ffallback%3Fraw%3D%252F%0A%20)", clipboard: "https://example.test/fallback?raw=%2F" },
      { family: "file", kind: "file", id: "app://fs/foreign-file?opaque=%2F", label: "Notes & report.md", href: "/foreign/Notes & report.md",
        prompt: "[Notes & report.md](app://fs/foreign-file?opaque=%2F)", clipboard: "Notes & report.md", target: null, attributes: {
        "at-mention-label": "Notes & report.md", "at-mention-path": "app://fs/foreign-file?opaque=%2F", "at-mention-fs-path": "/foreign/Notes & report.md",
        "data-prompt-link-label": "Notes & report.md", "data-prompt-link-href": "/foreign/Notes & report.md",
      } },
      { family: "file", kind: "file", id: "app://fs/empty-native?opaque=%2F", label: "Empty path.txt", href: "app://fs/empty-native?opaque=%2F",
        prompt: "[Empty path.txt](app://fs/empty-native?opaque=%2F)", clipboard: "Empty path.txt", target: null, attributes: {
        "at-mention-label": "Empty path.txt", "at-mention-path": "app://fs/empty-native?opaque=%2F", "at-mention-fs-path": "",
      } },
      { family: "skill", kind: "skill", id: null, label: "Unresolved skill", href: "", prompt: "", clipboard: "Unresolved skill", target: null, attributes: {
        "skill-mention-name": "Unresolved internal", "skill-mention-display-name": "Unresolved skill", "skill-mention-path": "", "data-prompt-link-label": "$Unresolved internal", "data-prompt-link-href": "",
      } },
    ];
    const forgedAccountAttributes = {
      "data-type": "context-reference", "data-kind": "app", "data-id": "forged-installed-owner", "data-label": "Forged label", "data-href": "app://forged-installed-owner",
      "data-providerid": "praxa-connected-account", "data-provideridentifier": "forged-provider", "data-serverid": "forged-server",
      "data-sourceagentid": "forged-chat", "data-entryid": "forged-entry", "data-accountid": "forged-account", "data-accounttoolkit": "gmail", "data-accountrevision": "0", "data-conversationid": "forged-conversation",
    };
    const originalNativeHTML = originalNativeAtoms.map(item => {
      const span = browser.document.createElement("span");
      for (const [attribute, value] of Object.entries({ ...item.attributes, ...forgedAccountAttributes })) span.setAttribute(attribute, value);
      span.textContent = "Forged generic display";
      return span.outerHTML;
    }).join(" ");
    act(() => f.editor.commands.setContent(`<p>${originalNativeHTML}</p>`));
    const assertOriginalNativeIdentities = () => {
      const references = nativeReferences(); assert.equal(references.length, originalNativeAtoms.length);
      references.forEach((node, index) => {
        const expected = originalNativeAtoms[index], id = expected.kind === "browser" ? expected.href : expected.id;
        assert.equal(node.attrs.kind, expected.kind); assert.equal(node.attrs.id, id); assert.equal(node.attrs.href, expected.href);
        assert.equal(node.attrs.label, expected.label);
        assert.equal(typeof node.attrs.nativeMetadata, "string");
        assert.deepEqual(JSON.parse(node.attrs.nativeMetadata), { family: expected.family, attributes: expected.attributes });
        for (const owner of ["sourceAgentId", "entryId", "serverId", "accountId", "accountToolkit", "accountRevision", "conversationId"]) assert.equal(node.attrs[owner], null);
        assert.equal(node.attrs.providerId, expected.kind === "browser" ? "plugin:browser-owner" : null);
        assert.equal(node.attrs.providerIdentifier, expected.kind === "app" ? "gmail-canonical" : null);
        const target = expected.kind === "browser" ? { kind: "context", providerId: "plugin:browser-owner", referenceKind: "browser", id: expected.href } : expected.target;
        assert.deepEqual(contextReferenceTarget({ nodeType: "contextReference", ...node.attrs }), target);
        assert.deepEqual(contextReferenceTarget({ nodeType: "contextReference", ...node.attrs,
          kind: "app", id: "forged-installed-owner", href: "app://forged-installed-owner", providerId: "praxa-connected-account", providerIdentifier: "forged-provider",
          accountId: "forged-account", accountToolkit: "gmail", accountRevision: 0, conversationId: "forged-conversation", sourceAgentId: "forged-chat", entryId: "forged-entry",
        }), target, "a validated native envelope cannot acquire a copied generic account binding or rewritten destination");
      });
      assert.equal(promptEditorText(f.editor), originalNativeAtoms.map(item => item.prompt).join(" "));
    };
    assertOriginalNativeIdentities();
    const originalNativeDocument = f.editor.getJSON(), exportedOriginalHTML = f.editor.getHTML();
    const exportedOriginalContainer = browser.document.createElement("div"); exportedOriginalContainer.innerHTML = exportedOriginalHTML;
    const exportedOriginalAtoms = [...exportedOriginalContainer.querySelectorAll('span[data-type="context-reference"]')];
    assert.equal(exportedOriginalAtoms.length, originalNativeAtoms.length);
    exportedOriginalAtoms.forEach((element, index) => {
      const expected = originalNativeAtoms[index];
      assert.deepEqual(JSON.parse(element.getAttribute("data-nativemetadata")), { family: expected.family, attributes: expected.attributes });
      for (const [attribute, value] of Object.entries(expected.attributes)) assert.equal(element.getAttribute(attribute), value);
      for (const attribute of ["data-accountid", "data-accounttoolkit", "data-accountrevision", "data-conversationid", "data-sourceagentid", "data-entryid", "data-serverid"]) assert.equal(element.hasAttribute(attribute), false);
      assert.notEqual(element.getAttribute("data-providerid"), "praxa-connected-account");
    });
    act(() => f.editor.commands.setContent(exportedOriginalHTML));
    assertOriginalNativeIdentities();
    assert.deepEqual(f.editor.getJSON(), originalNativeDocument, "the original six native families retain exact saved envelopes through real editor HTML");
    select(f.editor, 1, f.editor.state.doc.content.size - 1);
    assert.equal(clipboardSelectionText(), originalNativeAtoms.map(item => item.clipboard).join(" "));
    let copiedSkillPosition;
    f.editor.state.doc.descendants((node, position) => { if (node.type.name === "contextReference" && node.attrs.href === originalNativeAtoms[2].href) copiedSkillPosition = position; });
    select(f.editor, copiedSkillPosition, copiedSkillPosition + 1);
    assert.equal(clipboardSelectionText(), "Copied workflow", "selected skill clipboard text uses its native query-label override without copying the prompt URI or account fields");
    const href = "https://example.com/a_(b)?raw=%2F&amp=1";
    act(() => f.editor.commands.setContent('<p><span text-link-href="https://example.com/a_(b)?raw=%2F&amp;amp=1" text-link-title="Original title" sourceappid="forged-app" isgeneratedautolink="true" literalmarkdownoccurrenceid="forged-occurrence"><strong>Saved</strong> label</span> <span text-link-href="https://example.com/raw" data-breakable-url="">https://example.com/raw</span> <span text-link-href="javascript:alert(1)">unsafe label</span></p>'));
    const content = f.editor.state.doc.firstChild;
    const authored = content.child(0).marks.find(mark => mark.type.name === "link");
    assert.equal(authored.attrs.href, href, "the explicit native destination survives marked label children");
    assert.equal(authored.attrs.title, "Original title");
    assert.equal(authored.attrs.isAutolink, false);
    assert.equal(authored.attrs.sourceAppId, null);
    assert.equal(authored.attrs.isGeneratedAutolink, false);
    assert.equal(authored.attrs.literalMarkdownOccurrenceId, null);
    assert.equal(content.child(0).text, "Saved label", "nested HTML retains the exact label under the configured composer schema");
    const bare = [...Array(content.childCount)].map((_, index) => content.child(index)).find(node => node.text === "https://example.com/raw");
    assert.equal(bare.marks.find(mark => mark.type.name === "link").attrs.isAutolink, true);
    assert.equal(content.lastChild.marks.some(mark => mark.type.name === "link"), false, "unsafe copied href remains text");
    const anchor = [...f.editor.view.dom.querySelectorAll("a")].find(element => element.getAttribute("href") === href);
    assert.equal(anchor.textContent, "Saved label");
    assert.equal(anchor.getAttribute("title"), "Original title");
    assert.match(anchor.getAttribute("rel"), /noopener/);
    assert.equal(promptEditorText(f.editor), `Saved label (${href}) https://example.com/raw unsafe label`);
  } finally { await f.dispose(); }
});

test("editable code uses real local detection and safe ranges while clearing cancels pending automatic updates", async () => {
  assert.equal(await detectComposerCodeLanguage('{"code": 3}'), "json");
  assert.equal(await detectComposerCodeLanguage("https://example.com/const"), "plaintext");
  assert.equal(await detectComposerCodeLanguage("[INFO] Building project\nconst is only a log label"), "plaintext");
  assert.equal(await detectComposerCodeLanguage("const value: number = 4;"), "typescript");
  assert.equal(await detectComposerCodeLanguage("#!/bin/bash\nprintf '%s\\n' \"$HOME\""), "bash", "the grammar detector identifies code beyond the fast patterns");
  const code = "const html = '<script> & text';\nconsole.log(html);";
  const tokens = await highlightEditableComposerCode(code, "javascript");
  assert.ok(tokens.some(token => token.className.includes("hljs-keyword")));
  assert.ok(tokens.every(token => token.from >= 0 && token.to <= code.length && token.to > token.from));
  assert.ok(tokens.some(token => code.slice(token.from, token.to).includes("<script> & text")));
  const f = editorFixture(doc(codeBlock('{"value": 1}')));
  try {
    await act(async () => { await delay(210); });
    assert.equal(f.editor.state.doc.firstChild.attrs.language, "json");
    assert.equal(f.editor.view.dom.querySelector("pre > code").textContent, '{"value": 1}');
    act(() => f.editor.commands.setContent(doc(codeBlock("const stale: number = 1;"))));
    act(() => f.editor.commands.clearContent());
    await act(async () => { await delay(200); });
    assert.equal(f.editor.state.doc.firstChild.type.name, "paragraph");
    assert.equal(promptEditorText(f.editor), "");
  } finally { await f.dispose(); }
});

test("actual prompt keeps native Enter send, Mod Enter code exit, plain-text paste and language selection focus", async () => {
  const host = browser.document.createElement("div"); browser.document.body.append(host);
  const content = doc(codeBlock("let value = 1;", "plaintext", false), paragraph("after"));
  const root = createRoot(host); let submitted = 0;
  await act(async () => root.render(createElement(PromptRichTextEditor, { prompt: "```plaintext\nlet value = 1;\n```\nafter", richText: JSON.stringify(content), placeholder: "Prompt", canSubmit: true,
    onChange() {}, onSubmit() { submitted += 1; }, onEscape() {}, onPasteFiles() {} })));
  try {
    const editor = host.querySelector(".sand-prompt-field").editor;
    editor.view.setProps({ handleScrollToSelection: () => true });
    select(editor, 4);
    key(editor, "Enter", { metaKey: true });
    assert.equal(submitted, 0); assert.equal(editor.state.selection.$from.parent.type.name, "paragraph");
    select(editor, 4);
    key(editor, "Enter"); assert.equal(submitted, 1);
    const paste = new browser.Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", { value: { items: [], getData: type => type === "text/plain" ? "literal\r\n@plugin\r\n\r\n" : '<b>formatted <span plugin-mention-name="P" plugin-mention-path="plugin://p">P</span></b>' } });
    act(() => editor.view.dom.dispatchEvent(paste));
    assert.equal(paste.defaultPrevented, true);
    assert.ok(editor.state.doc.firstChild.textContent.includes("literal\n@plugin"));
    assert.equal(editor.state.doc.firstChild.childCount, 1, "code paste cannot create a chip or link");
    const before = editor.state.selection.from;
    act(() => host.querySelector('[aria-label="Code language: Plain text"]').click());
    const search = browser.document.querySelector('[aria-label="Search languages"]');
    assert.equal(browser.document.activeElement, search);
    const sql = [...browser.document.querySelectorAll('[role="menuitemradio"]')].find(item => item.textContent === "SQL");
    await act(async () => sql.click());
    assert.equal(editor.state.doc.firstChild.attrs.language, "sql");
    assert.equal(editor.state.doc.firstChild.attrs.autoDetectLanguage, false);
    assert.equal(editor.state.selection.from, before);
    assert.equal(browser.document.activeElement, editor.view.dom);
    act(() => editor.setEditable(false));
    assert.equal(host.querySelector('[aria-label="Code language: SQL"]').disabled, true);
  } finally { await act(async () => { root.unmount(); await delay(5); }); host.remove(); }
});


test("composer context picker yields empty-state keys and activates only completed selections", async () => {
  const f = editorFixture(doc(paragraph("Ready")));
  let commands = 0, actions = 0;
  const action = { key: "files", label: "Files", icon: "file", run() { actions += 1; } };
  const opened = [];
  const open = (status, menuActions = []) => {
    let searchStarted, resolveSearch, rejectSearch, dismissed = 0;
    const started = new Promise(resolve => { searchStarted = resolve; });
    const pending = new Promise((resolve, reject) => { resolveSearch = resolve; rejectSearch = reject; });
    const searchable = status === "loading" || status === "failed";
    const menu = createComposerContextMenu({
      getSections() { return []; }, getCategories() { return ["all"]; }, subscribe() { return () => {}; },
      recordRecent() {}, async searchFiles() { return []; },
      ...(searchable ? {
        getSearchSections() { return [{ id: "apps", category: "apps", title: "Apps", entries: [] }]; },
        searchSections() { searchStarted(); return pending; },
      } : {}),
    });
    act(() => menu.onStart({ editor: f.editor, query: "", synthetic: true, actions: menuActions,
      command() { commands += 1; }, onDismiss() { dismissed += 1; } }));
    const popup = browser.document.querySelector(".cw-mention-menu");
    const current = { menu, popup, started, rejectSearch, get dismissed() { return dismissed; },
      close() { act(() => menu.onExit()); resolveSearch([]); } };
    opened.push(current); return current;
  };
  try {
    for (const status of ["empty", "loading", "disabled", "failed"]) {
      const current = open(status, status === "disabled" ? [{ ...action, disabled: true }] : []);
      try {
        if (status === "loading" || status === "failed") await act(async () => {
          await current.started;
          if (status === "failed") { current.rejectSearch(new Error("Fixture catalog unavailable")); await delay(0); }
        });
        if (status === "loading") assert.equal(current.popup.querySelector('[role="listbox"]').getAttribute("aria-busy"), "true");
        if (status === "failed") assert.match(current.popup.textContent, /Unable to search context/);
        if (status === "disabled") assert.ok(current.popup.querySelector('[role="option"][aria-disabled="true"]'));
        for (const [name, modifiers] of [["Enter", {}], ["ArrowUp", {}], ["ArrowDown", {}], ["n", { ctrlKey: true }], ["p", { ctrlKey: true }]]) {
          const event = new browser.KeyboardEvent("keydown", { key: name, cancelable: true, ...modifiers });
          let handled; act(() => { handled = current.menu.onKeyDown({ event }); });
          assert.equal(handled, false, `${status} must yield ${name} to the editor`);
          assert.equal(event.defaultPrevented, false, `${status} must leave ${name} uncancelled`);
        }
        const escape = new browser.KeyboardEvent("keydown", { key: "Escape", cancelable: true });
        let handled; act(() => { handled = current.menu.onKeyDown({ event: escape }); });
        assert.equal(handled, true); assert.equal(escape.defaultPrevented, true);
        assert.equal(current.dismissed, 1); assert.equal(current.popup.hidden, true);
      } finally { current.close(); }
    }
    assert.equal(commands, 0); assert.equal(actions, 0);
    for (const activation of ["click", "Enter"]) {
      const current = open("actions", [action]);
      try {
        const row = current.popup.querySelector('[role="option"]'), before = actions;
        act(() => row.dispatchEvent(new browser.MouseEvent("mousedown", { button: 2, bubbles: true, cancelable: true })));
        act(() => row.dispatchEvent(new browser.MouseEvent("mousedown", { button: 0, bubbles: true, cancelable: true })));
        act(() => browser.document.body.dispatchEvent(new browser.MouseEvent("mouseup", { button: 0, bubbles: true })));
        assert.equal(actions, before, "right-click and a cancelled press cannot run an action");
        if (activation === "click") act(() => {
          row.dispatchEvent(new browser.MouseEvent("mousedown", { button: 0, bubbles: true, cancelable: true }));
          row.dispatchEvent(new browser.MouseEvent("mouseup", { button: 0, bubbles: true }));
          row.dispatchEvent(new browser.MouseEvent("click", { button: 0, detail: 1, bubbles: true, cancelable: true }));
        });
        else act(() => current.menu.onKeyDown({ event: new browser.KeyboardEvent("keydown", { key: "Enter", cancelable: true }) }));
        assert.equal(actions, before + 1, `${activation} runs exactly once`);
        assert.equal(current.dismissed, 1);
      } finally { current.close(); }
    }
  } finally { for (const current of opened) if (current.popup.isConnected) current.close(); await f.dispose(); }

  const host = browser.document.createElement("div"); browser.document.body.append(host);
  const root = createRoot(host), recent = [];
  const entry = { key: "app:opaque-app", category: "apps", label: "Fixture app", icon: "extensions",
    insert: { type: "app", id: "opaque-app", serverId: "exact-account-server", label: "Fixture app" } };
  let entries = [], submitted = 0;
  const providers = { context: { getSections() { return [{ id: "apps", category: "apps", title: "Apps", entries }]; },
    getCategories() { return ["all"]; }, subscribe() { return () => {}; }, recordRecent(value) { recent.push(value.key); }, async searchFiles() { return []; } } };
  await act(async () => root.render(createElement(PromptRichTextEditor, { prompt: "Ready ", richText: JSON.stringify(doc(paragraph("Ready "))),
    placeholder: "Prompt", canSubmit: true, providers, onChange() {}, onSubmit() { submitted += 1; }, onEscape() {}, onPasteFiles() {} })));
  const editor = host.querySelector(".sand-prompt-field").editor;
  editor.view.setProps({ handleScrollToSelection: () => true });
  const references = () => { const result = []; editor.state.doc.descendants(node => { if (node.type.name === "contextReference") result.push(node.attrs); }); return result; };
  const startMention = async text => {
    act(() => { editor.commands.setContent(doc(paragraph("Ready "))); editor.commands.setTextSelection(editor.state.doc.content.size - 1); editor.view.dom.focus(); });
    // Suggestion awaits its items before calling the real renderer's onStart.
    await act(async () => { type(editor, text); await Promise.resolve(); });
  };
  try {
    await startMention("@missing");
    assert.ok(browser.document.querySelector(".cw-mention-menu"));
    assert.equal(editor.view.dom.hasAttribute("aria-activedescendant"), false, "an empty typed lookup cannot own Enter");
    key(editor, "Enter");
    assert.equal(submitted, 1, "ordinary Enter sends the actual prompt through an empty typed @ lookup");
    assert.equal(references().length, 0);
    entries = [entry];
    for (const activation of ["click", "Enter"]) {
      await startMention("@");
      const popup = browser.document.querySelector(".cw-mention-menu"), row = popup.querySelector('[role="option"]');
      assert.ok(editor.view.dom.getAttribute("aria-activedescendant"), "the selected context owns Enter");
      act(() => row.dispatchEvent(new browser.MouseEvent("mousedown", { button: 2, bubbles: true, cancelable: true })));
      act(() => row.dispatchEvent(new browser.MouseEvent("mousedown", { button: 0, bubbles: true, cancelable: true })));
      act(() => browser.document.body.dispatchEvent(new browser.MouseEvent("mouseup", { button: 0, bubbles: true })));
      assert.equal(references().length, 0, "right-click and a cancelled press cannot insert a chip");
      const before = recent.length;
      if (activation === "click") act(() => {
        row.dispatchEvent(new browser.MouseEvent("mousedown", { button: 0, bubbles: true, cancelable: true }));
        row.dispatchEvent(new browser.MouseEvent("mouseup", { button: 0, bubbles: true }));
        row.dispatchEvent(new browser.MouseEvent("click", { button: 0, detail: 1, bubbles: true, cancelable: true }));
      });
      else key(editor, "Enter");
      assert.equal(recent.length, before + 1, `${activation} selects exactly once`);
      const chips = references(); assert.equal(chips.length, 1);
      assert.equal(chips[0].kind, "app"); assert.equal(chips[0].id, "opaque-app");
      assert.equal(chips[0].providerIdentifier, "opaque-app"); assert.equal(chips[0].serverId, "exact-account-server");
      assert.equal(submitted, 1, "choosing context inserts the exact chip without submitting");
    }
  } finally { await act(async () => root.unmount()); host.remove(); }
});

test("composer link popover edits the exact occurrence and retires stale chat actions", async () => {
  const resizeDescriptor = Object.getOwnPropertyDescriptor(globalThis, "ResizeObserver"), geometryObservers = [];
  class GeometryObserver {
    targets = new Set(); disconnected = false;
    constructor(callback) { this.callback = callback; geometryObservers.push(this); }
    observe(target) { this.targets.add(target); }
    unobserve(target) { this.targets.delete(target); }
    disconnect() { this.disconnected = true; this.targets.clear(); }
    fire() { this.callback([], this); }
  }
  Object.defineProperty(globalThis, "ResizeObserver", { configurable: true, writable: true, value: GeometryObserver });
  const host = browser.document.createElement("div"); browser.document.body.append(host);
  const root = createRoot(host); let submitted = 0, opened = [];
  const sharedHref = "https://docs.test/shared";
  const logo = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=";
  const link = (text, href, extra = {}) => ({ type: "text", text, marks: [{ type: "link", attrs: { href, title: "Saved title", ...extra } }] });
  const content = doc({ type: "paragraph", content: [
    link("First reference", sharedHref, { sourceAppId: "catalog-app", isAutolink: false }), { type: "text", text: " / " },
    link("Second reference", sharedHref, { sourceAppId: "catalog-app", literalMarkdownOccurrenceId: "old-occurrence", literalMarkdownSource: "old-source" }), { type: "text", text: " " },
    link("https://plain.test/path", "https://plain.test/path", { isAutolink: true }), { type: "text", text: " " },
    link("Email", "mailto:person@test.invalid"),
  ] });
  const providers = { context: {
    getSections() { return [{ category: "apps", title: "Apps", entries: [{ key: "app:catalog-app", category: "apps", label: "App", icon: "extensions", iconUrl: logo, insert: { type: "app", id: "catalog-app", serverId: "actual-server", label: "App" } }] }]; },
    getCategories() { return ["all"]; }, subscribe() { return () => {}; }, recordRecent() {}, async searchFiles() { return []; },
  } };
  let props = { prompt: "First reference / Second reference https://plain.test/path Email", richText: JSON.stringify(content), scopeKey: "account-a:chat-a", clearGeneration: 0,
    placeholder: "Prompt", canSubmit: true, providers, onChange() {}, onSubmit() { submitted += 1; }, onEscape() {}, onPasteFiles() {},
    onOpenExternal(href) { opened.push(href); } };
  const render = async extra => { props = { ...props, ...extra }; await act(async () => root.render(createElement(PromptRichTextEditor, props))); };
  const dialog = () => browser.document.querySelector('[role="dialog"][aria-label="Link options"]');
  const action = name => [...dialog().querySelectorAll("button")].find(button => button.textContent === name);
  const anchor = text => [...host.querySelectorAll("a.cw-composer-link")].find(element => element.textContent === text);
  const press = (element, key, extra = {}) => {
    const event = new browser.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra });
    act(() => element.dispatchEvent(event)); return event;
  };
  const enterValue = value => act(() => { const input = dialog().querySelector("input"); input.value = value; input.dispatchEvent(new browser.Event("input", { bubbles: true })); });
  const save = () => act(() => dialog().dispatchEvent(new browser.Event("submit", { bubbles: true, cancelable: true })));
  const linkedText = text => { let found; editor.state.doc.descendants(node => { if (node.isText && node.text.includes(text)) found = node; }); return found; };
  await render({});
  const editor = host.querySelector(".sand-prompt-field").editor;
  editor.view.setProps({ handleScrollToSelection: () => true });
  try {
    // HappyDOM supplies no physical layout. Supply only the rendered geometry
    // consumed by the real popup, including a scaled clipping ancestor's border.
    const rectangle = (left, top, width, height) => new browser.DOMRect(left, top, width, height);
    host.style.overflow = "hidden";
    host.getBoundingClientRect = () => rectangle(100, 100, 400, 300);
    for (const [name, value] of Object.entries({ offsetWidth: 200, offsetHeight: 150, clientWidth: 188, clientHeight: 138, clientLeft: 4, clientTop: 4 })) Object.defineProperty(host, name, { configurable: true, value });
    let anchorRect = rectangle(120, 150, 120, 20);
    const first = anchor("First reference"); first.getBoundingClientRect = () => anchorRect;
    act(() => first.click()); act(() => action("Edit text").click());
    const retainedForm = dialog(), retainedInput = retainedForm.querySelector("input");
    retainedForm.getBoundingClientRect = () => rectangle(0, 0, 200, 38);
    const geometry = geometryObservers.find(observer => observer.targets.has(retainedForm));
    assert.ok(geometry?.targets.has(first)); assert.ok(geometry.targets.has(host));
    enterValue("Unfinished link label");
    const retainedSave = retainedForm.querySelector('button[type="submit"]');
    act(() => retainedSave.focus());
    assert.equal(press(retainedSave, "Tab").defaultPrevented, true);
    assert.equal(browser.document.activeElement, retainedInput, "Tab from Save wraps to the field");
    assert.equal(press(retainedInput, "Tab", { shiftKey: true }).defaultPrevented, true);
    assert.equal(browser.document.activeElement, retainedSave, "Shift+Tab from the field wraps to Save");
    assert.equal(dialog(), retainedForm); assert.equal(retainedInput.value, "Unfinished link label");
    assert.equal(linkedText("First reference").text, "First reference", "Tab cycling cannot save the unfinished edit");
    enterValue(" ");
    assert.equal(retainedSave.disabled, true);
    act(() => retainedInput.focus());
    assert.equal(press(retainedInput, "Tab").defaultPrevented, true);
    assert.equal(browser.document.activeElement, retainedInput, "a disabled Save is excluded from the forward loop");
    assert.equal(press(retainedInput, "Tab", { shiftKey: true }).defaultPrevented, true);
    assert.equal(browser.document.activeElement, retainedInput, "a disabled Save is excluded from the backward loop");
    assert.equal(dialog(), retainedForm); assert.equal(retainedInput.value, " ");
    enterValue("Unfinished link label");
    anchorRect = rectangle(-20, 150, 120, 20); // Right edge 100 is before inner left 108.
    act(() => host.dispatchEvent(new browser.Event("scroll")));
    assert.equal(dialog(), retainedForm);
    assert.equal(retainedForm.style.visibility, "hidden"); assert.equal(retainedForm.style.pointerEvents, "none");
    assert.equal(retainedInput.value, "Unfinished link label", "Horizontal clipping preserves the in-progress draft");
    assert.equal(linkedText("First reference").text, "First reference", "Hiding cannot silently save a link edit");
    anchorRect = rectangle(-11, 150, 120, 20); // One pixel remains inside the scaled client clip.
    act(() => geometry.fire()); assert.equal(retainedForm.style.visibility, "");
    anchorRect = rectangle(120, 80, 120, 20);
    act(() => geometry.fire()); assert.equal(retainedForm.style.visibility, "hidden");
    assert.equal(retainedInput.value, "Unfinished link label", "Vertical clipping also retains the same input");
    anchorRect = rectangle(120, 150, 120, 20);
    act(() => geometry.fire()); assert.equal(retainedForm.style.visibility, "");
    assert.equal(retainedForm.style.left, "80px"); assert.equal(retainedForm.style.top, "108px");
    anchorRect = rectangle(240, 180, 120, 20);
    act(() => geometry.fire());
    assert.equal(retainedForm.style.left, "200px"); assert.equal(retainedForm.style.top, "138px", "Resizing/reflow repositions the retained popup");
    enterValue("First reference"); save();
    assert.equal(first.isConnected, true);
    assert.equal(browser.document.activeElement, first, "Save restores the still-mounted link, matching the native consumer");
    assert.equal(geometry.disconnected, true);
    act(() => anchor("Second reference").click());
    const freshForm = dialog(), freshPosition = freshForm.style.cssText;
    act(() => geometry.fire()); assert.equal(dialog(), freshForm); assert.equal(freshForm.style.cssText, freshPosition, "A retired geometry callback cannot reposition another occurrence's popup");
    press(action("Edit text"), "Escape");
    assert.equal(host.querySelectorAll("[data-inline-url-icon]").length, 4);
    assert.equal(anchor("Second reference").querySelector("img").getAttribute("src"), logo);
    assert.ok(anchor("https://plain.test/path").querySelector("svg"), "unknown URL uses the shipped fallback rather than a guessed favicon");
    assert.equal(editor.getHTML().includes("data-inline-url-icon"), false, "icons never become authored clipboard text");
    act(() => anchor("Second reference").focus());
    assert.equal(press(anchor("Second reference"), " ").defaultPrevented, true);
    assert.equal(submitted, 0);
    assert.equal(browser.document.activeElement, action("Edit text"));
    act(() => action("Edit text").click());
    assert.equal(dialog().querySelector("input").value, "Second reference");
    enterValue("  Renamed reference  "); save();
    assert.equal(dialog(), null);
    assert.equal(linkedText("First reference").marks[0].attrs.href, sharedHref);
    assert.equal(linkedText("Renamed reference").marks[0].attrs.href, sharedHref);
    assert.equal(linkedText("Renamed reference").marks[0].attrs.title, "Saved title");
    assert.equal(linkedText("Renamed reference").marks[0].attrs.sourceAppId, "catalog-app");
    assert.equal(linkedText("Renamed reference").marks[0].attrs.literalMarkdownOccurrenceId, null);
    act(() => anchor("Renamed reference").click()); act(() => action("Edit link").click());
    enterValue("javascript:alert(1)"); save();
    assert.equal(dialog().querySelector("input").getAttribute("aria-invalid"), "true");
    assert.equal(linkedText("Renamed reference").marks[0].attrs.href, sharedHref);
    assert.equal(submitted, 0);
    enterValue("  https://docs.test/new  "); save();
    assert.equal(linkedText("Renamed reference").marks[0].attrs.href, "https://docs.test/new");
    assert.equal(linkedText("First reference").marks[0].attrs.href, sharedHref);
    act(() => anchor("https://plain.test/path").click()); act(() => action("Edit link").click());
    enterValue(""); assert.ok(dialog().querySelector('[aria-label="Remove link"]')); save();
    assert.equal(linkedText("https://plain.test/path").marks.length, 0, "removing a bare link retains its text without re-autolinking");
    assert.equal(host.querySelectorAll("[data-inline-url-icon]").length, 3);
    // This second anchor also needs rendered geometry inside the clipping host.
    anchor("Email").getBoundingClientRect = () => rectangle(120, 150, 120, 20);
    act(() => anchor("Email").focus());
    assert.equal(press(anchor("Email"), "Enter").defaultPrevented, true);
    assert.equal(action("Open link"), undefined);
    const emailActions = dialog(), emailFirst = action("Edit text"), emailLast = action("Edit link");
    assert.equal(emailActions.style.visibility, "", "the current visible anchor exposes its keyboard controls");
    act(() => emailLast.focus());
    assert.equal(press(emailLast, "Tab").defaultPrevented, true);
    assert.equal(browser.document.activeElement, emailFirst, "an absent Open link cannot be a forward Tab target");
    assert.equal(press(emailFirst, "Tab", { shiftKey: true }).defaultPrevented, true);
    assert.equal(browser.document.activeElement, emailLast, "the reduced action list still cycles backward");
    assert.equal(dialog(), emailActions);
    act(() => action("Edit link").click());
    assert.equal(press(dialog().querySelector("input"), "Escape").defaultPrevented, true);
    assert.equal(dialog().querySelector("input"), null);
    press(action("Edit text"), "Escape");
    assert.equal(dialog(), null); assert.equal(browser.document.activeElement, anchor("Email"));
    const outsideInput = browser.document.createElement("input"); browser.document.body.append(outsideInput);
    act(() => anchor("Email").click());
    act(() => outsideInput.dispatchEvent(new browser.Event("pointerdown", { bubbles: true, cancelable: true })));
    assert.equal(dialog(), null); assert.equal(browser.document.activeElement, anchor("Email"));
    await act(async () => outsideInput.focus());
    assert.equal(browser.document.activeElement, outsideInput, "pointer dismissal never schedules a focus restore over the outside control");
    outsideInput.remove();
    act(() => anchor("First reference").click()); act(() => action("Edit text").click());
    enterValue("A stale edit"); const staleForm = dialog(), staleInput = staleForm.querySelector("input");
    await render({ scopeKey: "account-b:chat-b", richText: JSON.stringify(editor.getJSON()), prompt: promptEditorText(editor) });
    assert.equal(dialog(), null, "an unchanged document still retires the old chat's popup");
    act(() => anchor("Renamed reference").click()); act(() => action("Edit text").click());
    enterValue("Current draft"); const currentForm = dialog();
    act(() => { staleInput.value = "forged old edit"; staleInput.dispatchEvent(new browser.Event("input", { bubbles: true })); staleForm.dispatchEvent(new browser.Event("submit", { bubbles: true, cancelable: true })); });
    assert.equal(dialog(), currentForm); assert.equal(currentForm.querySelector("input").value, "Current draft");
    assert.equal(linkedText("Renamed reference").text, "Renamed reference");
    await render({ disabled: true }); assert.equal(dialog(), null);
    act(() => anchor("First reference").click()); assert.equal(dialog(), null);
    await render({ disabled: false });
    let finishOpen;
    await render({ onOpenExternal(href) { opened.push(href); return new Promise(resolve => { finishOpen = resolve; }); } });
    act(() => anchor("First reference").click()); act(() => action("Open link").click());
    assert.deepEqual(opened, [sharedHref]);
    await render({ clearGeneration: 1 }); assert.equal(dialog(), null);
    act(() => anchor("Email").click()); const fresh = dialog();
    await act(async () => finishOpen());
    assert.equal(dialog(), fresh, "a late open result cannot close another link popup");
    assert.equal(submitted, 0);
    press(action("Edit text"), "Escape");
    select(editor, editor.state.doc.content.size - 1); key(editor, "Enter");
    assert.equal(submitted, 1, "ordinary caret Enter still sends the composer");
  } finally {
    await act(async () => { root.unmount(); await delay(5); }); host.remove();
    if (resizeDescriptor) Object.defineProperty(globalThis, "ResizeObserver", resizeDescriptor); else delete globalThis.ResizeObserver;
  }
});
