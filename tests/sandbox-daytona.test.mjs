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

const { daytona } = await load("source/electron-main/nullwright/sandboxes/daytona.ts");

function serve(t, onExec) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, init });
    if (init.method === "POST" && u === "https://app.daytona.io/api/sandbox") return json({ id: "sb-1", state: "creating" });
    if (u.endsWith("/toolbox-proxy-url")) return json({ url: "https://proxy.app.daytona.io/toolbox" });
    if (u.endsWith("/process/execute")) return onExec(init);
    if (init.method === "DELETE") return new Response(null, { status: 404 });
    return json({ id: "sb-1", state: "started" });
  });
  return calls;
}

test("create blocks the network when internet is off and sets lifetime", async t => {
  const calls = serve(t, () => json({}));
  assert.equal(await daytona.create(KEY, { internet: false, minutes: 7 }, signal), "sb-1");
  assert.equal(calls[0].init.headers.Authorization, "Bearer " + KEY.secret);
  const body = JSON.parse(calls[0].init.body);
  assert.deepEqual([body.networkBlockAll, body.autoStopInterval, body.ttlMinutes], [true, 7, 7]);
  assert.equal(daytona.blocksInternet, true);
});

test("create allows the network when internet is on", async t => {
  const calls = serve(t, () => json({}));
  await daytona.create(KEY, { internet: true, minutes: 1 }, signal);
  assert.equal(JSON.parse(calls[0].init.body).networkBlockAll, false);
});

test("exec returns the result and a non-zero exit code via the toolbox proxy", async t => {
  const calls = serve(t, () => json({ exitCode: 4, result: "boom" }));
  const result = await daytona.exec(KEY, "sb-1", "echo 'it'", 20, signal);
  assert.deepEqual(result, { exitCode: 4, stdout: "boom", stderr: "" });
  const run = calls.at(-1);
  assert.equal(run.url, "https://proxy.app.daytona.io/toolbox/sb-1/process/execute");
  const body = JSON.parse(run.init.body);
  assert.equal(body.timeout, 20);
  assert.equal(body.command, "sh -c 'echo '\\''it'\\'''");
});

test("exec truncates output at 1 MB", async t => {
  serve(t, () => json({ exitCode: 0, result: "a".repeat(1024 * 1024 + 9) }));
  const result = await daytona.exec(KEY, "sb-1", "yes", 20, signal);
  assert.equal(result.stdout.length, 1024 * 1024);
});

test("destroy treats 404 as success", async t => {
  serve(t, () => json({}));
  await daytona.destroy(KEY, "sb-1");
});

test("a 401 says the key was rejected without leaking it", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response(KEY.secret, { status: 401 }));
  await assert.rejects(daytona.create(KEY, { internet: true, minutes: 1 }, signal), error => {
    assert.match(error.message, /rejected the saved key/);
    assert.ok(!error.message.includes(KEY.secret));
    return true;
  });
});
