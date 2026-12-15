import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { build } from "esbuild";

let directory, install, valid, documentFor, createVncRegistry;
before(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "spaces-preview-"));
  const output = path.join(directory, "preview.mjs");
  await build({ stdin: { contents: 'export * from "./source/electron-main/spaces/site-preview-security.ts"; export * from "./source/shared/spaces-preview.ts"; export { createBoxVncTrustRegistry } from "./source/electron-main/vnc/vnc-trust.ts";', resolveDir: process.cwd(), loader: "ts" }, outfile: output, bundle: true, format: "esm", platform: "node" });
  const module = await import(pathToFileURL(output).href);
  install = module.installSpacesPreviewSecurity; valid = module.validSpacesPreviewUrl; documentFor = module.spacesPreviewDocument;
  createVncRegistry = module.createBoxVncTrustRegistry;
});
after(async () => { await rm(directory, { recursive: true, force: true }); });
const preventable = () => ({ prevented: false, preventDefault() { this.prevented = true; } });
const urlFor = html => `data:text/html;charset=utf-8;base64,${Buffer.from(html).toString("base64")}`;

test("only isolated preview envelopes can attach; privileged defaults are stripped", () => {
  const contents = new EventEmitter(), session = {
    setPermissionRequestHandler(handler) { this.permission = handler; },
    setPermissionCheckHandler(handler) { this.check = handler; },
    webRequest: { onBeforeRequest(handler) { this.filter = handler; } },
  };
  const vnc = createVncRegistry({ preloadDistDir: "/privileged", onAssetFailure() {}, routeHostInput() { return false; } });
  contents.on("will-attach-webview", (_event, preferences, params) => vnc.hardenAttach(preferences, params));
  install(contents, () => session);
  const source = urlFor(documentFor('<button onclick="this.textContent=2">1</button>'));
  assert.equal(valid(source), true);
  const event = preventable(), preferences = { preload: "privileged.cjs", preloadURL: "file:///privileged.cjs", nodeIntegration: true };
  const params = { partition: `praxa-spaces-preview-${"a".repeat(32)}`, src: source };
  contents.emit("will-attach-webview", event, preferences, params);
  assert.equal(event.prevented, false);
  assert.equal(params.src, source, "the earlier VNC guard must preserve the isolated preview URL");
  assert.equal(preferences.preload, undefined); assert.equal(preferences.preloadURL, undefined);
  assert.equal(preferences.nodeIntegration, false); assert.equal(preferences.sandbox, true); assert.equal(preferences.contextIsolation, true);
  assert.equal(session.check(), false);
  session.permission(null, "media", allowed => assert.equal(allowed, false));
  for (const url of ["https://example.test/", "http://127.0.0.1/", "file:///private", "praxa-media://attachment/private"]) session.webRequest.filter({ url }, result => assert.equal(result.cancel, true, url));
  const guest = new EventEmitter(); guest.session = session; guest.setWindowOpenHandler = handler => { guest.open = handler; };
  contents.emit("did-attach-webview", {}, guest);
  assert.deepEqual(guest.open({ url: "https://example.test/" }), { action: "deny" });
  const navigation = preventable(); guest.emit("will-navigate", navigation, "file:///private"); assert.equal(navigation.prevented, true);
  const frame = { ...preventable(), isMainFrame: false, url: "about:blank" }; guest.emit("will-frame-navigate", frame); assert.equal(frame.prevented, true);
});

test("unwrapped documents and persistent or malformed preview partitions are rejected", () => {
  const contents = new EventEmitter();
  const vnc = createVncRegistry({ preloadDistDir: "/privileged", onAssetFailure() {}, routeHostInput() { return false; } });
  contents.on("will-attach-webview", (_event, preferences, params) => vnc.hardenAttach(preferences, params));
  install(contents, () => ({}));
  for (const source of [urlFor("<script>danger()</script>"), "https://example.test/", "file:///private", `${urlFor(documentFor("ok"))}garbage`]) assert.equal(valid(source), false);
  for (const partition of ["praxa-spaces-preview-bad", "praxa-spaces-preview-persist"]) {
    const event = preventable(); contents.emit("will-attach-webview", event, {}, { partition, src: urlFor(documentFor("ok")) }); assert.equal(event.prevented, true);
  }
  for (const params of [
    { partition: `praxa-spaces-preview-${"a".repeat(32)}`, src: urlFor("<script>danger()</script>") },
    { partition: "regular-webview", src: urlFor(documentFor("ok")) },
  ]) { vnc.hardenAttach({}, params); assert.equal(params.src, undefined); }
});

test("destroyed preview guests release approval without accessing destroyed native objects", () => {
  const contents = new EventEmitter(), session = {
    setPermissionRequestHandler() {}, setPermissionCheckHandler() {},
    webRequest: { onBeforeRequest() {} },
  };
  install(contents, () => session);
  const partition = `praxa-spaces-preview-${"b".repeat(32)}`;
  const attach = text => contents.emit("will-attach-webview", preventable(), {}, { partition, src: urlFor(documentFor(text)) });
  const guest = () => {
    const value = new EventEmitter();
    value.destroyed = false;
    Object.defineProperty(value, "session", { get() {
      if (value.destroyed) throw new Error("Object has been destroyed");
      return session;
    } });
    value.setWindowOpenHandler = handler => { value.open = handler; };
    return value;
  };
  attach("first preview");
  const first = guest(); contents.emit("did-attach-webview", {}, first);
  assert.equal(first.listenerCount("will-navigate"), 1);
  first.destroyed = true;
  assert.doesNotThrow(() => first.emit("destroyed"));
  const unapproved = guest(); contents.emit("did-attach-webview", {}, unapproved);
  assert.equal(unapproved.listenerCount("will-navigate"), 0, "destroyed guest approval must be removed");
  attach("second preview");
  const second = guest(); contents.emit("did-attach-webview", {}, second);
  attach("replacement preview");
  second.destroyed = true;
  assert.doesNotThrow(() => second.emit("destroyed"));
  const replacement = guest(); contents.emit("did-attach-webview", {}, replacement);
  assert.equal(replacement.listenerCount("will-navigate"), 1, "stale guest cleanup must preserve the replacement approval");
  assert.deepEqual(replacement.open({ url: "https://example.test/" }), { action: "deny" });
});
