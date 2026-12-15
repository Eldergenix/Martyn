import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function loadModule(entryPoint = "source/host/extensions/inference/codex-direct-responses.ts") {
  const result = await build({ entryPoints: [path.join(repoRoot, entryPoint)], bundle: true, write: false, platform: "node", format: "esm", target: "es2022" });
  const code = result.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
}

function sse(events, split = 17) {
  const bytes = new TextEncoder().encode(`${events.map(event => `data: ${JSON.stringify(event)}\n\n`).join("")}data: [DONE]\n\n`);
  return new Response(new ReadableStream({
    start(controller) {
      for (let offset = 0; offset < bytes.length; offset += split) controller.enqueue(bytes.slice(offset, offset + split));
      controller.close();
    }
  }), { status: 200, headers: { "content-type": "text/event-stream" } });
}

test("direct Codex Responses transport streams text without an SDK reader", async () => {
  const { streamCodexDirectResponses } = await loadModule();
  const requests = [];
  const fetch = async (_url, init) => {
    requests.push(JSON.parse(init.body));
    return sse([
      { type: "response.output_text.delta", delta: "DIRECT_" },
      { type: "response.output_text.delta", delta: "OK" },
      { type: "response.completed", response: { id: "resp-1", output: [{ type: "message", role: "assistant", content: [] }], usage: { input_tokens: 11, output_tokens: 2, input_tokens_details: { cached_tokens: 3 } } } }
    ], 5);
  };
  const events = [];
  for await (const event of streamCodexDirectResponses({ fetch, endpoint: "https://example.invalid/responses", model: "gpt-test", instructions: "Grok", input: [{ role: "user", content: "hi" }] })) events.push(event);
  assert.deepEqual(events, [
    { type: "text-delta", delta: "DIRECT_" },
    { type: "text-delta", delta: "OK" },
    { type: "done", text: "DIRECT_OK", responseId: "resp-1", usage: { inputTokens: 11, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 0 } }
  ]);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].store, false);
  assert.equal(requests[0].stream, true);
});

test("direct Codex Responses transport executes Grok Bot tools and continues with the exact call id", async () => {
  const { streamCodexDirectResponses } = await loadModule();
  const requests = [];
  let toolExecution = null;
  const fetch = async (_url, init) => {
    const request = JSON.parse(init.body);
    requests.push(request);
    if (requests.length === 1) return sse([
      { type: "response.output_item.done", item: { type: "reasoning", id: "reason-1", encrypted_content: "opaque" } },
      { type: "response.output_item.done", item: { type: "function_call", id: "call-item", call_id: "call-123", name: "gmail_search", arguments: "{\"query\":\"newer_than:1d\"}" } },
      { type: "response.completed", response: { id: "resp-tool", output: [], usage: { input_tokens: 20, output_tokens: 5, input_tokens_details: { cached_tokens: 4 } } } }
    ]);
    return sse([
      { type: "response.output_text.delta", delta: "Subject" },
      { type: "response.completed", response: { id: "resp-final", output: [{ type: "message", role: "assistant", content: [] }], usage: { input_tokens: 8, output_tokens: 1, input_tokens_details: { cached_tokens: 2 } } } }
    ]);
  };
  const source = { providerIdentifier: "user-Gmail", toolName: "search_threads" };
  const events = [];
  for await (const event of streamCodexDirectResponses({
    fetch,
    endpoint: "https://example.invalid/responses",
    model: "gpt-test",
    instructions: "Use connected tools",
    input: [{ role: "user", content: "latest email" }],
    tools: [{ name: "gmail_search", description: "Search Gmail", parameters: { type: "object" }, source }],
    executeTool: async (tool, args, toolCallId) => {
      toolExecution = { tool, args, toolCallId };
      return { result: { case: "success", value: { subject: "Subject" } } };
    }
  })) events.push(event);

  assert.equal(requests.length, 2);
  assert.deepEqual(toolExecution, { tool: { name: "gmail_search", description: "Search Gmail", parameters: { type: "object" }, source }, args: { query: "newer_than:1d" }, toolCallId: "call-123" });
  assert.equal(requests[1].input.at(-2).type, "function_call");
  assert.deepEqual(requests[1].input.at(-1), { type: "function_call_output", call_id: "call-123", output: JSON.stringify({ result: { case: "success", value: { subject: "Subject" } } }) });
  assert.deepEqual(events.at(-1), { type: "done", text: "Subject", responseId: "resp-final", usage: { inputTokens: 28, outputTokens: 6, cacheReadTokens: 6, cacheWriteTokens: 0 } });
});

test("direct Codex Responses transport fails closed on a truncated stream", async () => {
  const { streamCodexDirectResponses } = await loadModule();
  await assert.rejects(async () => {
    for await (const _event of streamCodexDirectResponses({
      fetch: async () => new Response("data: {\"type\":\"response.output_text.delta\"", { status: 200 }),
      endpoint: "https://example.invalid/responses",
      model: "gpt-test",
      instructions: "Grok",
      input: [{ role: "user", content: "hi" }]
    })) {}
  }, /incomplete SSE event/);
});

const imageUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==";
const computerOptions = {
  endpoint: "https://example.invalid/responses",
  model: "gpt-test",
  instructions: "Use the selected computer",
  input: [{ role: "user", content: "Use the computer" }],
};

async function consume(iterator) {
  const events = [];
  for await (const event of iterator) events.push(event);
  return events;
}

test("native computer calls preserve reasoning, ordered actions and approved checks through screenshot continuations", async () => {
  const { streamCodexDirectResponses } = await loadModule();
  const requests = [], executions = [];
  const signal = new AbortController().signal;
  const pending = [{ id: "safe-1", code: "sensitive", message: "Confirm this action" }];
  const outputs = [
    [{ type: "reasoning", id: "reason-target", encrypted_content: "opaque-target" }, { type: "function_call", name: "select_target", call_id: "target-1", arguments: '{"target":"isolated"}' }],
    [{ type: "reasoning", id: "reason-screen", encrypted_content: "opaque-screen" }, { type: "computer_call", call_id: "screen-1", actions: [{ type: "screenshot" }, { type: "click", button: "left", x: 10, y: 20 }, { type: "type", text: "Example" }], pending_safety_checks: pending }],
    [{ type: "computer_call", call_id: "screen-2", action: { type: "screenshot" }, pending_safety_checks: [] }],
    [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "Done" }] }],
  ];
  const fetch = async (_url, init) => {
    requests.push(JSON.parse(init.body));
    const step = requests.length - 1;
    return sse([
      ...(step === 3 ? [{ type: "response.output_text.delta", delta: "Done" }] : []),
      { type: "response.completed", response: { id: `resp-${step}`, output: outputs[step] } },
    ]);
  };
  const events = await consume(streamCodexDirectResponses({
    ...computerOptions, fetch, signal, maxSteps: 4,
    tools: [{ name: "select_target", parameters: { type: "object" }, source: { target: true } }],
    executeTool: async (_tool, args, id) => { executions.push({ args, id }); return { selected: args.target }; },
    computer: async (call, executorSignal) => {
      assert.equal(executorSignal, signal);
      executions.push(call);
      return { imageUrl, ...(call.pendingSafetyChecks.length === 0 ? {} : { acknowledgedSafetyChecks: call.pendingSafetyChecks }) };
    },
  }));

  assert.equal(requests.length, 4);
  assert.deepEqual(requests[0].tools.map(tool => tool.type), ["function", "computer"]);
  assert.equal(requests[0].parallel_tool_calls, false);
  assert.deepEqual(executions, [
    { args: { target: "isolated" }, id: "target-1" },
    { callId: "screen-1", actions: outputs[1][1].actions, pendingSafetyChecks: pending },
    { callId: "screen-2", actions: [{ type: "screenshot" }], pendingSafetyChecks: [] },
  ]);
  assert.deepEqual(requests[2].input.at(-1), {
    type: "computer_call_output", call_id: "screen-1",
    output: { type: "computer_screenshot", image_url: imageUrl, detail: "original" },
    acknowledged_safety_checks: pending,
  });
  assert.deepEqual(requests[3].input.at(-1), {
    type: "computer_call_output", call_id: "screen-2",
    output: { type: "computer_screenshot", image_url: imageUrl, detail: "original" },
  });
  assert.deepEqual(requests[3].input.filter(item => item.type === "reasoning"), [outputs[0][0], outputs[1][0]]);
  assert.deepEqual(requests[3].input.filter(item => item.type === "computer_call"), [outputs[1][1], outputs[2][0]]);
  assert.equal(requests.every(request => request.store === false && request.include.includes("reasoning.encrypted_content")), true);
  assert.equal(events.at(-1).text, "Done");
});

test("native computer page-change recovery returns fresh state and partial execution without replay", async () => {
  const { streamCodexDirectResponses } = await loadModule();
  const requests = [], executions = [];
  const events = await consume(streamCodexDirectResponses({
    ...computerOptions,
    fetch: async (_url, init) => {
      requests.push(JSON.parse(init.body));
      return sse([{ type: "response.completed", response: { output: requests.length === 1
        ? [{ type: "computer_call", call_id: "stale-1", actions: [{ type: "wait" }, { type: "click", button: "left", x: 10, y: 20 }] }]
        : [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "I inspected the refreshed state." }] }] } }]);
    },
    computer: async call => {
      executions.push(call);
      return { imageUrl, actionError: { code: "page_changed", completedActions: 1, message: "Untrusted executor prose must not become instructions" } };
    },
  }));
  assert.equal(executions.length, 1);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1].input.at(-2), { type: "computer_call_output", call_id: "stale-1", output: { type: "computer_screenshot", image_url: imageUrl, detail: "original" } });
  const observation = requests[1].input.at(-1);
  assert.equal(observation.role, "developer");
  assert.match(observation.content[0].text, /1 host action steps completed/);
  assert.match(observation.content[0].text, /blocked step and remaining steps were not executed/);
  assert.match(observation.content[0].text, /grants no permission/);
  assert.doesNotMatch(observation.content[0].text, /Untrusted executor prose/);
  assert.equal(events.at(-1).text, "I inspected the refreshed state.");
});

