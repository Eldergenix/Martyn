import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-ui-submission-"));
const outfile = path.join(temporary, "submission.mjs");
await build({ entryPoints: ["frontend/src/recovered/features/conversation/workspace/intelligent-ui-submission.ts"],
  outfile, bundle: true, format: "esm", platform: "node", target: "node22" });
const { formatIntelligentUiSubmission, deliverIntelligentUiSubmission, genUiActionIdempotencyKey } = await import(pathToFileURL(outfile).href);
after(() => rm(temporary, { recursive: true, force: true }));

const scope = { accountKey: "account-a", conversationId: "chat-a", messageId: "assistant-a", blockId: "praxa-ui-0" };
const snapshot = { componentId: "dinner", title: "Dinner plan", type: "checklist", values: { reserve: true, note: "A\nsecond line" } };

test("UI feedback is bounded quoted user data, including the original message and block", () => {
  const prompt = formatIntelligentUiSubmission(snapshot, scope);
  assert.match(prompt, /Continue with my selections for "Dinner plan"/);
  assert.ok(prompt.includes('- note: "A\\nsecond line"'));
  assert.ok(prompt.includes('- reserve: true'));
  assert.match(prompt, /assistant message "assistant-a", block "praxa-ui-0"/);
  assert.match(prompt, /do not confirm that an external task was completed/);
  assert.throws(() => formatIntelligentUiSubmission({ ...snapshot, values: { amount: Infinity } }, scope));
  assert.throws(() => formatIntelligentUiSubmission({ ...snapshot, values: { note: "x".repeat(501) } }, scope));
  assert.throws(() => formatIntelligentUiSubmission({ ...snapshot, url: "https://example.test/action" }, scope));
});

test("a stale account or chat cannot dispatch UI feedback", async () => {
  let dispatched = false;
  const submit = () => { dispatched = true; return { completion: Promise.resolve("sent") }; };
  await assert.rejects(deliverIntelligentUiSubmission({ snapshot, scope, currentScope: () => ({ accountKey: "account-b", conversationId: "chat-a" }), submit }), /another account or conversation/);
  await assert.rejects(deliverIntelligentUiSubmission({ snapshot, scope, currentScope: () => ({ accountKey: "account-a", conversationId: "chat-b" }), submit }), /another account or conversation/);
  assert.equal(dispatched, false);
});

test("UI feedback waits for normal journal admission and never treats failure as sent", async () => {
  let finish;
  const completion = new Promise(resolve => { finish = resolve; });
  let dispatched = "", settled = false;
  const delivery = deliverIntelligentUiSubmission({ snapshot, scope, currentScope: () => scope,
    submit: prompt => { dispatched = prompt; return { completion }; } }).then(() => { settled = true; });
  await Promise.resolve();
  assert.equal(settled, false);
  assert.match(dispatched, /Dinner plan/);
  finish("sent");
  await delivery;
  assert.equal(settled, true);
  await assert.rejects(deliverIntelligentUiSubmission({ snapshot, scope, currentScope: () => scope,
    submit: () => ({ completion: Promise.resolve("failed") }) }), /delivery was not confirmed/);
});

test("a recorded native action preserves its key after remount and separates owners and revisions", async () => {
  const surface = { surfaceId: "surface-a", revision: 1 }, action = { actionId: "action-a", operationId: "operation-a" };
  const first = await genUiActionIdempotencyKey(scope, surface, action);
  assert.equal(await genUiActionIdempotencyKey({ ...scope }, { ...surface }, { ...action }), first);
  assert.match(first, /^desktop-genui:[a-f0-9]{64}$/);
  assert.notEqual(await genUiActionIdempotencyKey({ ...scope, accountKey: "account-b" }, surface, action), first);
  assert.notEqual(await genUiActionIdempotencyKey(scope, { ...surface, revision: 2 }, action), first);
});
