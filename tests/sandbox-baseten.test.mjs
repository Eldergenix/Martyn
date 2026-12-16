import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

async function load(entry) {
  const bundle = await build({ entryPoints: [entry], platform: "node", bundle: true, write: false, format: "esm" });
  return import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
}

const { baseten } = await load("source/electron-main/nullwright/sandboxes/baseten.ts");
const key = { secret: "bt-SECRET" };
const signal = new AbortController().signal;
const handle = "nw-1|https://sbx-nw-1.us-pdx-1.b10.co";

function serve(t, { process = { exitCode: 0, stdout: "", stderr: "" }, deleteStatus = 202 } = {}) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ method: options.method, url, headers: options.headers, body: options.body && JSON.parse(options.body) });
    if (url === "https://api.baseten.co/v1/sandboxes/instances")
      return Response.json({ name: "nw-1", url: "https://sbx-nw-1.us-pdx-1.b10.co/", status: "DEPLOYED" }, { status: 201 });
    if (url === "https://api.baseten.co/v1/token") return Response.json({ token: "sbx-token", expires_at: "2030-01-01T00:00:00Z" });
    if (url === "https://sbx-nw-1.us-pdx-1.b10.co/process") return Response.json(process);
    if (options.method === "DELETE") return new Response("", { status: deleteStatus });
    return new Response("", { status: 404 });
  });
  return calls;
}

test("create sets the lifetime and does not claim to block internet", async t => {
  const calls = serve(t);
  assert.equal(baseten.blocksInternet, false);
  const id = await baseten.create(key, { internet: true, minutes: 15 }, signal);
  assert.match(id, /^nullwright-[0-9a-f]+\|https:\/\/sbx-nw-1\.us-pdx-1\.b10\.co$/);
  assert.equal(calls[0].headers.Authorization, "Bearer bt-SECRET");
  assert.deepEqual(calls[0].body.lifecycle.expiration_policies, [{ type: "TTL_MAX_AGE", value: "15m", action: "DELETE" }]);
});

test("exec uses a sandbox token and returns a non-zero exit as a result", async t => {
  const calls = serve(t, { process: { exitCode: 2, stdout: "o", stderr: "e" } });
  const result = await baseten.exec(key, handle, "echo 'hi'; exit 2", 30, signal);
  assert.deepEqual(result, { exitCode: 2, stdout: "o", stderr: "e" });
  const run = calls.at(-1);
  assert.equal(run.headers.Authorization, "Bearer sbx-token");
  assert.equal(run.body.command, "sh -c 'echo '\\''hi'\\''; exit 2'");
  assert.equal(run.body.waitForCompletion, true);
});

test("exec truncates output at 1 MB", async t => {
  serve(t, { process: { exitCode: 0, stdout: "a".repeat(2000000), stderr: "" } });
  const result = await baseten.exec(key, handle, "yes", 30, signal);
  assert.equal(result.stdout.length, 1024 * 1024);
});

test("destroy treats a missing sandbox as gone", async t => {
  const calls = serve(t, { deleteStatus: 404 });
  await baseten.destroy(key, handle);
  assert.equal(calls[0].url, "https://api.baseten.co/v1/sandboxes/instances/nw-1");
});

test("a rejected key never appears in the error", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response("bt-SECRET", { status: 401 }));
  await assert.rejects(baseten.create(key, { internet: true, minutes: 5 }, signal), error => {
    assert.match(error.message, /rejected the saved key/);
    assert.equal(error.message.includes("bt-SECRET"), false);
    return true;
  });
});