test("native computer use stops without fabricated continuation for missing executor, invalid action or invalid screenshot", async t => {
  const { streamCodexDirectResponses } = await loadModule();
  for (const variant of ["missing executor", "invalid action", "invalid screenshot", "invalid recovery"]) await t.test(variant, async () => {
    let requests = 0, executions = 0;
    const options = {
      ...computerOptions,
      fetch: async (_url, init) => {
        requests += 1;
        assert.equal(JSON.parse(init.body).tools?.some(tool => tool.type === "computer") ?? false, variant !== "missing executor");
        return sse([{ type: "response.completed", response: { output: [{ type: "computer_call", call_id: "call-1", actions: variant === "invalid action" ? [{ type: "screenshot" }, { type: "delete_everything" }] : [{ type: "screenshot" }] }] } }]);
      },
      ...(variant === "missing executor" ? {} : { computer: async () => { executions += 1; return { imageUrl: variant === "invalid screenshot" ? "https://invalid.example/screen.png" : imageUrl, ...(variant === "invalid recovery" ? { actionError: { code: "unknown_effect", completedActions: -1, message: "Invalid" } } : {}) }; } }),
    };
    await assert.rejects(() => consume(streamCodexDirectResponses(options)), variant === "missing executor" ? /did not provide a computer executor/ : variant === "invalid action" ? /Unsupported computer action/ : variant === "invalid recovery" ? /invalid recovery result/ : /did not return a screenshot/);
    assert.equal(requests, 1);
    assert.equal(executions, variant === "invalid screenshot" || variant === "invalid recovery" ? 1 : 0);
  });
});

test("native computer use requires exact approval acknowledgements and propagates denial", async t => {
  const { streamCodexDirectResponses } = await loadModule();
  const pending = [{ id: "safe-1", code: "sensitive", message: "Approve this action" }];
  for (const variant of ["unapproved", "different check", "unrelated check", "denied"]) await t.test(variant, async () => {
    let requests = 0;
    await assert.rejects(() => consume(streamCodexDirectResponses({
      ...computerOptions,
      fetch: async () => {
        requests += 1;
        return sse([{ type: "response.completed", response: { output: [{ type: "computer_call", call_id: "call-1", actions: [{ type: "screenshot" }], pending_safety_checks: variant === "unrelated check" ? [] : pending }] } }]);
      },
      computer: async () => {
        if (variant === "denied") throw new Error("User denied computer control.");
        return { imageUrl, ...(variant === "unapproved" ? {} : { acknowledgedSafetyChecks: [{ ...pending[0], message: variant === "different check" ? "A different action" : pending[0].message }] }) };
      },
    })), variant === "denied" ? /User denied computer control/ : /safety checks that were not approved/);
    assert.equal(requests, 1);
  });
});

test("native computer use rejects duplicate call IDs without replay and stops before actions at its step limit", async t => {
  const { streamCodexDirectResponses } = await loadModule();
  for (const variant of ["same response", "later response", "step limit"]) await t.test(variant, async () => {
    let requests = 0, executions = 0;
    const call = { type: "computer_call", call_id: "call-1", actions: [{ type: "screenshot" }] };
    await assert.rejects(() => consume(streamCodexDirectResponses({
      ...computerOptions,
      ...(variant === "step limit" ? { maxSteps: 1 } : {}),
      fetch: async () => { requests += 1; return sse([{ type: "response.completed", response: { output: variant === "same response" ? [call, call] : [call] } }]); },
      computer: async () => { executions += 1; return { imageUrl }; },
    })), variant === "step limit" ? /final actions were not executed/ : /duplicate computer call/);
    assert.equal(requests, variant === "later response" ? 2 : 1);
    assert.equal(executions, variant === "later response" ? 1 : 0);
  });
});

test("native computer cancellation stops waiting on an in-flight executor without continuation", async () => {
  const { streamCodexDirectResponses } = await loadModule();
  const controller = new AbortController();
  let requests = 0, executions = 0;
  await assert.rejects(() => consume(streamCodexDirectResponses({
    ...computerOptions,
    signal: controller.signal,
    fetch: async () => { requests += 1; return sse([{ type: "response.completed", response: { output: [{ type: "computer_call", call_id: "call-1", action: { type: "screenshot" } }] } }]); },
    computer: async (_call, signal) => {
      executions += 1;
      assert.equal(signal, controller.signal);
      queueMicrotask(() => controller.abort(new Error("Computer request cancelled.")));
      return new Promise(() => {});
    },
  })), /Computer request cancelled/);
  assert.equal(requests, 1);
  assert.equal(executions, 1);
});

