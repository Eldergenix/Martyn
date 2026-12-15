import { useEffect, useState } from "react";
import type { AgentDesktopBridge } from "../../recovered/contracts/desktop-bridge";
import type { ProductionCoordinatorClient } from "../coordinator-client";
import type { SandBoxRuntime } from "../../../../source/shared/box-runtime";

export const PRAXA_RUNTIME_CHANGED = "praxa-computer-runtime-changed";

/** Account changes and coordinator reconnects invalidate the selected file/Computer surface. */
export function usePraxaRuntime(bridge: AgentDesktopBridge, client: ProductionCoordinatorClient | null, accountKey: string | null) {
  const [snapshot, setSnapshot] = useState<{ accountKey: string | null; mode: SandBoxRuntime | null }>({ accountKey: null, mode: null });
  useEffect(() => {
    let live = true, revision = 0;
    const refresh = () => {
      const request = ++revision;
      if (!bridge.getBoxRuntime) { setSnapshot({ accountKey, mode: "remote" }); return; }
      void bridge.getBoxRuntime().then(value => {
        if (live && request === revision) setSnapshot({ accountKey, mode: value.mode });
      }).catch(() => { if (live && request === revision) setSnapshot({ accountKey, mode: null }); });
    };
    refresh();
    window.addEventListener(PRAXA_RUNTIME_CHANGED, refresh);
    const stop = client?.subscribeTransport(state => { if (state === "connected" || state === "down") refresh(); });
    return () => { live = false; revision++; stop?.(); window.removeEventListener(PRAXA_RUNTIME_CHANGED, refresh); };
  }, [bridge, client, accountKey]);
  return snapshot.accountKey === accountKey ? snapshot.mode : null;
}
