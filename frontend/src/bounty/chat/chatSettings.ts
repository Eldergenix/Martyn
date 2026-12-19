import { useCallback, useEffect, useState } from "react";
import type { ChatSettings } from "../../../../source/shared/chatSettings";
import type { NullwrightBridge } from "../../../../source/shared/nullwright";

/** Private mode, request preview and local reasoning effort. The main process keeps them and enforces them. */
export function useChatSettings(bridge: NullwrightBridge) {
  const [value, setValue] = useState<ChatSettings>();
  useEffect(() => {
    let active = true;
    bridge.chatSettings().then(next => { if (active) setValue(next); }).catch(() => undefined);
    const off = bridge.onChatSettings(next => { if (active) setValue(next); });
    return () => { active = false; off(); };
  }, [bridge]);
  const update = useCallback(async (change: Partial<ChatSettings>) => { setValue(await bridge.setChatSettings(change)); }, [bridge]);
  return [value, update] as const;
}