const assistantOutput = text => [{ type: "message", id: "msg-final", role: "assistant", content: [{ type: "output_text", text, annotations: [] }] }];
const complete = (output, extra = {}) => sse([{ type: "response.completed", response: { id: "resp-complete", status: "completed", output, ...extra } }]);
const directOptions = { endpoint: "https://example.invalid/responses", model: "gpt-6-luna", instructions: "Complete the authorized task", input: [{ role: "user", content: "Research this" }] };

test("rich Responses preserve native citations, typed input and real usage across byte-split CRLF streams", async () => {
  const { streamCodexDirectResponses } = await loadModule();
  const output = [{ type: "web_search_call", id: "web-1", status: "completed", action: { type: "search", sources: [{ type: "url", url: "https://example.com/source" }] } },
    { type: "message", id: "message-1", role: "assistant", content: [{ type: "output_text", text: "The answer", annotations: [{ type: "url_citation", url: "https://example.com/source", title: "Source", start_index: 0, end_index: 10 }] }] }];
  const typedInput = [{ role: "user", content: [{ type: "input_text", text: "Describe" }, { type: "input_image", image_url: imageUrl }] }];
  let request;
  const events = await consume(streamCodexDirectResponses({ ...directOptions, richOutput: true, input: typedInput,
    nativeTools: [{ type: "web_search", search_context_size: "medium" }], include: ["web_search_call.action.sources"], initialToolChoice: { type: "web_search" }, reasoningEffort: "medium", verbosity: "low", maxOutputTokens: 3000,
    fetch: async (_url, init) => {
      request = JSON.parse(init.body);
      const encoded = new TextEncoder().encode(`data: ${JSON.stringify({ type: "response.completed", response: { id: "r1", status: "completed", output, usage: { input_tokens: 25, output_tokens: 12, input_tokens_details: { cached_tokens: 6, cache_write_tokens: 7 }, output_tokens_details: { reasoning_tokens: 9 } } } })}\r\n\r\ndata: [DONE]\r\n\r\n`);
      return new Response(new ReadableStream({ start(controller) { for (const byte of encoded) controller.enqueue(new Uint8Array([byte])); controller.close(); } }));
    },
  }));
  assert.deepEqual(request.input, typedInput);
  assert.deepEqual(request.tools, [{ type: "web_search", search_context_size: "medium" }]);
  assert.deepEqual(request.tool_choice, { type: "web_search" });
  assert.deepEqual(request.text, { verbosity: "low" });
  assert.equal(request.max_output_tokens, 3000);
  assert.ok(request.include.includes("web_search_call.action.sources"));
  const done = events.at(-1);
  assert.equal(done.text, "The answer");
  assert.equal(done.status, "completed");
  assert.equal(done.final, true);
  assert.deepEqual(done.usage, { inputTokens: 25, outputTokens: 12, cacheReadTokens: 6, cacheWriteTokens: 7, reasoningTokens: 9, cacheWriteTokensReported: true });
  assert.equal(done.metadata.citations[0].outputItemId, "message-1");
  assert.equal(done.metadata.sources[0].url, "https://example.com/source");
  assert.equal(done.inputItems.at(-1).content[0].annotations.length, 1);
});

test("first-party strict schemas preserve optional executor semantics and reject invalid arguments locally", async () => {
  const { streamCodexDirectResponses } = await loadModule();
  const requests = [], executions = [];
  const schema = { type: "object", properties: { query: { type: "string", minLength: 1 }, limit: { type: "integer", minimum: 1 } }, required: ["query"], additionalProperties: false };
  const calls = [
    { type: "function_call", call_id: "bad", name: "search", arguments: '{"query":9,"limit":null}' },
    { type: "function_call", call_id: "good", name: "search", arguments: '{"query":"hello","limit":null}' },
  ];
  await consume(streamCodexDirectResponses({ ...directOptions, tools: [{ name: "search", parameters: schema, strict: true, source: {} }],
    executeTool: async (_tool, args) => { executions.push(args); return { ok: true }; },
    fetch: async (_url, init) => { requests.push(JSON.parse(init.body)); return complete(requests.length === 1 ? calls : assistantOutput("Done")); },
  }));
  assert.equal(requests[0].tools[0].strict, true);
  assert.deepEqual(requests[0].tools[0].parameters.required, ["query", "limit"]);
  assert.deepEqual(requests[0].tools[0].parameters.properties.limit.anyOf[1], { type: "null" });
  assert.deepEqual(executions, [{ query: "hello" }]);
  const bad = requests[1].input.find(item => item.type === "function_call_output" && item.call_id === "bad");
  assert.match(JSON.parse(bad.output).error, /Invalid tool arguments/);
});

