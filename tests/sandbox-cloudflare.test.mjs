import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

async function load(entry) {
  const bundle = await build({ entryPoints: [entry], platform: "node", bundle: true, write: false, format: "esm" });
  return import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
}
const { cloudflare, parseCloudflareSecret } = await load("source/electron-main/nullwright/sandboxes/cloudflare.ts");

const token = "abcdefghijklmnopqrstuvwxyz0123456789_-AB";
const key = { secret: "https://box.example.workers.dev#" + token };
const id = "nw-" + "a1".repeat(16);
const signal = new AbortController().signal;
const reply = (body, status = 200) => new Response(body === null ? null : JSON.stringify(body), { status });

function serve(t, handler) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, method: options.method, auth: options.headers.Authorization, body: options.body && JSON.parse(options.body) });
    return handler(calls.at(-1));
  });
  return calls;
}

test("secret parsing accepts the documented form only", () => {
  assert.deepEqual(parseCloudflareSecret(key.secret), { base: "https://box.example.workers.dev", token });
  assert.equal(parseCloudflareSecret("https://box.example.workers.dev/#" + token).base, "https://box.example.workers.dev");
  for (const bad of [
    "http://box.example.workers.dev#" + token, "box.example.workers.dev#" + token, "https://box.example.workers.dev",
    "https://box.example.workers.dev#short", "https://box.example.workers.dev#" + token + "!",
    "https://u:p@box.example.workers.dev#" + token, "https://box.example.workers.dev/path#" + token,
    "https://box.example.workers.dev?x=1#" + token, "https://localhost#" + token, "",
  ]) assert.throws(() => parseCloudflareSecret(bad), /must look like/, bad);
});

test("create, exec and destroy call the Worker with the bearer token", async t => {
  const calls = serve(t, call => call.method === "DELETE" ? reply(null, 204)
    : call.url.endsWith("/exec") ? reply({ exitCode: 0, stdout: "hi\n", stderr: "" }) : reply({ id }, 201));
  assert.equal(cloudflare.blocksInternet, true);
  assert.equal(await cloudflare.create(key, { internet: false, minutes: 15 }, signal), id);
  assert.deepEqual(await cloudflare.exec(key, id, "echo hi", 30, signal), { exitCode: 0, stdout: "hi\n", stderr: "" });
  await cloudflare.destroy(key, id);
  assert.deepEqual(calls.map(c => [c.method, c.url]), [
    ["POST", "https://box.example.workers.dev/sandboxes"],
    ["POST", "https://box.example.workers.dev/sandboxes/" + id + "/exec"],
    ["DELETE", "https://box.example.workers.dev/sandboxes/" + id],
  ]);
  assert.ok(calls.every(c => c.auth === "Bearer " + token));
  assert.deepEqual(calls[0].body, { internet: false, minutes: 15 });
  assert.deepEqual(calls[1].body, { command: "echo hi", timeoutSeconds: 30 });
});

test("non-zero exit is a result and output is capped at 1 MB", async t => {
  serve(t, () => reply({ exitCode: 2, stdout: "x".repeat(2 * 1024 * 1024), stderr: "boom" }));
  const result = await cloudflare.exec(key, id, "false", 5, signal);
  assert.equal(result.exitCode, 2);
  assert.equal(result.stdout.length, 1024 * 1024);
  assert.equal(result.stderr, "boom");
});

test("unreadable responses and bad ids are rejected", async t => {
  serve(t, () => reply({ id: "../x" }));
  await assert.rejects(cloudflare.create(key, { internet: true, minutes: 5 }, signal), /did not return a sandbox ID/);
  serve(t, () => reply({ exitCode: "0" }));
  await assert.rejects(cloudflare.exec(key, id, "true", 5, signal), /unreadable command result/);
  await assert.rejects(cloudflare.exec(key, "../x", "true", 5, signal), /not valid/);
});

test("destroy treats 404 as success but surfaces other failures", async t => {
  serve(t, () => reply({ error: "x" }, 404));
  await cloudflare.destroy(key, id);
  serve(t, () => reply({ error: "x" }, 500));
  await assert.rejects(cloudflare.destroy(key, id), /HTTP 500/);
});

test("401 reports a rejected key without leaking the token", async t => {
  serve(t, () => reply({ error: "Unauthorized" }, 401));
  await assert.rejects(cloudflare.create(key, { internet: false, minutes: 5 }, signal), error => {
    assert.match(error.message, /rejected the saved key/);
    assert.ok(!error.message.includes(token));
    return true;
  });
});

test("a bad saved secret fails before any request", async t => {
  const calls = serve(t, () => reply({ id }));
  await assert.rejects(cloudflare.create({ secret: "nope" }, { internet: false, minutes: 5 }, signal), /must look like/);
  assert.equal(calls.length, 0);
});
