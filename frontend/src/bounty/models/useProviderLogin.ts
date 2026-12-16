import { useEffect, useRef, useState } from "react";
import type { LoginOptions, LoginProvider, NullwrightBridge, Provider } from "../../../../source/shared/nullwright";

export function supportsLogin(provider: Provider): provider is LoginProvider {
  return ["claude", "codex", "openrouter", "huggingface", "litellm", "cloudflare", "vercel"].includes(provider);
}

export function useProviderLogin(bridge: NullwrightBridge) {
  const [provider, setProvider] = useState<LoginProvider>();
  const [code, setCode] = useState("");
  const active = useRef<LoginProvider | undefined>(undefined);
  function cancel() {
    if (active.current) void bridge.cancelSignIn(active.current);
  }
  useEffect(() => () => {
    if (active.current) void bridge.cancelSignIn(active.current);
  }, [bridge]);
  async function start(next: LoginProvider, options: LoginOptions = {}) {
    active.current = next;
    setProvider(next);
    const unsubscribe = next === "huggingface" ? bridge.onDeviceCode(setCode) : undefined;
    try { return await bridge.signIn(next, options); }
    finally {
      unsubscribe?.();
      active.current = undefined;
      setProvider(undefined);
      setCode("");
    }
  }
  return { start, cancel, pending: !!provider, status: code ? "Enter " + code + " on Hugging Face to continue." :
    "Finish signing in with your provider in the browser." };
}
