import { useCallback, useEffect, useMemo, useState } from "react";
import type { SpacesMediaAdapter } from "./spaces-media";
import type { WorkspaceArtifact } from "./workspace-files";

export interface SpacesFilesState {
  readonly artifacts: readonly WorkspaceArtifact[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly hasMore: boolean;
  loadMore(): void;
}

interface FilesOwner {
  adapter: SpacesMediaAdapter | null;
  agentIds: readonly string[];
  active: boolean;
  pending: boolean;
  initialized: boolean;
  cursor?: string;
  artifacts: readonly WorkspaceArtifact[];
}
interface FilesSnapshot {
  owner: FilesOwner;
  artifacts: readonly WorkspaceArtifact[];
  loading: boolean;
  error: string | null;
  hasMore: boolean;
}

/** Opening Spaces loads one bounded batch; the next batch is requested explicitly. */
export function useSpacesFiles(adapter: SpacesMediaAdapter | null, agentIds: readonly string[]): SpacesFilesState {
  // Recent-chat ordering changes while messages arrive; only membership or
  // account ownership should restart a library read.
  const agentIdsKey = JSON.stringify([...new Set(agentIds)].sort());
  const owner = useMemo<FilesOwner>(() => ({ adapter, agentIds: JSON.parse(agentIdsKey) as string[],
    active: false, pending: false, initialized: false, artifacts: [] }), [adapter, agentIdsKey]);
  const [snapshot, setSnapshot] = useState<FilesSnapshot>({ owner, artifacts: [], loading: adapter != null, error: null, hasMore: false });

  const loadPage = useCallback(async () => {
    if (!owner.active || !owner.adapter || owner.pending || owner.initialized && !owner.cursor) return;
    owner.pending = true;
    setSnapshot({ owner, artifacts: owner.artifacts, loading: true, error: null, hasMore: Boolean(owner.cursor) });
    try {
      const page = await owner.adapter.loadFiles(owner.agentIds, owner.cursor);
      if (!owner.active) return;
      const merged = new Map(owner.artifacts.map(artifact => [JSON.stringify([artifact.agentId, artifact.id]), artifact]));
      for (const artifact of page.artifacts) merged.set(JSON.stringify([artifact.agentId, artifact.id]), artifact);
      owner.artifacts = [...merged.values()];
      owner.cursor = page.nextCursor;
      owner.initialized = true;
      setSnapshot({ owner, artifacts: owner.artifacts, loading: false, error: page.error ?? null, hasMore: Boolean(page.nextCursor) });
    } catch (error) {
      if (owner.active) setSnapshot({ owner, artifacts: owner.artifacts, loading: false,
        error: error instanceof Error ? error.message : "Saved files could not be loaded.", hasMore: Boolean(owner.cursor) });
    } finally {
      owner.pending = false;
    }
  }, [owner]);

  useEffect(() => {
    owner.active = true;
    void loadPage();
    return () => { owner.active = false; };
  }, [owner, loadPage]);

  const loadMore = useCallback(() => { void loadPage(); }, [loadPage]);
  // A changed account/adapter never renders the previous account's collection
  // during the frame before its effect cleanup runs.
  const current = snapshot.owner === owner ? snapshot : { artifacts: [], loading: adapter != null, error: null, hasMore: false };
  return { artifacts: current.artifacts, loading: current.loading, error: current.error, hasMore: current.hasMore, loadMore };
}
