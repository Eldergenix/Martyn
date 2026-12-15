import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { CodexPage } from "./WorkspaceNavigation";
import "./page-insights.css";

export type PageInsightsId = CodexPage | "org-chart" | "profile";
export type PageInsightsStatus = "ready" | "loading" | "error";

const PAGE_LABELS: Record<PageInsightsId, string> = {
  home: "Home", space: "Space", studio: "Studio", calendar: "Calendar",
  scheduled: "Scheduled", plugins: "Plugins", projects: "Agents", "org-chart": "Agent network", profile: "Profile",
};

interface InsightsContextValue {
  ownerKey: string | null;
  pageId: PageInsightsId | null;
  scopeKey: string;
  host: HTMLDivElement | null;
  registerHost(scopeKey: string, element: HTMLDivElement | null): void;
}

const InsightsContext = createContext<InsightsContextValue | null>(null);

/** The page retains its data and actions; the shell provides only a portal host. */
export function PageInsightsProvider({ ownerKey, pageId, children }: {
  ownerKey: string | null;
  pageId: PageInsightsId | null;
  children: ReactNode;
}) {
  const scopeKey = JSON.stringify([ownerKey, pageId]);
  const [host, setHost] = useState<{ scopeKey: string; element: HTMLDivElement } | null>(null);
  const registerHost = useCallback((nextScope: string, element: HTMLDivElement | null) => {
    setHost((current) => element == null
      ? current?.scopeKey === nextScope ? null : current
      : current?.scopeKey === nextScope && current.element === element ? current : { scopeKey: nextScope, element });
  }, []);
  const value = useMemo<InsightsContextValue>(() => ({
    ownerKey, pageId, scopeKey, registerHost,
    host: ownerKey != null && host?.scopeKey === scopeKey ? host.element : null,
  }), [ownerKey, pageId, scopeKey, registerHost, host]);

  // Account changes release page-local readers/actions before attaching a new
  // owner. A delayed old host cleanup cannot clear a newer scoped host.
  return <InsightsContext.Provider key={ownerKey ?? "signed-out"} value={value}>{children}</InsightsContext.Provider>;
}

/** Render this as the Insights tab's body. Its ref owns host acquisition/release. */
export function PageInsightsFrame() {
  const context = useContext(InsightsContext);
  const scopeKey = context?.scopeKey ?? "unscoped";
  const registerHost = context?.registerHost;
  const attach = useCallback((element: HTMLDivElement | null) => registerHost?.(scopeKey, element), [registerHost, scopeKey]);
  const label = context?.pageId ? PAGE_LABELS[context.pageId] : "Page";
  return <div className="cw-page-insights-host" ref={attach} data-page-id={context?.pageId ?? undefined}>
    <div className="cw-page-insights-fallback" role="status" aria-live="polite">
      <strong>{label} insights</strong>
      <p>{context?.ownerKey == null ? "Sign in to view details and guidance for this page."
        : context.pageId == null ? "Open a page to view its details and guidance."
          : `Loading ${label.toLocaleLowerCase()} details…`}</p>
    </div>
  </div>;
}

export interface PageInsightsProps {
  pageId: PageInsightsId;
  title: string;
  subtitle?: ReactNode;
  status?: PageInsightsStatus;
  error?: string | null;
  actions?: ReactNode;
  children?: ReactNode;
}

/** Place beside the page's existing state-driven JSX; no parent node registration. */
export function PageInsights({ pageId, title, subtitle, status = "ready", error, actions, children }: PageInsightsProps) {
  const context = useContext(InsightsContext);
  if (context?.ownerKey == null || context.pageId !== pageId || context.host == null) return null;
  return createPortal(<aside className="cw-page-insights" aria-label={`${title} insights`} data-page-id={pageId} data-status={status}>
    <header className="cw-page-insights__header">
      <div><h2>{title}</h2>{subtitle != null ? <p className="cw-page-insights__caption">{subtitle}</p> : null}</div>
      {actions != null ? <div className="cw-page-insights__actions">{actions}</div> : null}
    </header>
    {status === "loading" ? <p className="cw-page-insights__caption" role="status" aria-live="polite">Updating page details…</p> : null}
    {status === "error" ? <p className="cw-page-insights__error" role="alert">{error || "Page details could not be loaded."}</p> : null}
    {children}
  </aside>, context.host, context.scopeKey);
}
