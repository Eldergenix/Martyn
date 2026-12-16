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

const { e2b } = await load("source/electron-main/nullwright/sandboxes/e2b.ts");

function envelope(flags, message) {
  const payload = Buffer.from(JSON.stringify(message));
  const head = Buffer.alloc(5);
  head[0] = flags;
  head.writeUInt32BE(payload.length, 1);
  return Buffer.concat([head, payload]);
}
const b64 = value => Buffer.from(value).toString("base64");
function stream(...events) {
  return new Response(Buffer.concat([...events.map(event => envelope(0, { event })), envelope(2, {})]), { status: 200 });
}
function serve(t, { onRun }) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url) === "https://api.e2b.app/sandboxes" && init.method === "POST")
      return json({ sandboxID: "sb1", envdAccessToken: "tok-1", domain: "e2b.app" });
    if (String(url).endsWith("/process.Process/Start")) return onRun(init);
    if (init.method === "DELETE") return new Response(null, { status: 404 });
    return new Response("{}", { status: 404 });
  });
  return calls;
}

test("create sends key, template, lifetime and internet flag", async t => {
  const calls = serve(t, { onRun: () => stream() });
  assert.equal(await e2b.create(KEY, { internet: false, minutes: 5 }, signal), "sb1");
  assert.equal(calls[0].init.headers["X-API-Key"], KEY.secret);
  const body = JSON.parse(calls[0].init.body);
  assert.deepEqual([body.templateID, body.timeout, body.allow_internet_access], ["base", 300, false]);
  assert.equal(e2b.blocksInternet, true);
});

test("exec frames the request and returns stdout, stderr and a non-zero exit", async t => {
  let sent;
  const calls = serve(t, { onRun: init => { sent = init; return stream(
    { start: { pid: 1 } }, { data: { stdout: b64("out") } }, { data: { stderr: b64("err") } },
    { end: { exited: true, exitCode: 3, status: "exit status 3" } }); } });
  await e2b.create(KEY, { internet: true, minutes: 1 }, signal);
  const result = await e2b.exec(KEY, "sb1", "echo hi", 30, signal);
  assert.deepEqual(result, { exitCode: 3, stdout: "out", stderr: "err" });
  const url = calls.at(-1).url;
  assert.equal(url, "https://49983-sb1.e2b.app/process.Process/Start");
  assert.equal(sent.headers["Content-Type"], "application/connect+json");
  assert.equal(sent.headers["X-Access-Token"], "tok-1");
  const body = Buffer.from(await sent.body.arrayBuffer());
  assert.equal(body[0], 0);
  assert.equal(body.readUInt32BE(1), body.length - 5);
  assert.deepEqual(JSON.parse(body.subarray(5).toString()).process.args, ["-c", "echo hi"]);
});

test("exec truncates output at 1 MB", async t => {
  serve(t, { onRun: () => stream({ data: { stdout: b64("a".repeat(1024 * 1024 + 500)) } }, { end: { exitCode: 0 } }) });
  await e2b.create(KEY, { internet: true, minutes: 1 }, signal);
  const result = await e2b.exec(KEY, "sb1", "yes", 30, signal);
  assert.equal(result.stdout.length, 1024 * 1024);
  assert.equal(result.exitCode, 0);
});

test("destroy treats 404 as success", async t => {
  serve(t, { onRun: () => stream() });
  await e2b.destroy(KEY, "sb1");
});

test("a 401 says the key was rejected without leaking it", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response("bad key sk-test-secret-123", { status: 401 }));
  await assert.rejects(e2b.create(KEY, { internet: true, minutes: 1 }, signal), error => {
    assert.match(error.message, /rejected the saved key/);
    assert.ok(!error.message.includes(KEY.secret));
    return true;
  });
});
