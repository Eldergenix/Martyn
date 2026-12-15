import { useEffect, useState } from "react";

/** Match the native accountCacheScope without changing page/transcript identities. */
export function useSpacesAccountScope(accountKey: string | null): string | null {
  const [scope, setScope] = useState<{ accountKey: string; value: string } | null>(null);
  useEffect(() => {
    let cancelled = false;
    setScope(null);
    if (accountKey) void crypto.subtle.digest("SHA-256", new TextEncoder().encode(accountKey)).then(digest => {
      if (!cancelled) setScope({ accountKey, value: Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("") });
    }).catch(() => { if (!cancelled) setScope(null); });
    return () => { cancelled = true; };
  }, [accountKey]);
  return scope?.accountKey === accountKey ? scope.value : null;
}
