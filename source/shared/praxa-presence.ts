export const PRAXA_PRESENCE_CHANNEL = "praxa:recent-presence";

export type PraxaPresenceAction = "status" | "challenge" | "verify" | "enrollTotp" | "verifyTotpEnrollment" | "cancelTotpEnrollment";
export interface PraxaPresenceArguments {
  readonly factorId?: string;
  readonly challengeId?: string;
  readonly code?: string;
  readonly enrollmentId?: string;
}
export interface PraxaPresenceFactor {
  readonly id: string;
  readonly type: "totp" | "phone";
  readonly friendlyName: string | null;
}
export interface PraxaPresenceChallenge {
  readonly id: string;
  readonly factorId: string;
  readonly type: PraxaPresenceFactor["type"];
  readonly expiresAt: string;
}
export interface PraxaTotpEnrollment {
  readonly id: string;
  readonly factorId?: string;
  readonly state: "outcome_unknown" | "awaiting_code" | "verification_outcome_unknown" | "cancel_outcome_unknown";
  readonly expiresAt: string;
  readonly canVerify: boolean;
  readonly canCancel: boolean;
}
/** One explicit setup response only. Never part of reusable status or chat context. */
export interface PraxaTotpEnrollmentDisplay {
  readonly enrollmentId: string;
  readonly secret: string;
  readonly uri: string;
  readonly expiresAt: string;
}
/** Supabase accepted the factor; the Agent API alone decides recent presence. */
export interface PraxaPresenceState {
  readonly factors: readonly PraxaPresenceFactor[];
  readonly challenge?: PraxaPresenceChallenge;
  readonly verified: boolean;
  readonly totpEnrollment?: PraxaTotpEnrollment;
}
export interface PraxaPresenceResult extends PraxaPresenceState {
  readonly enrollmentDisplay?: PraxaTotpEnrollmentDisplay;
}
/** Tokens and codes are never returned as state or written to storage. */
export interface PraxaPresenceBridge {
  dispatch(action: PraxaPresenceAction, args: PraxaPresenceArguments): Promise<PraxaPresenceResult>;
}
