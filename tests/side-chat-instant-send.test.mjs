import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { MessageChannel } from "node:worker_threads";
import { build } from "esbuild";
import { Window } from "happy-dom";

test("Home displays the captured rich message before chat creation and restores a rejected draft", async t => {
  const browser = new Window({ url: "https://home-chat.test", settings: { disableCSSFileLoading: true, disableJavaScriptFileLoading: true } });
  Object.defineProperty(browser.navigator, "platform", { configurable: true, value: "MacIntel" });
  const channels = [], globals = new Map();
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  const dom = {
    window: browser, document: browser.document, navigator: browser.navigator, CSS: browser.CSS,
    Node: browser.Node, Element: browser.Element, HTMLElement: browser.HTMLElement,
    HTMLDivElement: browser.HTMLDivElement, HTMLInputElement: browser.HTMLInputElement, Text: browser.Text,
    MutationObserver: browser.MutationObserver, ResizeObserver: browser.ResizeObserver, IntersectionObserver: browser.IntersectionObserver,
    getComputedStyle: browser.getComputedStyle.bind(browser), requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
    cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser), MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [name, value] of Object.entries(dom)) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-home-send-contract-"));
  let act, mounted;
  t.after(async () => {
    if (act && mounted) await act(async () => mounted.unmount());
    await browser.happyDOM.close();
    for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
    }
    await rm(temporary, { recursive: true, force: true });
  });
  const output = path.join(temporary, "home.mjs");
  await build({
    stdin: { contents: `
      import { act, createElement } from "react";
      import { createRoot } from "react-dom/client";
      import { HomePage } from "./frontend/src/production/codex-workspace/HomePage";
      export { act };
      export function mount(props) {
        const container = document.createElement("div"); document.body.append(container);
        const root = createRoot(container); root.render(createElement(HomePage, props));
        return { container, unmount() { root.unmount(); container.remove(); } };
      }
    `, resolveDir: process.cwd(), loader: "tsx", sourcefile: "home-instant-send-fixture.tsx" },
    outfile: output, bundle: true, format: "esm", platform: "node", mainFields: ["module", "main"],
    target: "node22", jsx: "automatic", loader: { ".css": "empty", ".svg": "dataurl" }, logLevel: "silent",
  });
  const fixture = await import(pathToFileURL(output).href); act = fixture.act;
  const sends = []; let reject;
  await act(async () => { mounted = fixture.mount({ agents: [], isBusy: false, onOpenAgent() {},
    attachments: [{ path: "/staged/home.txt", name: "notes.txt", byteSize: 18 }],
    onStartChat(prompt, richText) { sends.push({ prompt, richText }); return new Promise((_, no) => { reject = no; }); },
  }); });
  const { container } = mounted;
  const editor = container.querySelector('.sand-prompt-field[role="textbox"]')?.editor;
  assert.ok(editor, "The real Home editor is mounted");
  editor.view.setProps({ handleScrollToSelection: () => true });
  const href = "plugin://home-catalog?metadata=a%26b", url = "https://example.com/ui";
  await act(async () => editor.commands.setContent({ type: "doc", content: [
    { type: "paragraph", content: [{ type: "text", text: "Review " },
      { type: "contextReference", attrs: { kind: "plugin", id: "home-catalog", label: "Catalog", href } },
      { type: "text", text: ` ${url}`, marks: [{ type: "link", attrs: { href: url } }] }] },
    { type: "paragraph", content: [{ type: "text", text: "\n| State | Expected |\n| --- | --- |\n| Send | Immediate |" }] },
  ] }));
  const original = editor.getJSON(), form = container.querySelector("form");
  const submit = () => form.dispatchEvent(new browser.Event("submit", { bubbles: true, cancelable: true }));
  await act(async () => { submit(); submit(); });
  assert.equal(sends.length, 1, "The synchronous guard blocks a second creation request");
  assert.equal(sends[0].richText, JSON.stringify(original));
  assert.equal(editor.isEmpty, true); assert.equal(editor.view.dom.textContent, "");
  const pending = container.querySelector('[role="article"][data-role="user"]');
  assert.ok(pending, "The full sent message is visible before creation resolves");
  assert.equal(pending.dataset.pending, "true");
  assert.equal(pending.querySelector('[data-kind="plugin"]').getAttribute("data-href"), href);
  assert.ok(pending.querySelector(`a[href="${url}"]`));
  assert.match(pending.querySelector("table").textContent, /StateExpectedSendImmediate/);
  assert.match(pending.textContent, /notes\.txt/);
  const sending = form.querySelector('button[aria-label="Starting chat"]');
  assert.ok(sending); assert.equal(sending.disabled, true);
  assert.equal(container.querySelector(".codex-home__hero"), null);
  await act(async () => reject(new Error("Chat creation unavailable")));
  assert.deepEqual(editor.getJSON(), original, "A rejected creation restores the exact editor document");
  assert.equal(container.querySelector('[role="article"][data-role="user"]'), null);
  assert.ok(container.querySelector(".codex-home__hero"));
  assert.match(container.querySelector('[role="alert"]').textContent, /Chat creation unavailable/);
  assert.match(container.querySelector('.cw-composer-attachments').textContent, /notes\.txt/);
  assert.equal(form.querySelector('button[aria-label="Send message"]').disabled, false);
});

