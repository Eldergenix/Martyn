import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const { outputFiles } = await build({
  stdin: { resolveDir: fileURLToPath(new URL("../source/", import.meta.url)), contents: `
    export { complete } from "./electron-main/nullwright/catalog.ts";
    export { automaticExecuTorch, automaticGlimmer } from "./shared/agentNight.ts";` },
  platform: "node", bundle: true, write: false, format: "cjs", external: ["electron"],
});
const entry = { exports: {} };
new Function("module", "exports", "require", outputFiles[0].text)(entry, entry.exports, createRequire(import.meta.url));
const { complete, automaticExecuTorch, automaticGlimmer } = entry.exports;
const task = [{ role: "system", content: "Review only." }, { role: "user", content: "Reconcile the two reports." }];
function route(id, respond) {
  return { id, provider: "custom", model: id === automaticExecuTorch ? "glimmer_1_5" : "glimmer",
    url: "http://localhost/v1", transport: async (_, init) => respond(JSON.parse(init.body)) };
}
function stream(delta, finish_reason) {
  const event = JSON.stringify({ choices: [{ delta, finish_reason }] });
  return new Response("data: " + event + "\n\ndata: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
}
const reply = content => Response.json({ choices: [{ message: { content }, finish_reason: "stop" }] });
const tool = id => ({ id, type: "function", function: { name: "report", arguments: JSON.stringify({ id }) } });

for (const id of [automaticGlimmer, automaticExecuTorch]) {
  test(id + " resumes streamed output across multiple windows without displaying a chunk twice", async () => {
    const requests = [], visible = [];
    const chunks = ["In January,\n", "  three invoices ", "were missing."];
    const local = route(id, body => {
      requests.push(body);
      return stream({ content: chunks[requests.length - 1] }, requests.length < chunks.length ? "length" : "stop");
    });
    const answer = await complete(local, "", task, undefined, undefined, text => visible.push(text));
    assert.equal(answer, chunks.join(""));
    assert.equal(visible.join(""), answer);
    assert.equal(requests.length, 3);
    for (const request of requests) {
      assert.equal(request.max_tokens, 128_000);
      assert.deepEqual(request.messages.slice(0, 2), task);
    }
    assert.equal(requests[2].messages.at(-2).content, chunks[0] + chunks[1]);
  });
}

test("compaction preserves the notebook, the latest exchange and the original task without replaying calls", async () => {
  const requests = [], executed = [], checkpoints = [];
  let handoffs = 0;
  const local = route(automaticExecuTorch, body => {
    requests.push(body);
    if (requests.length === 3) return reply("Reconciled.");
    const id = requests.length === 1 ? "jan" : "feb";
    return Response.json({ choices: [{ message: { tool_calls: [tool(id)] }, finish_reason: "tool_calls" }],
      usage: { total_tokens: id === "jan" ? 25_000 : 920_576 } });
  });
  const tools = {
    tools: [{ name: "report", description: "Read report", parameters: { type: "object" } }],
    call: async (_, { id }) => { executed.push(id); return id === "jan" ? "A".repeat(72_000) : "February totals"; },
    timeoutMs: () => 5000,
    session: { freehand: true, extended: true, dispatch: (_, _name, _args, _signal, run) => run(),
      wantsCompact: () => false, compact: async () => { handoffs++; return "January checked. Compare February."; } },
  };
  const checkpoint = { load: async () => [], save: async rounds => checkpoints.push(structuredClone(rounds)), clear: async () => {} };
  const answer = await complete(local, "", task, undefined, tools, undefined, undefined, undefined, checkpoint);
  assert.equal(answer, "Reconciled.");
  assert.equal(handoffs, 1);
  assert.deepEqual(executed, ["jan", "feb"]);
  assert.equal(requests[1].messages.at(-1).content.length, 72_000);
  assert.deepEqual(requests[2].messages.slice(0, 2), task);
  assert.equal(requests[2].messages[2].content, "January checked. Compare February.");
  assert.equal(requests[2].messages.at(-2).tool_calls[0].id, "feb");
  assert.equal(requests[2].messages.at(-1).tool_call_id, "feb");
  assert.equal(checkpoints[1][0].tools[0].content.length, 72_000);
});

test("128,000 individual streaming events fit and the next request gets a compact suffix", async () => {
  const encoder = new TextEncoder();
  const block = encoder.encode(('data: {"choices":[{"delta":{"content":"x"},"finish_reason":null}]}\n\n').repeat(512));
  let calls = 0;
  const local = route(automaticGlimmer, body => {
    if (calls++) {
      assert.equal(body.messages.at(-2).content, "x".repeat(32_768));
      return reply("done");
    }
    let blocks = 250;
    return new Response(new ReadableStream({
      pull(controller) {
        if (blocks-- > 0) return controller.enqueue(block);
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\ndata: [DONE]\n\n'));
        controller.close();
      },
    }), { headers: { "content-type": "text/event-stream" } });
  });
  assert.equal(await complete(local, "", task), "x".repeat(128_000) + "done");
  assert.equal(calls, 2);
});

test("a reasoning-only cutoff gets a bounded recovery without replaying reasoning", async () => {
  const requests = [];
  const local = route(automaticExecuTorch, body => {
    requests.push(body);
    return stream({ reasoning_content: "private progress" }, "length");
  });
  await assert.rejects(complete(local, "", task), /without making progress/);
  assert.equal(requests.length, 2);
  assert.ok(!JSON.stringify(requests[1]).includes("private progress"));
});

test("a restored history rejected before generation is compacted once without repeating a tool", async () => {
  const rounds = ["jan", "feb"].map(id => ({
    assistant: { role: "assistant", content: null, tool_calls: [tool(id)] },
    tools: [{ role: "tool", tool_call_id: id, content: id + " reconciled" }],
  }));
  const requests = [];
  const local = route(automaticGlimmer, body => {
    requests.push(body);
    if (requests.length === 1) return new Response("context_length_exceeded", { status: 400 });
    return Response.json({ choices: [{ message: { content: requests.length === 2 ? "All " : "done.", tool_calls: [] },
      finish_reason: requests.length === 2 ? "length" : "stop" }] });
  });
  const checkpoint = { load: async () => rounds, clear: async () => {} };
  const result = await complete(local, "", task, undefined, { tools: [], call: assert.fail },
    undefined, undefined, undefined, checkpoint);
  assert.equal(result, "All done.");
  assert.equal(requests.length, 3);
  assert.ok(requests[1].messages.length < requests[0].messages.length);
  assert.equal(requests[1].messages.at(-1).tool_call_id, "feb");
});

test("incomplete calls, cancelled streams and unrelated providers never cause automatic continuation", async () => {
  let tries = 0;
  const partial = route(automaticGlimmer, () => {
    tries++;
    return stream({ tool_calls: [{ ...tool("jan"), index: 0 }] }, "length");
  });
  await assert.rejects(complete(partial, "", task), /without a complete/);
  const other = route("custom:other", () => {
    tries++;
    return Response.json({ choices: [{ message: { content: "Partial" }, finish_reason: "length" }] });
  });
  await assert.rejects(complete(other, "", task), /No complete response/);
  const stop = new AbortController();
  const local = route(automaticExecuTorch, () => { tries++; return stream({ content: "Interrupted" }, "length"); });
  await assert.rejects(complete(local, "", task, stop.signal, undefined, () => stop.abort()), { name: "AbortError" });
  assert.equal(tries, 3);
});
