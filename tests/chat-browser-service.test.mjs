import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { Window } from "happy-dom";

let directory, createService;
const windows = [];
before(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "praxa-chat-browser-"));
  const output = path.join(directory, "service.mjs");
  await build({ entryPoints: ["source/electron-main/browser/chat-browser-service.ts"], outfile: output, bundle: true, format: "esm", platform: "node" });
  createService = (await import(pathToFileURL(output).href)).createChatBrowserService;
});
after(async () => { for (const window of windows) await window.happyDOM.close(); await rm(directory, { recursive: true, force: true }); });

function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
function partition(account) { return `persist:praxa-workspace-browser-${createHash("sha256").update(account).digest("hex")}`; }
function fixture({ url = "https://example.test/editor", approve, accountLookup, ownsAccountPartition } = {}) {
  // This evaluates only the bundled fixed controller and local fixture markup.
  const window = new Window({ url, settings: { enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true, navigation: { disableMainFrameNavigation: true, disableChildFrameNavigation: true, disableChildPageNavigation: true } } });
  windows.push(window);
  window.HTMLElement.prototype.getBoundingClientRect = function () { return { x: 20, y: 30, width: 120, height: 30, top: 30, left: 20, bottom: 60, right: 140 }; };
  window.document.title = "Test editor";
  window.document.body.innerHTML = "<main><h1>Example editor</h1><button id='save'>Publish</button><input id='subject' aria-label='Subject'><textarea id='body' aria-label='Body'></textarea></main>";
  const calls = [], approvals = [];
  let account = "account-a", visible = true, available = true, clicked = 0, clock = 1_000;
  window.document.getElementById("save").addEventListener("click", () => { clicked++; });
  class Guest extends EventEmitter {
    id = 7; destroyed = false; browserPartition = partition("account-a");
    isDestroyed() { return this.destroyed; }
    getURL() { return window.location.href; }
    getTitle() { return window.document.title; }
    getLastWebPreferences() { return { partition: this.browserPartition }; }
    async executeJavaScriptInIsolatedWorld(worldId, scripts, gesture) { calls.push(["script", worldId, gesture]); return window.eval(scripts[0].code); }
    async loadURL(next) { calls.push(["navigate", next]); this.emit("did-start-navigation", {}, next, false, true); window.happyDOM.setURL(next); this.emit("did-finish-load"); }
    goBack() { calls.push(["back"]); }
    goForward() { calls.push(["forward"]); }
    canGoBack() { return true; }
    canGoForward() { return true; }
    isLoadingMainFrame() { return false; }
    reload() { this.emit("did-start-navigation", {}, this.getURL(), false, true); calls.push(["reload"]); }
    sendInputEvent(event) { calls.push(["key", event.type, event.keyCode, window.document.activeElement?.id]); }
  }
  const guest = new Guest();
  const service = createService({ getAccountKey: async () => { if (accountLookup) await accountLookup(); return account; }, getGuest: id => id === guest.id ? guest : null,
    ownsGuest: target => visible && target === guest, ownsAccountPartition, isConversationAvailable: async id => available && id === "chat-a",
    approve: async (request, signal) => { approvals.push(request); return approve ? approve(request, signal) : true; }, now: () => clock });
  const register = () => service.register({ conversationId: "chat-a", browserId: "tab-a", guestId: 7 });
  return { service, register, guest, window, calls, approvals, get clicked() { return clicked; }, setAccount: value => { account = value; }, setVisible: value => { visible = value; }, setAvailable: value => { available = value; }, advance: value => { clock += value; } };
}
async function open(f) { const session = await f.register(); const args = { conversationId: session.conversationId, sessionId: session.sessionId }; return { session, args, snapshot: await f.service.readChatBrowser(args) }; }
function target(snapshot, name) { const item = snapshot.elements.find(element => element.selector.endsWith(`#${name}`)); assert.ok(item, `Missing ${name}`); return { snapshotId: snapshot.snapshotId, elementId: item.id }; }
function execute(f, args, action, toolCallId = "call-a") { return f.service.executeChatBrowserAction({ ...args, action, toolCallId, taskPrompt: "Make the requested edit in this visible browser." }); }

