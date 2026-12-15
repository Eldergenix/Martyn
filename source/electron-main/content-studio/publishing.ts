import { createHash, randomUUID } from "node:crypto";
import type { StudioAsset, StudioConnection, StudioDraft } from "../../shared/content-studio.js";

type RecordValue = Record<string, unknown>;
export interface StudioRoutedTool {
  readonly name: string;
  readonly providerIdentifier: string;
  readonly toolName: string;
  readonly description?: string;
  readonly inputSchema: RecordValue;
}
export interface StudioToolRequest {
  providerIdentifier: string;
  toolName: string;
  name: string;
  args: RecordValue;
  toolCallId: string;
  agentId?: string;
}
export interface StudioPublisherDependencies {
  listTools(): Promise<readonly StudioRoutedTool[]>;
  executeTool(request: StudioToolRequest): Promise<unknown>;
}
export interface StudioPublisher {
  listConnections(): Promise<StudioConnection[]>;
  assertDraft(draft: StudioDraft, assets: readonly StudioAsset[]): Promise<void>;
  publish(input: {
    draft: StudioDraft;
    assets: readonly StudioAsset[];
    agentId: string | null;
    attemptId: string;
    assertCurrent(): void | Promise<void>;
  }): Promise<{ id: string; url: string | null } | { requestId: string }>;
  refreshPublication?(input: {
    draft: StudioDraft;
    assets: readonly StudioAsset[];
    agentId: string | null;
    attemptId: string;
    assertCurrent(): void | Promise<void>;
  }): Promise<{ id: string; url: string | null } | { pending: true }>;
  connectSocial?(input: { platform: "instagram" }): Promise<{ url: string }>;
}
/** An uncertain post must be reconciled by a person, never automatically retried. */
export class PublicationError extends Error {
  readonly outcomeUnknown: boolean;
  constructor(message: string, outcomeUnknown = false) {
    super(message);
    this.name = "PublicationError";
    this.outcomeUnknown = outcomeUnknown;
  }
}

const POST = "TWITTER_CREATION_OF_A_POST";
const UPLOAD = "TWITTER_UPLOAD_MEDIA";
const SEARCH = "COMPOSIO_SEARCH_TOOLS";
const EXECUTE = "COMPOSIO_EXECUTE_TOOL";
const IMAGE_UNAVAILABLE = "This X connection does not support image uploads from Studio. Save this draft with its images, or publish a text-only draft. The connected upload action requires a file upload bridge.";
const numericId = /^[0-9]{1,19}$/;
const xProvider = /^praxa:(?:twitter|x):[^:]+$/;

