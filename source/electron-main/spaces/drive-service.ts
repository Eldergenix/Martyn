import type { SpaceDriveAccount, SpaceDriveFile, SpaceDrivePage, SpaceDriveQuery } from "../../shared/spaces-drive.js";
import {
  createSpaceConnectorActions,
  parseSpaceConnectorTools,
  spaceConnectorAccountLabel,
  spaceConnectorRecord as record,
  spaceConnectorSchemaNode,
  unwrapSpaceConnectorResult,
  type SpaceConnectorActor,
  type SpaceConnectorRecord,
  type SpaceConnectorServiceOptions,
} from "./connector-actions.js";

export interface SpaceDriveServiceOptions extends SpaceConnectorServiceOptions {
  /** Account-owned tool metadata only, used to distinguish missing agent grants from missing OAuth. */
  listConnectedTools?(actor: SpaceConnectorActor): Promise<unknown>;
}
const DRIVE_PROVIDER = /^praxa:(?:googledrive|google_drive|gdrive):[^:]+$/;
// Discovery cannot authorize a renderer-selected action. These actions only list file metadata.
const READ_ACTIONS = ["GOOGLEDRIVE_FIND_FILE", "GOOGLEDRIVE_LIST_FILES"] as const;
const FOLDER_MIME = "application/vnd.google-apps.folder";
const PAGE_SIZE = 50;
function line(value: unknown, max = 500): string { return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : ""; }
function textDate(value: unknown): string | undefined { return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : undefined; }
function driveLiteral(value: string): string { return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'"); }

/** Keep folder searches scoped to that folder; user text can never add Drive query clauses. */
export function spaceDriveListQuery(request: SpaceDriveQuery): string {
  const clauses = ["trashed = false"];
  if (request.folderId) clauses.push(`'${driveLiteral(request.folderId)}' in parents`);
  else if (request.tab === "my-drive") clauses.push("'root' in parents");
  else if (request.tab === "shared") clauses.push("sharedWithMe = true");
  if (request.search?.trim()) clauses.push(`name contains '${driveLiteral(request.search.trim())}'`);
  if (request.kind === "folders") clauses.push(`mimeType = '${FOLDER_MIME}'`);
  else if (request.kind === "documents") clauses.push("mimeType = 'application/vnd.google-apps.document'");
  else if (request.kind === "images") clauses.push("mimeType contains 'image/'");
  else if (request.kind === "pdf") clauses.push("mimeType = 'application/pdf'");
  return clauses.join(" and ");
}

function driveFileUrl(value: unknown, id: string, folder: boolean): string {
  if (typeof value === "string" && value.length <= 8192) {
    try {
      const url = new URL(value);
      if (url.protocol === "https:" && !url.username && !url.password && !url.port && ["drive.google.com", "docs.google.com", "sheets.google.com", "slides.google.com"].includes(url.hostname)) return url.href;
    } catch { /* Use a canonical Drive URL for the verified file ID. */ }
  }
  return folder ? `https://drive.google.com/drive/folders/${encodeURIComponent(id)}` : `https://drive.google.com/file/d/${encodeURIComponent(id)}/view`;
}
export function parseSpaceDrivePage(value: unknown): SpaceDrivePage {
  let raw = unwrapSpaceConnectorResult(value);
  if (record(raw.files)) raw = unwrapSpaceConnectorResult(raw.files);
  const candidates = raw.files ?? raw.items;
  if (!Array.isArray(candidates) || candidates.length > 1000) throw new Error("Google Drive returned no bounded list of files.");
  const files: SpaceDriveFile[] = [];
  for (const candidate of candidates) {
    const item = record(candidate), id = item?.id, name = line(item?.name ?? item?.title, 2000), mimeType = line(item?.mimeType ?? item?.mime_type);
    if (!item || typeof id !== "string" || !/^[A-Za-z0-9_-]{1,300}$/.test(id) || !name || !mimeType || item.trashed === true) continue;
    const folder = mimeType === FOLDER_MIME, size = Number(item.size ?? item.fileSize);
    files.push({ id, name, mimeType, folder, url: driveFileUrl(item.webViewLink ?? item.alternateLink, id, folder),
      modifiedAt: textDate(item.modifiedTime ?? item.modifiedDate), viewedAt: textDate(item.viewedByMeTime ?? item.lastViewedByMeDate),
      ...(Number.isSafeInteger(size) && size >= 0 ? { size } : {}),
    });
  }
  if (candidates.length > 0 && files.length === 0) throw new Error("Google Drive did not return the file metadata this view needs.");
  const token = raw.nextPageToken ?? raw.next_page_token;
  if (token != null && (typeof token !== "string" || token.length > 8192)) throw new Error("Google Drive returned an invalid page token.");
  const nextPageToken = typeof token === "string" && token.length > 0 ? token : undefined;
  return { files, ...(nextPageToken ? { nextPageToken } : {}), incomplete: raw.incompleteSearch === true || files.length < candidates.length };
}

function queryFrom(value: unknown): SpaceDriveQuery {
  const query = record(value);
  const fields = ["tab", "folderId", "search", "pageToken", "sort", "descending", "kind"];
  if (!query || Object.keys(query).some(key => !fields.includes(key)) || typeof query.tab !== "string" || !["recent", "my-drive", "shared"].includes(query.tab)) throw new Error("Choose a supported Google Drive view.");
  if (query.folderId !== undefined && (typeof query.folderId !== "string" || !/^[A-Za-z0-9_-]{1,300}$/.test(query.folderId))) throw new Error("Choose a valid Google Drive folder.");
  if (query.search !== undefined && (typeof query.search !== "string" || query.search.length > 500 || query.search.includes("\0"))) throw new Error("Enter a Drive search with 500 characters or fewer.");
  if (query.pageToken !== undefined && (typeof query.pageToken !== "string" || query.pageToken.length > 8192)) throw new Error("The Drive page token is invalid. Refresh the file list.");
  if (query.sort !== undefined && (typeof query.sort !== "string" || !["name", "modified", "recent"].includes(query.sort))) throw new Error("Choose a supported Drive sort order.");
  if (query.descending !== undefined && typeof query.descending !== "boolean") throw new Error("Choose a supported Drive sort direction.");
  if (query.kind !== undefined && (typeof query.kind !== "string" || !["all", "folders", "documents", "images", "pdf"].includes(query.kind))) throw new Error("Choose a supported Drive file type.");
  return query as unknown as SpaceDriveQuery;
}

function authorizeRequest(options: SpaceDriveServiceOptions, request: unknown, list: boolean): { actor: SpaceConnectorActor; value: SpaceConnectorRecord } {
  const actor = options.authorize(request);
  actor.assertCurrent();
  const value = record(request), keys = list ? ["accountScope", "agentId", "accountId", "query"] : ["accountScope", "agentId"];
  if (!value || Object.keys(value).some(key => !keys.includes(key)) || value.accountScope !== actor.accountScope || value.agentId !== actor.agentId) throw new Error("An account-scoped Drive request is required.");
  return { actor, value };
}

/** Narrow desktop API: return connected Drive accounts or a bounded metadata page. */
export function createSpaceDriveService(options: SpaceDriveServiceOptions) {
  const toolsFor = async (actor: SpaceConnectorActor) => {
    actor.assertCurrent();
    const value = await options.listTools(actor);
    actor.assertCurrent();
    return parseSpaceConnectorTools(value).filter(tool => DRIVE_PROVIDER.test(tool.providerIdentifier));
  };
  return {
    async accounts(request: unknown): Promise<SpaceDriveAccount[]> {
      const { actor } = authorizeRequest(options, request, false);
      const tools = await toolsFor(actor);
      if (tools.length === 0 && options.listConnectedTools) {
        const connected = await options.listConnectedTools(actor);
        actor.assertCurrent();
        if (parseSpaceConnectorTools(connected).some(tool => DRIVE_PROVIDER.test(tool.providerIdentifier))) {
          throw new Error("space_drive_access_required: Google Drive is connected. Enable this account in agent setup to browse its files.");
        }
      }
      return [...new Map(tools.map(tool => [tool.providerIdentifier, { id: tool.providerIdentifier, label: spaceConnectorAccountLabel(tool) ?? "Google Drive" }])).values()];
    },
    async list(request: unknown): Promise<SpaceDrivePage> {
      const { actor, value } = authorizeRequest(options, request, true);
      if (typeof value.accountId !== "string" || value.accountId.length > 2048 || !DRIVE_PROVIDER.test(value.accountId)) throw new Error("Choose a connected Google Drive account.");
      const query = queryFrom(value.query), tools = await toolsFor(actor);
      const actions = createSpaceConnectorActions(options, actor, tools);
      const action = await actions.discover(value.accountId, READ_ACTIONS, "find file list files folders");
      const props = record(action.schema.properties) ?? {}, args: SpaceConnectorRecord = {};
      const set = (names: string[], field: unknown) => { const key = names.find(name => Object.hasOwn(props, name)); if (key) args[key] = field; return key; };
      const limitKey = ["page_size", "pageSize", "max_results", "maxResults"].find(key => Object.hasOwn(props, key));
      if (!limitKey) throw new Error("This Drive connection cannot return a bounded file list.");
      const limitRule = spaceConnectorSchemaNode(props[limitKey], action.schema), maximum = limitRule?.maximum;
      const limit = typeof maximum === "number" ? Math.min(PAGE_SIZE, maximum) : PAGE_SIZE;
      if (!Number.isInteger(limit) || limit < 1 || typeof limitRule?.minimum === "number" && limitRule.minimum > limit) throw new Error("This Drive connection cannot use a supported page size.");
      args[limitKey] = limit;
      if (!set(["q", "query"], spaceDriveListQuery(query))) throw new Error("This Drive connection cannot filter folders or shared files.");
      if (query.pageToken && !set(["page_token", "pageToken"], query.pageToken)) throw new Error("This Drive connection does not support loading the next page.");
      const sort = query.sort ?? (query.tab === "recent" ? "recent" : "name");
      const order = sort === "name" ? "folder,name_natural" : sort === "recent" ? "viewedByMeTime" : "modifiedTime";
      if (!set(["order_by", "orderBy"], `${order}${query.descending ?? sort !== "name" ? " desc" : ""}`)) throw new Error("This Drive connection cannot sort the requested file view.");
      set(["spaces"], "drive");
      set(["fields"], action.slug === "GOOGLEDRIVE_LIST_FILES"
        ? "id,name,mimeType,size,modifiedTime,viewedByMeTime,webViewLink,trashed,nextPageToken"
        : "nextPageToken,incompleteSearch,files(id,name,mimeType,size,modifiedTime,viewedByMeTime,webViewLink,trashed)");
      const page = parseSpaceDrivePage(await actions.execute(action, args));
      actor.assertCurrent();
      if (query.pageToken && page.nextPageToken === query.pageToken) throw new Error("Google Drive repeated its page token. Refresh to load the latest files.");
      return page;
    },
  };
}
