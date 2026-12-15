import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, test } from "node:test";
import { build } from "esbuild";
import { MessageChannel } from "node:worker_threads";
import { Window } from "happy-dom";

const directory = await mkdtemp(path.join(os.tmpdir(), "praxa-account-session-"));
const output = path.join(directory, "account-session.cjs");
after(() => rm(directory, { recursive: true, force: true }));
await build({
  stdin: { contents: `
import { act, createElement } from "react";
import { SignInStatus } from "./frontend/src/recovered/features/account/session/sign-in-status.tsx";
export { accountMenuSessionAction } from "./frontend/src/recovered/features/account/session/session-action.ts";
export { act };
export async function mountSignIn(account, bridge) {
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const statuses = [];
  const render = next => act(async () => root.render(createElement(SignInStatus, { account: next, bridge, cancelLabel: "Cancel", continueLabel: "Continue", onStatus: status => statuses.push(status), reopenLabel: "Reopen", signInLabel: "Login" })));
  await render(account);
  return { container, statuses, render, async unmount() { await act(async () => root.unmount()); container.remove(); } };
}
`, resolveDir: process.cwd(), sourcefile: "account-session-fixture.tsx", loader: "tsx" },
  outfile: output, bundle: true, format: "cjs", platform: "node", mainFields: ["module", "main"],
  target: "node22", jsx: "automatic", loader: { ".css": "empty", ".svg": "dataurl" },
});
const browser = new Window({ url: "https://account.test" });
const channels = [];
class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
const globals = new Map();
for (const [name, value] of Object.entries({ window: browser, document: browser.document, navigator: browser.navigator, Node: browser.Node, Element: browser.Element, HTMLElement: browser.HTMLElement,
  ResizeObserver: browser.ResizeObserver, MutationObserver: browser.MutationObserver, getComputedStyle: browser.getComputedStyle.bind(browser),
  requestAnimationFrame: browser.requestAnimationFrame.bind(browser), cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
  MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true })) {
  globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}
const { mountSignIn, accountMenuSessionAction, act } = await import(pathToFileURL(output).href);
after(async () => {
  await browser.happyDOM.close();
  for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
  for (const [name, descriptor] of globals) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name]; }
});

test("the sign-in landing shows why the last sign-in or sign-out failed", async t => {
  const bridge = { cursorAccount: { login: async () => ({ kind: "logging-in" }), cancelLogin: async () => ({ kind: "logged-out" }) } };
  const view = await mountSignIn({ kind: "logged-out", errorMessage: "Praxa sign-in could not be verified. Try again." }, bridge);
  t.after(() => view.unmount());
  assert.match(view.container.textContent, /could not be verified/, "a signed-out status carries its reason onto the landing");
  await view.render({ kind: "logged-out" });
  assert.doesNotMatch(view.container.textContent, /could not be verified/);
});

test("the account menu offers sign out, sign in, or cancelling a stuck sign-in", () => {
  assert.equal(accountMenuSessionAction({ kind: "logged-in", authId: "u1" }), "sign-out");
  assert.equal(accountMenuSessionAction({ kind: "logged-out" }), "sign-in");
  assert.equal(accountMenuSessionAction({ kind: "logging-in" }), "cancel-sign-in");
  assert.equal(accountMenuSessionAction(null), null);
});

test("account copy names Praxa, not Cursor", async () => {
  const files = {
    "frontend/src/production/evidence.ts": /signOutDescription: "[^"]*"/,
    "frontend/src/recovered/features/settings/overlay/panels.tsx": /const detail = signedIn[^\n]*/,
    "frontend/src/recovered/features/settings/overlay/router.ts": /label: "[^"]*",\n\s*description: "[^"]*",\n\s*usageDescription: "[^"]*"/,
    "frontend/src/recovered/features/settings/overlay/voice-settings.tsx": /Dictation uses your signed-in [A-Za-z]+ account/,
    "frontend/src/recovered/features/settings/overlay/provider-settings.tsx": /<strong>[A-Za-z]+ account<\/strong>/,
  };
  for (const [file, pattern] of Object.entries(files)) {
    const source = await readFile(file, "utf8");
    const match = source.match(pattern);
    assert.ok(match, `${file} still has the account copy`);
    assert.doesNotMatch(match[0], /Cursor/, `${file}: ${match[0].slice(0, 80)}`);
  }
});
