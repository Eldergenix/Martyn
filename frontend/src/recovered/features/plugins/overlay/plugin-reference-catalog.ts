import type { McpCatalogEntry } from "../../../contracts/desktop-bridge";

export interface PluginReferenceCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly displayName: string;
  readonly iconUrl?: string;
}

export interface PluginReferenceCatalogSnapshot {
  readonly scopeKey: string | null;
  readonly status: "unavailable" | "idle" | "loading" | "ready" | "empty" | "failed";
  readonly entries: readonly PluginReferenceCatalogEntry[];
}

export interface PluginReferenceCatalogResource {
  getSnapshot(): PluginReferenceCatalogSnapshot;
  subscribe(listener: () => void): () => void;
  setScope(scopeKey: string | null): void;
  refresh(): Promise<PluginReferenceCatalogSnapshot>;
  reset(): void;
  dispose(): void;
}

const EMPTY_ENTRIES: readonly PluginReferenceCatalogEntry[] = Object.freeze([]);

function catalogEntries(catalog: readonly McpCatalogEntry[]): readonly PluginReferenceCatalogEntry[] {
  return Object.freeze(catalog.map(entry => Object.freeze({
    id: entry.id,
    name: entry.name,
    displayName: entry.displayName,
    ...(entry.iconUrl === undefined ? {} : { iconUrl: entry.iconUrl }),
  })));
}

function catalogSnapshot(scopeKey: string | null, status: PluginReferenceCatalogSnapshot["status"],
  entries: readonly PluginReferenceCatalogEntry[] = EMPTY_ENTRIES): PluginReferenceCatalogSnapshot {
  return Object.freeze({ scopeKey, status, entries });
}

/** Registered display metadata is independent of installation and navigation.
 * The caller's scope key binds these reads to its account generation/runtime. */
export function createPluginReferenceCatalog(source: {
  catalog(): Promise<readonly McpCatalogEntry[]>;
}): PluginReferenceCatalogResource {
  const listeners = new Set<() => void>();
  let scopeKey: string | null = null;
  let generation = 0;
  let disposed = false;
  let snapshot = catalogSnapshot(null, "unavailable");

  const publish = (status: PluginReferenceCatalogSnapshot["status"], entries = EMPTY_ENTRIES) => {
    snapshot = catalogSnapshot(scopeKey, status, entries);
    for (const listener of [...listeners]) listener();
  };

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      if (disposed) return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setScope(nextScopeKey) {
      if (disposed || nextScopeKey === scopeKey) return;
      generation += 1;
      scopeKey = nextScopeKey;
      publish(scopeKey == null ? "unavailable" : "idle");
    },
    async refresh() {
      if (disposed || scopeKey == null) return snapshot;
      const expectedGeneration = ++generation;
      const previous = snapshot.entries;
      const current = () => !disposed && generation === expectedGeneration;
      publish("loading", previous);
      if (!current()) return snapshot;
      try {
        const catalog = await source.catalog();
        if (!current()) return snapshot;
        const entries = catalogEntries(catalog);
        publish(entries.length > 0 ? "ready" : "empty", entries);
      } catch {
        if (current()) publish("failed", previous);
      }
      return snapshot;
    },
    reset() {
      if (disposed) return;
      generation += 1;
      publish(scopeKey == null ? "unavailable" : "idle");
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      generation += 1;
      scopeKey = null;
      snapshot = catalogSnapshot(null, "unavailable");
      listeners.clear();
    },
  };
}
