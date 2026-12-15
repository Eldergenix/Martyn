import type { WorkspaceCollaborationComment, WorkspaceCollaborationLinkAccess, WorkspaceCollaborationMemberRole, WorkspaceCollaborationSharing } from "../../shared/workspace-collaboration.js";
import { spaceConnectorRecord as record, type SpaceConnectorRecord } from "./connector-actions.js";
import { documentUrl, identifier, pageToken, scalar, type CollaborationConnection, type CollaborationFields } from "./collaboration-connector.js";
import { fileRole, readFile } from "./collaboration-documents.js";

const PERMISSION_FIELDS = "nextPageToken,permissions(id,type,role,displayName,emailAddress,domain,deleted,permissionDetails(inherited),allowFileDiscovery)";
const COMMENT_FIELDS = "nextPageToken,comments(id,content,createdTime,deleted,resolved,author(displayName,me))";
const ROLES = ["owner", "writer", "commenter", "reader"] as const;
type Permission = SpaceConnectorRecord & { id: string; type: string; role: typeof ROLES[number] };

async function allItems(connection: CollaborationConnection, operation: "permissions" | "comments", documentId: string): Promise<SpaceConnectorRecord[]> {
  const result: SpaceConnectorRecord[] = [], seen = new Set<string>();
  let token: string | undefined;
  for (let page = 0; page < 10; page++) {
    const fields: CollaborationFields = [[["fileId", "file_id"], documentId], [["pageSize", "page_size"], 100],
      [["fields"], operation === "permissions" ? PERMISSION_FIELDS : COMMENT_FIELDS],
      ...(token ? [[["pageToken", "page_token"], token] as const] : [])];
    const raw = await connection.call(operation, fields), entries = raw[operation];
    if (!Array.isArray(entries) || entries.length > 100) throw new Error("Google returned an incomplete access or comments list.");
    for (const entry of entries) {
      const value = record(entry);
      if (!value) throw new Error("Google returned an invalid access or comment record.");
      result.push(value);
    }
    token = pageToken(raw);
    if (!token) return result;
    if (seen.has(token)) throw new Error("Google repeated its access-list page token.");
    seen.add(token);
  }
  throw new Error("This document has too many permissions or comments to manage in Spaces. Open Google Docs.");
}

function inherited(permission: SpaceConnectorRecord): boolean {
  return permission.inherited === true || Array.isArray(permission.permissionDetails) && permission.permissionDetails.some(item => record(item)?.inherited === true);
}
function parsePermissions(items: SpaceConnectorRecord[]): Permission[] {
  return items.filter(item => item.deleted !== true).map(item => {
    const role = item.role;
    if (typeof role !== "string" || !(ROLES as readonly string[]).includes(role) || !["user", "group", "domain", "anyone"].includes(String(item.type))) throw new Error("Manage this document's advanced Google Drive permissions in Google Docs.");
    return { ...item, id: identifier(item.id), type: String(item.type), role: role as Permission["role"] };
  });
}
async function access(connection: CollaborationConnection, documentId: string) {
  const file = await readFile(connection, documentId, true), permissions = parsePermissions(await allItems(connection, "permissions", documentId));
  return { sharing: sharingSnapshot(file, permissions, documentId), permissions, file };
}
function sharingSnapshot(file: SpaceConnectorRecord, permissions: Permission[], documentId: string): WorkspaceCollaborationSharing {
  const links = permissions.filter(permission => permission.type === "anyone");
  if (links.length > 1 || links.some(permission => permission.role === "owner")) throw new Error("Manage this document's advanced link permissions in Google Docs.");
  const sharing: WorkspaceCollaborationSharing = { providerLabel: "Google Drive", documentUrl: documentUrl(documentId),
    viewerRole: fileRole(file), canManage: record(file.capabilities)?.canShare === true,
    linkAccess: (links[0]?.role as WorkspaceCollaborationLinkAccess | undefined) ?? "restricted",
    members: permissions.filter(permission => permission.type !== "anyone").map(permission => ({
      id: permission.id, role: permission.role,
      ...(scalar(permission.displayName ?? permission.domain) ? { name: scalar(permission.displayName ?? permission.domain) } : {}),
      ...(scalar(permission.emailAddress) ? { email: scalar(permission.emailAddress) } : {}),
      inherited: inherited(permission) || permission.type === "domain",
    })) };
  return sharing;
}

export async function sharing(connection: CollaborationConnection, id: string) { return { sharing: (await access(connection, id)).sharing }; }
function requireManage(current: Awaited<ReturnType<typeof access>>): void {
  if (!current.sharing.canManage) throw new Error("Your current Google Drive permission does not allow sharing this document.");
}
function editablePermission(current: Awaited<ReturnType<typeof access>>, id: string): Permission {
  const permission = current.permissions.find(item => item.id === id);
  if (!permission || permission.role === "owner" || inherited(permission) || !["user", "group"].includes(permission.type)) throw new Error("Owner, inherited, and domain permissions must be managed in Google Drive.");
  return permission;
}
async function changeRole(connection: CollaborationConnection, documentId: string, permissionId: string, role: WorkspaceCollaborationMemberRole) {
  const action = await connection.discover("setRole"), props = record(action.schema.properties) ?? {};
  const fields: CollaborationFields = [[["fileId", "file_id"], documentId], [["permissionId", "permission_id"], permissionId],
    Object.hasOwn(props, "permission") ? [["permission"], { role }] : [["role"], role],
    [["supportsAllDrives", "supports_all_drives"], true, true]];
  await connection.execute(action, fields);
}
async function deletePermission(connection: CollaborationConnection, documentId: string, permissionId: string) {
  await connection.call("removeMember", [[["fileId", "file_id"], documentId], [["permissionId", "permission_id"], permissionId],
    [["supportsAllDrives", "supports_all_drives"], true, true]]);
}

