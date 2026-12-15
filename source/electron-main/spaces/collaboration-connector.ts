import {
  assertSpaceConnectorArguments, createSpaceConnectorActions, spaceConnectorRecord as record,
  spaceConnectorSchemaNode, unwrapSpaceConnectorResult,
  type SpaceConnectorAction, type SpaceConnectorActor, type SpaceConnectorRecord,
  type SpaceConnectorServiceOptions, type SpaceConnectorTool,
} from "./connector-actions.js";

export const DRIVE_PROVIDER = /^praxa:(?:googledrive|google_drive|gdrive):[^:\s]{1,300}$/;
export const DOCS_PROVIDER = /^praxa:(?:googledocs|google_docs|gdocs):[^:\s]{1,300}$/;
export const DOCUMENT_MIME = "application/vnd.google-apps.document";
const ACTIONS = {
  read: ["docs", "GOOGLEDOCS_GET_DOCUMENT_BY_ID", "get document by id include tabs content"],
  metadata: ["docs", "GOOGLEDOCS_GET_DOCS_DRIVE_FILE_METADATA", "get docs drive file metadata capabilities app properties"],
  create: ["docs", "GOOGLEDOCS_CREATE_DRIVE_FILE", "create drive file app properties mime type"],
  search: ["docs", "GOOGLEDOCS_SEARCH_DOCUMENTS", "search documents drive query app properties"],
  // UPDATE_EXISTING_DOCUMENT does not expose writeControl. Never substitute it.
  update: ["docs", "GOOGLEDOCS_UPDATE_DOCUMENT_BATCH", "update document batch write control required revision id"],
  driveMetadata: ["drive", "GOOGLEDRIVE_GET_FILE_METADATA", "get file metadata capabilities"],
  permissions: ["drive", "GOOGLEDRIVE_LIST_PERMISSIONS", "list permissions"],
  invite: ["drive", "GOOGLEDRIVE_CREATE_PERMISSION", "create permission send notification email"],
  setRole: ["drive", "GOOGLEDRIVE_UPDATE_PERMISSION", "update permission role"],
  removeMember: ["drive", "GOOGLEDRIVE_DELETE_PERMISSION", "delete permission"],
  comments: ["drive", "GOOGLEDRIVE_LIST_COMMENTS", "list comments author"],
  addComment: ["drive", "GOOGLEDRIVE_CREATE_COMMENT", "create comment"],
  removeComment: ["drive", "GOOGLEDRIVE_DELETE_COMMENT", "delete comment"],
} as const;
export type CollaborationOperation = keyof typeof ACTIONS;
export type CollaborationFields = readonly (readonly [names: readonly string[], value: unknown, optional?: boolean])[];
export interface CollaborationConnection {
  readonly actor: SpaceConnectorActor;
  discover(operation: CollaborationOperation): Promise<SpaceConnectorAction>;
  execute(action: SpaceConnectorAction, fields: CollaborationFields): Promise<SpaceConnectorRecord>;
  call(operation: CollaborationOperation, fields: CollaborationFields): Promise<SpaceConnectorRecord>;
}

export function scalar(value: unknown, max = 2000): string {
  return typeof value === "string" && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value) ? value : "";
}
export function identifier(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,300}$/.test(value)) throw new Error("Google returned an invalid document identity.");
  return value;
}
export function documentUrl(id: string): string { return `https://docs.google.com/document/d/${encodeURIComponent(id)}/edit`; }
export function pageToken(raw: SpaceConnectorRecord): string | undefined {
  const token = raw.nextPageToken ?? raw.next_page_token;
  if (token == null || token === "") return;
  if (typeof token !== "string" || token.length > 8192) throw new Error("Google returned an invalid page token.");
  return token;
}

function assertNestedValue(raw: unknown, value: unknown, root: SpaceConnectorRecord, depth = 0): void {
  if (depth > 16) throw new Error("The connection action schema is too deeply nested.");
  const node = spaceConnectorSchemaNode(raw, root);
  if (!node) throw new Error("This connection uses an unsupported action schema.");
  const object = record(value);
  if (object) {
    const props = record(node.properties) ?? {};
    if (Array.isArray(node.required) && node.required.some(key => typeof key !== "string" || !Object.hasOwn(object, key))) throw new Error("The connection requires unsupported nested fields.");
    for (const [key, entry] of Object.entries(object)) {
      const rule = props[key] ?? node.additionalProperties;
      if (rule === true) continue;
      if (!record(rule)) throw new Error("The connection cannot preserve the required document write controls.");
      assertNestedValue(rule, entry, root, depth + 1);
    }
  } else if (Array.isArray(value)) {
    if (typeof node.maxItems === "number" && value.length > node.maxItems) throw new Error("The request exceeds this connection's batch limit.");
    if (node.items) for (const entry of value) assertNestedValue(node.items, entry, root, depth + 1);
  }
  const type = Array.isArray(value) ? "array" : value === null ? "null" : typeof value;
  const allowed = Array.isArray(node.type) ? node.type : [node.type];
  if (node.type && !allowed.includes(type) && !(type === "number" && Number.isInteger(value) && allowed.includes("integer"))) throw new Error("The connection does not support this field type.");
  if (Array.isArray(node.enum) && !node.enum.includes(value)) throw new Error("The connection does not support this field value.");
}

export function collaborationArguments(action: SpaceConnectorAction, fields: CollaborationFields): SpaceConnectorRecord {
  const props = record(action.schema.properties) ?? {}, args: SpaceConnectorRecord = {};
  for (const [names, value, optional] of fields) {
    const key = names.find(name => Object.hasOwn(props, name));
    if (!key) { if (optional) continue; throw new Error(`This connection cannot supply the required ${names[0]} field.`); }
    args[key] = value;
    assertNestedValue(props[key], value, action.schema);
  }
  assertSpaceConnectorArguments(action.schema, args);
  return args;
}

export function requireRevisionControl(action: SpaceConnectorAction): void {
  const props = record(action.schema.properties) ?? {};
  const control = spaceConnectorSchemaNode(props.write_control ?? props.writeControl, action.schema);
  const requiredRevision = spaceConnectorSchemaNode(record(control?.properties)?.requiredRevisionId, action.schema);
  if (requiredRevision?.type !== "string") throw new Error("This Google Docs connection cannot save with a required revision. Open Google Docs to edit safely.");
}

export function createCollaborationConnection(options: SpaceConnectorServiceOptions, actor: SpaceConnectorActor,
  tools: SpaceConnectorTool[], pair: readonly [string, string]): CollaborationConnection {
  const actions = createSpaceConnectorActions(options, actor, tools), cache = new Map<CollaborationOperation, Promise<SpaceConnectorAction>>();
  const discover = (operation: CollaborationOperation) => {
    let pending = cache.get(operation);
    if (!pending) {
      const [provider, slug, query] = ACTIONS[operation];
      pending = actions.discover(pair[provider === "drive" ? 0 : 1], [slug], query);
      cache.set(operation, pending);
    }
    return pending;
  };
  const execute = async (action: SpaceConnectorAction, fields: CollaborationFields) =>
    unwrapSpaceConnectorResult(await actions.execute(action, collaborationArguments(action, fields)));
  return { actor, discover, execute, call: async (operation, fields) => execute(await discover(operation), fields) };
}
