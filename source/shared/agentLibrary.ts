/** The installer accepts these three IDs and pinned entries from the official catalog only. */
export const librarySources = ["anthropics/skills", "anthropics/claude-plugins-official", "obra/superpowers"] as const;
export type LibrarySource = (typeof librarySources)[number];

export type LibraryItem = {
  id: string;
  /** The plugin-qualified name, or the plain name for a standalone instruction. */
  name: string;
  kind: "skill" | "command" | "agent";
  description: string;
  source: string;
  revision: string;
  plugin: string;
  /** Names relative to this skill only. No absolute filesystem paths cross the bridge. */
  references: string[];
  /** Only listed scripts can be requested separately. For skills, absent means
   * a text-only GitHub import can be extended with explicit consent. */
  scripts?: string[];
};

export type LibraryPlugin = {
  name: string;
  description: string;
  source: string;
  revision: string;
  /** Number of usable instruction documents. */
  items: number;
  /** Detected integrations which are not executed by the Markdown loader. */
  components: string[];
  /** Individual GitHub source from the pinned official marketplace. */
  installable?: boolean;
};

export type LibraryCatalog = {
  items: LibraryItem[];
  installed: LibrarySource[];
  plugins: LibraryPlugin[];
};
