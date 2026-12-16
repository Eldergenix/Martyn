import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

async function load(entry) {
  const bundle = await build({ entryPoints: [entry], platform: "node", bundle: true, write: false, format: "esm" });
  return import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
}
const signal = new AbortController().signal;
const KEY = { secret: "sk-test-secret-123" };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

const { deepinfra } = await load("source/electron-main/nullwright/sandboxes/deepinfra.ts");
const ndjson = (...lines) => new Response(lines.map(line => JSON.stringify(line)).join("\n") + "\n", { status: 200 });

function serve(t, onExec) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (init.method === "POST" && String(url) === "https://api.deepinfra.com/v1/sandboxes") return json({ sandbox_id: "sb-1" });
    if (String(url).endsWith("/exec")) return onExec(init);
    if (init.method === "DELETE") return new Response(null, { status: 404 });
    return json({ sandbox_id: "sb-1", state: "running" });
  });
  return calls;
}

test("create sends the key and idle timeout, then waits for running", async t => {
  const calls = serve(t, () => ndjson({ returncode: 0 }));
  assert.equal(await deepinfra.create(KEY, { internet: true, minutes: 10 }, signal), "sb-1");
  assert.equal(calls[0].init.headers.Authorization, "Bearer " + KEY.secret);
  const body = JSON.parse(calls[0].init.body);
  assert.deepEqual([body.plan, body.timeout_seconds], ["small", 600]);
  assert.equal(deepinfra.blocksInternet, false);
});

test("exec returns output and a non-zero exit code", async t => {
  const calls = serve(t, () => ndjson({ stdout: "hi\n" }, { stderr: "oops" }, { returncode: 2 }));
  const result = await deepinfra.exec(KEY, "sb-1", "echo hi", 30, signal);
  assert.deepEqual(result, { exitCode: 2, stdout: "hi\n", stderr: "oops" });
  assert.deepEqual(JSON.parse(calls[0].init.body).command, ["sh", "-c", "echo hi"]);
});

test("exec truncates output at 1 MB", async t => {
  serve(t, () => ndjson({ stdout: "a".repeat(1024 * 1024 + 10) }, { returncode: 0 }));
  const result = await deepinfra.exec(KEY, "sb-1", "yes", 30, signal);
  assert.equal(result.stdout.length, 1024 * 1024);
});

test("a terminal error line fails the command without echoing details", async t => {
  serve(t, () => ndjson({ error: "timeout with secret" }));
  await assert.rejects(deepinfra.exec(KEY, "sb-1", "sleep 99", 1, signal), error => !error.message.includes("secret"));
});

test("destroy treats 404 as success", async t => {
  serve(t, () => ndjson({ returncode: 0 }));
  await deepinfra.destroy(KEY, "sb-1");
});

test("a 401 says the key was rejected without leaking it", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response(KEY.secret, { status: 401 }));
  await assert.rejects(deepinfra.create(KEY, { internet: true, minutes: 1 }, signal), error => {
    assert.match(error.message, /rejected the saved key/);
    assert.ok(!error.message.includes(KEY.secret));
    return true;
  });
});
