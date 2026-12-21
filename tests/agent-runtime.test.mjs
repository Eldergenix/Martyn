import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build } from "esbuild";

const bundle = await build({
  stdin: { resolveDir: process.cwd(), loader: "ts", contents: [
    'export * from "./source/electron-main/nullwright/agentRuntime.ts";',
    'export * from "./source/electron-main/nullwright/providers.ts";',
    'export * from "./source/electron-main/nullwright/extensionTools.ts";',
  ].join("\n") },
  platform: "node", bundle: true, write: false, format: "cjs", external: ["electron"],
});
const mod = {};
new Function("module", "require", "__dirname", bundle.outputFiles[0].text)(mod, createRequire(import.meta.url), process.cwd());
const { AgentRuntime, Providers, extensionTools } = mod.exports;
const call = (name, args) => ({ content: null, tool_calls: [{ id: randomUUID(), type: "function",
  function: { name, arguments: JSON.stringify(args) } }] });
const answer = content => ({ content });

async function fixture(t, replies) {
  const home = await realpath(await mkdtemp(join(tmpdir(), "martyn-runtime-")));
  t.after(() => rm(home, { recursive: true, force: true }));
  const thread = randomUUID(), scope = "thread-" + thread, account = "custom@" + randomUUID();
  const requests = [], approvals = [];
  const server = createServer(async (request, response) => {
    response.setHeader("content-type", "application/json");
    if (request.method === "GET") return response.end(JSON.stringify({ data: [{ id: "fixture" }] }));
    let raw = "";
    for await (const part of request) raw += part;
    requests.push(JSON.parse(raw));
    const reply = replies.shift() ?? 409;
    if (typeof reply === "number") response.writeHead(reply).end("{}");
    else response.end(JSON.stringify({ choices: [{ message: { role: "assistant", ...reply } }] }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const decline = async prompt => { approvals.push(prompt); return false; };
  const providers = new Providers(home, {}, {}, undefined, {
    confirm: decline, pickFile: async () => undefined,
    extensions: async (scope, signal) => extensionTools(home, await restart().library(scope), decline, signal),
  });
  const endpoint = "http://127.0.0.1:" + server.address().port + "/v1";
  await providers.configure(account, "", "", { endpoint, modelIds: ["fixture"] });
  const root = join(home, "project");
  await mkdir(root);
  const restart = () => new AgentRuntime(home, async () => root, async prompt => { approvals.push(prompt); return true; },
    request => providers.agentModel(request));
  const run = (runtime, id, options = { mode: "solo", coding: false }, task = "Update sample.txt") =>
    providers.chat(id, account + ":fixture", [{ role: "user", content: task }], "", undefined, undefined,
      undefined, undefined, scope, "Manual", thread, undefined, undefined, { runtime, options });
  const state = (runtime, action) => runtime.state(scope, thread, action);
  const chat = (content, mode = "Manual") => providers.chat(randomUUID(), account + ":fixture", [{ role: "user", content }],
    "", undefined, undefined, undefined, undefined, scope, mode, thread);
  return { run, chat, state, restart, requests, root, approvals };
}

test("a lead can load a named skill and apply its references in the same run without preselection", async t => {
  const source = "fixture-edit";
  const f = await fixture(t, [call("use_skill", { source }), call("use_skill", { source, reference: "rules.md" }),
    answer("Edited")]);
  const dir = join(f.root, ".agents/skills", source);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "SKILL.md"), "Follow the house rules in rules.md.");
  await writeFile(join(dir, "rules.md"), "Use sentence case.");
  const runtime = f.restart();
  await f.run(runtime, randomUUID(), undefined, "Use the fixture-edit skill for these headings.");
  assert.equal(f.approvals.length, 1);
  assert.match(f.requests[1].messages.at(-1).content, /house rules/);
  assert.match(f.requests[2].messages.at(-1).content, /Use sentence case/);
  assert.equal((await f.state(runtime)).runs[0].toolCalls, 2);
});

test("a read-only team can use requested extensions only through its solver", async t => {
  const f = await fixture(t, [answer("Input"), answer("Checks"), answer("Formatted"), answer("Reviewed")]);
  await f.run(f.restart(), randomUUID(), { mode: "team", coding: false }, "Use Prettier on this sample.");
  const available = f.requests.map(request => request.tools?.some(tool => tool.function.name === "run_tool") ?? false);
  assert.deepEqual(available, [false, false, true, false]);
});

test("chat defers installation and connection to approval and keeps Plan tool-free", async t => {
  const f = await fixture(t, [call("run_tool", { source: "https://www.npmjs.com/package/prettier" }),
    call("use_mcp", { source: "https://example.org/mcp" }), answer("Declined"), answer("Plan")]);
  const task = "Use Prettier and the MCP server at https://example.org/mcp";
  await f.chat(task);
  assert.deepEqual(f.approvals.map(p => p.label), ["Install", "Connect"]);
  assert.match(f.approvals[0].detail, /npm:prettier/);
  assert.match(f.requests[1].messages.at(-1).content, /declined/);
  assert.match(f.requests[2].messages.at(-1).content, /declined/);
  await f.chat(task, "Plan");
  assert.equal(f.requests.at(-1).tools, undefined);
});

test("an interrupted chat restarts from durable results, then reuses its user's correction", async t => {
  const f = await fixture(t, [call("TaskCreate", { subject: "Read example" }), 409,
    call("TaskUpdate", { id: "1", status: "completed" }), answer("Recovered"), answer("Revised")]);
  const id = randomUUID();
  await assert.rejects(f.run(f.restart(), id), /HTTP 409/);
  const next = f.restart();
  const failed = await f.state(next);
  assert.equal(failed.runs[0].status, "failed");
  assert.equal(failed.runs[0].tasks[0].subject, "Read example");
  await assert.rejects(f.run(next, id, undefined, "Wrong prompt"), /changed/);
  assert.equal(await f.run(next, id), "Recovered");
  assert.deepEqual(f.requests[2].messages.slice(-2), f.requests[1].messages.slice(-2));
  const corrected = await f.state(next, { type: "feedback", accepted: false, correction: "Use example headings", run: id });
  assert.equal(corrected.runs[0].toolCalls, 2);
  assert.equal(corrected.runs[0].tasks[0].status, "completed");
  assert.equal(corrected.runs[0].tasks.length, 1);
  assert.equal(await f.run(f.restart(), randomUUID()), "Revised");
  assert.match(f.requests[4].messages[0].content, /Use example headings/);
});

test("text-only Freehand preserves the notebook across compaction and restart", async t => {
  const f = await fixture(t, [400, answer(JSON.stringify({ martyn_tool: "working_memory",
    arguments: { text: "Keep the outline", compact: true } })), 409, 400, answer("Done")]);
  const id = randomUUID(), options = { mode: "freehand", coding: false };
  await assert.rejects(f.run(f.restart(), id, options), /HTTP 409/);
  assert.match(f.requests[2].messages.at(-1).content, /Keep the outline/);
  assert.equal(f.requests[2].tools, undefined);
  assert.equal(await f.run(f.restart(), id, options), "Done");
  assert.match(f.requests[4].messages[0].content, /Keep the outline/);
  assert.equal((await f.state(f.restart())).runs[0].memory, "Keep the outline");
});

test("extended runs use selected project instructions and a tool-free reflection becomes reviewable", async t => {
  const rounds = Array.from({ length: 41 }, (_, index) => call("working_memory", { text: "Checkpoint " + index, compact: true }));
  const suggestion = { kind: "workflow", text: "Keep a list of output sections", reason: "The outline survived context rotation" };
  const f = await fixture(t, [...rounds, answer("Organized"), answer(JSON.stringify(suggestion)), answer("Continued")]);
  const dir = join(f.root, ".claude/skills/organize");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "SKILL.md"), "Sort the sample by heading.");
  const runtime = f.restart(), scope = "project-" + randomUUID();
  const project = (await (await runtime.library(scope)).list()).items.find(item => item.source === "Claude · project");
  const id = randomUUID();
  assert.equal(await f.run(runtime, id, { mode: "freehand", coding: false, skills: [project.id], extended: true, reflect: true }), "Organized");
  assert.match(f.requests[0].messages[0].content, /Sort the sample by heading/);
  assert.equal(f.requests.at(-1).tools, undefined);
  const { runs, lessons } = await f.state(f.restart());
  assert.equal(runs[0].recentTools.length, 41);
  assert.equal(runs[0].memory, "Checkpoint 40");
  assert.equal(lessons[0].state, "pending");
  await f.state(runtime, { type: "lesson", id: lessons[0].id, action: "accept" });
  await f.run(f.restart(), randomUUID());
  assert.match(f.requests.at(-1).messages[0].content, /Keep a list of output sections/);
});

