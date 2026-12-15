import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { before, after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let temporary, runtime;
before(async () => {
  temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-response-state-"));
  const output = path.join(temporary, "runtime.mjs");
  await build({ stdin: { contents: [
    'export * from "./source/host/extensions/inference/provider-message-input.ts";',
    'export * from "./source/node-agent-coordinator/routed-response-state.ts";',
  ].join("\n"), resolveDir: root }, outfile: output, bundle: true, platform: "node", format: "esm", target: "node22", logLevel: "silent" });
  runtime = await import(pathToFileURL(output).href);
});
after(async () => { if (temporary) await rm(temporary, { recursive: true, force: true }); });

const scope = { accountId: "account-a", conversationId: "room-a", memberId: "ada" };
const policy = { instructions: "Keep the same permissions.", tools: [{ name: "read_document" }], documentRevision: "1" };
const history = [{ role: "user", content: "Read my report." }, { role: "assistant", content: "The report is ready." }];
const appended = { role: "user", content: "Summarize the findings." };
const replayItems = [
  { role: "user", content: "Read my report." },
  { type: "reasoning", id: "rs_opaque", encrypted_content: "OPAQUE_PROVIDER_ENCRYPTED_REASONING", summary: [] },
  { type: "function_call", call_id: "call_read_report", name: "read_document", arguments: '{"file":"report"}' },
  { type: "function_call_output", call_id: "call_read_report", output: '{"content":"The approved report","version":1}' },
  { type: "message", id: "msg_answer", role: "assistant", status: "completed", content: [{ type: "output_text", text: "The report is ready.", annotations: [] }] },
];
const savedState = () => ({ messages: structuredClone(history), policy: structuredClone(policy), inputItems: structuredClone(replayItems), responseId: "resp_saved" });

test("Responses conversion preserves explicit message roles and actual image/file blocks", () => {
  const converted = runtime.providerMessagesToResponsesInput([
    { role: "system", content: "Application policy" },
    { role: "developer", content: "Runtime instructions" },
    { role: "assistant", content: "Prior assistant reply" },
    { role: "user", content: [
      { type: "text", text: "Inspect these files." },
      { type: "image", image: new Uint8Array([1, 2, 3]), mimeType: "image/png", detail: "high" },
      { type: "input_image", image_url: new URL("https://example.test/image.png") },
      { type: "file", filename: "report.pdf", data: new Uint8Array([4, 5, 6]), mimeType: "application/pdf" },
      { type: "input_file", file_id: "file_authorized" },
    ] },
  ]);
  assert.deepEqual(converted.slice(0, 3), [
    { role: "system", content: "Application policy" },
    { role: "developer", content: "Runtime instructions" },
    { role: "assistant", content: "Prior assistant reply" },
  ]);
  assert.equal(converted[3].role, "user");
  assert.deepEqual(converted[3].content, [
    { type: "input_text", text: "Inspect these files." },
    { type: "input_image", image_url: "data:image/png;base64,AQID", detail: "high" },
    { type: "input_image", image_url: "https://example.test/image.png" },
    { type: "input_file", filename: "report.pdf", file_data: "data:application/pdf;base64,BAUG" },
    { type: "input_file", file_id: "file_authorized" },
  ]);
});

test("typed tool calls and results preserve pairing, caller metadata, and encrypted reasoning", () => {
  const caller = { type: "programmatic_tool_calling", program_id: "program_read" };
  const result = [{ type: "input_text", text: "The document excerpt" }, { type: "input_image", image_url: "data:image/png;base64,AQID" }];
  const items = runtime.providerMessagesToResponsesInput([
    { role: "assistant", content: [
      { type: "reasoning", id: "rs_before_call", encrypted_content: "OPAQUE_REASONING", summary: [] },
      { type: "tool-call", toolCallId: "call_document", toolName: "read_document", args: { page: 2 }, caller },
    ] },
    { role: "tool", content: [{ type: "tool-result", toolCallId: "call_document", result, caller }] },
    { role: "assistant", content: "Here is the result." },
  ]);
  assert.deepEqual(items[0], { type: "reasoning", id: "rs_before_call", encrypted_content: "OPAQUE_REASONING", summary: [] });
  assert.deepEqual(items[1], { type: "function_call", call_id: "call_document", name: "read_document", arguments: '{"page":2}', caller });
  assert.deepEqual(items[2], { type: "function_call_output", call_id: "call_document", output: result, caller });
  assert.deepEqual(items[3], { role: "assistant", content: "Here is the result." });
  assert.throws(() => runtime.providerMessagesToResponsesInput([{ role: "tool", content: [{ type: "tool-result", result: "orphan without identity" }] }]), /call identity|identity|invalid/i);
});

test("local file image URLs cannot bypass validation through URL objects", () => {
  for (const image of ["file:///private/report.png", new URL("file:///private/report.png")]) {
    assert.throws(() => runtime.providerMessagesToResponsesInput([{ role: "user", content: [{ type: "image", image }] }]), /image|URL|protocol/i);
  }
});

test("durable replay appends new input without reconstructing or splitting original provider items", async () => {
  const directory = await mkdtemp(path.join(temporary, "append-"));
  const first = runtime.createRoutedResponseState(directory, scope);
  await first.save(savedState(), () => {});
  // A fresh store instance represents the next turn or a restarted coordinator.
  const reopened = runtime.createRoutedResponseState(directory, scope);
  const actual = await reopened.resume([...history, appended], policy);
  assert.deepEqual(actual, [...replayItems, appended]);
  assert.equal(actual[1].encrypted_content, "OPAQUE_PROVIDER_ENCRYPTED_REASONING");
  assert.equal(actual[2].call_id, actual[3].call_id);
  assert.deepEqual(replayItems[3], { type: "function_call_output", call_id: "call_read_report", output: '{"content":"The approved report","version":1}' });
});

test("replay invalidates changed policy, edited or compacted history, and foreign account/room/member scopes", async () => {
  const directory = await mkdtemp(path.join(temporary, "isolation-"));
  const store = runtime.createRoutedResponseState(directory, scope);
  await store.save(savedState(), () => {});
  assert.equal(await store.resume([...history, appended], { ...policy, instructions: "Changed policy" }), undefined);
  assert.equal(await store.resume([...history, appended], { ...policy, documentRevision: "2" }), undefined);
  assert.equal(await store.resume([{ ...history[0], content: "An edited report request" }, history[1], appended], policy), undefined);
  assert.equal(await store.resume([history[1], appended], policy), undefined);
  assert.equal(await store.resume(history, policy), undefined, "unchanged history is not an additional turn");
  assert.equal(await store.resume([...history, { role: "assistant", content: "Unexpected unpaired assistant continuation" }], policy), undefined);
  for (const foreign of [
    { ...scope, accountId: "account-b" },
    { ...scope, conversationId: "room-b" },
    { ...scope, memberId: "bea" },
  ]) assert.equal(await runtime.createRoutedResponseState(directory, foreign).resume([...history, appended], policy), undefined);
});

test("cancellation after writing a replacement preserves the previous durable replay atomically", async () => {
  const directory = await mkdtemp(path.join(temporary, "cancel-"));
  const store = runtime.createRoutedResponseState(directory, scope);
  await store.save(savedState(), () => {});
  const responseDirectory = path.join(directory, "response-state");
  const savedFile = (await readdir(responseDirectory)).find(name => name.endsWith(".json"));
  assert.ok(savedFile);
  const before = await readFile(path.join(responseDirectory, savedFile), "utf8");
  let cancellationReached = false;
  const replacement = { ...savedState(), responseId: "resp_new", inputItems: [...replayItems, { role: "user", content: "UNCOMMITTED_NEW_INPUT" }] };
  await assert.rejects(store.save(replacement, () => {
    // The source checks current account/cancellation after writing but before
    // rename. Inject cancellation at that actual filesystem boundary.
    if (existsSync(responseDirectory) && readdirSync(responseDirectory).some(name => name.endsWith(".tmp"))) {
      cancellationReached = true;
      throw new Error("Account changed while saving.");
    }
  }), /Account changed while saving/);
  assert.equal(cancellationReached, true);
  assert.equal(await readFile(path.join(responseDirectory, savedFile), "utf8"), before);
  assert.equal((await readdir(responseDirectory)).some(name => name.endsWith(".tmp")), false, "cancelled saves remove their uncommitted temporary file");
  assert.deepEqual(await store.resume([...history, appended], policy), [...replayItems, appended]);
});
