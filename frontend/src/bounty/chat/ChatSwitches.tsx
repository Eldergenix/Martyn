import { Eraser, Lock } from "lucide-react";
import type { NullwrightBridge } from "../../../../source/shared/nullwright";
import { ThreadTip } from "./ThreadTip";
import { useChatSettings } from "./chatSettings";

type Props = {
  bridge: NullwrightBridge;
  /** Clean Slate shows only on a chat. Undefined hides it. */
  slate?: { on: boolean; toggle(): void };
  /** Private mode shows once a local model exists, or while it is on. */
  hasLocal: boolean;
  fail(message: string): void;
};

/** Clean Slate and Private, in the header left of the workspace actions. */
export function ChatSwitches({ bridge, slate, hasLocal, fail }: Props) {
  const [prefs, setPrefs] = useChatSettings(bridge);
  const privateMode = !!prefs?.privateMode;
  const slateLabel = slate?.on ? "Clean Slate is on: replies in this chat get no project memory, only this chat's messages."
    : "Clean Slate: send this chat without project memory, for a clean comparison of models.";
  const privateLabel = privateMode ? "Private mode is on: Martyn uses only models on this computer, with no web or cloud tools and no shell."
    : "Private mode: use only models on this computer, with no web or cloud tools.";
  if (!slate && !hasLocal && !privateMode) return null;
  return <div className="chatSwitches" role="group" aria-label="Chat privacy">
    {slate && <ThreadTip label={slateLabel}>
      <button type="button" className="subtle headerSwitch" aria-pressed={slate.on} aria-label={slateLabel} onClick={slate.toggle}>
        <Eraser aria-hidden="true"/>Clean Slate</button>
    </ThreadTip>}
    {(hasLocal || privateMode) && <ThreadTip label={privateLabel}>
      <button type="button" className="subtle headerSwitch" aria-pressed={privateMode} aria-label={privateLabel} disabled={!prefs}
        onClick={() => setPrefs({ privateMode: !privateMode }).catch(err => fail(err instanceof Error ? err.message : String(err)))}>
        <Lock aria-hidden="true"/>Private</button>
    </ThreadTip>}
  </div>;
}
