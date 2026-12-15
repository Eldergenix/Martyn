import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { Window } from "happy-dom";

let directory, createLocalBridgeBrowser;
const pages = [];
before(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "praxa-local-browser-"));
  const outfile = path.join(directory, "browser.mjs");
  await build({ entryPoints: ["source/electron-main/local-bridge/browser.ts"], outfile, bundle: true, platform: "node", format: "esm" });
  ({ createLocalBridgeBrowser } = await import(pathToFileURL(outfile).href));
});
after(async () => { for (const page of pages) await page.happyDOM.close(); await rm(directory, { recursive: true, force: true }); });

function fixture({ accountScope = "account-a", deviceId = "device-a", markup, redirect } = {}) {
  const page = new Window({ url: "about:blank", settings: { enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true, navigation: { disableMainFrameNavigation: true, disableChildFrameNavigation: true, disableChildPageNavigation: true } } });
  pages.push(page);
  page.HTMLElement.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, width: 100, height: 30, top: 0, left: 0, right: 100, bottom: 30 });
  page.document.body.innerHTML = markup ?? "<h1>Local account editor</h1><button id='save'>Save draft</button><input id='subject' aria-label='Subject'><textarea id='body'>private initial draft</textarea>";
  const calls = [];
  let currentAccount = accountScope, locked = false, open = true, background = false, originConsent = ["https://example.test"], sessionOwned = true;
  const session = {
    setPermissionRequestHandler(handler) { this.permissionRequest = handler; },
    setPermissionCheckHandler(handler) { this.permissionCheck = handler; },
    webRequest: { onBeforeRequest(_filter, handler) { this.beforeRequest = handler; } },
  };
  class Contents extends EventEmitter {
    session = session; destroyed = false;
    getURL() { return page.location.href; }
    isDestroyed() { return this.destroyed; }
    getLastWebPreferences() { return options?.webPreferences; }
    setWindowOpenHandler(handler) { this.windowOpenHandler = handler; }
    stop() { calls.push(["stop"]); }
    async loadURL(url) {
      calls.push(["navigate", url]);
      page.happyDOM.setURL(url);
      if (redirect) {
        let prevented = false;
        this.emit("will-redirect", { preventDefault() { prevented = true; } }, redirect, false, true);
        if (prevented) throw new Error("Navigation blocked");
        page.happyDOM.setURL(redirect);
      }
      this.emit("did-navigate", {}, page.location.href);
    }
    async executeJavaScriptInIsolatedWorld(id, scripts, userGesture) { calls.push(["script", id, userGesture]); return page.eval(scripts[0].code); }
  }
  let options, created = 0;
  const contents = new Contents();
  const browserWindow = { webContents: contents, destroyed: false, isDestroyed() { return this.destroyed; }, show() { calls.push(["show"]); }, focus() { calls.push(["focus"]); }, destroy() { this.destroyed = true; contents.destroyed = true; calls.push(["destroy"]); } };
  const bridge = createLocalBridgeBrowser({ deviceId, accountScope, allowedOrigins: originConsent,
    getAccountScope: async () => currentAccount, getAllowedOrigins: () => originConsent, isLocked: () => locked,
    isMainWindowOpen: () => open, getBackgroundAccess: () => background,
    ownsSession: (win, partition) => sessionOwned && win.webContents.session === session && options.webPreferences.partition === partition,
    createWindow(input) { options = input; created++; return browserWindow; },
  });
  const navigate = () => bridge.execute("browser.navigate", { origin: "https://example.test", url: "https://example.test/editor" });
  return { bridge, page, contents, session, calls, navigate, get created() { return created; }, get options() { return options; }, setAccount(value) { currentAccount = value; }, setLocked(value) { locked = value; }, setOpen(value) { open = value; }, setBackground(value) { background = value; }, setOrigins(value) { originConsent = value; }, setSessionOwned(value) { sessionOwned = value; } };
}
function target(snapshot, label) {
  const element = snapshot.elements.find(item => item.label === label || item.text === label);
  assert.ok(element, `Missing ${label}`);
  return { origin: "https://example.test", snapshotId: snapshot.snapshotId, elementId: element.id };
}

test("local browser owns a sandboxed persisted account/device session and never exports values or cookies", async () => {
  const f = fixture();
  f.page.document.getElementById("subject").value = "private field value";
  f.page.document.body.insertAdjacentHTML("beforeend", "<p data-private>private profile</p><p>api_key=sk-abcdefghijklmnopqrst</p>");
  const result = await f.navigate();
  assert.equal(result.status, "completed");
  assert.match(f.options.webPreferences.partition, /^persist:praxa-local-bridge-[a-f0-9]{64}$/);
  assert.deepEqual({ ...f.options.webPreferences, partition: "partition" }, { partition: "partition", sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, navigateOnDragDrop: false });
  assert.ok(f.calls.filter(call => call[0] === "script").every(call => call[1] > 1_000 && call[2] === false));
  for (const value of ["private field value", "private initial draft", "private profile", "sk-abcdefghijklmnopqrst"]) assert.ok(!JSON.stringify(result).includes(value));
  const otherAccount = fixture({ accountScope: "account-b" }); await otherAccount.navigate();
  const otherDevice = fixture({ deviceId: "device-b" }); await otherDevice.navigate();
  assert.notEqual(f.options.webPreferences.partition, otherAccount.options.webPreferences.partition);
  assert.notEqual(f.options.webPreferences.partition, otherDevice.options.webPreferences.partition);
  assert.equal(f.page.require, undefined);
  f.bridge.dispose(); otherAccount.bridge.dispose(); otherDevice.bridge.dispose();
});