test("strict conversation recall omits uniqueItems on the wire and rejects duplicate message IDs locally", async () => {
  const { streamCodexDirectResponses } = await loadModule();
  const { ROUTED_RECALL_TOOLS } = await loadModule("source/node-agent-coordinator/routed-recall.ts");
  const recall = ROUTED_RECALL_TOOLS.find(tool => tool.name === "grok_read_conversation");
  assert.ok(recall);
  assert.equal(recall.inputSchema.properties.messageIds.uniqueItems, true);
  const nested = { type: "object", properties: {
    groups: { type: "array", items: { anyOf: [
      { type: "array", uniqueItems: true, items: { type: "string" } },
      { type: "null" },
    ] } },
    referencedIds: { $ref: "#/$defs/ids" },
  }, required: ["groups", "referencedIds"], additionalProperties: false,
  $defs: { ids: { type: "array", uniqueItems: true, items: { type: "string" } } } };
  const original = structuredClone({ recall: recall.inputSchema, nested });
  const requests = [], executions = [];
  const valid = { messageIds: ["message-1", "message-2"], offset: null };
  const calls = [
    { type: "function_call", call_id: "duplicate", name: recall.name, arguments: JSON.stringify({ ...valid, messageIds: ["message-1", "message-1"] }) },
    { type: "function_call", call_id: "distinct", name: recall.name, arguments: JSON.stringify(valid) },
  ];
  await consume(streamCodexDirectResponses({ ...directOptions, tools: [
    { name: recall.name, parameters: recall.inputSchema, strict: true, source: recall },
    { name: "nested_unique_arrays", parameters: nested, strict: true, source: {} },
  ],
    executeTool: async (_tool, args, id) => { executions.push({ args, id }); return { ok: true }; },
    fetch: async (_url, init) => { requests.push(JSON.parse(init.body)); return complete(requests.length === 1 ? calls : assistantOutput("Done")); },
  }));
  assert.equal(requests.length, 2);
  assert.doesNotMatch(JSON.stringify(requests[0].tools), /"uniqueItems":/);
  const recallWire = requests[0].tools[0].parameters;
  assert.deepEqual(recallWire.properties.messageIds, { type: "array", minItems: 1, maxItems: 5, items: recall.inputSchema.properties.messageIds.items });
  const nestedWire = requests[0].tools[1].parameters;
  assert.deepEqual(nestedWire.properties.groups.items.anyOf[0], { type: "array", items: { type: "string" } });
  assert.deepEqual(nestedWire.$defs.ids, { type: "array", items: { type: "string" } });
  assert.deepEqual({ recall: recall.inputSchema, nested }, original);
  assert.deepEqual(executions, [{ args: { messageIds: valid.messageIds }, id: "distinct" }]);
  const duplicate = requests[1].input.find(item => item.type === "function_call_output" && item.call_id === "duplicate");
  assert.match(JSON.parse(duplicate.output).error, /Invalid tool arguments: arguments\.messageIds: duplicate items/);
});

test("independent read batches are bounded and writes remain execution barriers", async () => {
  const { streamCodexDirectResponses } = await loadModule();
  let requestCount = 0, active = 0, peak = 0;
  const order = [];
  const names = ["read_a", "read_b", "write", "read_c"];
  await consume(streamCodexDirectResponses({ ...directOptions, maxParallelTools: 2,
    tools: names.map(name => ({ name, parameters: { type: "object" }, source: {}, readOnly: name.startsWith("read") })),
    fetch: async () => complete(++requestCount === 1 ? names.map(name => ({ type: "function_call", call_id: name, name, arguments: "{}" })) : assistantOutput("Done")),
    executeTool: async tool => {
      active++; peak = Math.max(peak, active); order.push(`start:${tool.name}`);
      await new Promise(resolve => setImmediate(resolve));
      order.push(`end:${tool.name}`); active--;
      return { name: tool.name };
    },
  }));
  assert.equal(peak, 2);
  assert.ok(order.indexOf("start:write") > order.indexOf("end:read_a"));
  assert.ok(order.indexOf("start:write") > order.indexOf("end:read_b"));
  assert.ok(order.indexOf("start:read_c") > order.indexOf("end:write"));
});

