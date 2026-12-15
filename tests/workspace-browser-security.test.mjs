import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

let directory, install;
const accountPartition = `persist:praxa-workspace-browser-${"a".repeat(64)}`;
before(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "praxa-workspace-browser-security-"));
  const output = path.join(directory, "security.mjs");
  await build({ entryPoints: ["source/electron-main/browser/workspace-browser-security.ts"], outfile: output, bundle: true, format: "esm", platform: "node" });
  install = (await import(pathToFileURL(output).href)).installWorkspaceBrowserSecurity;
});
after(async () => { await rm(directory, { recursive: true, force: true }); });

function event(extra = {}) { return { prevented: false, preventDefault() { this.prevented = true; }, ...extra }; }
function fixture() {
  const nativeSession = {}, scripts = [], partitions = [];
  class Embedder extends EventEmitter {
    isDestroyed() { return false; }
    async executeJavaScript(code, gesture) { scripts.push({ code, gesture }); }
  }
  class Guest extends EventEmitter {
    id = 7; session = nativeSession; preferences = {}; popupHandler;
    getLastWebPreferences() { return this.preferences; }
    setWindowOpenHandler(handler) { this.popupHandler = handler; }
  }
  const contents = new Embedder();
  install(contents, partition => { partitions.push(partition); return partition === accountPartition ? nativeSession : {}; });
  function attach(url = "about:blank") {
    const attachEvent = event(), preferences = { preload: "/desktop-privileged.js", preloadURL: "file:///desktop-privileged.js", nodeIntegration: true };
    contents.emit("will-attach-webview", attachEvent, preferences, { partition: accountPartition, src: url });
    return { attachEvent, preferences };
  }
  return { contents, Guest, attach, scripts, partitions };
}

test("native Session identity installs guest guards when Electron omits partition preferences", () => {
  const f = fixture(); const { attachEvent, preferences } = f.attach();
  assert.equal(attachEvent.prevented, false);
  assert.equal(preferences.preload, undefined); assert.equal(preferences.preloadURL, undefined);
  assert.equal(preferences.nodeIntegration, false); assert.equal(preferences.contextIsolation, true); assert.equal(preferences.sandbox, true);
  const guest = new f.Guest(); f.contents.emit("did-attach-webview", {}, guest);
  assert.equal(guest.getLastWebPreferences().partition, undefined);
  for (const name of ["input-event", "will-navigate", "will-redirect", "will-frame-navigate"]) assert.equal(guest.listenerCount(name), 1, name);
  assert.equal(typeof guest.popupHandler, "function"); assert.ok(f.partitions.includes(accountPartition));
});

test("a foreign native Session cannot gain workspace handling through preference text", () => {
  const f = fixture(); f.attach(); const foreign = new f.Guest();
  foreign.session = {}; foreign.preferences.partition = accountPartition;
  f.contents.emit("did-attach-webview", {}, foreign);
  assert.equal(foreign.listenerCount("input-event"), 0);
  assert.equal(foreign.listenerCount("will-navigate"), 0);
  assert.equal(foreign.popupHandler, undefined);
});

test("web navigation guards retain blank and HTTP(S) pages while rejecting executable destinations", () => {
  const f = fixture(); f.attach(); const guest = new f.Guest(); f.contents.emit("did-attach-webview", {}, guest);
  for (const url of ["about:blank", "https://example.test/", "http://localhost:3000/app"]) {
    const navigation = event(); guest.emit("will-navigate", navigation, url); assert.equal(navigation.prevented, false, url);
    assert.equal(f.attach(url).attachEvent.prevented, false, url);
  }
  for (const url of ["file:///etc/passwd", "javascript:alert(1)", "https://user:password@example.test/", "codex://threads"]) {
    const navigation = event(); guest.emit("will-navigate", navigation, url); assert.equal(navigation.prevented, true, url);
    const redirect = event(); guest.emit("will-redirect", redirect, url); assert.equal(redirect.prevented, true, url);
    assert.equal(f.attach(url).attachEvent.prevented, true, url);
  }
  const frame = event({ isMainFrame: false, url: "about:srcdoc" }); guest.emit("will-frame-navigate", frame); assert.equal(frame.prevented, false);
  const unsafeFrame = event({ isMainFrame: false, url: "file:///etc/passwd" }); guest.emit("will-frame-navigate", unsafeFrame); assert.equal(unsafeFrame.prevented, true);
});

test("popup forwarding requires recent native user input and preserves validated guest context", () => {
  const f = fixture(); f.attach(); const guest = new f.Guest(); f.contents.emit("did-attach-webview", {}, guest);
  assert.deepEqual(guest.popupHandler({ url: "https://example.test/new-tab" }), { action: "deny" }); assert.equal(f.scripts.length, 0);
  guest.emit("input-event", {}, { type: "mouseDown" });
  assert.deepEqual(guest.popupHandler({ url: "https://example.test/new-tab" }), { action: "deny" });
  assert.equal(f.scripts.length, 1); assert.match(f.scripts[0].code, /guestId/); assert.match(f.scripts[0].code, /example\.test\/new-tab/); assert.equal(f.scripts[0].gesture, false);
  guest.popupHandler({ url: "javascript:alert(1)" }); assert.equal(f.scripts.length, 1);
});
