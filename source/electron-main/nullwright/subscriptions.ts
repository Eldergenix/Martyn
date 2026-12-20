import { execFile } from "node:child_process";
import { createInterface } from "node:readline";
import { claudeStream } from "./replyStream.js";
import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { delimiter, join, isAbsolute } from "node:path";
import { type Connection, type Local, type Model } from "../../shared/nullwright.js";
import { cliModels } from "./models.js";
import { editingInstruction, runTime } from "./catalog.js";
import type { AgentTools } from "./agentTools.js";
import type { ChatActivity } from "./chatActivity.js";
import { cliAgent, type CliInput, type CliProcess } from "./cliAgent.js";
import { ProviderError, withRetries } from "./harness.js";

/** CLI failures a later attempt can get past: rate limits, overloaded or failing servers and dropped connections. */
const transientCli = /\b(overloaded(_error)?|rate[ _-]?limit(ed)?|too many requests|internal server error|bad gateway|service unavailable|gateway timeout|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up|network error|stream disconnected)\b|(?:\bstatus|\bHTTP|API Error)\s*:?\s*(?:429|500|502|503|504|529)\b/i;
/** Plan and usage limits last hours. They are not retried. */
const planLimit = /usage limit|plan limit|quota|billing/i;

/**
 * Whether a failed CLI run is worth another attempt, judged only by the CLI's own error: the last line it printed, when
 * that is an error line (Claude Code's "API Error: ...", Codex's "ERROR: ..."). Codex echoes the prompt and tool output
 * to stderr, so text from the conversation must never decide this.
 */
export function transientFailure(stdout: string, stderr: string) {
  const last = (text: string) => {
    const line = text.trimEnd().split("\n").pop()?.trim() ?? "";
    if (!line.startsWith("{")) return line;
    // Stream JSON can echo arbitrary tool output, including text that looks like an API error.
    try {
      const frame = JSON.parse(line);
      return frame?.type === "result" && frame.is_error === true && typeof frame.result === "string" ? frame.result.trim() : "";
    } catch { return ""; }
  };
  return [last(stdout), last(stderr)].some(line => /^(?:(?:ERROR|Error)\b|API Error:)/.test(line) && transientCli.test(line) && !planLimit.test(line));
}