test("registration and every read are bound to the current account, conversation, and visible guest", async () => {
  const f = fixture(); const { session, args } = await open(f);
  await assert.rejects(f.service.readChatBrowser({ ...args, conversationId: "chat-b" }), /another conversation/);
  f.setAccount("account-b"); await assert.rejects(f.service.readChatBrowser(args), /account changed/);
  f.setAccount("account-a"); f.setVisible(false); await assert.rejects(f.service.readChatBrowser(args), /no longer visible/);
  f.setVisible(true); f.guest.browserPartition = partition("other-account"); await assert.rejects(f.service.readChatBrowser(args), /another account/);
  f.guest.browserPartition = partition("account-a"); f.setAvailable(false); await assert.rejects(f.service.readChatBrowser(args), /no longer available/);
  await f.service.unregister({ sessionId: session.sessionId }); f.setAvailable(true);
  await assert.rejects(f.service.readChatBrowser(args), /Activate the browser/);
  f.service.dispose();
});

test("the native account Session predicate is authoritative when partition preferences are absent", async () => {
  let allowed = true; const observed = [];
  const f = fixture({ ownsAccountPartition: (guest, expectedPartition) => {
    observed.push([guest.id, expectedPartition]); return allowed;
  } });
  f.guest.browserPartition = undefined;
  const { args } = await open(f);
  assert.ok(observed.length > 0);
  assert.ok(observed.every(([id, expected]) => id === 7 && expected === partition("account-a")));
  allowed = false;
  // Matching preference text cannot override a rejected native Session identity.
  f.guest.browserPartition = partition("account-a");
  await assert.rejects(f.service.readChatBrowser(args), /another account/);
  f.service.dispose();
});

test("page snapshots and selections omit field values and credentials without granting page IPC", async () => {
  const f = fixture({ url: "https://example.test/editor?access_token=private-url-token" });
  f.window.document.body.insertAdjacentHTML("beforeend", "<input type='password' id='password' value='secret-password'><input id='api_key' value='secret-key'><textarea id='secret-draft'>private textarea default</textarea><p data-private>private profile value</p><p>api_key=sk-abcdefghijklmnopqrst</p>");
  f.window.document.getElementById("subject").value = "private input value";
  const { snapshot } = await open(f); const json = JSON.stringify(snapshot);
  for (const value of ["secret-password", "secret-key", "private input value", "private textarea default", "private profile value", "sk-abcdefghijklmnopqrst", "private-url-token"]) assert.ok(!json.includes(value), value);
  assert.ok(snapshot.textContent.includes("Example editor"));
  assert.ok(!snapshot.elements.some(element => element.selector.endsWith("#password") || element.selector.endsWith("#api_key")));
  assert.ok(f.calls.filter(call => call[0] === "script").every(call => call[1] >= 1_000 && call[2] === false));
  assert.equal(f.window.sand, undefined); assert.equal(f.window.require, undefined);
  f.service.dispose();
});