test("native client search registers only returned authorized definitions and preserves their placement", async () => {
  const { streamCodexDirectResponses } = await loadModule();
  const requests = [], executions = [];
  const authorized = { name: "shipping_eta", description: "Read ETA", parameters: { type: "object", properties: { order_id: { type: "string" } }, required: ["order_id"], additionalProperties: false }, strict: true, source: { accountId: "account-1" } };
  await consume(streamCodexDirectResponses({ ...directOptions, richOutput: true, nativeTools: [{ type: "tool_search", execution: "client", parameters: { type: "object" } }],
    toolSearch: async call => { assert.deepEqual(call.arguments, { goal: "Find shipping" }); assert.equal(call.callId, "discover-1"); return [authorized]; },
    executeTool: async (tool, args) => { executions.push({ tool, args }); return { eta: "Friday" }; },
    fetch: async (_url, init) => {
      requests.push(JSON.parse(init.body));
      return complete(requests.length === 1 ? [{ type: "tool_search_call", execution: "client", call_id: "discover-1", arguments: { goal: "Find shipping" } }]
        : requests.length === 2 ? [{ type: "function_call", call_id: "eta-1", name: "shipping_eta", arguments: '{"order_id":"order-1"}' }, { type: "function_call", call_id: "forbidden-1", name: "delete_order", arguments: "{}" }] : assistantOutput("Friday"));
    },
  }));
  assert.equal(executions.length, 1);
  assert.deepEqual(executions[0], { tool: authorized, args: { order_id: "order-1" } });
  assert.equal(requests[1].tools.some(tool => tool.name === "shipping_eta"), false);
  assert.equal(requests[1].input.at(-1).type, "tool_search_output");
  assert.equal(requests[1].input.at(-1).tools[0].defer_loading, true);
  assert.match(requests[2].input.find(item => item.type === "function_call_output" && item.call_id === "forbidden-1").output, /Unknown Praxa tool/);
});

test("programmatic calls preserve caller and opaque program replay until the assistant responds", async () => {
  const { streamCodexDirectResponses } = await loadModule();
  const requests = [], caller = { type: "program", caller_id: "program-call-1" };
  const program = { type: "program", id: "program-1", call_id: "program-call-1", code: "text(await tools.inventory({}));", fingerprint: "opaque-state" };
  await consume(streamCodexDirectResponses({ ...directOptions, richOutput: true, nativeTools: [{ type: "programmatic_tool_calling" }],
    tools: [{ name: "inventory", source: {}, parameters: { type: "object" }, allowedCallers: ["programmatic"], outputSchema: { type: "object" } }], executeTool: async () => ({ count: 2 }),
    fetch: async (_url, init) => {
      requests.push(JSON.parse(init.body));
      return complete(requests.length === 1 ? [program, { type: "function_call", call_id: "inventory-1", name: "inventory", arguments: "{}", caller }]
        : requests.length === 2 ? [{ type: "program_output", call_id: "program-call-1", result: "2", status: "completed" }] : assistantOutput("There are 2."));
    },
  }));
  assert.equal(requests.length, 3);
  assert.deepEqual(requests[1].input.find(item => item.type === "program"), program);
  assert.deepEqual(requests[1].input.find(item => item.type === "function_call_output").caller, caller);
  assert.equal(requests[2].input.at(-1).type, "program_output");
});

test("tool results preserve MCP image and structured content instead of stringifying every block", async () => {
  const { streamCodexDirectResponses } = await loadModule();
  const requests = [];
  await consume(streamCodexDirectResponses({ ...directOptions, tools: [{ name: "inspect", source: {}, parameters: { type: "object" } }],
    executeTool: async () => ({ mcpResult: { content: [{ type: "text", text: "Screenshot" }, { type: "image", mimeType: "image/png", data: "YWJj" }, { type: "resource_link", uri: "local-artifact:1", name: "Report" }], structuredContent: { count: 2 } } }),
    fetch: async (_url, init) => { requests.push(JSON.parse(init.body)); return complete(requests.length === 1 ? [{ type: "function_call", name: "inspect", call_id: "inspect-1", arguments: "{}" }] : assistantOutput("Done")); },
  }));
  const content = requests[1].input.at(-1).output;
  assert.equal(content[0].text, "Screenshot");
  assert.deepEqual(content[1], { type: "input_image", image_url: "data:image/png;base64,YWJj" });
  assert.equal(JSON.parse(content[2].text).uri, "local-artifact:1");
  assert.deepEqual(JSON.parse(content[3].text), { structuredContent: { count: 2 } });
});

test("incomplete responses, unsupported required actions and duplicate function calls do not appear successful", async t => {
  const { streamCodexDirectResponses } = await loadModule();
  for (const variant of ["incomplete", "unsupported", "duplicate"]) await t.test(variant, async () => {
    let executions = 0;
    const call = { type: "function_call", call_id: "repeat", name: "write", arguments: "{}" };
    await assert.rejects(() => consume(streamCodexDirectResponses({ ...directOptions, richOutput: true,
      tools: [{ name: "write", source: {}, parameters: { type: "object" } }], executeTool: async () => { executions++; },
      fetch: async () => variant === "incomplete" ? sse([{ type: "response.incomplete", response: { incomplete_details: { reason: "max_output_tokens" } } }])
        : complete(variant === "unsupported" ? [{ type: "shell_call", call_id: "shell-1" }, ...assistantOutput("Done")] : [call, call]),
    })), variant === "incomplete" ? /incomplete.*max_output_tokens/ : variant === "unsupported" ? /unsupported action shell_call/ : /duplicate tool call/);
    assert.equal(executions, 0);
  });
});

