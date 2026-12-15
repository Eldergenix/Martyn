import { assertOpenAIComputerScreenshot, parseOpenAIComputerCall, type OpenAIComputerCall, type OpenAIComputerExecutor, type OpenAIComputerSafetyCheck } from "../../../shared/openai-computer-use.js";
import { extractInferenceResponseMetadata, mergeInferenceResponseMetadata, type InferenceResponseMetadata } from "../../../shared/inference-response-metadata.js";
import { strictFunctionSchema, restoreOptionalArguments, validateFunctionArguments } from "./responses-tool-schema.js";
import type { AsyncToolTaskRegistry } from "./async-tool-tasks.js";
import { responsesFunctionOutput, toResponsesInputItems } from "./responses-replay.js";
import { findRoutedToolByName } from "../../../shared/routed-tool-identity.js";

type Loose = Record<string, any>;
export type CodexDirectUsage = {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly reasoningTokens?: number;
  readonly cacheWriteTokensReported?: boolean;
};
export type CodexDirectTool = {
  readonly name: string;
  readonly description?: string;
  readonly parameters: unknown;
  readonly source: Loose;
  /** Explicitly opt in only for application-owned closed schemas. */
  readonly strict?: boolean;
  /** Set by application policy, never inferred from a model-provided name. */
  readonly readOnly?: boolean;
  readonly allowedCallers?: readonly ("direct" | "programmatic")[];
  readonly outputSchema?: unknown;
  readonly deferLoading?: boolean;
  readonly async?: boolean;
};
export type CodexNativeTool =
  | ({ readonly type: "web_search"; readonly search_context_size?: "low" | "medium" | "high"; readonly external_web_access?: boolean; readonly filters?: { readonly allowed_domains: readonly string[] } } & Loose)
  | ({ readonly type: "file_search"; readonly vector_store_ids: readonly string[]; readonly max_num_results?: number } & Loose)
  | ({ readonly type: "mcp"; readonly server_label: string; readonly server_url: string } & Loose)
  | ({ readonly type: "tool_search"; readonly execution?: "client" | "server"; readonly parameters?: unknown } & Loose)
  | ({ readonly type: "programmatic_tool_calling" | "code_interpreter" | "image_generation" | "shell" | "apply_patch" } & Loose);
export type CodexToolSearchCall = { readonly callId: string; readonly arguments: unknown; readonly execution: "client" };
export type CodexDirectEvent =
  | { readonly type: "text-delta"; readonly delta: string }
  | { readonly type: "metadata"; readonly metadata: InferenceResponseMetadata }
  | { readonly type: "refusal"; readonly text: string }
  | { readonly type: "output-item"; readonly item: Loose }
  | { readonly type: "tool-activity"; readonly callId: string; readonly name: string; readonly status: "running" | "completed" | "failed" }
  | { readonly type: "done"; readonly text: string; readonly responseId: string; readonly usage: CodexDirectUsage; readonly output?: readonly Loose[]; readonly inputItems?: readonly Loose[]; readonly metadata?: InferenceResponseMetadata; readonly status?: "completed" | "pending"; readonly final?: boolean; readonly refusal?: string; readonly asyncCompletedCallIds?: readonly string[] };
