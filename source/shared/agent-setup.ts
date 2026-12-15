export const AGENT_SETUP_CHANNEL = "sand:agent-setup";

export type AgentAccountServiceId = "google" | "link" | "x" | "instagram" | "facebook" | "discord" | "tiktok" | "slack" | "linkedin" | "github" | `connector:${string}`;
export interface AgentAccountConnection {
  /** Opaque, account-specific identity. Never a token, cookie, or secret. */
  readonly id: string;
  readonly label: string;
  readonly connected: boolean;
  readonly enabled: boolean;
  readonly kind: "connector" | "browser";
  readonly providerIdentifier?: string;
  readonly confirmation?: "provider" | "user";
}
export interface AgentAccountService {
  readonly id: AgentAccountServiceId;
  readonly name: string;
  readonly description: string;
  readonly category: "account" | "payments" | "social";
  readonly domain: string;
  readonly iconUrl?: string;
  readonly connections: readonly AgentAccountConnection[];
  readonly connectMethod: "oauth" | "browser" | "unavailable";
  readonly detail?: string;
}
export interface AgentSetupState {
  readonly agentId: string;
  readonly ownerAgentId: string;
  readonly phase: "not-started" | "in-progress" | "complete";
  readonly step: "connections" | "data" | "ready";
  readonly browserSignIn?: { readonly serviceId: AgentAccountServiceId; readonly sessionId: string; readonly url: string };
  readonly services: readonly AgentAccountService[];
  readonly warning?: string;
}
export interface AgentSetupActionArgs {
  readonly read: { readonly agentId: string };
  readonly begin: { readonly agentId: string };
  readonly setGrant: { readonly agentId: string; readonly serviceId: AgentAccountServiceId; readonly connectionId: string; readonly enabled: boolean };
  readonly connect: { readonly agentId: string; readonly serviceId: AgentAccountServiceId };
  readonly setStep: { readonly agentId: string; readonly step: "connections" | "data" | "ready" };
  readonly confirmBrowserSignIn: { readonly agentId: string; readonly serviceId: AgentAccountServiceId };
  readonly cancelBrowserSignIn: { readonly agentId: string };
  readonly finish: { readonly agentId: string };
}
export type AgentSetupAction = keyof AgentSetupActionArgs;
export interface AgentSetupBridge {
  dispatch<Action extends AgentSetupAction>(action: Action, args: AgentSetupActionArgs[Action]): Promise<AgentSetupState>;
}
