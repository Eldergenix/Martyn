import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { build } from "esbuild";
import { Window } from "happy-dom";
import { MessageChannel } from "node:worker_threads";

let temporary, createPraxaConnections, readPraxaSelectedAccountId, isCoordinatorMethod, isCoordinatorMainMethod, act, createElement, createRoot, PraxaConnectionsPanel, browser;
const globals = new Map(), channels = [];
before(async () => {
  temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-connections-"));
  const outfile = path.join(temporary, "connections.mjs");
  await build({ stdin: { contents: `
    export { createPraxaConnections } from "./source/node-agent-coordinator/praxa-connections.ts";
    export { readPraxaSelectedAccountId } from "./source/node-agent-coordinator/praxa-selected-account.ts";
    export { isCoordinatorMethod } from "./source/shared/rpc/coordinator.ts";
    export { isCoordinatorMainMethod } from "./source/shared/rpc/coordinator-main.ts";
    export { act, createElement } from "react";
    export { createRoot } from "react-dom/client";
    export { PraxaConnectionsPanel } from "./frontend/src/production/codex-workspace/PraxaConnectionsPanel.tsx";
  `, resolveDir: process.cwd(), loader: "ts" }, outfile, bundle: true, format: "esm", platform: "node", target: "node22", logLevel: "silent",
    jsx: "automatic", loader: { ".css": "empty", ".png": "dataurl", ".svg": "dataurl", ".webp": "dataurl" } });
  browser = new Window({ url: "https://connections.test", settings: { disableCSSFileLoading: true, disableJavaScriptFileLoading: true } });
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  for (const [name, value] of Object.entries({ window: browser, document: browser.document, navigator: browser.navigator,
    Node: browser.Node, HTMLElement: browser.HTMLElement, Element: browser.Element, MessageChannel: TestMessageChannel,
    IS_REACT_ACT_ENVIRONMENT: true })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  ({ createPraxaConnections, readPraxaSelectedAccountId, isCoordinatorMethod, isCoordinatorMainMethod, act, createElement, createRoot, PraxaConnectionsPanel } = await import(pathToFileURL(outfile).href));
});
after(async () => {
  await browser?.happyDOM.close();
  for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
  for (const [name, descriptor] of globals) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name]; }
  await rm(temporary, { recursive: true, force: true });
});

