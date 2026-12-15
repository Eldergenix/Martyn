export const CANONICAL_VAULT_CHANNEL = "praxa:canonical-vault";

export type CanonicalVaultAction = "status" | "importPasswords" | "importCookies" | "reconcileImports" | "removeItem";
export interface CanonicalVaultArguments {
  readonly agentId: string;
  readonly itemId?: string;
  readonly expectedRevision?: number;
  readonly cookieImport?: { readonly takeoverOperationId: string; readonly itemId: string; readonly expectedItemRevision: number };
}

/** Only canonical metadata crosses app IPC. Passwords, cookie values and paths stay native. */
export interface CanonicalVaultItem {
  readonly id: string;
  readonly label: string;
  readonly accountLabel: string;
  readonly websiteOrigin: string;
  readonly selectedAccountId: string;
  readonly itemClass: "personal_password" | "personal_passkey" | "agent_account" | "delegated_credential" | "payment_method";
  readonly storage: "device" | "hosted" | "provider";
  readonly state: "active" | "revoked" | "locked";
  readonly revision: number;
}
/** Fixed diagnostic vocabulary; provider prose, details, refs and arbitrary codes never cross IPC. */
export const CANONICAL_VAULT_IMPORT_FAILURE_CODES = [
  "presence_configuration_unavailable", "presence_service_unavailable", "presence_signing_key_unsupported",
  "vault_kms_unavailable", "vault_kms_denied", "vault_kms_invalid_response",
  "vault_key_missing", "vault_key_mismatch", "vault_key_invalid", "vault_integrity_failed",
  "vault_authority_changed", "vault_state_unavailable", "vault_envelope_invalid",
  "vault_account_binding_changed", "vault_account_confirmation_failed",
  "service_unavailable", "invalid_api_response", "record_conflict", "unrecognized_api_error",
  "invalid_contract_response", "request_aborted", "client_type_error", "unclassified_failure",
] as const;
export interface CanonicalVaultImportFailure {
  readonly code: typeof CANONICAL_VAULT_IMPORT_FAILURE_CODES[number];
  readonly status?: number;
}
export interface CanonicalVaultPendingImport {
  readonly origin: string;
  readonly label: string;
  readonly state: "enrolling" | "custody_requested";
  /** Diagnostic only: it never proves rejection or permits a replay. Missing on older intents. */
  readonly failure?: CanonicalVaultImportFailure;
}
export interface CanonicalVaultState {
  readonly agentId: string;
  readonly conversationId: string;
  readonly items: readonly CanonicalVaultItem[];
  readonly lock: { readonly state: "locked" | "unlocked" | "draining"; readonly recoveryRequired: boolean };
  readonly passwordImportAvailable: boolean;
  readonly cookieImportAvailable: boolean;
  readonly cookieSupportAvailable?: boolean;
  readonly cookieSessions?: readonly { readonly operationId: string; readonly origin: string; readonly expiresAt: string }[];
  readonly pendingCookieImport?: { readonly operationId?: string; readonly origin: string; readonly state: "preparing" | "prepared" | "upload_requested" | "outcome_unknown" };
  readonly pendingImports: readonly CanonicalVaultPendingImport[];
  readonly notices: readonly string[];
}
export interface CanonicalVaultBridge {
  dispatch(action: CanonicalVaultAction, args: CanonicalVaultArguments): Promise<CanonicalVaultState>;
}
