import { useEffect, useRef, useState } from "react";
import { chatProviders, type Model, type NullwrightBridge } from "../../../../source/shared/nullwright";
import type { SecurityRun, SecurityState } from "../../../../source/shared/security";
import type { Chats } from "../chat/useChats";

const empty: SecurityState = { targets: [], scans: [], findings: [], fixes: [] };

/** The Findings data, kept current by the main process. */
export function useSecurity(bridge: NullwrightBridge) {
  const [state, setState] = useState<SecurityState>(empty);
  const [ready, setReady] = useState(false);
  const [issue, setIssue] = useState("");
  useEffect(() => {
    let alive = true;
    const unsubscribe = bridge.onSecurity(next => { if (alive) { setState(next); setReady(true); } });
    bridge.security().then(next => { if (alive) { setState(next); setReady(true); } },
      err => { if (alive) { setIssue(err instanceof Error ? err.message : String(err)); setReady(true); } });
    return () => { alive = false; unsubscribe(); };
  }, [bridge]);
  return { state, ready, issue };
}

/** Models that get Nullwright's tools in a reply: API routes, not CLI subscriptions or shared free models. */
export function scanCapable(model: Model) {
  return chatProviders.includes(model.provider) && model.provider !== "claude" && model.provider !== "codex" &&
    model.source !== "cli" && model.source !== "sponsored";
}

/**
 * Runs the replies the Findings page queues: each scan or fix gets a chat of its own, answered
 * by the model the user chose. When the reply ends, the main process closes whatever it left open.
 */
export function useSecurityRuns(bridge: NullwrightBridge, chats: Chats, models: Model[]) {
  const latest = useRef({ chats, models });
  latest.current = { chats, models };
  useEffect(() => {
    if (!chats.ready) return;
    let alive = true;
    const seen = new Set<string>();
    async function run(item: SecurityRun) {
      if (!alive || seen.has(item.id)) return;
      seen.add(item.id);
      const { chats, models } = latest.current;
      const model = models.find(m => m.id === item.modelId && scanCapable(m));
      try {
        if (!model) {
          await bridge.endedSecurityRun(item.id, { ok: false, detail: "The chosen model isn't connected, or can't use Nullwright's tools." });
          return;
        }
        // Taken off the main process's list first, so a reload can't start it twice.
        await bridge.startedSecurityRun(item.id);
        await chats.send(model, { kind: "Chat", permission: "Manual", sources: [], council: [] }, { threadId: item.chatId, prompt: item.prompt });
        const turn = latest.current.chats.threadById(item.chatId)?.turns.at(-1);
        const ok = !!turn && turn.status !== "failed" && turn.status !== "stopped" && turn.status !== "pending";
        await bridge.endedSecurityRun(item.id, { ok, ...!ok && { detail: turn?.detail || "The reply didn't start." } });
      } catch (err) {
        await bridge.endedSecurityRun(item.id, { ok: false, detail: err instanceof Error ? err.message : String(err) }).catch(() => undefined);
      }
    }
    const unsubscribe = bridge.onSecurityRun(item => void run(item));
    void bridge.securityRuns().then(list => list.forEach(item => void run(item)), () => undefined);
    return () => { alive = false; unsubscribe(); };
  }, [bridge, chats.ready]);
}
