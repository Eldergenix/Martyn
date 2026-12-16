import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

async function load(entry) {
  const bundle = await build({ entryPoints: [entry], platform: "node", bundle: true, write: false, format: "esm" });
  return import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
}

const { vercel } = await load("source/electron-main/nullwright/sandboxes/vercel.ts");
const key = { secret: "team_1:prj_1:tok-SECRET" };
const signal = new AbortController().signal;
const ndjson = lines => new Response(lines.map(line => JSON.stringify(line)).join("\n") + "\n");

function serve(t, { exitCode = 0, logs = [], status = "running", deleteStatus = 200 } = {}) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const u = new URL(url);
    calls.push({ method: options.method, path: u.pathname, query: u.searchParams, headers: options.headers, body: options.body && JSON.parse(options.body) });
    if (u.pathname === "/v3/sandboxes") return Response.json({ sandbox: { name: "x" }, session: { id: "sess_1", status }, routes: [] });
    if (u.pathname === "/v2/sandboxes/sessions/sess_1/cmd") return Response.json({ command: { id: "cmd_1", exitCode: null } });
    if (u.pathname.endsWith("/cmd/cmd_1")) return Response.json({ command: { id: "cmd_1", exitCode } });
    if (u.pathname.endsWith("/logs")) return ndjson(logs);
    if (options.method === "DELETE") return new Response("", { status: deleteStatus });
    return new Response("", { status: 404 });
  });
  return calls;
}

test("create sends the project, lifetime in ms and blocks internet", async t => {
  const calls = serve(t);
  const handle = await vercel.create(key, { internet: false, minutes: 10 }, signal);
  assert.match(handle, /^nullwright-[0-9a-f]+\/sess_1$/);
  const [create] = calls;
  assert.equal(create.headers.Authorization, "Bearer tok-SECRET");
  assert.equal(create.query.get("teamId"), "team_1");
  assert.equal(create.body.projectId, "prj_1");
  assert.equal(create.body.timeout, 600000);
  assert.deepEqual(create.body.networkPolicy, { mode: "deny-all" });
});

test("create leaves internet on when approved", async t => {
  const calls = serve(t);
  await vercel.create(key, { internet: true, minutes: 5 }, signal);
  assert.equal("networkPolicy" in calls[0].body, false);
});

test("exec returns output and a non-zero exit code as a result", async t => {
  const calls = serve(t, { exitCode: 3, logs: [{ stream: "stdout", data: "out" }, { stream: "stderr", data: "bad" }] });
  const result = await vercel.exec(key, "n/sess_1", "exit 3", 30, signal);
  assert.deepEqual(result, { exitCode: 3, stdout: "out", stderr: "bad" });
  assert.deepEqual(calls[0].body, { command: "sh", args: ["-c", "exit 3"] });
});

test("exec truncates output at 1 MB", async t => {
  serve(t, { logs: [{ stream: "stdout", data: "a".repeat(700000) }, { stream: "stdout", data: "b".repeat(700000) }] });
  const result = await vercel.exec(key, "n/sess_1", "yes", 30, signal);
  assert.equal(result.stdout.length, 1024 * 1024);
});

test("destroy treats a missing sandbox as gone", async t => {
  const calls = serve(t, { deleteStatus: 404 });
  await vercel.destroy(key, "n/sess_1");
  assert.equal(calls[0].method, "DELETE");
  assert.equal(calls[0].query.get("projectId"), "prj_1");
});

test("a rejected key never appears in the error", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response("tok-SECRET", { status: 401 }));
  await assert.rejects(vercel.create(key, { internet: true, minutes: 5 }, signal), error => {
    assert.match(error.message, /rejected the saved key/);
    assert.equal(error.message.includes("tok-SECRET"), false);
    return true;
  });
});

test("a malformed key is refused before any request", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response("{}"));
  await assert.rejects(vercel.create({ secret: "just-a-token" }, { internet: true, minutes: 5 }, signal), /TEAM_ID:PROJECT_ID/);
  assert.equal(fetch.mock.callCount(), 0);
});
