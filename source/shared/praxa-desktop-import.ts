export type PraxaDesktopImportPhase = "disabled" | "pending" | "capturing" | "importing" | "complete" | "no-source" | "failed";

/** Acknowledged historical data only; import never executes a saved prompt. */
export interface PraxaDesktopImportStatus {
  readonly phase: PraxaDesktopImportPhase;
  readonly retryable: boolean;
  readonly legacyDataRetained: true;
  readonly updatedAt: string;
  readonly acknowledged: {
    readonly aliases: number;
    readonly preferredConversations: number;
    readonly agents: number | null;
    readonly conversations: number | null;
    readonly messages: number | null;
    readonly batches: number | null;
  };
  readonly totals?: { readonly agents: number; readonly conversations: number; readonly messages: number };
  readonly error?: { readonly stage: "journal" | "capture" | "import" | "projection"; readonly message: string };
}
