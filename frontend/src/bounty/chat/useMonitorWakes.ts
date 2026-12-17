import { useEffect, useRef } from "react";
import { chatProviders, type Model, type NullwrightBridge } from "../../../../source/shared/nullwright";
import { originChat, wakePrompt, type MonitorWake } from "../../../../source/shared/monitors";
import type { Chats } from "./useChats";

const busyRetry = 30_000;

/**
 * Starts a reply in the chat that created a monitor each time the monitor reports a change.
 * A monitor set up in Settings replies in a chat of its own, started with `selected` (the
 * model chosen in the chat box) at its first change. A chat that is still answering is retried
 * later. A deleted chat or a disconnected model pauses the monitor with the reason, shown in
 * Settings → Monitors.
 */
export function useMonitorWakes(bridge: NullwrightBridge, chats: Chats, models: Model[], selected: string) {
  const latest = useRef({ chats, models, selected });
  latest.current = { chats, models, selected };

  useEffect(() => {
    if (!chats.ready) return;
    let alive = true;
    let draining = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const queue: MonitorWake[] = [];

    function add(wake: MonitorWake) {
      if (queue.some(item => item.id === wake.id)) return;
      queue.push(wake);
      void drain();
    }

    async function drain() {
      if (draining) return;
      draining = true;
      try {
        while (alive && queue.length) {
          const wake = queue[0]!;
          const { chats, models, selected } = latest.current;
          const ownChat = originChat(wake.origin);
          const thread = ownChat ? chats.threadById(ownChat) : chats.threadOfTurn(wake.origin);
          if (ownChat && !thread) {
            const model = models.find(m => m.id === selected && chatProviders.includes(m.provider));
            queue.shift();
            if (!model) {
              await bridge.finishMonitorWake(wake.id, "Choose a chat model in the chat box, then resume the monitor.");
              continue;
            }
            await bridge.finishMonitorWake(wake.id);
            void chats.send(model, { kind: "Chat", permission: "Manual", sources: [], council: [] },
              { threadId: ownChat, prompt: wakePrompt(wake) });
            continue;
          }
          if (!thread || thread.archived) {
            queue.shift();
            await bridge.finishMonitorWake(wake.id, "Its chat was deleted or archived, so it was paused.");
            continue;
          }
          if (thread.turns.at(-1)?.status === "pending") {
            retry = setTimeout(() => void drain(), busyRetry);
            return;
          }
          const model = models.find(m => m.id === thread.modelId && chatProviders.includes(m.provider));
          if (!model) {
            queue.shift();
            await bridge.finishMonitorWake(wake.id, "Its chat's model isn't connected. Connect it, then resume the monitor.");
            continue;
          }
          queue.shift();
          // Taken off the main process's list first, so a reload can't start it twice.
          await bridge.finishMonitorWake(wake.id);
          void chats.send(model, { kind: "Chat", permission: thread.permission ?? "Manual", sources: [], council: [] },
            { threadId: thread.id, prompt: wakePrompt(wake) });
        }
      } catch {
        // The bridge call failed; the wake stays with the main process and is offered again on reload.
      } finally {
        draining = false;
      }
    }

    const unsubscribe = bridge.onMonitorWake(add);
    void bridge.monitorWakes().then(list => list.forEach(add), () => undefined);
    return () => { alive = false; unsubscribe(); if (retry) clearTimeout(retry); };
  }, [bridge, chats.ready]);
}
