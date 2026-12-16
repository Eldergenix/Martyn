export type Resource = { name: string; uri: string; description: string; mimeType: string };

export interface ExtensionsBridge {
  findSkill(query: string): Promise<SkillMatch[]>;
  listResources(endpoint: string): Promise<Resource[]>;
  readResource(endpoint: string, uri: string): Promise<string>;
}

export type SkillMatch = { name: string; source: string; installs: number; url: string };