test("final response budget forbids fresh tool work and supplies one answer opportunity", async () => {
  const { streamCodexDirectResponses } = await loadModule();
  const requests = []; let executions = 0;
  await assert.rejects(() => consume(streamCodexDirectResponses({ ...directOptions, maxSteps: 2,
    tools: [{ name: "write", source: {}, parameters: { type: "object" } }], executeTool: async () => { executions++; return "Saved"; },
    fetch: async (_url, init) => { requests.push(JSON.parse(init.body)); return complete([{ type: "function_call", name: "write", call_id: `write-${requests.length}`, arguments: "{}" }]); },
  })), /final actions were not executed/);
  assert.equal(executions, 1);
  assert.equal(requests[1].tool_choice, "none");
});

test("a refusal is explicit and available as final text even without text delta events", async () => {
  const { streamCodexDirectResponses } = await loadModule();
  const events = await consume(streamCodexDirectResponses({ ...directOptions, richOutput: true,
    fetch: async () => complete([{ type: "message", role: "assistant", content: [{ type: "refusal", refusal: "I cannot do that." }] }]),
  }));
  assert.equal(events.find(event => event.type === "refusal").text, "I cannot do that.");
  assert.equal(events.at(-1).text, "I cannot do that.");
  assert.equal(events.at(-1).refusal, "I cannot do that.");
});

test("async launches precede waits and original completed outputs precede wait status", async () => {
  const { streamCodexDirectResponses } = await loadModule();
  const tasks = [], completions = [], order = [], requests = [];
  const registry = {
    list: () => tasks, peekCompleted: () => completions,
    launch: input => { order.push(`launch:${input.taskHandle}`); tasks.push({ ...input, status: "running" }); },
    wait: async handles => {
      order.push("wait");
      for (const task of tasks) { assert.ok(handles.includes(task.taskHandle)); task.status = "succeeded"; completions.push({ type: "function_call_output", call_id: task.callId, callId: task.callId, taskHandle: task.taskHandle, output: JSON.stringify(await task.execute(new AbortController().signal)), callItem: task.callItem }); }
      return { tasks, completed: completions, timedOut: false };
    },
  };
  await consume(streamCodexDirectResponses({ ...directOptions, richOutput: true, asyncTasks: registry,
    tools: [{ name: "lookup", source: {}, async: true, parameters: { type: "object", properties: { task_handle: { type: "string" } }, required: ["task_handle"] } }, { name: "wait_for_tasks", source: {}, parameters: { type: "object" } }],
    executeTool: async (_tool, args) => ({ answer: 42, task_handle: args.task_handle }),
    fetch: async (_url, init) => { requests.push(JSON.parse(init.body)); return complete(requests.length === 1 ? [
      { type: "function_call", call_id: "wait-1", name: "wait_for_tasks", arguments: '{"task_handles":["lookup-one"]}' },
      { type: "function_call", call_id: "lookup-1", name: "lookup", async: true, arguments: '{"task_handle":"lookup-one"}' },
    ] : assistantOutput("42")); },
  }));
  assert.deepEqual(order, ["launch:lookup-one", "wait"]);
  const results = requests[1].input.filter(item => item.type === "function_call_output");
  assert.deepEqual(results.map(item => item.call_id), ["lookup-1", "wait-1"]);
  assert.equal(JSON.parse(results[0].output).answer, 42);
  assert.equal(requests[0].tools[0].async, true);
});

test("async pending answers preserve pending status and resumed completions are not duplicated", async () => {
  const { streamCodexDirectResponses } = await loadModule();
  const tasks = [], completions = [];
  const registry = { list: () => tasks, peekCompleted: () => completions, launch: input => tasks.push({ ...input, status: "running" }) };
  const tool = { name: "long_read", source: {}, async: true, parameters: { type: "object" } };
  const initial = await consume(streamCodexDirectResponses({ ...directOptions, richOutput: true, asyncTasks: registry, tools: [tool], executeTool: async () => "unused",
    fetch: async () => complete([{ type: "function_call", call_id: "long-1", name: "long_read", async: true, arguments: '{"task_handle":"long-one"}' }, ...assistantOutput("The lookup is running.")]),
  }));
  const pending = initial.at(-1);
  assert.equal(pending.status, "pending"); assert.equal(pending.final, false);
  assert.equal(pending.inputItems.some(item => item.type === "function_call_output"), false);
  tasks[0].status = "succeeded";
  completions.push({ type: "function_call_output", callId: "long-1", call_id: "long-1", taskHandle: "long-one", output: "42", callItem: tasks[0].callItem });
  let resumedInput;
  const resumed = await consume(streamCodexDirectResponses({ ...directOptions, richOutput: true, asyncTasks: registry, input: [...pending.inputItems, { type: "function_call_output", call_id: "long-1", output: "42" }],
    fetch: async (_url, init) => { resumedInput = JSON.parse(init.body).input; return complete(assistantOutput("The result is 42.")); },
  }));
  assert.equal(resumedInput.filter(item => item.type === "function_call_output" && item.call_id === "long-1").length, 1);
  assert.equal(resumed.at(-1).final, true);
});

