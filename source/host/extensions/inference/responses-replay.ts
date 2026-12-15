type Item = Record<string, any>;
const record = (value: unknown): Item | undefined => value != null && typeof value === "object" && !Array.isArray(value) ? value as Item : undefined;

/** Output-only response envelope fields must not leak into input item schemas. */
const replayFields: Record<string, readonly string[]> = {
  message: ["id", "type", "role", "content", "status", "phase"],
  reasoning: ["id", "type", "summary", "content", "encrypted_content", "status"],
  function_call: ["id", "type", "call_id", "name", "arguments", "status", "namespace", "caller", "async"],
  custom_tool_call: ["id", "type", "call_id", "name", "input", "status", "caller", "async"],
  computer_call: ["id", "type", "call_id", "action", "actions", "pending_safety_checks", "status"],
  tool_search_call: ["id", "type", "call_id", "execution", "arguments", "status"],
  tool_search_output: ["id", "type", "call_id", "execution", "tools", "status"],
  program: ["id", "type", "call_id", "code", "fingerprint", "status"],
  program_output: ["id", "type", "call_id", "result", "status"],
  mcp_list_tools: ["id", "type", "server_label", "tools", "error"],
  mcp_call: ["id", "type", "approval_request_id", "name", "arguments", "server_label", "output", "error", "status", "caller"],
  mcp_approval_request: ["id", "type", "name", "arguments", "server_label"],
  web_search_call: ["id", "type", "action", "status"],
  file_search_call: ["id", "type", "queries", "results", "status"],
  code_interpreter_call: ["id", "type", "code", "container_id", "outputs", "status"],
  image_generation_call: ["id", "type", "result", "status", "revised_prompt", "background", "output_format", "quality", "size"],
};

/** Keep encrypted reasoning, opaque program fingerprints, caller routing and citation annotations.
 * Unknown replayable hosted items are retained: their own API schema remains authoritative. */
export function toResponsesInputItems(output: readonly unknown[]): Item[] {
  return output.flatMap(value => {
    const item = record(value);
    if (item == null || typeof item.type !== "string") return [];
    const fields = replayFields[item.type];
    const normalized = fields == null ? { ...item } : Object.fromEntries(fields.filter(key => item[key] !== undefined && item[key] !== null).map(key => [key, item[key]]));
    if (item.type === "message" && Array.isArray(item.content)) normalized.content = item.content.map((part: unknown) => {
      const content = record(part);
      if (content?.type === "output_text") return { type: "output_text", text: content.text ?? "", annotations: content.annotations ?? [] };
      if (content?.type === "refusal") return { type: "refusal", refusal: content.refusal ?? "" };
      return part;
    });
    return [normalized];
  });
}

/** MCP media is a native tool output, while structured data stays available as JSON text. */
export function responsesFunctionOutput(value: unknown, encode: (value: unknown) => string): string | Item[] {
  const envelope = record(value);
  const mcp = record(envelope?.mcpResult) ?? (Array.isArray(envelope?.content) ? envelope : undefined);
  if (mcp == null) return typeof value === "string" ? value : encode(value);
  const content: Item[] = [];
  for (const block of Array.isArray(mcp.content) ? mcp.content : []) {
    const item = record(block);
    if (item?.type === "text" && typeof item.text === "string") content.push({ type: "input_text", text: item.text });
    else if (item?.type === "image" && typeof item.data === "string" && /^image\/(png|jpeg|webp|gif)$/.test(item.mimeType)) content.push({ type: "input_image", image_url: `data:${item.mimeType};base64,${item.data}` });
    else if (item != null) content.push({ type: "input_text", text: encode(item) });
  }
  if (mcp.structuredContent != null) content.push({ type: "input_text", text: encode({ structuredContent: mcp.structuredContent }) });
  if (mcp.isError === true) content.unshift({ type: "input_text", text: encode({ isError: true }) });
  return content.length === 0 ? encode(value) : content;
}
