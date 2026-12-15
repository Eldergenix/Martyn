import { useEffect, useRef, useState } from "react";
import type { ProductionCoordinatorClient } from "../coordinator-client";
import { checkPraxaMessageAdmission } from "./praxa-message-delivery";

export function praxaUnconfirmedClientNonces(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is string => typeof item === "string" && item.length > 0 && item.length <= 512))].slice(0, 100);
}

export function PraxaChatDeliveryNotice({ client, accountSlot, agentId, nonces, onNotice }: {
  client: ProductionCoordinatorClient; accountSlot: string; agentId: string; nonces: readonly string[];
  onNotice: (message: string) => void;
}) {
  const [checking, setChecking] = useState(false);
  const scope = JSON.stringify([accountSlot, agentId, nonces]);
  const current = useRef(scope), generation = useRef(0);
  current.current = scope;
  useEffect(() => { setChecking(false); }, [scope]);
  useEffect(() => () => { generation.current++; }, []);
  const check = async () => {
    if (checking || !nonces[0]) return;
    const expected = generation.current;
    const isCurrent = () => current.current === scope && generation.current === expected;
    setChecking(true);
    try {
      const result = await checkPraxaMessageAdmission({ client, accountSlot, agentId, clientNonce: nonces[0] });
      if (isCurrent()) onNotice(result.status === "accepted" ? "Message accepted."
        : result.status === "rejected" ? "The message was rejected before admission. You can send it again."
          : "Delivery remains unconfirmed. The message has not been sent again.");
    } catch (error) { if (isCurrent()) onNotice(error instanceof Error ? error.message : String(error)); }
    finally { if (isCurrent()) setChecking(false); }
  };
  return <div className="sand-failed-send-actions sand-pvyfi4 sand-78zum5 sand-6s0dn4 sand-1a02dak sand-13a6bvl sand-11twubx sand-1om1abp" role="status">
    <span>Delivery unconfirmed</span>
    <button aria-label="Check message delivery" className="sand-y5h43f sand-19ji09o" type="button" disabled={checking} onClick={() => void check()}>{checking ? "Checking…" : "Check"}</button>
  </div>;
}
