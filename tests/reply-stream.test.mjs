import assert from "node:assert/strict";
import test from "node:test";
import { claudeStream, readReply } from "../source/electron-main/nullwright/replyStream.ts";
import { responseCost, sessionCost } from "../source/shared/sessionCost.ts";

test("session cost separates metered totals, plan equivalents and unpriced history", () => {
  const model = { provider: "openrouter", inputPrice: 2, outputPrice: 8 };
  const usage = { prompt_tokens: 1000, completion_tokens: 250 };
  const reported = responseCost(model, { ...usage, cost: 0.003 });
  const estimated = responseCost(model, usage);
  assert.deepEqual(reported, { kind: "reported", usd: 0.003 });
  assert.deepEqual(estimated, { kind: "estimated", usd: 0.004 });
  assert.deepEqual(responseCost(model, { ...usage, cost: 0 }), { kind: "reported", usd: 0 });
  assert.deepEqual(responseCost(model, {}), { kind: "unknown" });
  const bill = sessionCost([
    { status: "answered", costs: [reported, estimated, { kind: "subscription", equivalent: 0.25 }, { kind: "free" }] },
    { status: "answered", inherited: true, costs: [reported] },
    { status: "answered" },
    { status: "pending" },
  ]);
  assert.equal(bill.total, 0.007);
  assert.equal(bill.equivalent, 0.25);
  assert.equal(bill.free, 1);
  assert.equal(bill.unknown, 1);
  assert.equal(bill.pending, 1);
});

test("Claude previews include public text only and require a successful final result", () => {
  const seen = [];
  const parser = claudeStream(s => seen.push(s));
  for (const type of ["input_json_delta", "thinking_delta", "text_delta"]) {
    parser.line(JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", delta: { type, text: type } } }));
  }
  parser.line(JSON.stringify({ type: "assistant", message: { content: [{ text: "duplicate" }] } }));
  assert.deepEqual(seen, ["text_delta"]);
  assert.equal(parser.final(), undefined);
  parser.line(JSON.stringify({ type: "result", subtype: "success", result: "Finished" }));
  assert.equal(parser.final(), "Finished");
  parser.line(JSON.stringify({ type: "result", subtype: "success", is_error: true, result: "failed" }));
  assert.equal(parser.final(), undefined);
});

const frame = choice => "data: " + JSON.stringify({ choices: [choice] }) + "\r\n\r\n";
const first = frame({ delta: { content: "café", reasoning: "ignored" } });

test("SSE handles UTF-8 across chunks, heartbeats and a trailing usage frame", async () => {
  const seen = [];
  const usage = [];
  const bytes = new TextEncoder().encode(": comment\n\n" + first +
    frame({ delta: { content: " ☕" }, finish_reason: "stop" }) + 'data: {"choices":[],"usage":{"cost":0.019}}\n\ndata: [DONE]\n\n');
  const response = new Response(new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
      controller.close();
    },
  }));
  assert.equal(await readReply(response, text => seen.push(text), entry => usage.push(entry)), "café ☕");
  assert.deepEqual(usage, [{ cost: 0.019 }]);
  assert.deepEqual(seen, ["café", " ☕"]);
});

test("interrupted, failed or truncated streams never return a partial answer", async () => {
  for (const ending of ["", "data: invalid\n\n", 'data: {"error":{"message":"error"}}\n\n',
    frame({ finish_reason: "length" }) + "data: [DONE]\n\n"]) {
    await assert.rejects(readReply(new Response(first + ending), () => {}), /complete answer/);
  }
});
