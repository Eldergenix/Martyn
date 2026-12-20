import type { ChatActivity } from "./chatActivity.js";

// Only public assistant text reaches the preview. Report thinking as a state,
// never its contents, signatures, tool arguments or provider diagnostics.
export function claudeStream(emit: ((text: string) => void) | undefined, onEstimate?: (usd: number) => void,
                             activity?: ChatActivity) {
  let result: string | undefined;
  let thinking = false;
  function setThinking(active: boolean) {
    if (active === thinking) return;
    thinking = active;
    activity?.thinking(active);
  }
  return {
    line(line: string) {
      let data;
      try { data = JSON.parse(line); } catch { return; }
      // Martyn observes sub-agents through their own CLI runs and MCP calls.
      if (data?.parent_tool_use_id != null) return;
      const event = data?.event;
      if (data?.type === "stream_event") {
        if (event?.type === "content_block_start") {
          const kind = event.content_block?.type;
          setThinking(kind === "thinking" || kind === "redacted_thinking");
        } else if (event?.type === "content_block_delta") {
          if (event.delta?.type === "thinking_delta") setThinking(true);
          if (event.delta?.type === "text_delta" && typeof event.delta.text === "string") {
            setThinking(false);
            emit?.(event.delta.text);
          }
        } else if (event?.type === "content_block_stop" || event?.type === "message_stop") setThinking(false);
      }
      if (data?.type === "result") {
        setThinking(false);
        result = !data.is_error && data.subtype === "success" && typeof data.result === "string"
          ? data.result.trim() : undefined;
        if (typeof data.total_cost_usd === "number" && Number.isFinite(data.total_cost_usd) && data.total_cost_usd >= 0)
          onEstimate?.(data.total_cost_usd);
      }
    },
    final() { setThinking(false); return result; },
  };
}

type StreamCall = { id: string; type: "function"; function: { name: string; arguments: string } };

export async function readReply(response: Response, emit: (text: string) => void, onUsage?: (usage: unknown) => void,
                                events?: { thinking(active: boolean): void; calls?(calls: StreamCall[]): void; progress?(): void }) {
  const fail = () => new Error("The reply stream ended without a complete answer.");
  if (!response.body) throw fail();
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let content = "", pending = "", size = 0;
  let finished: "stop" | "tool_calls" | undefined;
  let thinking = false;
  function think(active: boolean) {
    if (thinking === active) return;
    thinking = active;
    events?.thinking(active);
  }
  // Parallel calls can interleave. Keep their arguments private and hand them to
  // the existing tool loop only after a complete, unambiguous tool_calls finish.
  const calls = new Map<number, StreamCall>();
  function finish() {
    if (calls.size || finished === "tool_calls") {
      if (!events?.calls || finished !== "tool_calls" || !calls.size) throw fail();
      const ordered = Array.from({ length: calls.size }, (_, i) => calls.get(i)!);
      if (ordered.some(call => !call?.id || call.id.length > 200 || !call.function.name) ||
          new Set(ordered.map(call => call.id)).size !== calls.size) throw fail();
      events.calls(ordered);
    } else if (!content.trim()) throw fail();
    return content.trim();
  }
  const lines: string[] = [];
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 8 * 1024 * 1024) throw fail();
      // Scan only new bytes, joining a partial line once its newline arrives.
      const chunks = value.split("\n");
      const tail = chunks.pop()!;
      for (const chunk of chunks) {
        const line = (pending + chunk).replace(/\r$/, "");
        pending = "";
        if (line) { lines.push(line); continue; }
        const payload = lines.filter(s => s.startsWith("data:")).map(s => s.slice(5).trim()).join("\n");
        lines.length = 0;
        if (!payload) continue;
        if (payload === "[DONE]") return finish();
        let event;
        try { event = JSON.parse(payload); } catch { throw fail(); }
        const choice = event?.choices?.[0];
        if (event?.usage) onUsage?.(event.usage);
        const reason = choice?.finish_reason, delta = choice?.delta;
        if (event?.error || choice?.error || (reason && reason !== "stop" && reason !== "tool_calls")) throw fail();
        const text = delta?.content, fragments = delta?.tool_calls;
        const reasoning = delta?.reasoning || delta?.reasoning_content || delta?.reasoning_details?.length;
        // Empty keepalives cannot extend a stalled model turn.
        if (text || fragments?.length || reasoning || reason) events?.progress?.();
        if (finished && (text || fragments?.length || (reason && reason !== finished))) throw fail();
        if (!finished && reasoning) think(true);
        if (text || fragments?.length || reason) think(false);
        if (fragments != null) {
          if (!Array.isArray(fragments) || (fragments.length && !events?.calls)) throw fail();
          for (const part of fragments) {
            const index = part?.index;
            if (!Number.isSafeInteger(index) || index < 0 || (part.type != null && part.type !== "function")) throw fail();
            const call: StreamCall = calls.get(index) ?? { id: "", type: "function", function: { name: "", arguments: "" } };
            const id = part.id, name = part.function?.name, args = part.function?.arguments;
            if (id != null && (typeof id !== "string" || (call.id && call.id !== id))) throw fail();
            if (name != null && (typeof name !== "string" || (call.function.name && call.function.name !== name))) throw fail();
            if (args != null && typeof args !== "string") throw fail();
            call.id ||= id ?? "";
            call.function.name ||= name ?? "";
            call.function.arguments += args ?? "";
            calls.set(index, call);
          }
        }
        if (typeof text === "string" && text) {
          content += text;
          emit(text);
        }
        if (reason) finished = reason;
      }
      pending += tail;
    }
    if (!finished || pending.trim() || lines.some(line => line.trim())) throw fail();
    return finish();
  } finally {
    think(false);
    await reader.cancel().catch(() => undefined);
  }
}

