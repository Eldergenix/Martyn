import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build } from "esbuild";

// Bundle so the module's ".js" specifiers resolve to their TypeScript sources.
const bundle = await build({ entryPoints: ["source/electron-main/nullwright/artex.ts"], platform: "node", bundle: true, write: false, format: "esm" });
const { Artex, artexCoverage, artexExplorationGraph, artexFinding, artexOrigin, artexSurfaceGraph, artexTask } =
  await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
const layoutBundle = await build({ entryPoints: ["frontend/src/bounty/artex/graph.ts"], platform: "node", bundle: true, write: false, format: "esm" });
const { layout, trim, kindColor } =
  await import("data:text/javascript;base64," + Buffer.from(layoutBundle.outputFiles[0].contents).toString("base64"));

const token = "eyJhbGciOiJIUzI1NiJ9.session.signature";
const vault = {
  isEncryptionAvailable: () => true,
  encryptString: text => Buffer.from("sealed:" + text),
  decryptString: data => { const s = data.toString(); if (!s.startsWith("sealed:")) throw new Error(); return s.slice(7); },
};
const task = { id: "12", name: "Shop", description: "https://shop.test", goal: "Find IDOR", status: "running", task_mode: "goal",
  goals_met: 1, goals_total: 3, in_flight: 2, findings: { critical: 0, high: 1, medium: 2, low: 0 }, created_at: "2026-12-01T00:00:00Z" };

function reply(status, body, type = "application/json") {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": type } });
}

// A fake ARTEX server behind the global fetch. Records every request.
function server(t, routes) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const call = { url: String(url), method: init.method, headers: init.headers, redirect: init.redirect,
      body: init.body ? JSON.parse(init.body) : undefined };
    calls.push(call);
    const route = routes[init.method + " " + new URL(call.url).pathname + new URL(call.url).search];
    if (!route) return reply(404, { error: "not found" });
    return route(call);
  });
  return calls;
}

function health(call) {
  return reply(200, call.headers.Authorization === "Bearer " + token ? { ok: true, service: "artex", version: "0.9.0" } : { ok: true });
}

function client(confirm = async () => true, opened = []) {
  const folder = mkdtempSync(join(tmpdir(), "artex-"));
  return { folder, artex: new Artex(folder, vault, confirm, async url => { opened.push(url); }) };
}

async function signedIn(t, routes = {}, confirm) {
  const calls = server(t, { "GET /api/health": health, "POST /api/auth/login": () => reply(200, { token }), ...routes });
  const made = client(confirm);
  await made.artex.connect("http://127.0.0.1:8787", { username: "ARTEX", password: "hunter2-long" });
  calls.length = 0;
  return { ...made, calls };
}

test("Only localhost may use plain HTTP and the address must be a bare origin", () => {
  assert.equal(artexOrigin("http://127.0.0.1:8787").origin, "http://127.0.0.1:8787");
  assert.equal(artexOrigin("http://localhost:8787/").origin, "http://localhost:8787");
  assert.equal(artexOrigin("https://artex.example.com").origin, "https://artex.example.com");
  for (const bad of ["http://192.168.1.5:8787", "http://artex.example.com", "https://a:b@artex.example.com",
    "https://artex.example.com/api", "https://artex.example.com/?x=1", "ftp://artex.example.com", "", 42]) {
    assert.throws(() => artexOrigin(bad), /ARTEX|HTTPS/, String(bad));
  }
});

test("Signing in saves only the encrypted session token and checks it first", async t => {
  const calls = server(t, { "GET /api/health": health, "POST /api/auth/login": () => reply(200, { token }) });
  const { artex, folder } = client();
  const status = await artex.connect("http://127.0.0.1:8787", { username: "ARTEX", password: "hunter2-long" });
  assert.deepEqual(status, { configured: true, url: "http://127.0.0.1:8787", signedIn: true, version: "0.9.0", managed: false, detail: "Connected to ARTEX 0.9.0." });
  assert.deepEqual(calls[0].body, { username: "ARTEX", password: "hunter2-long" });
  assert.equal(calls[0].headers.Authorization, undefined);
  assert.ok(calls.every(c => c.redirect === "error" && c.url.startsWith("http://127.0.0.1:8787/")));
  const saved = readFileSync(join(folder, "artex.json"), "utf8");
  assert.doesNotMatch(saved, /hunter2/);
  assert.doesNotMatch(saved, new RegExp(token.replace(/\./g, "\\.")));
  // A new instance reads the saved session back.
  assert.equal((await new Artex(folder, vault, async () => true, async () => {}).status()).signedIn, true);
});