test("snapshot identities permit bounded fill/click and refuse changed targets or stale reads", async () => {
  const f = fixture(); let clicked = 0;
  f.page.document.getElementById("save").addEventListener("click", () => clicked++);
  const snapshot = await f.navigate();
  const filled = await f.bridge.execute("browser.fill", { ...target(snapshot, "Subject"), value: "Updated draft" });
  assert.equal(filled.status, "completed"); assert.equal(f.page.document.getElementById("subject").value, "Updated draft");
  await assert.rejects(f.bridge.execute("browser.click", target(snapshot, "Save draft")), /snapshot is stale/);
  const fresh = await f.bridge.execute("browser.snapshot", { origin: "https://example.test" });
  const save = target(fresh, "Save draft");
  f.page.document.getElementById("save").textContent = "Delete project";
  await assert.rejects(f.bridge.execute("browser.click", save), /element changed/); assert.equal(clicked, 0);
  const refreshed = await f.bridge.execute("browser.snapshot", { origin: "https://example.test" });
  assert.equal((await f.bridge.execute("browser.click", target(refreshed, "Delete project"))).status, "completed"); assert.equal(clicked, 1);
  f.bridge.dispose();
});

test("every action rechecks account, native Session, lock, origin consent and background opt-in", async () => {
  const f = fixture(); await f.navigate();
  f.setLocked(true); assert.equal((await f.bridge.execute("browser.snapshot", { origin: "https://example.test" })).status, "needs_unlock");
  f.setLocked(false); f.setOpen(false);
  assert.equal((await f.bridge.execute("browser.snapshot", { origin: "https://example.test" })).reason, "background_access_disabled");
  f.setBackground(true); assert.equal((await f.bridge.execute("browser.snapshot", { origin: "https://example.test" })).status, "completed");
  f.setSessionOwned(false); assert.equal((await f.bridge.execute("browser.snapshot", { origin: "https://example.test" })).reason, "session_mismatch");
  f.setSessionOwned(true); f.setOrigins([]); assert.equal((await f.bridge.execute("browser.snapshot", { origin: "https://example.test" })).reason, "origin_not_allowed");
  f.setOrigins(["https://example.test"]); f.setAccount(null);
  assert.equal((await f.bridge.execute("browser.snapshot", { origin: "https://example.test" })).reason, "account_changed");
  assert.ok(f.calls.some(call => call[0] === "destroy"));
});

test("main-frame page navigation, redirects, network requests and popup windows cannot escape consent", async () => {
  const f = fixture({ redirect: "https://unapproved.test/login" });
  const redirect = await f.navigate(); assert.equal(redirect.reason, "origin_changed");
  let prevented = false;
  f.contents.emit("will-frame-navigate", { url: "https://unapproved.test/", isMainFrame: true, preventDefault() { prevented = true; } }); assert.equal(prevented, true);
  let response;
  f.session.webRequest.beforeRequest({ url: "https://unapproved.test/", resourceType: "mainFrame" }, result => { response = result; }); assert.deepEqual(response, { cancel: true });
  f.session.webRequest.beforeRequest({ url: "https://assets.test/app.js", resourceType: "script" }, result => { response = result; }); assert.deepEqual(response, { cancel: false });
  assert.deepEqual(f.contents.windowOpenHandler({ url: "https://unapproved.test/" }), { action: "deny" });
  assert.ok(f.calls.some(call => call[0] === "show"));
  assert.equal((await f.bridge.execute("browser.navigate", { origin: "https://example.test", url: "https://unapproved.test/" })).reason, "origin_not_allowed");
  await assert.rejects(f.bridge.execute("browser.navigate", { origin: "https://example.test", url: "https://user:password@example.test/" }), /without credentials/);
  f.bridge.dispose();
});

test("password, MFA, passkeys and permission prompts require the person on the local computer", async () => {
  for (const [markup, reason] of [
    ["<input type='password' value='local-secret'>", "sign_in"],
    ["<input autocomplete='one-time-code' value='123456'>", "mfa"],
    ["<button>Use a passkey</button>", "user_presence"],
  ]) {
    const f = fixture({ markup }); const result = await f.navigate();
    assert.equal(result.status, "needs_user"); assert.equal(result.reason, reason);
    assert.ok(!JSON.stringify(result).includes("local-secret")); assert.ok(!JSON.stringify(result).includes("123456"));
    assert.ok(f.calls.some(call => call[0] === "show"));
    const signIn = await f.bridge.openForSignIn("https://example.test"); assert.equal(signIn.status, "needs_user");
    f.bridge.dispose();
  }
  const f = fixture(); await f.navigate();
  assert.equal(f.session.permissionCheck(f.contents, "camera"), false);
  let granted;
  f.session.permissionRequest(f.contents, "camera", allow => { granted = allow; }); assert.equal(granted, false);
  assert.equal((await f.bridge.execute("browser.snapshot", { origin: "https://example.test" })).reason, "permission:camera");
  f.bridge.dispose();
});

test("a new page and an aborted request cannot use an earlier target", async () => {
  const f = fixture(); const snapshot = await f.navigate();
  f.page.happyDOM.setURL("https://example.test/other");
  await assert.rejects(f.bridge.execute("browser.fill", { ...target(snapshot, "Subject"), value: "Wrong page" }), /snapshot is stale/);
  const controller = new AbortController(); controller.abort(new Error("Cancelled"));
  const before = f.calls.length;
  await assert.rejects(f.bridge.execute("browser.snapshot", { origin: "https://example.test" }, controller.signal), /Cancelled/);
  assert.equal(f.calls.length, before);
  f.bridge.dispose();
});
