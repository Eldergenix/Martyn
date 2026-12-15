export const AGENT_CREDENTIALS_CHANNEL = "sand:agent-credentials";
export type AgentImportKind = "history" | "passwords";
export type AgentCredentialsAction = "status" | "importHistory" | "importPasswords" | "setGrant" | "removeImport" | "openPasswordManager";
export interface AgentImportedSource {
  readonly id: string;
  readonly kind: AgentImportKind;
  readonly filename: string;
  readonly importedAtMs: number;
  readonly count: number;
}
export interface AgentCredentialsState {
  readonly agentId: string;
  readonly ownerAgentId: string;
  readonly grants: { readonly history: boolean; readonly passwords: boolean };
  readonly imports: readonly AgentImportedSource[];
  readonly historyCount: number;
  readonly passwordCount: number;
  readonly encryptionAvailable: boolean;
  readonly passwordManagerAvailable: boolean;
  readonly notices: readonly string[];
}
export interface AgentCredentialsArguments {
  readonly agentId: string;
  readonly kind?: AgentImportKind;
  readonly enabled?: boolean;
  readonly importId?: string;
}
export interface AgentCredentialsBridge {
  dispatch(action: AgentCredentialsAction, args: AgentCredentialsArguments): Promise<AgentCredentialsState>;
}
/** These are the only credential fields that may leave the main process. */
export interface AgentAutofillAccount {
  readonly id: string;
  readonly origin: string;
  readonly username: string;
  readonly label: string;
}
export interface AgentHistoryMatch {
  readonly title: string;
  readonly url: string;
  readonly visitedAtMs?: number;
}
export interface AgentAutofillResult {
  readonly status: "filled" | "declined";
  readonly origin: string;
  /** Filling never clicks a login or payment button. */
  readonly submitted: false;
}
