import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, test } from "node:test";
import { build } from "esbuild";

const directory = await mkdtemp(path.join(os.tmpdir(), "praxa-composer-paste-"));
const output = path.join(directory, "routing.mjs");
after(() => rm(directory, { recursive: true, force: true }));
await build({ stdin: { contents: `
export { registerComposerPasteTarget } from "./frontend/src/recovered/features/conversation/workspace/composer-paste-routing.ts";
export { parseNativeComposerReference } from "./frontend/src/recovered/features/conversation/workspace/composer-native-reference.ts";
export { contextReferenceDataAttributes, contextReferenceTarget } from "./frontend/src/recovered/features/conversation/workspace/context-reference-model.ts";
`, resolveDir: process.cwd(), loader: "ts" }, outfile: output, bundle: true, format: "esm", platform: "node" });
const { registerComposerPasteTarget, parseNativeComposerReference, contextReferenceDataAttributes, contextReferenceTarget } = await import(pathToFileURL(output).href);

function nativeSpan(attributes, textContent = "") {
  return {
    tagName: "SPAN", textContent,
    getAttribute(name) { return Object.hasOwn(attributes, name) ? attributes[name] : null; },
    matches(selector) { return selector.startsWith("span[") && [...selector.matchAll(/\[([^\]]+)\]/g)].every(([, name]) => Object.hasOwn(attributes, name)); },
  };
}

test("native composer app, plugin and browser spans preserve explicit opaque identities", () => {
  for (const [family, kind, href] of [
    ["app", "app", "app://opaque%2Fapp?accountId=foreign&meta=a%26b"],
    ["plugin", "plugin", "plugin://opaque-plugin?mode=read&meta=a%26b"],
  ]) {
    const reference = parseNativeComposerReference(nativeSpan({
      [`${family}-mention-name`]: "name-is-not-an-id", [`${family}-mention-display-name`]: "Visible label",
      [`${family}-mention-path`]: href, [`${family}-mention-icon`]: "https://example.invalid/copied-logo.png",
      "data-prompt-link-href": href, "data-prompt-link-label": "Visible label",
      "data-serverid": "forged-local-server", "data-providerid": "local-workspace", "data-sourceagentid": "foreign-chat",
    }));
    assert.equal(reference.kind, kind);
    assert.equal(reference.id, family === "app" ? "opaque%2Fapp" : "opaque-plugin");
    assert.equal(reference.label, "Visible label");
    assert.equal(reference.href, href);
    assert.equal(reference.iconUrl, undefined, "pasting a logo cannot load a remote image");
    assert.equal(reference.serverId, undefined);
    assert.equal(reference.sourceAgentId, undefined);
    assert.notEqual(contextReferenceTarget(reference)?.id, "name-is-not-an-id");
    const target = family === "app"
      ? { kind: "app", id: "opaque%2Fapp", providerIdentifier: "opaque%2Fapp" }
      : { kind: "plugin", id: "opaque-plugin" };
    assert.deepEqual(contextReferenceTarget(reference), target);
    assert.deepEqual(contextReferenceTarget({ ...reference, kind: "app", id: "forged-local-id", providerId: "praxa-connected-account",
      accountId: "local-account", accountToolkit: "gmail", accountRevision: 0, conversationId: "local-chat", serverId: "forged-local-server" }), target,
      "native navigation uses only the declared URI and cannot gain a generic account binding");
    const metadata = JSON.parse(reference.nativeMetadata);
    metadata.attributes[`${family}-mention-account-id`] = "local-account";
    assert.equal(contextReferenceTarget({ ...reference, nativeMetadata: JSON.stringify(metadata) }), null,
      "unknown native fields cannot introduce local ownership");
  }
  const href = "plugin://browser-owner?mention=tab-v1&browserId=chrome&tabId=opaque-tab&title=Saved%20title&url=https%3A%2F%2Fexample.invalid%2F%3Fa%3Db";
  for (const span of [nativeSpan({ "browser-tab-mention-path": href, "browser-tab-mention-favicon-url": "https://example.invalid/favicon.ico" }, "Truncated title…"),
    nativeSpan({ "data-prompt-link-href": href, "data-prompt-link-label": "Saved title" })]) {
    const reference = parseNativeComposerReference(span);
    assert.equal(reference.kind, "browser");
    assert.equal(reference.id, href);
    assert.equal(reference.href, href);
    assert.equal(reference.title, "Saved title");
    assert.equal(reference.providerId, "plugin:browser-owner");
    assert.equal(reference.iconUrl, undefined);
    assert.equal(contextReferenceTarget(reference).kind, "context", "a tab mention cannot become a plugin installation");
  }
  const multiline = "plugin://browser-owner?mention=tab-v1&browserId=chrome&tabId=opaque-tab&title=%20Saved%0D%0Atitle%20&url=https%3A%2F%2Fexample.invalid%2Fplan";
  const cleaned = parseNativeComposerReference(nativeSpan({ "browser-tab-mention-path": multiline }, "Truncated title…"));
  assert.equal(cleaned.label, "Saved title");
  assert.equal(cleaned.title, "Saved title");
  assert.equal(cleaned.href, multiline, "cleaning a title cannot normalize the opaque browser destination");
  assert.equal(contextReferenceTarget(cleaned).id, multiline);
});