test("computer activation keeps read discovery parallel until the selected target succeeds", async () => {
  const { streamCodexDirectResponses } = await loadModule();
  const requests = [];
  await consume(streamCodexDirectResponses({ ...directOptions, computerActivationToolName: "select_target", computer: async () => ({ imageUrl }),
    tools: [{ name: "select_target", source: {}, parameters: { type: "object" } }], executeTool: async () => ({ result: { case: "success", value: {} } }),
    fetch: async (_url, init) => {
      requests.push(JSON.parse(init.body));
      return complete(requests.length === 1 ? [{ type: "function_call", call_id: "select-1", name: "select_target", arguments: "{}" }]
        : requests.length === 2 ? [{ type: "computer_call", call_id: "screen-1", action: { type: "screenshot" } }] : assistantOutput("Done"));
    },
  }));
  assert.equal(requests[0].parallel_tool_calls, true);
  assert.equal(requests[0].tools.some(tool => tool.type === "computer"), false);
  assert.equal(requests[1].parallel_tool_calls, false);
  assert.equal(requests[1].tools.some(tool => tool.type === "computer"), true);
});

test("hosted search emits visible activity before its answer and final annotations", async () => {
  const { streamCodexDirectResponses } = await loadModule();
  const events = await consume(streamCodexDirectResponses({ ...directOptions, richOutput: true, nativeTools: [{ type: "web_search" }], fetch: async () => sse([
    { type: "response.output_item.added", item: { id: "search-progress", type: "web_search_call", status: "in_progress" } },
    { type: "response.web_search_call.searching", item_id: "search-progress" },
    { type: "response.output_text.delta", delta: "Answer" },
    { type: "response.completed", response: { id: "r-progress", output: [{ id: "search-progress", type: "web_search_call", status: "completed" }, ...assistantOutput("Answer")] } },
  ]) }));
  assert.equal(events[0].type, "metadata");
  assert.equal(events[0].metadata.activities[0].status, "in_progress");
  assert.equal(events[1].metadata.activities[0].status, "searching");
  assert.equal(events.at(-1).metadata.activities[0].status, "completed");
});

test("strict first-party primitive enums and constants get explicit types without changing third-party schemas", async () => {
  const { streamCodexDirectResponses } = await loadModule();
  const requests = [];
  const parameters = { type: "object", properties: {
    kind: { enum: ["profile", "log"] }, scope: { enum: ["agent", "user", "project"] },
    mode: { const: "remember" }, attempts: { enum: [1, 2] }, enabled: { const: true },
  }, required: ["kind", "mode", "attempts", "enabled"], additionalProperties: false };
  const thirdParty = { type: "object", oneOf: [{ required: ["first"] }, { required: ["second"] }] };
  await consume(streamCodexDirectResponses({ ...directOptions, tools: [
    { name: "remember", strict: true, parameters, source: {} },
    { name: "external", strict: false, parameters: thirdParty, source: {} },
  ], fetch: async (_url, init) => { requests.push(JSON.parse(init.body)); return complete(assistantOutput("Done")); } }));
  const fields = requests[0].tools[0].parameters.properties;
  assert.deepEqual(fields.kind, { type: "string", enum: ["profile", "log"] });
  assert.deepEqual(fields.scope.anyOf[0], { type: "string", enum: ["agent", "user", "project"] });
  assert.deepEqual(fields.mode, { type: "string", enum: ["remember"] });
  assert.deepEqual(fields.attempts, { type: "integer", enum: [1, 2] });
  assert.deepEqual(fields.enabled, { type: "boolean", enum: [true] });
  assert.deepEqual(requests[0].tools[1].parameters, thirdParty);
  assert.deepEqual(parameters.properties.mode, { const: "remember" });
});

test("unsupported strict schema composition is rejected before dispatch", async t => {
  const { streamCodexDirectResponses } = await loadModule();
  for (const keyword of ["oneOf", "allOf"]) await t.test(keyword, async () => {
    let requests = 0;
    await assert.rejects(() => consume(streamCodexDirectResponses({ ...directOptions,
      tools: [{ name: "invalid", source: {}, strict: true, parameters: { type: "object", properties: { input: { [keyword]: [{ type: "string" }, { type: "number" }] } }, additionalProperties: false } }],
      fetch: async () => { requests++; return complete(assistantOutput("Done")); },
    })), new RegExp(`do not support ${keyword}`));
    assert.equal(requests, 0);
  });
});
