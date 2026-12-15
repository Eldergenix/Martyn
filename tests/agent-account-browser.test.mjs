import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { build } from "esbuild";
let directory, createService;
before(async () => {
  directory = await mkdtemp(join(tmpdir(), "praxa-agent-browser-"));
  const outfile = join(directory, "browser.mjs");
  await build({ entryPoints: ["source/electron-main/agent-setup/agent-account-browser.ts"], outfile, bundle: true, format: "esm", platform: "node" });
  createService = (await import(pathToFileURL(outfile).href)).createAgentAccountBrowser;
});
after(async () => { await rm(directory, { recursive: true, force: true }); });
function fixture(dataDir) {
  let account = "account-a"; const windows = [];
  class SignInWindow extends EventEmitter {
    destroyed = false; url = "about:blank";
    webContents = Object.assign(new EventEmitter(), { getURL: () => this.url, setWindowOpenHandler: handler => { this.popup = handler; } });
    constructor(options) { super(); this.options = options; windows.push(this); }
    async loadURL(url) { this.url = url; }
    isDestroyed() { return this.destroyed; }
    close() { this.destroyed = true; this.emit("closed"); }
    focus() {} show() {}
  }
  const service = createService({ dataDir, getAccountKey: () => account, createWindow: options => new SignInWindow(options), assertAgentAccess: async id => { if (id !== "agent-a") throw new Error("Wrong agent"); } });
  return { service, windows, setAccount: value => { account = value; } };
}
const request = { agentId: "agent-a", serviceId: "google", url: "https://accounts.google.com/" };
test("user-confirmed browser profiles persist in their account scope; opening a window alone never connects", async () => {
  const dataDir = join(directory, "persist"); const f = fixture(dataDir);
  const { sessionId } = await f.service.startBrowserSignIn(request);
  assert.equal(await f.service.isBrowserSessionAvailable(sessionId), false);
  const window = f.windows[0];
  assert.match(window.options.webPreferences.partition, /^persist:praxa-workspace-browser-[a-f0-9]{64}$/);
  for (const key of ["nodeIntegration", "nodeIntegrationInSubFrames", "webviewTag", "devTools"]) assert.equal(window.options.webPreferences[key], false);
  assert.equal(window.options.webPreferences.sandbox, true); assert.equal(window.options.webPreferences.contextIsolation, true);
  assert.match((await f.service.confirmBrowserSignIn({ ...request, sessionId })).label, /confirmed by you/);
  assert.equal(window.destroyed, true);
  assert.equal(await f.service.isBrowserSessionAvailable(sessionId), true);
  f.service.dispose(); const reopened = fixture(dataDir);
  assert.equal(await reopened.service.isBrowserSessionAvailable(sessionId), true);
  reopened.setAccount("account-b"); assert.equal(await reopened.service.isBrowserSessionAvailable(sessionId), false);
  reopened.service.dispose();
});
test("sign-in windows reject substituted URLs, unsafe popups, other agents, and stale account confirmations", async () => {
  const f = fixture(join(directory, "reject"));
  await assert.rejects(f.service.startBrowserSignIn({ ...request, url: "https://evil.test/" }), /supported/);
  await assert.rejects(f.service.startBrowserSignIn({ ...request, agentId: "other-agent" }), /Wrong agent/);
  const { sessionId } = await f.service.startBrowserSignIn(request), window = f.windows[0];
  assert.deepEqual(window.popup({ url: "file:///etc/passwd" }), { action: "deny" });
  assert.deepEqual(window.popup({ url: "https://accounts.google.com.evil.test/" }), { action: "deny" });
  assert.equal(window.url, request.url);
  let prevented = false; window.webContents.emit("will-navigate", { preventDefault() { prevented = true; } }, "https://evil.test/"); assert.equal(prevented, true);
  window.url = "https://evil.test/"; await assert.rejects(f.service.confirmBrowserSignIn({ ...request, sessionId }), /Complete sign-in/);
  window.url = request.url; f.setAccount("account-b"); await assert.rejects(f.service.confirmBrowserSignIn({ ...request, sessionId }), /Complete sign-in/);
  f.service.reset(); assert.equal(window.destroyed, true); f.service.dispose();
});
