import type { WorkspaceCollaborationAccount, WorkspaceCollaborationRequest, WorkspaceCollaborationResult } from "../../shared/workspace-collaboration.js";
import {
  parseSpaceConnectorTools, spaceConnectorAccountLabel, spaceConnectorRecord as record,
  type SpaceConnectorServiceOptions, type SpaceConnectorTool,
} from "./connector-actions.js";
import { createCollaborationConnection, DOCS_PROVIDER, DRIVE_PROVIDER, type CollaborationConnection } from "./collaboration-connector.js";
import { listSharedDocuments, MAX_MARKDOWN, publishDocument, readDocument, saveDocument } from "./collaboration-documents.js";
import { addComment, comments, invite, removeComment, removeMember, setLinkAccess, setMemberRole, sharing } from "./collaboration-access.js";
import { createWorkspacePublicationJournal } from "./collaboration-publication-journal.js";

export interface WorkspaceCollaborationServiceOptions extends SpaceConnectorServiceOptions { readonly dataDir: string }

const FIELDS = {
  accounts: [], publish: ["accountId", "localPageId", "title", "markdown"], read: ["accountId", "documentId"],
  save: ["accountId", "documentId", "revisionId", "title", "markdown"], listShared: ["accountId", "pageToken"],
  sharing: ["accountId", "documentId"], invite: ["accountId", "documentId", "email", "role"],
  setRole: ["accountId", "documentId", "permissionId", "role"], removeMember: ["accountId", "documentId", "permissionId"],
  setLinkAccess: ["accountId", "documentId", "linkAccess"], comments: ["accountId", "documentId"],
  addComment: ["accountId", "documentId", "text"], removeComment: ["accountId", "documentId", "commentId"],
} as const;
const MUTATIONS = new Set(["publish", "save", "invite", "setRole", "removeMember", "setLinkAccess", "addComment", "removeComment"]);

function requestFrom(value: unknown): WorkspaceCollaborationRequest {
  const input = record(value), action = input?.action;
  if (typeof action !== "string" || !Object.hasOwn(FIELDS, action)) throw new Error("Choose a supported collaboration action.");
  const required = FIELDS[action as keyof typeof FIELDS] as readonly string[];
  const keys = ["accountScope", "agentId", "action", ...required];
  if (!input || Object.keys(input).some(key => !keys.includes(key)) || required.some(key => key !== "pageToken" && !Object.hasOwn(input, key))) throw new Error("The collaboration request has unsupported or missing fields.");
  for (const key of ["accountScope", "agentId"]) if (typeof input[key] !== "string" || !input[key] || input[key].length > 500) throw new Error("An account-scoped collaboration request is required.");
  for (const key of ["documentId", "permissionId", "commentId"]) if (input[key] !== undefined && (typeof input[key] !== "string" || !/^[A-Za-z0-9_-]{1,300}$/.test(input[key]))) throw new Error("A valid Google document, permission, or comment identity is required.");
  if (input.localPageId !== undefined && (typeof input.localPageId !== "string" || !/^[A-Za-z0-9:_-]{1,100}$/.test(input.localPageId))) throw new Error("A stable local page identity is required.");
  if (input.title !== undefined && (typeof input.title !== "string" || !input.title.trim() || input.title.length > 200 || /[\u0000-\u001f\u007f]/.test(input.title))) throw new Error("Use a page title with 200 characters or fewer.");
  if (input.markdown !== undefined && (typeof input.markdown !== "string" || input.markdown.length > MAX_MARKDOWN || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(input.markdown))) throw new Error("The page contains unsupported text or exceeds the shared-page limit.");
  if (input.revisionId !== undefined && (typeof input.revisionId !== "string" || !input.revisionId || input.revisionId.length > 1024 || /[\u0000-\u001f\u007f]/.test(input.revisionId))) throw new Error("Refresh the shared page to obtain its current revision.");
  if (input.pageToken !== undefined && (typeof input.pageToken !== "string" || input.pageToken.length > 8192)) throw new Error("The shared-page cursor is invalid.");
  if (input.role !== undefined && !["writer", "commenter", "reader"].includes(String(input.role))) throw new Error("Choose editor, commenter, or viewer access. Ownership cannot be changed here.");
  if (input.linkAccess !== undefined && !["restricted", "writer", "commenter", "reader"].includes(String(input.linkAccess))) throw new Error("Choose a supported link-access level.");
  if (input.email !== undefined && (typeof input.email !== "string" || input.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email))) throw new Error("Enter a valid email address.");
  if (input.text !== undefined && (typeof input.text !== "string" || !input.text.trim() || input.text.length > 10_000 || input.text.includes("\0"))) throw new Error("Enter a comment with 10,000 characters or fewer.");
  return input as unknown as WorkspaceCollaborationRequest;
}