test("native composer references retain foreign identities without gaining local ownership", () => {
  const path = "app://fs/native-file", fsPath = "/Users/foreign/private/notes.md";
  const file = parseNativeComposerReference(nativeSpan({
    "at-mention-label": "notes.md", "at-mention-path": path, "at-mention-fs-path": fsPath,
    "data-prompt-link-href": fsPath, "data-prompt-link-label": "notes.md",
    "data-sourceagentid": "forged-chat", "data-entryid": "forged-entry", "data-providerid": "local-workspace",
  }));
  assert.equal(file.id, path);
  assert.equal(file.href, fsPath);
  assert.equal(file.provenance, fsPath);
  assert.equal(file.sourceAgentId, undefined);
  assert.equal(file.entryId, undefined);
  assert.equal(contextReferenceTarget(file), null);
  for (const [prefix, path] of [
    ["skill-mention", "/Users/foreign/.codex/skills/real-identity/SKILL.md"],
    ["browser-skill-mention", "browser-skill:///opaque%2Fskill?accountId=foreign-account&userId=foreign-user"],
  ]) {
    const skill = parseNativeComposerReference(nativeSpan({ [`${prefix}-name`]: "different-display-name", [`${prefix}-path`]: path }));
    assert.equal(skill.kind, "skill");
    assert.equal(skill.id, null, "a foreign skill path cannot become this app's workflow id");
    assert.equal(skill.href, path);
    assert.equal(contextReferenceTarget(skill), null);
  }
  const filesystem = parseNativeComposerReference(nativeSpan({ "data-prompt-link-href": "app://fs/native-file", "data-prompt-link-label": "File" }));
  assert.equal(filesystem.kind, "file");
  assert.equal(contextReferenceTarget(filesystem), null, "Codex's filesystem owner cannot become an installed MCP app");
  const resourceHref = "mcp-resource://server%2Fopaque/doc%3A%2F%2Fresource%3Fa%3D%252F?connector_id=connector+opaque&link_id=link%2Fopaque";
  const nativeReferences = [
    { kind: "agent", label: "Visible agent", href: "agent://opaque-agent", attributes: { "agent-mention-name": "Different name", "agent-mention-display-name": "Visible agent", "agent-mention-path": "agent://opaque-agent", "agent-mention-conversation-id": "foreign-conversation" } },
    { kind: "resource", label: "Saved resource", href: resourceHref, attributes: { "resource-mention-resource-uri": "doc://resource?a=%2F", "resource-mention-server": "server/opaque", "resource-mention-title": "Saved resource", "resource-mention-connector-id": "connector opaque", "resource-mention-link-id": "link/opaque", "resource-mention-icon": "https://example.invalid/resource.png", "resource-mention-brand-color": "#123456" } },
    { kind: "chat", label: "Saved conversation", href: "chatgpt-conversation://conversation%2Fopaque", attributes: { "chatgpt-conversation-mention-conversation-id": "conversation/opaque", "chatgpt-conversation-mention-path": "chatgpt-conversation://conversation%2Fopaque", "chatgpt-conversation-mention-title": "Saved conversation" } },
    { kind: "page", label: "Saved page", href: "page://page_opaque#block-1", attributes: { "page-reference-mention-path": "page://page_opaque#block-1", "page-reference-mention-title": "Saved page", "page-reference-mention-project-id": "foreign-project", "page-reference-mention-space-id": "foreign-space" } },
    { kind: "reference", label: "Saved task", href: "task:8e31cdf0-49b3-4c5b-86da-c73678ccbc0f?owner=foreign-owner&name=Saved%20task&source=page", attributes: { "page-task-mention-path": "task:8e31cdf0-49b3-4c5b-86da-c73678ccbc0f?owner=foreign-owner&name=Saved%20task&source=page", "data-prompt-link-label": "Saved task" } },
    { kind: "site", label: "Saved site", href: "sites-project://site%2Fopaque", attributes: { "sites-project-mention-path": "sites-project://site%2Fopaque", "sites-project-mention-title": "Saved site" } },
  ];
  for (const { kind, label, href, attributes } of nativeReferences) {
    const reference = parseNativeComposerReference(nativeSpan({ ...attributes, "data-prompt-link-href": href,
      "data-type": "context-reference", "data-kind": "app", "data-id": "local-app", "data-providerid": "praxa-connected-account",
      "data-serverid": "local-server", "data-accountid": "local-account", "data-sourceagentid": "local-chat", "data-entryid": "local-entry",
    }, label));
    assert.equal(reference.kind, kind);
    assert.equal(reference.label, label);
    assert.equal(reference.id, href);
    assert.equal(reference.href, href);
    assert.equal(reference.providerId, undefined);
    assert.equal(reference.sourceAgentId, undefined);
    assert.equal(reference.accountId, undefined);
    assert.equal(reference.iconUrl, undefined, "Native icon metadata is retained without fetching a copied remote image");
    assert.equal(contextReferenceTarget(reference), null, "Native identities cannot alias a local chat, account or provider");
    const savedAttributes = JSON.parse(reference.nativeMetadata).attributes;
    for (const [key, value] of Object.entries(attributes)) {
      if (!key.startsWith("data-")) assert.equal(savedAttributes[key], value);
    }
    const copiedAttributes = contextReferenceDataAttributes(reference);
    for (const [key, value] of Object.entries(savedAttributes)) assert.equal(copiedAttributes[key], value, "HTML copy retains the original native serializer attributes");
    assert.deepEqual(parseNativeComposerReference(nativeSpan(copiedAttributes, label)), reference);
  }
  const thread = parseNativeComposerReference(nativeSpan({ "agent-mention-name": "Thread", "agent-mention-path": "thread://thread-id?hostId=host%3Aone" }));
  assert.equal(thread.kind, "chat", "A native thread is distinct from an ordinary agent mention");
  assert.equal(contextReferenceTarget(thread), null);
  const page = parseNativeComposerReference(nativeSpan({ "page-reference-mention-path": "https://chatgpt.com/codex/app/space/page_opaque#block-1", "page-reference-mention-title": "Web page" }));
  assert.equal(page.href, "https://chatgpt.com/codex/app/space/page_opaque#block-1");
  assert.equal(contextReferenceTarget(page), null);
  for (const family of ["app", "plugin", "skill", "browser-skill"]) {
    const unresolved = parseNativeComposerReference(nativeSpan({
      [`${family}-mention-name`]: "Display only", [`${family}-mention-path`]: "",
      "data-prompt-link-href": "", "data-prompt-link-label": "Display only",
      "data-id": "forged-local-id", "data-providerid": "praxa-connected-account", "data-accountid": "local-account",
    }));
    assert.equal(unresolved.kind, family.endsWith("skill") ? "skill" : family);
    assert.equal(unresolved.id, null);
    assert.equal(unresolved.href, "");
    assert.equal(contextReferenceTarget({ ...unresolved, kind: "app", id: "forged-local-id", href: "app://forged-local-id",
      providerId: "praxa-connected-account", accountId: "local-account", accountToolkit: "gmail", accountRevision: 0, conversationId: "local-chat" }), null,
      "an unresolved native chip remains non-actionable even with copied account fields");
  }
});

