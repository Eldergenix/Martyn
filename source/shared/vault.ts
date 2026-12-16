// Imports are inert text snapshots. Keep local absolute paths in the main process.
export type VaultDocument = {
  id: string;
  library: string;
  source: string;
  path: string;
  text: string;
  url?: string;
};

export type VaultImport = {
  documents: VaultDocument[];
  skipped: number;
  truncated: boolean;
  canceled?: boolean;
};
