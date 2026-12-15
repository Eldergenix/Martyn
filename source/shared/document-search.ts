export const DOCUMENT_SEARCH_CHANNEL = "sand:document-search";
export const DOCUMENT_SEARCH_RETENTION_DAYS = 30;
export const DOCUMENT_SEARCH_MAX_FILE_BYTES = 20 * 1024 * 1024;

export type SearchDocumentStatus = "uploading" | "indexing" | "ready" | "failed" | "removal-pending" | "removed" | "expired";
export interface SearchDocument {
  readonly id: string;
  readonly filename: string;
  readonly bytes: number;
  readonly status: SearchDocumentStatus;
  readonly createdAtMs: number;
  readonly expiresAtMs: number;
  readonly error?: string;
}
export interface DocumentSearchState {
  readonly agentId: string;
  readonly documents: readonly SearchDocument[];
  readonly notices: readonly string[];
  readonly retentionDays: number;
  readonly selectedDocumentId?: string;
}
export interface DocumentSearchBridge {
  dispatch(action: "list" | "pickAndIndex" | "remove" | "reveal" | "resolveCitation", args: { agentId: string; documentId?: string; fileId?: string }): Promise<DocumentSearchState>;
}
/** Provider IDs are returned only to the trusted inference coordinator. */
export interface RoutedDocumentSearchConfig {
  readonly revision: string;
  readonly tool?: {
    readonly type: "file_search";
    readonly vector_store_ids: readonly string[];
    readonly max_num_results: number;
    readonly filters: { readonly type: "in"; readonly key: "document_id"; readonly value: readonly string[] };
  };
  readonly citations: readonly { documentId: string; fileId: string; filename: string }[];
}
