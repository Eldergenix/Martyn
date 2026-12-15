import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { before, after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let temporary;
let activity;
let persona;

before(async () => {
  temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-agent-activity-"));
  const output = path.join(temporary, "activity.cjs");
  await build({
    stdin: {
      contents: `
        export { agentActivityPresentation as activity } from "./frontend/src/recovered/features/conversation/workspace/sidebar-agent-status";
        export { personaStateFromAgent as persona } from "./frontend/src/recovered/features/conversation/workspace/agent-avatar";
      `,
      resolveDir: repoRoot,
      sourcefile: "agent-activity-regression.ts",
      loader: "ts",
    },
    outfile: output,
    bundle: true,
    format: "cjs",
    platform: "node",
    target: "node22",
    jsx: "automatic",
    loader: { ".css": "empty" },
  });
  ({ activity, persona } = await import(pathToFileURL(output).href));
});

after(async () => { if (temporary) await rm(temporary, { recursive: true, force: true }); });

test("native false awaitingUserResponse preserves a real thinking activity in both projections", () => {
  const input = { isRunning: true, awaitingUserResponse: false, currentActivity: { kind: "thinking" } };
  assert.equal(activity(input).phase, "thinking");
  assert.equal(activity(input).active, true);
  assert.equal(persona(input), "thinking");
  for (const pending of [true, { reason: "Waiting for your answer" }]) {
    assert.equal(activity({ ...input, awaitingUserResponse: pending }).attention, true);
    assert.equal(persona({ ...input, awaitingUserResponse: pending }), "idle");
  }
});

test("native operation summaries retain approval, device, provider, and uncertain outcome meanings", () => {
  const cases = [
    ["Waiting for approval.", "approval", false, true],
    ["Waiting for device.", "device", false, true],
    ["Waiting for provider.", "provider", true, false],
    ["Operation needs reconciliation.", "reconciling", false, true],
    ["Delivery unconfirmed", "reconciling", false, true],
    ["Response status unconfirmed", "reconciling", false, true],
    ["Operation status unconfirmed", "unavailable", false, true],
  ];
  for (const [summary, phase, active, attention] of cases) {
    const status = activity({ currentActivity: summary, isRunning: true, awaitingUserResponse: false });
    assert.equal(status.phase, phase, summary);
    assert.equal(status.active, active, summary);
    assert.equal(status.attention, attention, summary);
    assert.equal(activity({ waitingReason: summary, isRunning: true }).phase, phase, summary);
  }
  assert.equal(activity({ waitingReason: "Delivery unconfirmed" }).label, "Delivery unconfirmed");
  assert.equal(activity({ awaitingUserResponse: { reason: "Waiting for your answer" } }).phase, "input");
});

test("a tool name or free-form approval mention cannot manufacture an approval or thinking state", () => {
  const tool = activity({ isRunning: true, isComposingMessage: true, currentActivity: { kind: "tool", tool: "Waiting for approval" } });
  assert.equal(tool.phase, "tool");
  assert.equal(tool.attention, false);
  assert.equal(activity({ isRunning: true, currentActivity: { kind: "tool", tool: "Thinking" } }).phase, "tool");
  const note = activity({ waitingReason: "Checking approval history with the provider" });
  assert.equal(note.phase, "attention");
  assert.equal(note.detail, "Checking approval history with the provider");
});

test("composing and disconnected roster activity remain distinguishable from current thinking", () => {
  assert.equal(activity({ isComposingMessage: true, awaitingUserResponse: false }).phase, "responding");
  const disconnected = activity({ isRunning: true, currentActivity: { kind: "thinking" }, isHostReachable: false });
  assert.equal(disconnected.phase, "reconnecting");
  assert.equal(disconnected.active, false);
  assert.equal(disconnected.detail, "Last received activity: Thinking…");
  assert.equal(activity({ waitingReason: "Waiting for approval", isHostReachable: false }).phase, "approval");
});
