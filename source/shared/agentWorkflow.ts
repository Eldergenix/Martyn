export const workflowModes = ["team", "swarm", "orchestrator", "council", "research", "sage", "neuromas"] as const;
export type WorkflowMode = typeof workflowModes[number];

export const workflowLabels: Record<WorkflowMode, string> = {
  team: "Agent team",
  swarm: "Swarm",
  orchestrator: "Orchestrator",
  council: "Council",
  research: "Research",
  sage: "Deep verify (SAGE)",
  neuromas: "NeuroMAS",
};

/** The host binds a slot to an explicitly selected model and enforces access before dispatch. */
export type WorkflowNode = {
  /** Stable within this workflow. A checkpoint also belongs to a particular run, task and configuration. */
  id: string;
  role: string;
  instruction: string;
  input: string;
  access: "read" | "solve" | "challenge" | "final";
  /** Lead handling the original user request, independent of project write access. */
  lead?: boolean;
  /** 0 is the lead, 1 and above rotate through the selected workers. */
  slot: number;
  /** Only a configured advisor may replace this node's model. */
  advisor: boolean;
  /** This node writes the user-facing reply. */
  terminal?: boolean;
};
