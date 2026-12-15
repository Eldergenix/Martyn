import assert from "node:assert/strict";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { MessageChannel } from "node:worker_threads";
import { build } from "esbuild";
import { Window } from "happy-dom";

test("agent attachment cards share file actions and viewer controls and fence replaced owners", async t => {
  const browser = new Window({ url: "https://agent-media.test" });
  const channels = [], globals = new Map(), reads = [];
  class TestMessageChannel extends MessageChannel {
    constructor() { super(); channels.push(this); }
  }
  for (const [name, value] of Object.entries({ window: browser, document: browser.document, navigator: browser.navigator,
    Element: browser.Element, HTMLElement: browser.HTMLElement, MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-agent-media-"));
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
  const output = path.join(temporary, "agent-media.mjs");
  await build({ stdin: { contents: `
    import { act, createElement } from "react";
    import { createRoot } from "react-dom/client";
    import { AttachmentTranscriptCard } from "./frontend/src/recovered/features/conversation/cards/transcript-card/views/attachment";
    import { TranscriptCardLeafProvider } from "./frontend/src/recovered/features/conversation/cards/transcript-card/views/shared";
    import { TranscriptAttachmentGallery } from "./frontend/src/recovered/features/conversation/workspace/media-viewer";
    export { createAttachmentCardDataAdapter as createAdapter } from "./frontend/src/recovered/features/conversation/cards/transcript-card/attachment-data";
    export { act };
    export function mount(props) {
      const container = document.createElement("div"); document.body.append(container);
      const root = createRoot(container);
      const render = next => act(async () => root.render(next.gallery
        ? createElement(TranscriptAttachmentGallery, { role: "assistant", ...next.gallery })
        : createElement(TranscriptCardLeafProvider, { value: {
          scope: next.scope, widgetInteractions: null, cloudAgents: null, attachments: next.adapter,
        } }, createElement(AttachmentTranscriptCard, { entry: next.entry, attachmentActions: next.attachmentActions, adjacency: { isGroupStart: true } }))));
      let live = true;
      return { container, render, async start() { await render(props); }, unmount() {
        if (!live) return;
        live = false; act(() => root.unmount()); container.remove();
      } };
    }
  `, resolveDir: process.cwd(), sourcefile: "agent-media-fixture.tsx", loader: "tsx" },
    outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", jsx: "automatic" });
  const { act, mount, createAdapter } = await import(pathToFileURL(output).href);
  const reader = owner => source => new Promise((resolve, reject) => reads.push({ owner, source, resolve, reject }));
  const image = owner => ({ kind: "image", dataUrl: `data:image/png;base64,${owner}`, width: 1200, height: 800 });
  const entry = { kind: "send-message", id: "agent-output", message: { type: "attachment", url: "/workspace/sketch.png", alt: "A retained sketch" }, timestampMs: 1 };
  const initial = { scope: { accountSlot: "account-a", agentId: "chat-a" }, entry, adapter: createAdapter({ resolveAttachmentMedia: reader("first") }) };
  mounted = mount(initial);
  await mounted.start();
  const button = () => mounted.container.querySelector('button[aria-label="Open A retained sketch"]');
  const dialog = () => browser.document.querySelector('[role="dialog"]');
  assert.equal(reads.length, 1);
  assert.equal(reads[0].source, entry.message.url);
  assert.equal(button(), null, "An unresolved thumbnail has no open action");
  await act(async () => reads[0].resolve(image("first")));
  const trigger = button();
  assert.ok(trigger);
  assert.equal(trigger.querySelector("img").getAttribute("alt"), entry.message.alt);
  assert.equal(trigger.querySelector("img").getAttribute("width"), "1200");
  assert.equal(mounted.container.querySelector('[aria-label="Agent attachment"]').getAttribute("data-group-start"), "true");
  trigger.focus();
  await act(async () => trigger.click());
  assert.ok(dialog(), "An agent card opens the shared viewer");
  assert.equal(reads.length, 2);
  assert.equal(reads[1].source, entry.message.url);
  const oldViewerRead = reads[1];
  const replacedScope = { ...initial, scope: { accountSlot: "account-b", agentId: "chat-b" } };
  await mounted.render(replacedScope);
  assert.equal(dialog(), null, "Changing the exact chat/account closes the retained viewer");
  assert.equal(button(), null);
  assert.equal(reads.length, 3);
  await act(async () => oldViewerRead.resolve(image("old-viewer")));
  assert.equal(button(), null, "The old viewer cannot populate the replacement thumbnail");
  await act(async () => reads[2].resolve(image("second")));
  assert.equal(button().querySelector("img").getAttribute("src"), image("second").dataUrl);
  const secondTrigger = button();
  secondTrigger.focus();
  await act(async () => secondTrigger.click());
  await act(async () => reads[3].resolve(image("second-viewer")));
  assert.equal(dialog().querySelector("img").getAttribute("src"), image("second-viewer").dataUrl);
  assert.equal(dialog().querySelector(".sand-media-viewer__caption").textContent, entry.message.alt);
  await act(async () => dialog().querySelector(".sand-media-viewer__media-cell").dispatchEvent(new browser.WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -500 })));
  assert.doesNotMatch(dialog().querySelector("img").style.transform, /scale\(1\)$/);
  await act(async () => dialog().querySelector("img").dispatchEvent(new browser.MouseEvent("dblclick", { bubbles: true })));
  assert.match(dialog().querySelector("img").style.transform, /scale\(1\)$/);
  await act(async () => browser.document.dispatchEvent(new browser.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  assert.equal(dialog(), null);
  assert.equal(browser.document.activeElement, secondTrigger, "Closing restores the exact triggering card");

  const replacement = { ...replacedScope, adapter: createAdapter({ resolveAttachmentMedia: reader("replacement") }) };
  await mounted.render(replacement);
  assert.equal(button(), null, "A replacement reader cannot retain the old same-path media action");
  await act(async () => reads[4].resolve({ kind: "video", src: "wrong-kind.webm" }));
  assert.equal(button(), null, "Wrong-kind results never become a clickable image");
  assert.match(mounted.container.querySelector('[role="img"]').getAttribute("aria-label"), /Preview unavailable/);
  await mounted.render({ ...replacement, adapter: createAdapter({ resolveAttachmentMedia: reader("retry") }) });
  await act(async () => reads[5].resolve(image("retry")));
  const failedImage = button().querySelector("img");
  await act(async () => failedImage.dispatchEvent(new browser.Event("error")));
  assert.equal(button(), null, "A decoding failure removes the broken open action");
  assert.match(mounted.container.textContent, /Preview unavailable/);
  await mounted.render({ ...replacement, adapter: createAdapter({ resolveAttachmentMedia() { throw new Error("Reader unavailable"); } }) });
  assert.match(mounted.container.textContent, /Preview unavailable/, "A synchronous reader failure is presented by the card");

  const scoped = { ...replacement, attachmentActions: { resolveMedia: async () => image("scoped") },
    adapter: createAdapter({ resolveAttachmentMedia() { throw new Error("Unscoped reader must not run"); } }) };
  await mounted.render(scoped);
  assert.equal(button().querySelector("img").getAttribute("src"), image("scoped").dataUrl, "Legacy media cards prefer their exact-entry reader");

  const fileOpens = [];
  let finishOpen, rejectOpen;
  const openFile = (attachment, trigger) => new Promise((resolve, reject) => { fileOpens.push({ attachment, trigger }); finishOpen = resolve; rejectOpen = reject; });
  const noFallback = () => { throw new Error("Panel preview must not use modal read/download callbacks"); };
  const document = { path: "/workspace/report.pdf", name: "report.pdf", mimeType: "application/pdf", size: 2 };
  const fileCard = { ...scoped, entry: { kind: "send-message", id: "agent-document", message: { type: "attachment", url: document.path, alt: "Image caption.png" }, timestampMs: 2 },
    attachmentActions: { onOpenAttachment: openFile, readAttachmentBytes: noFallback, downloadAttachment: noFallback } };
  await mounted.render(fileCard);
  const openDocument = () => mounted.container.querySelector('button[aria-label="Open report.pdf"]');
  const fileTrigger = openDocument();
  assert.ok(fileTrigger, "A legacy agent file is an actual preview button");
  assert.equal(mounted.container.querySelector("a[href]"), null, "Local file cards no longer navigate to raw URLs");
  assert.equal(fileTrigger.querySelector(".sand-user-attachment__extension").textContent, "PDF");
  await act(async () => { fileTrigger.click(); fileTrigger.click(); });
  assert.equal(fileOpens.length, 1);
  assert.equal(fileOpens[0].attachment.path, document.path);
  assert.equal(fileOpens[0].attachment.name, "report.pdf", "The actual basename owns the file title, rather than its image caption");
  assert.equal(fileOpens[0].trigger, fileTrigger);
  assert.equal(fileTrigger.disabled, true);
  assert.equal(dialog(), null, "The retained pane opener takes precedence over the PDF modal");
  await act(async () => rejectOpen(new Error("File no longer available")));
  assert.match(mounted.container.querySelector('[role="status"]').textContent, /Could not open report.pdf/);
  await act(async () => openDocument().click());
  assert.equal(fileOpens.length, 2, "A settled failure permits an explicit retry");
  await mounted.render({ ...fileCard, scope: { accountSlot: "account-c", agentId: "chat-c" } });
  await act(async () => rejectOpen(new Error("Old owner rejected")));
  assert.equal(openDocument().disabled, false);
  assert.doesNotMatch(mounted.container.querySelector('[role="status"]').textContent, /Could not open/);

  await mounted.render({ gallery: { attachments: [document], onOpenAttachment: openFile, readAttachmentBytes: noFallback, downloadAttachment: noFallback } });
  const ordinaryTrigger = openDocument();
  await act(async () => ordinaryTrigger.click());
  assert.equal(fileOpens.length, 3, "Ordinary agent files use the same actual opener");
  assert.equal(fileOpens[2].attachment, document);
  assert.equal(fileOpens[2].trigger, ordinaryTrigger);
  assert.equal(dialog(), null);
  await act(async () => finishOpen());
  await mounted.render({ gallery: { attachments: [document] } });
  assert.equal(openDocument(), null, "No preview authority produces no fake file action");
  assert.match(mounted.container.textContent, /report.pdf/);

  const gallery = { attachments: [{ path: "/workspace/one.png", name: "One.png" }, { path: "/workspace/two.mp4", name: "Two.mp4" }],
    resolveMedia: async source => source.endsWith(".mp4") ? { kind: "video", src: "data:video/mp4;base64,video" } : image("gallery") };
  await mounted.render({ gallery });
  const galleryTrigger = mounted.container.querySelector('button[aria-label="Open One.png"]');
  galleryTrigger.focus();
  await act(async () => galleryTrigger.click());
  assert.equal(dialog().getAttribute("aria-label"), "Media 1 of 2");
  await act(async () => dialog().querySelector('button[aria-label="Next media"]').click());
  assert.equal(dialog().getAttribute("aria-label"), "Media 2 of 2");
  const player = dialog().querySelector("video");
  assert.ok(player?.controls, "Video playback controls belong to the full viewer");
  await act(async () => player.dispatchEvent(new browser.KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true })));
  assert.equal(dialog().getAttribute("aria-label"), "Media 2 of 2", "Playback keys stay with the focused player");
  await act(async () => browser.document.dispatchEvent(new browser.KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true })));
  assert.equal(dialog().getAttribute("aria-label"), "Media 1 of 2");
  await act(async () => dialog().querySelector('button[aria-label="Close media preview"]').click());
  assert.equal(dialog(), null);
  assert.equal(browser.document.activeElement, galleryTrigger);
});

test("artifact row actions are single-flight and settle only for the exact artifact and provider scope", async t => {
  const browser = new Window({ url: "https://artifact-actions.test" });
  const channels = [];
  class TestMessageChannel extends MessageChannel {
    constructor() { super(); channels.push(this); }
  }
  const deferred = () => {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  };
  const writes = [], downloads = [];
  Object.defineProperty(browser.navigator, "clipboard", { configurable: true, value: { writeText(path) {
    const request = deferred(); writes.push({ path, request }); return request.promise;
  } } });
  const downloadFrom = provider => artifact => {
    const request = deferred(); downloads.push({ provider, artifact, request }); return request.promise;
  };
  const onDownload = downloadFrom("original");
  const globals = new Map();
  for (const [name, value] of Object.entries({ window: browser, document: browser.document, navigator: browser.navigator, MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-artifact-actions-"));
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
  const output = path.join(temporary, "artifact-actions.mjs");
  await build({
    stdin: { contents: `
      import { act, createElement } from "react";
      import { createRoot } from "react-dom/client";
      import { WorkspaceArtifactRow } from "./frontend/src/production/codex-workspace/WorkspaceArtifactRow";
      export { act };
      export function mount(props) {
        const container = document.createElement("div"); document.body.append(container);
        const root = createRoot(container);
        const render = next => act(() => root.render(createElement(WorkspaceArtifactRow, {
          fallbackIcon: createElement("span", null, "File"), typeLabel: "Text", current: false,
          tabIndex: 0, onFocus() {}, onOpen() {}, ...next,
        })));
        render(props);
        let live = true;
        return { container, render, unmount() {
          if (!live) return;
          live = false; act(() => root.unmount()); container.remove();
        } };
      }
    `, resolveDir: process.cwd(), sourcefile: "artifact-actions-fixture.tsx", loader: "tsx" },
    outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", jsx: "automatic",
  });
  const { act, mount } = await import(pathToFileURL(output).href);
  const first = { kind: "file", id: "retained-row", agentId: "chat-a", entryId: "entry-a", path: "/workspace/first.txt", name: "First.txt", mimeType: "text/plain", size: 20, timestampMs: 1 };
  const props = { artifact: first, scopeKey: "account-a:runtime:1", onDownload };
  mounted = mount(props);
  const { container } = mounted;
  const buttons = () => container.querySelector('[role="group"]').querySelectorAll("button");
  const copy = () => buttons()[0], download = () => buttons()[1];
  const status = () => container.querySelector('[role="status"]').textContent;
  const alerts = () => [...container.querySelectorAll('[role="alert"]')].map(node => node.textContent);
  const startBothTwice = () => act(() => { copy().click(); copy().click(); download().click(); download().click(); });
  const assertPending = () => {
    for (const button of [copy(), download()]) { assert.equal(button.disabled, true); assert.equal(button.getAttribute("aria-busy"), "true"); }
    assert.match(status(), /Copying/); assert.match(status(), /Downloading/);
  };
  const assertIdle = () => {
    for (const button of [copy(), download()]) { assert.equal(button.disabled, false); assert.equal(button.hasAttribute("aria-busy"), false); }
    assert.equal(status(), ""); assert.deepEqual(alerts(), []);
  };

  startBothTwice();
  assert.equal(writes.length, 1, "Two copy clicks before rerender dispatch once");
  assert.equal(downloads.length, 1, "Two download clicks before rerender dispatch once");
  assert.equal(writes[0].path, first.path);
  assert.equal(downloads[0].artifact, first, "Download receives the exact retained artifact");
  assertPending();

  const second = { ...first, agentId: "chat-b", entryId: "entry-b", path: "/workspace/second.txt", name: "Second.txt" };
  const secondProps = { ...props, artifact: second };
  mounted.render(secondProps);
  assertIdle();
  startBothTwice();
  assert.equal(writes.length, 2); assert.equal(downloads.length, 2);
  assert.equal(writes[1].path, second.path); assert.equal(downloads[1].artifact, second);
  await act(async () => { writes[0].request.resolve(); downloads[0].request.reject(new Error("Previous artifact is unavailable")); });
  assertPending(); assert.deepEqual(alerts(), [], "The previous owner cannot publish failure or clear current pending actions");
  await act(async () => { writes[1].request.reject(new Error("Clipboard denied")); downloads[1].request.resolve(); });
  assert.equal(copy().disabled, false); assert.equal(download().disabled, false);
  assert.deepEqual(alerts(), ["Couldn’t copy: Clipboard denied"]);
  assert.match(status(), /Download started/); assert.doesNotMatch(status(), /copied/);
  act(() => { copy().click(); copy().click(); });
  assert.equal(writes.length, 3, "A settled failure permits one explicit retry");
  assert.deepEqual(alerts(), [], "Copy retry clears only its own error");
  await act(async () => writes[2].request.resolve());
  assert.equal(copy().getAttribute("aria-label"), "Copied");

  startBothTwice();
  assert.equal(writes.length, 4); assert.equal(downloads.length, 3);
  const thirdProps = { ...secondProps, scopeKey: "account-b:runtime:2" };
  mounted.render(thirdProps);
  assertIdle();
  startBothTwice();
  assert.equal(writes.length, 5); assert.equal(downloads.length, 4);
  await act(async () => { writes[3].request.reject(new Error("Previous account changed")); downloads[2].request.resolve(); });
  assertPending(); assert.deepEqual(alerts(), [], "A scope change fences results even with the same artifact and callback");
  await act(async () => { writes[4].request.resolve(); downloads[3].request.reject(new Error("Download denied")); });
  assert.equal(copy().getAttribute("aria-label"), "Copied");
  assert.deepEqual(alerts(), ["Couldn’t download: Download denied"]);
  assert.match(status(), /File path copied/); assert.doesNotMatch(status(), /Download started/);

  startBothTwice();
  assert.equal(writes.length, 6); assert.equal(downloads.length, 5);
  const fourthProps = { ...thirdProps, onDownload: downloadFrom("replacement") };
  mounted.render(fourthProps);
  assertIdle();
  startBothTwice();
  assert.equal(writes.length, 7); assert.equal(downloads.length, 6);
  assert.equal(downloads[5].provider, "replacement");
  await act(async () => { writes[5].request.resolve(); downloads[4].request.reject(new Error("Previous provider changed")); });
  assertPending(); assert.deepEqual(alerts(), [], "Callback ownership also fences a replaced provider");
  await act(async () => { writes[6].request.resolve(); downloads[5].request.resolve(); });
  assert.equal(copy().getAttribute("aria-label"), "Copied");
  assert.equal(download().getAttribute("title"), "Download started");
  assert.equal(downloads[5].artifact, second);
  assert.deepEqual(alerts(), []);
  mounted.render({ ...fourthProps, onDownload: undefined });
  assert.equal(buttons().length, 1, "An unavailable download callback never creates a download action");
  assert.equal(status(), "", "Changing capability ownership clears transient results");
  act(() => { copy().click(); copy().click(); });
  assert.equal(writes.length, 8);
  mounted.unmount();
  await act(async () => writes[7].request.resolve());
  assert.equal(container.isConnected, false, "A detached owner cannot publish a late copy result");
});

test("mounted file preview retains exact read and action ownership across same-path replacement and reload", async t => {
  const browser = new Window({ url: "https://file-preview-actions.test" });
  const channels = [], frames = new Map();
  let nextFrame = 0;
  class TestMessageChannel extends MessageChannel {
    constructor() { super(); channels.push(this); }
  }
  const deferred = () => {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  };
  const writes = [], reads = [], byteReads = [], sourceOpens = [], externalOpens = [], blobs = [], saved = [];
  Object.defineProperty(browser.navigator, "clipboard", { configurable: true, value: { writeText(text) {
    const request = deferred(); writes.push({ text, request }); return request.promise;
  } } });
  const providerFor = id => ({
    // A replacement object intentionally retains the scope key and file path.
    scopeKey: "account-a:runtime:1", label: id,
    listDirectory() { throw new Error("Preview must not list arbitrary paths"); },
    resolveMedia() { throw new Error("A text preview must not request media"); },
    readText(path) { const request = deferred(); reads.push({ id, path, request }); return request.promise; },
    readBytes(path, maxBytes) { const request = deferred(); byteReads.push({ id, path, maxBytes, request }); return request.promise; },
  });
  const onOpenSourceChat = () => {
    const request = deferred(); sourceOpens.push(request); return request.promise;
  };
  const onOpenExternal = url => {
    const request = deferred(); externalOpens.push({ url, request }); return request.promise;
  };
  const createObjectURL = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
  const revokeObjectURL = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
  const anchorPrototype = browser.HTMLAnchorElement.prototype;
  const anchorClick = Object.getOwnPropertyDescriptor(anchorPrototype, "click");
  Object.defineProperty(URL, "createObjectURL", { configurable: true, writable: true, value(blob) {
    const url = "blob:preview-contract-" + blobs.length; blobs.push({ url, blob }); return url;
  } });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, writable: true, value() {} });
  Object.defineProperty(anchorPrototype, "click", { configurable: true, writable: true, value() {
    saved.push({ url: this.href, name: this.download, attached: this.isConnected });
  } });
  const globals = new Map();
  for (const [name, value] of Object.entries({
    window: browser, document: browser.document, navigator: browser.navigator,
    Node: browser.Node, NodeFilter: browser.NodeFilter, Element: browser.Element,
    MessageChannel: TestMessageChannel, IntersectionObserver: undefined, ResizeObserver: undefined,
    getComputedStyle: element => browser.getComputedStyle(element),
    requestAnimationFrame: callback => { const id = ++nextFrame; frames.set(id, callback); return id; },
    cancelAnimationFrame: id => { frames.delete(id); }, IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-file-preview-actions-"));
  let mounted;
  t.after(async () => {
    mounted?.unmount(); frames.clear();
    if (anchorClick) Object.defineProperty(anchorPrototype, "click", anchorClick);
    else delete anchorPrototype.click;
    if (createObjectURL) Object.defineProperty(URL, "createObjectURL", createObjectURL);
    else delete URL.createObjectURL;
    if (revokeObjectURL) Object.defineProperty(URL, "revokeObjectURL", revokeObjectURL);
    else delete URL.revokeObjectURL;
    await browser.happyDOM.close();
    for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    await rm(temporary, { recursive: true, force: true });
  });
  const output = path.join(temporary, "file-preview-actions.mjs");
  await build({
    stdin: { contents: [
      'import { act, createElement } from "react";',
      'import { createRoot } from "react-dom/client";',
      'import { WorkspaceFilePreview } from "./frontend/src/production/codex-workspace/WorkspaceFilesView";',
      'import { WORKSPACE_DOWNLOAD_BYTE_CAP } from "./frontend/src/production/codex-workspace/workspace-file-download";',
      'export { act, WORKSPACE_DOWNLOAD_BYTE_CAP };',
      'export function mount(props) {',
      '  const container = document.createElement("div"); document.body.append(container);',
      '  const root = createRoot(container);',
      '  const render = next => act(() => root.render(createElement(WorkspaceFilePreview, next)));',
      '  render(props); let live = true;',
      '  return { container, render, unmount() {',
      '    if (!live) return; live = false; act(() => root.unmount()); container.remove();',
      '  } };',
      '}',
    ].join("\n"), resolveDir: process.cwd(), sourcefile: "file-preview-actions-fixture.tsx", loader: "tsx" },
    outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", jsx: "automatic",
    loader: { ".css": "empty" },
    plugins: [{ name: "exclude-unrelated-grammar-assets", setup(build) {
      // This owner/action contract uses text/plain; no syntax grammar is requested.
      build.onLoad({ filter: /\/message-code-highlighter\.ts$/ }, () => ({ loader: "ts", contents: "export async function highlightMessageCode() { return null; }" }));
    } }],
  });
  const { act, mount, WORKSPACE_DOWNLOAD_BYTE_CAP } = await import(pathToFileURL(output).href);
  const first = { kind: "file", path: "https://files.test/source.txt?entry=retained#original", name: "source.txt", mimeType: "text/plain", size: 31, modifiedAt: 1, reference: "entry-a" };
  const providerA = providerFor("original"), providerB = providerFor("replacement"), providerC = providerFor("current");
  const props = { provider: providerA, file: first, onOpenSourceChat, onOpenExternal };
  mounted = mount(props);
  const { container } = mounted;
  const section = container.querySelector(".cw-file-preview");
  const header = () => container.querySelector(".cw-file-preview__actions");
  const download = () => header().querySelector(".cw-file-preview__download");
  const source = () => header().querySelector('[title="Open source chat"]');
  const external = () => header().querySelector('[title="Open original file in default browser"]');
  const reload = () => header().querySelector('[aria-label="Reload file"]');
  const copyPath = () => container.querySelector(".cw-file-preview__location button");
  const copyContent = () => container.querySelector(".cw-file-preview__text-actions button[data-copy-status]");
  const status = () => container.querySelector(".cw-files-sr-status").textContent;
  const alerts = () => [...container.querySelectorAll('[role="alert"]')].map(node => node.textContent);
  const exactText = text => ({ kind: "text", text, truncated: false, bytes: Buffer.byteLength(text) });
  const twice = button => { button.click(); button.click(); };
  const actionsTwice = ({ content = true, path = true } = {}) => act(() => {
    if (path) twice(copyPath());
    if (content) twice(copyContent());
    twice(download()); twice(source()); twice(external());
  });
  const assertPending = () => {
    for (const button of [download(), source(), external()]) {
      assert.equal(button.disabled, true); assert.equal(button.getAttribute("aria-busy"), "true");
    }
    assert.match(status(), /Downloading/); assert.match(status(), /Opening source chat/);
  };
  const renamed = { ...first, name: "renamed.txt", modifiedAt: 2, reference: "entry-b" };
  mounted.render({ ...props, file: renamed });
  mounted.render({ ...props, provider: providerB, file: renamed });
  assert.ok(container.querySelector(".cw-file-preview") === section, "Same-path metadata and provider changes keep the mounted leaf");
  assert.deepEqual(reads.map(read => read.id), ["original", "original", "replacement"]);
  await act(async () => { reads[0].request.resolve(exactText("obsolete success")); reads[1].request.reject(new Error("obsolete read failure")); });
  assert.equal(container.querySelector("pre, .cw-file-plaintext__body"), null, "Old reads cannot paint the replacement");
  assert.match(container.textContent, /Loading file/); assert.deepEqual(alerts(), []);
  const firstText = "original\r\ncopy 😀\r\n";
  await act(async () => reads[2].request.resolve(exactText(firstText)));
  assert.equal(container.querySelector(".cw-file-plaintext__body").textContent, firstText);
  assert.equal(container.querySelector('.cw-file-code, button[aria-label="Wrap long lines"], button[aria-label="Show long lines without wrapping"]'), null, "A prose document has no code reader or code-wrap control");
  actionsTwice();
  assert.deepEqual(writes.map(write => write.text), [first.path, firstText], "Copy retains the opaque URL and exact CRLF text");
  assert.equal(byteReads.length, 1); assert.equal(sourceOpens.length, 1); assert.equal(externalOpens.length, 1);
  assert.equal(externalOpens[0].url, first.path); assertPending();

  const revised = { ...renamed, modifiedAt: 3, reference: "entry-c" };
  const revisedProps = { ...props, provider: providerB, file: revised };
  mounted.render(revisedProps);
  assert.equal(copyPath().disabled, true, "The shared copy hook retains its genuine pending flight");
  assert.equal(copyPath().hasAttribute("aria-busy"), false, "An old-owner flight is not current-owner feedback");
  assert.equal(copyPath().dataset.copyStatus, "idle"); assert.equal(status(), "");
  await act(async () => {
    writes[0].request.reject(new Error("obsolete clipboard failure")); writes[1].request.resolve();
    byteReads[0].request.resolve({ kind: "bytes", bytes: new Uint8Array([0, 255]), size: 2, mimeType: "text/plain" });
    sourceOpens[0].reject(new Error("obsolete source failure")); externalOpens[0].request.resolve();
  });
  assert.deepEqual(saved, [], "A metadata-replaced download cannot click a save link");
  assert.deepEqual(blobs, []); assert.deepEqual(alerts(), []); assert.equal(status(), "");
  const replacementText = "replacement\r\n\r\n";
  await act(async () => reads[3].request.resolve(exactText(replacementText)));
  actionsTwice();
  assert.equal(writes.length, 4); assert.equal(writes[3].text, replacementText);
  assert.equal(byteReads.length, 2); assert.equal(sourceOpens.length, 2); assert.equal(externalOpens.length, 2);
  const currentProps = { ...revisedProps, provider: providerC };
  mounted.render(currentProps);
  actionsTwice({ content: false, path: false });
  assert.equal(byteReads.length, 3); assert.equal(byteReads[2].id, "current");
  assert.equal(sourceOpens.length, 3); assert.equal(externalOpens.length, 3); assertPending();
  await act(async () => {
    writes[2].request.resolve(); writes[3].request.reject(new Error("obsolete content failure"));
    byteReads[1].request.reject(new Error("obsolete provider download failure"));
    sourceOpens[1].resolve(); externalOpens[1].request.reject(new Error("obsolete external failure"));
  });
  assertPending(); assert.deepEqual(alerts(), [], "Old action failures and successes cannot overwrite current pending actions");
  act(() => twice(copyPath()));
  const currentText = "current\r\nterminal 😀\r\n";
  await act(async () => reads[4].request.resolve(exactText(currentText)));
  act(() => twice(copyContent()));
  assert.equal(writes.length, 6); assert.equal(writes[4].text, first.path); assert.equal(writes[5].text, currentText);
  await act(async () => {
    writes[4].request.resolve(); writes[5].request.reject(new Error("current clipboard denied"));
    byteReads[2].request.resolve({ kind: "too-large", size: WORKSPACE_DOWNLOAD_BYTE_CAP + 1 });
    sourceOpens[2].reject(new Error("current source denied")); externalOpens[2].request.resolve();
  });
  assert.match(alerts().join(" "), /download limit/); assert.match(alerts().join(" "), /Couldn’t copy the content/);
  assert.match(alerts().join(" "), /current source denied/); assert.doesNotMatch(alerts().join(" "), /obsolete/);
  assert.match(status(), /File URL copied/); assert.doesNotMatch(status(), /Download started/);
  assert.equal(copyPath().getAttribute("aria-label"), "Copied"); assert.equal(copyContent().dataset.copyStatus, "failed");
  act(() => twice(download()));
  assert.equal(byteReads.length, 4); assert.doesNotMatch(alerts().join(" "), /download limit/, "An explicit retry clears only the download error");
  assert.match(alerts().join(" "), /current source denied/);
  const originalBytes = new Uint8Array([0, 255, 13, 10, 240, 159, 152, 128]);
  await act(async () => byteReads[3].request.resolve({ kind: "bytes", bytes: originalBytes, size: originalBytes.length, mimeType: "text/plain" }));
  assert.deepEqual(saved, [{ url: blobs[0].url, name: revised.name, attached: true }]);
  assert.deepEqual(new Uint8Array(await blobs[0].blob.arrayBuffer()), originalBytes, "Download saves original bytes rather than rendered source");
  assert.equal(blobs[0].blob.type, "text/plain"); assert.match(status(), /Download started/);

  act(() => { twice(copyContent()); twice(source()); twice(external()); twice(reload()); });
  assert.equal(reads.length, 6, "Reload creates exactly one new read owner");
  assert.match(container.textContent, /Loading file/); assert.deepEqual(alerts(), []); assert.equal(status(), "");
  actionsTwice({ content: false });
  assert.equal(writes.length, 8); assert.equal(byteReads.length, 5); assert.equal(sourceOpens.length, 5); assert.equal(externalOpens.length, 5);
  assertPending();
  await act(async () => writes[6].request.resolve());
  assertPending(); assert.deepEqual(alerts(), [], "The reload owner cannot receive previous action results");
  const reloadedText = "after\r\nreload\r\n";
  await act(async () => reads[5].request.resolve(exactText(reloadedText)));
  assert.equal(copyContent().dataset.copyStatus, "idle", "Old copy success cannot mark newly read content as copied");
  act(() => twice(copyContent()));
  assert.equal(writes.length, 9); assert.equal(writes[8].text, reloadedText);
  await act(async () => {
    writes[7].request.reject(new Error("current path denied")); writes[8].request.resolve();
    byteReads[4].request.resolve({ kind: "bytes", bytes: originalBytes, size: originalBytes.length, mimeType: "text/plain" });
    sourceOpens[4].resolve(); externalOpens[4].request.reject(new Error("current external denied"));
  });
  assert.match(status(), /Content copied/); assert.match(status(), /Download started/);
  assert.match(alerts().join(" "), /Couldn’t copy the file URL/); assert.match(alerts().join(" "), /current external denied/);
  assert.doesNotMatch(alerts().join(" "), /obsolete/); assert.equal(saved.length, 2);
  assert.equal(copyContent().getAttribute("aria-label"), "Copied");
  const settledStatus = status(), settledAlerts = alerts();
  await act(async () => {
    sourceOpens[3].reject(new Error("obsolete reload source failure")); externalOpens[3].request.resolve();
  });
  assert.equal(status(), settledStatus, "Old success cannot overwrite the current copied/download status");
  assert.deepEqual(alerts(), settledAlerts, "Old failure cannot replace or clear current-owner errors");
  for (const read of [...reads, ...byteReads]) assert.equal(read.path, first.path);
  for (const read of byteReads) assert.equal(read.maxBytes, 25 * 1024 * 1024, "Every real download retains the provider byte cap");
  assert.equal(WORKSPACE_DOWNLOAD_BYTE_CAP, 25 * 1024 * 1024);

  const openCounts = [sourceOpens.length, externalOpens.length];
  mounted.render({ provider: providerC, file: { ...revised, reference: "without-open-capabilities" } });
  assert.ok(source() === null); assert.ok(external() === null);
  assert.equal(header().querySelectorAll("button").length, 2, "Unsupported open callbacks create no action");
  await act(async () => reads[6].request.resolve(exactText("available text\r\n")));
  assert.deepEqual([sourceOpens.length, externalOpens.length], openCounts);
  assert.deepEqual(alerts(), []); assert.equal(status(), "");
  act(() => twice(copyPath()));
  assert.equal(writes.length, 10);
  const literalDocument = "Original\r\n<div id='untrusted-preview'>literal 😀</div>\r\n";
  for (const variant of [
    { name: "Notes", mimeType: "text/plain", prose: true },
    { name: "source.json", mimeType: "application/json", prose: false },
    { name: "source.html", mimeType: "text/html", prose: false },
    { name: "source.ts", mimeType: "text/plain", prose: false },
  ]) {
    mounted.render({ provider: providerC, file: { ...revised, name: variant.name, mimeType: variant.mimeType, reference: `routing:${variant.name}` } });
    assert.equal(container.querySelector("pre code, .cw-file-plaintext__body"), null);
    await act(async () => reads.at(-1).request.resolve(exactText(literalDocument)));
    assert.equal(container.querySelector(variant.prose ? ".cw-file-plaintext__body" : "pre code").textContent, literalDocument);
    assert.equal(container.querySelector(".cw-file-plaintext__body") != null, variant.prose);
    assert.equal(container.querySelector('button[aria-label="Wrap long lines"], button[aria-label="Show long lines without wrapping"]') != null, !variant.prose);
    assert.equal(container.querySelector("#untrusted-preview"), null, "Document content remains React text under each routing choice");
  }
  mounted.unmount();
  await act(async () => writes[9].request.resolve());
  assert.equal(container.isConnected, false, "A detached preview cannot publish its late copy result");
});

test("PDF preview retains native header zoom, continuous pages, thumbnail navigation, and render ownership", async t => {
  const browser = new Window({ url: "https://pdf-preview.test" });
  Object.defineProperty(browser, "devicePixelRatio", { configurable: true, value: 1 });
  const channels = [], frames = new Map(), resizes = [], intersections = [], parsed = [], renders = [], layers = [], paints = [], reads = [], navigated = [], navigationOptions = [], annotationReads = [], destinationReads = [], pageIndexReads = [], externalOpens = [];
  let nextFrame = 0;
  const deferred = () => {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  };
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  class TestResizeObserver {
    constructor(callback) { this.callback = callback; resizes.push(this); }
    observe(element) { this.element = element; }
    disconnect() { this.disconnected = true; }
  }
  class TestIntersectionObserver {
    constructor(callback, options) { this.callback = callback; this.options = options; this.elements = new Set(); intersections.push(this); }
    observe(element) { this.elements.add(element); }
    disconnect() { this.disconnected = true; }
  }
  const rasterFor = new WeakMap(), contexts = new WeakMap();
  const canvasPrototype = browser.HTMLCanvasElement.prototype, contextDescriptor = Object.getOwnPropertyDescriptor(canvasPrototype, "getContext");
  const elementPrototype = browser.HTMLElement.prototype, scrollDescriptor = Object.getOwnPropertyDescriptor(elementPrototype, "scrollIntoView");
  Object.defineProperty(canvasPrototype, "getContext", { configurable: true, writable: true, value() {
    if (!contexts.has(this)) contexts.set(this, { drawImage: source => paints.push({ canvas: this, source: rasterFor.get(source) }) });
    return contexts.get(this);
  } });
  Object.defineProperty(elementPrototype, "scrollIntoView", { configurable: true, writable: true, value(options) {
    if (!this.hasAttribute("data-pdf-page")) return;
    const root = this.closest(".cw-file-pdf__viewport"), page = Number(this.dataset.pdfPage);
    navigated.push(page); navigationOptions.push(options); root.scrollTop = (page - 1) * 1_000;
    root.dispatchEvent(new browser.Event("scroll"));
  } });
  const makeDocument = (id, count = 5, pendingPages = new Map()) => {
    const pages = new Map(), calls = [];
    const doc = { numPages: count, calls, destroyed: 0, destroy() { this.destroyed += 1; },
      getDestination(name) { const request = deferred(); destinationReads.push({ id, name, request }); return request.promise; },
      cachedPageNumber(reference) { return reference.num === 2 ? 2 : null; },
      getPageIndex(reference) { const request = deferred(); pageIndexReads.push({ id, reference, request }); return request.promise; },
      getPage(number) {
      calls.push(number);
      if (!pages.has(number)) {
        const base = number === 2 ? { width: 792, height: 612 } : { width: 612, height: 792 };
        pages.set(number, {
          view: [0, 0, base.width, base.height], userUnit: 1,
          getViewport: ({ scale }) => ({ width: base.width * scale, height: base.height * scale, scale, rotation: 0, rawDims: { pageWidth: base.width, pageHeight: base.height, pageX: 0, pageY: 0 } }),
          getAnnotations() { const request = deferred(); annotationReads.push({ id, number, request }); return request.promise; },
          streamTextContent: () => ({ id, number }),
          render({ canvas, viewport }) {
            const request = deferred(), render = { id, number, canvas, viewport, request, cancelled: false };
            rasterFor.set(canvas, render); renders.push(render);
            return { promise: request.promise, cancel() { render.cancelled = true; } };
          },
        });
      }
      return pendingPages.has(number) ? pendingPages.get(number).promise.then(() => pages.get(number)) : Promise.resolve(pages.get(number));
    } };
    return doc;
  };
  const runtime = {
    GlobalWorkerOptions: { workerSrc: "" },
    getDocument(options) { const request = deferred(); parsed.push({ options, request }); return { promise: request.promise }; },
    TextLayer: class {
      constructor(options) { this.options = options; }
      render() {
        const request = deferred(), layer = { ...this.options, request, cancelled: false };
        this.layer = layer; layers.push(layer);
        // Deliberately ignore cancellation while settling: the real leaf must
        // retain its detached layer rather than trusting the fixture's worker.
        return request.promise.then(() => { layer.container.textContent = layer.textContentSource.id + ":" + layer.textContentSource.number; });
      }
      cancel() { if (this.layer) this.layer.cancelled = true; }
    },
  };
  const { DOMMatrix } = await import("@napi-rs/canvas");
  const globals = new Map();
  for (const [name, value] of Object.entries({
    window: browser, document: browser.document, navigator: browser.navigator,
    Node: browser.Node, Element: browser.Element, HTMLElement: browser.HTMLElement, DOMMatrix,
    MessageChannel: TestMessageChannel, IntersectionObserver: undefined, ResizeObserver: TestResizeObserver,
    requestAnimationFrame: callback => { const id = ++nextFrame; frames.set(id, callback); return id; },
    cancelAnimationFrame: id => { frames.delete(id); }, __workspacePdfRuntime: runtime, IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const requestFrame = browser.requestAnimationFrame, cancelFrame = browser.cancelAnimationFrame;
  browser.requestAnimationFrame = globalThis.requestAnimationFrame; browser.cancelAnimationFrame = globalThis.cancelAnimationFrame;
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-pdf-preview-"));
  let mounted;
  t.after(async () => {
    mounted?.unmount(); frames.clear();
    browser.requestAnimationFrame = requestFrame; browser.cancelAnimationFrame = cancelFrame;
    if (contextDescriptor) Object.defineProperty(canvasPrototype, "getContext", contextDescriptor); else delete canvasPrototype.getContext;
    if (scrollDescriptor) Object.defineProperty(elementPrototype, "scrollIntoView", scrollDescriptor); else delete elementPrototype.scrollIntoView;
    await browser.happyDOM.close();
    for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
    for (const [name, descriptor] of globals) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name]; }
    await rm(temporary, { recursive: true, force: true });
  });
  // Use the app's shipped PDF.js annotation renderer, rather than mirroring its
  // hit-area/anchor implementation. The parser, canvas and timing stay controlled.
  const runtimePath = path.join(temporary, "shipped-pdf-runtime.mjs");
  await copyFile(path.join(process.cwd(), "src/app/dist/renderer/assets/pdf-WLgSwHwh.js"), runtimePath);
  const shippedRuntime = await import(pathToFileURL(runtimePath).href);
  assert.equal(shippedRuntime.version, "5.4.296");
  runtime.AnnotationLayer = shippedRuntime.AnnotationLayer;
  const output = path.join(temporary, "pdf-preview.mjs");
  await build({
    stdin: { contents: [
      'import { act, createElement, useState } from "react"; import { createRoot } from "react-dom/client";',
      'import { WorkspaceFilePreview } from "./frontend/src/production/codex-workspace/WorkspaceFilesView";',
      'import { createWorkspaceFilePreviewTabState, workspaceFilePreviewStateOwner, withWorkspaceFilePreviewImageZoom, withWorkspaceFilePreviewPdfPage } from "./frontend/src/production/codex-workspace/workspace-file-preview-state";',
      'export { act };',
      'export { createWorkspaceFilePreviewTabState, workspaceFilePreviewStateOwner, withWorkspaceFilePreviewImageZoom, withWorkspaceFilePreviewPdfPage };',
      'export function mount(props) { const container = document.createElement("div"); document.body.append(container); const root = createRoot(container);',
      ' const render = next => act(() => root.render(createElement(WorkspaceFilePreview, next))); render(props); let live = true;',
      ' return { container, render, unmount() { if (!live) return; live = false; act(() => root.unmount()); container.remove(); } }; }',
      'export function mountTabs(initialTabs, initialId, initialProvider) { const container = document.createElement("div"); document.body.append(container); const root = createRoot(container); const choices = []; let api;',
      ' function Tabs() { const [tabs, setTabs] = useState(initialTabs), [activeId, setActiveId] = useState(initialId), [provider, setProvider] = useState(initialProvider), changes = new Map();',
      '  const write = (id, update) => setTabs(current => current.map(tab => tab.id === id ? update(tab) : tab));',
      '  const previews = tabs.map(tab => { const owner = workspaceFilePreviewStateOwner(tab), file = tab.file;',
      '   const change = pageNumber => { choices.push({ id: tab.id, pageNumber }); write(tab.id, current => withWorkspaceFilePreviewPdfPage(current, owner, file, pageNumber)); }; changes.set(tab.id, change);',
      '   return createElement("div", { key: tab.id, role: "tabpanel", hidden: tab.id !== activeId, "data-pdf-tab": tab.id }, createElement(WorkspaceFilePreview, { provider, file, pdfPageNumber: tab.filePreviewState.pdfPageNumber, onPdfPageChange: change })); });',
      '  api = { tabs, select: setActiveId, provider: setProvider, change: id => changes.get(id), replace: next => setTabs(current => current.some(tab => tab.id === next.id) ? current.map(tab => tab.id === next.id ? next : tab) : [...current, next]), remove: id => setTabs(current => current.filter(tab => tab.id !== id)),',
      '   writePage: (id, page) => write(id, tab => withWorkspaceFilePreviewPdfPage(tab, workspaceFilePreviewStateOwner(tab), tab.file, page)), writeImage: (id, percent) => write(id, tab => withWorkspaceFilePreviewImageZoom(tab, workspaceFilePreviewStateOwner(tab), tab.file, percent)) };',
      '  return createElement("div", null, previews); }',
      ' act(() => root.render(createElement(Tabs))); let live = true; return { container, choices, current: () => api, unmount() { if (!live) return; live = false; act(() => root.unmount()); container.remove(); } }; }',
    ].join("\n"), resolveDir: process.cwd(), sourcefile: "pdf-preview-fixture.tsx", loader: "tsx" },
    outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", jsx: "automatic", loader: { ".css": "empty" },
    plugins: [{ name: "scoped-pdf-runtime-fixture", setup(build) {
      build.onLoad({ filter: /\/pdf-viewer\.tsx$/ }, async args => {
        const { readFile } = await import("node:fs/promises");
        const source = await readFile(args.path, "utf8");
        const opaqueImport = "const module = await import(/* @vite-ignore */ PDFJS_ASSET) as PdfRuntimeModule;";
        assert.equal(source.split(opaqueImport).length, 2, "Only the shipped runtime import is replaced; real stores and safety options remain");
        return { loader: "tsx", contents: source.replace(opaqueImport, "const module = globalThis.__workspacePdfRuntime as PdfRuntimeModule;") };
      });
      // The PDF branch never requests a syntax grammar.
      build.onLoad({ filter: /\/message-code-highlighter\.ts$/ }, () => ({ loader: "ts", contents: "export async function highlightMessageCode() { return null; }" }));
    } }],
  });
  const { act, mount, mountTabs, createWorkspaceFilePreviewTabState, workspaceFilePreviewStateOwner, withWorkspaceFilePreviewImageZoom, withWorkspaceFilePreviewPdfPage } = await import(pathToFileURL(output).href);
  const bytes = new Uint8Array([37, 80, 68, 70, 45]), replacementBytes = new Uint8Array([37, 80, 68, 70, 46]);
  const provider = {
    scopeKey: "account-a:runtime:1", label: "PDF computer",
    listDirectory() { throw new Error("PDF preview must not list"); }, readText() { throw new Error("PDF preview must not read text"); }, resolveMedia() { throw new Error("PDF preview must not resolve media"); },
    async readBytes(path, maxBytes) { reads.push({ path, maxBytes }); return { kind: "bytes", bytes: reads.length === 1 ? bytes : replacementBytes, size: bytes.length, mimeType: "application/pdf" }; },
  };
  const file = { kind: "file", path: "praxa-artifact:retained-pdf", name: "Report.pdf", mimeType: "application/pdf", modifiedAt: 1 };
  const docA = makeDocument("original"), docB = makeDocument("removed-before-load", 1), docC = makeDocument("current", 1);
  const onOpenExternal = url => { const request = deferred(); externalOpens.push({ url, request }); return request.promise; };
  await act(async () => { mounted = mount({ provider, file, onOpenExternal }); });
  let { container } = mounted;
  const flushFrame = () => act(async () => { for (const [id, callback] of [...frames]) if (frames.delete(id)) callback(0); });
  const activePreview = () => container.querySelector('[data-pdf-tab]:not([hidden])') ?? container;
  const viewport = () => activePreview().querySelector(".cw-file-pdf__viewport");
  const page = number => activePreview().querySelector('[data-pdf-page="' + number + '"]');
  const trigger = () => activePreview().querySelector(".cw-file-pdf__zoom-trigger");
  const resize = (value, root = viewport()) => act(async () => {
    Object.defineProperty(root, "clientWidth", { configurable: true, value });
    // Fixed logical geometry exercises anchor/scroll routing. Browser pixels,
    // font/text-layer layout, canvas images, and wrapped rendering are not tested.
    root.getBoundingClientRect = () => new browser.DOMRect(0, 0, value, 600);
    for (const element of root.querySelectorAll("[data-pdf-page]")) element.getBoundingClientRect = () => new browser.DOMRect(0, (Number(element.dataset.pdfPage) - 1) * 1_000 - root.scrollTop, 600, 1_000);
    for (const observer of resizes) if (!observer.disconnected && observer.element === root) observer.callback([{ contentRect: { width: value } }]);
  });
  const choose = async label => {
    await act(async () => trigger().click());
    const option = [...browser.document.querySelectorAll('[role="menuitemradio"]')].find(element => element.textContent.startsWith(label));
    assert.ok(option, "The real zoom menu contains " + label);
    await act(async () => option.click());
  };
  const latestRaster = (id, number) => renders.filter(render => render.id === id && render.number === number).at(-1);
  await act(async () => {});
  assert.equal(parsed.length, 1); assert.deepEqual(parsed[0].options.data, bytes);
  assert.equal(parsed[0].options.isEvalSupported, false); assert.equal(parsed[0].options.disableAutoFetch, true);
  await act(async () => parsed[0].request.resolve(docA));
  await resize(848);
  await act(async () => {});
  assert.equal(container.querySelectorAll("[data-pdf-page]").length, 5, "Every page has a persistent continuous shell");
  assert.ok(container.querySelector(".cw-file-pdf__toolbar") === null, "PDF does not retain the secondary pager");
  assert.ok(trigger().closest(".cw-file-preview__actions"), "Actual child state renders into the real header before Download");
  assert.equal(trigger().textContent, "98%"); assert.equal(page(1).style.width, "800px");
  assert.equal(docA.calls.includes(5), false, "Far pages are not fetched or rasterized eagerly");
  const fitRaster = latestRaster("original", 1);
  await choose("100%");
  const absoluteRaster = latestRaster("original", 1);
  assert.equal(fitRaster.cancelled, true);
  assert.equal(page(1).style.width, "816px"); assert.equal(absoluteRaster.viewport.scale, 96 / 72);
  await act(async () => fitRaster.request.resolve());
  assert.equal(paints.some(paint => paint.source === fitRaster), false, "A canceled raster cannot paint after zoom replacement");
  await act(async () => absoluteRaster.request.resolve());
  const oldLayer = layers.at(-1);
  await choose("150%");
  assert.equal(oldLayer.cancelled, true);
  assert.equal(page(1).style.width, "1224px");
  await resize(648);
  assert.equal(page(1).style.width, "1224px", "Absolute percentage does not turn into a fit multiplier on resize");
  await act(async () => oldLayer.request.resolve());
  assert.doesNotMatch(container.querySelector(".cw-file-pdf__text-host").textContent, /original/, "A canceled detached text layer cannot attach to the new scale");
  await choose("25%"); assert.equal(trigger().textContent, "30%", "Native percentage bounds remain truthful after its 25% menu entry");
  await choose("Zoom to fit"); assert.equal(page(1).style.width, "600px"); assert.equal(trigger().textContent, "74%");
  await resize(2_000); assert.equal(page(1).style.width, "816px", "Fit does not enlarge beyond 100%");

  const annotation = (id, data) => ({ annotationType: 2, id, rect: [20, 600, 160, 620], borderStyle: { width: 0 }, rotation: 0, ...data });
  const links = [
    annotation("web", { url: "https://example.com/report?q=1" }),
    annotation("script", { url: "javascript:alert(1)" }), annotation("local-file", { url: "file:///tmp/private" }),
    annotation("direct", { dest: [1, { name: "Fit" }] }), annotation("named", { dest: "chapter" }),
    annotation("reference", { dest: [{ num: 7, gen: 0 }, { name: "Fit" }] }),
    { ...annotation("form", { url: "https://example.com/form" }), annotationType: 20 },
    annotation("script-action", { actions: { Action: ["app.alert(1)"] } }),
  ];
  const firstAnnotations = annotationReads.find(read => read.id === "original" && read.number === 1);
  assert.ok(firstAnnotations);
  await act(async () => firstAnnotations.request.resolve(links));
  const link = id => page(1).querySelector('[data-annotation-id="' + id + '"] a');
  assert.equal(page(1).querySelectorAll(".cw-file-pdf__links a").length, 6, "Real PDF.js renders only supported links; forms and embedded script actions stay absent");
  const liveLinks = page(1).querySelector(".cw-file-pdf__links"), webLink = link("web");
  assert.ok(Math.abs(parseFloat(webLink.parentElement.style.left) - 100 * 20 / 612) < .001);
  assert.ok(Math.abs(parseFloat(webLink.parentElement.style.top) - 100 * (792 - 620) / 792) < .001);
  assert.equal(webLink.target, "_blank"); assert.equal(webLink.rel, "noopener noreferrer nofollow");
  for (const id of ["script", "local-file"]) { assert.equal(link(id).hasAttribute("href"), false); assert.equal(link(id).getAttribute("aria-disabled"), "true"); }
  const annotationCount = annotationReads.length;
  await choose("150%");
  assert.equal(page(1).querySelector(".cw-file-pdf__links"), liveLinks, "Zoom retains the same annotation owner and CSS-scaled link geometry");
  assert.equal(annotationReads.length, annotationCount, "Zoom does not re-query annotations");
  await choose("Zoom to fit");
  const click = new browser.MouseEvent("click", { bubbles: true, cancelable: true });
  await act(async () => { webLink.dispatchEvent(click); webLink.click(); });
  assert.equal(click.defaultPrevented, true); assert.equal(externalOpens.length, 1, "PDF URLs use the real single-flight preview action");
  assert.equal(externalOpens[0].url, "https://example.com/report?q=1");
  await act(async () => externalOpens[0].request.resolve());
  const middle = new browser.MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 });
  await act(async () => webLink.dispatchEvent(middle));
  assert.equal(middle.defaultPrevented, true); assert.equal(externalOpens.length, 2);
  await act(async () => externalOpens[1].request.reject(new Error("Browser refused this link")));
  assert.match(container.textContent, /Browser refused this link/, "Desktop open failures use the existing visible preview error");
  await act(async () => { link("script").click(); link("local-file").click(); });
  assert.equal(externalOpens.length, 2, "Unsupported protocols never reach the desktop action");
  await act(async () => link("direct").click());
  assert.equal(navigated.at(-1), 2); assert.deepEqual(navigationOptions.at(-1), { block: "start" });
  const namedLink = link("named");
  await act(async () => namedLink.click());
  const supersededDestination = destinationReads.at(-1), navigationCount = navigated.length;
  assert.equal(supersededDestination.name, "chapter");
  await act(async () => { viewport().scrollTop += 20; viewport().dispatchEvent(new browser.Event("scroll")); });
  await flushFrame();
  await act(async () => supersededDestination.request.resolve([3, { name: "Fit" }]));
  assert.equal(navigated.length, navigationCount, "A late named destination cannot override subsequent user scrolling");
  await act(async () => namedLink.click());
  await act(async () => destinationReads.at(-1).request.resolve([{ num: 2, gen: 0 }, { name: "Fit" }]));
  assert.equal(navigated.at(-1), 2); assert.equal(pageIndexReads.length, 0, "Cached PDF references navigate directly");
  await act(async () => link("reference").click());
  assert.deepEqual(pageIndexReads.at(-1).reference, { num: 7, gen: 0 });
  await act(async () => pageIndexReads.at(-1).request.resolve(2));
  assert.equal(navigated.at(-1), 3, "Uncached PDF references resolve the actual document page index");

  const stack = container.querySelector('[aria-label="Show table of contents"]');
  assert.equal(stack.getAttribute("aria-expanded"), "false");
  await act(async () => stack.focus()); await flushFrame();
  assert.equal(container.querySelectorAll("[data-thumbnail-page]").length, 5);
  await act(async () => container.querySelector('[aria-label="Page 2"]').click()); await flushFrame();
  assert.equal(navigated.at(-1), 2);
  assert.equal(container.querySelector('[data-thumbnail-page="2"]').getAttribute("aria-current"), "page");
  assert.equal(container.querySelectorAll("[data-pdf-page]").length, 5, "Thumbnail selection scrolls an existing page instead of replacing the canvas owner");
  await act(async () => container.querySelector('[aria-label="Dock table of contents"]').click());
  assert.equal(container.querySelector('[aria-label="Undock table of contents"]').getAttribute("aria-pressed"), "true");
  const ordinaryWheel = new browser.WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 20 });
  const pinch = new browser.WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -20, ctrlKey: true });
  // This installed HappyDOM WheelEvent extends UIEvent and discards MouseEvent
  // modifiers. Supply the requested native modifier only on this fixture event.
  Object.defineProperty(pinch, "ctrlKey", { value: true });
  assert.equal(pinch.ctrlKey, true, "The pinch fixture retains its requested Ctrl modifier");
  await act(async () => viewport().dispatchEvent(ordinaryWheel)); assert.equal(ordinaryWheel.defaultPrevented, false);
  await act(async () => viewport().dispatchEvent(pinch)); assert.equal(pinch.defaultPrevented, true); assert.notEqual(trigger().textContent, "100%");

  const lateRaster = latestRaster("original", 1), oldViewport = viewport();
  const obsoleteAnnotations = annotationReads.filter(read => read.id === "original" && read.number === 1).at(-1);
  assert.notEqual(obsoleteAnnotations, firstAnnotations, "Returning to the page creates a fresh visibility owner");
  await act(async () => mounted.render({ provider, file: { ...file, name: "Replacement.pdf", modifiedAt: 2 } }));
  await act(async () => {});
  assert.equal(parsed.length, 2); assert.ok(docA.destroyed > 0); assert.equal(lateRaster.cancelled, true);
  await act(async () => mounted.render({ provider, file: { ...file, name: "Current.pdf", modifiedAt: 3 } }));
  await act(async () => {});
  assert.equal(parsed.length, 3);
  await act(async () => { lateRaster.request.reject(new Error("obsolete renderer failure")); parsed[1].request.resolve(docB); obsoleteAnnotations.request.resolve(links); webLink.click(); });
  assert.equal(docB.destroyed, 1, "A removed parser owner destroys its late document");
  assert.doesNotMatch(container.textContent, /obsolete renderer failure|removed-before-load/);
  assert.equal(externalOpens.length, 2, "Detached links cannot dispatch after the file owner changes");
  assert.equal(container.querySelectorAll(".cw-file-pdf__links a").length, 0, "Late annotation results cannot attach to a replacement document");
  await act(async () => parsed[2].request.resolve(docC));
  await resize(848);
  assert.equal(container.querySelectorAll("[data-pdf-page]").length, 1);
  assert.ok(container.querySelector('[aria-label="Show table of contents"]') === null, "Single-page documents have no fake navigation rail");
  assert.equal(trigger().textContent, "98%", "Document replacement restores the genuine initial fit mode");
  const beforeLate = trigger().textContent;
  await act(async () => { for (const observer of resizes) if (observer.element === oldViewport) observer.callback([{ contentRect: { width: 999 } }]); });
  assert.equal(trigger().textContent, beforeLate, "A disconnected viewport cannot resize the new owner");
  const paintCount = paints.length;
  const currentRaster = latestRaster("current", 1);
  await act(async () => mounted.unmount());
  await act(async () => currentRaster.request.resolve());
  assert.equal(paints.length, paintCount, "An unmounted document cannot publish its late raster");
  assert.ok(docC.destroyed > 0);
  for (const read of reads) { assert.equal(read.path, file.path); assert.equal(read.maxBytes, 25 * 1024 * 1024); }

  // The real panel retains inactive tabs. Page persistence must tolerate hidden
  // roots, callback refreshes, late metadata and replacement file/provider owners.
  globalThis.IntersectionObserver = TestIntersectionObserver;
  const makeTab = (id, entry, pageNumber, imagePercent) => {
    let tab = { id, file: entry, filePreviewState: createWorkspaceFilePreviewTabState() };
    tab = withWorkspaceFilePreviewImageZoom(tab, workspaceFilePreviewStateOwner(tab), entry, imagePercent);
    return withWorkspaceFilePreviewPdfPage(tab, workspaceFilePreviewStateOwner(tab), entry, pageNumber);
  };
  const tabA = makeTab("pdf-a", { ...file, name: "Saved.pdf", modifiedAt: 10 }, 3, 75);
  const tabB = makeTab("pdf-b", { ...file, path: "praxa-artifact:other-pdf", name: "Other.pdf", modifiedAt: 10 }, 2, 200);
  const savedA = makeDocument("saved-a"), pendingBPage = deferred();
  const savedB = makeDocument("saved-b", 5, new Map([[2, pendingBPage]]));
  const initialParserCount = parsed.length, initialNavigationCount = navigated.length;
  await act(async () => { mounted = mountTabs([tabA, tabB], tabA.id, provider); });
  container = mounted.container;
  await act(async () => {});
  assert.equal(parsed.length, initialParserCount + 2, "Both retained tabs load once");
  await act(async () => { parsed[initialParserCount].request.resolve(savedA); parsed[initialParserCount + 1].request.resolve(savedB); });
  await act(async () => {});
  const tab = id => mounted.current().tabs.find(value => value.id === id);
  const panel = id => container.querySelector('[data-pdf-tab="' + id + '"]');
  const observerFor = root => intersections.find(value => !value.disconnected && value.options.root === root && Array.isArray(value.options.threshold));
  const reportPage = (observer, number) => act(async () => observer.callback([...observer.elements].map(target => ({ target, intersectionRatio: Number(target.dataset.pdfPage) === number ? 1 : 0, isIntersecting: Number(target.dataset.pdfPage) === number }))));
  const hiddenReport = root => act(async () => {
    Object.defineProperty(root, "clientWidth", { configurable: true, value: 0 });
    root.getBoundingClientRect = () => new browser.DOMRect();
    for (const element of root.querySelectorAll("[data-pdf-page]")) element.getBoundingClientRect = () => new browser.DOMRect();
    for (const value of resizes) if (!value.disconnected && value.element === root) value.callback([{ contentRect: { width: 0 } }]);
    root.dispatchEvent(new browser.Event("scroll"));
    const observer = observerFor(root);
    observer?.callback([...observer.elements].map(target => ({ target, intersectionRatio: 0, isIntersecting: false })));
  });
  const rootA = viewport(), rootB = panel(tabB.id).querySelector(".cw-file-pdf__viewport");
  assert.equal(navigated.length, initialNavigationCount, "Saved-page restoration waits for real layout");
  await hiddenReport(rootB); await flushFrame();
  assert.equal(tab(tabB.id).filePreviewState.pdfPageNumber, 2);
  assert.deepEqual(mounted.choices, [], "A hidden, never-restored tab does not publish page1");
  await resize(848); await flushFrame();
  assert.equal(navigated.at(-1), 3); assert.deepEqual(navigationOptions.at(-1), { block: "start" });
  assert.equal(rootA.scrollTop, 2_000);
  assert.deepEqual(mounted.choices, [], "A valid saved page restores without rewriting tab state");
  const scrollObserverA = observerFor(rootA), resizeObserverA = resizes.find(value => !value.disconnected && value.element === rootA);
  const retainedReadCount = reads.length, retainedParserCount = parsed.length;
  await act(async () => {
    for (const value of intersections) if (!value.disconnected && value.options.root === rootA && value.options.rootMargin) value.callback([...value.elements].map(target => ({ target, isIntersecting: Number(target.dataset.pdfPage) === 3 })));
  });
  const retainedRaster = latestRaster("saved-a", 3);
  assert.ok(retainedRaster);
  await act(async () => activePreview().querySelector('[aria-label="Show table of contents"]').focus()); await flushFrame();
  const originalPageCallback = mounted.current().change(tabA.id);
  await act(async () => activePreview().querySelector('[aria-label="Page 4"]').click()); await flushFrame();
  assert.equal(tab(tabA.id).filePreviewState.pdfPageNumber, 4);
  assert.equal(tab(tabA.id).filePreviewState.manualZoomPercent, 75, "A page write retains the sibling image preference");
  assert.notEqual(mounted.current().change(tabA.id), originalPageCallback, "Parent commits refresh the real callback");
  assert.equal(retainedRaster.cancelled, false, "A page write does not reset an unchanged visible raster owner");
  await reportPage(scrollObserverA, 4);
  await act(async () => mounted.current().writeImage(tabA.id, 100));
  assert.equal(tab(tabA.id).filePreviewState.pdfPageNumber, 4, "An image preference write retains the sibling PDF page");
  rootA.scrollTop = 1_000; await reportPage(scrollObserverA, 2);
  rootA.scrollTop = 3_000; await reportPage(scrollObserverA, 4);
  assert.deepEqual(mounted.choices.map(value => value.pageNumber), [4, 2, 4], "The original scroll observer uses each refreshed parent callback");
  assert.equal(observerFor(rootA), scrollObserverA); assert.equal(scrollObserverA.disconnected, undefined);
  assert.equal(resizes.find(value => !value.disconnected && value.element === rootA), resizeObserverA);
  assert.equal(reads.length, retainedReadCount); assert.equal(parsed.length, retainedParserCount);
  await choose("150%");
  await act(async () => activePreview().querySelector('[aria-label="Dock table of contents"]').click());
  const beforeSelection = navigated.length, beforeSelectionChoices = mounted.choices.length;
  await act(async () => mounted.current().select(tabB.id));
  await resize(848);
  assert.equal(navigated.length, beforeSelection, "A selected page waits for its actual page metadata");
  await act(async () => mounted.current().select(tabA.id));
  await act(async () => pendingBPage.resolve());
  await hiddenReport(rootB); await flushFrame();
  assert.equal(navigated.length, beforeSelection, "Late metadata cannot restore a hidden tab");
  await act(async () => mounted.current().select(tabB.id));
  await resize(848); await flushFrame();
  assert.equal(rootB.scrollTop, 1_000, "An unchanged-width reveal retries the still-pending saved page");
  assert.equal(navigated.at(-1), 2);
  assert.equal(mounted.choices.length, beforeSelectionChoices);
  assert.equal(rootA.isConnected, true); assert.equal(rootB.isConnected, true);
  const afterBRestore = navigated.length;
  await hiddenReport(rootA); await flushFrame();
  assert.equal(tab(tabA.id).filePreviewState.pdfPageNumber, 4, "An all-zero hidden report preserves the saved visible page");
  await act(async () => mounted.current().select(tabA.id));
  await resize(848); await flushFrame();
  assert.equal(navigated.length, afterBRestore, "Reselecting an already-restored tab does not navigate again");
  assert.equal(trigger().textContent, "150%");
  assert.equal(activePreview().querySelector('[aria-label="Undock table of contents"]').getAttribute("aria-pressed"), "true");
  assert.equal(observerFor(rootA), scrollObserverA);
  assert.equal(reads.length, retainedReadCount); assert.equal(parsed.length, retainedParserCount);
  await act(async () => mounted.current().writePage(tabA.id, 1));
  assert.equal(navigated.length, afterBRestore, "Parent page updates do not reapply initial navigation");
  rootA.scrollTop = 2_000; await reportPage(scrollObserverA, 3);
  assert.equal(tab(tabA.id).filePreviewState.pdfPageNumber, 3);
  assert.equal(tab(tabA.id).filePreviewState.manualZoomPercent, 100);
  assert.equal(tab(tabB.id).filePreviewState.pdfPageNumber, 2);

  let parserBeforeReload = parsed.length, choicesBeforeReload = mounted.choices.length;
  await act(async () => activePreview().querySelector('[aria-label="Reload file"]').click());
  await act(async () => {});
  assert.equal(parsed.length, parserBeforeReload + 1); assert.equal(reads.length, retainedReadCount + 1);
  assert.ok(savedA.destroyed > 0); assert.equal(savedB.destroyed, 0);
  await act(async () => parsed[parserBeforeReload].request.resolve(makeDocument("reloaded-a")));
  await resize(848); await flushFrame();
  assert.equal(viewport().scrollTop, 2_000);
  assert.equal(mounted.choices.length, choicesBeforeReload, "Reload restores the retained page without a duplicate write");
  const obsoleteFileCallback = mounted.current().change(tabA.id), obsoleteFileObserver = observerFor(viewport());
  let replacement = { ...tab(tabA.id), file: { ...tab(tabA.id).file, name: "Replaced.pdf", modifiedAt: 11 } };
  replacement = withWorkspaceFilePreviewPdfPage(replacement, workspaceFilePreviewStateOwner(replacement), replacement.file, 9);
  const replacementParser = parsed.length;
  await act(async () => mounted.current().replace(replacement)); await act(async () => {});
  await act(async () => obsoleteFileCallback(1));
  assert.equal(tab(tabA.id).filePreviewState.pdfPageNumber, 9, "An old exact-file callback cannot write into its replacement");
  const obsoleteChoices = mounted.choices.length;
  await reportPage(obsoleteFileObserver, 1);
  assert.equal(mounted.choices.length, obsoleteChoices, "A removed file observer cannot publish after replacement");
  await act(async () => parsed[replacementParser].request.resolve(makeDocument("clamped-a")));
  await resize(848); await flushFrame();
  assert.equal(viewport().scrollTop, 4_000); assert.equal(tab(tabA.id).filePreviewState.pdfPageNumber, 5);
  assert.deepEqual(mounted.choices.slice(obsoleteChoices), [{ id: tabA.id, pageNumber: 5 }], "An out-of-range saved page is clamped and persisted once after layout");
  assert.equal(tab(tabA.id).filePreviewState.manualZoomPercent, 100);
  parserBeforeReload = parsed.length;
  await act(async () => activePreview().querySelector('[aria-label="Reload file"]').click()); await act(async () => {});
  await act(async () => parsed[parserBeforeReload].request.resolve(makeDocument("user-first-a")));
  await act(async () => activePreview().querySelector('[aria-label="Show table of contents"]').focus()); await flushFrame();
  await act(async () => activePreview().querySelector('[aria-label="Page 2"]').click());
  const userNavigationCount = navigated.length;
  await resize(848); await flushFrame();
  assert.equal(navigated.length, userNavigationCount, "User navigation consumes restoration before the first layout");
  assert.equal(viewport().scrollTop, 1_000); assert.equal(tab(tabA.id).filePreviewState.pdfPageNumber, 2);

  const obsoleteProviderObserver = observerFor(viewport()), replacementProvider = { ...provider, label: "Replacement PDF computer" };
  const beforeProviderParser = parsed.length, beforeProviderChoices = mounted.choices.length;
  await act(async () => mounted.current().provider(replacementProvider)); await act(async () => {});
  assert.equal(parsed.length, beforeProviderParser + 2, "A provider replacement creates new byte/parser owners for retained tabs");
  await reportPage(obsoleteProviderObserver, 1);
  assert.equal(mounted.choices.length, beforeProviderChoices, "A removed provider observer cannot reach the new file owner");
  await act(async () => { parsed[beforeProviderParser].request.resolve(makeDocument("provider-a")); parsed[beforeProviderParser + 1].request.resolve(makeDocument("provider-b")); });
  await resize(848); await flushFrame();
  assert.equal(viewport().scrollTop, 1_000); assert.equal(mounted.choices.length, beforeProviderChoices);
  const obsoleteTabCallback = mounted.current().change(tabA.id), closedTabFile = tab(tabA.id).file, otherTabState = tab(tabB.id);
  await act(async () => mounted.current().remove(tabA.id));
  await act(async () => obsoleteTabCallback(4));
  assert.equal(tab(tabA.id), undefined); assert.equal(tab(tabB.id), otherTabState);
  const reopened = makeTab(tabA.id, closedTabFile, 1, 150), reopenedParser = parsed.length;
  await act(async () => mounted.current().replace(reopened)); await act(async () => {});
  await act(async () => obsoleteTabCallback(4));
  assert.equal(tab(tabA.id), reopened, "A closed tab's callback cannot mutate a new incarnation with the same id and file");
  const beforeFirstPageRestore = navigated.length, beforeFirstPageChoices = mounted.choices.length;
  await act(async () => parsed[reopenedParser].request.resolve(makeDocument("reopened-a")));
  await resize(848); await flushFrame();
  assert.equal(navigated.length, beforeFirstPageRestore, "Restoring page1 does not create a phantom scroll");
  assert.equal(mounted.choices.length, beforeFirstPageChoices);
  assert.equal(tab(tabA.id).filePreviewState.manualZoomPercent, 150);
});