test("selection intercepts page activation, keeps an original element identity, and Escape exits", async () => {
  const f = fixture(); const { session } = await open(f);
  await f.service.setSelectionMode({ sessionId: session.sessionId, enabled: true });
  const button = f.window.document.getElementById("save");
  button.dispatchEvent(new f.window.MouseEvent("click", { bubbles: true, cancelable: true, composed: true }));
  assert.equal(f.clicked, 0);
  const selection = await f.service.getSelection({ sessionId: session.sessionId });
  assert.equal(selection.text, "Publish"); assert.equal(selection.url, "https://example.test/editor"); assert.match(selection.elementId, /^e\d+$/);
  assert.equal((await f.service.getSelection({ sessionId: session.sessionId })).snapshotId, selection.snapshotId);
  f.window.dispatchEvent(new f.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  assert.deepEqual(await f.service.getSelectionMode({ sessionId: session.sessionId }), { enabled: false });
  assert.equal(await f.service.getSelection({ sessionId: session.sessionId }), null);
  button.click(); assert.equal(f.clicked, 1);
  f.service.dispose();
});

test("stale snapshots, changed targets, and detached nodes never reach approval or page input", async () => {
  const f = fixture(); const { args, snapshot } = await open(f);
  const original = target(snapshot, "save");
  f.window.document.getElementById("save").textContent = "Delete everything";
  await assert.rejects(execute(f, args, { type: "click", ...original }, "changed"), /element changed/);
  const refreshed = await f.service.readChatBrowser(args);
  await assert.rejects(execute(f, args, { type: "click", ...original }, "old-snapshot"), /snapshot is stale/);
  const detached = target(refreshed, "save"); f.window.document.getElementById("save").remove();
  await assert.rejects(execute(f, args, { type: "click", ...detached }, "detached"), /element changed/);
  const expiring = await f.service.readChatBrowser(args); f.advance(60_001);
  await assert.rejects(execute(f, args, { type: "fill", ...target(expiring, "subject"), value: "Draft" }, "expired"), /snapshot is stale/);
  assert.equal(f.approvals.length, 0); assert.equal(f.clicked, 0);
  f.service.dispose();
});

test("approval is action-bound and mapped DOM input returns a fresh snapshot", async () => {
  const f = fixture(); const { args, snapshot } = await open(f);
  const afterClick = await execute(f, args, { type: "click", ...target(snapshot, "save") }, "click");
  assert.equal(f.clicked, 1); assert.notEqual(afterClick.snapshotId, snapshot.snapshotId);
  const afterFill = await execute(f, args, { type: "fill", ...target(afterClick, "subject"), value: "Revised subject" }, "fill");
  assert.equal(f.window.document.getElementById("subject").value, "Revised subject");
  assert.ok(!JSON.stringify(afterFill).includes("Revised subject"));
  await execute(f, args, { type: "press", ...target(afterFill, "subject"), key: "Enter" }, "press");
  assert.deepEqual(f.calls.filter(call => call[0] === "key"), [["key", "keyDown", "Enter", "subject"], ["key", "keyUp", "Enter", "subject"]]);
  assert.equal(f.approvals.length, 2);
  assert.equal(f.approvals[0].action.type, "click"); assert.match(f.approvals[0].reason, /submit|purchase/);
  assert.equal(f.approvals[1].action.key, "Enter"); assert.equal(f.approvals[1].conversationId, "chat-a");
  await assert.rejects(execute(f, args, { type: "click", ...target(snapshot, "save") }, "click"), /already been used/);
  f.service.dispose();
});

test("routine text entry, searches, navigation keys and page controls execute without approval", async () => {
  const f = fixture({ approve: () => { throw new Error("Unexpected routine approval"); } });
  f.window.document.body.insertAdjacentHTML("beforeend", "<form role='search' action='/search' method='get'><input id='query' type='search' name='q' aria-label='Search'><button id='search'>Search</button></form><button id='tab' role='tab'>Overview</button><button id='menu' aria-haspopup='menu'>Options</button><button id='draft' type='button'>Save draft</button><a id='link' href='/docs'>Documentation</a>");
  const { args } = await open(f);
  for (const action of [
    { type: "fill", name: "subject", value: "Revised subject" },
    { type: "fill", name: "body", value: "Requested draft" },
    { type: "press", name: "subject", key: "Tab" },
    { type: "fill", name: "query", value: "Documentation" },
    { type: "press", name: "query", key: "Enter" },
    ...["search", "tab", "menu", "draft", "link"].map(name => ({ type: "click", name })),
  ]) {
    const snapshot = await f.service.readChatBrowser(args);
    const { name, ...input } = action;
    await execute(f, args, { ...input, ...target(snapshot, name) }, `routine-${name}-${action.type}`);
  }
  assert.equal(f.window.document.getElementById("body").value, "Requested draft");
  assert.equal(f.approvals.length, 0);
  assert.equal(f.calls.filter(call => call[0] === "key").length, 4);
  f.service.dispose();
});

test("submissions, sensitive fields, consequential controls and unknown effects still ask and honor denial", async () => {
  for (const [markup, name, input] of [
    ["<form action='/profile' method='post'><button id='continue'>Continue</button></form>", "continue", { type: "click" }],
    ["<button id='pay'>Pay now</button>", "pay", { type: "click" }],
    ["<label><input id='terms' type='checkbox'>I agree to the terms</label>", "terms", { type: "click" }],
    ["<input id='card' autocomplete='cc-number' aria-label='Card number'>", "card", { type: "fill", value: "4111 1111 1111 1111" }],
    ["<button id='mystery'>Proceed</button>", "mystery", { type: "click" }],
    ["<a id='encoded' href='/account/%64elete'>Settings</a>", "encoded", { type: "click" }],
  ]) {
    const f = fixture({ approve: () => false });
    f.window.document.body.insertAdjacentHTML("beforeend", markup);
    const { args, snapshot } = await open(f);
    await assert.rejects(execute(f, args, { ...input, ...target(snapshot, name) }, `denied-${name}`), /not approved/);
    assert.equal(f.approvals.length, 1); assert.ok(f.approvals[0].reason);
    assert.equal(f.calls.filter(call => call[0] === "key").length, 0);
    if (name === "terms") assert.equal(f.window.document.getElementById(name).checked, false);
    if (name === "card") assert.equal(f.window.document.getElementById(name).value, "");
    f.service.dispose();
  }
});

test("a selected child inherits its enclosing control's approval boundary", async () => {
  const f = fixture({ approve: () => false });
  f.window.document.body.insertAdjacentHTML("beforeend", "<button id='delete'>Delete account<span id='child'>Open</span></button>");
  const { args, session } = await open(f);
  await f.service.setSelectionMode({ sessionId: session.sessionId, enabled: true });
  f.window.document.getElementById("child").dispatchEvent(new f.window.MouseEvent("click", { bubbles: true, cancelable: true, composed: true }));
  const selection = await f.service.getSelection({ sessionId: session.sessionId });
  await assert.rejects(execute(f, args, { type: "click", snapshotId: selection.snapshotId, elementId: selection.elementId }, "child"), /not approved/);
  assert.equal(f.approvals.length, 1); f.service.dispose();
});

test("automatic actions recheck the target's form and effect before executing", async () => {
  const f = fixture();
  f.window.document.body.insertAdjacentHTML("beforeend", "<form id='search-form' role='search' action='/search'><button id='search-control'>Search</button></form>");
  const { args, snapshot } = await open(f);
  const run = f.guest.executeJavaScriptInIsolatedWorld.bind(f.guest); let changed = false;
  f.guest.executeJavaScriptInIsolatedWorld = async (world, scripts, gesture) => {
    const result = await run(world, scripts, gesture);
    if (!changed && scripts[0].code.includes('"operation":"validate"')) {
      changed = true;
      f.window.document.getElementById("search-form").action = "/payments";
    }
    return result;
  };
  await assert.rejects(execute(f, args, { type: "click", ...target(snapshot, "search-control") }, "effect-change"), /element changed/);
  assert.equal(f.approvals.length, 0); assert.equal(f.clicked, 0); f.service.dispose();
});

test("cancellation and closing settle pending approval promptly and prevent later replay", async () => {
  for (const close of [false, true]) {
    const gate = deferred(), started = deferred(); let approvalSignal;
    const f = fixture({ approve: (_request, signal) => { approvalSignal = signal; started.resolve(); return gate.promise; } });
    const { args, snapshot, session } = await open(f);
    const work = execute(f, args, { type: "click", ...target(snapshot, "save") }, "cancel-me");
    await started.promise;
    if (close) await f.service.unregister({ sessionId: session.sessionId });
    else f.service.cancelChatBrowserAction({ toolCallId: "cancel-me" });
    await assert.rejects(work, /cancelled|closed/); assert.equal(approvalSignal.aborted, true);
    gate.resolve(true); await Promise.resolve(); assert.equal(f.clicked, 0);
    if (!close) await assert.rejects(execute(f, args, { type: "click", ...target(snapshot, "save") }, "cancel-me"), /already been used/);
    f.service.dispose();
  }
});

test("navigation, account departure, hiding, and changed targets during approval prevent input", async () => {
  for (const change of ["navigate", "account", "hidden", "target"]) {
    const gate = deferred(), started = deferred();
    const f = fixture({ approve: () => { started.resolve(); return gate.promise; } });
    const { args, snapshot } = await open(f);
    const work = execute(f, args, { type: "click", ...target(snapshot, "save") }, change);
    await started.promise;
    if (change === "navigate") await f.guest.loadURL("https://example.test/another-page");
    else if (change === "account") f.setAccount("account-b");
    else if (change === "hidden") f.setVisible(false);
    else f.window.document.getElementById("save").textContent = "Delete account";
    gate.resolve(true); await assert.rejects(work, /navigated|account changed|no longer visible|element changed/);
    assert.equal(f.clicked, 0); f.service.dispose();
  }
});

test("cancelling during account lookup cannot admit a delayed browser action", async () => {
  const gate = deferred(); let block = false;
  const f = fixture({ accountLookup: () => block ? gate.promise : Promise.resolve() });
  const { args, snapshot } = await open(f); block = true;
  const work = execute(f, args, { type: "click", ...target(snapshot, "save") }, "cancel-before-admission");
  f.service.cancelChatBrowserAction({ toolCallId: "cancel-before-admission" });
  gate.resolve(); await assert.rejects(work, /already been used or cancelled/);
  assert.equal(f.approvals.length, 0); assert.equal(f.clicked, 0); f.service.dispose();
});

test("an account reset prevents A-to-B-to-A approval revival and allows a fresh session", async () => {
  const gate = deferred(), started = deferred(); let first = true;
  const f = fixture({ approve: () => {
    if (!first) return true;
    first = false; started.resolve(); return gate.promise;
  } });
  const { args, snapshot } = await open(f);
  const work = execute(f, args, { type: "click", ...target(snapshot, "save") }, "old-account-call");
  await started.promise;
  f.setAccount("account-b"); f.service.reset();
  await assert.rejects(work, /closed|account changed/);
  f.setAccount("account-a"); gate.resolve(true); await Promise.resolve();
  assert.equal(f.clicked, 0);
  await assert.rejects(f.service.readChatBrowser(args), /Activate the browser/);
  const fresh = await open(f);
  assert.notEqual(fresh.session.sessionId, args.sessionId);
  await assert.rejects(execute(f, fresh.args, { type: "click", ...target(fresh.snapshot, "save") }, "old-account-call"), /already been used or cancelled/);
  await execute(f, fresh.args, { type: "click", ...target(fresh.snapshot, "save") }, "fresh-account-call");
  assert.equal(f.clicked, 1); f.service.dispose();
});

test("an initial blank guest accepts web navigation but rejects executable URLs and caller-selected code", async () => {
  const f = fixture({ url: "about:blank" }); const { args, snapshot } = await open(f);
  assert.equal(snapshot.url, "about:blank");
  for (const url of ["file:///etc/passwd", "javascript:alert(1)", "https://user:password@example.test", "about:blank", "codex://threads"]) {
    await assert.rejects(execute(f, args, { type: "navigate", url }, url), /http or https/);
  }
  await assert.rejects(execute(f, args, { type: "click", ...target(snapshot, "save"), selector: "body", script: "alert(1)" }, "injection"), /Unsupported browser request field/);
  const result = await execute(f, args, { type: "navigate", url: "example.test/page" }, "navigate");
  assert.equal(result.url, "https://example.test/page"); assert.equal(f.approvals.length, 0);
  f.service.dispose();
});

test("transient navigation snapshots settle naturally with bounded polling and abort/account/view fencing", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const turn = () => new Promise(resolve => setImmediate(resolve));
  function transientFixture() {
    const f = fixture(), started = deferred();
    let navigating = false, captures = 0, initial;
    const load = f.guest.loadURL.bind(f.guest), run = f.guest.executeJavaScriptInIsolatedWorld.bind(f.guest);
    f.guest.loadURL = async url => {
      await load(url); navigating = true;
      f.window.document.title = ""; f.window.document.body.innerHTML = "<p>Powered and protected by Privacy</p>";
    };
    f.guest.executeJavaScriptInIsolatedWorld = async (world, scripts, gesture) => {
      const result = await run(world, scripts, gesture);
      if (navigating && scripts[0].code.includes('"operation":"snapshot"')) {
        captures++; initial ??= result; started.resolve();
      }
      return result;
    };
    return { f, started, get captures() { return captures; }, get initial() { return initial; } };
  }
  const navigating = { type: "navigate", url: "https://example.test/restaurants" };
  const ready = transientFixture(); const { args, snapshot: previous } = await open(ready.f);
  const work = execute(ready.f, args, navigating, "natural-completion");
  await ready.started.promise; await turn();
  assert.equal(ready.initial.elements.length, 0); assert.equal(ready.initial.title, "");
  ready.f.window.document.title = "Chicago reservations";
  ready.f.window.document.body.innerHTML = "<main><h1>Chicago restaurants</h1><select id='party' aria-label='Party size'><option>4 people</option></select><button id='date' type='button'>October 7</button><button id='slot' type='button'>7:30 PM</button></main>";
  t.mock.timers.tick(200); await turn(); t.mock.timers.tick(200); await turn();
  const settled = await work;
  assert.equal(settled.title, "Chicago reservations"); assert.ok(settled.textContent.includes("7:30 PM"));
  assert.equal(settled.elements.length, 3); assert.notEqual(settled.snapshotId, ready.initial.snapshotId);
  await assert.rejects(execute(ready.f, args, { type: "click", ...target(previous, "save") }, "pre-navigation-target"), /snapshot is stale/);
  assert.equal(ready.captures, 3); assert.equal(ready.f.calls.filter(call => call[0] === "navigate").length, 1);
  assert.equal(ready.f.approvals.length, 0); assert.equal(ready.f.calls.filter(call => call[0] === "key").length, 0);
  ready.f.service.dispose();

  for (const cause of ["cancel", "account", "hidden", "closed"]) {
    const pending = transientFixture(); const opened = await open(pending.f);
    const stopped = execute(pending.f, opened.args, navigating, `stopped-${cause}`);
    const rejection = assert.rejects(stopped, /cancelled|account changed|no longer visible|closed/);
    await pending.started.promise; await turn();
    if (cause === "cancel") pending.f.service.cancelChatBrowserAction({ toolCallId: `stopped-${cause}` });
    else if (cause === "account") pending.f.setAccount("account-b");
    else if (cause === "hidden") pending.f.setVisible(false);
    else await pending.f.service.unregister({ sessionId: opened.session.sessionId });
    t.mock.timers.tick(200); await turn(); await rejection;
    assert.equal(pending.captures, 1, cause);
    assert.equal(pending.f.calls.filter(call => call[0] === "navigate").length, 1, cause);
    assert.equal(pending.f.approvals.length, 0); assert.equal(pending.f.calls.filter(call => call[0] === "key").length, 0);
    pending.f.service.dispose();
  }

  const unchanged = transientFixture(); const opened = await open(unchanged.f);
  const capped = execute(unchanged.f, opened.args, navigating, "unchanged-placeholder");
  await unchanged.started.promise; await turn();
  for (let poll = 0; poll < 20; poll++) { t.mock.timers.tick(200); await turn(); }
  const final = await capped;
  assert.equal(unchanged.captures, 21); assert.equal(final.textContent, "Powered and protected by Privacy");
  assert.notEqual(final.snapshotId, unchanged.initial.snapshotId);
  assert.equal(unchanged.f.calls.filter(call => call[0] === "navigate").length, 1);
  assert.equal(unchanged.f.approvals.length, 0); assert.equal(unchanged.f.calls.filter(call => call[0] === "key").length, 0);
  unchanged.f.service.dispose();
});