function pairedAccounts(tools: SpaceConnectorTool[]): WorkspaceCollaborationAccount[] {
  const providers = [...new Map(tools.map(tool => [tool.providerIdentifier, { id: tool.providerIdentifier, label: spaceConnectorAccountLabel(tool) ?? tool.providerIdentifier }])).values()];
  const drive = providers.filter(provider => DRIVE_PROVIDER.test(provider.id)), docs = providers.filter(provider => DOCS_PROVIDER.test(provider.id));
  return docs.flatMap(doc => drive.flatMap(account => {
    const id = JSON.stringify([account.id, doc.id]);
    return id.length <= 1024 ? [{ id, label: `Google Docs: ${doc.label} · Google Drive: ${account.label}` }] : [];
  }));
}
function accountPair(value: string, tools: SpaceConnectorTool[]): [string, string] {
  if (typeof value !== "string" || value.length > 1024) throw new Error("Select both a Google Drive and a Google Docs connection.");
  let pair: unknown;
  try { pair = JSON.parse(value); } catch { throw new Error("Select both a Google Drive and a Google Docs connection."); }
  if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== "string" || typeof pair[1] !== "string" ||
      !DRIVE_PROVIDER.test(pair[0]) || !DOCS_PROVIDER.test(pair[1]) || !pair.every(provider => tools.some(tool => tool.providerIdentifier === provider))) throw new Error("The selected Google Drive or Google Docs account is no longer connected.");
  return [pair[0], pair[1]];
}

async function documentAction(connection: CollaborationConnection, request: Exclude<WorkspaceCollaborationRequest, { action: "accounts" | "publish" }>): Promise<WorkspaceCollaborationResult> {
  switch (request.action) {
    case "read": return { document: (await readDocument(connection, request.documentId)).document };
    case "save": return saveDocument(connection, request);
    case "listShared": return listSharedDocuments(connection, request.pageToken);
    case "sharing": return sharing(connection, request.documentId);
    case "invite": return invite(connection, request.documentId, request.email, request.role);
    case "setRole": return setMemberRole(connection, request.documentId, request.permissionId, request.role);
    case "removeMember": return removeMember(connection, request.documentId, request.permissionId);
    case "setLinkAccess": return setLinkAccess(connection, request.documentId, request.linkAccess);
    case "comments": return comments(connection, request.documentId);
    case "addComment": return addComment(connection, request.documentId, request.text);
    case "removeComment": return removeComment(connection, request.documentId, request.commentId);
  }
}

/** Native-only collaboration surface. All provider actions and arguments are constructed here, never by the renderer. */
export function createWorkspaceCollaborationService(options: WorkspaceCollaborationServiceOptions) {
  const pending = new Map<string, Promise<unknown>>(), uncertainCreations = createWorkspacePublicationJournal(options.dataDir);
  const serialized = <T>(key: string, work: () => Promise<T>): Promise<T> => {
    const result = (pending.get(key) ?? Promise.resolve()).catch(() => undefined).then(work);
    pending.set(key, result);
    void result.finally(() => { if (pending.get(key) === result) pending.delete(key); }).catch(() => undefined);
    return result;
  };
  return {
    async dispatch(value: WorkspaceCollaborationRequest): Promise<WorkspaceCollaborationResult> {
      const actor = options.authorize(value), request = requestFrom(value);
      actor.assertCurrent();
      if (request.accountScope !== actor.accountScope || request.agentId !== actor.agentId) throw new Error("The account or chat changed. Reopen this page.");
      const tools = parseSpaceConnectorTools(await options.listTools(actor));
      actor.assertCurrent();
      if (request.action === "accounts") return { accounts: pairedAccounts(tools) };
      const pair = accountPair(request.accountId, tools), connection = createCollaborationConnection(options, actor, tools, pair);
      const key = request.action === "publish" ? JSON.stringify([actor.accountScope, pair[1], request.localPageId])
        : JSON.stringify([actor.accountScope, "documentId" in request ? request.documentId : request.accountId]);
      const work = () => {
        actor.assertCurrent();
        return request.action === "publish" ? publishDocument(connection, request, uncertainCreations, key) : documentAction(connection, request);
      };
      const result = await (MUTATIONS.has(request.action) ? serialized(key, work) : work());
      actor.assertCurrent();
      return result;
    },
  };
}
