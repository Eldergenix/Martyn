import { randomUUID } from "node:crypto";

export type SpaceConnectorRecord = Record<string, unknown>;
export interface SpaceConnectorActor {
  accountScope: string;
  agentId: string;
  assertCurrent(): void;
}
export interface SpaceConnectorToolRequest {
  providerIdentifier: string;
  name: string;
  toolName: string;
  args: SpaceConnectorRecord;
  toolCallId: string;
  agentId: string;
}
export interface SpaceConnectorServiceOptions {
  authorize(request: unknown): SpaceConnectorActor;
  listTools(actor: SpaceConnectorActor): Promise<unknown>;
  executeTool(actor: SpaceConnectorActor, request: SpaceConnectorToolRequest): Promise<unknown>;
}
export interface SpaceConnectorTool {
  name: string;
  providerIdentifier: string;
  toolName: string;
  inputSchema: SpaceConnectorRecord;
  description?: string;
}
export interface SpaceConnectorAction {
  tool: SpaceConnectorTool;
  slug: string;
  schema: SpaceConnectorRecord;
  meta: boolean;
}

export function spaceConnectorRecord(value: unknown): SpaceConnectorRecord | undefined {
  return value != null && typeof value === "object" && !Array.isArray(value) ? value as SpaceConnectorRecord : undefined;
}
function line(value: unknown, max = 500): string {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "";
}

export function spaceConnectorSchemaNode(raw: unknown, root: SpaceConnectorRecord, depth = 0): SpaceConnectorRecord | undefined {
  const node = spaceConnectorRecord(raw);
  if (!node || depth > 8) return;
  if (typeof node.$ref === "string") {
    if (!node.$ref.startsWith("#/")) return;
    let resolved: unknown = root;
    for (const segment of node.$ref.slice(2).split("/")) resolved = spaceConnectorRecord(resolved)?.[segment.replace(/~1/g, "/").replace(/~0/g, "~")];
    return spaceConnectorSchemaNode(resolved, root, depth + 1);
  }
  const union = node.anyOf ?? node.oneOf;
  if (Array.isArray(union)) {
    const values = union.filter(item => spaceConnectorRecord(item)?.type !== "null");
    return values.length === 1 ? spaceConnectorSchemaNode(values[0], root, depth + 1) : undefined;
  }
  return node;
}

/** Check the discovered action contract before forwarding host-constructed arguments. */
export function assertSpaceConnectorArguments(schema: SpaceConnectorRecord, args: SpaceConnectorRecord): void {
  const properties = spaceConnectorRecord(schema.properties);
  if (!properties || Array.isArray(schema.required) && !schema.required.every(key => typeof key === "string" && Object.hasOwn(args, key))) throw new Error("This connection requires fields the page cannot supply.");
  for (const [key, value] of Object.entries(args)) {
    const rule = spaceConnectorSchemaNode(properties[key], schema);
    if (!rule) throw new Error("This connection uses an unsupported action schema.");
    const types = Array.isArray(rule.type) ? rule.type : [rule.type];
    const kind = Array.isArray(value) ? "array" : value === null ? "null" : typeof value;
    if (rule.type != null && !types.includes(kind) && !(kind === "number" && Number.isInteger(value) && types.includes("integer"))) throw new Error("The page request does not match the connected action.");
    if (Array.isArray(rule.enum) && !rule.enum.includes(value)) throw new Error("This connection does not support the requested option.");
    if (typeof value === "string" && (typeof rule.maxLength === "number" && value.length > rule.maxLength || typeof rule.minLength === "number" && value.length < rule.minLength)) throw new Error("The page request is too long for this connection.");
    if (typeof value === "number" && (!Number.isFinite(value) || typeof rule.maximum === "number" && value > rule.maximum || typeof rule.minimum === "number" && value < rule.minimum)) throw new Error("The page request exceeds the connected action's limits.");
  }
}