test("image preview retains natural-size header zoom, anchored gestures, and media-owner cleanup", async t => {
  const browser = new Window({ url: "https://image-preview.test" });
  const channels = [], resizes = [], reads = [], captureActions = [];
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  class TestResizeObserver {
    constructor(callback) { this.callback = callback; this.elements = new Set(); resizes.push(this); }
    observe(element) { this.elements.add(element); }
    disconnect() { this.disconnected = true; }
  }
  const deferred = () => { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; };
  const providerFor = label => ({
    scopeKey: "account-a:runtime:1", label,
    readText() { throw new Error("Image preview must not read text"); },
    readBytes() { throw new Error("Image preview must not read bytes"); },
    resolveMedia(path) { const request = deferred(); reads.push({ label, path, request }); return request.promise; },
  });
  const globals = new Map();
  for (const [name, value] of Object.entries({
    window: browser, document: browser.document, navigator: browser.navigator,
    Node: browser.Node, NodeFilter: browser.NodeFilter, Element: browser.Element, HTMLElement: browser.HTMLElement,
    MessageChannel: TestMessageChannel, IntersectionObserver: undefined, ResizeObserver: TestResizeObserver,
    getComputedStyle: element => browser.getComputedStyle(element), IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-image-preview-"));
  let mounted;
  t.after(async () => {
    mounted?.unmount(); await browser.happyDOM.close();
    for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
    for (const [name, descriptor] of globals) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name]; }
    await rm(temporary, { recursive: true, force: true });
  });
  const output = path.join(temporary, "image-preview.mjs");
  await build({
    stdin: { contents: [
      'import { act, createElement, useState } from "react"; import { createRoot } from "react-dom/client";',
      'import { WorkspaceFilePreview } from "./frontend/src/production/codex-workspace/WorkspaceFilesView";',
      'import { createWorkspaceFilePreviewTabState, workspaceFilePreviewStateOwner, withWorkspaceFilePreviewImageZoom } from "./frontend/src/production/codex-workspace/workspace-file-preview-state";',
      'export { act };',
      'export { createWorkspaceFilePreviewTabState, workspaceFilePreviewStateOwner, withWorkspaceFilePreviewImageZoom };',
      'export function mount(props) { const container = document.createElement("div"); document.body.append(container); const root = createRoot(container);',
      ' const render = next => act(() => root.render(createElement(WorkspaceFilePreview, next))); render(props); let live = true;',
      ' return { container, render, unmount() { if (!live) return; live = false; act(() => root.unmount()); container.remove(); } }; }',
      'export function mountTabs(initialTabs, initialId, initialProvider) { const container = document.createElement("div"); document.body.append(container); const root = createRoot(container); const choices = []; let api;',
      ' function Tabs() { const [tabs, setTabs] = useState(initialTabs), [activeId, setActiveId] = useState(initialId), [provider, setProvider] = useState(initialProvider); const tab = tabs.find(value => value.id === activeId);',
      '  const owner = tab ? workspaceFilePreviewStateOwner(tab) : null, file = tab?.file;',
      '  const change = tab ? percent => { choices.push({ id: tab.id, percent }); setTabs(current => current.map(value => value.id === tab.id ? withWorkspaceFilePreviewImageZoom(value, owner, file, percent) : value)); } : null;',
      '  api = { tabs, select: setActiveId, provider: setProvider, replace: next => setTabs(current => current.map(value => value.id === next.id ? next : value)), remove: id => setTabs(current => current.filter(value => value.id !== id)), change };',
      '  return tab ? createElement(WorkspaceFilePreview, { key: tab.id, provider, file, imageManualZoomPercent: tab.filePreviewState.manualZoomPercent, onImageManualZoomChange: change }) : null; }',
      ' act(() => root.render(createElement(Tabs))); let live = true; return { container, choices, current: () => api, unmount() { if (!live) return; live = false; act(() => root.unmount()); container.remove(); } }; }',
    ].join("\n"), resolveDir: process.cwd(), sourcefile: "image-preview-fixture.tsx", loader: "tsx" },
    outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", jsx: "automatic", loader: { ".css": "empty" },
    plugins: [{ name: "exclude-unrelated-grammar-assets", setup(build) {
      // Images never request source tokens. Reuse this file's existing bounded bundle exclusion.
      build.onLoad({ filter: /\/message-code-highlighter\.ts$/ }, () => ({ loader: "ts", contents: "export async function highlightMessageCode() { return null; }" }));
    } }],
  });
  const { act, mount, mountTabs, createWorkspaceFilePreviewTabState, workspaceFilePreviewStateOwner, withWorkspaceFilePreviewImageZoom } = await import(pathToFileURL(output).href);
  const providerA = providerFor("original"), providerB = providerFor("replacement");
  const file = { kind: "file", path: "praxa-artifact:retained-image", name: "Original.png", mimeType: "image/png", modifiedAt: 1 };
  const mediaA = { kind: "image", dataUrl: "data:image/png;base64,b3JpZ2luYWw=" }, mediaB = { kind: "image", dataUrl: "data:image/png;base64,Y3VycmVudA==" };
  await act(async () => { mounted = mount({ provider: providerA, file }); });
  let { container } = mounted;
  const viewport = () => container.querySelector(".cw-file-image__viewport"), image = () => container.querySelector(".cw-file-image__canvas img");
  const trigger = () => container.querySelector(".cw-file-image__zoom-trigger");
  const amount = () => trigger()?.querySelector(".cw-file-image__zoom-value > span:last-child").textContent;
  const option = label => [...browser.document.querySelectorAll('[role="menuitemradio"]')].find(element => element.textContent === label);
  const openMenu = () => act(async () => trigger().click());
  const choose = async label => { await openMenu(); assert.ok(option(label), "The actual image menu contains " + label); await act(async () => option(label).click()); };
  const fitSelected = async expected => {
    await openMenu(); assert.equal(option("Zoom to fit").getAttribute("aria-checked"), String(expected));
    await act(async () => option("Zoom to fit").dispatchEvent(new browser.KeyboardEvent("keydown", { bubbles: true, key: "Escape" })));
    assert.ok(browser.document.activeElement === trigger(), "Escape returns focus to the actual header trigger");
  };
  let geometry;
  const prepareGeometry = (width, height) => {
    const root = viewport(), img = image(), captured = new Set();
    geometry = { width, height, root, img };
    let horizontal = 0, vertical = 0;
    const imageWidth = () => Number.parseFloat(img.style.width) || img.naturalWidth;
    const imageHeight = () => Number.parseFloat(img.style.height) || img.naturalHeight;
    const maxLeft = () => Math.max(0, imageWidth() + 16 - geometry.width), maxTop = () => Math.max(0, imageHeight() - geometry.height);
    Object.defineProperties(root, {
      clientWidth: { configurable: true, get: () => geometry.width }, clientHeight: { configurable: true, get: () => geometry.height },
      scrollLeft: { configurable: true, get: () => horizontal = Math.min(maxLeft(), Math.max(0, horizontal)), set: value => { horizontal = Math.min(maxLeft(), Math.max(0, value)); } },
      scrollTop: { configurable: true, get: () => vertical = Math.min(maxTop(), Math.max(0, vertical)), set: value => { vertical = Math.min(maxTop(), Math.max(0, value)); } },
    });
    // Fixed logical geometry exercises the production scroll/anchor handlers.
    // Real image decoding, CSS pixels, rounded clipping and device gestures are not tested.
    root.getBoundingClientRect = () => new browser.DOMRect(0, 0, geometry.width, geometry.height);
    img.getBoundingClientRect = () => new browser.DOMRect(Math.max(8, (geometry.width - imageWidth()) / 2) - root.scrollLeft, Math.max(0, (geometry.height - imageHeight()) / 2) - root.scrollTop, imageWidth(), imageHeight());
    img.setPointerCapture = id => { captured.add(id); captureActions.push(["set", id]); };
    img.hasPointerCapture = id => captured.has(id);
    img.releasePointerCapture = id => { captured.delete(id); captureActions.push(["release", id]); };
  };
  const resize = (width, height) => act(async () => {
    geometry.width = width; geometry.height = height;
    for (const observer of resizes) if (!observer.disconnected && observer.elements.has(geometry.root)) observer.callback([]);
  });
  const loadSize = (width, height) => act(async () => {
    Object.defineProperties(image(), { naturalWidth: { configurable: true, value: width }, naturalHeight: { configurable: true, value: height } });
    image().dispatchEvent(new browser.Event("load"));
  });
  const press = key => act(async () => { viewport().focus(); viewport().dispatchEvent(new browser.KeyboardEvent("keydown", { bubbles: true, key })); });
  const wheel = (deltaY, ctrlKey = true, point = { clientX: 100, clientY: 120 }) => {
    const event = new browser.WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY });
    // HappyDOM's WheelEvent extends UIEvent and omits real mouse modifiers/coordinates.
    Object.defineProperties(event, { ctrlKey: { value: ctrlKey }, clientX: { value: point.clientX }, clientY: { value: point.clientY } });
    return event;
  };
  const pointOnImage = point => { const bounds = image().getBoundingClientRect(); return { x: (point.clientX - bounds.left) / bounds.width, y: (point.clientY - bounds.top) / bounds.height, bounds: { left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height }, scroll: { left: viewport().scrollLeft, top: viewport().scrollTop } }; };
  const sameAnchor = (point, before) => { const after = pointOnImage(point); assert.ok(Math.abs(after.x - before.x) < 1e-8 && Math.abs(after.y - before.y) < 1e-8, `Zoom retains the actual image point under the gesture: ${JSON.stringify({ point, before, after })}`); };
  const pointer = (type, pointerId, values = {}) => new browser.PointerEvent(type, { bubbles: true, cancelable: true, pointerId, pointerType: "mouse", isPrimary: true, button: 0, clientX: 120, clientY: 140, ...values });
  const touch = (type, distance = 100) => {
    const first = { identifier: 1, target: image(), clientX: 250 - distance / 2, clientY: 200 }, second = { identifier: 2, target: image(), clientX: 250 + distance / 2, clientY: 200 };
    // Supply the real TouchList.item contract; HappyDOM defaults touches to a plain array.
    const touches = { 0: first, 1: second, length: type === "touchend" ? 0 : 2, item(index) { return this[index] ?? null; } };
    return new browser.TouchEvent(type, { bubbles: true, cancelable: true, touches });
  };

  assert.equal(reads.length, 1); assert.equal(reads[0].path, file.path);
  await act(async () => reads[0].request.resolve(mediaA));
  assert.equal(viewport().getAttribute("aria-busy"), "true"); assert.ok(trigger() === null, "Unreported dimensions cannot produce a fake zoom percentage");
  prepareGeometry(816, 400); await resize(816, 400); await loadSize(1600, 800);
  assert.equal(image().getAttribute("src"), mediaA.dataUrl); assert.equal(image().alt, file.name); assert.equal(amount(), "50%");
  assert.ok(trigger().closest(".cw-file-preview__actions"), "The real file header owns the dropdown");
  assert.equal(image().style.width, "800px"); assert.equal(image().style.height, "400px");
  await openMenu(); assert.deepEqual([...browser.document.querySelectorAll('[role="menuitemradio"]')].map(element => element.textContent), ["25%", "50%", "100%", "150%", "200%", "Zoom to fit"]);
  assert.equal(option("Zoom to fit").getAttribute("aria-checked"), "true"); await act(async () => option("100%").click());
  assert.equal(amount(), "100%"); assert.equal(image().style.width, "1600px"); assert.equal(image().style.height, "800px");
  await resize(416, 200); assert.equal(amount(), "100%"); assert.equal(image().style.width, "1600px", "Manual zoom uses original dimensions after resize");
  await choose("Zoom to fit"); assert.equal(amount(), "25%"); assert.equal(image().style.width, "400px"); assert.equal(viewport().scrollLeft, 0); assert.equal(viewport().scrollTop, 0);
  await resize(816, 400); assert.equal(amount(), "50%"); await choose("50%");
  await resize(416, 200); assert.equal(amount(), "50%"); assert.equal(image().style.width, "800px", "Selecting the current fit percentage still enters absolute mode");
  await fitSelected(false); await press("0"); assert.equal(amount(), "25%"); await press("+"); assert.equal(amount(), "33%"); await press("-"); await fitSelected(true);
  await resize(816, 400); await choose("100%");
  const ordinary = wheel(-20, false); await act(async () => viewport().dispatchEvent(ordinary)); assert.equal(ordinary.defaultPrevented, false); assert.equal(amount(), "100%");
  const point = { clientX: 100, clientY: 120 }, beforeWheel = pointOnImage(point), zoomIn = wheel(-20, true, point);
  await act(async () => viewport().dispatchEvent(zoomIn)); assert.equal(zoomIn.defaultPrevented, true); assert.equal(amount(), "122%"); sameAnchor(point, beforeWheel);
  const beforeMax = pointOnImage(point); await act(async () => viewport().dispatchEvent(wheel(-100000, true, point))); assert.equal(amount(), "400%"); sameAnchor(point, beforeMax);
  await act(async () => viewport().dispatchEvent(wheel(1000))); assert.equal(amount(), "10%"); assert.equal(image().style.width, "160px"); assert.equal(viewport().scrollLeft, 0); assert.equal(viewport().scrollTop, 0); await fitSelected(false);

  await choose("200%");
  const panStart = { left: viewport().scrollLeft, top: viewport().scrollTop };
  await act(async () => image().dispatchEvent(pointer("pointerdown", 1))); assert.equal(image().hasPointerCapture(1), true);
  await act(async () => { image().dispatchEvent(pointer("pointerdown", 2)); image().dispatchEvent(pointer("pointerdown", 3, { isPrimary: false })); image().dispatchEvent(pointer("pointerdown", 4, { button: 2 })); });
  assert.deepEqual(captureActions, [["set", 1]], "Overlapping, secondary and non-primary pointers cannot replace the active pan");
  await act(async () => { image().dispatchEvent(pointer("pointerup", 2)); image().dispatchEvent(pointer("pointercancel", 2)); image().dispatchEvent(pointer("pointermove", 1, { clientX: 80, clientY: 120 })); });
  assert.equal(image().hasPointerCapture(1), true); assert.equal(viewport().scrollLeft, panStart.left + 40); assert.equal(viewport().scrollTop, panStart.top + 20);
  const panned = { left: viewport().scrollLeft, top: viewport().scrollTop };
  await act(async () => { image().dispatchEvent(pointer("pointercancel", 1)); image().dispatchEvent(pointer("pointermove", 1, { clientX: 0, clientY: 0 })); });
  assert.equal(image().hasPointerCapture(1), false); assert.equal(viewport().scrollLeft, panned.left); assert.equal(viewport().scrollTop, panned.top);
  await act(async () => { image().dispatchEvent(pointer("pointerdown", 5)); image().dispatchEvent(pointer("lostpointercapture", 5)); image().dispatchEvent(pointer("pointermove", 5, { clientX: 0, clientY: 0 })); });
  assert.equal(image().hasPointerCapture(5), false); assert.equal(viewport().scrollLeft, panned.left);
  await choose("100%"); const midpoint = { clientX: 250, clientY: 200 }, beforePinch = pointOnImage(midpoint), startTouch = touch("touchstart"), moveTouch = touch("touchmove", 160);
  await act(async () => viewport().dispatchEvent(startTouch)); await act(async () => viewport().dispatchEvent(moveTouch));
  assert.equal(startTouch.defaultPrevented, true); assert.equal(moveTouch.defaultPrevented, true); assert.equal(amount(), "160%"); sameAnchor(midpoint, beforePinch);
  await act(async () => { viewport().dispatchEvent(touch("touchend")); viewport().dispatchEvent(touch("touchmove", 200)); }); assert.equal(amount(), "160%", "An ended pinch cannot keep changing zoom");

  const oldViewport = viewport(), oldImage = image(), oldObserver = resizes.find(observer => observer.elements.has(oldViewport));
  const replacementFile = { ...file, name: "Revision.png", modifiedAt: 2 };
  await act(async () => mounted.render({ provider: providerA, file: replacementFile }));
  assert.equal(reads.length, 2); assert.ok(viewport() === null); assert.ok(trigger() === null); assert.equal(oldObserver.disconnected, true, "Metadata replacement releases the media leaf before the new read");
  await act(async () => mounted.render({ provider: providerB, file: replacementFile })); assert.equal(reads.length, 3);
  await act(async () => { oldObserver.callback([]); oldImage.dispatchEvent(new browser.Event("load")); reads[1].request.resolve(mediaA); });
  assert.ok(image() === null, "A removed same-path reader cannot paint its payload");
  const staleWheel = wheel(-20); await act(async () => oldViewport.dispatchEvent(staleWheel)); assert.equal(staleWheel.defaultPrevented, false, "The removed viewport owns no wheel listener");
  await act(async () => reads[2].request.resolve(mediaB)); prepareGeometry(816, 400); await resize(816, 400); await loadSize(800, 400);
  assert.equal(image().getAttribute("src"), mediaB.dataUrl); assert.equal(image().alt, replacementFile.name); assert.equal(amount(), "100%"); await fitSelected(true);
  await resize(1616, 1000); assert.equal(amount(), "100%"); assert.equal(image().style.width, "800px", "Fit never enlarges a smaller original image");
  const currentObserver = resizes.find(observer => !observer.disconnected && observer.elements.has(viewport()));
  await act(async () => image().dispatchEvent(new browser.Event("error")));
  assert.match(container.textContent, /Couldn’t display this media file/); assert.ok(trigger() === null); assert.equal(currentObserver.disconnected, true);
  const retry = [...container.querySelectorAll("button")].find(button => button.textContent === "Try again"); assert.ok(retry);
  await act(async () => retry.click()); assert.equal(reads.length, 4); assert.match(container.textContent, /Loading file/);
  await act(async () => mounted.unmount()); await act(async () => reads[3].request.resolve(mediaB));

  // Use the real tab owner helpers around the real preview; zoom never owns a media read.
  let tabA = { id: "image-tab-a", file, filePreviewState: createWorkspaceFilePreviewTabState() };
  let tabB = { id: "image-tab-b", file, filePreviewState: createWorkspaceFilePreviewTabState() };
  tabA = withWorkspaceFilePreviewImageZoom(tabA, workspaceFilePreviewStateOwner(tabA), file, 200);
  tabB = withWorkspaceFilePreviewImageZoom(tabB, workspaceFilePreviewStateOwner(tabB), file, 150);
  await act(async () => { mounted = mountTabs([tabA, tabB], tabA.id, providerB); }); container = mounted.container;
  const settleControlledImage = async () => {
    await act(async () => reads.at(-1).request.resolve(mediaB));
    assert.ok(trigger() === null, "A restored percentage waits for actual image dimensions");
    prepareGeometry(816, 400); await resize(816, 400); await loadSize(1600, 800);
  };
  await settleControlledImage();
  assert.equal(amount(), "200%"); assert.equal(image().style.width, "3200px");
  assert.equal(viewport().scrollLeft, 1200); assert.equal(viewport().scrollTop, 600, "Restored overflowing manual zoom centers once");
  assert.equal(mounted.choices.length, 0, "Restoration does not rewrite the tab preference");
  const controlledReads = reads.length;
  await choose("100%");
  const controlledPoint = { clientX: 100, clientY: 120 }, beforeControlledWheel = pointOnImage(controlledPoint);
  await act(async () => { viewport().dispatchEvent(wheel(-20, true, controlledPoint)); viewport().dispatchEvent(wheel(-20, true, controlledPoint)); });
  assert.equal(amount(), "149%"); sameAnchor(controlledPoint, beforeControlledWheel);
  assert.deepEqual(mounted.choices.slice(-2).map(value => value.percent), [122, 149], "Controlled gestures accumulate before the parent render");
  assert.equal(mounted.current().tabs[0].filePreviewState.manualZoomPercent, 149);
  await choose("100%"); const beforeControlledPinch = pointOnImage(midpoint);
  await act(async () => viewport().dispatchEvent(touch("touchstart")));
  await act(async () => viewport().dispatchEvent(touch("touchmove", 160))); assert.equal(amount(), "160%"); sameAnchor(midpoint, beforeControlledPinch);
  await act(async () => viewport().dispatchEvent(touch("touchmove", 200))); assert.equal(amount(), "200%"); sameAnchor(midpoint, beforeControlledPinch);
  assert.deepEqual(mounted.choices.slice(-2).map(value => value.percent), [160, 200], "A single pinch survives changed parent callbacks across commits");
  await act(async () => viewport().dispatchEvent(touch("touchend")));
  await choose("Zoom to fit"); assert.equal(mounted.current().tabs[0].filePreviewState.manualZoomPercent, null); await fitSelected(true);
  assert.equal(reads.length, controlledReads, "Zoom choices keep the identical media reader and read owner");
  await act(async () => mounted.current().select(tabB.id)); await settleControlledImage();
  assert.equal(amount(), "150%"); assert.equal(mounted.current().tabs[0].filePreviewState.manualZoomPercent, null, "Another tab retains its independent fit preference");
  const beforeReloadChoices = mounted.choices.length;
  await act(async () => image().dispatchEvent(new browser.Event("error")));
  const controlledRetry = [...container.querySelectorAll("button")].find(button => button.textContent === "Try again"); assert.ok(controlledRetry);
  await act(async () => controlledRetry.click()); await settleControlledImage();
  assert.equal(amount(), "150%"); assert.equal(mounted.choices.length, beforeReloadChoices, "Reload restores the saved choice without emitting a new one");
  await act(async () => mounted.current().select(tabA.id)); await settleControlledImage(); assert.equal(amount(), "50%"); await fitSelected(true);
  await choose("50%"); await resize(416, 200); assert.equal(amount(), "50%"); await fitSelected(false);

  const staleTabChoice = mounted.current().change, obsoleteViewport = viewport(), beforeReplaceChoices = mounted.choices.length;
  let replacementTab = { id: tabA.id, file: replacementFile, filePreviewState: createWorkspaceFilePreviewTabState() };
  replacementTab = withWorkspaceFilePreviewImageZoom(replacementTab, workspaceFilePreviewStateOwner(replacementTab), replacementFile, 200);
  await act(async () => mounted.current().replace(replacementTab));
  await act(async () => obsoleteViewport.dispatchEvent(wheel(-20)));
  assert.equal(mounted.choices.length, beforeReplaceChoices, "A removed file view cannot send a new tab preference");
  await act(async () => staleTabChoice(175));
  assert.ok(mounted.current().tabs[0] === replacementTab, "A same-id replacement rejects the prior tab owner and file callback");
  await settleControlledImage(); assert.equal(amount(), "200%"); assert.equal(image().alt, replacementFile.name);
  const retainedTabB = mounted.current().tabs[1];
  await act(async () => mounted.current().remove(tabA.id)); await act(async () => staleTabChoice(100));
  assert.equal(mounted.current().tabs.length, 1); assert.ok(mounted.current().tabs[0] === retainedTabB, "A removed tab callback cannot modify the retained tab");
  await act(async () => mounted.current().select(tabB.id)); await settleControlledImage();
  const obsoleteProviderViewport = viewport(), beforeProviderChoices = mounted.choices.length;
  await act(async () => mounted.current().provider(providerA)); await act(async () => obsoleteProviderViewport.dispatchEvent(wheel(-20)));
  assert.equal(mounted.choices.length, beforeProviderChoices, "A replaced media provider releases its preference-producing gestures");
  await settleControlledImage(); assert.equal(amount(), "150%");
  await act(async () => mounted.unmount());
  for (const read of reads) assert.equal(read.path, file.path, "Only the exact retained file is resolved");
});
