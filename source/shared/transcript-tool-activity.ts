import { routedToolDisplayName } from "./routed-tool-identity.js";

export type TranscriptToolKind = "read" | "edit" | "write" | "list" | "search" | "command" | "browser" | "desktop" | "integration" | "agent" | "task" | "generic";

/** Public presentation only. These fields never authorize or settle a tool. */
export interface TranscriptToolDisplay {
  readonly kind: TranscriptToolKind;
  readonly target?: string;
  readonly targets?: readonly string[];
  readonly command?: string;
  readonly detail?: string;
  readonly agentId?: string;
  readonly parentToolCallId?: string;
  readonly addedLines?: number;
  readonly removedLines?: number;
}

const kinds = new Set<TranscriptToolKind>(["read", "edit", "write", "list", "search", "command", "browser", "desktop", "integration", "agent", "task", "generic"]);
const keys = new Set(["kind", "target", "targets", "command", "detail", "agentId", "parentToolCallId", "addedLines", "removedLines"]);
const control = /[\x00-\x1f\x7f]/u;
const commandControl = /[\x00-\x08\x0b-\x1f\x7f]/u;

function redact(source: string): string {
  return source
    .replace(/\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{12,})\b/g, "[redacted]")
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9+/_.=-]{8,}/gi, "$1 [redacted]")
    .replace(/\b((?:api[_-]?key|access[_-]?token|auth[_-]?token|token|password|passwd|secret|authorization|credential)[\w-]*)\s*[:=]\s*(?:"[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi, "$1=[redacted]")
    .replace(/((?:--?)(?:api[_-]?key|(?:access|refresh|auth)[_-]?token|client[_-]?secret|token|password|passwd|secret|authorization|credential[s]?)\s+)(?:"[^"\n]*"|'[^'\n]*'|[^\s;]+)/gi, "$1[redacted]")
    .replace(/\b[A-Za-z_][A-Za-z0-9_]*=(?:"[^"\n]*"|'[^'\n]*'|[^\s;]+)/g, assignment => `${assignment.slice(0, assignment.indexOf("="))}=[redacted]`)
    .replace(/https?:\/\/[^\s<>"']+/gi, source => safeUrl(source) ?? "[redacted URL]");
}

function safeUrl(source: string): string | undefined {
  try {
    const url = new URL(source);
    if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
    url.username = ""; url.password = ""; url.search = ""; url.hash = "";
    if (/\b(?:sk-|gh[pousr]_|github_pat_)/i.test(url.pathname)) return undefined;
    return url.toString();
  } catch { return undefined; }
}

function boundedText(value: unknown, limit: number, multiline = false): string | undefined {
  if (typeof value !== "string" || !value.trim() || value.length > limit || (multiline ? commandControl : control).test(value)) return undefined;
  const result = redact(value.trim());
  return result.length <= limit ? result : undefined;
}

function target(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim() || value.length > 512 || control.test(value)) return undefined;
  const source = value.trim();
  if (/^https?:\/\//i.test(source)) return safeUrl(source);
  // A file path is shown as text. It never becomes an unchecked navigation URL.
  if (/\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{12,})\b/.test(source)) return undefined;
  return redact(source);
}

/** Strict finite metadata projection; raw args/results are not accepted here. */
export function parseTranscriptToolDisplay(value: unknown): TranscriptToolDisplay | undefined {
  if (typeof value !== "object" || value == null || Array.isArray(value)) return undefined;
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) return undefined;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (!descriptors.kind || Object.getOwnPropertySymbols(value).length || Object.keys(descriptors).some(key => !keys.has(key) || !("value" in descriptors[key]!) || !descriptors[key]!.enumerable)) return undefined;
  const input = value as Record<string, unknown>;
  if (typeof input.kind !== "string" || !kinds.has(input.kind as TranscriptToolKind)) return undefined;
  const output: { kind: TranscriptToolKind; target?: string; targets?: string[]; command?: string; detail?: string; agentId?: string; parentToolCallId?: string; addedLines?: number; removedLines?: number } = { kind: input.kind as TranscriptToolKind };
  if (input.target !== undefined) { const result = target(input.target); if (!result) return undefined; output.target = result; }
  if (input.targets !== undefined) {
    if (!Array.isArray(input.targets) || input.targets.length > 20) return undefined;
    const selected: string[] = [];
    for (let index = 0; index < input.targets.length; index += 1) {
      const item = Object.getOwnPropertyDescriptor(input.targets, String(index));
      if (!item || !("value" in item)) return undefined;
      const result = target(item.value); if (!result) return undefined; selected.push(result);
    }
    output.targets = selected;
  }
  for (const [key, limit] of [["command", 4000], ["detail", 240]] as const) {
    if (input[key] === undefined) continue;
    const result = boundedText(input[key], limit, key === "command");
    if (!result) return undefined;
    output[key] = result;
  }
  for (const key of ["agentId", "parentToolCallId"] as const) {
    if (input[key] === undefined) continue;
    if (typeof input[key] !== "string" || !input[key] || input[key].length > 500 || control.test(input[key])) return undefined;
    output[key] = input[key];
  }
  for (const key of ["addedLines", "removedLines"] as const) {
    if (input[key] === undefined) continue;
    if (typeof input[key] !== "number" || !Number.isSafeInteger(input[key]) || input[key] < 0 || input[key] > 10_000_000) return undefined;
    output[key] = input[key];
  }
  return output;
}

const knownTools: Readonly<Record<string, TranscriptToolKind>> = Object.fromEntries(([
  ["read", ["Read", "read", "readToolCall", "read_file", "readFile", "praxa_read_file", "praxa_workspace_read", "praxa_read_tool_result", "praxa_task_output", "read_skill", "praxa_read_skill", "praxa_read_conversation", "praxa_conversation_around", "praxa_conversation_window", "read_thread_terminal", "read_thread_terminal_output"]],
  ["edit", ["Edit", "MultiEdit", "editToolCall", "edit_file", "editFile", "apply_patch", "praxa_edit_file"]],
  ["write", ["Write", "writeToolCall", "write_file", "writeFile", "create_file", "praxa_write_file", "praxa_workspace_write"]],
  ["list", ["ls", "list_files", "listFiles", "list_directory", "listDir", "Glob", "glob", "listFilesToolCall", "praxa_list_files", "praxa_workspace_list"]],
  ["search", ["Grep", "grep", "ripgrep", "rg", "search_files", "searchFiles", "search_in_source", "search_code", "grepToolCall", "searchToolCall", "praxa_search_files", "praxa_search_tools", "praxa_search_conversation", "praxa_search_tool_result", "WebSearch", "webSearchToolCall", "web_search"]],
  ["command", ["Bash", "bash", "shell", "Shell", "shellToolCall", "exec_command", "run_command", "runCommand", "run_terminal_command", "run_terminal_command_v2", "execute_code", "execute_python", "python", "terminal", "praxa_shell", "praxa_workspace_shell", "praxa_run_command", "awaitToolCall", "write_stdin"]],
  ["desktop", ["computerUseToolCall", "Computer", "computer", "Screenshot", "screenshot", "praxa_desktop", "desktop", "praxa_desktop_observe", "praxa_desktop_input", "praxa_select_computer_target", "grok_select_computer_target"]],
  ["integration", ["mcpToolCall", "callMcpTool", "CallMcpTool", "getMcpToolsToolCall", "mcpAuthToolCall", "call_tool", "praxa_call_tool", "praxa_describe_tool", "praxa_mcp_call_tool", "praxa_mcp_read_resource", "praxa_mcp_list_resources", "praxa_mcp_list_tools", "composio_execute_tool", "connectorToolCall", "load_workspace_dependencies"]],
  ["agent", ["Task", "Agent", "spawn_agent", "spawnAgent", "send_message", "send_message_to_agent", "sendMessage", "sendInput", "followup_task", "followupTask", "interrupt_agent", "interruptAgent", "list_agents", "listAgents", "resume_agent", "resumeAgent", "close_agent", "closeAgent", "delegate", "praxa_delegate", "praxa_agent"]],
  ["task", ["TodoWrite", "TodoRead", "update_plan", "updatePlan", "task_create", "task_update", "TaskCreate", "TaskUpdate", "TaskList", "automation_update", "praxa_task_stop", "praxa_todo_write", "praxa_todos", "praxa_create_routine", "praxa_update_routine", "praxa_pause_routine", "praxa_resume_routine", "praxa_delete_routine", "praxa_list_routines"]],
  ["read", ["praxa_read_skill_resource"]],
  ["command", ["praxa_run_skill_script"]],
  ["list", ["praxa_list_memories", "praxa_list_skills"]],
  ["integration", ["praxa_mcp_list_connections", "praxa_mcp_list_resource_templates", "praxa_mcp_list_prompts", "praxa_mcp_get_prompt", "praxa_mcp_describe_tool"]],
  ["task", ["praxa_ask_question"]],
] as readonly (readonly [TranscriptToolKind, readonly string[]])[]).flatMap(([kind, names]) => names.map(name => [name, kind])));

function unqualifiedName(name: string): string {
  const routed = routedToolDisplayName(name);
  if (routed.startsWith("mcp__")) return routed.split("__").at(-1) ?? routed;
  if (routed.startsWith("functions.") || routed.startsWith("collaboration.")) return routed.slice(routed.indexOf(".") + 1);
  return routed;
}

export function inferTranscriptToolDisplay(name: string): TranscriptToolDisplay {
  const selected = unqualifiedName(name);
  if (/^(?:praxa|grok)_browser_(?:tabs|tab|read|navigate|click|coordinate_click|fill|press|scroll|history|close|new_tab|screenshot|upload|download)$/.test(selected)
    || ["WebFetch", "webFetchToolCall", "browser", "browser_navigate", "browser_read", "browser_click"].includes(selected)) return { kind: "browser" };
  return { kind: knownTools[selected] ?? (name.startsWith("mcp__") ? "integration" : "generic") };
}

function humanName(name: string): string {
  const source = unqualifiedName(name).replace(/ToolCall$/, "").replace(/[_-]+/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").trim();
  return source ? source.charAt(0).toUpperCase() + source.slice(1) : "Tool";
}

export type TranscriptToolPresentation = Omit<TranscriptToolDisplay, "agentId" | "parentToolCallId"> & { readonly label: string };

/** Recognize one reported command, never execute/expand shell syntax or guess a compound command's effect. */
function singleCommandDisplay(source: string | undefined): TranscriptToolDisplay | undefined {
  if (!source || /[;&|`\n]|\$\(/.test(source)) return undefined;
  const tokens = source.match(/'[^']*'|"[^"\n]*"|[^\s]+/g)?.map(token => /^(['"]).*\1$/.test(token) ? token.slice(1, -1) : token);
  if (!tokens?.length) return undefined;
  const executable = tokens[0]!.split(/[/\\]/).at(-1);
  const args = tokens.slice(1);
  const files = (values: string[], kind: "read" | "list"): TranscriptToolDisplay | undefined => {
    if (values.length > 20 || values.some(value => !target(value))) return undefined;
    const targets = values.map(value => target(value)!);
    return { kind, ...(targets.length === 1 ? { target: targets[0] } : targets.length ? { targets } : {}) };
  };
  if (executable === "cat") {
    if (args.some(arg => arg.startsWith("-") && !/^(?:--|-[nbEsTA]+)$/.test(arg))) return undefined;
    return files(args.filter(arg => !arg.startsWith("-")), "read");
  }
  if (executable === "sed" && args[0] === "-n" && /^\d+(?:,\d+|,\$)?p$/.test(args[1] ?? "")) return files(args.slice(2), "read");
  if (executable === "head" || executable === "tail") {
    const selected = args[0] === "-n" && /^\d+$/.test(args[1] ?? "") ? args.slice(2) : args;
    if (selected.some(arg => arg.startsWith("-"))) return undefined;
    return files(selected, "read");
  }
  if (executable === "ls") {
    if (args.some(arg => arg.startsWith("-") && !/^(?:--|-[alAhtrSF1]+)$/.test(arg))) return undefined;
    return files(args.filter(arg => !arg.startsWith("-")), "list");
  }
  if (executable !== "rg" && executable !== "grep") return undefined;
  const values: string[] = [];
  let list = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (executable === "rg" && arg === "--files") { list = true; continue; }
    if (["-g", "--glob", "--type", "-t", "--max-count", "-m", "--max-columns"].includes(arg)) {
      if (args[++index] === undefined) return undefined;
      continue;
    }
    if (arg.startsWith("-")) {
      if (!/^(?:--|-[nrilwvoHh]+|--hidden|--no-heading|--line-number|--ignore-case|--fixed-strings|--files-with-matches)$/.test(arg)) return undefined;
      continue;
    }
    values.push(arg);
  }
  if (list) return files(values, "list");
  const query = boundedText(values[0], 240);
  if (!query || values.length > 2) return undefined;
  const path = values[1] === undefined ? undefined : target(values[1]);
  if (values[1] !== undefined && !path) return undefined;
  return { kind: "search", detail: query, ...(path ? { target: path } : {}) };
}

/** Past tense is reserved for reported success; attention/uncertain states retain intent. */
export function transcriptToolPresentation(input: {
  readonly name: string;
  readonly status: string;
  readonly display?: TranscriptToolDisplay;
  readonly toolResult?: { readonly kind: string; readonly path?: string | null; readonly command?: string | null };
}): TranscriptToolPresentation {
  const supplied = parseTranscriptToolDisplay(input.display);
  const typedKind = input.toolResult?.kind === "shell" ? "command" : input.toolResult?.kind === "file-edit" ? "edit" : input.toolResult?.kind === "file-write" ? "write" : undefined;
  const resultTarget = target(input.toolResult?.path);
  const resultCommand = boundedText(input.toolResult?.command, 4000, true);
  const reportedCommand = supplied?.command ?? resultCommand;
  const parsedCommand = (!supplied || supplied.kind === "command") && (supplied?.kind === "command" || typedKind === "command") ? singleCommandDisplay(reportedCommand) : undefined;
  const explicit = parsedCommand ? { ...supplied, ...parsedCommand } : supplied;
  const inferredKind = inferTranscriptToolDisplay(input.name).kind;
  const kind = explicit?.kind === "generic" ? typedKind ?? inferredKind : explicit?.kind ?? typedKind ?? inferredKind;
  const selectedTarget = explicit?.target ?? resultTarget ?? (explicit?.targets?.length === 1 ? explicit.targets[0] : undefined);
  const command = reportedCommand;
  const success = input.status === "done" || input.status === "completed" || input.status === "success";
  const active = input.status === "pending" || input.status === "running";
  const tool = unqualifiedName(input.name);
  let label: string;
  switch (kind) {
    case "read": label = active ? "Reading" : "Read"; break;
    case "edit": label = active ? "Editing" : success ? "Edited" : "Edit"; break;
    case "write": label = active ? "Creating" : success ? "Created" : "Create"; break;
    case "list": label = active ? "Listing files" : success ? "Listed files" : "List files"; break;
    case "search": label = active ? "Searching" : success ? "Searched" : "Search"; break;
    case "command": label = active ? "Running command" : success ? command ? "Ran" : "Ran command" : "Run command"; break;
    case "browser": label = active ? "Using the browser" : success ? "Used the browser" : "Use the browser"; break;
    case "desktop": label = active ? "Using computer" : success ? "Used computer" : "Use computer"; break;
    case "integration": label = active ? "Using integration" : success ? "Used integration" : "Use integration"; break;
    case "agent": {
      const action = ["interrupt_agent", "interruptAgent"].includes(tool) ? ["Interrupting", "Interrupted", "Interrupt"]
        : ["list_agents", "listAgents"].includes(tool) ? ["Listing", "Listed", "List"]
          : ["resume_agent", "resumeAgent"].includes(tool) ? ["Resuming", "Resumed", "Resume"]
            : ["close_agent", "closeAgent"].includes(tool) ? ["Closing", "Closed", "Close"]
              : ["send_message", "send_message_to_agent", "sendMessage", "sendInput", "followup_task", "followupTask"].includes(tool) ? ["Messaging", "Messaged", "Message"]
                : ["Creating", "Created", "Create"];
      label = `${action[active ? 0 : success ? 1 : 2]} ${tool === "list_agents" || tool === "listAgents" ? "agents" : "an agent"}`;
      break;
    }
    case "task": label = active ? "Updating plan" : success ? "Updated plan" : "Update plan"; break;
    default: label = humanName(input.name);
  }
  if (tool === "automation_update" || /^praxa_(?:create|update|pause|resume|delete)_routine$/.test(tool)) label = active ? "Updating scheduled task" : success ? "Scheduled task updated" : "Update scheduled task";
  if (tool === "praxa_list_routines") label = active ? "Listing scheduled tasks" : success ? "Listed scheduled tasks" : "List scheduled tasks";
  if (tool === "load_workspace_dependencies") label = active ? "Loading workspace dependencies" : success ? "Loaded workspace dependencies" : "Load workspace dependencies";
  if (tool === "read_thread_terminal" || tool === "read_thread_terminal_output") label = active ? "Reading chat terminal" : "Read chat terminal";
  if (tool === "praxa_read_tool_result") label = active ? "Reading tool result" : "Read tool result";
  if (tool === "praxa_task_output") label = active ? "Reading task output" : "Read task output";
  if (tool === "praxa_task_stop") label = active ? "Stopping task" : success ? "Stopped task" : "Stop task";
  if (tool === "praxa_todo_write" || tool === "praxa_todos") label = active ? "Updating tasks" : success ? "Updated tasks" : "Update tasks";
  if (tool === "praxa_mcp_read_resource") label = active ? "Reading integration resource" : "Read integration resource";
  if (tool === "praxa_mcp_list_resources") label = active ? "Listing integration resources" : success ? "Listed integration resources" : "List integration resources";
  if (tool === "praxa_mcp_list_tools") label = active ? "Listing integration tools" : success ? "Listed integration tools" : "List integration tools";
  if (tool === "praxa_select_computer_target" || tool === "grok_select_computer_target") label = active ? "Selecting computer" : success ? "Selected computer" : "Select computer";
  const namedActions: Readonly<Record<string, readonly [string, string, string]>> = {
    praxa_list_memories: ["Listing memories", "Listed memories", "List memories"],
    praxa_list_skills: ["Listing skills", "Listed skills", "List skills"],
    praxa_read_skill: ["Reading skill", "Read skill", "Read skill"],
    praxa_read_conversation: ["Reading chat", "Read chat", "Read chat"],
    praxa_conversation_around: ["Reading chat context", "Read chat context", "Read chat context"],
    praxa_conversation_window: ["Reading chat context", "Read chat context", "Read chat context"],
    praxa_remember: ["Saving memory", "Saved memory", "Save memory"],
    praxa_correct_memory: ["Updating memory", "Updated memory", "Update memory"],
    praxa_forget: ["Deleting memory", "Deleted memory", "Delete memory"],
    praxa_pin_memory: ["Pinning memory", "Pinned memory", "Pin memory"],
    praxa_save_skill: ["Saving skill", "Saved skill", "Save skill"],
    praxa_archive_skill: ["Archiving skill", "Archived skill", "Archive skill"],
    praxa_restore_skill: ["Restoring skill", "Restored skill", "Restore skill"],
    praxa_pin_skill: ["Pinning skill", "Pinned skill", "Pin skill"],
    praxa_set_learning: ["Updating learning", "Updated learning", "Update learning"],
    praxa_describe_tool: ["Reading tool details", "Read tool details", "Read tool details"],
    praxa_mcp_list_connections: ["Listing integrations", "Listed integrations", "List integrations"],
    praxa_mcp_list_resource_templates: ["Listing integration resource templates", "Listed integration resource templates", "List integration resource templates"],
    praxa_mcp_list_prompts: ["Listing integration prompts", "Listed integration prompts", "List integration prompts"],
    praxa_mcp_get_prompt: ["Reading integration prompt", "Read integration prompt", "Read integration prompt"],
    praxa_mcp_describe_tool: ["Reading integration tool details", "Read integration tool details", "Read integration tool details"],
    praxa_invoke_skill: ["Using skill", "Used skill", "Use skill"],
    praxa_read_skill_resource: ["Reading skill resource", "Read skill resource", "Read skill resource"],
    praxa_run_skill_script: ["Running skill script", "Ran skill script", "Run skill script"],
    praxa_ask_question: ["Asking a question", "Asked a question", "Ask a question"],
  };
  const named = namedActions[tool];
  if (named) label = named[active ? 0 : success ? 1 : 2];
  if (kind === "search") {
    const subject = tool === "praxa_search_tool_result" ? " tool results" : tool === "praxa_search_tools" ? " tools" : tool === "praxa_search_conversation" ? " chats" : "";
    label += subject;
    label += explicit?.detail ? ` for ${explicit.detail}${selectedTarget ? " in" : ""}` : subject ? "" : ["WebSearch", "webSearchToolCall", "web_search"].includes(tool) ? " the web" : " for files";
  }
  if (kind === "list" && selectedTarget && !named) label += " in";
  if (kind === "read" && !selectedTarget && !named && !/(?:chat terminal|tool result|task output)$/.test(label)) label += explicit?.targets?.length ? " files" : " file";
  if ((kind === "edit" || kind === "write") && !selectedTarget && !named && !/^Scheduled task/.test(label) && !/scheduled task$/.test(label)) label += explicit?.targets?.length ? " files" : " file";
  return { kind, label,
    ...(selectedTarget ? { target: selectedTarget } : {}), ...(explicit?.targets ? { targets: explicit.targets } : {}),
    ...(command ? { command } : {}), ...(explicit?.detail ? { detail: explicit.detail } : {}),
    ...(explicit?.addedLines == null ? {} : { addedLines: explicit.addedLines }),
    ...(explicit?.removedLines == null ? {} : { removedLines: explicit.removedLines }) };
}
