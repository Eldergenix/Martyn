import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-message-delivery-"));
after(() => rm(temporary, { recursive: true, force: true }));
const outfile = path.join(temporary, "delivery.mjs");
await build({ stdin: { contents: `
  export * from './frontend/src/production/codex-workspace/praxa-message-delivery.ts';
  export { createCoordinatorClient } from './frontend/src/production/coordinator-client.ts';
  export { createTranscriptAcknowledgementController } from './frontend/src/recovered/features/conversation/workspace/acknowledgement.ts';
`, resolveDir: process.cwd(), loader: "ts" }, bundle: true, outfile, platform: "node", format: "esm", target: "node22", logLevel: "silent" });
const { createCoordinatorClient, withPraxaMessageDeadline, checkPraxaMessageAdmission,
  createTranscriptAcknowledgementController } = await import(pathToFileURL(outfile).href);

function transport() {
  const frames = [], listeners = new Map();
  const port = { postMessage: frame => frames.push(frame), start() {}, close() {},
    addEventListener: (type, listener) => listeners.set(type, listener) };
  const client = createCoordinatorClient({ claim: ({ onPort }) => ({ request: () => onPort(port), release() {} }) });
  const emit = data => listeners.get("message")?.({ data });
  const ready = () => emit({ kind: "lifecycle", phase: "ready", protocolVersion: 1 });
  return { client, frames, emit, ready };
}

test("cancelled readiness never dispatches, and a lost reply settles the exact request", async () => {
  const beforeReady = transport(), first = new AbortController();
  const cancelled = beforeReady.client.call("sendPrompt", { clientNonce: "original" }, { signal: first.signal });
  first.abort(new Error("test cancelled"));
  await assert.rejects(cancelled, /test cancelled/);
  beforeReady.ready(); await Promise.resolve();
  assert.equal(beforeReady.frames.filter(frame => frame.kind === "request").length, 0);
  beforeReady.client.dispose();

  const live = transport(), second = new AbortController(); live.ready();
  const pending = live.client.call("sendPrompt", { clientNonce: "original" }, { signal: second.signal });
  await Promise.resolve();
  const request = live.frames.find(frame => frame.kind === "request");
  second.abort(new Error("lost reply deadline"));
  await assert.rejects(pending, /lost reply deadline/);
  assert.deepEqual(live.frames.find(frame => frame.kind === "cancel"), { kind: "cancel", requestId: request.requestId });
  live.emit({ kind: "reply", requestId: request.requestId, outcome: { status: "ok", value: {} } });
  const status = live.client.call("promptAcceptanceStatus", { clientNonce: "original" });
  await Promise.resolve();
  const next = live.frames.filter(frame => frame.kind === "request").at(-1);
  live.emit({ kind: "reply", requestId: next.requestId, outcome: { status: "ok", value: { outcome: "unknown-durability" } } });
  assert.deepEqual(await status, { outcome: "unknown-durability" });
  live.client.dispose();
});

test("an uninterruptible delivery wait releases the composer as unconfirmed", async () => {
  let signal;
  await assert.rejects(withPraxaMessageDeadline(value => { signal = value; return new Promise(() => {}); }, 10), error => {
    assert.equal(error.code, "admission-unconfirmed"); return true;
  });
  assert.equal(signal.aborted, true);
});

test("recovery reads only the original admission and rejects another account or nonce", async () => {
  const calls = [];
  let result = { outcome: "unknown-durability" };
  const client = { call: async (method, args, options) => { calls.push({ method, args }); assert.ok(options.signal); return result; } };
  const input = { client, accountSlot: "owner", agentId: "chat", clientNonce: "original" };
  assert.deepEqual(await checkPraxaMessageAdmission(input), { status: "unconfirmed" });
  result = { outcome: "found", record: { accountSlot: "owner", agentId: "chat", clientNonce: "original", status: "pending" } };
  assert.deepEqual(await checkPraxaMessageAdmission(input), { status: "unconfirmed" });
  result.record.status = "rejected";
  assert.deepEqual(await checkPraxaMessageAdmission(input), { status: "rejected" });
  result.record = { ...result.record, status: "accepted", acceptedAtMs: 1234 };
  assert.deepEqual(await checkPraxaMessageAdmission(input), { status: "accepted", acceptedAtMs: 1234 });
  result.record.clientNonce = "another";
  await assert.rejects(checkPraxaMessageAdmission(input), /does not match/);
  result.record = { ...result.record, clientNonce: "original", accountSlot: "another-owner" };
  await assert.rejects(checkPraxaMessageAdmission(input), /does not match/);
  assert.ok(calls.every(call => call.method === "promptAcceptanceStatus" && call.args.clientNonce === "original"));
});

