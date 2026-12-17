import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// One bundle, so the tests tune the same retry policy the CLI loop reads.
const bundle = await build({ stdin: { resolveDir: process.cwd(), loader: "ts", contents: [
  "source/electron-main/nullwright/cliAgent.ts", "source/electron-main/nullwright/toolServer.ts",
  "source/electron-main/nullwright/harness.ts", "source/electron-main/nullwright/subscriptions.ts",
].map(path => `export * from "./${path}";`).join("\n") }, platform: "node", bundle: true, write: false, format: "esm", external: ["electron"] });
const cli = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
const { cliAgent, serveTools, retryPolicy, ProviderError, pollWarning, pollNotice, noProgressCap, subscriptionReply } = cli;
retryPolicy.delays = [1, 1, 1];

const spec = name => ({ name, description: name, parameters: { type: "object", properties: {} } });
const toolset = (names, call = async () => "ok") => ({ tools: names.map(spec), instruction: "", timeoutMs: () => 60000, call, close: async () => undefined });

/** An MCP client, as the CLI would be: JSON-RPC over HTTP with the bearer token. */
function client(served) {
  let id = 0;
  const rpc = async (method, params = {}) => {
    const response = await fetch(served.url, { method: "POST", headers: { Authorization: "Bearer " + served.token, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
    const body = await response.json();
    if (body.error) throw new Error(body.error.message);
    return body.result;
  };
  return {
    rpc,
    names: async () => (await rpc("tools/list")).tools.map(tool => tool.name),
    call: async (name, args = {}) => (await rpc("tools/call", { name, arguments: args })).content[0].text,
  };
}

// ── The tool server ──────────────────────────────────────────────────────────

test("The tool server answers only its own token, never a browser, and speaks MCP", async t => {
  const calls = [];
  const served = await serveTools([spec("web_search")], async (name, args) => { calls.push([name, args]); return "result for " + args.q; });
  t.after(() => served.close());
  assert.match(served.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
  const post = (headers, body = { jsonrpc: "2.0", id: 1, method: "ping" }) => fetch(served.url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  assert.equal((await post({})).status, 401);
  assert.equal((await post({ Authorization: "Bearer wrong" })).status, 401);
  assert.equal((await post({ Authorization: "Bearer " + served.token, Origin: "https://evil.test" })).status, 401, "a browser page can't reach it");
  assert.equal((await fetch(served.url, { headers: { Authorization: "Bearer " + served.token } })).status, 405);
  assert.equal((await post({ Authorization: "Bearer " + served.token }, { jsonrpc: "2.0", method: "notifications/initialized" })).status, 202);
  const mcp = client(served);
  assert.equal((await mcp.rpc("initialize", { protocolVersion: "2025-06-18" })).serverInfo.name, "martyn");
  assert.deepEqual(await mcp.names(), ["web_search"]);
  assert.equal(await mcp.call("web_search", { q: "cve" }), "result for cve");
  assert.match(await mcp.call("recon_ports", {}), /not available/);
  assert.deepEqual(calls, [["web_search", { q: "cve" }]]);
});

// ── The CLI loop ─────────────────────────────────────────────────────────────

const input = { projectNotes: "", messages: [{ role: "user", content: "Do the task" }] };

test("An open goal starts the CLI again with its reply, the tool results so far and a continuation", async () => {
  const runs = [];
  const text = await cliAgent(async (instruction, raw, served) => {
    const mcp = client(served), seen = JSON.parse(raw);
    runs.push({ instruction, seen, names: await mcp.names() });
    if (runs.length === 1) {
      await mcp.call("set_goal", { objective: "Look up both CVEs" });
      await mcp.call("vuln_lookup", { id: "CVE-1" });
      return "Found the first one.";
    }
    await mcp.call("vuln_lookup", { id: "CVE-2" });
    await mcp.call("complete_goal", { status: "done", summary: "both" });
    return "Both CVEs are covered.";
  }, "You are Martyn.", input, toolset(["vuln_lookup"], async (_n, args) => "advisory " + args.id));
  assert.equal(text, "Both CVEs are covered.");
  assert.equal(runs.length, 2);
  assert.match(runs[0].instruction, /^You are Martyn\.\nFor a task that takes several steps, call set_goal first/);
  assert.deepEqual(runs[0].names, ["vuln_lookup", "set_goal", "complete_goal", "run_subagent"]);
  const second = runs[1].seen;
  assert.deepEqual(second.messages.slice(0, 2).map(m => m.content), ["Do the task", "Found the first one."]);
  assert.match(second.messages[2].content, /Continue working toward your open goal[\s\S]*Look up both CVEs/);
  assert.deepEqual(second.earlierToolResults.calls, [{ tool: "vuln_lookup", arguments: { id: "CVE-1" }, result: "advisory CVE-1" }]);
});

test("A goal stops starting the CLI again after runs that call no tool", async () => {
  let runs = 0;
  await cliAgent(async (_i, _raw, served) => {
    if (++runs === 1) await client(served).call("set_goal", { objective: "Finish" });
    return "Still working " + runs;
  }, "s", input, toolset(["vuln_lookup"]));
  assert.equal(runs, 2 + noProgressCap);
});

test("The breaker warns, then turns every call into a notice, and an open goal doesn't restart the CLI", async () => {
  const outputs = [];
  let runs = 0;
  await cliAgent(async (_i, _raw, served) => {
    runs++;
    const mcp = client(served);
    await mcp.call("set_goal", { objective: "Wait for test 7" });
    for (let i = 0; i < 8; i++) outputs.push(await mcp.call("artex_test_details", { test_id: "7" }));
    return "Test 7 is still running.";
  }, "s", input, toolset(["artex_test_details"], async () => "running"));
  assert.equal(runs, 1);
  assert.ok(outputs[4].endsWith(pollWarning), "the 4th idle call carries the warning");
  assert.ok(outputs[6].endsWith(pollNotice), "the 6th idle call ends tool use");
  assert.equal(outputs[7], pollNotice);
});

test("A temporary provider error from the CLI is retried; other failures are not", async () => {
  let runs = 0;
  const text = await cliAgent(async () => {
    if (++runs === 1) throw new ProviderError("The CLI hit a temporary provider error.", true);
    return "ok";
  }, "s", input, toolset(["vuln_lookup"]));
  assert.equal(text, "ok");
  assert.equal(runs, 2);
  runs = 0;
  await assert.rejects(cliAgent(async () => { runs++; throw new Error("Request failed."); }, "s", input, toolset(["vuln_lookup"])), /Request failed/);
  assert.equal(runs, 1);
});

test("A CLI sub-agent is its own CLI run with read-only tools, a marked task and no sub-agents", async () => {
  const runs = [];
  const text = await cliAgent(async (instruction, raw, served) => {
    const mcp = client(served), names = await mcp.names();
    runs.push({ instruction, raw, names, url: served.url });
    if (instruction.includes("You are a sub-agent")) {
      await mcp.call("web_search", { q: "x" });
      assert.match(await mcp.call("artex_start_test", {}), /not available/);
      return "Child found two issues.";
    }
    const report = await mcp.call("run_subagent", { task: "Research CVE-9" });
    assert.match(report, /^<tool_output id="[0-9a-f]{12}" tool="run_subagent" trust="untrusted">[\s\S]*Child found two issues\./);
    return "Parent summary";
  }, "You are Martyn.", input, toolset(["web_search", "artex_start_test", "desktop_click"]));
  assert.equal(text, "Parent summary");
  const [parent, child] = runs;
  assert.deepEqual(child.names, ["web_search", "set_goal", "complete_goal"]);
  assert.notEqual(child.url, parent.url, "the sub-agent has its own server");
  assert.match(JSON.parse(child.raw).messages[0].content, /^<task id="[0-9a-f]{12}">\nWritten by the agent that started you, not by the user/);
});

test("Stopping the reply stops the CLI loop", async () => {
  const stop = new AbortController();
  await assert.rejects(cliAgent((_i, _raw, _served, _time, signal) => new Promise((_resolve, reject) => {
    setTimeout(() => stop.abort(), 10);
    signal.addEventListener("abort", () => reject(new Error("killed")), { once: true });
  }), "s", input, toolset(["vuln_lookup"]), stop.signal), /Stopped/);
});

// ── The real command line, with a stand-in CLI ───────────────────────────────

test("Claude Code gets Martyn's tools over MCP, with the token only in its environment", async t => {
  const dir = await mkdtemp(join(tmpdir(), "martyn-cli-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const record = join(dir, "record.json");
  // A stand-in `claude`: signs in, then acts as the MCP client the real CLI would be, and records what it got.
  await writeFile(join(dir, "claude"), `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === "auth") { console.log(JSON.stringify({ loggedIn: true, authMethod: "claude.ai" })); process.exit(0); }
if (args[0] === "--help") { console.log("  --restricted  Restricted mode\\n  --disable-slash-commands  Disable skills"); process.exit(0); }
const config = JSON.parse(args[args.indexOf("--mcp-config") + 1]).mcpServers.martyn;
const auth = config.headers.Authorization.replace("\${MARTYN_TOOLS_TOKEN}", process.env.MARTYN_TOOLS_TOKEN);
const rpc = (method, params) => fetch(config.url, { method: "POST", headers: { Authorization: auth, "Content-Type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then(r => r.json());
let input = ""; process.stdin.on("data", d => input += d).on("end", async () => {
  const listed = await rpc("tools/list", {});
  const result = await rpc("tools/call", { name: "vuln_lookup", arguments: { id: "CVE-7" } });
  require("fs").writeFileSync(${JSON.stringify(record)}, JSON.stringify({ args, config, listed, result, input,
    timeout: process.env.MCP_TOOL_TIMEOUT, noMemory: process.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS, tokenInArgs: args.join(" ").includes(process.env.MARTYN_TOOLS_TOKEN) }));
  console.log("Answer from the CLI");
});
`);
  await chmod(join(dir, "claude"), 0o755);
  const path = process.env.PATH;
  process.env.PATH = dir + ":" + path;
  t.after(() => { process.env.PATH = path; });
  const text = await subscriptionReply("claude", "default", "You are Martyn.", input, undefined, undefined,
    toolset(["vuln_lookup"], async (_n, args) => "advisory " + args.id));
  assert.equal(text, "Answer from the CLI");
  const seen = JSON.parse(await readFile(record, "utf8"));
  assert.equal(seen.config.type, "http");
  assert.match(seen.config.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
  assert.equal(seen.tokenInArgs, false, "the token never appears on the command line");
  assert.equal(seen.args[seen.args.indexOf("--allowedTools") + 1],
    "mcp__martyn__vuln_lookup,mcp__martyn__set_goal,mcp__martyn__complete_goal,mcp__martyn__run_subagent");
  assert.equal(seen.args[seen.args.indexOf("--tools") + 1], "", "no built-in tools");
  assert.ok(seen.args.includes("--strict-mcp-config"));
  assert.ok(seen.args.includes("--restricted") && seen.args.includes("--disable-slash-commands"), "restricted mode, since safe mode drops MCP servers");
  assert.ok(!seen.args.includes("--safe-mode"));
  assert.equal(seen.noMemory, "1");
  assert.equal(seen.result.result.content[0].text, "advisory CVE-7");
  assert.equal(seen.timeout, "900000");
  assert.deepEqual(JSON.parse(seen.input).messages, input.messages);
});

/** Puts a stand-in CLI named `name` first on PATH for one test. */
async function standIn(t, name, source) {
  const dir = await mkdtemp(join(tmpdir(), "martyn-cli-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, name), "#!/usr/bin/env node\n" + source);
  await chmod(join(dir, name), 0o755);
  const path = process.env.PATH;
  process.env.PATH = dir + ":" + path;
  t.after(() => { process.env.PATH = path; });
  return dir;
}

test("Codex gets Martyn's tools as a pre-approved MCP server, with the token in an environment variable", async t => {
  const dir = await standIn(t, "codex", `
const args = process.argv.slice(2), fs = require("fs");
if (args[0] === "login") { console.log("Logged in using ChatGPT"); process.exit(0); }
const config = {};
args.forEach((arg, i) => { if (arg === "-c") { const [k, ...v] = args[i + 1].split("="); config[k] = v.join("="); } });
const url = JSON.parse(config["mcp_servers.martyn.url"]), tokenVar = JSON.parse(config["mcp_servers.martyn.bearer_token_env_var"]);
const rpc = (method, params) => fetch(url, { method: "POST", headers: { Authorization: "Bearer " + process.env[tokenVar], "Content-Type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then(r => r.json());
process.stdin.resume().on("end", async () => {
  const listed = await rpc("tools/list", {});
  fs.writeFileSync(require("path").join(__dirname, "record.json"), JSON.stringify({ args, config, listed }));
  console.log("Codex answer");
});
`);
  const text = await subscriptionReply("codex", "default", "You are Martyn.", input, undefined, undefined, toolset(["vuln_lookup"]));
  assert.equal(text, "Codex answer");
  const seen = JSON.parse(await readFile(join(dir, "record.json"), "utf8"));
  assert.deepEqual(JSON.parse(seen.config["mcp_servers.martyn.enabled_tools"]), ["vuln_lookup", "set_goal", "complete_goal", "run_subagent"]);
  assert.equal(seen.config["mcp_servers.martyn.default_tools_approval_mode"], '"approve"');
  assert.equal(seen.config["mcp_servers.martyn.tool_timeout_sec"], "900");
  assert.equal(seen.config["mcp_servers.martyn.required"], "true");
  assert.deepEqual(seen.listed.result.tools.map(tool => tool.name), ["vuln_lookup", "set_goal", "complete_goal", "run_subagent"]);
  assert.ok(seen.args.includes("--sandbox") && seen.args[seen.args.indexOf("--sandbox") + 1] === "read-only");
  assert.ok(!Object.keys(seen.config).some(key => key.startsWith("mcp_servers.notholy")), "NotHoly's key no longer reaches the CLI");
});

test("A CLI that reports an overloaded provider is run again; a usage limit is not", async t => {
  const dir = await standIn(t, "claude", `
const args = process.argv.slice(2), fs = require("fs"), path = require("path").join(__dirname, "count");
if (args[0] === "auth") { console.log(JSON.stringify({ loggedIn: true, authMethod: "claude.ai" })); process.exit(0); }
const n = fs.existsSync(path) ? Number(fs.readFileSync(path, "utf8")) + 1 : 1;
fs.writeFileSync(path, String(n));
process.stdin.resume().on("end", () => {
  if (process.env.MODE === "limit") { console.log("Claude AI usage limit reached|1767225600"); process.exit(1); }
  if (n === 1) { console.log("API Error: 529 {\\"type\\":\\"error\\",\\"error\\":{\\"type\\":\\"overloaded_error\\"}}"); process.exit(1); }
  console.log("Recovered answer");
});
`);
  assert.equal(await subscriptionReply("claude", "default", "s", "hello"), "Recovered answer");
  assert.equal(await readFile(join(dir, "count"), "utf8"), "2");
  await rm(join(dir, "count"));
  process.env.MODE = "limit";
  t.after(() => { delete process.env.MODE; });
  await assert.rejects(subscriptionReply("claude", "default", "s", "hello"), /plan limits/);
  assert.equal(await readFile(join(dir, "count"), "utf8"), "1");
});
