import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";
import { Window } from "happy-dom";

const directory = await mkdtemp(path.join(os.tmpdir(), "praxa-approval-choices-"));
const output = path.join(directory, "actions.cjs");
test.after(() => rm(directory, { recursive: true, force: true }));
await build({ stdin: { contents: `
export { resolveLocalToolPermissionAction } from "./frontend/src/recovered/features/permissions/local-tool/view.tsx";
export { createLocalToolPermissionStore } from "./frontend/src/recovered/features/permissions/local-tool/store.ts";
export { createLocalPermissionPolicyResource } from "./frontend/src/recovered/features/permissions/local-tool/policy.ts";
export { prepareFullAccessConfirmation, fullAccessConfirmationStatus, confirmFullAccess } from "./frontend/src/recovered/features/permissions/local-tool/full-access-confirmation.ts";
export { createAutoReviewApprovalActions } from "./frontend/src/recovered/features/conversation/cards/transcript-card/auto-review-actions.ts";
export { projectTranscriptCardEntry } from "./frontend/src/recovered/features/conversation/cards/transcript-card/protocol.ts";
export { projectTranscriptEntry } from "./frontend/src/production/model.ts";
export { localToolPermissionPresentation, projectLocalToolPermissionAsk } from "./frontend/src/recovered/features/permissions/local-tool/ask.ts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ApprovalCardBody } from "./frontend/src/recovered/features/permissions/approval-presentation.tsx";
import { LocalToolPermissionHeading, LocalToolPermissionDetails } from "./frontend/src/recovered/features/permissions/local-tool/ask-presentation.tsx";
import { TranscriptCardLeafProvider } from "./frontend/src/recovered/features/conversation/cards/transcript-card/views/shared.tsx";
import { AutoReviewApprovalTranscriptCard } from "./frontend/src/recovered/features/conversation/cards/transcript-card/views/auto-review-approval.tsx";
import { LocalToolPermissionTranscriptCard } from "./frontend/src/recovered/features/conversation/cards/transcript-card/views/local-tool-permission.tsx";
export function renderLocalPermissionPresentation(ask, historical = false) {
  return renderToStaticMarkup(createElement(ApprovalCardBody, {},
    createElement(LocalToolPermissionHeading, { ask, titleId: "local-title", state: ask.status, status: ask.status }),
    createElement(LocalToolPermissionDetails, { ask, historical })));
}
export function renderApprovalAvailability({ unavailable = false, missingLocalHandler = false, stale = false, controllerResolution, controllerState, hasRule = true, proposedRule = "Allow reading the current directory", command, reviewReason } = {}) {
  let ownersCreated = 0;
  const reason = "This approval request is unavailable on the current computer.";
  const providers = { scope: { accountSlot: "account-a", agentId: "agent-a" }, widgetInteractions: null, cloudAgents: null,
    approvalUnavailable: unavailable ? { autoReview: reason, localTool: reason } : undefined,
    autoReviewApproval: () => { ownersCreated += 1; return { getState: () => controllerState ?? (controllerResolution == null ? { status: "pending" } : { status: "settled", resolution: controllerResolution }), subscribe: () => () => {}, resolve: async () => { throw new Error("No render-time resolution"); }, dispose: () => {} }; },
    localToolPermissionStore: { snapshots: { get: () => ({ status: "ready", value: "ask" }), subscribe: () => () => {} }, ceilingSnapshots: { get: () => ({ status: "ready", value: null }), subscribe: () => () => {} }, load: async () => {}, loadCeiling: async () => {} },
    resolveLocalToolPermission: missingLocalHandler ? undefined : async () => { throw new Error("No render-time resolution"); },
  };
  const review = { kind: "send-message", id: "review-entry", message: { type: "auto-review-approval", approval: { requestId: "review-request", status: "pending", surface: "host_shell", summary: "pwd", ...(hasRule ? { proposedRule } : {}), ...(command === undefined ? {} : { command }), ...(reviewReason === undefined ? {} : { reason: reviewReason }) } } };
  const local = { kind: "send-message", id: "local-entry", message: { type: "local-tool-permission", ask: { requestId: "local-request", status: "pending", action: { command: "pwd" }, target: "local" } } };
  const markup = renderToStaticMarkup(createElement(TranscriptCardLeafProvider, { value: providers },
    createElement(AutoReviewApprovalTranscriptCard, { entry: review, isStale: stale }), createElement(LocalToolPermissionTranscriptCard, { entry: local, isStale: stale })));
  return { markup, ownersCreated };
}
`, resolveDir: process.cwd(), loader: "tsx" }, outfile: output, bundle: true, format: "cjs", platform: "node", target: "node22", jsx: "automatic", loader: { ".css": "empty" } });
const { resolveLocalToolPermissionAction, createLocalToolPermissionStore, createLocalPermissionPolicyResource, prepareFullAccessConfirmation, fullAccessConfirmationStatus, confirmFullAccess, createAutoReviewApprovalActions, renderApprovalAvailability, projectTranscriptCardEntry, projectTranscriptEntry, localToolPermissionPresentation, projectLocalToolPermissionAsk, renderLocalPermissionPresentation } = await import(pathToFileURL(output).href);