test("trusted autofill uses one document lease, fills only native inputs, and never submits or exposes the password", async () => {
  const f = fixture();
  f.window.document.body.innerHTML = "<form action='/signin' method='post'><input name='email' type='email' autocomplete='username'><input name='password' type='password' autocomplete='current-password'><button type='submit'>Sign in</button></form>";
  let submits = 0; f.window.document.querySelector("form").addEventListener("submit", event => { event.preventDefault(); submits++; });
  const { args } = await open(f);
  const origin = await f.service.getCredentialOrigin("chat-a");
  let checks = 0;
  await f.service.fillCredential({ agentId: "chat-a", expectedOrigin: origin, username: "person@example.test", password: "private-autofill-value", assertCurrent: async () => { checks++; } });
  assert.equal(f.window.document.querySelector("input[type=email]").value, "person@example.test");
  assert.equal(f.window.document.querySelector("input[type=password]").value, "private-autofill-value");
  assert.equal(submits, 0); assert.equal(checks, 3);
  assert.ok(!JSON.stringify(await f.service.readChatBrowser(args)).includes("private-autofill-value"));
  await assert.rejects(f.service.fillCredential({ agentId: "chat-a", expectedOrigin: origin, username: "person", password: "second", assertCurrent() {} }), /expired/);
  await assert.rejects(f.service.dispatch("fillCredential", { agentId: "chat-a" }), /Unknown/);
  f.service.dispose();
});

