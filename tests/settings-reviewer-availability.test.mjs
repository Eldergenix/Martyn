import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { MessageChannel } from "node:worker_threads";
import test from "node:test";
import { build } from "esbuild";
import { Window } from "happy-dom";

test("permission settings retain inactive rules and require scoped full-access confirmation", async t => {
  const browser = new Window({ url: "https://settings-permissions.test" });
  const channels = [], globals = new Map();
  class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
  for (const [name, value] of Object.entries({
    window: browser, document: browser.document, navigator: browser.navigator,
    HTMLElement: browser.HTMLElement, HTMLButtonElement: browser.HTMLButtonElement,
    HTMLInputElement: browser.HTMLInputElement, HTMLTextAreaElement: browser.HTMLTextAreaElement,
    Element: browser.Element, Node: browser.Node, MutationObserver: browser.MutationObserver,
    MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-settings-permissions-"));
  let view;
  t.after(async () => {
    await view?.unmount();
    await browser.happyDOM.close();
    for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    await rm(temporary, { recursive: true, force: true });
  });
  const output = path.join(temporary, "permissions-settings.mjs");
  await build({ stdin: { contents: `
    import { act, createElement } from "react";
    import { createRoot } from "react-dom/client";
    import { PermissionsSettingsPanel } from "./frontend/src/recovered/features/settings/overlay/permissions-settings";
    export { act };
    export async function mount(props) {
      const container = document.createElement("div"); document.body.append(container);
      const root = createRoot(container);
      const render = next => act(async () => root.render(createElement(PermissionsSettingsPanel, next)));
      await render(props);
      return { container, render, async unmount() { await act(async () => root.unmount()); container.remove(); } };
    }
  `, sourcefile: "settings-permissions-fixture.tsx", resolveDir: process.cwd(), loader: "tsx" },
    outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", jsx: "automatic", loader: { ".css": "empty" } });
  const { act, mount } = await import(pathToFileURL(output).href);
  const changes = [], reviewChanges = [], listeners = new Set();
  let snapshot = { status: "ready", value: {
    scopeId: "current-account-computer", scope: "local", runtime: "e2b",
    choice: "ask", effectivePermission: "ask", ceiling: null,
    localEffect: "applied", canonicalApprovalPolicy: "server-managed", reviewerAvailable: false,
    hostSync: { status: "confirmed", permission: "ask" },
  } };
  const policy = {
    snapshots: { get: () => snapshot, subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); } },
    load: async () => {}, refresh: async () => {}, dispose() {},
    setPermission: async choice => { changes.push(choice); return snapshot.value; },
  };
  const settings = { isEnabled: true, allowInstructions: ["Organize my notes"], blockInstructions: ["Send a payment"] };
  view = await mount({ policy, settings, onAutoReviewChange: next => reviewChanges.push(next) });
  const reviewSwitch = view.container.querySelector('[role="switch"]');
  assert.equal(reviewSwitch.disabled, true);
  assert.equal(reviewSwitch.getAttribute("aria-checked"), "false", "A saved enabled preference is not a runtime reviewer receipt.");
  assert.match(view.container.textContent, /Automatic approval review is unavailable/);
  assert.match(view.container.textContent, /Organize my notes/);
  assert.match(view.container.textContent, /Send a payment/);
  await act(async () => { reviewSwitch.click(); view.container.querySelector('[aria-label="Delete rule 1"]').click(); });
  assert.deepEqual(reviewChanges, [], "Inactive saved rules must not dispatch edits.");
  assert.deepEqual(settings.allowInstructions, ["Organize my notes"]);

  const trigger = view.container.querySelector('[aria-label="Local permissions: Ask for approval"]');
  await act(async () => trigger.click());
  const fullAccess = [...browser.document.querySelectorAll('[role="menuitemradio"]')].find(item => item.textContent.includes("Full access"));
  assert.ok(fullAccess);
  await act(async () => fullAccess.click());
  const confirmation = browser.document.querySelector('[role="dialog"]');
  assert.match(confirmation.textContent, /Turn on Full Access\?/);
  assert.deepEqual(changes, [], "Settings must not write Full access before the shared confirmation.");
  const confirm = [...confirmation.querySelectorAll("button")].find(button => button.textContent.trim() === "Confirm");
  await act(async () => {
    snapshot = { status: "ready", value: { ...snapshot.value, scopeId: "replacement-computer" } };
    for (const listener of listeners) listener();
  });
  assert.equal(confirm.disabled, true, "Replacing the account/computer receipt invalidates the open confirmation.");
  await act(async () => confirm.click());
  assert.deepEqual(changes, []);
});
