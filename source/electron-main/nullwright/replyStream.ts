// Deliberately accept only public assistant text. Tool inputs, thinking,
// diagnostics and provider control messages must never reach the transcript.
export function claudeStream(emit: (text: string) => void, onEstimate?: (usd: number) => void) {
  let result: string | undefined;
  return {
    line(line: string) {
      let data;
      try { data = JSON.parse(line); } catch { return; }
      const event = data?.event;
      if (data?.type === "stream_event" && event?.type === "content_block_delta" &&
          event.delta?.type === "text_delta" && typeof event.delta.text === "string")
        emit(event.delta.text);
      if (data?.type === "result") {
        result = !data.is_error && data.subtype === "success" && typeof data.result === "string"
          ? data.result.trim() : undefined;
        if (typeof data.total_cost_usd === "number" && Number.isFinite(data.total_cost_usd) && data.total_cost_usd >= 0)
          onEstimate?.(data.total_cost_usd);
      }
    },
    final: () => result,
  };
}

export async function readReply(response: Response, emit: (text: string) => void, onUsage?: (usage: unknown) => void) {
  const fail = () => new Error("The reply stream ended without a complete answer.");
  if (!response.body) throw fail();
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let content = "", pending = "", size = 0;
  let finished = false;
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
        if (payload === "[DONE]") {
          if (!content.trim()) throw fail();
          return content.trim();
        }
        let event;
        try { event = JSON.parse(payload); } catch { throw fail(); }
        const choice = event?.choices?.[0];
        if (event?.usage) onUsage?.(event.usage);
        if (event?.error || choice?.error || (choice?.finish_reason && choice.finish_reason !== "stop")) throw fail();
        const text = choice?.delta?.content;
        if (typeof text === "string" && text) {
          if (finished) throw fail();
          content += text;
          emit(text);
        }
        if (choice?.finish_reason === "stop") finished = true;
      }
      pending += tail;
    }
    if (!finished || !content.trim() || pending.trim() || lines.some(line => line.trim())) throw fail();
    return content.trim();
  } finally {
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