export type CodexDirectOptions = {
  readonly fetch: typeof fetch;
  readonly endpoint: string;
  readonly model: string;
  /** minimal is retained solely for older Codex login endpoints. */
  readonly reasoningEffort?: "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
  readonly instructions: string;
  readonly input: readonly Loose[];
  readonly tools?: readonly CodexDirectTool[] | undefined;
  readonly nativeTools?: readonly CodexNativeTool[] | undefined;
  readonly include?: readonly string[] | undefined;
  readonly toolChoice?: "auto" | "none" | "required" | Loose | undefined;
  readonly initialToolChoice?: "auto" | "none" | "required" | Loose | undefined;
  readonly asyncTasks?: AsyncToolTaskRegistry | undefined;
  readonly waitForTasksName?: string | undefined;
  readonly responseFormat?: Loose | undefined;
  readonly verbosity?: "low" | "medium" | "high" | undefined;
  readonly maxOutputTokens?: number | undefined;
  readonly richOutput?: boolean | undefined;
  readonly maxParallelTools?: number | undefined;
  readonly toolSearch?: ((call: CodexToolSearchCall, signal?: AbortSignal) => Promise<readonly CodexDirectTool[]>) | undefined;
  readonly approveMcp?: ((request: Loose, signal?: AbortSignal) => Promise<boolean>) | undefined;
  readonly executeTool?: ((tool: CodexDirectTool, args: unknown, toolCallId: string, signal?: AbortSignal) => Promise<unknown>) | undefined;
  readonly computer?: OpenAIComputerExecutor | undefined;
  readonly computerActivationToolName?: string | undefined;
  readonly maxSteps?: number | undefined;
  readonly signal?: AbortSignal | undefined;
};

/** Stop waiting on cancellation without retrying or claiming an in-flight tool was undone. */
export function withProviderAbort<T>(operation: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  if (signal == null) return operation();
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new DOMException("The operation was aborted.", "AbortError"));
    signal.addEventListener("abort", abort, { once: true });
    try {
      operation().then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
    } catch (error) {
      signal.removeEventListener("abort", abort);
      reject(error);
    }
  });
}

