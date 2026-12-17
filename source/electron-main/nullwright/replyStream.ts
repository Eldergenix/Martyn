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