const request = { entryId: "entry-a", agentId: "agent-a", ask: { requestId: "request-a", status: "pending", action: { command: "pwd" }, target: "local" } };
const instructions = { isEnabled: true, allowInstructions: [], blockInstructions: [] };

const renderedControls = markup => [...markup.matchAll(/<button\b([^>]*)>/gu)].map(match => match[1]);
const isDisabled = attributes => /\sdisabled=""/u.test(attributes);
const reviewCardMarkup = markup => markup.slice(0, markup.indexOf("</section>") + "</section>".length);
function assertNoEnabledControls(markup) {
  const controls = renderedControls(markup);
  assert.ok(controls.length > 0, "Unavailable decisions retain actual disabled controls");
  assert.ok(controls.every(isDisabled), "No rendered decision or options trigger may enable a stale/unavailable action");
}

test("stale approval history offers no actions and retains confirmed outcomes", () => {
  const stale = renderApprovalAvailability({ stale: true });
  assert.equal(stale.ownersCreated, 1);
  assertNoEnabledControls(stale.markup);
  assert.doesNotMatch(stale.markup, /aria-label="Approval choices"/);
  assert.match(stale.markup, /no longer current/);
  const current = renderApprovalAvailability();
  assert.equal(current.ownersCreated, 1);
  assert.ok(renderedControls(current.markup).length > 0);
  assert.ok(renderedControls(current.markup).every(attributes => !isDisabled(attributes)));
  for (const [resolution, status] of [["approved", "Allowed once"], ["always", "Always allowed"], ["denied", "Denied"]]) {
    const confirmed = renderApprovalAvailability({ stale: true, controllerResolution: resolution });
    assert.match(confirmed.markup, new RegExp(status));
    assert.doesNotMatch(confirmed.markup, /aria-label="Approval choices"/);
    assertNoEnabledControls(confirmed.markup);
  }
});

test("unavailable approval handlers never create action owners or expose enabled choices", () => {
  const blocked = renderApprovalAvailability({ unavailable: true });
  assert.equal(blocked.ownersCreated, 0);
  assertNoEnabledControls(blocked.markup);
  assert.match(blocked.markup, /This approval request is unavailable on the current computer/);
  const supported = renderApprovalAvailability();
  assert.equal(supported.ownersCreated, 1);
  assert.ok(renderedControls(supported.markup).length > 0);
  assert.ok(renderedControls(supported.markup).every(attributes => !isDisabled(attributes)));
  const missing = renderApprovalAvailability({ missingLocalHandler: true });
  assert.match(missing.markup, /Requested action/);
  assert.match(missing.markup, /This request cannot be answered from this chat/);
  assert.doesNotMatch(missing.markup, /aria-label="Permission choices"/);
});

