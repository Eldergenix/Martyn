import type { ProductionCoordinatorClient } from "../coordinator-client";

export class PraxaMessageDeliveryError extends Error {
  constructor(readonly code: "admission-unconfirmed" | "admission-rejected", message: string) { super(message); }
}

/** A deadline settles the composer even if a private control call ignores cancellation. */
export async function withPraxaMessageDeadline<T>(
  work: (signal: AbortSignal) => Promise<T>, timeoutMs = 75_000,
): Promise<T> {
  const controller = new AbortController();
  const error = new PraxaMessageDeliveryError("admission-unconfirmed", "Delivery unconfirmed. Check delivery before sending this message again.");
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { controller.abort(error); reject(error); }, timeoutMs);
  });
  try { return await Promise.race([work(controller.signal), deadline]); }
  finally { clearTimeout(timer!); }
}

export type PraxaMessageAdmission =
  | { status: "accepted"; acceptedAtMs: number }
  | { status: "rejected" }
  | { status: "unconfirmed" };

/** Recover the original identity through GET-only admission lookup; never dispatch a message here. */
export async function checkPraxaMessageAdmission(options: {
  client: Pick<ProductionCoordinatorClient, "call">; accountSlot: string | null; agentId: string; clientNonce: string;
  timeoutMs?: number;
}): Promise<PraxaMessageAdmission> {
  return withPraxaMessageDeadline(async signal => {
    const value = await options.client.call("promptAcceptanceStatus", {
      accountSlot: options.accountSlot, agentId: options.agentId, clientNonce: options.clientNonce,
    }, { signal });
    if (!value || typeof value !== "object") throw new Error("The original message's delivery status could not be read.");
    const result = value as Record<string, unknown>;
    if (result.outcome === "unknown-durability") return { status: "unconfirmed" };
    const record = result.record as Record<string, unknown> | undefined;
    if (result.outcome !== "found" || !record || record.accountSlot !== options.accountSlot
      || record.agentId !== options.agentId || record.clientNonce !== options.clientNonce) {
      throw new Error("The delivery result does not match the original message.");
    }
    if (record.status === "rejected") return { status: "rejected" };
    if (record.status === "accepted" && typeof record.acceptedAtMs === "number" && Number.isFinite(record.acceptedAtMs)) {
      return { status: "accepted", acceptedAtMs: record.acceptedAtMs };
    }
    return { status: "unconfirmed" };
  }, options.timeoutMs ?? 25_000);
}
