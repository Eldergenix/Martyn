import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";

test("message receipts do not confuse queued, failed, accepted, and read messages", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "praxa-message-presentation-"));
  try {
    const outfile = path.join(directory, "presentation.mjs");
    await build({ entryPoints: ["frontend/src/recovered/features/conversation/workspace/message-receipt.ts"], outfile, bundle: true, format: "esm", platform: "node" });
    const { messageReceipt, isSameMessageRun } = await import(pathToFileURL(outfile).href);
    const message = { kind: "message", id: "u1", role: "user", author: "You", text: "Hello", timestampMs: 1000 };
    assert.equal(messageReceipt(message), null);
    assert.deepEqual(messageReceipt({ ...message, delivery: "sent" }), { state: "delivered" });
    assert.deepEqual(messageReceipt({ ...message, deliveredAtMs: 1100 }), { state: "delivered", timestampMs: 1100 });
    assert.deepEqual(messageReceipt({ ...message, deliveredAtMs: 1100, readAtMs: 1300 }), { state: "read", timestampMs: 1300 });
    assert.deepEqual(messageReceipt({ ...message, delivery: "pending", readAtMs: 1300 }), { state: "sending" });
    for (const delivery of ["failed", "queued"]) assert.equal(messageReceipt({ ...message, delivery, readAtMs: 1300 }), null);
    assert.equal(messageReceipt({ ...message, role: "assistant", readAtMs: 1300 }), null);
    assert.equal(messageReceipt({ ...message, readAtMs: NaN }), null);

    // Identically named group agents must retain distinct identities and tails.
    const agent = { ...message, role: "assistant", author: "Researcher", authorId: "a" };
    assert.equal(isSameMessageRun(agent, { ...agent, id: "a2", timestampMs: 2000 }), true);
    assert.equal(isSameMessageRun(agent, { ...agent, authorId: "b" }), false);
    assert.equal(isSameMessageRun(agent, { ...agent, timestampMs: 301000 }), false);
    assert.equal(isSameMessageRun(agent, { kind: "time-separator" }), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
