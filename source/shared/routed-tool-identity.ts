export type RoutedToolIdentity = { readonly name?: unknown; readonly providerIdentifier?: unknown; readonly toolName?: unknown };

// Compatibility is limited to these application-owned tools, never arbitrary
// third-party names or providers. Only canonical definitions are advertised.
const families = [
  ["recall", ["search_conversation", "read_conversation", "conversation_around", "conversation_window"]],
  ["tool-discovery", ["search_tools", "describe_tool", "call_tool"]],
  ["computer", ["select_computer_target"]],
  ["routines", ["list_routines", "create_routine", "update_routine", "pause_routine", "resume_routine", "delete_routine"]],
  ["learning", ["list_memories", "remember", "correct_memory", "forget", "pin_memory", "list_skills", "read_skill", "save_skill", "archive_skill", "restore_skill", "pin_skill", "set_learning"]],
  ["chat-browser", ["browser_read", "browser_navigate", "browser_click", "browser_fill", "browser_press", "browser_scroll", "browser_history"]],
] as const;
const identities = families.flatMap(([family, names]) => names.map(name => ({
  name: `praxa_${name}`, legacyName: `grok_${name}`, providerIdentifier: `praxa:${family}`,
  legacyProviderIdentifier: family === "chat-browser" ? "praxa:chat-browser" : `grok:${family}`,
})));
const canonical = new Map(identities.map(identity => [identity.name, identity]));
const legacy = new Map(identities.map(identity => [identity.legacyName, identity]));

export function routedToolIdentityMatches(actual: RoutedToolIdentity, expected: RoutedToolIdentity): boolean {
  const alias = typeof expected.name === "string" ? canonical.get(expected.name) : undefined;
  const known = alias != null && expected.providerIdentifier === alias.providerIdentifier;
  const nameMatches = (name: unknown) => name === expected.name || known && name === alias.legacyName;
  return (actual.providerIdentifier === expected.providerIdentifier || known && actual.providerIdentifier === alias.legacyProviderIdentifier)
    && nameMatches(actual.name) && (actual.toolName === undefined || nameMatches(actual.toolName));
}

/** Resolve an old name only when its canonical tool is authorized this turn. */
export function findRoutedToolByName<T>(catalog: ReadonlyMap<string, T>, name: unknown, identity: (tool: T) => RoutedToolIdentity): T | undefined {
  if (typeof name !== "string") return undefined;
  const exact = catalog.get(name);
  if (exact !== undefined) return exact;
  const alias = legacy.get(name);
  if (alias == null) return undefined;
  const selected = catalog.get(alias.name);
  if (selected === undefined) return undefined;
  const current = identity(selected);
  return current.name === alias.name && current.providerIdentifier === alias.providerIdentifier ? selected : undefined;
}

/** The old local Claude MCP server prefix still resolves the current catalog. */
export function routedMcpToolName(name: unknown): unknown {
  const prefix = "mcp__grok_bot_plugins__";
  return typeof name === "string" && name.startsWith(prefix) ? name.slice(prefix.length) : name;
}

/** Presentation only: persisted invocation and provider identities stay intact. */
export function routedToolDisplayName(name: string, providerIdentifier?: string): string {
  const unqualified = routedMcpToolName(name);
  const alias = typeof unqualified === "string" ? legacy.get(unqualified) ?? canonical.get(unqualified) : undefined;
  if (alias == null || providerIdentifier !== undefined && providerIdentifier !== alias.providerIdentifier && providerIdentifier !== alias.legacyProviderIdentifier) return name;
  return alias.name;
}