/** Only unwrap confirmed JSON results. Connector instructions are not application data. */
export function unwrapSpaceConnectorResult(value: unknown): SpaceConnectorRecord {
  let current = value;
  for (let depth = 0; depth < 12; depth++) {
    const raw = spaceConnectorRecord(current);
    if (!raw) throw new Error("The connected app returned an invalid result.");
    const result = spaceConnectorRecord(raw.result);
    if (raw.isError === true || raw.successful === false || raw.success === false || raw.ok === false || raw.outcomeUnknown === true || raw.approval_required === true || raw.error != null && raw.error !== "" || result?.case === "error") {
      const detail = line(spaceConnectorRecord(result?.value)?.error ?? raw.error ?? raw.message, 360);
      throw new Error(detail || "The connected app could not complete this request. Check the connection and try again.");
    }
    if (result?.case === "success") { current = result.value; continue; }
    if (Array.isArray(raw.content)) {
      let parsed: unknown;
      for (const entry of raw.content) {
        const block = spaceConnectorRecord(entry), content = spaceConnectorRecord(block?.content);
        const text = block?.type === "text" ? block.text : content?.case === "text" ? spaceConnectorRecord(content.value)?.text : undefined;
        if (typeof text !== "string") continue;
        try { const candidate: unknown = JSON.parse(text); if (spaceConnectorRecord(candidate)) parsed = candidate; } catch { /* Not an action result. */ }
      }
      if (parsed == null) throw new Error("The connected app returned no readable data.");
      current = parsed; continue;
    }
    if (spaceConnectorRecord(raw.data)) { current = raw.data; continue; }
    if (result && result.case == null) { current = result; continue; }
    return raw;
  }
  throw new Error("The connected app returned an unsupported result envelope.");
}

export function parseSpaceConnectorTools(value: unknown): SpaceConnectorTool[] {
  if (!Array.isArray(value)) throw new Error("The connected-app directory is unavailable.");
  return value.flatMap(entry => {
    const tool = spaceConnectorRecord(entry), schema = spaceConnectorRecord(tool?.inputSchema);
    return typeof tool?.providerIdentifier === "string" && typeof tool.name === "string" && typeof tool.toolName === "string" && schema
      ? [{ name: tool.name, providerIdentifier: tool.providerIdentifier, toolName: tool.toolName, inputSchema: schema, description: line(tool.description, 32000) }] : [];
  });
}

export function spaceConnectorAccountLabel(tool: SpaceConnectorTool): string | undefined {
  const metadata = tool.description?.match(/^Connection metadata \(labels only\): (\{[^\n]*?\})\. /)?.[1];
  try { const label = metadata ? line(spaceConnectorRecord(JSON.parse(metadata))?.account, 160) : ""; if (label) return label; } catch { /* Metadata is display text only. */ }
  return;
}

/** Host-only helper. Each caller supplies a fixed allowlist; no generic executor is exposed to the renderer. */
export function createSpaceConnectorActions(options: SpaceConnectorServiceOptions, actor: SpaceConnectorActor, tools: readonly SpaceConnectorTool[]) {
  const invoke = async (tool: SpaceConnectorTool, args: SpaceConnectorRecord): Promise<unknown> => {
    actor.assertCurrent();
    const result = await options.executeTool(actor, { providerIdentifier: tool.providerIdentifier, name: tool.name, toolName: tool.toolName, args, toolCallId: `spaces:${randomUUID()}`, agentId: actor.agentId });
    actor.assertCurrent();
    return result;
  };
  return {
    async discover(providerIdentifier: string, allowedSlugs: readonly string[], query: string): Promise<SpaceConnectorAction> {
      actor.assertCurrent();
      const accountTools = tools.filter(tool => tool.providerIdentifier === providerIdentifier);
      if (!accountTools.length) throw new Error("This account is no longer connected. Refresh its connection.");
      const direct = allowedSlugs.map(slug => accountTools.find(tool => tool.toolName === slug)).find(Boolean);
      if (direct) return { tool: direct, slug: direct.toolName, schema: direct.inputSchema, meta: false };
      const search = accountTools.find(tool => tool.toolName === "COMPOSIO_SEARCH_TOOLS"), execute = accountTools.find(tool => tool.toolName === "COMPOSIO_EXECUTE_TOOL");
      if (!search || !execute) throw new Error("This connection does not expose a supported action for this page.");
      // These callers already own a fixed action allowlist. Resolve its exact
      // schemas before free-text search, which may reject an over-specific phrase.
      for (const requested of new Set([...allowedSlugs, query])) {
        const args = { query: requested };
        assertSpaceConnectorArguments(search.inputSchema, args);
        const data = unwrapSpaceConnectorResult(await invoke(search, args));
        const definitions = Array.isArray(data.tools) ? data.tools.map(spaceConnectorRecord) : [];
        const found = allowedSlugs.map(slug => definitions.find(item => item?.toolSlug === slug && spaceConnectorRecord(item.inputSchema))).find(Boolean);
        if (found) return { tool: execute, slug: String(found.toolSlug), schema: spaceConnectorRecord(found.inputSchema)!, meta: true };
      }
      throw new Error("No supported action is available for this account.");
    },
    async execute(action: SpaceConnectorAction, args: SpaceConnectorRecord): Promise<unknown> {
      assertSpaceConnectorArguments(action.schema, args);
      const callArgs = action.meta ? { toolSlug: action.slug, arguments: args } : args;
      if (action.meta) assertSpaceConnectorArguments(action.tool.inputSchema, callArgs);
      return invoke(action.tool, callArgs);
    },
  };
}