// Use the CLI's interactive login, without inheriting API billing credentials.
async function run(provider: Local, args: string[], input?: string, signal?: AbortSignal, catalog = false, login = false,
                   extraEnv: Record<string, string> = {}, slow = false, onText?: (delta: string) => void,
                   onEstimate?: (usd: number) => void, timeoutMs?: number, activity?: ChatActivity) {
  const env: NodeJS.ProcessEnv = { ...process.env };
  // NOTHOLY_API_KEY too: a development launch can supply it, and the CLIs reach NotHoly only through Martyn.
  for (const name of ["ANTHROPIC_API_KEY", "NOTHOLY_API_KEY",
    "OPENAI_API_KEY", "OPENAI_BASE_URL", "CODEX_API_KEY", "CLAUDECODE", "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY", "ELECTRON_RUN_AS_NODE"]) delete env[name];
  if (provider !== "claude") {
    delete env.ANTHROPIC_AUTH_TOKEN;
    delete env.CLAUDE_CODE_OAUTH_TOKEN;
  }
  // npm prepends project and ancestor .bin directories. Use the user's installed CLI.
  const paths = (env.PATH ?? "").split(delimiter).filter(dir =>
    isAbsolute(dir) && !dir.endsWith(join("node_modules", ".bin")));
  paths.push(join(homedir(), ".local", "bin"));
  if (process.platform !== "win32") paths.push("/opt/homebrew/bin", "/usr/local/bin");
  env.PATH = paths.join(delimiter);
  Object.assign(env, extraEnv);
  const cwd = await mkdtemp(join(tmpdir(), "nullwright-"));
  try {
    return await new Promise<string>((resolve, reject) => {
      const stream = (onText || activity) && provider === "claude" ? claudeStream(onText, onEstimate, activity) : undefined;
      const child = execFile(provider, args, {
        cwd, env, ...(signal && { signal }), windowsHide: true, timeout: timeoutMs ?? (login ? 300000 : catalog ? 9000 : slow ? runTime : input ? 120000 : 12000),
        maxBuffer: catalog || stream ? 8 * 1024 * 1024 : 512 * 1024,
      }, (err, stdout, stderr) => {
        const final = stream?.final();
        if (err?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") reject(new Error("The CLI output exceeded the local size limit. No complete reply was received."));
        else if (err?.killed && !signal?.aborted) reject(new Error("The CLI stopped before returning a reply. The request may have timed out."));
        else if (err && input && !signal?.aborted && err.code !== "ENOENT" && transientFailure(stdout, stderr))
          reject(new ProviderError("The CLI hit a temporary provider error. Try again shortly.", true));
        else if (err) reject(new Error(err.code === "ENOENT" ? "CLI not found" : input
          ? "Request failed. Check your CLI version, sign-in and plan limits." : "Sign-in required"));
        else if (stream) {
          if (!final || Buffer.byteLength(final) > 512 * 1024) reject(new Error("No complete response returned."));
          else resolve(final);
        } else resolve((input ? stdout : stdout || stderr).trim());
      });
      if (stream && child.stdout) createInterface({input:child.stdout}).on("line", stream.line);
      else if (onText) child.stdout?.setEncoding("utf8").on("data", onText);
      child.stdin?.on("error", () => {});
      if (args[0] !== "app-server" || !child.stdout || !child.stdin) {
        child.stdin?.end(input ?? "");
        return;
      }
      // Keep stdio open for the initialize response before requesting the model list.
      const send = (frame: object) => child.stdin?.write(JSON.stringify(frame) + "\n");
      createInterface({input:child.stdout}).on("line", line => {
        try {
          const frame = JSON.parse(line);
          if (frame.id === 1 && frame.result) {
            send({method:"initialized"});
            send({id:2, method:"model/list", params:{limit:100, includeHidden:false}});
          } else if (frame.id === 2 || frame.error) child.stdin?.end();
        } catch { child.stdin?.end(); }
      });
      send({id:1, method:"initialize", params:{clientInfo:{name:"nullwright", version:"0.18.0"}}});
    });
  } finally {
    await rm(cwd, { force: true, recursive: true });
  }
}

export async function signInCLI(provider: Local, signal: AbortSignal) {
  const args = provider === "claude" ? ["auth", "login", "--claudeai"] : ["login"];
  await run(provider, args, undefined, signal, false, true);
}

const claudeArgs = ["--print", "--safe-mode", "--no-session-persistence", "--tools", "", "--strict-mcp-config"];
const claudeOutput = (stream: boolean) =>
  stream ? ["--output-format", "stream-json", "--verbose", "--include-partial-messages"] : ["--output-format", "text"];

/**
 * Claude Code drops --mcp-config servers in safe mode, so a reply with tools uses restricted mode instead: no built-in
 * tools, no user, project or local settings (and so none of the user's hooks, plugins or MCP servers), no skills or
 * commands, and no CLAUDE.md or memory. A CLI without restricted mode replies without tools.
 */
const restrictedArgs = ["--print", "--restricted", "--disable-slash-commands", "--no-session-persistence", "--tools", "", "--strict-mcp-config"];
const restrictedEnv = { CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" };
const restrictedSupport = new Map<string, Promise<boolean>>();
function claudeRestricted() {
  // Keyed by PATH, which decides which CLI runs.
  const key = process.env.PATH ?? "";
  let known = restrictedSupport.get(key);
  if (!known) {
    // A probe that fails (a slow start, say) is asked again next time.
    known = run("claude", ["--help"]).then(help => /--restricted\b/.test(help) && /--disable-slash-commands\b/.test(help),
      () => { restrictedSupport.delete(key); return false; });
    restrictedSupport.set(key, known);
  }
  return known;
}

/** Whether this CLI can use Martyn's tools. Claude Code needs restricted mode; without it the reply goes ahead without tools. */
export async function cliToolsSupported(provider: Local) {
  return provider === "codex" || await claudeRestricted();
}

async function checkLogin(provider: Local) {
  const result = await run(provider, provider === "claude" ? ["auth", "status", "--json"] : ["login", "status"]);
  if (provider === "claude") {
    const status = JSON.parse(result);
    if (!status.loggedIn || !["claude.ai", "oauth_token", "oauth"].includes(status.authMethod))
      throw new Error("Claude account required");
  } else if (!/logged in using chatgpt/i.test(result)) throw new Error("ChatGPT sign-in required");
}

async function localCatalog(provider: Local) {
  // Initialize only. No chat turn is sent and no CLI session is stored.
  if (provider === "codex") {
    try {
      const output = await run(provider, ["app-server","--listen","stdio://"], undefined, undefined, true);
      const reply = output.split("\n").map(line => JSON.parse(line)).find(frame => frame.id === 2);
      const rows = reply?.result?.data;
      if (Array.isArray(rows) && rows.length && !reply.result.nextCursor) {
        return cliModels(provider, JSON.stringify(rows.map(row => ({
          ...row, slug:row.model ?? row.id, visibility:row.hidden ? "hide" : "list",
          supportedEffortLevels:row.supportedReasoningEfforts?.map((level: {reasoningEffort:string}) => level.reasoningEffort),
        }))));
      }
    } catch { /* Older CLIs expose the raw catalog only. */ }
  }
  const output = provider === "claude"
    ? await run(provider, [...claudeArgs, "--verbose", "--input-format", "stream-json", "--output-format", "stream-json"],
        JSON.stringify({ type: "control_request", request_id: "models", request: { subtype: "initialize", hooks: {} } }) + "\n",
        undefined, true)
    : await run(provider, ["debug", "models"], undefined, undefined, true);
  return cliModels(provider, output);
}

export async function subscription(provider: Local): Promise<Connection> {
  // A refresh asks again whether Claude Code has restricted mode, so an upgraded CLI gets its tools.
  if (provider === "claude") restrictedSupport.clear();
  const login = provider === "claude" ? "claude auth login" : "codex login";
  try {
    await checkLogin(provider);
  } catch (error) {
    const message = error instanceof Error && error.message === "CLI not found" ? "Install the CLI, then run " : "Run ";
    return { provider, connected: false, detail: message + login, models: [] };
  }
  const models = await localCatalog(provider).catch(() => [] as Model[]);
  const fallback = provider + ":default";
  const selected = models.find(m => m.id === fallback) ?? { provider, id: fallback, label: "Default" };
  const listed = models.filter(m => m.id !== fallback);
  const loginName = provider === "claude" ? "Claude" : "ChatGPT";
  return {
    provider, connected: true,
    detail: loginName + " login · " + (listed.length ? listed.length + " listed by CLI" : "CLI default only · Catalog unavailable"),
    models: [selected, ...listed],
  };
}

export async function subscriptionEdit(provider: Local, model: string, summary: string) {
  return subscriptionReply(provider, model, editingInstruction, JSON.stringify({ summary }));
}

/** How long a CLI waits for one of Martyn's tools: long enough for a sub-agent and its wait for a slot. */
const toolWait = 15 * 60;

/** One CLI process for a reply with tools. Martyn's tools reach it as the "martyn" MCP server; the token only through the environment. */
function cliProcess(provider: Local, model: string, effort?: string, onEstimate?: (usd: number) => void): CliProcess {
  const selection = model === "default" ? [] : ["--model", model];
  // Each continuation and sub-agent runs a separate process with its own total.
  let estimated = 0;
  const estimate = (usd: number) => { estimated += usd; onEstimate?.(estimated); };
  return async (instruction, input, served, timeMs, signal, activity, onText) => {
    const args = provider === "claude"
      ? [...restrictedArgs, ...selection, ...(effort ? ["--effort", effort] : []), ...claudeOutput(!!(onText || activity)), "--system-prompt", instruction,
          "--mcp-config", JSON.stringify({ mcpServers: { martyn: { type: "http", url: served.url, headers: { Authorization: "Bearer ${MARTYN_TOOLS_TOKEN}" } } } }),
          "--allowedTools", served.names.map(name => "mcp__martyn__" + name).join(",")]
      : ["exec", ...selection, ...(effort ? ["-c", "model_reasoning_effort=" + JSON.stringify(effort)] : []),
          "--ignore-user-config", "--ephemeral", "--skip-git-repo-check", "--sandbox", "read-only",
          "--disable", "shell_tool", "--disable", "unified_exec", "--disable", "apps", "--disable", "hooks",
          "-c", 'web_search="disabled"', "-c", "project_doc_max_bytes=0",
          // Exec mode can't ask, so Martyn's tools are approved up front; Martyn itself asks where a tool needs it.
          "-c", "mcp_servers.martyn.url=" + JSON.stringify(served.url),
          "-c", 'mcp_servers.martyn.bearer_token_env_var="MARTYN_TOOLS_TOKEN"',
          "-c", "mcp_servers.martyn.enabled_tools=" + JSON.stringify(served.names),
          "-c", 'mcp_servers.martyn.default_tools_approval_mode="approve"',
          // Wait for Martyn's server and fail if it can't be reached, rather than answer without tools.
          "-c", "mcp_servers.martyn.required=true",
          "-c", "mcp_servers.martyn.tool_timeout_sec=" + toolWait, "-"];
    const text = await run(provider, args, (provider === "codex" ? instruction + "\n" : "") + input, signal, false, false,
      { MARTYN_TOOLS_TOKEN: served.token, MCP_TOOL_TIMEOUT: String(toolWait * 1000), ...(provider === "claude" ? restrictedEnv : {}) },
      true, onText, estimate, timeMs, activity);
    if (!text) throw new Error("The CLI returned no response.");
    return text;
  };
}

/**
 * A reply from the Claude Code or Codex CLI. With tools, Martyn serves them to the CLI and adds goals, the polling
 * breaker, retries and sub-agents (cliAgent). Without, one CLI run answers, retried on a temporary provider error
 * unless part of the reply was already shown.
 */
export async function subscriptionReply(provider: Local, model: string, instruction: string, content: string | CliInput,
                                        signal?: AbortSignal, effort?: string, tools?: AgentTools,
                                        onText?: (delta: string) => void, onEstimate?: (usd: number) => void, activity?: ChatActivity) {
  try { await checkLogin(provider); }
  catch { throw new Error("Check your CLI sign-in in Settings."); }
  signal?.throwIfAborted();
  if (tools?.tools.length && await cliToolsSupported(provider)) {
    const input = typeof content === "string" ? { messages: [{ role: "user", content }] } : content;
    return cliAgent(cliProcess(provider, model, effort, onEstimate), instruction, input, tools, signal, undefined, true, activity, onText);
  }
  const selection = model === "default" ? [] : ["--model", model];
  const args = provider === "claude"
    ? [...claudeArgs, ...selection, ...(effort ? ["--effort", effort] : []),
        ...claudeOutput(!!(onText || activity)),
        "--system-prompt", instruction]
    : ["exec", ...selection, ...(effort ? ["-c", "model_reasoning_effort=" + JSON.stringify(effort)] : []),
        "--ignore-user-config", "--ephemeral", "--skip-git-repo-check", "--sandbox", "read-only",
        "--disable", "shell_tool", "--disable", "unified_exec", "--disable", "apps", "--disable", "hooks",
        "-c", 'web_search="disabled"', "-c", "project_doc_max_bytes=0", "-"];
  const text = typeof content === "string" ? content : JSON.stringify(content);
  const input = (provider === "codex" ? instruction + "\n" : "") + text;
  let shown = false;
  const preview = onText && ((delta: string) => { shown = true; onText(delta); });
  const reply = await withRetries(() => run(provider, args, input, signal, false, false, {}, false, preview, onEstimate, undefined, activity)
    .catch(error => { throw shown && error instanceof ProviderError ? new Error(error.message) : error; }),
  signal ?? new AbortController().signal);
  if (!reply) throw new Error("The CLI returned no response.");
  return reply;
}
