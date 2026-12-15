import type { ProductionCoordinatorClient } from "../coordinator-client";
import type { WorkspaceCollaborationTransport, WorkspaceCollaborationActionResults } from "../../../../source/shared/workspace-collaboration";

export function createSpacesCollaborationTransport(client: ProductionCoordinatorClient, accountScope: string, agentId: string, assertCurrent: () => void): WorkspaceCollaborationTransport {
  return {
    async request(action, args) {
      assertCurrent();
      const value = await client.call("workspaceCollaboration", { ...args, action, accountScope, agentId });
      assertCurrent();
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("The shared page service returned an invalid response.");
      return value as WorkspaceCollaborationActionResults[typeof action];
    },
  };
}