export async function invite(connection: CollaborationConnection, documentId: string, email: string, role: WorkspaceCollaborationMemberRole) {
  const current = await access(connection, documentId);
  requireManage(current);
  const prior = current.permissions.find(item => scalar(item.emailAddress).toLowerCase() === email.toLowerCase());
  if (prior) {
    if (prior.role === role) return { sharing: current.sharing };
    throw new Error("This person already has access. Change their existing role instead.");
  }
  const result = await connection.call("invite", [[["file_id", "fileId"], documentId], [["type"], "user"], [["role"], role],
    [["email_address", "emailAddress"], email], [["send_notification_email", "sendNotificationEmail"], false]]);
  const permission = record(result.permission) ?? result;
  if (!permission.id) throw new Error("Google accepted the invitation, but did not return its permission ID. Refresh sharing before inviting again.");
  const created = parsePermissions([{ ...permission, type: "user", role, emailAddress: email }]);
  return { sharing: sharingSnapshot(current.file, [...current.permissions, ...created], documentId) };
}

export async function setMemberRole(connection: CollaborationConnection, documentId: string, permissionId: string, role: WorkspaceCollaborationMemberRole) {
  const current = await access(connection, documentId);
  requireManage(current);
  const permission = editablePermission(current, permissionId);
  if (permission.role !== role) await changeRole(connection, documentId, permissionId, role);
  return { sharing: sharingSnapshot(current.file, current.permissions.map(item => item.id === permissionId ? { ...item, role } : item), documentId) };
}
export async function removeMember(connection: CollaborationConnection, documentId: string, permissionId: string) {
  const current = await access(connection, documentId);
  requireManage(current); editablePermission(current, permissionId);
  await deletePermission(connection, documentId, permissionId);
  return { sharing: sharingSnapshot(current.file, current.permissions.filter(item => item.id !== permissionId), documentId) };
}

export async function setLinkAccess(connection: CollaborationConnection, documentId: string, requested: WorkspaceCollaborationLinkAccess) {
  const current = await access(connection, documentId);
  requireManage(current);
  const prior = current.permissions.find(permission => permission.type === "anyone");
  if (prior && inherited(prior)) throw new Error("This link permission is inherited. Change it in Google Drive.");
  let permissions = current.permissions;
  if (requested === "restricted") {
    if (prior) await deletePermission(connection, documentId, prior.id);
    permissions = permissions.filter(item => item.type !== "anyone");
  } else if (prior) {
    if (prior.role !== requested) await changeRole(connection, documentId, prior.id, requested);
    permissions = permissions.map(item => item.id === prior.id ? { ...item, role: requested } : item);
  } else {
    // Anyone links do not accept sendNotificationEmail. No notification request is sent.
    const result = await connection.call("invite", [[["file_id", "fileId"], documentId], [["type"], "anyone"], [["role"], requested],
      [["allow_file_discovery", "allowFileDiscovery"], false]]);
    const permission = record(result.permission) ?? result;
    if (!permission.id) throw new Error("Google accepted the link-access change. Refresh sharing to read its permission before changing it again.");
    permissions = [...permissions, ...parsePermissions([{ ...permission, type: "anyone", role: requested }])];
  }
  return { sharing: sharingSnapshot(current.file, permissions, documentId) };
}

function parseComments(values: SpaceConnectorRecord[]): WorkspaceCollaborationComment[] {
  return values.filter(item => item.deleted !== true).map(item => {
    const createdAt = typeof item.createdTime === "string" ? Date.parse(item.createdTime) : NaN;
    if (typeof item.content !== "string" || item.content.length > 100_000 || !Number.isFinite(createdAt)) throw new Error("Google Drive returned an incomplete comment.");
    const author = record(item.author), isMine = author?.me === true;
    return { id: identifier(item.id), text: item.content, createdAt, author: scalar(author?.displayName) || "Google Drive user", isMine, canDelete: isMine,
      ...(typeof item.resolved === "boolean" ? { resolved: item.resolved } : {}) };
  });
}
export async function comments(connection: CollaborationConnection, documentId: string): Promise<{ comments: WorkspaceCollaborationComment[] }> {
  await readFile(connection, documentId, true);
  return { comments: parseComments(await allItems(connection, "comments", documentId)) };
}
export async function addComment(connection: CollaborationConnection, documentId: string, text: string) {
  const file = await readFile(connection, documentId, true), capabilities = record(file.capabilities);
  if (capabilities?.canComment !== true) throw new Error("Your current Google Drive permission does not allow comments.");
  const current = parseComments(await allItems(connection, "comments", documentId));
  const result = await connection.call("addComment", [[["file_id", "fileId"], documentId], [["content"], text],
    [["fields"], "id,content,createdTime,author(displayName,me),resolved", true]]);
  const created = record(result.comment) ?? result;
  try { return { comments: [...current, ...parseComments([created])] }; }
  catch { return { comments: current, warning: "Google accepted the comment. Refresh comments to see it." }; }
}
export async function removeComment(connection: CollaborationConnection, documentId: string, commentId: string) {
  const current = await comments(connection, documentId);
  if (!current.comments.find(comment => comment.id === commentId)?.canDelete) throw new Error("Only your own Google Drive comments can be deleted here.");
  await connection.call("removeComment", [[["file_id", "fileId"], documentId], [["comment_id", "commentId"], commentId]]);
  return { comments: current.comments.filter(comment => comment.id !== commentId) };
}
