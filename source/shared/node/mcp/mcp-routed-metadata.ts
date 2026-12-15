/** Preserve MCP protocol metadata at the JSON routed-provider boundary. The
 * historical protobuf contract remains intact; its content union only knows text
 * and images, so richer protocol blocks travel alongside it as mcpResult. */
type ObjectValue = Record<string, unknown>;
const record = (value: unknown): ObjectValue | undefined => value !== null && typeof value === "object" && !Array.isArray(value) ? value as ObjectValue : undefined;

export function mcpJsonValue(value: unknown): unknown {
  const object = record(value);
  return typeof object?.toJson === "function" ? (object.toJson as () => unknown)() : value;
}

export function mcpToolMetadata(value: unknown): ObjectValue {
  const tool = record(value) ?? {};
  return {
    ...(tool.outputSchema === undefined ? {} : { outputSchema: mcpJsonValue(tool.outputSchema) }),
    ...(tool.annotations === undefined ? {} : { annotations: mcpJsonValue(tool.annotations) }),
    ...(typeof tool.title === "string" ? { title: tool.title } : {}),
    ...(tool._meta === undefined ? {} : { _meta: mcpJsonValue(tool._meta) }),
    ...(tool.icons === undefined ? {} : { icons: mcpJsonValue(tool.icons) }),
  };
}

function protocolContent(raw: unknown): ObjectValue | undefined {
  const item = record(raw);
  if (!item) return;
  if (typeof item.type === "string") return item;
  const carrier = record(item.content);
  const payload = record(carrier?.value);
  if (carrier?.case === "text" && typeof payload?.text === "string") return { type: "text", ...payload };
  if (carrier?.case === "image" && payload?.data != null && typeof payload.mimeType === "string") {
    return { type: "image", ...payload, data: payload.data instanceof Uint8Array ? Buffer.from(payload.data).toString("base64") : payload.data };
  }
  return;
}

/** Accept direct MCP JSON, our lossless sidecar, or the existing proto envelope. */
export function routedMcpResult(value: unknown): ObjectValue {
  const root = record(value);
  const sidecar = record(root?.mcpResult);
  if (sidecar) return sidecar;
  if (Array.isArray(root?.content) && !root?.result) return root;
  const result = record(root?.result);
  const payload = record(result?.value);
  const content = Array.isArray(payload?.content) ? payload.content.flatMap(raw => {
    const item = protocolContent(raw);
    return item ? [item] : [];
  }) : [];
  const isError = result?.case !== "success" || payload?.isError === true;
  if (content.length === 0) content.push({ type: "text", text: typeof payload?.error === "string" ? payload.error : JSON.stringify(payload ?? value) ?? "No tool result." });
  return {
    content, isError,
    ...(payload?.structuredContent === undefined ? {} : { structuredContent: mcpJsonValue(payload.structuredContent) }),
    ...(payload?._meta === undefined ? {} : { _meta: mcpJsonValue(payload._meta) }),
    ...(payload?.artifacts === undefined ? {} : { artifacts: mcpJsonValue(payload.artifacts) }),
  };
}

export function routedMcpEnvelope(result: ObjectValue) {
  const content = (Array.isArray(result.content) ? result.content : []).map(raw => {
    const entry = record(raw);
    if (entry?.type === "image" && typeof entry.data === "string" && typeof entry.mimeType === "string") {
      return { content: { case: "image" as const, value: { data: entry.data, mimeType: entry.mimeType } } };
    }
    return { content: { case: "text" as const, value: { text: entry?.type === "text" && typeof entry.text === "string" ? entry.text : JSON.stringify(raw) ?? "" } } };
  });
  const fields = {
    content, isError: result.isError === true,
    ...(result.structuredContent === undefined ? {} : { structuredContent: result.structuredContent }),
  };
  return {
    result: result.isError === true
      ? { case: "error" as const, value: { ...fields, error: "The MCP tool reported an error." } }
      : { case: "success" as const, value: fields },
    mcpResult: result,
  };
}
