import { execFile } from "node:child_process";
import { createInterface } from "node:readline";
import { claudeStream } from "./replyStream.js";
import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { delimiter, join, isAbsolute } from "node:path";
import { type Connection, type Local, type Model } from "../../shared/nullwright.js";
import { cliModels } from "./models.js";
import { editingInstruction, runTime } from "./catalog.js";
import { notholyMcp, type Toolset } from "./notholy.js";
import { blockscoutMcp } from "./blockscout.js";

// Use the CLI's interactive login, without inheriting API billing credentials.
async function run(provider: Local, args: string[], input?: string, signal?: AbortSignal, catalog = false, login = false,
                   extraEnv: Record<string, string> = {}, slow = false, onText?: (delta: string) => void,
                   onEstimate?: (usd: number) => void) {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of ["ANTHROPIC_API_KEY",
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
      const stream = onText && provider === "claude" ? claudeStream(onText, onEstimate) : undefined;
      const child = execFile(provider, args, {
        cwd, env, ...(signal && { signal }), windowsHide: true, timeout: login ? 300000 : catalog ? 9000 : slow ? runTime : input ? 120000 : 12000,
        maxBuffer: catalog || stream ? 8 * 1024 * 1024 : 512 * 1024,
      }, (err, stdout, stderr) => {
        if (err?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") reject(new Error("The CLI output exceeded the local size limit. No complete reply was received."));
        else if (err?.killed && !signal?.aborted) reject(new Error("The CLI stopped before returning a reply. The request may have timed out."));
        else if (err) reject(new Error(err.code === "ENOENT" ? "CLI not found" : input
          ? "Request failed. Check your CLI version, sign-in and plan limits." : "Sign-in required"));
        else if (stream) {
          const final = stream.final();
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

/**
 * NotHoly and Blockscout as MCP servers for the CLI's own tool loop. NotHoly's key reaches the CLI only
 * through the NOTHOLY_API_KEY environment variable, never the command line. Blockscout needs no key.
 */
function mcpServers(provider: Local, tools: Toolset | undefined, blockscout: string[]) {
  const offered = tools ? tools.tools.map(tool => tool.name) : [];
  if (provider === "claude") {
    const servers: Record<string, unknown> = {};
    const allowed: string[] = [], denied: string[] = [];
    if (tools) {
      servers.notholy = { type: "http", url: notholyMcp, headers: { Authorization: "Bearer ${NOTHOLY_API_KEY}" } };
      allowed.push(...offered.map(name => "mcp__notholy__" + name));
      denied.push(...tools.listed.filter(name => !offered.includes(name)).map(name => "mcp__notholy__" + name));
    }
    if (blockscout.length) {
      servers.blockscout = { type: "http", url: blockscoutMcp };
      allowed.push(...blockscout.map(name => "mcp__blockscout__" + name));
    }
    return ["--mcp-config", JSON.stringify({ mcpServers: servers }), "--allowedTools", allowed.join(","),
      ...(denied.length ? ["--disallowedTools", denied.join(",")] : [])];
  }
  // Exec mode cannot ask, so the listed read-only tools are approved up front.
  return [...(tools ? ["-c", "mcp_servers.notholy.url=" + JSON.stringify(notholyMcp),
    "-c", 'mcp_servers.notholy.bearer_token_env_var="NOTHOLY_API_KEY"',
    "-c", "mcp_servers.notholy.enabled_tools=" + JSON.stringify(offered),
    "-c", 'mcp_servers.notholy.default_tools_approval_mode="approve"',
    "-c", "mcp_servers.notholy.tool_timeout_sec=60"] : []),
  ...(blockscout.length ? ["-c", "mcp_servers.blockscout.url=" + JSON.stringify(blockscoutMcp),
    "-c", "mcp_servers.blockscout.enabled_tools=" + JSON.stringify(blockscout),
    "-c", 'mcp_servers.blockscout.default_tools_approval_mode="approve"',
    "-c", "mcp_servers.blockscout.tool_timeout_sec=60"] : [])];
}

export async function subscriptionReply(provider: Local, model: string, instruction: string, content: string,
                                        signal?: AbortSignal, effort?: string, notholy?: { key: string; tools: Toolset },
                                        onText?: (delta: string) => void, onEstimate?: (usd: number) => void,
                                        blockscout: string[] = []) {
  try { await checkLogin(provider); }
  catch { throw new Error("Check your CLI sign-in in Settings."); }
  signal?.throwIfAborted();
  const selection = model === "default" ? [] : ["--model", model];
  const tooled = !!notholy || blockscout.length > 0;
  const servers = tooled ? mcpServers(provider, notholy?.tools, blockscout) : [];
  const preview = tooled ? undefined : onText;
  const args = provider === "claude"
    ? [...claudeArgs, ...selection, ...(effort ? ["--effort", effort] : []),
        "--output-format", ...(preview ? ["stream-json", "--verbose", "--include-partial-messages"] : ["text"]),
        "--system-prompt", instruction, ...servers]
    : ["exec", ...selection, ...(effort ? ["-c", "model_reasoning_effort=" + JSON.stringify(effort)] : []),
        "--ignore-user-config", "--ephemeral", "--skip-git-repo-check", "--sandbox", "read-only",
        "--disable", "shell_tool", "--disable", "unified_exec", "--disable", "apps", "--disable", "hooks",
        "-c", 'web_search="disabled"', "-c", "project_doc_max_bytes=0",
        ...servers, "-"];
  const input = (provider === "codex" ? instruction + "\n" : "") + content;
  const text = await run(provider, args, input, signal, false, false,
    notholy ? { NOTHOLY_API_KEY: notholy.key } : {}, tooled, preview, onEstimate);
  if (!text) throw new Error("The CLI returned no response.");
  return text;
}