test("pending approval announces its question and settled receipts keep one status owner", async t => {
  const browser = new Window({ url: "https://approval-heading.test" });
  t.after(() => browser.happyDOM.close());
  const request = { command: "printf '%s' 'exact requested command'", reviewReason: "Run the requested command after reviewing its contents." };
  const cardFor = (options = {}) => {
    const container = browser.document.createElement("div");
    container.innerHTML = reviewCardMarkup(renderApprovalAvailability({ ...request, ...options }).markup);
    const card = container.querySelector("section");
    assert.ok(card);
    return card;
  };
  const headingFor = card => {
    const headings = card.querySelectorAll(".sand-approval-heading");
    assert.equal(headings.length, 1);
    return headings[0];
  };
  const pending = cardFor(), heading = headingFor(pending);
  assert.equal(heading.getAttribute("role"), "alert", "A genuinely pending request announces its actual heading");
  assert.equal(heading.getAttribute("aria-atomic"), "true");
  assert.equal(heading.querySelector("h3").textContent, "Allow the agent to run this command?");
  assert.equal(heading.querySelector('[role="status"]'), null, "The generic pending heading status cannot create a second live announcement");
  assert.equal(heading.querySelector('[aria-hidden="true"].sand-approval-visually-hidden').textContent, "Needs approval");
  for (const selector of ["dl.sand-approval-reason", ".sand-approval-command-preview", "details.sand-approval-history", ".sand-approval-detail", '.sand-approval-detail > [role="status"]']) {
    const detail = pending.querySelector(selector);
    assert.ok(detail, `The actual pending card must render ${selector}`);
    assert.equal(heading.contains(detail), false, "Reason, command and separate copy feedback stay outside the atomic question");
    assert.equal(detail.closest('[role="alert"]'), null);
  }
  assert.equal(heading.querySelector("pre, code, details, dl"), null);

  for (const [resolution, status] of [["approved", "Allowed once"], ["always", "Always allowed"], ["denied", "Denied"]]) {
    const settled = cardFor({ controllerResolution: resolution }), settledHeading = headingFor(settled);
    assert.equal(settledHeading.getAttribute("role"), null, "A confirmed receipt no longer announces an actionable question");
    const owners = settledHeading.querySelectorAll('[role="status"]');
    assert.equal(owners.length, 1);
    assert.equal(owners[0].getAttribute("aria-live"), "polite");
    assert.equal(owners[0].getAttribute("aria-atomic"), "true");
    assert.equal(owners[0].textContent, status);
    const copyFeedback = settled.querySelector('.sand-approval-detail > [role="status"]');
    assert.ok(copyFeedback); assert.equal(settledHeading.contains(copyFeedback), false);
  }
  for (const [blocked, status] of [[{ unavailable: true }, "Unavailable"], [{ stale: true }, "No longer current"]]) {
    const inactiveHeading = headingFor(cardFor(blocked));
    assert.equal(inactiveHeading.getAttribute("role"), null, "A stale or unavailable request does not announce itself as newly actionable");
    const owners = inactiveHeading.querySelectorAll('[role="status"]');
    assert.equal(owners.length, 1);
    assert.equal(owners[0].getAttribute("aria-live"), "polite");
    assert.equal(owners[0].getAttribute("aria-atomic"), "true");
    assert.equal(owners[0].textContent, status);
  }
});

