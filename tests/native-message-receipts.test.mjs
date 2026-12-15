import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

let temporary, native;
before(async () => {
  temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-native-receipts-"));
  const outfile = path.join(temporary, "receipts.mjs");
  await build({
    stdin: {
      contents: ["message-receipts", "transcript-store", "runner-registry", "send-acceptance", "group-chat-orchestrator"]
        .map(name => `export * from './${name}.ts';`).join("\n"),
      resolveDir: fileURLToPath(new URL("../source/host/extensions/transcript/", import.meta.url)),
    },
    outfile, bundle: true, platform: "node", format: "esm", target: "node22",
  });
  native = await import(pathToFileURL(outfile).href);
});
after(async () => { await rm(temporary, { recursive: true, force: true }); });

function fixture(entries = [], { durable = true, receiptDurable = true, active = true } = {}) {
  const stored = new Map(entries.map(entry => [entry.id, entry]));
  const emitted = [];
  const session = {
    id: "chat", dbPath: "/chat/agent.db",
    db: {
      getTranscriptEntries: () => [...stored.values()],
      appendTranscriptEntry(entry) {
        if (!durable) return false;
        stored.set(entry.id, entry);
        return true;
      },
      updateTranscriptEntry(id, update) {
        if (!receiptDurable || !stored.has(id)) return null;
        const updated = update(stored.get(id));
        stored.set(id, updated);
        return updated;
      },
    },
  };
  native.setTranscript(active ? entries : [{ id: "other", kind: "message", role: "user" }]);
  const tm = {
    sessions: { inMemoryTranscriptAgentId: active ? session.id : "other-chat" },
    sessionStore: { markSessionActivity() {} },
    roster: { emit: (...args) => emitted.push(args) },
    appendEntry(entry, options) {
      native.appendEntry(entry);
      options.onPersistOutcome(session.db.appendTranscriptEntry(entry));
      return entry;
    },
    upgradeResume: { quiescingForUpgrade: false },
    telemetry: { reportTtft() {} },
  };
  return { session, stored, emitted, tm };
}

function user(id) { return { kind: "message", role: "user", id, content: id, timestampMs: 1 }; }

test("delivery is recorded only after durable acceptance, for onscreen and offscreen echoes", () => {
  for (const active of [true, false]) {
    const accepted = fixture([], { active });
    let observed;
    const echo = native.appendAddressedEcho(accepted.tm, accepted.session, () => active, () => user("accepted"), {
      onPersistOutcome: value => { observed = value; },
    });
    assert.equal(observed, true);
    assert.equal(typeof echo.entry.deliveredAtMs, "number");
    assert.equal(echo.entry.readAtMs, undefined);
    assert.equal(accepted.stored.get("accepted").deliveredAtMs, echo.entry.deliveredAtMs);
    if (!active) assert.equal(native.getTranscript()[0].id, "other");
  }
  const failed = fixture([], { durable: false });
  const echo = native.appendAddressedEcho(failed.tm, failed.session, () => true, () => user("dropped"), { onPersistOutcome() {} });
  assert.equal(echo.entry.deliveredAtMs, undefined);
  assert.equal(failed.stored.size, 0);
});

test("failed receipt persistence never advertises delivery or read in the live transcript", () => {
  const f = fixture([user("u")], { receiptDurable: false });
  assert.equal(native.recordMessageDelivery(f.tm, f.session, "u", 100), null);
  native.recordInputRead(f.tm, f.session, ["u"], "agent", 200);
  assert.equal(native.getTranscript()[0].readAtMs, undefined);
  assert.equal(native.getTranscript()[0].deliveredAtMs, undefined);
  assert.deepEqual(f.emitted, []);
});

test("read observers require a first token, expire with their run, and retain each real reader", () => {
  const f = fixture([user("legacy"), user("a"), user("b")]);
  const registry = new native.RunnerRegistry(f.tm);
  let firstToken;
  const runner = new Proxy({}, { get: (_target, name) => name === "setFirstTokenHandler"
    ? handler => { firstToken = handler; } : () => {} });
  registry.wireRunnerLifecycle(runner, f.session, f.session.id);
  const removeOld = registry.observeInputRead(runner, () => native.recordInputRead(f.tm, f.session, ["a"], "Ada", 10));
  assert.equal(f.stored.get("a").readAtMs, undefined);
  const removeCurrent = registry.observeInputRead(runner, () => native.recordInputRead(f.tm, f.session, ["b"], "Ada", 20));
  removeOld(); // A superseded cleanup must not remove the current observer.
  firstToken({ chunkType: "text" });
  firstToken({ chunkType: "text" });
  assert.equal(f.stored.get("a").readAtMs, undefined);
  assert.equal(f.stored.get("legacy").readAtMs, undefined);
  assert.deepEqual(f.stored.get("b").readBy, [{ agentId: "Ada", readAtMs: 20 }]);
  assert.equal(f.emitted.length, 1);
  removeCurrent();
  const removeUnconsumed = registry.observeInputRead(runner, () => native.recordInputRead(f.tm, f.session, ["a"], "Ada", 30));
  removeUnconsumed();
  firstToken({ chunkType: "text" });
  assert.equal(f.stored.get("a").readAtMs, undefined);
  native.recordInputRead(f.tm, f.session, ["b", "b"], "Grace", 40);
  native.recordInputRead(f.tm, f.session, ["b"], "Grace", 50);
  assert.deepEqual(f.stored.get("b").readBy, [{ agentId: "Ada", readAtMs: 20 }, { agentId: "Grace", readAtMs: 40 }]);
  assert.equal(f.stored.get("b").readAtMs, 20);
});

test("group read IDs are exactly the user rows included after last-speaker and prompt-history trimming", async () => {
  const member = { id: "Ada", name: "Ada", description: "" };
  let request;
  let history = Array.from({ length: 30 }, (_, index) => ({
    transcriptEntryId: `u${index}`, speaker: { kind: "user" }, content: `Message ${index}`,
  }));
  const orchestrator = new native.GroupChatOrchestrator({
    resolveMembers: async () => [member], readHistory: () => history, isCurrent: () => true,
    runMemberTurn: async value => { request = value; return ["(pass)"]; }, postMemberMessage() {},
  });
  await orchestrator.runOneTurn({ name: "Team", description: "" }, member, [member]);
  assert.deepEqual(request.inputMessageIds, history.slice(-24).map(message => message.transcriptEntryId));
  assert.ok(!request.prompt.includes("User: Message 5\n"));
  history = [history[0], { speaker: { kind: "member", id: "Ada", name: "Ada" }, content: "Already replied" }, history[29]];
  await orchestrator.runOneTurn({ name: "Team", description: "" }, member, [member]);
  assert.deepEqual(request.inputMessageIds, ["u29"]);
});
