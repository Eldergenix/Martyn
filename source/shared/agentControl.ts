/** An action the user chose to "Always allow" for every model and chat. */
export type ApprovalGrant = { id: string; title: string; granted: number };

/** One step an agent took on the user's computer, newest last. */
export type AgentStep = { summary: string; at: number };

/** What an agent is doing with the desktop right now. Absent when no reply holds it. */
export type AgentActivity = {
  agent: string;
  level: "view" | "control";
  started: number;
  steps: AgentStep[];
};

export interface AgentControlBridge {
  approvalGrants(): Promise<ApprovalGrant[]>;
  /** Revokes one grant, or every grant without an id. Resolves to the grants that remain. */
  revokeApproval(id?: string): Promise<ApprovalGrant[]>;
  /** Ends desktop access for the reply that holds it and stops that reply. */
  stopAgentControl(): Promise<void>;
  onAgentActivity(listener: (activity: AgentActivity | undefined) => void): () => void;
}