test("local permission projection retains genuine allowed receipts and exact optional reasons", () => {
  const action = "send-input";
  const target = "  y\n";
  const description = "  Confirm the requested input.\nKeep the supplied explanation.  ";
  const entry = { kind: "send-message", id: "local-real", timestampMs: 123, permissionScope: "account-a:local:7", permissionScopeRevision: 7, message: { type: "local-tool-permission", ask: { requestId: "local-request", status: "allowed", action, target, description } } };
  const projected = projectTranscriptCardEntry(entry);
  assert.ok(projected);
  assert.deepEqual(projected.message.ask, { requestId: "local-request", status: "allowed", action, target, description });
  assert.deepEqual(projectLocalToolPermissionAsk(entry.message.ask), projected.message.ask);
  const production = projectTranscriptEntry(entry, 0, "Agent", "agent-a");
  assert.ok(production);
  assert.equal(production.kind, "local-tool-permission");
  assert.deepEqual(production.ask, projected.message.ask);
  assert.equal(production.agentId, "agent-a");
  assert.equal(production.permissionScope, entry.permissionScope);
  assert.equal(production.permissionScopeRevision, entry.permissionScopeRevision);
  const opaqueAction = Object.freeze({ command: "pwd" });
  const opaqueTarget = Object.freeze({ resource: "local" });
  const compatibilityEntry = { ...entry, message: { ...entry.message, ask: { ...entry.message.ask, action: opaqueAction, target: opaqueTarget } } };
  const compatibility = projectTranscriptEntry(compatibilityEntry, 0, "Agent", "agent-a");
  assert.equal(compatibility.ask.action, opaqueAction);
  assert.equal(compatibility.ask.target, opaqueTarget);
  assert.equal(compatibility.ask.description, description);
  assert.match(renderLocalPermissionPresentation(projected.message.ask), /Confirm the requested input/);
  const linkReason = "  Review https://example.test/review?first=a&second=b#details),.;:!? and http://example.test/local#tab. Keep javascript:alert(1) and ftp://example.test/ignored as text.  ";
  const linked = projectTranscriptCardEntry({ ...entry, message: { ...entry.message, ask: { ...entry.message.ask, description: linkReason } } });
  assert.equal(linked.message.ask.description, linkReason);
  const linkMarkup = renderLocalPermissionPresentation(linked.message.ask);
  assert.deepEqual([...linkMarkup.matchAll(/<a\b[^>]*\bhref="([^"]*)"/gu)].map(match => match[1]), ["https://example.test/review?first=a&amp;second=b#details", "http://example.test/local#tab"]);
  const renderedReason = linkMarkup.match(/<dd\b[^>]*>([\s\S]*?)<\/dd>/u)?.[1];
  assert.ok(renderedReason);
  assert.equal(renderedReason.replace(/<[^>]*>/gu, "").replace(/&amp;/gu, "&"), linkReason);
  assert.doesNotMatch(linkMarkup, /href="(?:javascript|ftp):/u);
  for (const status of ["pending", "allowed", "always", "never", "denied", "expired", "allow-once"]) {
    assert.equal(projectTranscriptCardEntry({ ...entry, message: { ...entry.message, ask: { ...entry.message.ask, status } } }).message.ask.status, status);
  }
  assert.equal(projectTranscriptCardEntry({ ...entry, message: { ...entry.message, ask: { ...entry.message.ask, status: "approved" } } }), null);
  const { description: _description, ...withoutDescription } = entry.message.ask;
  assert.equal(Object.hasOwn(projectTranscriptCardEntry({ ...entry, message: { ...entry.message, ask: withoutDescription } }).message.ask, "description"), false);
  assert.equal(projectTranscriptCardEntry({ ...entry, message: { ...entry.message, ask: { ...withoutDescription, description: "" } } }).message.ask.description, "");
  for (const malformed of [null, false, 1, {}, []]) {
    const invalid = { ...entry, message: { ...entry.message, ask: { ...withoutDescription, description: malformed } } };
    assert.equal(projectTranscriptCardEntry(invalid), null);
    assert.equal(projectTranscriptEntry(invalid, 0, "Agent", "agent-a"), null);
    assert.equal(projectLocalToolPermissionAsk(invalid.message.ask), null);
  }
  for (const requestId of ["", " \n", 1]) assert.equal(projectLocalToolPermissionAsk({ ...entry.message.ask, requestId }), null);
});

test("local permission presentation classifies only exact known actions and preserves input bytes", () => {
  const target = "  printf 'requested'\n";
  const command = Object.freeze({ requestId: "command-request", status: "pending", action: "run-command", target, description: "Run the explicitly requested operation." });
  assert.deepEqual(localToolPermissionPresentation(command), { kind: "run-command", identity: "terminal", title: "Run a command on your computer?", preview: { label: "Requested command", value: target } });
  const commandMarkup = renderLocalPermissionPresentation(command);
  assert.match(commandMarkup, /aria-label="Requested command"/);
  assert.match(commandMarkup, /Run the explicitly requested operation/);
  assert.match(commandMarkup, /<summary>View requested action<\/summary>/);
  const input = { ...command, action: "send-input", target: "  yes\n" };
  assert.deepEqual(localToolPermissionPresentation(input), { kind: "send-input", identity: "terminal", title: "Send input to a command on your computer?", preview: { label: "Input", value: input.target } });
  const inputMarkup = renderLocalPermissionPresentation(input);
  assert.match(inputMarkup, /aria-label="Input"/);
  assert.doesNotMatch(inputMarkup, /aria-label="Requested command"|aria-label="Command preview"/);
  assert.match(inputMarkup, /<code>  yes\n<\/code>/);
  for (const [action, title] of [["read-file", "Read a file on your computer?"], ["list-directory", "List a directory on your computer?"], ["write-file", "Write a file on your computer?"]]) {
    assert.deepEqual(localToolPermissionPresentation({ action, target }), { kind: action, identity: "permissions", title });
  }
  for (const action of [Object.freeze({ command: "pwd" }), "RUN-COMMAND", " run-command", "custom-operation"]) {
    const ask = { ...command, action };
    assert.deepEqual(localToolPermissionPresentation(ask), { kind: "unknown", identity: "permissions", title: "Allow this local action?" });
    const markup = renderLocalPermissionPresentation(ask);
    assert.match(markup, /Permissions/);
    assert.doesNotMatch(markup, /Terminal|aria-label="Requested command"/);
    assert.match(markup, /Requested action/);
    assert.match(markup, /Target/);
  }
  for (const target of ["", " \n", { command: "pwd" }]) assert.equal(localToolPermissionPresentation({ action: "run-command", target }).preview, undefined);
  const historical = renderLocalPermissionPresentation(command, true);
  assert.match(historical, /<details[^>]*><summary>View requested action<\/summary>/);
  assert.match(historical, /Run the explicitly requested operation/);
  assert.doesNotMatch(historical, /aria-label="Requested command"/);
});

test("auto-review offers Always only for an available rule and retains uncertain choice fences", () => {
  for (const options of [{ hasRule: false }, { proposedRule: " \n" }]) {
    const { markup, ownersCreated } = renderApprovalAvailability(options);
    assert.equal(ownersCreated, 1);
    assert.match(markup, /aria-label="Allow this action once"/);
    assert.match(markup, /aria-label="Deny this action"/);
    assert.doesNotMatch(markup, /aria-label="(?:Retry: )?Always allow matching actions"/);
    assert.doesNotMatch(reviewCardMarkup(markup), /aria-label="Approval options"/);
  }
  const withRule = reviewCardMarkup(renderApprovalAvailability().markup);
  assert.match(withRule, /aria-label="Approval options"/);
  assert.match(withRule, /aria-label="Allow this action once"/);
  assert.doesNotMatch(withRule, /role="menuitem(?:radio|checkbox)"|aria-checked=/);
  const retry = renderApprovalAvailability({ hasRule: false, controllerState: { status: "failed", resolution: "always", retryOnly: true, error: new Error("Unconfirmed") } });
  assertNoEnabledControls(reviewCardMarkup(retry.markup));
  assert.match(retry.markup, /Retry the same choice/);
  const retryWithRule = reviewCardMarkup(renderApprovalAvailability({ controllerState: { status: "failed", resolution: "always", retryOnly: true, error: new Error("Unconfirmed") } }).markup);
  const retryControls = renderedControls(retryWithRule);
  assert.ok(retryControls.filter(attributes => /\sdata-resolution=/u.test(attributes)).every(isDisabled), "A saved uncertain Always decision cannot become once or deny");
  assert.ok(retryControls.some(attributes => /aria-label="Approval options"/u.test(attributes) && !isDisabled(attributes)), "The original genuine retry option remains reachable while primary is disabled");
  const saving = renderApprovalAvailability({ controllerState: { status: "submitting", resolution: "always" } });
  assertNoEnabledControls(reviewCardMarkup(saving.markup));
  assert.match(saving.markup, /Saving…/);
});

const permissionPolicy = (overrides = {}) => ({
  scopeId: "account-a:e2b:1", scope: "local", runtime: "e2b", choice: "ask", effectivePermission: "ask", ceiling: null,
  localEffect: "applied", canonicalApprovalPolicy: "server-managed", reviewerAvailable: false,
  hostSync: { status: "unconfirmed", permission: null }, ...overrides,
});

test("full access confirmation defers writes until the reviewed scope is confirmed", async () => {
  const calls = [];
  let release;
  const resource = createLocalPermissionPolicyResource({ policy: async () => permissionPolicy(), setPolicy: (...args) => {
    calls.push(args); return new Promise(resolve => { release = resolve; });
  } }, { isCurrent: () => true });
  await resource.load();
  const confirmation = prepareFullAccessConfirmation(resource.snapshots.get());
  assert.ok(confirmation);
  assert.equal(fullAccessConfirmationStatus(confirmation, resource.snapshots.get()), "ready");
  assert.deepEqual(calls, []);
  const saving = confirmFullAccess(resource, confirmation);
  assert.equal(fullAccessConfirmationStatus(confirmation, resource.snapshots.get()), "checking");
  assert.throws(() => confirmFullAccess(resource, confirmation), /Wait for their status/);
  await Promise.resolve();
  assert.deepEqual(calls, [["always", confirmation.scopeId]]);
  release(permissionPolicy({ choice: "always", effectivePermission: "always" }));
  const receipt = await saving;
  assert.equal(receipt.choice, "always");
  assert.equal(receipt.canonicalApprovalPolicy, "server-managed");
  assert.equal(receipt.reviewerAvailable, false);
  assert.equal(prepareFullAccessConfirmation(resource.snapshots.get()), null);
  resource.dispose();
});

test("full access confirmation rejects changed scopes, admin limits, and interrupted policy reads", async () => {
  for (const [changed, expected] of [
    [{ scopeId: "account-b:e2b:2" }, "changed"],
    [{ runtime: "local-docker" }, "changed"],
    [{ ceiling: "ask" }, "restricted"],
    [{ choice: "never", effectivePermission: "never" }, "changed"],
    [{ ceiling: "always" }, "changed"],
  ]) {
    let policy = permissionPolicy();
    let writes = 0;
    const resource = createLocalPermissionPolicyResource({ policy: async () => policy, setPolicy: async () => { writes += 1; assert.fail("Stale confirmation must not dispatch"); } }, { isCurrent: () => true });
    await resource.load();
    const confirmation = prepareFullAccessConfirmation(resource.snapshots.get());
    policy = permissionPolicy(changed);
    await resource.refresh();
    assert.equal(fullAccessConfirmationStatus(confirmation, resource.snapshots.get()), expected);
    assert.throws(() => confirmFullAccess(resource, confirmation));
    assert.equal(writes, 0);
    if (expected === "restricted") assert.equal(prepareFullAccessConfirmation(resource.snapshots.get()), null);
    resource.dispose();
  }
  let readFails = false, release;
  let writes = 0;
  const resource = createLocalPermissionPolicyResource({ policy: () => readFails ? new Promise((_resolve, reject) => { release = reject; }) : Promise.resolve(permissionPolicy()), setPolicy: async () => { writes += 1; assert.fail("Unconfirmed policy must not dispatch"); } }, { isCurrent: () => true });
  assert.equal(prepareFullAccessConfirmation(resource.snapshots.get()), null);
  await resource.load();
  const confirmation = prepareFullAccessConfirmation(resource.snapshots.get());
  readFails = true;
  const refresh = resource.refresh();
  assert.equal(fullAccessConfirmationStatus(confirmation, resource.snapshots.get()), "checking");
  assert.throws(() => confirmFullAccess(resource, confirmation));
  await Promise.resolve();
  release(new Error("Disconnected"));
  await refresh;
  assert.equal(fullAccessConfirmationStatus(confirmation, resource.snapshots.get()), "unavailable");
  assert.throws(() => confirmFullAccess(resource, confirmation));
  assert.equal(writes, 0);
  resource.dispose();
});

test("permission policy sends the exact saved choice with its authoritative scope token", async () => {
  const calls = [];
  const limited = permissionPolicy({ choice: "always", effectivePermission: "ask", ceiling: "ask" });
  const resource = createLocalPermissionPolicyResource({ policy: async () => limited, setPolicy: async (...args) => {
    calls.push(args); return permissionPolicy({ choice: "never", effectivePermission: "never", ceiling: "ask" });
  } }, { isCurrent: () => true });
  await resource.load();
  assert.equal(resource.snapshots.get().value.effectivePermission, "ask");
  assert.equal(resource.snapshots.get().value.choice, "always");
  await resource.setPermission("never");
  assert.deepEqual(calls, [["never", limited.scopeId]]);
  assert.equal(resource.snapshots.get().value.canonicalApprovalPolicy, "server-managed");
  resource.dispose();
});

test("permission policy serializes choices and retains the last confirmed setting while saving", async () => {
  let release;
  const calls = [];
  const resource = createLocalPermissionPolicyResource({ policy: async () => permissionPolicy(), setPolicy: (...args) => {
    calls.push(args); return new Promise(resolve => { release = resolve; });
  } }, { isCurrent: () => true });
  await resource.load();
  const chosen = resource.setPermission("always");
  assert.equal(resource.setPermission("never"), chosen);
  assert.deepEqual(resource.snapshots.get(), { status: "saving", previous: permissionPolicy(), requested: "always" });
  await Promise.resolve();
  release(permissionPolicy({ choice: "always", effectivePermission: "always" }));
  await chosen;
  assert.equal(calls.length, 1);
  assert.equal(resource.snapshots.get().value.effectivePermission, "always");
  resource.dispose();
});

test("permission policy requires a status refresh after an unconfirmed mutation", async () => {
  let saved = permissionPolicy();
  let writes = 0;
  const resource = createLocalPermissionPolicyResource({ policy: async () => saved, setPolicy: async () => {
    writes += 1;
    saved = permissionPolicy({ choice: "always", effectivePermission: "always" });
    throw new Error("transport lost after persistence");
  } }, { isCurrent: () => true });
  await resource.load();
  await assert.rejects(resource.setPermission("always"));
  assert.equal(resource.snapshots.get().status, "failed");
  assert.equal(resource.snapshots.get().previous.choice, "ask");
  await assert.rejects(resource.setPermission("never"));
  assert.equal(writes, 1);
  await resource.refresh();
  assert.equal(resource.snapshots.get().value.choice, "always");
  assert.equal(resource.snapshots.get().value.hostSync.status, "unconfirmed");
  resource.dispose();
});

test("permission policy rejects mismatched scope receipts and fences account changes before dispatch", async () => {
  let current = true;
  let writes = 0;
  const resource = createLocalPermissionPolicyResource({ policy: async () => permissionPolicy(), setPolicy: async () => {
    writes += 1; return permissionPolicy({ scopeId: "account-b:e2b:2", choice: "always", effectivePermission: "always" });
  } }, { isCurrent: () => current });
  await resource.load();
  await assert.rejects(resource.setPermission("always"));
  assert.equal(resource.snapshots.get().status, "failed");
  await resource.refresh();
  const choice = resource.setPermission("always");
  current = false;
  await assert.rejects(choice);
  assert.equal(writes, 1);
  resource.dispose();
});

test("permission policy does not publish a read after its resource is disposed", async () => {
  let release;
  const resource = createLocalPermissionPolicyResource({ policy: () => new Promise(resolve => { release = resolve; }), setPolicy: async () => assert.fail("No mutation") }, { isCurrent: () => true });
  const load = resource.load();
  await Promise.resolve();
  resource.dispose();
  release(permissionPolicy({ choice: "always", effectivePermission: "always" }));
  await load;
  assert.equal(resource.snapshots.get().status, "loading");
});

test("malformed local permission receipts never approve a standing request", async () => {
  const store = createLocalToolPermissionStore({ get: async () => "ask", ceiling: async () => null, set: async () => undefined, recordApproval: async () => assert.fail("No one-time fallback"), clearApprovals: async () => {} });
  await store.load();
  await assert.rejects(resolveLocalToolPermissionAction({ request, resolution: "always", store, resolveLocalToolPermission: async () => assert.fail("No unconfirmed approval") }));
  assert.equal(store.snapshots.get().status, "failed");
  assert.equal(store.snapshots.get().previous, "ask");
  store.dispose();
});

test("local permission choices preserve the exact decision and scope", async () => {
  for (const resolution of ["always", "allow-once", "never", "deny"]) {
    const calls = [];
    await resolveLocalToolPermissionAction({ request, resolution, store: {
      setPermission: async value => { calls.push(["persist", value]); return value; },
      recordApproval: async (...args) => { calls.push(["once", ...args]); },
    }, resolveLocalToolPermission: async value => { calls.push(["resolve", value]); } });
    assert.deepEqual(calls.at(-1), ["resolve", { entryId: "entry-a", requestId: "request-a", agentId: "agent-a", resolution }]);
    assert.equal(calls.some(([kind]) => kind === "persist"), resolution === "always" || resolution === "never");
    assert.equal(calls.some(([kind]) => kind === "once"), resolution === "allow-once");
  }
});

test("failed or policy-constrained saved choices never downgrade to a one-time decision", async () => {
  for (const resolution of ["always", "never"]) {
    for (const setPermission of [async () => { throw new Error("save failed"); }, async () => "ask"]) {
      await assert.rejects(resolveLocalToolPermissionAction({ request, resolution, store: { setPermission, recordApproval: async () => assert.fail("No one-time fallback") }, resolveLocalToolPermission: async () => assert.fail("No fallback resolution") }));
    }
  }
  await assert.rejects(resolveLocalToolPermissionAction({ request: { ...request, agentId: null }, resolution: "always", store: { setPermission: async () => assert.fail("No global mutation without a chat") }, resolveLocalToolPermission: async () => assert.fail("No unscoped resolution") }));
});

function reviewFixture(overrides = {}) {
  const calls = [];
  const resource = { snapshots: { get: () => ({ status: "ready", value: instructions }), subscribe: () => () => {} }, load: async () => {}, setInstructions: async value => { calls.push(["persist", value]); }, ...overrides };
  const actions = createAutoReviewApprovalActions({ entryId: "entry-a", requestId: "request-a", agentId: "agent-a", status: "pending", proposedRule: "Allow reading the current directory" }, { instructions: resource, resolver: { resolveAutoReviewApproval: async value => { calls.push(["resolve", value]); return "resolved"; } } });
  return { actions, calls, resource };
}

test("auto-review once and deny send their selected decisions without changing saved rules", async () => {
  for (const resolution of ["approved", "denied"]) {
    const { actions, calls } = reviewFixture();
    assert.deepEqual(await actions.resolve(resolution), { status: "settled", resolution });
    assert.deepEqual(calls, [["resolve", { entryId: "entry-a", requestId: "request-a", agentId: "agent-a", resolution }]]);
  }
});

test("auto-review Always requires persistence and can retry after a save failure", async () => {
  let fail = true;
  const { actions, calls, resource } = reviewFixture();
  resource.setInstructions = async value => { if (fail) throw new Error("save failed"); calls.push(["persist", value]); };
  const failed = await actions.resolve("always");
  assert.equal(failed.status, "failed");
  assert.equal(failed.resolution, "always");
  assert.deepEqual(calls, []);
  fail = false;
  assert.deepEqual(await actions.resolve("always"), { status: "settled", resolution: "always" });
  assert.deepEqual(calls.map(([kind]) => kind), ["persist", "resolve"]);
  assert.deepEqual(calls[0][1].allowInstructions, ["Allow reading the current directory"]);
  assert.equal(calls[1][1].resolution, "approved");
});

test("auto-review pending choices cannot be replaced by a second click", async () => {
  let release;
  const { actions, calls } = reviewFixture({ load: () => new Promise(resolve => { release = resolve; }) });
  const chosen = actions.resolve("always");
  const second = actions.resolve("denied");
  assert.equal(second, chosen);
  assert.deepEqual(actions.getState(), { status: "submitting", resolution: "always" });
  release();
  assert.deepEqual(await chosen, { status: "settled", resolution: "always" });
  assert.equal(calls.filter(([kind]) => kind === "resolve").length, 1);
});

test("auto-review Always cannot save a rule after its request owner is disposed", async () => {
  let loads = 0;
  const beforeLoad = reviewFixture({ load: async () => { loads += 1; } });
  beforeLoad.actions.subscribe(() => {
    if (beforeLoad.actions.getState().status === "submitting") beforeLoad.actions.dispose();
  });
  await beforeLoad.actions.resolve("always");
  assert.equal(loads, 0, "A replacement during pending feedback prevents even the old settings read");
  assert.deepEqual(beforeLoad.calls, [], "The disposed request cannot save a rule or send an approval");

  let release;
  const whileLoading = reviewFixture({ load: () => new Promise(resolve => { release = resolve; }) });
  const pending = whileLoading.actions.resolve("always");
  assert.deepEqual(whileLoading.actions.getState(), { status: "submitting", resolution: "always" });
  whileLoading.actions.dispose();
  release();
  await pending;
  assert.deepEqual(whileLoading.calls, [], "A late settings read cannot write or approve for an old request/account owner");
});

test("unavailable auto-review settings do not approve the action", async () => {
  const { actions, calls } = reviewFixture({ snapshots: { get: () => ({ status: "failed", previous: instructions }), subscribe: () => () => {} } });
  assert.equal((await actions.resolve("always")).status, "failed");
  assert.deepEqual(calls, []);
});

test("an unconfirmed saved Always choice only retries the same scoped decision", async () => {
  let fail = true;
  const resolutions = [];
  const actions = createAutoReviewApprovalActions({ entryId: "entry-a", requestId: "request-a", agentId: "agent-a", status: "pending", proposedRule: "Allow reading the current directory" }, {
    instructions: { snapshots: { get: () => ({ status: "ready", value: instructions }), subscribe: () => () => {} }, load: async () => {}, setInstructions: async () => {} },
    resolver: { resolveAutoReviewApproval: async value => { resolutions.push(value); if (fail) throw new Error("connection lost"); return "resolved"; } },
  });
  const failed = await actions.resolve("always");
  assert.equal(failed.status, "failed");
  assert.equal(failed.retryOnly, true);
  assert.equal(await actions.resolve("denied"), failed);
  assert.equal(resolutions.length, 1);
  fail = false;
  assert.deepEqual(await actions.resolve("always"), { status: "settled", resolution: "always" });
  assert.deepEqual(resolutions[1], resolutions[0]);
});