test("A wrong password or a rejected token is never saved", async t => {
  server(t, { "GET /api/health": health, "POST /api/auth/login": () => reply(401, { error: "Incorrect username or password" }) });
  const { artex, folder } = client();
  await assert.rejects(artex.connect("http://127.0.0.1:8787", { username: "ARTEX", password: "wrong" }), /Incorrect ARTEX username/);
  await assert.rejects(artex.connect("http://127.0.0.1:8787", { token: "x".repeat(40) }), /did not accept/);
  assert.equal(existsSync(join(folder, "artex.json")), false);
  assert.equal((await artex.status()).configured, false);
});

test("Tasks and findings are normalized and IDs are validated before any request", async t => {
  const { artex, calls } = await signedIn(t, {
    "GET /api/tasks": () => reply(200, { tasks: [task, { id: "../1" }], active: "12" }),
    "GET /api/exploration/findings?task=12": () => reply(200, [{ id: "n1", finding_id: 9, task_id: "12", name: "IDOR",
      severity: "HIGH", status: "confirmed", summary: "s", evidence: "e".repeat(9000) }]),
  });
  const list = await artex.tasks();
  assert.equal(list.active, "12");
  assert.deepEqual(list.tasks.map(x => x.id), ["12"]);
  assert.deepEqual(list.tasks[0].findings, { critical: 0, high: 1, medium: 2, low: 0 });
  const [finding] = await artex.findings("12");
  assert.equal(finding.findingId, "9");
  assert.equal(finding.severity, "high");
  assert.equal(finding.evidence.length, 4000);
  assert.ok(calls.every(c => c.headers.Authorization === "Bearer " + token));
  const before = calls.length;
  await assert.rejects(artex.findings("12/../../api/users"), /Invalid ARTEX task ID/);
  await assert.rejects(artex.report("0"), /Invalid ARTEX task ID/);
  await assert.rejects(artex.retest("-1"), /Invalid ARTEX finding ID/);
  assert.equal(calls.length, before);
  assert.throws(() => artexTask({ id: "abc" }), /valid ID/);
  assert.equal(artexFinding({ id: 3 }).name, "Unnamed finding");
});