test("trusted autofill refuses form replacement, cross-origin form actions, revoked access, and navigation during approval", async () => {
  const f = fixture();
  const markup = "<form action='/signin'><input type='email' name='email'><input type='password' name='password'></form>";
  f.window.document.body.innerHTML = markup; await open(f);
  const fill = () => f.service.fillCredential({ agentId: "chat-a", expectedOrigin: "https://example.test", username: "person", password: "private", assertCurrent() {} });
  await f.service.getCredentialOrigin("chat-a"); f.window.document.body.innerHTML = markup;
  await assert.rejects(fill(), /form changed/);
  f.window.document.querySelector("form").action = "https://elsewhere.test/signin";
  await assert.rejects(f.service.getCredentialOrigin("chat-a"), /different website/);
  f.window.document.body.innerHTML = markup; await f.service.getCredentialOrigin("chat-a");
  f.window.document.querySelector("form").action = "https://elsewhere.test/signin";
  await assert.rejects(fill(), /form changed/);
  f.window.document.body.innerHTML = markup; await f.service.getCredentialOrigin("chat-a");
  await f.guest.loadURL("https://example.test/another-login");
  await assert.rejects(fill(), /changed during approval/);
  f.window.document.body.innerHTML = markup; await f.service.getCredentialOrigin("chat-a"); f.setAccount("account-b");
  await assert.rejects(fill(), /account changed/);
  assert.equal(f.window.document.querySelector("input[type=password]").value, "");
  f.service.dispose();
});