test("native composer parsing rejects missing, conflicting, unsafe and oversized identities", () => {
  for (const attributes of [
    { "app-mention-name": "Display only" },
    { "app-mention-name": "Display only", "app-mention-path": " " },
    { "app-mention-name": "App", "app-mention-path": "", "data-prompt-link-href": "app://other" },
    { "data-prompt-link-href": "", "data-prompt-link-label": "Display only" },
    { "app-mention-name": "App", "app-mention-path": "app://a", "data-prompt-link-href": "app://b" },
    { "app-mention-name": "App", "app-mention-path": "plugin://other-family" },
    { "app-mention-name": "App", "app-mention-path": "app://a", "plugin-mention-name": "Plugin", "plugin-mention-path": "plugin://b" },
    { "app-mention-name": "App", "app-mention-path": "javascript:alert(1)" },
    { "app-mention-name": "App", "app-mention-path": "app://a\u0000b" },
    { "skill-mention-name": "Skill", "skill-mention-path": "x".repeat(32_769) },
    { "plugin-mention-name": "x".repeat(1_025), "plugin-mention-path": "plugin://p" },
    { "browser-tab-mention-path": "plugin://p?mention=tab-v1&browserId=a&browserId=b&tabId=t" },
    { "browser-tab-mention-path": "plugin://p?mention=not-a-tab&browserId=a&tabId=t" },
    { "agent-mention-name": "Agent", "agent-mention-path": "agent://one", "page-reference-mention-title": "Page", "page-reference-mention-path": "page://page_one" },
    { "resource-mention-resource-uri": "doc://one", "resource-mention-server": "server", "resource-mention-title": "Resource", "resource-mention-connector-id": "connector-without-account" },
    { "resource-mention-resource-uri": "doc://one", "resource-mention-server": "server", "resource-mention-title": "Resource", "data-prompt-link-href": "mcp-resource://server/other" },
    { "chatgpt-conversation-mention-conversation-id": "conversation", "chatgpt-conversation-mention-title": "Chat", "chatgpt-conversation-mention-path": "javascript:alert(1)" },
    { "page-reference-mention-path": "space://space_one#invalid-block", "page-reference-mention-title": "Space" },
    { "page-reference-mention-path": "https://example.invalid/space/page_one", "page-reference-mention-title": "Page" },
    { "page-reference-mention-path": "page://page_one", "page-reference-mention-title": "Page", "page-reference-mention-project-id": "x".repeat(32_769) },
    { "sites-project-mention-path": "sites-project://one", "sites-project-mention-title": "x".repeat(1_025) },
    { "page-task-mention-path": "task://foreign-host/id?owner=owner", "data-prompt-link-label": "Task" },
    { "page-task-mention-path": "task:8e31cdf0-49b3-4c5b-86da-c73678ccbc0f", "data-prompt-link-label": "Task" },
    { "page-task-mention-path": "task:opaque-id?owner=owner", "data-prompt-link-label": "Task" },
    { "page-task-mention-path": "task:8e31cdf0-49b3-4c5b-86da-c73678ccbc0f?owner=owner&thread=opaque-id", "data-prompt-link-label": "Task" },
    { "page-task-mention-path": "task:8e31cdf0-49b3-4c5b-86da-c73678ccbc0f?owner=owner&orbit=", "data-prompt-link-label": "Task" },
  ]) assert.equal(parseNativeComposerReference(nativeSpan(attributes)), null);
  const taskPath = "task:8e31cdf0-49b3-4c5b-86da-c73678ccbc0f?owner=owner&thread=00000000-0000-0000-0000-000000000000&orbit=ffffffff-ffff-ffff-ffff-ffffffffffff";
  assert.equal(parseNativeComposerReference(nativeSpan({ "page-task-mention-path": taskPath, "data-prompt-link-label": "Task" }))?.href, taskPath);
});