test("unconfirmed optimistic messages cannot be retried until definitive admission evidence", () => {
  const acknowledgements = createTranscriptAcknowledgementController();
  acknowledgements.setScope("owner", "chat");
  acknowledgements.insertOptimistic({ accountSlot: "owner", agentId: "chat", nonce: "original", phase: "pending",
    entries: [{ kind: "message", id: "pending-original", clientNonce: "original" }] });
  acknowledgements.markFailed("owner", "original", 123);
  acknowledgements.markUnconfirmed("owner", "original");
  assert.equal(acknowledgements.retryFailed({ accountSlot: "owner", agentId: "chat", nonce: "original", freshNonce: "new",
    entries: [{ kind: "message", id: "pending-new", clientNonce: "new" }] }), false);
  assert.equal(acknowledgements.markDispatching("owner", "original"), false);
  assert.equal(acknowledgements.markAcceptedAwaitingEcho("owner", "original", true), true);
  assert.equal(acknowledgements.getSnapshot().records[0].nonce, "original");
  acknowledgements.ingestTranscriptEvent({ accountSlot: "owner", agentId: "chat", entry: { kind: "message", id: "cloud-message", clientNonce: "original" } });
  assert.equal(acknowledgements.getSnapshot().records.length, 0);
  acknowledgements.dispose();
});

test("canonical baselines retain journal-owned messages before an agent becomes visible", () => {
  const acknowledgements = createTranscriptAcknowledgementController();
  acknowledgements.setScope("owner", "visible-chat");
  const insert = (accountSlot, agentId, id, nonce = "home-send", phase = "accepted-awaiting-echo", attachments = []) => {
    assert.equal(acknowledgements.insertOptimistic({ accountSlot, agentId, nonce, phase,
      entries: [{ kind: "message", id, clientNonce: nonce }, ...attachments.map(id => ({ kind: "user-attachment", id, clientNonce: nonce }))] }), true);
  };
  insert("owner", "visible-chat", "pending-visible");
  insert("owner", "new-chat", "pending-home", "home-send", "accepted-awaiting-echo", ["home-send:attachment-0", "home-send:attachment-1"]);
  insert("another-owner", "new-chat", "pending-another-account");
  const snapshot = acknowledgements.getSnapshot();
  const retained = (baseline = [], accountSlot = "owner", agentId = "new-chat") => [...acknowledgements.getRetainedOptimisticEntryIds({ accountSlot, agentId, baseline })];
  const homeIds = ["pending-home", "home-send:attachment-0", "home-send:attachment-1"];

  assert.deepEqual(retained(), homeIds, "an accepted send survives the first empty tail before selection changes");
  assert.deepEqual(retained([], "owner", "visible-chat"), ["pending-visible"]);
  assert.deepEqual(retained([], "another-owner"), ["pending-another-account"]);
  assert.deepEqual(retained([], "unknown-owner"), []);
  assert.deepEqual(retained([], "owner", "unknown-agent"), []);
  assert.deepEqual(retained([{ kind: "message", id: "unrelated-canonical", clientNonce: "another-send" }]), homeIds);
  assert.deepEqual(retained([{ kind: "user-attachment", id: "pending-home" }]), homeIds, "an ID with a different kind is not the missing message");
  assert.deepEqual(retained([{ kind: "user-attachment", id: "home-send:attachment-0" }]), ["pending-home", "home-send:attachment-1"]);
  assert.deepEqual(retained([
    { kind: "user-attachment", id: "canonical-attachment-0", clientNonce: "home-send" },
    { kind: "user-attachment", id: "canonical-attachment-1", clientNonce: "home-send" },
  ]), homeIds, "attachment echoes cannot acknowledge a still-missing message");
  assert.deepEqual(retained([{ kind: "message", id: "canonical-home", clientNonce: "home-send" }]), []);
  assert.deepEqual(retained([{ kind: "message", id: "canonical-home", clientNonce: "sand-resend-v1:9:home-send:another-attempt" }]), []);
  assert.deepEqual(acknowledgements.getSnapshot(), snapshot, "projection neither switches the visible owner nor mutates its journal");

  insert("owner", "new-chat", "pending-original", "original", "failed");
  const freshNonce = "sand-resend-v1:8:original:attempt-2";
  assert.equal(acknowledgements.retryFailed({ accountSlot: "owner", agentId: "new-chat", nonce: "original", freshNonce,
    entries: [{ kind: "message", id: "pending-retry", clientNonce: freshNonce }] }), true);
  assert.deepEqual(retained(), [...homeIds, "pending-retry"]);
  assert.deepEqual(retained([{ kind: "message", id: "canonical-original", clientNonce: "original" }]), homeIds, "the original nonce acknowledges its retried logical send");
  assert.deepEqual(retained([{ kind: "message", id: "canonical-retry", clientNonce: "sand-resend-v1:8:original:attempt-3" }]), homeIds);
  assert.equal(acknowledgements.removeOptimistic({ accountSlot: "owner", nonce: freshNonce }), true);
  assert.deepEqual(retained(), homeIds, "removed records cannot retain detached optimistic entries");

  assert.equal(acknowledgements.insertOptimistic({ accountSlot: "owner", agentId: "attachments-only", nonce: "files", phase: "pending",
    entries: [0, 1].map(index => ({ kind: "user-attachment", id: `files:attachment-${index}`, clientNonce: "files" })) }), true);
  const firstAttachment = { kind: "user-attachment", id: "canonical-file-0", clientNonce: "files" };
  assert.deepEqual(retained([firstAttachment, firstAttachment], "owner", "attachments-only"), ["files:attachment-0", "files:attachment-1"]);
  assert.deepEqual(retained([firstAttachment, { ...firstAttachment, id: "canonical-file-1" }], "owner", "attachments-only"), []);
  acknowledgements.dispose();
  assert.deepEqual(retained(), []);
});
