import { GATEWAY_API_PREFIX, GATEWAY_AUTH_SCHEME } from "../../shared/gateway-wire.js";
import type { GatewayConnection } from "../../node-agent-coordinator/gateway/gateway-client.js";

function row(value: unknown): Record<string, unknown> | undefined { return value != null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined; }
function callKey(value: unknown): string | undefined {
  const record = row(value);
  return typeof record?.agentId === "string" && typeof record.sessionId === "string" && typeof record.callId === "string" ? `${record.agentId}\0${record.sessionId}\0${record.callId}` : undefined;
}

/** Cancellation/terminal settlement may outlive account disposal; new actions cannot. */
export function createBackgroundAutomationCleanup(fetchImpl: typeof fetch = fetch) {
  const runs = new Map<string, { method: string; connection: GatewayConnection }>(), calls = new Map<string, GatewayConnection>();
  const attempted = new Set<string>();
  return {
    retainRun(runToken: string, connection: GatewayConnection): void { runs.set(runToken, { method: "finishRoutedAutomationRun", connection }); },
    retainTimelineWake(runToken: string, connection: GatewayConnection): void { runs.set(runToken, { method: "finishRoutedTimelineEventWake", connection }); },
    retainComputerCall(args: unknown, connection: GatewayConnection): void { const key = callKey(args); if (key != null) calls.set(key, connection); },
    forgetComputerCall(args: unknown): void { const key = callKey(args); if (key != null) calls.delete(key); },
    async dispatch(method: string, args: unknown): Promise<{ handled: boolean; value?: unknown }> {
      const value = row(args);
      const token = ["finishRoutedAutomationRun", "finishRoutedTimelineEventWake"].includes(method) && typeof value?.runToken === "string" ? value.runToken : undefined;
      const key = method === "cancelOpenAIComputerCall" ? callKey(args) : undefined;
      const attemptKey = token == null ? key == null ? undefined : `call:${key}` : `run:${token}`;
      if (attemptKey != null && attempted.has(attemptKey)) throw new Error("This routine cleanup was already attempted. Its result must not be guessed or repeated.");
      const owned = token == null ? undefined : runs.get(token);
      const connection = token == null ? key == null ? undefined : calls.get(key) : owned?.method === method ? owned.connection : undefined;
      if (connection == null) return { handled: false };
      // Claim once before the request. A lost response does not authorize a retry.
      if (token != null) runs.delete(token); if (key != null) calls.delete(key);
      attempted.add(attemptKey!); if (attempted.size > 2_000) attempted.delete(attempted.values().next().value!);
      const url = new URL(connection.baseUrl);
      if (url.username || url.password || (url.protocol !== "https:" && !(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)))) throw new Error("Invalid original routine cleanup connection.");
      const headers = { "content-type": "application/json", ...connection.headers, ...(connection.token == null ? {} : { authorization: `${GATEWAY_AUTH_SCHEME} ${connection.token}` }) };
      const body = token == null ? { agentId: value!.agentId, sessionId: value!.sessionId, callId: value!.callId } : args;
      const response = await fetchImpl(`${connection.baseUrl}${GATEWAY_API_PREFIX}/${method}`, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(8_000), redirect: "error" });
      if (!response.ok) throw new Error("The interrupted routine's final state could not be confirmed. Open Praxa before running it again.");
      return { handled: true, value: await response.json() };
    },
  };
}