/**
 * Reads one streamed step of the tool loop: text and reasoning are passed on as they arrive, and tool calls are
 * assembled from their pieces. Returns the step in the shape of a non-streamed reply, so the loop treats both alike.
 */
export async function readStep(response: Response, on: { text?: (delta: string) => void; thinking?: (delta: string) => void },
                               onUsage?: (usage: unknown) => void): Promise<Record<string, unknown>> {
  const fail = () => new Error("The reply stream ended without a complete step.");
  if (!response.body) throw fail();
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let content = "", reasoning = "", pending = "", size = 0, finish: string | undefined, usage: unknown;
  const calls: { id: string; name: string; arguments: string }[] = [];
  const lines: string[] = [];
  const event = (payload: string) => {
    let data;
    try { data = JSON.parse(payload); } catch { throw fail(); }
    if (data?.usage) { usage = data.usage; onUsage?.(data.usage); }
    const choice = data?.choices?.[0];
    if (data?.error || choice?.error) throw fail();
    const delta = choice?.delta ?? {};
    const thought = typeof delta.reasoning === "string" ? delta.reasoning : typeof delta.reasoning_content === "string" ? delta.reasoning_content : "";
    if (thought) { reasoning += thought; on.thinking?.(thought); }
    if (typeof delta.content === "string" && delta.content) { content += delta.content; on.text?.(delta.content); }
    if (Array.isArray(delta.tool_calls)) for (const part of delta.tool_calls) {
      const index = Number.isInteger(part?.index) ? part.index : calls.length;
      if (index < 0 || index > 64) throw fail();
      const call = calls[index] ??= { id: "", name: "", arguments: "" };
      if (typeof part?.id === "string") call.id = part.id;
      if (typeof part?.function?.name === "string") call.name += part.function.name;
      if (typeof part?.function?.arguments === "string") call.arguments += part.function.arguments;
    }
    if (typeof choice?.finish_reason === "string") finish = choice.finish_reason;
  };
  const result = () => ({
    choices: [{ finish_reason: finish, message: { role: "assistant", content: content || null,
      ...(reasoning && { reasoning }),
      ...(calls.length && { tool_calls: calls.filter(Boolean).map(call => ({ id: call.id, type: "function",
        function: { name: call.name, arguments: call.arguments || "{}" } })) }) } }],
    usage,
  });
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 8 * 1024 * 1024) throw fail();
      const chunks = value.split("\n");
      const tail = chunks.pop()!;
      for (const chunk of chunks) {
        const line = (pending + chunk).replace(/\r$/, "");
        pending = "";
        if (line) { lines.push(line); continue; }
        const payload = lines.filter(s => s.startsWith("data:")).map(s => s.slice(5).trim()).join("\n");
        lines.length = 0;
        if (!payload) continue;
        if (payload === "[DONE]") {
          if (!finish) throw fail();
          return result();
        }
        event(payload);
      }
      pending += tail;
    }
    // A stream may end without [DONE] once its last event, with a finish reason, has arrived.
    const last = (pending + "\n" + lines.join("\n")).split("\n").filter(s => s.startsWith("data:")).map(s => s.slice(5).trim()).join("\n");
    if (last && last !== "[DONE]") event(last);
    if (!finish) throw fail();
    return result();
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