class Surface extends EventTarget {
  constructor(document) { super(); this.ownerDocument = document; this.isConnected = true; this.isContentEditable = false; this.hidden = false; this.dataset = {}; this.pastes = []; }
  closest() { return this.hidden ? this : null; }
  matches() { return this.isInput === true; }
  contains(element) { return element === this; }
  getClientRects() { return this.hidden ? [] : [{}]; }
  focus() { this.ownerDocument.activeElement = this; this.dispatchEvent(new Event("focusin")); }
  dispatchEvent(event) { if (event.type === "paste") this.pastes.push(event); return super.dispatchEvent(event); }
}

function fixture() {
  const listeners = new Map();
  const document = {
    defaultView: { HTMLElement: Surface, Event }, activeElement: null, overlays: [],
    addEventListener(type, listener) { const entries = listeners.get(type) ?? new Set(); entries.add(listener); listeners.set(type, entries); },
    removeEventListener(type, listener) { listeners.get(type)?.delete(listener); },
    querySelectorAll() { return this.overlays; },
  };
  const main = new Surface(document), side = new Surface(document), outside = new Surface(document);
  const register = (element, isPrimary = false) => registerComposerPasteTarget({ element, isPrimary, focus: () => element.focus() });
  const send = (type, values = {}) => {
    const event = { type, defaultPrevented: false, clipboardData: { types: ["text/plain", "text/html", "Files"], items: [{ kind: "file", name: "example.png" }], getData: type => type === "text/html" ? '<a href="https://example.com/docs">the docs</a>' : "the docs" },
      composedPath: () => [document.activeElement ?? outside], preventDefault() { this.defaultPrevented = true; }, ...values };
    for (const listener of listeners.get(type) ?? []) listener(event);
    return event;
  };
  return { document, main, side, outside, register, send, listeners };
}

