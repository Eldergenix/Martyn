import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { MessageChannel } from "node:worker_threads";
import { build } from "esbuild";
import { Window } from "happy-dom";

const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-native-ui-")), outfile = path.join(temporary, "fixture.mjs");
await build({ stdin: { contents: `export { act, createElement } from "react"; export { createRoot } from "react-dom/client";
  export * from "./frontend/src/recovered/features/conversation/workspace/intelligent-ui-native.tsx";
  export { projectPraxaGenUi } from "./source/node-agent-coordinator/praxa-genui-projection.ts";`,
  resolveDir: process.cwd(), loader: "tsx" }, outfile, bundle: true, format: "esm", platform: "node", target: "node22", jsx: "automatic", loader: { ".css": "empty" } });
const browser = new Window({ url: "https://native-ui.test", settings: { disableCSSFileLoading: true, disableJavaScriptFileLoading: true } });
const channels = [], globals = new Map();
class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
for (const [name, value] of Object.entries({ window: browser, document: browser.document, navigator: browser.navigator, localStorage: browser.localStorage,
  HTMLElement: browser.HTMLElement, Element: browser.Element, Node: browser.Node, MutationObserver: browser.MutationObserver,
  getComputedStyle: browser.getComputedStyle.bind(browser), requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
  cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser), MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true })) {
  globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}
const { act, createElement, createRoot, IntelligentUiNative, projectPraxaGenUi, projectNativePlaceCoordinates } = await import(pathToFileURL(outfile).href);
after(async () => { await browser.happyDOM.close(); for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
  for (const [name, descriptor] of globals) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name]; }
  await rm(temporary, { recursive: true, force: true }); });
async function mount(t, props) {
  const container = browser.document.createElement("div"); browser.document.body.append(container); const root = createRoot(container);
  const render = () => root.render(createElement(IntelligentUiNative, props)); await act(async () => render());
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  return { container, async update(next) { props = { ...props, ...next }; await act(async () => render()); },
    async reload() { await act(async () => root.render(null)); await act(async () => render()); } };
}
const stamp = "2026-10-07T12:00:00Z";
const source = { kind: "url", url: "https://example.test/source", label: "Original source", retrievedAt: stamp };
const base = { schemaVersion: 1, surfaceId: "surface-native", revision: 1, sources: [source], artifacts: [], actions: [] };
const places = { ...base, family: "places", data: { permitId: "permit-recorded", provider: "apple_maps", query: "Dinner", state: "ready", observedAt: stamp,
  places: [{ id: "place-a", name: "First restaurant", latitude: 40.712, longitude: -74.002, address: "First street" },
    { id: "place-b", name: "Second restaurant", latitude: 40.721, longitude: -74.011, address: "Second street" }] } };
const pdf = { ...base, family: "pdf", data: { artifactId: "artifact-original", title: "Application", state: "awaiting_values", pageCount: 2,
  fields: [{ fieldId: "field-name", label: "Applicant", kind: "text", value: "Recorded value", required: true, uncertain: true }], limitations: [] },
  artifacts: [{ artifactId: "artifact-original", name: "Application.pdf", mediaType: "application/pdf", sizeBytes: 1024 }] };

test("canonical projection preserves identity, timestamps, artifacts and fields beyond legacy bounds", () => {
  const projected = projectPraxaGenUi([pdf]);
  assert.equal(projected.length, 1); assert.deepEqual(projected[0].surface, pdf);
  const oversizedLegacy = { ...pdf, data: { ...pdf.data, fields: Array.from({ length: 10 }, (_, index) => ({
    fieldId: `field-${index}`, label: `Original field ${index}`, kind: "text", value: "\u0000".repeat(1_000), required: false, uncertain: false })) } };
  const bounded = projectPraxaGenUi([oversizedLegacy])[0];
  assert.equal(bounded.surface.data.fields[0].value.length, 1_000);
  assert.match(bounded.content, /Recorded pdf result/, "Canonical data survives an oversized serialized legacy table");
  assert.deepEqual(projectPraxaGenUi([{ ...pdf, sources: [{ ...source, url: "javascript:alert(1)" }] }]), []);
});

test("coordinate projection wraps the antimeridian and map/list share stable place selection", async t => {
  const points = projectNativePlaceCoordinates([{ id: "east", latitude: 10, longitude: 179.99 }, { id: "west", latitude: 10, longitude: -179.99 }]);
  assert.ok(points.every(point => point.x >= 40 && point.x <= 440 && point.y === 130));
  const stateScope = { accountKey: "native-place-account", conversationId: "native-chat", messageId: "native-place-message", blockId: "native-place-block" };
  const punctuated = { ...places, data: { ...places.data, places: places.data.places.map((place, index) => ({ ...place, id: index === 0 ? "place:first" : "place.second/b" })) } };
  const view = await mount(t, { surface: punctuated, stateScope });
  const marker = view.container.querySelector('[aria-label="Select Second restaurant"]');
  act(() => marker.click());
  assert.equal(view.container.querySelector('.sand-native-ui__place-detail').dataset.placeId, "place.second/b");
  assert.equal(view.container.querySelector('.sand-native-ui__place-choice[aria-pressed="true"]').textContent.includes("Second restaurant"), true);
  await view.update({ surface: { ...punctuated, revision: 2 } });
  assert.equal(view.container.querySelector('.sand-native-ui__place-detail').dataset.placeId, "place.second/b");
  await view.reload();
  assert.equal(view.container.querySelector('.sand-native-ui__place-detail').dataset.placeId, "place.second/b", "Returning to this chat restores its exact place choice");
  await view.update({ stateScope: { ...stateScope, accountKey: "different-native-account" } });
  assert.equal(view.container.querySelector('.sand-native-ui__place-detail').dataset.placeId, "place:first", "Another account cannot inherit the selection");
  await view.update({ stateScope, surface: { ...punctuated, revision: 3, data: { ...punctuated.data, places: [...punctuated.data.places].reverse() } } });
  assert.equal(view.container.querySelector('.sand-native-ui__place-detail').dataset.placeId, "place.second/b", "A changed identity order cannot reinterpret a previous choice index");
});