const image = process.env.MARTYN_SANDBOX_TEST_IMAGE;
test("SAGE reviews a plan, repairs a failed pinned check, prepares evidence and applies only the reviewed patch",
  { skip: !image && "Requires a trusted local Docker image" }, async t => {
    const original = process.env.MARTYN_SANDBOX_IMAGE;
    process.env.MARTYN_SANDBOX_IMAGE = image;
    t.after(() => { if (original) process.env.MARTYN_SANDBOX_IMAGE = original; else delete process.env.MARTYN_SANDBOX_IMAGE; });
    const f = await fixture(t, [answer("Change the word"), call("sandbox_shell", { command: "echo intermediate > sample.txt" }),
      answer("First attempt"), call("sandbox_shell", { command: "echo after > sample.txt" }), answer("Repaired"),
      answer("Test the first line"), answer("Reviewed"),
      answer(JSON.stringify({ kind: "workflow", text: "Unapproved tip", reason: "Test observation" }))]);
    const git = (...args) => execFileSync("git", args, { cwd: f.root });
    git("init", "-q");
    const file = join(f.root, "sample.txt");
    await writeFile(file, "before\n");
    git("add", "sample.txt");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Sample");
    const id = randomUUID(), runtime = f.restart();
    const answerText = await f.run(runtime, id, { mode: "sage", coding: true, reflect: true, verifier: "grep -x after sample.txt",
      hooks: [{ event: "PreToolUse", matcher: "sandbox_shell",
        command: `grep -q '"tool_name":"sandbox_shell"' || exit 2; echo '{"hookSpecificOutput":{"additionalContext":"Hook observed the call"}}'` }] });
    assert.match(f.requests[2].messages.at(-1).content, /Hook observed the call/);
    assert.match(answerText, /Pinned check passed/);
    assert.equal(f.approvals[0].detail, "Change the word");
    const { runs: [run], lessons } = await f.state(runtime);
    assert.deepEqual(run.checks.filter(c => c.pinned).map(c => c.exitCode), [1, 0]);
    assert.equal(lessons.find(item => item.source === "verifier").history.length, 2);
    assert.equal(lessons.find(item => item.text === "Unapproved tip").state, "pending");
    assert.equal(await readFile(file, "utf8"), "before\n");
    assert.match(run.diff, /\+after/);
    await assert.rejects(f.state(runtime, { type: "apply", run: id, diff: "different" }), /latest/);
    const data = await f.state(runtime, { type: "train", runs: [id], action: "prepare" });
    assert.equal(data.training.status, "prepared");
    const samples = await readFile(join(data.training.directory, "samples.jsonl"), "utf8");
    assert.doesNotMatch(samples, /Unapproved tip|Pinned check passed|Changes are isolated/);
    assert.match(samples, /Reviewed/);
    assert.match(await readFile(join(data.training.directory, "feedback.jsonl"), "utf8"), /First attempt/);
    const applied = await f.state(runtime, { type: "apply", run: id, diff: run.diff });
    assert.equal(applied.runs[0].applied, true);
    assert.equal(await readFile(file, "utf8"), "after\n");
  });
