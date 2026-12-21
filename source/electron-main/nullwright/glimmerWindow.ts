import { automaticExecuTorch, automaticGlimmer } from "../../shared/agentNight.js";
import { object } from "./models.js";

// The model window includes the templated prompt, reasoning and answer.
export const glimmerContext = 1_048_576;
export const glimmerOutput = 128_000;
export const glimmerRunTime = 24 * 60 * 60_000;

export function managedWindow(route: { id: string; transport?: typeof fetch }) {
  return !!route.transport && (route.id === automaticGlimmer || route.id === automaticExecuTorch);
}

// The last response includes the server's actual token counts. Only the
// observations added since that response still need an upper bound.
export function needsCompaction(usage: unknown, observations: object[]) {
  const { total_tokens, prompt_tokens, completion_tokens } = object(usage);
  const used = typeof total_tokens === "number" ? total_tokens :
    typeof prompt_tokens === "number" ? prompt_tokens + Number(completion_tokens ?? 0) : 0;
  return used + Buffer.byteLength(JSON.stringify(observations)) >= glimmerContext - glimmerOutput;
}

export class GlimmerContextFull extends Error {}

// A continuation belongs to the same step. Only a completed tool batch can
// leave this function for dispatch. Never replay a failed or cancelled stream.
export async function glimmerCompletion(messages: object[], signal: AbortSignal,
                                       send: (input: object[]) => Promise<Record<string, unknown>>,
                                       compact?: () => Promise<boolean>) {
  let answer = "", last: string | undefined, shrunk = false;
  let tail: object[] = [];
  for (;;) {
    signal.throwIfAborted();
    let result;
    try {
      result = await send(tail.length ? [...messages, ...tail] : messages);
    } catch (error) {
      // Only an explicit pre-generation context rejection is safe to retry.
      if (!(error instanceof GlimmerContextFull) || shrunk || !await compact?.()) throw error;
      shrunk = true;
      continue;
    }
    signal.throwIfAborted();
    const choice = object(Array.isArray(result.choices) ? result.choices[0] : undefined);
    const message = object(choice.message);
    const text = typeof message.content === "string" ? message.content : "";
    const calls = Array.isArray(message.tool_calls) ? message.tool_calls.length : message.tool_calls;
    if (choice.finish_reason !== "length") {
      if (answer && text && !calls) message.content = answer + text;
      return result;
    }
    if (calls || message.function_call)
      throw new Error("Glimmer stopped inside a tool call. No partial call was executed.");
    // A reasoning-only cutoff gets one chance to produce a public answer.
    // Repeating a chunk (including an empty one) is not forward progress.
    const chunk = text.trim() ? text : "";
    if (chunk === last)
      throw new Error("Glimmer reached the output limit without making progress.");
    last = chunk;
    answer += chunk;
    await compact?.();
    shrunk = true;
    // Preserve exact whitespace in the complete answer, but only feed back
    // a bounded suffix. Reasoning and incomplete tool data never enter it.
    tail = answer ? [
      { role: "assistant", content: answer.slice(-32_768) },
      { role: "user", content: "Continue the interrupted answer exactly where it ended. Do not repeat the preceding text or redo completed actions." },
    ] : [{ role: "user", content: "The previous generation reached its limit before answering. Use the recorded progress and give the answer directly." }];
  }
}
