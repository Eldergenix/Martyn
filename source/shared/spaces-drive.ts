export type SpaceDriveTab = "recent" | "my-drive" | "shared";
export type SpaceDriveSort = "name" | "modified" | "recent";
export interface SpaceDriveFile {
  id: string;
  name: string;
  mimeType: string;
  folder: boolean;
  modifiedAt?: string;
  viewedAt?: string;
  size?: number;
  url: string;
}
export interface SpaceDriveAccount { id: string; label: string }
export interface SpaceDrivePage { files: SpaceDriveFile[]; nextPageToken?: string; incomplete: boolean }
export interface SpaceDriveQuery {
  tab: SpaceDriveTab;
  folderId?: string;
  search?: string;
  pageToken?: string;
  sort?: SpaceDriveSort;
  descending?: boolean;
  kind?: "all" | "folders" | "documents" | "images" | "pdf";
}
export interface SpaceDriveAccountRequest { accountScope: string; agentId: string }
export interface SpaceDriveListRequest extends SpaceDriveAccountRequest { accountId: string; query: SpaceDriveQuery }