test("Starting a test needs confirmation and keeps ARTEX approvals on", async t => {
  let answer = false, asked = 0;
  const goal = "Prove that one https://shop.test account can read another account's orders through the orders API.";
  const { artex, calls } = await signedIn(t, { "POST /api/tasks": () => reply(201, task) }, async () => { asked++; return answer; });
  await assert.rejects(artex.createTask({ description: " ", goal }), /target scope/);
  // ARTEX refuses goals under 80 characters, so they fail before the confirmation dialog.
  await assert.rejects(artex.createTask({ description: "https://shop.test", goal: "Find IDOR" }), /at least 80 characters/);
  assert.equal(asked, 0);
  assert.equal(await artex.createTask({ description: "https://shop.test", goal }), undefined);
  assert.equal(asked, 1);
  assert.equal(calls.length, 0);
  answer = true;
  const created = await artex.createTask({ description: "https://shop.test", goal, mode: "coverage" });
  assert.equal(created.id, "12");
  const { description, ...rest } = calls[0].body;
  assert.deepEqual(rest, { name: "", goal, task_mode: "coverage", coverage_profile: "web_api", turbo: false, target_gate: true });
  // Every test carries rules against running what the target hands over (the baits ArtexPot-style honeypots use).
  assert.match(description, /^https:\/\/shop\.test\n\nRules for handling the target's files/);
  for (const bait of ["pickle", ".pyc", "git cat-file", "core.hooksPath", "pip or npm install", "eval, exec or a shell"])
    assert.ok(description.includes(bait), bait);
  assert.ok(description.length <= 8000);
  // The rules are not shown back as part of the user's scope.
  assert.equal(artexTask({ id: "12", description }).description, "https://shop.test");
  // The scope keeps room for the rules, so the whole description stays within ARTEX's limit.
  await assert.rejects(artex.createTask({ description: "x".repeat(7900), goal }), /target scope/);
  // The literal [targetless] marker is ARTEX's escape hatch for analysis-only tasks.
  assert.equal((await artex.createTask({ description: "Review the notes", goal: "[targetless] summarize" })).id, "12");
});

test("Retests need confirmation; reports must be Markdown", async t => {
  let answer = false;
  const { artex, calls } = await signedIn(t, {
    "POST /api/exploration/findings/9/retests": () => reply(201, { retest: { id: "4" }, created: true }),
    "POST /api/exploration/findings/10/retests": () => reply(200, { retest: { id: "4" }, created: false }),
    "GET /api/report?task=12": () => reply(200, "# Report\n\nOne finding.", "text/markdown; charset=utf-8"),
  }, async () => answer);
  assert.equal(await artex.retest("9"), undefined);
  assert.equal(calls.length, 0);
  answer = true;
  assert.equal(await artex.retest("9", " check again "), "started");
  assert.equal(await artex.retest("10"), "running");
  assert.deepEqual(calls[0].body, { notes: "check again" });
  assert.match(await artex.report("12"), /^# Report/);
});

test("Expired sessions, server errors and oversized replies fail loudly", async t => {
  const { artex } = await signedIn(t, {
    "GET /api/tasks": () => reply(401, { error: "unauthorized" }),
    "GET /api/exploration/findings": () => reply(500, { error: "db down" }),
    "GET /api/report?task=3": () => reply(200, "x".repeat(3 * 1024 * 1024), "text/markdown"),
  });
  await assert.rejects(artex.tasks(), /session expired/);
  await assert.rejects(artex.findings(), /HTTP 500: db down/);
  await assert.rejects(artex.report("3"), /larger than 2 MB/);
});

test("Disconnecting revokes the session and forgets it", async t => {
  const { artex, folder, calls } = await signedIn(t, { "POST /api/auth/logout": () => new Response(null, { status: 204 }) });
  assert.deepEqual(await artex.disconnect(), { configured: false, signedIn: false, managed: false, detail: "Not connected." });
  assert.equal(calls[0].url, "http://127.0.0.1:8787/api/auth/logout");
  assert.equal(calls[0].headers.Authorization, "Bearer " + token);
  assert.equal(existsSync(join(folder, "artex.json")), false);
  await assert.rejects(artex.tasks(), /Connect an ARTEX server first/);
});

test("Coverage, attack surface and exploration graphs are normalized at the boundary", async t => {
  assert.deepEqual(artexCoverage({ enabled: true, denominator: 10, tested: 4, pct: 0.4,
    by_type: [{ type: "subdomain", total: 6, tested: 9 }, { total: 4, tested: 1 }] }),
    { enabled: true, total: 10, tested: 4, ratio: 0.4, byType: [{ type: "subdomain", total: 6, tested: 6 }, { type: "other", total: 4, tested: 1 }] });
  assert.equal(artexCoverage({ enabled: false }).ratio, undefined);

  const surface = artexSurfaceGraph({
    nodes: [
      { key: "c:1", kind: "company", label: "Acme", in_scope: false },
      { key: "a:2", kind: "subdomain", label: "shop.acme.test", tested: true, ip: "10.0.0.5", port: 443, status_code: 200 },
      { key: "a:2", kind: "subdomain", label: "duplicate" },
      { key: "a:3", kind: "endpoint", label: "/api/orders", url: "https://shop.acme.test/api/orders" },
    ],
    edges: [{ src: "a:3", dst: "a:2" }, { src: "a:2", dst: "c:1" }, { src: "a:3", dst: "missing" }, { src: "a:2", dst: "a:2" }],
  });
  assert.deepEqual(surface.nodes.map(n => [n.id, n.tested, n.inScope]), [["c:1", false, false], ["a:2", true, true], ["a:3", false, true]]);
  assert.deepEqual(surface.nodes[1].detail, ["10.0.0.5:443", "HTTP 200"]);
  assert.deepEqual(surface.edges, [{ from: "a:3", to: "a:2" }, { from: "a:2", to: "c:1" }]);
  assert.equal(surface.truncated, false);

  const explored = artexExplorationGraph({
    nodes: [
      { id: "1", type: "goal", state: "open", payload: JSON.stringify({ content: "Get admin   access" }) },
      { id: "2", type: "finding", state: "done", payload: JSON.stringify({ name: "IDOR on orders", severity: "HIGH", summary: "Any user reads any order" }) },
      { id: "3", type: "intent", state: "deleted", payload: "{}" },
      { id: "4", type: "fact", payload: "plain text result" },
    ],
    edges: [{ src: "1", dst: "2", rel: "proves" }, { src: "1", dst: "3" }, { src: "1", dst: "4" }],
  });
  assert.deepEqual(explored.nodes.map(n => n.label), ["Get admin access", "IDOR on orders", "plain text result"]);
  assert.ok(explored.nodes[1].detail.includes("Severity: high"));
  assert.deepEqual(explored.edges, [{ from: "1", to: "2", rel: "proves" }, { from: "1", to: "4", rel: undefined }]);

  const big = { nodes: Array.from({ length: 1600 }, (_, i) => ({ key: "a:" + i, kind: "ip", label: "n" + i })), edges: [] };
  const cut = artexSurfaceGraph(big);
  assert.equal(cut.nodes.length, 1500);
  assert.equal(cut.truncated, true);

  const { artex, calls } = await signedIn(t, {
    "GET /api/tasks/12/coverage-graph": () => reply(200, { nodes: [{ key: "a:1", kind: "ip", label: "10.0.0.1" }], edges: [] }),
    "GET /api/exploration/graph?task=12": () => reply(200, { nodes: [], edges: [] }),
    "GET /api/tasks/12/coverage": () => reply(200, { enabled: true, denominator: 0, tested: 0, by_type: [] }),
  });
  assert.equal((await artex.surface("12")).nodes[0].label, "10.0.0.1");
  assert.deepEqual((await artex.exploration("12")).nodes, []);
  assert.equal((await artex.coverage("12")).enabled, true);
  await assert.rejects(artex.surface("1/../x"), /Invalid ARTEX task ID/);
  assert.equal(calls.length, 3);
});

test("Graph layout keeps linked nodes close, trims to the best-connected nodes and colors kinds in fixed order", () => {
  const nodes = Array.from({ length: 12 }, (_, i) => ({ id: String(i), kind: i ? "endpoint" : "subdomain", label: "n" + i, detail: [] }));
  const edges = nodes.slice(1).map(n => ({ from: n.id, to: "0" }));
  const placed = layout({ nodes, edges, truncated: false });
  assert.equal(placed.points.length, 12);
  assert.equal(placed.edges.length, 11);
  assert.ok(placed.points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)));
  const hub = placed.index.get("0");
  assert.equal(hub.degree, 11);
  const far = Math.max(...placed.points.map(p => Math.hypot(p.x - hub.x, p.y - hub.y)));
  assert.ok(far < 400, "leaves stay near their hub: " + far);

  const trimmed = trim({ nodes, edges, truncated: false }, () => true, 3);
  assert.equal(trimmed.nodes[0].id, "0");
  assert.equal(trimmed.hidden, 9);
  assert.ok(trimmed.edges.every(e => trimmed.nodes.some(n => n.id === e.from) && trimmed.nodes.some(n => n.id === e.to)));
  assert.equal(kindColor(["company", "subdomain"], "subdomain"), "light-dark(#f47230, #e76624)");
  assert.equal(kindColor(["company"], "unknown"), "var(--ax-other)");
  assert.deepEqual(layout({ nodes: [], edges: [], truncated: false }).points, []);
});

