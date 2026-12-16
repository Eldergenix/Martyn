import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build } from "esbuild";

async function load(entry) {
  const bundle = await build({ entryPoints: [entry], platform: "node", bundle: true, write: false, format: "esm", external: ["electron"] });
  return import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
}
const { ApprovalGrants, gatedConfirm, scopePart } = await load("source/electron-main/nullwright/approvals.ts");
const { desktopTools, describeStep } = await load("source/electron-main/nullwright/desktopControl.ts");

async function folder(t) {
  const path = await mkdtemp(join(tmpdir(), "nw-approvals-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}
const control = { message: "Wants control", detail: "", label: "Allow control", scope: { id: "desktop:control", title: "See and control your desktop" } };
const view = { message: "Wants to see", detail: "", label: "Allow viewing", scope: { id: "desktop:view", title: "See your desktop", impliedBy: ["desktop:control"] } };

test("Always allow is remembered across restarts; Allow once is not", async t => {
  const path = await folder(t);
  const answers = ["once", "always"];
  const asked = [];
  const confirm = gatedConfirm(new ApprovalGrants(path), async (approval, offerAlways) => {
    asked.push([approval.label, offerAlways]);
    return answers.shift();
  });
  assert.equal(await confirm(control), true);
  assert.equal(await confirm(control), true);
  assert.equal(await confirm(control), true);
  assert.deepEqual(asked, [["Allow control", true], ["Allow control", true]]);

  // A new profile load still holds the grant, and control implies viewing.
  const reloaded = new ApprovalGrants(path);
  assert.deepEqual(reloaded.list().map(grant => grant.id), ["desktop:control"]);
  const again = gatedConfirm(reloaded, async () => { throw new Error("should not ask"); });
  assert.equal(await again(control), true);
  assert.equal(await again(view), true);
});

test("Approvals without a scope never offer or record Always allow", async t => {
  const path = await folder(t);
  const grants = new ApprovalGrants(path);
  const offered = [];
  const confirm = gatedConfirm(grants, async (_approval, offerAlways) => { offered.push(offerAlways); return "always"; });
  assert.equal(await confirm({ message: "Start?", detail: "", label: "Start" }), true);
  assert.deepEqual(offered, [false]);
  assert.deepEqual(grants.list(), []);
});

test("Deny is refused and a granted scope never covers a different one", async t => {
  const path = await folder(t);
  const grants = new ApprovalGrants(path);
  await grants.add(view);
  let asked = 0;
  const confirm = gatedConfirm(grants, async () => { asked++; return "deny"; });
  assert.equal(await confirm(view), true);
  // Viewing does not imply control.
  assert.equal(await confirm(control), false);
  assert.equal(asked, 1);
});

test("Revoking asks again; a damaged or foreign file grants nothing", async t => {
  const path = await folder(t);
  const grants = new ApprovalGrants(path);
  await grants.add(control);
  await grants.add({ ...view, scope: { id: "sandbox:e2b:internet", title: "E2B" } });
  assert.deepEqual((await grants.revoke("desktop:control")).map(grant => grant.id), ["sandbox:e2b:internet"]);
  assert.equal(grants.allows(control), false);
  assert.deepEqual(await grants.revoke(), []);
  assert.deepEqual(JSON.parse(await readFile(join(path, "approvals.json"), "utf8")), { version: 1, grants: [] });

  await writeFile(join(path, "approvals.json"), "{not json");
  assert.deepEqual(new ApprovalGrants(path).list(), []);
  await writeFile(join(path, "approvals.json"), JSON.stringify({ version: 2, grants: [{ id: "desktop:control", title: "x", granted: 1 }] }));
  assert.deepEqual(new ApprovalGrants(path).list(), []);
  await writeFile(join(path, "approvals.json"), JSON.stringify({ version: 1, grants: [{ id: "Bad Id!", title: "x", granted: 1 }, { id: "desktop:view" }] }));
  assert.deepEqual(new ApprovalGrants(path).list(), []);
});

test("Scope ids built from model text are stable and safe", () => {
  assert.equal(scopePart("host: Example.COM\nports:  80, 443"), "host:_example.com_ports:_80_443");
  assert.equal(scopePart(""), "_");
  assert.ok(scopePart("x".repeat(500)).length <= 120);
});

/** A fake agent-desktop MCP server. */
function fakeDesktop() {
  const calls = [];
  const listed = ["desktop_snapshot", "desktop_click", "desktop_type"].map(name => ({ name, description: name, inputSchema: { type: "object" } }));
  const spawnServer = () => ({
    async request(method, params) {
      calls.push([method, params]);
      if (method === "tools/list") return { tools: listed };
      if (method === "tools/call") return { content: [{ type: "text", text: "ok" }] };
      return {};
    },
    notify() {}, close() { calls.push(["close"]); },
  });
  return { calls, spawnServer };
}

test("Desktop activity is shown while a reply holds the desktop, and Stop ends it", async () => {
  const desktop = fakeDesktop();
  const events = [];
  let stopFromUser;
  let replyStopped = 0;
  const monitor = (agent, level, stop) => {
    events.push(["start", agent, level]);
    stopFromUser = stop;
    return { level: next => events.push(["level", next]), step: summary => events.push(["step", summary]), end: () => events.push(["end"]) };
  };
  const tools = await desktopTools({ executable: "/bin/agent-desktop", confirm: async () => true, agent: "Opus", monitor,
    stopReply: () => { replyStopped++; } }, desktop.spawnServer);
  await tools.call("desktop_snapshot", { app: "Safari" });
  await tools.call("desktop_click", { ref_id: "@e4" });
  await tools.call("desktop_type", { text: "hello world", ref_id: "@e5" });
  assert.deepEqual(events, [
    ["start", "Opus", "view"], ["step", "Read the screen Safari"],
    ["level", "control"], ["step", "Click @e4"],
    ["step", 'Type "hello world" · @e5'],
  ]);

  stopFromUser();
  assert.equal(replyStopped, 1);
  assert.match(await tools.call("desktop_click", { ref_id: "@e4" }), /user stopped desktop control/);
  assert.equal(desktop.calls.filter(([method]) => method === "tools/call").length, 3);
  await tools.close();
  assert.deepEqual(events.at(-1), ["end"]);
});

test("Desktop steps are short and do not echo long typed text", () => {
  assert.equal(describeStep("desktop_launch", { app: "Notes" }), "Open Notes");
  assert.equal(describeStep("desktop_press", { keys: "cmd+s" }), "Press cmd+s");
  assert.equal(describeStep("desktop_unknown_thing", {}), "unknown thing");
  const typed = describeStep("desktop_type", { text: "a".repeat(200) });
  assert.ok(typed.length < 80, typed);
});