function record(value: unknown): RecordValue | undefined {
  return value != null && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : undefined;
}
function fail(message: string): never { throw new PublicationError(message); }
function publicImageUrl(raw: string): string {
  let url: URL;
  try { url = new URL(raw); } catch { return fail("The image needs a public HTTPS URL."); }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  const privateHost = host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
    host.endsWith(".internal") || !host.includes(".") || host.includes(":") ||
    /^(?:0|10|127|169\.254|192\.168|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(host);
  if (raw.length > 8192 || url.protocol !== "https:" || url.username || url.password || url.hash || privateHost ||
    (url.port && url.port !== "443")) return fail("The image needs a public HTTPS URL without credentials.");
  return url.href;
}

/** Accept nullable schemas, but never infer arguments from an ambiguous union. */
function schemaNode(raw: unknown, root: RecordValue, depth = 0): RecordValue | undefined {
  const node = record(raw);
  if (!node || depth > 8) return undefined;
  if (typeof node.$ref === "string") {
    if (!node.$ref.startsWith("#/")) return undefined;
    let resolved: unknown = root;
    for (const segment of node.$ref.slice(2).split("/")) {
      const key = segment.replace(/~1/g, "/").replace(/~0/g, "~");
      const parent = record(resolved);
      if (!parent || !Object.hasOwn(parent, key)) return undefined;
      resolved = parent[key];
    }
    return schemaNode(resolved, root, depth + 1);
  }
  const union = node.anyOf ?? node.oneOf;
  if (Array.isArray(union)) {
    const values = union.filter(item => record(item)?.type !== "null");
    return values.length === 1 ? schemaNode(values[0], root, depth + 1) : undefined;
  }
  return node;
}
function hasType(node: RecordValue | undefined, type: string): boolean {
  return node?.type === type || Array.isArray(node?.type) && node.type.includes(type) &&
    node.type.every(item => item === type || item === "null");
}
function property(schema: RecordValue, name: string): RecordValue | undefined {
  return schemaNode(record(schema.properties)?.[name], schema);
}
function requiredKeys(schema: RecordValue): string[] | undefined {
  if (schema.required === undefined) return [];
  return Array.isArray(schema.required) && schema.required.every(key => typeof key === "string") ? schema.required as string[] : undefined;
}
function supportedObject(schema: RecordValue, supplied: readonly string[]): boolean {
  const required = requiredKeys(schema);
  return hasType(schema, "object") && !!record(schema.properties) && !!required && required.every(key => supplied.includes(key));
}
function acceptsString(node: RecordValue | undefined, value: string): boolean {
  return hasType(node, "string") && (!Array.isArray(node?.enum) || node.enum.includes(value)) &&
    (typeof node?.maxLength !== "number" || value.length <= node.maxLength) &&
    (typeof node?.minLength !== "number" || value.length >= node.minLength);
}
function mediaField(schema: RecordValue): string | undefined {
  return ["media_media_ids", "media__media__ids"].find(key => {
    const node = property(schema, key);
    return hasType(node, "array") && hasType(schemaNode(node?.items, schema), "string");
  });
}
function postSupported(schema: RecordValue): boolean {
  return supportedObject(schema, ["text", ...(mediaField(schema) ? [mediaField(schema)!] : [])]) &&
    hasType(property(schema, "text"), "string");
}
function uploadField(schema: RecordValue): string | undefined {
  // Current Composio FileUploadable {name,mimetype,s3key} is deliberately not
  // converted to a fabricated s3key. Only an explicitly URL-capable schema fits.
  const key = ["media_url", "media"].find(name => {
    const node = property(schema, name);
    return hasType(node, "string") && (node?.format === "uri" || node?.format === "url");
  });
  if (!key || !supportedObject(schema, [key, "media_category"])) return undefined;
  const category = property(schema, "media_category");
  if (category && !acceptsString(category, "tweet_image")) return undefined;
  return key;
}
function validateArguments(schema: RecordValue, args: RecordValue): void {
  if (!supportedObject(schema, Object.keys(args))) fail("The connected X action needs fields Studio cannot supply.");
  for (const [key, value] of Object.entries(args)) {
    const node = property(schema, key);
    if (typeof value === "string" && !acceptsString(node, value)) fail("The draft does not match this connection's X action schema.");
    if (Array.isArray(value) && (!hasType(node, "array") ||
      (typeof node?.maxItems === "number" && value.length > node.maxItems) ||
      (typeof node?.minItems === "number" && value.length < node.minItems) ||
      value.some(item => typeof item !== "string" || !acceptsString(schemaNode(node?.items, schema), item)))) {
      fail("The selected images do not match this connection's X action schema.");
    }
  }
}

function knownNoDispatch(message: string): boolean {
  return ["The connector account is unavailable.", "This connector tool is unavailable or disabled.",
    "The connector tool identity does not match", "The Praxa connector could not be prepared",
    "Connector approval details were invalid", "This connector action requires user approval",
    "The user declined this connector action.", "The connector tool was disabled while approval was pending.",
    "Connector approval was not accepted.", "The connector still requires approval."].some(prefix => message.startsWith(prefix));
}
function unwrap(raw: unknown, posting: boolean): RecordValue {
  const outer = record(raw);
  if (!outer) throw new PublicationError("The X connector returned an invalid result.", posting);
  const result = record(outer.result);
  if (!result) return outer;
  if (result.case === "error") {
    const error = record(result.value)?.error;
    const message = typeof error === "string" ? error : "";
    throw new PublicationError(knownNoDispatch(message) ? message : "The X connector outcome could not be confirmed. Check X before trying again.", posting && !knownNoDispatch(message));
  }
  const content = record(result.value)?.content;
  if (result.case !== "success" || !Array.isArray(content) || content.length > 16) {
    throw new PublicationError("The X connector returned an invalid result.", posting);
  }
  const payloads: RecordValue[] = [];
  for (const block of content) {
    const wrapped = record(record(block)?.content);
    const text = wrapped?.case === "text" ? record(wrapped.value)?.text : undefined;
    if (typeof text !== "string" || text.length > 2 * 1024 * 1024) continue;
    try { const value = record(JSON.parse(text)); if (value) payloads.push(value); } catch { /* Native connector instruction text is not a result. */ }
  }
  if (payloads.length !== 1) throw new PublicationError("The X connector returned no unambiguous action result.", posting);
  return payloads[0]!;
}
function nestedData(payload: RecordValue): RecordValue[] {
  const chain = [payload];
  for (let index = 0; index < 4; index += 1) {
    const next = record(chain.at(-1)?.data);
    if (!next) break;
    chain.push(next);
  }
  return chain;
}
function actionData(raw: unknown, posting: boolean): RecordValue[] {
  const payload = unwrap(raw, posting), chain = nestedData(payload);
  const uncertain = chain.some(item => item.outcomeUnknown === true || item.outcome_unknown === true ||
    item.status === "outcome_unknown" || item.reconciliationRequired === true ||
    typeof item.error === "string" && /unknown|timeout|timed out|may have completed|could not be confirmed/i.test(item.error));
  if (uncertain) throw new PublicationError("The X action outcome could not be confirmed. Check X before trying again.", posting);
  if (chain.some(item => item.approval_required === true)) throw new PublicationError("This X action still needs approval in the desktop app.");
  if (chain.some(item => item.successful === false || item.ok === false || item.success === false ||
    item.error != null && item.error !== "" || Array.isArray(item.errors) && item.errors.length > 0)) {
    throw new PublicationError("X rejected the action. Review the connected account and draft before approving a new revision.");
  }
  if (payload.successful !== true) throw new PublicationError("The X connector did not confirm successful action execution.", posting);
  return chain.slice(1);
}
function resultId(raw: unknown, posting: boolean): string {
  const chain = actionData(raw, posting);
  if (!posting && chain.some(item => {
    const state = record(item.processing_info)?.state;
    return typeof state === "string" && state !== "succeeded";
  })) fail("X has not finished processing this image. The post was not sent.");
  for (const item of [...chain].reverse()) {
    const candidate = posting ? item.id : item.media_id_string ?? item.media_id ?? item.id;
    // Snowflakes must retain their exact decimal representation; never round a JS number.
    if (typeof candidate === "string" && numericId.test(candidate)) return candidate;
  }
  throw new PublicationError(posting ? "X returned no confirmed post ID. Check X before trying again." : "X returned no confirmed media ID. The post was not sent.", posting);
}

interface Action { slug: typeof POST | typeof UPLOAD; schema: RecordValue; routed: StudioRoutedTool; meta: boolean }
interface Capabilities { post: Action; upload?: Action }
function accountLabel(tool: StudioRoutedTool): string {
  const match = /^Connection metadata \(labels only\): (\{.*?\})\. /.exec(tool.description ?? "");
  if (match?.[1]) {
    try {
      const account = record(JSON.parse(match[1]))?.account;
      if (typeof account === "string" && account.trim()) return `X · ${account.replace(/[\r\n\t]/g, " ").slice(0, 100)}`;
    } catch { /* Labels never grant authority. */ }
  }
  return `X · ${tool.providerIdentifier.slice(-8)}`;
}
function selectAssets(draft: StudioDraft, assets: readonly StudioAsset[]): StudioAsset[] {
  if (!xProvider.test(draft.connectionId)) fail("Select a connected X account for this draft.");
  if (typeof draft.caption !== "string" || draft.caption.length > 25_000) fail("The draft caption is too long.");
  if (!Array.isArray(draft.assetIds) || draft.assetIds.length > 4 || new Set(draft.assetIds).size !== draft.assetIds.length) {
    fail("Choose up to four different images for an X post.");
  }
  if (!draft.caption.trim() && draft.assetIds.length === 0) fail("Add a caption or an image before approving this post.");
  return draft.assetIds.map(id => {
    const matching = assets.filter(asset => asset.id === id);
    const asset = matching.length === 1 ? matching[0] : undefined;
    if (!asset || asset.projectId !== draft.projectId) return fail("Every selected image must belong to this Studio project.");
    if (asset.kind !== "image") return fail("Studio publishing currently supports text and still images on X. Keep video and audio assets in your library.");
    publicImageUrl(asset.url);
    return asset;
  });
}

/** Keeps existing Praxa connector ownership, disabled-tool checks and native approval. */
export function createStudioPublisher(deps: StudioPublisherDependencies): StudioPublisher {
  const previews = new Map<string, { until: number; value: Promise<Capabilities | undefined> }>();
  async function invoke(tool: StudioRoutedTool, args: RecordValue, callId: string, agentId: string | null): Promise<unknown> {
    return deps.executeTool({ providerIdentifier: tool.providerIdentifier, name: tool.name, toolName: tool.toolName,
      args, toolCallId: callId, ...(agentId == null ? {} : { agentId }) });
  }
  async function discover(tools: readonly StudioRoutedTool[], provider: string): Promise<Capabilities | undefined> {
    const owned = tools.filter(tool => tool.providerIdentifier === provider);
    const actions = new Map<string, Action>();
    for (const tool of owned) {
      if (tool.toolName === POST || tool.toolName === UPLOAD) actions.set(tool.toolName, { slug: tool.toolName, schema: tool.inputSchema, routed: tool, meta: false });
    }
    const search = owned.find(tool => tool.toolName === SEARCH), execute = owned.find(tool => tool.toolName === EXECUTE);
    if (search && execute && supportedObject(search.inputSchema, ["query"]) && hasType(property(search.inputSchema, "query"), "string") &&
      supportedObject(execute.inputSchema, ["toolSlug", "arguments"]) && hasType(property(execute.inputSchema, "toolSlug"), "string") &&
      hasType(property(execute.inputSchema, "arguments"), "object")) {
      for (const query of ["create post", "upload media"]) {
        const payload = unwrap(await invoke(search, { query }, `studio:discover:${randomUUID()}`, null), false);
        if (!Array.isArray(payload.tools) || payload.tools.length > 100) fail("X action discovery did not return valid tool schemas.");
        for (const raw of payload.tools) {
          const item = record(raw), slug = item?.toolSlug, schema = record(item?.inputSchema);
          if ((slug === POST || slug === UPLOAD) && schema && !actions.has(slug)) actions.set(slug, { slug, schema, routed: execute, meta: true });
        }
      }
    }
    const post = actions.get(POST), upload = actions.get(UPLOAD);
    if (!post || !postSupported(post.schema)) return undefined;
    return { post, ...(upload && uploadField(upload.schema) && mediaField(post.schema) ? { upload } : {}) };
  }
  async function resolve(draft: StudioDraft, selected: readonly StudioAsset[]): Promise<Capabilities> {
    const tools = await deps.listTools();
    const capability = await discover(tools, draft.connectionId);
    if (!capability) return fail("This X account has no supported create-post action. Reconnect it in Settings.");
    if (selected.length && !capability.upload) return fail(IMAGE_UNAVAILABLE);
    const mediaKey = mediaField(capability.post.schema);
    validateArguments(capability.post.schema, { ...(draft.caption ? { text: draft.caption } : {}),
      ...(selected.length && mediaKey ? { [mediaKey]: selected.map(() => "1") } : {}) });
    return capability;
  }
  return {
    async listConnections() {
      const tools = await deps.listTools(), providers = [...new Set(tools.map(tool => tool.providerIdentifier).filter(id => xProvider.test(id)))];
      for (const provider of previews.keys()) if (!providers.includes(provider)) previews.delete(provider);
      const connections: StudioConnection[] = [];
      for (const provider of providers) {
        let preview = previews.get(provider);
        if (!preview || preview.until < Date.now()) {
          preview = { until: Date.now() + 30_000, value: discover(tools, provider) };
          previews.set(provider, preview);
        }
        let capability: Capabilities | undefined;
        try { capability = await preview.value; } catch (error) { previews.delete(provider); throw error; }
        const tool = tools.find(item => item.providerIdentifier === provider);
        if (capability && tool) connections.push({ id: provider, label: accountLabel(tool), platform: "x", supportsImages: !!capability.upload });
      }
      return connections;
    },
    async assertDraft(draft, assets) { await resolve(draft, selectAssets(draft, assets)); },
    async publish({ draft: sourceDraft, assets, agentId, attemptId, assertCurrent }) {
      const draft = structuredClone(sourceDraft), selected = structuredClone(selectAssets(draft, assets));
      if (!attemptId || attemptId.length > 200 || draft.status !== "publishing" || draft.approvedRevision !== draft.revision || draft.publication) {
        return fail("Publishing requires the exact approved draft revision and a new persisted attempt.");
      }
      if (draft.scheduledAt != null && draft.scheduledAt > Date.now()) return fail("This approved post is scheduled for later.");
      await assertCurrent();
      const capability = await resolve(draft, selected);
      await assertCurrent();
      const prefix = `studio:${createHash("sha256").update(`${draft.id}\0${attemptId}`).digest("hex").slice(0, 40)}`;
      const mediaIds: string[] = [];
      for (const [index, asset] of selected.entries()) {
        const action = capability.upload, field = action && uploadField(action.schema);
        if (!action || !field) return fail(IMAGE_UNAVAILABLE);
        const args = { [field]: publicImageUrl(asset.url), ...(property(action.schema, "media_category") ? { media_category: "tweet_image" } : {}) };
        validateArguments(action.schema, args);
        await assertCurrent();
        let result: unknown;
        try { result = await invoke(action.routed, action.meta ? { toolSlug: action.slug, arguments: args } : args, `${prefix}:image:${index}`, agentId); }
        catch { throw new PublicationError("The image upload could not be confirmed. The post was not sent."); }
        await assertCurrent();
        mediaIds.push(resultId(result, false));
      }
      const mediaKey = mediaField(capability.post.schema);
      const args = { ...(draft.caption ? { text: draft.caption } : {}), ...(mediaIds.length && mediaKey ? { [mediaKey]: mediaIds } : {}) };
      validateArguments(capability.post.schema, args);
      await assertCurrent();
      try {
        const action = capability.post;
        const result = await invoke(action.routed, action.meta ? { toolSlug: action.slug, arguments: args } : args, `${prefix}:post`, agentId);
        await assertCurrent();
        const id = resultId(result, true);
        return { id, url: `https://x.com/i/web/status/${id}` };
      } catch (error) {
        if (error instanceof PublicationError) throw error;
        throw new PublicationError("The post outcome could not be confirmed. Check X before trying again.", true);
      }
    },
  };
}
