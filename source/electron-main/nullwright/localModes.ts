/** A chat's permission mode, as in a coding agent: Manual asks before edits, Accept edits doesn't, Plan only reads. */
export type Mode = "Manual" | "Accept edits" | "Plan";
export const modes: readonly Mode[] = ["Manual", "Accept edits", "Plan"];
