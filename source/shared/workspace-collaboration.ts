export type WorkspaceCollaborationRole = "owner" | "writer" | "commenter" | "reader";
export type WorkspaceCollaborationMemberRole = Exclude<WorkspaceCollaborationRole, "owner">;
export type WorkspaceCollaborationLinkAccess = "restricted" | WorkspaceCollaborationMemberRole;

export interface WorkspaceCollaborationAccount {
  readonly id: string;
  readonly label: string;
}

/** A local reference is never an authorization grant. Google rechecks access on every operation. */
export interface WorkspacePageCollaborationRef {
  readonly provider: "google-drive";
  readonly accountId: string;
  readonly documentId: string;
  readonly documentUrl: string;
  readonly revisionId: string;
  readonly role: WorkspaceCollaborationRole;
  readonly syncedAt: number;
  readonly syncedTitle: string;
  readonly syncedMarkdown: string;
}

export interface WorkspaceCollaborationDocument {
  readonly id: string;
  readonly title: string;
  readonly markdown: string;
  readonly revisionId: string;
  readonly documentUrl: string;
  readonly role: WorkspaceCollaborationRole;
  readonly canEdit: boolean;
  readonly canShare: boolean;
  readonly updatedAt?: string;
}

export interface WorkspaceCollaborationDocumentSummary {
  readonly id: string;
  readonly title: string;
  readonly documentUrl: string;
  readonly updatedAt?: string;
  readonly ownedByMe: boolean;
}

export interface WorkspaceCollaborationMember {
  readonly id: string;
  readonly name?: string;
  readonly email?: string;
  readonly role: WorkspaceCollaborationRole;
  readonly inherited?: boolean;
}

export interface WorkspaceCollaborationSharing {
  readonly providerLabel: "Google Drive";
  readonly documentUrl: string;
  readonly members: readonly WorkspaceCollaborationMember[];
  readonly linkAccess: WorkspaceCollaborationLinkAccess;
  readonly canManage: boolean;
  readonly viewerRole: WorkspaceCollaborationRole;
}

export interface WorkspaceCollaborationComment {
  readonly id: string;
  readonly text: string;
  readonly createdAt: number;
  readonly author: string;
  readonly isMine: boolean;
  readonly canDelete: boolean;
  readonly resolved?: boolean;
}

interface DocumentRequest {
  readonly accountId: string;
  readonly documentId: string;
}
export interface WorkspaceCollaborationActionArgs {
  accounts: Record<string, never>;
  publish: { readonly accountId: string; readonly localPageId: string; readonly title: string; readonly markdown: string };
  read: DocumentRequest;
  save: DocumentRequest & { readonly revisionId: string; readonly title: string; readonly markdown: string };
  listShared: { readonly accountId: string; readonly pageToken?: string };
  sharing: DocumentRequest;
  invite: DocumentRequest & { readonly email: string; readonly role: WorkspaceCollaborationMemberRole };
  setRole: DocumentRequest & { readonly permissionId: string; readonly role: WorkspaceCollaborationMemberRole };
  removeMember: DocumentRequest & { readonly permissionId: string };
  setLinkAccess: DocumentRequest & { readonly linkAccess: WorkspaceCollaborationLinkAccess };
  comments: DocumentRequest;
  addComment: DocumentRequest & { readonly text: string };
  removeComment: DocumentRequest & { readonly commentId: string };
}

export interface WorkspaceCollaborationActionResults {
  accounts: { readonly accounts: readonly WorkspaceCollaborationAccount[] };
  publish: { readonly document: WorkspaceCollaborationDocument };
  read: { readonly document: WorkspaceCollaborationDocument };
  save: { readonly document: WorkspaceCollaborationDocument; readonly conflict?: boolean };
  listShared: { readonly documents: readonly WorkspaceCollaborationDocumentSummary[]; readonly nextPageToken?: string };
  sharing: { readonly sharing: WorkspaceCollaborationSharing };
  invite: { readonly sharing: WorkspaceCollaborationSharing };
  setRole: { readonly sharing: WorkspaceCollaborationSharing };
  removeMember: { readonly sharing: WorkspaceCollaborationSharing };
  setLinkAccess: { readonly sharing: WorkspaceCollaborationSharing };
  comments: { readonly comments: readonly WorkspaceCollaborationComment[] };
  addComment: { readonly comments: readonly WorkspaceCollaborationComment[]; readonly warning?: string };
  removeComment: { readonly comments: readonly WorkspaceCollaborationComment[] };
}

export type WorkspaceCollaborationAction = keyof WorkspaceCollaborationActionArgs;
export type WorkspaceCollaborationRequest = {
  [Action in WorkspaceCollaborationAction]: { readonly accountScope: string; readonly agentId: string; readonly action: Action } & WorkspaceCollaborationActionArgs[Action]
}[WorkspaceCollaborationAction];
export type WorkspaceCollaborationResult = WorkspaceCollaborationActionResults[WorkspaceCollaborationAction];

export interface WorkspaceCollaborationTransport {
  request<Action extends WorkspaceCollaborationAction>(action: Action, args: WorkspaceCollaborationActionArgs[Action]): Promise<WorkspaceCollaborationActionResults[Action]>;
}
