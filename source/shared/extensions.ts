export type Resource = { name: string; uri: string; description: string; mimeType: string };

export type McpAccount = { endpoint: string; method: "oauth" | "bearer" | "header" | "environment"; header?: string };
export type LocalMcpServer = { endpoint: string; label: string };
export type McpAccountChange = { endpoint: string } & (
  | { action: "save"; method: "bearer"; secret: string }
  | { action: "save"; method: "header" | "environment"; header: string; secret: string }
  | { action: "signIn"; clientId?: string }
  | { action: "remove" | "cancel" }
);

export interface ExtensionsBridge {
  findSkill(query: string): Promise<SkillMatch[]>;
  /** Write-only credentials. The UI receives connection labels only. */
  mcpAccounts(change?: McpAccountChange): Promise<McpAccount[]>;
  localMcpServers(): Promise<LocalMcpServer[]>;
  listResources(endpoint: string): Promise<Resource[]>;
  readResource(endpoint: string, uri: string): Promise<string>;
}

export type SkillMatch = { name: string; source: string; installs: number; url: string };