function record(value: unknown): Loose | null {
  return typeof value === "object" && value != null && !Array.isArray(value) ? value as Loose : null;
}
function safeJson(value: unknown): string {
  try { return JSON.stringify(value, (_key, item) => typeof item === "bigint" ? item.toString() : item) ?? "null"; }
  catch (error) { return JSON.stringify({ isError: true, error: error instanceof Error ? error.message : String(error) }); }
}
async function responseError(response: Response): Promise<Error> {
  let detail = "";
  try { detail = (await response.text()).slice(0, 4_096).trim(); } catch {}
  return new Error(`Codex direct request failed (${response.status}${detail.length === 0 ? "" : `: ${detail}`}).`);
}
async function* sseEvents(response: Response, signal?: AbortSignal): AsyncGenerator<Loose> {
  if (response.body == null) throw new Error("Codex direct response did not include a stream.");
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let buffer = "";
  const abort = () => { void reader.cancel(signal?.reason).catch(() => {}); };
  signal?.addEventListener("abort", abort, { once: true });
  try {
    while (true) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      buffer += decoder.decode(value, { stream: !done });
      let boundary: RegExpExecArray | null;
      // Match before splitting, including CRLF boundaries split across byte chunks.
      while ((boundary = /\r?\n\r?\n/.exec(buffer)) != null) {
        const block = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary[0].length);
        const data = block.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
        if (data.length === 0 || data === "[DONE]") continue;
        let parsed: unknown;
        try { parsed = JSON.parse(data); } catch { throw new Error("Codex direct response contained malformed SSE JSON."); }
        const event = record(parsed);
        if (event != null) yield event;
      }
      if (done) break;
    }
    if (buffer.trim().length > 0 && buffer.trim() !== "data: [DONE]") throw new Error("Codex direct response ended with an incomplete SSE event.");
  } finally {
    signal?.removeEventListener("abort", abort);
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
function usageOf(response: Loose, rich = false): CodexDirectUsage {
  const usage = record(response.usage) ?? {}, details = record(usage.input_tokens_details) ?? {}, outputDetails = record(usage.output_tokens_details) ?? {};
  const number = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
  return {
    inputTokens: number(usage.input_tokens), outputTokens: number(usage.output_tokens), cacheReadTokens: number(details.cached_tokens), cacheWriteTokens: number(details.cache_write_tokens),
    ...(rich ? { reasoningTokens: number(outputDetails.reasoning_tokens), cacheWriteTokensReported: typeof details.cache_write_tokens === "number" && Number.isFinite(details.cache_write_tokens) } : {}),
  };
}
function addUsage(total: CodexDirectUsage, next: CodexDirectUsage): CodexDirectUsage {
  return {
    inputTokens: total.inputTokens + next.inputTokens, outputTokens: total.outputTokens + next.outputTokens,
    cacheReadTokens: total.cacheReadTokens + next.cacheReadTokens, cacheWriteTokens: total.cacheWriteTokens + next.cacheWriteTokens,
    ...(next.reasoningTokens == null ? {} : { reasoningTokens: (total.reasoningTokens ?? 0) + next.reasoningTokens, cacheWriteTokensReported: total.cacheWriteTokensReported === true && next.cacheWriteTokensReported === true }),
  };
}
function functionDefinition(tool: CodexDirectTool, discovered = false): Loose {
  if (tool.async && tool.allowedCallers?.includes("programmatic")) throw new Error("Async tools cannot allow programmatic callers.");
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(tool.name)) throw new Error("Responses function names must use 1–64 letters, digits, underscores or hyphens.");
  return {
    type: "function", name: tool.name, ...(tool.description == null ? {} : { description: tool.description }),
    parameters: tool.strict ? strictFunctionSchema(tool.parameters) : tool.parameters, strict: tool.strict === true,
    ...(discovered || tool.deferLoading ? { defer_loading: true } : {}),
    ...(tool.allowedCallers == null ? {} : { allowed_callers: tool.allowedCallers }),
    ...(tool.outputSchema == null ? {} : { output_schema: tool.outputSchema }),
    ...(tool.async ? { async: true } : {}),
  };
}
function requestTools(options: CodexDirectOptions): Loose[] | undefined {
  const declared: Loose[] = (options.tools ?? []).map(tool => functionDefinition(tool));
  declared.push(...(options.nativeTools ?? []));
  if (options.computer != null) declared.push({ type: "computer" });
  return declared.length === 0 ? undefined : declared;
}
function assertSafetyAcknowledgements(call: OpenAIComputerCall, acknowledged: readonly OpenAIComputerSafetyCheck[] | undefined): void {
  const checks = acknowledged ?? [];
  if (!Array.isArray(checks) || checks.length !== call.pendingSafetyChecks.length ||
      new Set(checks.map(check => check?.id)).size !== checks.length ||
      call.pendingSafetyChecks.some(pending => !checks.some(check => check?.id === pending.id && check.code === pending.code && check.message === pending.message))) {
    throw new Error(`OpenAI computer call ${call.callId} has safety checks that were not approved.`);
  }
}