test("An unreachable server keeps the session; signing in again revokes the old one", async t => {
  const { artex, folder, calls } = await signedIn(t, { "POST /api/auth/logout": () => new Response(null, { status: 204 }) });
  t.mock.method(globalThis, "fetch", async () => { throw new TypeError("fetch failed"); });
  const down = await artex.status();
  assert.equal(down.unreachable, true);
  assert.equal(down.signedIn, false);
  assert.equal(existsSync(join(folder, "artex.json")), true);
  t.mock.restoreAll();
  const again = server(t, { "GET /api/health": health, "POST /api/auth/login": () => reply(200, { token }),
    "POST /api/auth/logout": () => new Response(null, { status: 204 }) });
  assert.equal((await artex.status()).unreachable, undefined);
  await artex.connect("http://127.0.0.1:8787", { username: "ARTEX", password: "hunter2-long" });
  assert.ok(again.some(c => c.url.endsWith("/api/auth/logout") && c.headers.Authorization === "Bearer " + token));
  assert.equal(calls.length, 0);
});

test("Unlinked nodes are packed near the graph instead of spreading out", () => {
  const nodes = [{ id: "hub", kind: "subdomain", label: "hub", detail: [] },
    ...Array.from({ length: 5 }, (_, i) => ({ id: "leaf" + i, kind: "endpoint", label: "l" + i, detail: [] })),
    ...Array.from({ length: 300 }, (_, i) => ({ id: "loose" + i, kind: "hint", label: "h" + i, detail: [] }))];
  const edges = nodes.slice(1, 6).map(n => ({ from: n.id, to: "hub" }));
  const placed = layout({ nodes, edges, truncated: false });
  assert.ok(placed.width < 3000 && placed.height < 3000, "compact bounds: " + Math.round(placed.width) + " x " + Math.round(placed.height));
});