test("research keeps citations and retrieved times next to their recorded sections", async t => {
  const surface = { ...base, family: "research", data: { title: "Research", query: "Evidence", state: "ready", observedAt: stamp, warnings: ["Limited coverage"],
    sections: [{ title: "One finding", body: "Recorded result", sourceUrls: [source.url] }] } };
  const view = await mount(t, { surface });
  const section = view.container.querySelector('.sand-native-ui__research-section');
  assert.equal(section.querySelector("a").href, source.url);
  assert.equal(section.querySelector("time").dateTime, stamp);
  assert.match(view.container.textContent, /Limited coverage/);
});

test("shopping compares exact products and keyboard tabs expose recorded details", async t => {
  const surface = { ...base, family: "shopping", data: { title: "Laptops", query: "Compare", state: "ready", observedAt: stamp, warnings: [], products: [
    { id: "product-a", title: "Laptop A", url: "https://example.test/a", seller: "Store A", description: "Original description", observedAt: stamp, priceText: "$900", fields: [{ label: "Memory", value: "16 GB" }] },
    { id: "product-b", title: "Laptop B", url: "https://example.test/b", seller: "Store B", description: "Second description", observedAt: stamp }] } };
  const view = await mount(t, { surface, stateScope: { accountKey: "native-shopping-account", conversationId: "native-chat", messageId: "native-shopping-message", blockId: "native-shopping-block" } });
  assert.equal(view.container.querySelectorAll("th[data-product-id]").length, 2);
  assert.match(view.container.textContent, /Not provided/);
  const tabs = view.container.querySelectorAll('[role="tab"]');
  act(() => tabs[0].dispatchEvent(new browser.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
  assert.equal(tabs[1].getAttribute("aria-selected"), "true");
  assert.match(view.container.querySelector('[role="tabpanel"]').textContent, /Original description/);
  await view.reload();
  assert.equal(view.container.querySelector('[role="tab"][aria-selected="true"]').textContent, "Product details", "Returning to the chat restores the selected view");
});

test("artifact and governed action controls use only supplied owners; unknown effects cannot repeat", async t => {
  const action = { actionId: "action-fill", kind: "pdf.fill", label: "Fill document", operationId: "operation-original", resourceId: "artifact-original", resourceRevision: 1, surfaceRevision: 1, expiresAt: "2099-01-01T00:00:00Z" };
  const surface = { ...pdf, actions: [action] };
  const inert = await mount(t, { surface });
  assert.equal(inert.container.querySelectorAll("button").length, 0);
  const calls = [], files = [];
  const active = await mount(t, { surface, onOpenArtifact: async artifact => files.push(artifact), onAction: async (received, parent) => { calls.push({ received, parent }); return { status: "outcome_unknown", operationId: action.operationId }; } });
  const buttons = [...active.container.querySelectorAll("button")];
  await act(async () => buttons.find(button => button.textContent === "Open").click());
  assert.equal(files[0].artifactId, "artifact-original");
  const effect = buttons.find(button => button.textContent === "Fill document");
  await act(async () => effect.click());
  assert.equal(calls[0].received.actionId, "action-fill"); assert.equal(calls[0].parent.surfaceId, surface.surfaceId);
  assert.match(active.container.textContent, /outcome is unknown/); assert.equal(effect.disabled, true);
  await act(async () => effect.click()); assert.equal(calls.length, 1);
});

test("expired and unsettled recorded results never pretend completion or permit expired actions", async t => {
  const pending = { ...base, family: "places", data: { permitId: "permit-recorded", provider: "apple_maps", query: "Dinner", state: "pending", places: [], expiresAt: "2000-01-01T00:00:00Z" } };
  const view = await mount(t, { surface: pending });
  assert.match(view.container.textContent, /deadline passed; awaiting an updated result/);
  const expired = { ...pdf, actions: [{ actionId: "action-expired", kind: "pdf.fill", label: "Expired action", operationId: "operation-original", resourceId: "artifact-original", resourceRevision: 1, surfaceRevision: 1, expiresAt: "2000-01-01T00:00:00Z" }] };
  const effect = await mount(t, { surface: expired, onAction: async () => { throw new Error("Must not run"); } });
  assert.equal(effect.container.querySelector("button").disabled, true);
});