// The real editor, composer, side-chat send owner and transcript stay mounted.
// Only the injected desktop/coordinator boundaries have controlled receipts.
test("side chat hands off the visible draft before preparation and admission settle", async t => {
  const browser = new Window({ url: "https://side-chat.test", settings: { disableCSSFileLoading: true, disableJavaScriptFileLoading: true } });
  Object.defineProperty(browser.navigator, "platform", { configurable: true, value: "MacIntel" });
  const channels = [], globals = new Map(), mounts = new Set();
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  const dom = {
    window: browser, document: browser.document, navigator: browser.navigator, CSS: browser.CSS,
    Node: browser.Node, Element: browser.Element, HTMLElement: browser.HTMLElement,
    HTMLDivElement: browser.HTMLDivElement, HTMLInputElement: browser.HTMLInputElement, Text: browser.Text,
    MutationObserver: browser.MutationObserver, ResizeObserver: browser.ResizeObserver,
    IntersectionObserver: browser.IntersectionObserver,
    getComputedStyle: browser.getComputedStyle.bind(browser),
    requestAnimationFrame: browser.requestAnimationFrame.bind(browser), cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
    MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [name, value] of Object.entries(dom)) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-side-chat-send-contract-"));
  let act;
  t.after(async () => {
    if (act) await act(async () => { for (const mounted of mounts) mounted.unmount(); });
    await browser.happyDOM.close();
    for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    await rm(temporary, { recursive: true, force: true });
  });
  const output = path.join(temporary, "side-chat.mjs");
  await build({
    stdin: { contents: `
      import { act, createElement } from "react";
      import { createRoot } from "react-dom/client";
      import { SideChatView } from "./frontend/src/production/codex-workspace/SideChatView";
      import { ConversationComposer } from "./frontend/src/recovered/features/conversation/workspace/composer";
      import { RootShellErrorBoundary } from "./frontend/src/recovered/features/window-chrome/root-shell-state";
      import { TranscriptReadStatus } from "./frontend/src/recovered/features/conversation/workspace/transcript-read-status";
      export { act };
      export { initializeComposerPreferences, saveComposerPreferences } from "./frontend/src/recovered/features/settings/overlay/composer-preferences";
      export function mount(initialProps) {
        const container = document.createElement("div"); document.body.append(container);
        const root = createRoot(container);
        const render = props => root.render(createElement(RootShellErrorBoundary, null, createElement(SideChatView, props)));
        render(initialProps);
        let live = true;
        return { container, render, unmount() {
          if (!live) return;
          live = false; root.unmount(); container.remove();
        } };
      }
      export function mountPrimaryComposer(initialProps) {
        const container = document.createElement("div"); document.body.append(container);
        const root = createRoot(container);
        const render = props => root.render(createElement(RootShellErrorBoundary, null, createElement(ConversationComposer, props)));
        render(initialProps);
        return { container, render, unmount() { root.unmount(); container.remove(); } };
      }
      export function mountReadStatus(initialProps) {
        const container = document.createElement("div"); document.body.append(container);
        const root = createRoot(container);
        const render = props => root.render(createElement(TranscriptReadStatus, props));
        render(initialProps);
        return { container, render, unmount() { root.unmount(); container.remove(); } };
      }
    `, resolveDir: process.cwd(), loader: "tsx", sourcefile: "side-chat-instant-send-fixture.tsx" },
    outfile: output, bundle: true, format: "esm", platform: "node", mainFields: ["module", "main"],
    target: "node22", jsx: "automatic", loader: { ".css": "empty", ".svg": "dataurl" },
  });
  const fixture = await import(pathToFileURL(output).href);
  act = fixture.act;
  const deferred = () => {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  };
  const documentWith = (...content) => ({ type: "doc", content: [{ type: "paragraph", content }] });
  const plain = text => documentWith({ type: "text", text });
  const href = "plugin://opaque-plugin?accountId=foreign&metadata=a%26b";
  const rich = documentWith({ type: "text", text: "Review " }, { type: "contextReference", attrs: { kind: "plugin", id: "opaque-plugin", label: "Catalog", href } });

  async function owner(tt, { controlHistory = false } = {}) {
    const preparations = [], sends = [], tails = [], commits = [], discarded = [], staged = [], listeners = new Map();
    const tailReads = [], transportListeners = new Set();
    const client = {
      ready: Promise.resolve(), subscribeTransport(listener) { transportListeners.add(listener); return () => transportListeners.delete(listener); },
      subscribe(family, listener) {
        const familyListeners = listeners.get(family) ?? new Set(); listeners.set(family, familyListeners); familyListeners.add(listener);
        return () => familyListeners.delete(listener);
      },
      call(method, args) {
        if (method === "getAgentTranscriptTail") {
          tails.push(args);
          if (!controlHistory) return Promise.resolve({ entries: [] });
          const receipt = deferred(); tailReads.push({ args, receipt }); return receipt.promise;
        }
        assert.equal(method, "sendPrompt", "The fixture exposes no unrequested coordinator capability");
        const receipt = deferred(); sends.push({ args, receipt }); return receipt.promise;
      },
    };
    const bridge = {
      async stageAttachmentBytes(name, bytes) { const attachmentPath = `/staged/${staged.length + 1}-${name}`; staged.push({ name, bytes, path: attachmentPath }); return { ok: true, path: attachmentPath }; },
      async commitStagedAttachments(paths, names) { commits.push({ paths, names }); return paths.map((_, index) => `/committed/${names[index]}`); },
      async discardStagedAttachment(value) { discarded.push(value); },
      async resolveAttachmentMedia() { return null; },
      async readAttachmentText() { return { kind: "text", text: "fixture attachment", truncated: false, bytes: 18 }; },
      async readAttachmentBytes() { return new Uint8Array([1, 2, 3]); },
      async downloadAttachment() { throw new Error("The fixture does not request a download"); },
      async openExternal() { throw new Error("The fixture does not open links"); },
      async transcribeAudio() { throw new Error("The fixture does not start dictation"); },
    };
    const props = {
      accountKey: "account-a", initialAgentId: "chat-a", client, bridge,
      agents: [{ id: "chat-a", name: "Side agent", raw: {}, updatedAt: 1 }],
      beforeSend() { const preparation = deferred(); preparations.push(preparation); return preparation.promise; },
    };
    let mounted;
    await act(async () => { mounted = fixture.mount(props); });
    mounts.add(mounted);
    tt.after(async () => { await act(async () => mounted.unmount()); mounts.delete(mounted); });
    const { container } = mounted;
    const editor = () => {
      const current = container.querySelector('.sand-prompt-field[role="textbox"]')?.editor;
      assert.ok(current, "The actual Tiptap editor is mounted");
      current.view.setProps({ handleScrollToSelection: () => true });
      return current;
    };
    editor();
    const form = () => container.querySelector("form");
    const rows = () => [...container.querySelectorAll('[role="article"][data-role="user"]')];
    const input = async content => { await act(async () => editor().commands.setContent(content)); };
    const submit = async () => { await act(async () => form().dispatchEvent(new browser.Event("submit", { bubbles: true, cancelable: true }))); };
    const attach = async () => {
      const file = new browser.File(["fixture attachment"], "notes.txt", { type: "text/plain" });
      const field = container.querySelector('input[type="file"]');
      Object.defineProperty(field, "files", { configurable: true, value: [file] });
      await act(async () => field.dispatchEvent(new browser.Event("change", { bubbles: true })));
      assert.equal(staged.length, 1, "The real staging path owns the selected file");
      assert.ok(container.querySelector('[data-composer-attachments-row]'));
    };
    const pendingUI = () => {
      assert.equal(editor().isEmpty, true);
      assert.equal(editor().view.dom.textContent, "", "The editor DOM clears before asynchronous admission");
      assert.equal(container.querySelector('[data-composer-attachments-row]'), null);
      const button = form().querySelector('button[aria-label="Sending message"]');
      assert.ok(button); assert.equal(button.disabled, true); assert.equal(button.getAttribute("aria-busy"), "true");
      assert.ok(button.querySelector('[role="progressbar"][aria-label="Sending message"]'), "Pending admission renders the real spinner");
      assert.equal(container.querySelector('button[aria-label="Stop response"]'), null, "Preparation does not invent an active agent or cancellation");
    };
    const emit = async value => { await act(async () => { for (const listener of listeners.get("transcript") ?? []) listener(value); }); };
    const setTransport = async state => { await act(async () => { for (const listener of transportListeners) listener(state); }); };
    return { ...mounted, props, preparations, sends, tails, tailReads, commits, discarded, staged, editor, form, rows, input, submit, attach, pendingUI, emit, setTransport };
  }

  await t.test("history reads retain compact failures and cached rows through scoped single-flight retries", async tt => {
    const f = await owner(tt, { controlHistory: true });
    const initialEditor = f.editor();
    const transcript = f.container.querySelector('[aria-label="Conversation transcript"]');
    const alert = () => transcript.querySelector('[role="alert"]');
    const retry = () => [...transcript.querySelectorAll("button")].find(button => /^(Retry|Retrying…)$/.test(button.textContent));
    assert.ok(transcript.querySelector('[role="status"][aria-label="Loading conversation"]'));
    assert.equal(alert(), null);
    assert.equal(f.tailReads.length, 1);
    await act(async () => f.tailReads[0].receipt.reject({ status: 403, message: "Private provider message" }));
    assert.match(alert().textContent, /Couldn't load messages.*account permissions/);
    assert.doesNotMatch(alert().textContent, /Private provider message/);
    assert.equal(alert().getAttribute("data-presentation"), "compact");
    assert.equal(transcript.querySelector('[aria-label="Loading conversation"]'), null);
    assert.equal(f.editor(), initialEditor, "A failed read keeps the real transcript and composer mounted");
    await act(async () => { retry().click(); retry().click(); });
    assert.equal(f.tailReads.length, 2);
    assert.match(alert().textContent, /Couldn't load messages.*account permissions/);
    assert.equal(alert().getAttribute("aria-busy"), "true");
    assert.equal(retry().disabled, true);
    assert.equal(transcript.querySelector('[aria-label="Loading conversation"]'), null, "A retry retains the failure instead of an empty loader");
    await act(async () => f.tailReads[1].receipt.resolve({ entries: [{ kind: "message", id: "cached-entry", role: "user", content: "Retained history", timestampMs: 1 }] }));
    const cachedRow = transcript.querySelector('[data-entry-id="cached-entry"]');
    assert.ok(cachedRow);
    assert.equal(alert(), null);
    assert.equal(f.sends.length, 0, "Read recovery cannot submit or replay a message");

    await act(async () => f.render({ ...f.props, agents: [{ ...f.props.agents[0], currentActivity: "reconnecting to your shared chat" }] }));
    assert.match(transcript.textContent, /Reconnecting to this chat/);
    assert.equal(transcript.querySelector('[data-entry-id="cached-entry"]'), cachedRow);
    assert.equal(alert(), null, "Canonical reconnect activity does not invent a history read failure");
    assert.equal(retry().disabled, false, "A reconnect status does not invent a pending read");
    assert.equal(f.tailReads.length, 2, "Presenting canonical reconnect activity cannot start another read");
    await act(async () => f.render(f.props));
    assert.doesNotMatch(transcript.textContent, /Reconnecting to this chat/);

    await f.setTransport("down");
    assert.match(transcript.textContent, /Reconnecting to your computer/);
    assert.equal(transcript.querySelector('[data-entry-id="cached-entry"]'), cachedRow);
    await f.setTransport("connected");
    assert.equal(f.tailReads.length, 3);
    await act(async () => f.tailReads[2].receipt.reject({ status: 401, message: "Private session detail" }));
    assert.equal(transcript.querySelector('[data-entry-id="cached-entry"]'), cachedRow);
    assert.match(alert().textContent, /session needs to be refreshed/);
    assert.doesNotMatch(alert().textContent, /Private session detail/);
    await act(async () => retry().click());
    assert.equal(f.tailReads.length, 4);
    await act(async () => f.render({ ...f.props, accountKey: "account-b" }));
    await act(async () => f.tailReads[3].receipt.reject({ status: 403 }));
    assert.equal(f.container.querySelector('[role="alert"]'), null, "An old account's read cannot publish its failure into the new scope");
    assert.equal(f.sends.length, 0);

    let status;
    const read = deferred(); let oldCalls = 0, newCalls = 0;
    const props = { scopeKey: "account-a:chat-a", connection: "connected", hasMessages: true,
      failure: { kind: "chat-connection", state: "unavailable", reason: "connection" },
      onRetry() { oldCalls += 1; return read.promise; } };
    await act(async () => { status = fixture.mountReadStatus(props); });
    mounts.add(status);
    tt.after(async () => { await act(async () => status.unmount()); mounts.delete(status); });
    const statusRetry = () => [...status.container.querySelectorAll("button")].find(button => /^(Retry|Retrying…)$/.test(button.textContent));
    await act(async () => { statusRetry().click(); statusRetry().click(); });
    assert.equal(oldCalls, 1);
    await act(async () => status.render({ ...props, onRetry() { newCalls += 1; } }));
    assert.equal(statusRetry().disabled, false, "A replacement read owner does not inherit the old pending control");
    await act(async () => read.reject(new Error("Old reader failed")));
    assert.doesNotMatch(status.container.textContent, /Retry couldn't start/);
    await act(async () => statusRetry().click());
    assert.equal(newCalls, 1);
    await act(async () => status.render({ ...props, failure: undefined,
      connectionFailure: { kind: "chat-connection", state: "unavailable", reason: "connection", retrying: true } }));
    assert.match(status.container.textContent, /couldn't connect to this chat/);
    assert.doesNotMatch(status.container.textContent, /Couldn't load messages/, "An observed stream failure is distinct from a failed history read");
    assert.equal(statusRetry().disabled, true, "The observed native retry keeps recovery pending even when coordinator transport is connected");
    await act(async () => status.render({ ...props, hasMessages: false, failure: undefined, connectionFailure: undefined, isReconnecting: true }));
    assert.match(status.container.textContent, /Reconnecting to this chat/);
    assert.equal(status.container.querySelector('[role="alert"]'), null);
    assert.equal(status.container.querySelector('[aria-label="Loading conversation"]'), null, "An observed reconnect status replaces the initial loader in an empty transcript");
    assert.equal(statusRetry().disabled, false);
    await act(async () => status.render({ ...props, failure: undefined, connectionFailure: undefined }));
    assert.equal(status.container.querySelector('[role="alert"]'), null, "A healthy current observation retires the connection notice");
    assert.equal(status.container.querySelector('[role="status"]'), null);
  });

  await t.test("immediate rich-message and attachment handoff, duplicate blocking and exact echo replacement", async tt => {
    const f = await owner(tt);
    await f.input(rich); await f.attach();
    const submittedRich = JSON.stringify(f.editor().getJSON());
    await act(async () => {
      f.form().querySelector('button[aria-label="Send message"]').click();
      f.form().dispatchEvent(new browser.Event("submit", { bubbles: true, cancelable: true }));
    });
    f.pendingUI(); assert.equal(f.preparations.length, 1); assert.equal(f.sends.length, 0); assert.equal(f.commits.length, 0);
    assert.equal(f.rows().length, 1); assert.equal(f.rows()[0].dataset.pending, "true");
    assert.match(f.rows()[0].textContent, /Review/); assert.match(f.rows()[0].textContent, /Catalog/); assert.match(f.rows()[0].textContent, /notes\.txt/);
    assert.equal(f.rows()[0].querySelector('[data-kind="plugin"]').getAttribute("data-href"), href);
    await f.submit(); assert.equal(f.preparations.length, 1);
    await act(async () => f.preparations[0].resolve());
    f.pendingUI(); assert.equal(f.sends.length, 1);
    const args = f.sends[0].args;
    assert.equal(args.agentId, "chat-a"); assert.equal(args.directAddressedAcceptance, true);
    assert.equal(args.prompt, "Review @Catalog"); assert.equal(args.richText, submittedRich);
    assert.deepEqual(f.commits, [{ paths: [f.staged[0].path], names: ["notes.txt"] }]);
    assert.deepEqual(args.attachmentPaths, ["/committed/notes.txt"]); assert.deepEqual(args.attachmentNames, ["notes.txt"]);
    assert.equal(f.rows()[0].dataset.entryId, `pending-${args.clientNonce}`);
    await f.submit(); assert.equal(f.sends.length, 1);
    await act(async () => f.sends[0].receipt.resolve({ accepted: true }));
    assert.equal(f.rows().length, 1, "Acceptance alone retains the optimistic content until its canonical echo");
    assert.equal(f.editor().isEmpty, true);
    const echo = { type: "snapshot", activeAgentId: "chat-a", entries: [
      { kind: "user-attachment", id: "echo-attachment", file_path: args.attachmentPaths[0], file_name: "notes.txt", byteSize: 18, clientNonce: args.clientNonce },
      { kind: "message", id: "echo-message", role: "user", content: args.prompt, richText: args.richText, clientNonce: args.clientNonce, timestampMs: args.composedAtMs },
    ] };
    await f.emit(echo); await f.emit(echo);
    assert.deepEqual(f.rows().map(row => row.dataset.entryId), ["echo-attachment", "echo-message"]);
    assert.equal(f.container.querySelector('[data-entry-id^="pending-"]'), null);
    assert.equal(f.rows()[1].querySelectorAll('[data-kind="plugin"]').length, 1);
    assert.equal(f.sends.length, 1, "Echo settlement never dispatches the prompt again");
  });

  await t.test("preparation rejection recovers the full draft and preserves a newer editor transaction", async tt => {
    const f = await owner(tt);
    await f.input(rich); await f.attach();
    const original = f.editor().getJSON();
    await f.submit(); f.pendingUI();
    await act(async () => f.preparations[0].reject(new Error("Browser context preparation failed")));
    assert.deepEqual(f.editor().getJSON(), original);
    assert.match(f.container.querySelector('[data-composer-attachments-row]').textContent, /notes\.txt/);
    assert.equal(f.rows().length, 0); assert.equal(f.sends.length, 0); assert.deepEqual(f.discarded, []);
    await f.submit(); f.pendingUI();
    // Public editor commands also represent queued/external draft transactions;
    // this does not enable keyboard editing while the composer is disabled.
    await f.input(plain("Newer draft"));
    await act(async () => f.preparations[1].reject(new Error("Preparation still unavailable")));
    assert.equal(f.editor().view.dom.textContent, "Newer draft");
    assert.equal(f.container.querySelector('[data-composer-attachments-row]'), null);
    assert.equal(f.rows().length, 1); assert.equal(f.rows()[0].dataset.failed, "true");
    assert.match(f.rows()[0].textContent, /Catalog/); assert.match(f.rows()[0].textContent, /notes\.txt/);
    assert.equal(f.sends.length, 0); assert.deepEqual(f.discarded, [], "The retained failed row still owns its staged attachment");
  });

  await t.test("unknown admission keeps the cleared draft and original check-only row without replay", async tt => {
    const f = await owner(tt);
    await f.input(plain("Check this original message")); await f.submit();
    await act(async () => f.preparations[0].resolve());
    assert.equal(f.sends.length, 1);
    const nonce = f.sends[0].args.clientNonce;
    await act(async () => f.sends[0].receipt.resolve(null));
    assert.equal(f.editor().isEmpty, true); assert.equal(f.rows().length, 1); assert.equal(f.rows()[0].dataset.failed, "true");
    assert.match(f.rows()[0].textContent, /Delivery unconfirmed/);
    await f.submit(); assert.equal(f.sends.length, 1); assert.equal(f.preparations.length, 1);
    const tailsBefore = f.tails.length;
    await act(async () => f.container.querySelector('button[aria-label="Check message delivery"]').click());
    assert.equal(f.tails.length, tailsBefore + 1); assert.equal(f.tails.at(-1).id, "chat-a");
    assert.equal(f.rows()[0].dataset.entryId, `pending-${nonce}`); assert.equal(f.sends.length, 1);
    assert.equal(f.editor().isEmpty, true, "A delivery check cannot restore or replay an uncertain prompt");
  });

  await t.test("account replacement fences a late receipt from the previous send owner", async tt => {
    const f = await owner(tt);
    await f.input(plain("Previous account message")); await f.submit();
    await act(async () => f.preparations[0].resolve());
    assert.equal(f.sends.length, 1);
    await act(async () => f.render({ ...f.props, accountKey: "account-b" }));
    await f.input(plain("Current account draft"));
    await act(async () => f.sends[0].receipt.resolve({ accepted: true }));
    assert.equal(f.editor().view.dom.textContent, "Current account draft");
    assert.equal(f.rows().length, 0); assert.equal(f.container.querySelector('[role="alert"]'), null);
    assert.equal(f.container.querySelector('button[aria-label="Sending message"]'), null);
    assert.equal(f.sends.length, 1);
  });

  await t.test("late saved editor preferences preserve chat drafts and sending through editor replacement", async tt => {
    const savedPreferences = deferred();
    const persistence = { read: () => savedPreferences.promise, async write() {} };
    let restoration;
    await act(async () => { restoration = fixture.initializeComposerPreferences(persistence, true); });
    const f = await owner(tt);
    await f.input(plain("Chat A draft"));
    await act(async () => f.render({ ...f.props, agents: [...f.props.agents, { id: "chat-b", name: "Second agent", raw: {}, updatedAt: 1 }] }));
    const selectChat = async id => {
      await act(async () => {
        const select = f.container.querySelector('select[aria-label="Side chat conversation"]');
        select.value = id;
        select.dispatchEvent(new browser.Event("change", { bubbles: true }));
      });
    };
    await selectChat("chat-b");
    await f.input(plain("Chat B draft"));
    const previousEditor = f.editor();
    await act(async () => {
      savedPreferences.resolve(JSON.stringify({ schemaVersion: 1, plainText: true, spellcheck: true, enterBehavior: "enter" }));
      await restoration;
    });
    assert.equal(f.container.querySelector(".sand-error-boundary--app"), null, "Preference restoration must not retire the entire renderer");
    assert.notEqual(f.editor(), previousEditor, "Plain-text mode replaces the real Tiptap editor");
    assert.equal(f.editor().view.dom.textContent, "Chat B draft");
    assert.equal(f.editor().view.dom.getAttribute("spellcheck"), "true");
    await selectChat("chat-a");
    assert.equal(f.editor().view.dom.textContent, "Chat A draft", "The other chat retains its own draft");
    await f.submit();
    await act(async () => f.preparations[0].resolve());
    assert.equal(f.sends.length, 1);
    assert.equal(f.sends[0].args.agentId, "chat-a");
    assert.equal(f.sends[0].args.prompt, "Chat A draft");
    await act(async () => f.sends[0].receipt.resolve({ accepted: true }));
    await f.input(plain("New draft after sending"));
    const plainEditor = f.editor();
    await act(async () => fixture.saveComposerPreferences(persistence, { plainText: false, spellcheck: false }));
    assert.equal(f.container.querySelector(".sand-error-boundary--app"), null, "Returning to rich text must keep the renderer mounted");
    assert.notEqual(f.editor(), plainEditor);
    assert.equal(f.editor().view.dom.textContent, "New draft after sending");
    assert.equal(f.editor().view.dom.getAttribute("spellcheck"), "false");
    await f.input(plain("Still editable"));
    await selectChat("chat-b");
    assert.equal(f.editor().view.dom.textContent, "Chat B draft");
    assert.equal(f.sends.length, 1, "Editor replacement never replays a sent message");
  });

  await t.test("the reused primary composer survives preference restoration alongside a chat switch", async tt => {
    const savedPreferences = deferred();
    const persistence = { read: () => savedPreferences.promise, async write() {} };
    let restoration, mounted;
    await act(async () => { restoration = fixture.initializeComposerPreferences(persistence, true); });
    const submitted = [];
    let props = {
      scopeKey: "main:chat-a", draft: { prompt: "First chat draft", attachments: [] },
      placeholder: "Message first agent", transcribeAudio: async () => "", onStageFiles() {},
      onChange(draft) { props = { ...props, draft }; mounted.render(props); },
      onSubmit() { submitted.push(props.draft.prompt); },
    };
    await act(async () => { mounted = fixture.mountPrimaryComposer(props); });
    mounts.add(mounted);
    tt.after(async () => { await act(async () => mounted.unmount()); mounts.delete(mounted); });
    const editor = () => mounted.container.querySelector('.sand-prompt-field[role="textbox"]')?.editor;
    const initialEditor = editor();
    await act(async () => {
      props = { ...props, scopeKey: "main:chat-b", draft: { prompt: "Second chat draft", attachments: [] }, placeholder: "Message second agent" };
      mounted.render(props);
      savedPreferences.resolve(JSON.stringify({ schemaVersion: 1, plainText: true, spellcheck: true, enterBehavior: "enter" }));
      await restoration;
    });
    assert.equal(mounted.container.querySelector(".sand-error-boundary--app"), null);
    assert.notEqual(editor(), initialEditor);
    assert.equal(editor().view.dom.textContent, "Second chat draft");
    assert.equal(editor().view.dom.getAttribute("spellcheck"), "true");
    await act(async () => mounted.container.querySelector("form").dispatchEvent(new browser.Event("submit", { bubbles: true, cancelable: true })));
    assert.deepEqual(submitted, ["Second chat draft"]);
    await act(async () => {
      props = { ...props, scopeKey: "main:chat-a", draft: { prompt: "First chat draft", attachments: [] }, placeholder: "Message first agent" };
      mounted.render(props);
      await fixture.saveComposerPreferences(persistence, { plainText: false, spellcheck: false });
    });
    assert.equal(mounted.container.querySelector(".sand-error-boundary--app"), null);
    assert.equal(editor().view.dom.textContent, "First chat draft");
    assert.equal(editor().view.dom.getAttribute("spellcheck"), "false");
    assert.deepEqual(submitted, ["Second chat draft"], "The switch cannot send a different chat's draft");
  });
});