test("connected-account chip readers retain exact identity without selecting or substituting accounts", async () => {
  const host = browser.document.createElement("div"); browser.document.body.append(host);
  const root = createRoot(host), reads = [];
  const client = {
    call(method, args, options) { const pending = Promise.withResolvers(); reads.push({ method, args, signal: options.signal, ...pending }); return pending.promise; },
    subscribeTransport() { return () => {}; },
  };
  const reference = { conversationId: "original-chat", accountId: "work-inbox", toolkit: "gmail", revision: 0 };
  const original = JSON.stringify(reference);
  const account = (id, label, extra = {}) => ({ id, label, toolkit: "gmail", revision: 0, status: "connected",
    scopeState: "known", grantedScopes: ["mail.read"], verifiedAt: null, ...extra });
  const snapshot = (conversationId, accounts, selectedByToolkit = {}) => ({ conversationId,
    inventory: { availability: "known", accounts, selectedByToolkit },
    catalog: { availability: "known", toolkits: [{ slug: "gmail", name: "Gmail", authAvailable: true, permittedActions: ["read"] }] } });
  const render = async (next = reference) => {
    await act(async () => root.render(createElement(PraxaConnectionsPanel, { client, agentId: next.conversationId,
      agentName: "Original chat", initialAccountReference: next, openExternal: async () => assert.fail("Viewing an account cannot start authorization") })));
    return reads.at(-1);
  };
  const answer = async (read, value) => { await act(async () => read.resolve(value)); };
  const click = async label => {
    const button = [...host.querySelectorAll("button")].find(value => value.textContent === label || value.getAttribute("aria-label") === label);
    assert.ok(button, label); await act(async () => button.click());
  };
  try {
    const initial = await render();
    assert.deepEqual(initial.args, { agentId: reference.conversationId });
    await answer(initial, snapshot(reference.conversationId, [account("personal-inbox", "Personal inbox"), account(reference.accountId, "Work inbox")],
      { gmail: { accountId: "personal-inbox", revision: 0 } }));
    assert.match(host.textContent, /Work inbox/); assert.doesNotMatch(host.textContent, /Personal inbox/);
    assert.match(host.textContent, /Not selected/); assert.match(host.textContent, /mail.read/);
    assert.equal(host.querySelector('[aria-label="Use Work inbox for this chat"]'), null);
    assert.deepEqual(reads.map(read => read.method), ["getPraxaConnections"], "opening details is read-only");
    await click("Manage accounts");
    assert.match(host.textContent, /Personal inbox/); assert.equal(reads.length, 1, "navigation does not save a selection");
    await click("Use Work inbox for this chat");
    assert.equal(reads.at(-1).method, "selectPraxaConnection");
    assert.deepEqual(reads.at(-1).args, { agentId: reference.conversationId, accountId: reference.accountId, revision: 0 });
    await answer(reads.at(-1), snapshot(reference.conversationId, [account(reference.accountId, "Work inbox")],
      { gmail: { accountId: reference.accountId, revision: 0 } }));
    assert.equal(JSON.stringify(reference), original);

    const changed = { ...reference, conversationId: "changed-chat" };
    await answer(await render(changed), snapshot(changed.conversationId, [account(reference.accountId, "Work inbox", { revision: 4, scopeState: "unknown", grantedScopes: [] })]));
    assert.match(host.textContent, /has changed since the reference was added/);
    assert.match(host.textContent, /Granted access couldn't be confirmed/);
    assert.equal(host.querySelector('[aria-label="Use Work inbox for this chat"]'), null);
    assert.equal(JSON.stringify(reference), original, "current metadata cannot rewrite the saved revision");

    const missing = { ...reference, conversationId: "missing-chat" };
    await answer(await render(missing), snapshot(missing.conversationId, [account("replacement", "Replacement inbox"),
      account(reference.accountId, "Same ID in another app", { toolkit: "googlecalendar" })]));
    assert.match(host.textContent, /saved account is no longer available/);
    assert.doesNotMatch(host.textContent, /Replacement inbox|Same ID in another app/, "a same-service or wrong-toolkit account cannot stand in for the chip");

    const wrongChat = { ...reference, conversationId: "expected-chat" };
    await answer(await render(wrongChat), snapshot("another-chat", [account(reference.accountId, "Foreign inbox")]));
    assert.match(host.textContent, /saved app belongs to a different chat/);
    assert.doesNotMatch(host.textContent, /Foreign inbox/);

    const retired = await render({ ...reference, conversationId: "retired-chat" });
    const current = await render({ ...reference, conversationId: "current-chat", accountId: "current-inbox" });
    assert.equal(retired.signal.aborted, true);
    await answer(retired, snapshot("retired-chat", [account(reference.accountId, "Retired inbox")]));
    assert.doesNotMatch(host.textContent, /Retired inbox/);
    await answer(current, snapshot("current-chat", [account("current-inbox", "Current inbox")]));
    assert.match(host.textContent, /Current inbox/);
    assert.equal(reads.filter(read => read.method !== "getPraxaConnections").length, 1, "only the explicit selection can mutate account state");
    assert.equal(JSON.stringify(reference), original);
  } finally { await act(async () => root.unmount()); host.remove(); }
});

function fixture() {
  const state = { current: true, selections: [], completions: [], queries: [],
    inventory: { availability: "known", accounts: [{ id: "gmail-one", toolkit: "gmail", label: "Test Gmail", revision: 3, status: "connected",
      grantedScopes: ["read"], scopeState: "known", verifiedAt: null }], selectedByToolkit: {} },
    authorize: async () => ({ requestId: "oauth-one", redirectUrl: "https://accounts.example/consent", expiresAt: new Date(Date.now() + 60_000).toISOString() }) };
  const module = createPraxaConnections({
    client: { connections: {
      list: async query => { state.queries.push(query); return structuredClone(state.inventory); },
      catalog: async () => ({ availability: "known", toolkits: [{ slug: "gmail", name: "Gmail", authAvailable: true, permittedActions: ["read"] }] }),
      refresh: async () => structuredClone(state.inventory), authorize: (...args) => state.authorize(...args),
      complete: async request => { state.completions.push(request); return { account: state.inventory.accounts[0] }; },
      select: async (id, input) => { state.selections.push({ id, ...input }); state.inventory.selectedByToolkit.gmail = { accountId: id, revision: input.revision }; return { selection: state.inventory.selectedByToolkit.gmail }; },
    } },
    resolveConversation: async id => {
      if (!id.startsWith("desktop-")) throw new Error("Unknown owned chat");
      return { conversationId: `canonical-${id}`, productId: "praxa-ios" };
    },
    assertCurrent: () => { if (!state.current) throw new Error("Account epoch changed"); },
  });
  const dispatch = (method, args = {}) => module.dispatch(method, { agentId: "desktop-general", ...args }, new AbortController().signal);
  return { state, module, dispatch };
}

function selectedAccountFixture() {
  const { state } = fixture();
  const client = { connections: { list: async query => {
    state.queries.push(query);
    return structuredClone(state.inventory);
  } } };
  const read = () => readPraxaSelectedAccountId({ client, address: { conversationId: "platform-chat" },
    assertCurrent: () => { if (!state.current) throw new Error("Account epoch changed"); } });
  return { state, read };
}

test("saved platform account selection is read afresh without selecting another account", async () => {
  const { state, read } = selectedAccountFixture();
  assert.equal(await read(), undefined);
  state.inventory.selectedByToolkit.gmail = { accountId: "gmail-one", revision: 3 };
  assert.equal(await read(), "gmail-one");
  state.inventory.selectedByToolkit = {};
  assert.equal(await read(), undefined, "a saved selection cannot survive its server revocation in a local cache");
  assert.deepEqual(state.queries, Array(3).fill({ conversationId: "platform-chat" }));
  assert.equal(state.selections.length, 0);
});

test("saved platform account selection rejects stale, unknown and ambiguous authority", async () => {
  const { state, read } = selectedAccountFixture();
  state.inventory.selectedByToolkit.gmail = { accountId: "gmail-one", revision: 2 };
  await assert.rejects(read(), /changed or is unavailable/);
  state.inventory.selectedByToolkit.gmail.revision = 3;
  state.inventory.accounts[0].status = "disconnected";
  await assert.rejects(read(), /changed or is unavailable/);
  state.inventory.accounts[0].status = "connected";
  state.inventory.availability = "unknown";
  await assert.rejects(read(), /changed or is unavailable/);
  state.inventory.availability = "known";
  state.inventory.accounts.push({ ...state.inventory.accounts[0], id: "calendar-one", toolkit: "googlecalendar" });
  state.inventory.selectedByToolkit.googlecalendar = { accountId: "calendar-one", revision: 3 };
  await assert.rejects(read(), /several apps/);
  state.current = false;
  await assert.rejects(read(), /Account epoch changed/);
});

test("general chat aliases select only an available canonical account and revision", async () => {
  const { state, dispatch } = fixture();
  const initial = await dispatch("getPraxaConnections");
  assert.equal(initial.value.conversationId, "canonical-desktop-general");
  assert.equal(state.selections.length, 0, "inventory does not implicitly choose an account");
  await assert.rejects(dispatch("selectPraxaConnection", { accountId: "foreign", revision: 3 }), /unavailable/);
  await assert.rejects(dispatch("selectPraxaConnection", { accountId: "gmail-one", revision: 2 }), /changed/);
  state.inventory.accounts[0].status = "expired";
  await assert.rejects(dispatch("selectPraxaConnection", { accountId: "gmail-one", revision: 3 }), /unavailable/);
  state.inventory.accounts[0].status = "connected"; state.inventory.availability = "unknown";
  await assert.rejects(dispatch("selectPraxaConnection", { accountId: "gmail-one", revision: 3 }), /unavailable/);
  assert.equal(state.selections.length, 0);
  state.inventory.availability = "known";
  const selected = await dispatch("selectPraxaConnection", { accountId: "gmail-one", revision: 3 });
  assert.deepEqual(state.selections, [{ id: "gmail-one", conversationId: "canonical-desktop-general", revision: 3 }]);
  assert.deepEqual(selected.value.inventory.selectedByToolkit.gmail, { accountId: "gmail-one", revision: 3 });
  assert.ok(state.queries.every(query => query.conversationId === "canonical-desktop-general"));
});

test("OAuth survives reopening in its owned chat and completion never silently selects an account", async () => {
  const { state, dispatch } = fixture();
  await dispatch("authorizePraxaConnection", { toolkit: "gmail" });
  const reopened = await dispatch("getPraxaConnections");
  assert.equal(reopened.value.pendingAuthorization.requestId, "oauth-one");
  await assert.rejects(dispatch("completePraxaConnection", { agentId: "desktop-other", requestId: "oauth-one" }), /another chat/);
  assert.equal(state.completions.length, 0);
  await dispatch("completePraxaConnection", { requestId: "oauth-one" });
  assert.equal((await dispatch("getPraxaConnections")).value.pendingAuthorization, undefined);
  assert.equal(state.selections.length, 0);
  await dispatch("authorizePraxaConnection", { toolkit: "gmail" });
  await dispatch("dismissPraxaConnection", { requestId: "oauth-one" });
  await assert.rejects(dispatch("completePraxaConnection", { requestId: "oauth-one" }), /expired/);
  assert.equal(state.completions.length, 1, "dismissal does not invoke the provider");
});

test("account changes and disposal cannot publish OAuth authority; private resolver stays off renderer RPC", async () => {
  const { state, module, dispatch } = fixture();
  const pending = Promise.withResolvers();
  state.authorize = () => pending.promise;
  const request = dispatch("authorizePraxaConnection", { toolkit: "gmail" });
  await new Promise(resolve => setImmediate(resolve));
  module.dispose();
  pending.resolve({ requestId: "stale", redirectUrl: "https://accounts.example/consent", expiresAt: new Date(Date.now() + 60_000).toISOString() });
  await assert.rejects(request, /closed/);
  assert.equal(state.selections.length, 0);
  assert.equal(isCoordinatorMethod("resolvePraxaConversationContext"), false);
  assert.equal(isCoordinatorMainMethod("resolvePraxaConversationContext"), true);
  const next = fixture(); next.state.current = false;
  await assert.rejects(next.dispatch("selectPraxaConnection", { accountId: "gmail-one", revision: 3 }), /epoch changed/);
  assert.equal(next.state.selections.length, 0);
});
