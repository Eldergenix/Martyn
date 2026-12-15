import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { MessageMarkdownLinkLabel, MessageMarkdownLinkTooltip } from "./message-markdown-renderer";
import { parseAllowedExternalUrl } from "../../../../../../source/shared/external-url-policy";
import "./transcript-utility-parity.css";

export const MessageLinkContext = createContext<((url: string) => void | Promise<unknown>) | undefined>(undefined);

export function MessageLink({ href, children, title, breakable = false }: { href: string; children: ReactNode; title?: string; breakable?: boolean }) {
  const open = useContext(MessageLinkContext);
  const owner = useMemo(() => ({ href, open, active: true }), [href, open]);
  const request = useRef<{ owner: typeof owner } | null>(null);
  const [state, setState] = useState<{ owner: typeof owner; status: "opening" | "error" } | null>(null);
  useLayoutEffect(() => {
    owner.active = true;
    return () => { owner.active = false; if (request.current?.owner === owner) request.current = null; };
  }, [owner]);
  const activate = (event: MouseEvent<HTMLAnchorElement>) => {
    const invoke = owner.open;
    if (event.defaultPrevented || !owner.active) return;
    const allowed = parseAllowedExternalUrl(owner.href) != null;
    if (!invoke && allowed) return;
    event.preventDefault();
    if (request.current?.owner === owner) return;
    const pending = { owner }; request.current = pending;
    setState({ owner, status: "opening" });
    const current = () => owner.active && request.current === pending;
    // Native generic links also reject browser-skill at their real open owner.
    // Keep the authored destination; neither display metadata nor confirmation
    // can expand the desktop's registered protocol policy.
    void Promise.resolve().then(() => current() ? allowed && invoke ? invoke(owner.href) : false : undefined)
      .then(result => { if (current()) setState(result === false ? { owner, status: "error" } : null); })
      .catch(() => { if (current()) setState({ owner, status: "error" }); })
      .finally(() => { if (request.current === pending) request.current = null; });
  };
  return <><MessageMarkdownLinkTooltip href={href}><a className="sand-markdown-link cw-inline-reference-focus sand-l1v4ol sand-krqix3 sand-1sur9pj" href={href} title={title} rel="noopener noreferrer" target="_blank" aria-busy={state?.owner === owner && state.status === "opening" || undefined}
    onClick={event => { if (event.button === 0) activate(event); }}
    onAuxClick={event => { if (event.button === 1) activate(event); }}><MessageMarkdownLinkLabel breakable={breakable}>{children}</MessageMarkdownLinkLabel></a></MessageMarkdownLinkTooltip>{state?.owner === owner && state.status === "error" ? <span className="sand-message-link-error" role="alert">Could not open the link. Try again.</span> : null}</>;
}