test("outside paste routes the entire original clipboard to the last focused side composer", () => {
  const f = fixture(), removeMain = f.register(f.main, true), removeSide = f.register(f.side);
  f.main.focus(); f.side.focus(); f.document.activeElement = f.outside;
  const original = f.send("paste");
  assert.equal(original.defaultPrevented, true);
  assert.equal(f.main.pastes.length, 0);
  assert.equal(f.side.pastes.length, 1);
  const forwarded = f.side.pastes[0];
  assert.equal(forwarded.clipboardData, original.clipboardData);
  assert.equal(forwarded.clipboardData.getData("text/html"), '<a href="https://example.com/docs">the docs</a>');
  assert.equal(forwarded.bubbles && forwarded.cancelable && forwarded.composed, true);
  assert.equal(forwarded.defaultPrevented, false);
  removeSide(); removeMain();
});

test("hidden, removed and replaced composer owners cannot receive a later paste", () => {
  const f = fixture(), removeMain = f.register(f.main, true), removeSide = f.register(f.side);
  f.side.focus(); f.document.activeElement = f.outside; f.side.hidden = true;
  f.send("paste");
  assert.equal(f.main.pastes.length, 1);
  assert.equal(f.side.pastes.length, 0);
  f.side.hidden = false; f.side.focus(); f.document.activeElement = f.outside; removeSide();
  f.send("paste");
  assert.equal(f.main.pastes.length, 2);
  const replaceMain = f.register(f.main, true);
  removeMain(); f.document.activeElement = f.outside;
  f.send("paste");
  assert.equal(f.main.pastes.length, 3);
  f.main.isConnected = false; f.document.activeElement = f.outside;
  assert.equal(f.send("paste").defaultPrevented, false);
  replaceMain();
  assert.equal(f.listeners.get("paste").size, 0);
  assert.equal(f.listeners.get("keydown").size, 0);
});

test("editing controls, visible overlays and IME retain their own paste and shortcut handling", () => {
  const f = fixture(), removeMain = f.register(f.main, true);
  f.outside.isInput = true; f.document.activeElement = f.outside;
  assert.equal(f.send("paste").defaultPrevented, false);
  f.outside.isInput = false;
  const overlay = new Surface(f.document); f.document.overlays = [overlay];
  assert.equal(f.send("paste").defaultPrevented, false);
  overlay.hidden = true;
  f.send("keydown", { key: "v", metaKey: true, ctrlKey: false, altKey: false, isComposing: true });
  assert.equal(f.document.activeElement, f.outside);
  f.send("keydown", { key: "v", metaKey: true, ctrlKey: false, altKey: false, isComposing: false });
  assert.equal(f.document.activeElement, f.main);
  f.main.isContentEditable = true;
  assert.equal(f.send("paste").defaultPrevented, false);
  assert.equal(f.main.pastes.length, 0);
  removeMain();
});
