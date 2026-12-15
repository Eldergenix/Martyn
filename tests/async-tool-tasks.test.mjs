import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let modulePromise;
function loadModule() {
  modulePromise ??= build({ entryPoints: [path.join(repoRoot, "source/host/extensions/inference/async-tool-tasks.ts")], bundle: true, write: false, platform: "node", format: "esm", target: "es2022" }).then(result => import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`));
  return modulePromise;
}

const scope = { accountId: "account-one", conversationId: "room-one", memberId: "member-one" };
const callItem = { type: "function_call", name: "lookup", arguments: '{"query":"hello"}', call_id: "call-one", async: true };
const invocation = { callId: "call-one", taskHandle: "lookup-one", toolName: "lookup", input: { query: "hello" }, callItem };

async function fixture(t) {
  const { openAsyncToolTaskRegistry, ...api } = await loadModule();
  const directory = await mkdtemp(path.join(tmpdir(), "praxa-async-tools-"));
  const storePath = path.join(directory, "jobs.json");
  const registry = openAsyncToolTaskRegistry({ storePath, scope });
  t.after(async () => { registry.close(); await rm(directory, { recursive: true, force: true }); });
  return { registry, storePath, openAsyncToolTaskRegistry, ...api };
}

test("async jobs persist before dispatch, deduplicate side effects, and preserve results until acknowledged", async t => {
  const { registry, storePath, openAsyncToolTaskRegistry } = await fixture(t);
  let executions = 0;
  let finish;
  const execute = async () => {
    executions += 1;
    const stored = JSON.parse(await readFile(storePath, "utf8"));
    assert.equal(stored.tasks[0].status, "running");
    return new Promise(resolve => { finish = resolve; });
  };
  registry.launch({ ...invocation, execute });
  registry.launch({ ...invocation, execute });
  assert.equal(openAsyncToolTaskRegistry({ storePath, scope }), registry);
  assert.throws(() => registry.launch({ ...invocation, input: { query: "changed" }, execute }), /cannot be reused/);
  assert.throws(() => registry.launch({ ...invocation, taskHandle: "another-handle", execute }), /cannot be reused/);
  while (!finish) await new Promise(resolve => setImmediate(resolve));
  finish({ value: 42 });
  const waited = await registry.wait(["lookup-one"]);
  assert.equal(executions, 1);
  assert.equal(waited.timedOut, false);
  assert.equal(waited.completed[0].call_id, "call-one");
  assert.deepEqual(waited.completed[0].callItem, callItem);
  assert.equal(waited.completed[0].output, '{"value":42}');
  assert.equal(JSON.parse(await readFile(storePath, "utf8")).tasks[0].status, "succeeded");
  assert.deepEqual(registry.takeCompleted(), registry.peekCompleted());
  assert.equal(registry.peekCompleted().length, 1);
  registry.markDelivered(["call-one"]);
  assert.deepEqual(registry.peekCompleted(), []);
  registry.launch({ ...invocation, execute });
  assert.equal(executions, 1);
  assert.equal(typeof JSON.parse(await readFile(storePath, "utf8")).tasks[0].deliveredAt, "number");
});

test("restart records unknown outcomes without replay and rejects a different scope", async t => {
  const { registry, storePath, openAsyncToolTaskRegistry } = await fixture(t);
  registry.close();
  await writeFile(storePath, JSON.stringify({ version: 1, scope, tasks: [{ ...invocation, kind: "function", status: "running", createdAt: 1, updatedAt: 1 }] }), { mode: 0o600 });
  assert.throws(() => openAsyncToolTaskRegistry({ storePath, scope: { ...scope, memberId: "other-member" } }), /does not match/);
  const restored = openAsyncToolTaskRegistry({ storePath, scope });
  t.after(() => restored.close());
  const task = restored.read("lookup-one");
  assert.equal(task.status, "outcome_unknown");
  assert.equal(task.interruption, "restart");
  let executions = 0;
  restored.launch({ ...invocation, execute: async () => { executions += 1; } });
  assert.equal(executions, 0);
  assert.equal(restored.peekCompleted()[0].call_id, "call-one");
  assert.match(restored.peekCompleted()[0].output, /do not replay/);
});

test("wait cancellation and timeout leave jobs running; job cancellation records uncertainty and late evidence", async t => {
  const { registry, storePath } = await fixture(t);
  let finish;
  let executorSignal;
  registry.launch({ ...invocation, execute: async signal => {
    executorSignal = signal;
    return new Promise(resolve => { finish = resolve; });
  } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await registry.wait(["lookup-one"], { timeoutMs: 0 })).timedOut, true);
  assert.equal(registry.read("lookup-one").status, "running");
  const waiter = new AbortController();
  const waiting = registry.wait(["lookup-one"], { signal: waiter.signal });
  waiter.abort(new Error("Stop waiting"));
  await assert.rejects(waiting, /Stop waiting/);
  assert.equal(executorSignal.aborted, false);
  const cancelled = registry.cancel("lookup-one", "timeout");
  assert.equal(cancelled.status, "outcome_unknown");
  assert.equal(cancelled.interruption, "timeout");
  assert.equal(executorSignal.aborted, true);
  registry.markDelivered(["call-one"]);
  finish({ actuallyCompleted: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(registry.read("lookup-one").lateOutcome.status, "succeeded");
  assert.deepEqual(registry.peekCompleted(), []);
  assert.match(JSON.parse(await readFile(storePath, "utf8")).tasks[0].lateOutcome.output, /actuallyCompleted/);
});

test("pre-dispatch cancellation runs no side effect and user input only completes with a human reply", async t => {
  const { registry } = await fixture(t);
  let executions = 0;
  registry.launch({ ...invocation, execute: async () => { executions += 1; } });
  assert.equal(registry.cancel("lookup-one").status, "cancelled");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(executions, 0);
  registry.markDelivered(["call-one"]);
  registry.requestUserInput({ callId: "question-call", taskHandle: "question-one", toolName: "ask_user", input: { question: "Which file?" } });
  assert.deepEqual(registry.peekCompleted(), []);
  assert.equal(registry.read("question-one").status, "awaiting_user");
  assert.throws(() => registry.answerUserInput({ taskHandle: "question-one", replyId: "reply-one", reply: "" }), /actual nonempty reply/);
  registry.answerUserInput({ taskHandle: "question-one", replyId: "reply-one", reply: "Use the report." });
  assert.equal(registry.peekCompleted()[0].output, "Use the report.");
  assert.equal(registry.peekCompleted()[0].call_id, "question-call");
});

test("unsupported async tool kinds and mismatched raw call items never dispatch", async t => {
  const { registry } = await fixture(t);
  let executions = 0;
  const execute = async () => { executions += 1; };
  assert.throws(() => registry.launch({ ...invocation, kind: "mcp", execute }), /Only function and custom/);
  assert.throws(() => registry.launch({ ...invocation, callItem: { ...callItem, call_id: "different-call" }, execute }), /original call ID/);
  assert.throws(() => registry.launch({ ...invocation, timeoutMs: -1, execute }), /timeout is invalid/);
  assert.equal(executions, 0);
  assert.deepEqual(registry.list(), []);
});
