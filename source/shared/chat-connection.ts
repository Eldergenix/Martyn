/** Observation availability is separate from admission and the outcome of a turn. */
export interface ChatConnectionFailure {
  readonly kind: "chat-connection";
  readonly state: "unavailable";
  readonly reason: "computer" | "session" | "access" | "connection";
  /** The observed agent, independent of submission and operation identities. */
  readonly agentId?: string;
  /** A retry is observing the same chat; it has not recovered access yet. */
  readonly retrying?: true;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

export function parseChatConnectionFailure(value: unknown): ChatConnectionFailure | undefined {
  const input = record(value);
  if (input?.kind !== "chat-connection" || input.state !== "unavailable" || typeof input.reason !== "string"
    || !["computer", "session", "access", "connection"].includes(input.reason)) return undefined;
  if (input.agentId !== undefined && (typeof input.agentId !== "string" || !input.agentId.length || input.agentId.length > 512)) return undefined;
  if (input.retrying !== undefined && input.retrying !== true) return undefined;
  return { kind: "chat-connection", state: "unavailable", reason: input.reason as ChatConnectionFailure["reason"],
    ...(typeof input.agentId === "string" ? { agentId: input.agentId } : {}), ...(input.retrying === true ? { retrying: true } : {}) };
}

/** Only classify structured status/code fields; never expose provider error text. */
export function classifyChatConnectionFailure(value: unknown, agentId?: string): ChatConnectionFailure {
  const error = record(value), bodyError = record(record(error?.body)?.error);
  const code = error?.code ?? bodyError?.code;
  const reason = error?.status === 401 ? "session"
    : code === "computer_generation_fenced" ? "computer"
    : error?.status === 403 ? "access" : "connection";
  return { kind: "chat-connection", state: "unavailable", reason, ...(agentId === undefined ? {} : { agentId }) };
}

export function chatConnectionFailureCopy(failure: ChatConnectionFailure): { title: string; detail: string } {
  const detail = failure.reason === "computer"
    ? "The Computer connection is unavailable. Check Computer details, then retry this chat."
    : failure.reason === "session"
      ? "Your account session needs to be refreshed. Sign in again, then retry this chat."
      : failure.reason === "access"
        ? "Praxa couldn't access this chat. Check your account permissions, then retry."
        : "Praxa couldn't connect to this chat. Retry to load the latest updates.";
  return { title: "Chat unavailable", detail };
}

/** Unknown entry ownership pauses conservatively; exact healthy agents keep streaming. */
export function chatConnectionState(failures: readonly ChatConnectionFailure[], agentId?: string): "unavailable" | "reconnecting" | undefined {
  const scoped = failures.filter(failure => failure.agentId == null || agentId == null || failure.agentId === agentId);
  return scoped.some(failure => !failure.retrying) ? "unavailable" : scoped.length ? "reconnecting" : undefined;
}
