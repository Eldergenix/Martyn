import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { ConversationOutlineSubagent } from "./conversation-outline-view";
import type { SubagentRosterProvider, SubagentRosterSnapshot } from "./subagent-roster-provider";

const EMPTY: SubagentRosterSnapshot = { accountKey: null, parentAgentId: null, generation: 0, status: "idle", hasSnapshot: false, subagents: [], error: null };
const emptySnapshot = () => EMPTY;
const noSubscription = () => () => {};

/** Summary and side panel retain the same exact parent roster, without reading child transcripts. */
export function useSubagentRoster(provider: SubagentRosterProvider | undefined, parentAgentId: string,
  reported: readonly ConversationOutlineSubagent[], isVisible: boolean, isHostReachable: boolean) {
  // The provider keeps each handle stable, but account/reset invalidation gives
  // the same parent a new owner even when this reader stays mounted and hidden.
  const handle = provider?.snapshotsFor(parentAgentId);
  const snapshot = useSyncExternalStore(handle?.subscribe ?? noSubscription, handle?.get ?? emptySnapshot, handle?.get ?? emptySnapshot);
  const subagents = snapshot.parentAgentId === parentAgentId && snapshot.hasSnapshot ? snapshot.subagents : reported;
  const pollIntervalMs = subagents.some(child => child.status === "running") ? 2000 : undefined;
  useEffect(() => {
    if (provider == null || !isVisible || !isHostReachable) return;
    return provider.retain(parentAgentId, { pollIntervalMs });
  }, [provider, parentAgentId, handle, isVisible, isHostReachable, pollIntervalMs]);
  const refresh = useCallback(() => { void provider?.refresh(parentAgentId).catch(() => {}); }, [provider, parentAgentId]);
  return { subagents, status: snapshot.status, hasSnapshot: snapshot.hasSnapshot, error: snapshot.error, refresh };
}