export async function* streamCodexDirectResponses(options: CodexDirectOptions): AsyncGenerator<CodexDirectEvent> {
  options.signal?.throwIfAborted();
  const maxSteps = options.maxSteps ?? 8, concurrency = options.maxParallelTools ?? 3;
  if (!Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 32) throw new Error("Direct Responses requires a tool step limit between 1 and 32.");
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8) throw new Error("Direct Responses tool concurrency must be between 1 and 8.");
  if (options.maxOutputTokens != null && (!Number.isInteger(options.maxOutputTokens) || options.maxOutputTokens < 1)) throw new Error("Responses output token limit must be a positive integer.");
  const rich = options.richOutput === true;
  const toolsByName = new Map((options.tools ?? []).map(tool => [tool.name, tool]));
  const findTool = (name: unknown) => findRoutedToolByName(toolsByName, name, tool => tool.source);
  if (toolsByName.size !== (options.tools ?? []).length) throw new Error("Responses tool names must be unique.");
  const computerCallIds = new Set<string>(options.input.filter(item => item.type === "computer_call" && typeof item.call_id === "string").map(item => item.call_id));
  const executedCalls = new Set<string>(options.input.filter(item => ["function_call", "custom_tool_call", "tool_search_call"].includes(item.type) && typeof item.call_id === "string").map(item => item.call_id));
  let computerCallsThisTurn = 0;
  let computerActive = options.computer != null && options.computerActivationToolName == null;
  let input: Loose[] = options.input.map(item => ({ ...item })), allOutput: Loose[] = [];
  let text = "", responseId = "", refusal = "";
  let metadata: InferenceResponseMetadata | undefined;
  let usage: CodexDirectUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, ...(rich ? { reasoningTokens: 0, cacheWriteTokensReported: true } : {}) };
  const declaredTools = requestTools(options);
  const appendCompletions = (): string[] => {
    const included = new Set(input.filter(item => item.type === "function_call_output" || item.type === "custom_tool_call_output").map(item => item.call_id));
    const ids: string[] = [];
    for (const completion of options.asyncTasks?.peekCompleted() ?? []) {
      ids.push(completion.callId);
      if (included.has(completion.callId)) continue;
      if (!input.some(item => item.call_id === completion.callId && (item.type === "function_call" || item.type === "custom_tool_call"))) {
        if (completion.callItem == null) throw new Error(`Async completion ${completion.callId} has no replayable original call.`);
        input.push(...toResponsesInputItems([completion.callItem]));
      }
      const caller = record(completion.callItem?.caller);
      input.push({ type: completion.type, call_id: completion.callId, output: completion.output, ...(caller == null ? {} : { caller }) });
      included.add(completion.callId);
    }
    return ids;
  };
  const pendingTasks = () => options.asyncTasks?.list().some(task => task.status === "running" || task.status === "awaiting_user") === true;
  const programmatic = options.nativeTools?.some(tool => tool.type === "programmatic_tool_calling") === true;
  if (programmatic && options.tools?.some(tool => tool.async)) throw new Error("Async tools cannot be combined with programmatic tool calling.");

  for (let step = 0; step < maxSteps; step += 1) {
    options.signal?.throwIfAborted();
    appendCompletions();
    // The last request is reserved for explaining results, never executing fresh side effects.
    const finalStep = step === maxSteps - 1;
    const activeTools = declaredTools?.filter(tool => tool.type !== "computer" || computerActive);
    const response = await options.fetch(options.endpoint, {
      method: "POST", ...(options.signal == null ? {} : { signal: options.signal }),
      headers: { "content-type": "application/json", accept: "text/event-stream", "user-agent": "praxa-router/1" },
      body: JSON.stringify({
        model: options.model, instructions: options.instructions, input,
        ...(activeTools == null ? {} : { tools: activeTools, tool_choice: finalStep ? "none" : step === 0 ? options.initialToolChoice ?? options.toolChoice ?? "auto" : options.toolChoice ?? "auto", parallel_tool_calls: !computerActive }),
        ...(options.reasoningEffort == null ? {} : { reasoning: { effort: options.reasoningEffort, summary: "auto" } }),
        ...(options.responseFormat == null && options.verbosity == null ? {} : { text: { ...(options.responseFormat == null ? {} : { format: options.responseFormat }), ...(options.verbosity == null ? {} : { verbosity: options.verbosity }) } }),
        ...(options.maxOutputTokens == null ? {} : { max_output_tokens: options.maxOutputTokens }),
        include: [...new Set(["reasoning.encrypted_content", ...(options.include ?? [])])], stream: true, store: false,
      }),
    });
    options.signal?.throwIfAborted();
    if (!response.ok) { const error = await responseError(response); options.signal?.throwIfAborted(); throw error; }
    let completed: Loose | null = null, responseText = "";
    const observedOutput: Loose[] = [];
    for await (const event of sseEvents(response, options.signal)) {
      options.signal?.throwIfAborted();
      if (event.type === "response.output_text.delta" && typeof event.delta === "string") {
        text += event.delta; responseText += event.delta;
        yield { type: "text-delta", delta: event.delta };
      } else if (event.type === "response.refusal.delta" && typeof event.delta === "string") {
        refusal += event.delta;
        if (rich) yield { type: "refusal", text: event.delta };
      } else if (rich && (event.type === "response.output_item.added" || /^response\.(web_search_call|file_search_call|mcp_call|tool_search_call)\.(in_progress|searching|completed|failed)$/.test(event.type))) {
        const item = record(event.item);
        const activity = item ?? { id: event.item_id, type: event.type.split(".")[1], status: event.type.split(".")[2] };
        if (activity.status != null && ["web_search_call", "file_search_call", "mcp_call", "tool_search_call"].includes(activity.type)) {
          metadata = mergeInferenceResponseMetadata(metadata, extractInferenceResponseMetadata([activity]));
          if (metadata != null) yield { type: "metadata", metadata };
        }
      } else if (event.type === "response.output_item.done") {
        const item = record(event.item);
        if (item != null) { observedOutput.push(item); if (rich) yield { type: "output-item", item }; }
      } else if (event.type === "response.completed") completed = record(event.response);
      else if (event.type === "response.incomplete") {
        const partial = record(event.response);
        throw new Error(`OpenAI response incomplete: ${safeJson(partial?.incomplete_details ?? { reason: "unknown" })}. Partial output was not marked complete.`);
      } else if (event.type === "response.failed" || event.type === "response.cancelled" || event.type === "error") {
        const failure = record(event.response)?.error ?? event.error ?? event;
        throw new Error(`Codex direct response failed: ${safeJson(failure).slice(0, 4_096)}`);
      }
    }
    options.signal?.throwIfAborted();
    if (completed == null) throw new Error("Codex direct response ended without response.completed.");
    if (completed.status != null && completed.status !== "completed") throw new Error(`OpenAI response ended with status ${completed.status}: ${safeJson(completed.incomplete_details ?? completed.error ?? {})}`);
    if (typeof completed.id === "string") responseId = completed.id;
    usage = addUsage(usage, usageOf(completed, rich));
    const output: Loose[] = (Array.isArray(completed.output) && completed.output.length > 0 ? completed.output : observedOutput).flatMap((item: unknown) => record(item) == null ? [] : [record(item)!]);
    allOutput.push(...output);
    metadata = mergeInferenceResponseMetadata(metadata, extractInferenceResponseMetadata(output, { responseId }));
    if (rich && metadata != null) yield { type: "metadata", metadata };
    const messages = output.filter(item => item.type === "message" && (item.role == null || item.role === "assistant"));
    const hasFinalMessage = messages.some(item => item.phase !== "commentary" && item.status !== "in_progress" && item.status !== "incomplete");
    const completedText = messages.flatMap(item => Array.isArray(item.content) ? item.content : []).filter((part: Loose) => part.type === "output_text" && typeof part.text === "string").map((part: Loose) => part.text).join("");
    if (responseText.length === 0 && completedText.length > 0) { text += completedText; yield { type: "text-delta", delta: completedText }; }
    const completedRefusal = messages.flatMap(item => Array.isArray(item.content) ? item.content : []).filter((part: Loose) => part.type === "refusal" && typeof part.refusal === "string").map((part: Loose) => part.refusal).join("");
    if (completedRefusal && !refusal.endsWith(completedRefusal)) { refusal += completedRefusal; if (rich) yield { type: "refusal", text: completedRefusal }; }
    const calls = output.filter(item => item.type === "computer_call" || item.type === "function_call" || item.type === "custom_tool_call" || (item.type === "tool_search_call" && item.execution === "client") || item.type === "mcp_approval_request");
    const unsupported = output.find(item => /_call$/.test(item.type) && !["computer_call", "function_call", "custom_tool_call", "tool_search_call", "web_search_call", "file_search_call", "mcp_call", "code_interpreter_call", "image_generation_call"].includes(item.type));
    if (unsupported) throw new Error(`OpenAI requested unsupported action ${unsupported.type}; it was not executed.`);
    const replay = toResponsesInputItems(output);
    if (calls.length === 0) {
      input.push(...replay);
      if (hasFinalMessage || refusal.length > 0 || (!rich && output.length === 0 && text.length > 0)) {
        yield { type: "done", text: text || refusal, responseId, usage, ...(rich ? { output: allOutput, inputItems: input, ...(metadata == null ? {} : { metadata }), status: pendingTasks() ? "pending" as const : "completed" as const, final: !pendingTasks(), asyncCompletedCallIds: options.asyncTasks?.peekCompleted().map(item => item.callId) ?? [], ...(refusal ? { refusal } : {}) } : {}) };
        return;
      }
      if (output.length === 0) throw new Error("OpenAI response contained no assistant message or actionable output.");
      // Hosted program/search output can precede a separate final assistant message.
      if (finalStep) throw new Error(`OpenAI exceeded Praxa's ${maxSteps}-step limit without a final assistant message.`);
      continue;
    }
    const computerCalls = new Map<Loose, OpenAIComputerCall>();
    for (const call of calls) {
      if (call.type === "computer_call") {
        if (options.computer == null) throw new Error("OpenAI requested computer use but Praxa did not provide a computer executor.");
        if (!computerActive) throw new Error("OpenAI requested computer use before the selected computer target was activated.");
        if (finalStep) throw new Error(`OpenAI exceeded Praxa's ${maxSteps}-step computer-use limit; the final actions were not executed.`);
        const parsed = parseOpenAIComputerCall(call);
        if (computerCallIds.has(parsed.callId)) throw new Error(`OpenAI returned duplicate computer call ${parsed.callId}; the actions were not replayed.`);
        if (computerCallsThisTurn >= 32) throw new Error("OpenAI exceeded Praxa's 32-computer-call limit.");
        computerCallIds.add(parsed.callId); computerCallsThisTurn++; computerCalls.set(call, parsed);
      } else {
        const id = call.type === "mcp_approval_request" ? call.id : call.call_id;
        if (typeof id !== "string" || id.length === 0) throw new Error(`OpenAI ${call.type} omitted its call identifier.`);
        if (executedCalls.has(id)) throw new Error(`OpenAI returned duplicate tool call ${id}; it was not replayed.`);
        executedCalls.add(id);
      }
    }
    if (finalStep) throw new Error(`OpenAI exceeded Praxa's ${maxSteps}-step tool limit; the final actions were not executed.`);
    if (calls.some(call => call.type === "function_call") && options.executeTool == null) throw new Error("Codex requested a tool but Praxa did not provide an executor.");

    const computerRecoveryObservations: Loose[] = [];
    const execute = async (call: Loose): Promise<Loose | undefined> => {
      options.signal?.throwIfAborted();
      if (call.type === "computer_call") {
        const parsed = computerCalls.get(call)!;
        const result = await withProviderAbort(() => options.computer!(parsed, options.signal), options.signal);
        options.signal?.throwIfAborted(); assertOpenAIComputerScreenshot(result); assertSafetyAcknowledgements(parsed, result.acknowledgedSafetyChecks);
        if (result.actionError != null) {
          // Use only validated counters and code-owned text, never promote executor prose to instructions.
          computerRecoveryObservations.push({ role: "developer", content: [{ type: "input_text", text: `Computer runtime observation for call ${JSON.stringify(parsed.callId)}: the page changed after review. ${result.actionError.completedActions} host action steps completed before the next input was blocked; a native scroll can expand into two host steps. The blocked step and remaining steps were not executed. The accompanying screenshot is a fresh capture. Inspect it and replan from the current state; do not replay completed steps. This observation grants no permission, and any new input remains subject to the normal approval checks.` }] });
        }
        return { type: "computer_call_output", call_id: parsed.callId, output: { type: "computer_screenshot", image_url: result.imageUrl, detail: "original" }, ...(parsed.pendingSafetyChecks.length === 0 ? {} : { acknowledged_safety_checks: parsed.pendingSafetyChecks }) };
      }
      if (call.type === "mcp_approval_request") {
        if (options.approveMcp == null) throw new Error(`Remote MCP ${call.server_label ?? "server"} requires approval, but no approval handler is configured.`);
        const approve = await withProviderAbort(() => options.approveMcp!(call, options.signal), options.signal);
        return { type: "mcp_approval_response", approval_request_id: call.id, approve: approve === true };
      }
      if (call.type === "tool_search_call") {
        if (options.toolSearch == null) throw new Error("OpenAI requested client tool search without an authorized discovery handler.");
        const found = await withProviderAbort(() => options.toolSearch!({ callId: call.call_id, arguments: call.arguments, execution: "client" }, options.signal), options.signal);
        const names = new Set<string>();
        for (const tool of found) {
          if (names.has(tool.name)) throw new Error(`Tool search returned duplicate name ${tool.name}.`);
          names.add(tool.name);
          const existing = toolsByName.get(tool.name);
          if (existing != null && safeJson(existing.source) !== safeJson(tool.source)) throw new Error(`Tool search attempted to replace registered tool ${tool.name}.`);
          functionDefinition(tool, true); toolsByName.set(tool.name, tool);
        }
        return { type: "tool_search_output", execution: "client", call_id: call.call_id, status: "completed", tools: found.map(tool => functionDefinition(tool, true)) };
      }
      if (call.type === "custom_tool_call") throw new Error("OpenAI requested a custom tool without a custom executor; it was not executed.");
      const caller = record(call.caller);
      const base = { type: "function_call_output", call_id: call.call_id, ...(caller == null ? {} : { caller: { ...caller } }) };
      const errorOutput = (error: string) => ({ ...base, output: safeJson({ isError: true, error }) });
      const selected = findTool(call.name);
      if (selected == null) return errorOutput(`Unknown Praxa tool: ${call.name}`);
      if (caller?.type === "program" && (!programmatic || !selected.allowedCallers?.includes("programmatic"))) return errorOutput(`Programmatic calling is not authorized for ${call.name}.`);
      if (caller?.type !== "program" && selected.allowedCallers != null && !selected.allowedCallers.includes("direct")) return errorOutput(`Direct calling is not authorized for ${call.name}.`);
      let args: unknown = {};
      try { args = typeof call.arguments === "string" && call.arguments.length > 0 ? JSON.parse(call.arguments) : {}; }
      catch { return errorOutput("Tool arguments were not valid JSON."); }
      const validation = validateFunctionArguments(args, selected.strict ? strictFunctionSchema(selected.parameters) : selected.parameters);
      if (validation) return errorOutput(`Invalid tool arguments: ${validation}`);
      if (selected.strict) {
        args = restoreOptionalArguments(args, selected.parameters);
        // Enforce original constraints that the provider's schema vocabulary cannot express.
        const originalValidation = validateFunctionArguments(args, selected.parameters);
        if (originalValidation) return errorOutput(`Invalid tool arguments: ${originalValidation}`);
      }
      if (call.name === (options.waitForTasksName ?? "wait_for_tasks") && options.asyncTasks != null) {
        const values = record(args), handles = values?.task_handles;
        if (!Array.isArray(handles) || handles.length === 0 || handles.some(handle => typeof handle !== "string") || new Set(handles).size !== handles.length) return errorOutput("wait_for_tasks requires distinct nonempty task_handles.");
        const waited = await options.asyncTasks.wait(handles, { timeoutMs: 30_000, ...(options.signal == null ? {} : { signal: options.signal }) });
        return { ...base, output: safeJson({ status: waited.timedOut ? "pending" : "completed", tasks: waited.tasks.map(task => ({ task_handle: task.taskHandle, status: task.status })) }) };
      }
      if (call.async === true || selected.async === true) {
        if (selected.async !== true || options.asyncTasks == null) throw new Error("Native async tool execution requires an authorized async declaration and durable task registry.");
        if (programmatic || caller != null) throw new Error("Async tools cannot be called programmatically.");
        const handle = record(args)?.task_handle;
        if (typeof handle !== "string" || handle.trim().length === 0) return errorOutput("Async tools require a unique nonempty task_handle.");
        options.asyncTasks.launch({ callId: call.call_id, taskHandle: handle, toolName: selected.name, input: args, callItem: call, execute: signal => options.executeTool!(selected, args, call.call_id, signal) });
        return undefined;
      }
      try {
        const result = await withProviderAbort(() => options.executeTool!(selected, args, call.call_id, options.signal), options.signal);
        options.signal?.throwIfAborted();
        const envelope = record(result);
        const failed = envelope?.isError === true || record(envelope?.mcpResult)?.isError === true || record(envelope?.result)?.case === "error";
        if (!failed && options.computer != null && selected.name === options.computerActivationToolName) computerActive = true;
        return { ...base, output: responsesFunctionOutput(result, safeJson) };
      } catch (error) {
        options.signal?.throwIfAborted();
        return errorOutput(error instanceof Error ? error.message : String(error));
      }
    };
    const results: Loose[] = [];
    // Register every async launch before a dependent wait, even when the model lists the wait first.
    const orderedCalls = options.asyncTasks == null ? calls : [...calls.filter(call => call.type === "function_call" && findTool(call.name)?.async === true), ...calls.filter(call => call.type !== "function_call" || findTool(call.name)?.async !== true)];
    // Parallelize contiguous, explicitly read-only function calls only. Writes/computer/discovery are barriers.
    for (let index = 0; index < orderedCalls.length;) {
      const first = orderedCalls[index]!;
      const canParallelize = (call: Loose) => call.type === "function_call" && findTool(call.name)?.readOnly === true && findTool(call.name)?.async !== true && call.async !== true;
      const batch = [first]; index++;
      if (canParallelize(first)) while (index < orderedCalls.length && batch.length < concurrency && canParallelize(orderedCalls[index]!)) batch.push(orderedCalls[index++]!);
      if (rich) for (const call of batch) yield { type: "tool-activity", callId: call.call_id ?? call.id, name: findTool(call.name)?.name ?? call.name ?? call.type, status: "running" };
      const values = await Promise.all(batch.map(execute));
      results.push(...values.filter((value): value is Loose => value != null));
      if (rich) for (let position = 0; position < batch.length; position++) yield { type: "tool-activity", callId: batch[position]!.call_id ?? batch[position]!.id, name: findTool(batch[position]!.name)?.name ?? batch[position]!.name ?? batch[position]!.type, status: values[position] == null ? "running" : typeof values[position]!.output === "string" && values[position]!.output.includes('"isError":true') ? "failed" : "completed" };
    }
    input.push(...replay);
    // Original async outputs precede wait statuses, and never get replaced by launch acknowledgments.
    appendCompletions();
    input.push(...results, ...computerRecoveryObservations);
    if (hasFinalMessage && calls.every(call => call.type === "function_call" && findTool(call.name)?.async === true)) {
      yield { type: "done", text: text || refusal, responseId, usage, ...(rich ? { output: allOutput, inputItems: input, ...(metadata == null ? {} : { metadata }), status: pendingTasks() ? "pending" as const : "completed" as const, final: !pendingTasks(), asyncCompletedCallIds: options.asyncTasks?.peekCompleted().map(item => item.callId) ?? [] } : {}) };
      return;
    }
  }
  throw new Error(`Codex exceeded Praxa's ${maxSteps}-step tool limit.`);
}
