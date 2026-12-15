type Item = Record<string, any>;

function record(value: unknown): Item | null {
  return value != null && typeof value === "object" && !Array.isArray(value) ? value as Item : null;
}

function mediaUrl(value: unknown, mimeType?: string): string {
  if (value instanceof URL) value = value.href;
  if (value instanceof Uint8Array) return `data:${mimeType ?? "image/png"};base64,${Buffer.from(value).toString("base64")}`;
  if (typeof value === "string" && /^(?:https?:\/\/|data:image\/(?:png|jpeg|webp|gif);base64,)/i.test(value)) return value;
  throw new Error("The selected image does not contain a usable image URL or image bytes.");
}

/** Convert actual content blocks rather than turning images and tool history into JSON prose. */
export function providerMessagesToResponsesInput(messages: readonly { role: string; content: string | readonly unknown[] }[]): Item[] {
  return messages.flatMap(message => {
    const role = ["system", "developer", "assistant", "user"].includes(message.role) ? message.role : "user";
    if (typeof message.content === "string") return [{ role, content: message.content }];
    const items: Item[] = [];
    let content: Item[] = [];
    const flush = () => {
      if (content.length) { items.push({ role, content }); content = []; }
    };
    for (const value of message.content) {
      const part = record(value);
      if (part == null) throw new Error("A conversation content block is invalid.");
      if (part.type === "text" || part.type === "input_text" || part.type === "output_text") {
        if (typeof part.text !== "string") throw new Error("A conversation text block is invalid.");
        content.push({ type: "input_text", text: part.text });
      } else if (part.type === "image" || part.type === "input_image") {
        content.push({ type: "input_image", image_url: mediaUrl(part.image_url ?? part.image, part.mimeType), ...(part.detail === "low" || part.detail === "high" || part.detail === "original" || part.detail === "auto" ? { detail: part.detail } : {}) });
      } else if (part.type === "file" || part.type === "input_file") {
        if (typeof part.file_id === "string") content.push({ type: "input_file", file_id: part.file_id });
        else if (typeof part.file_url === "string" && /^https?:\/\//i.test(part.file_url)) content.push({ type: "input_file", file_url: part.file_url });
        else {
          const data = part.file_data ?? part.data;
          const fileData = data instanceof Uint8Array ? `data:${part.mimeType ?? "application/octet-stream"};base64,${Buffer.from(data).toString("base64")}` : data;
          if (typeof fileData !== "string" || !fileData.startsWith("data:")) throw new Error("The selected file does not contain usable file data.");
          content.push({ type: "input_file", filename: typeof part.filename === "string" ? part.filename : "attachment", file_data: fileData });
        }
      } else if (part.type === "tool-call" || part.type === "function_call") {
        flush();
        const callId = part.call_id ?? part.toolCallId, name = part.name ?? part.toolName;
        if (typeof callId !== "string" || typeof name !== "string") throw new Error("A saved tool call is missing its identity.");
        items.push({ type: "function_call", call_id: callId, name, arguments: typeof part.arguments === "string" ? part.arguments : JSON.stringify(part.args ?? {}), ...(part.caller == null ? {} : { caller: part.caller }) });
      } else if (part.type === "tool-result" || part.type === "function_call_output") {
        flush();
        const callId = part.call_id ?? part.toolCallId;
        if (typeof callId !== "string") throw new Error("A saved tool result is missing its call identity.");
        const result = part.output ?? part.result;
        items.push({ type: "function_call_output", call_id: callId, output: typeof result === "string" || Array.isArray(result) ? result : JSON.stringify(result ?? null), ...(part.caller == null ? {} : { caller: part.caller }) });
      } else if (part.type === "reasoning" && typeof part.encrypted_content === "string") {
        flush(); items.push({ ...part });
      } else {
        throw new Error(`Unsupported conversation content: ${String(part.type ?? "unknown")}.`);
      }
    }
    flush();
    return items;
  });
}
