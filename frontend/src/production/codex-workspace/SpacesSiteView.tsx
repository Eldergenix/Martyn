import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { WorkspacePage } from "../../../../source/shared/workspace-content";
import { SpacesIcon } from "./SpacesIcon";
import { SpacesSitePreview } from "./SpacesSitePreview";
import { readSpacesSite, SPACES_SITE_HTML_LIMIT, type SpacesSiteService } from "./spaces-site-service";
import { hostingWorkPending, spacesSiteSlug, type SpacesSiteHosting } from "./spaces-site-hosting";
import "./spaces-site.css";

export interface SpacesSiteViewProps {
  readonly page: WorkspacePage;
  readonly service: SpacesSiteService;
  readonly onClose: () => void;
  readonly onOpenChat?: (agentId: string) => void | Promise<void>;
}

type SiteDocument = NonNullable<ReturnType<typeof readSpacesSite>>;
type ViewScope = { readonly pageId: string; readonly service: SpacesSiteService };
type ViewTab = "preview" | "source";
type HostingOperation = "publish" | "update-published" | "unpublish" | "refresh-hosting" | "approve-hosting" | "deny-hosting" | "continue-hosting" | "copy-link";
type ViewOperation = "check" | "save" | "chat" | HostingOperation;
const HOSTING_OPERATIONS = new Set<ViewOperation>(["publish", "update-published", "unpublish", "refresh-hosting", "approve-hosting", "deny-hosting", "continue-hosting", "copy-link"]);
interface ViewState {
  readonly scope: ViewScope;
  readonly resultPage: WorkspacePage | null;
  readonly source: string;
  readonly sourceBase: string;
  readonly sourceChangedElsewhere: boolean;
  readonly tab: ViewTab;
  readonly busy: ViewOperation | null;
  readonly error: string | null;
  readonly publicPanel: boolean;
  readonly slug: string;
  readonly hostingError: string | null;
  readonly linkCopied: boolean;
}

function initialState(scope: ViewScope, page: WorkspacePage): ViewState {
  const site = readSpacesSite(page);
  const html = site?.html ?? "";
  return { scope, resultPage: null, source: html, sourceBase: html, sourceChangedElsewhere: false, tab: "preview", busy: null, error: null,
    publicPanel: false, slug: site?.hosting?.slug ?? spacesSiteSlug(page.title, site?.requestKey ?? page.id), hostingError: null, linkCopied: false };
}

function siteStatus(site: SiteDocument, hasOutput: boolean): { title: string; description: string } {
  switch (site.status) {
    case "pending": return { title: "Checking delivery", description: hasOutput ? "Your saved site remains available while the next request is confirmed." : "Checking whether your site request reached its source chat." };
    case "generating": return { title: "Waiting for site file", description: hasOutput ? "Showing your saved site while the source chat prepares the next version." : "Your request was accepted. The finished HTML file will appear here when it is available." };
    case "outcome_unknown": return { title: "Request status unconfirmed", description: "Check the existing request or open the source chat to see its progress." };
    case "failed": return { title: hasOutput ? "The latest update needs attention" : "Your site needs attention", description: site.error || "Open the source chat for details, or check status again." };
    case "ready": return { title: "Site ready", description: "Your saved site is ready to preview and edit." };
  }
}

function exportSite(page: WorkspacePage, html: string): void {
  const name = (page.title || "Untitled site").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").replace(/\.html?$/i, "").trim().slice(0, 160) || "site";
  const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${name}.html`;
  document.body.append(link);
  try { link.click(); } finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1_000); }
}

function confirmedPublicUrl(hosting?: SpacesSiteHosting): string | null {
  if (hosting?.remote?.state !== "published" || !hosting.remote.url) return null;
  try {
    const url = new URL(hosting.remote.url);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? hosting.remote.url : null;
  } catch { return null; }
}

function hostingStatus(hosting?: SpacesSiteHosting): { label: string; description: string } | null {
  const attempt = hosting?.attempt;
  if (!attempt) return null;
  switch (attempt.status) {
    case "working": return { label: "Publication in progress", description: "Check publication to see the latest status." };
    case "continue": return { label: "Ready to continue", description: "Continue to complete the next step of this publication." };
    case "waiting_for_approval": return { label: "Approval required", description: "Review the requested action below before deciding." };
    case "outcome_unknown": return { label: "Publication outcome unconfirmed", description: "Check the existing publication to find out whether it completed." };
    case "completed": return { label: "Request completed", description: "The last confirmed publication state is shown above." };
    case "failed": return { label: "Publication needs attention", description: "Review the error below before trying again." };
    case "cancelled": return { label: "Publication cancelled", description: "The last confirmed publication state is shown above." };
  }
}

function PublicSitePanel({ site, slug, busy, dirty, canPublish, error, copied, onSlugChange, onAction, onClose }: {
  site: SiteDocument;
  slug: string;
  busy: ViewOperation | null;
  dirty: boolean;
  canPublish: boolean;
  error: string | null;
  copied: boolean;
  onSlugChange: (slug: string) => void;
  onAction: (action: HostingOperation) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const hosting = site.hosting;
  const remote = hosting?.remote;
  const attempt = hosting?.attempt;
  const pending = hostingWorkPending(hosting);
  const publicUrl = confirmedPublicUrl(hosting);
  const status = hostingStatus(hosting);
  const approval = attempt?.status === "waiting_for_approval" ? attempt.approval : undefined;
  useEffect(() => {
    const node = dialog.current;
    const before = document.activeElement;
    node?.showModal();
    return () => { node?.close(); if (before instanceof HTMLElement && before.isConnected) before.focus(); };
  }, []);

  return <dialog ref={dialog} className="sp-dialog sp-site-public-dialog" aria-labelledby={headingId} onCancel={onClose}>
    <header><h2 id={headingId}>Public site</h2><button type="button" className="sp-icon-button" aria-label="Close public site panel" onClick={onClose}><SpacesIcon name="close" /></button></header>
    <div className="sp-site-public-intro"><span className="sp-site-public-icon"><SpacesIcon name={publicUrl ? "globe" : "lock"} size={22} /></span><div><strong>{publicUrl ? "Available to anyone with the link" : "Publish your saved site"}</strong><p>{publicUrl ? "Updates become public when you publish them." : "Publishing makes the saved version of this site available to anyone with the link."}</p></div></div>

    {remote ? <div className="sp-site-public-state">
      <span>Last confirmed state</span>
      <strong>{publicUrl ? "Published" : remote.state === "published" ? "Public link unconfirmed" : remote.state === "unpublished" ? "Unpublished" : "Draft"}</strong>
    </div> : null}

    {publicUrl ? <div className="sp-site-public-link"><a href={publicUrl} target="_blank" rel="noopener noreferrer" title="Open public site">{publicUrl}</a><button type="button" className="sp-secondary" disabled={Boolean(busy)} onClick={() => onAction("copy-link")}>{copied ? "Copied" : "Copy link"}</button></div> : null}

    {!remote ? <label className="sp-site-public-slug">Site name in URL<input value={slug} onChange={event => onSlugChange(event.currentTarget.value)} disabled={pending || Boolean(busy)} autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="your-site" maxLength={63} /><span>Choose the name used in your public address.</span></label> : null}

    {status ? <div className={`sp-site-hosting-status${attempt?.status === "outcome_unknown" || attempt?.status === "failed" ? " needs-attention" : ""}`} role="status"><strong>{status.label}</strong><p>{status.description}</p></div> : null}
    {error || attempt?.error ? <p className="sp-site-hosting-error" role="alert">{error || attempt?.error}</p> : null}
    {dirty ? <p className="sp-site-public-note">{pending ? "Revert unsaved source changes to continue the current publication." : "Save or revert your source changes before publishing."}</p> : !canPublish && !publicUrl ? <p className="sp-site-public-note">Finish creating your site before publishing.</p> : null}

    {approval ? <section className="sp-site-hosting-approval" aria-label="Publication approval"><h3>Requested action</h3><p>{approval.summary}</p><div><button type="button" className="sp-secondary" disabled={Boolean(busy)} onClick={() => onAction("deny-hosting")}>{busy === "deny-hosting" ? "Denying…" : "Deny"}</button><button type="button" className="sp-primary" disabled={Boolean(busy) || dirty} onClick={() => onAction("approve-hosting")}>{busy === "approve-hosting" ? "Approving…" : "Approve"}</button></div></section> : null}

    <footer className="sp-site-public-actions">
      {hosting ? <button type="button" className="sp-quiet-button" disabled={Boolean(busy)} onClick={() => onAction("refresh-hosting")}><SpacesIcon name="refresh" className={busy === "refresh-hosting" ? "sp-site-checking" : undefined} />{busy === "refresh-hosting" ? "Checking…" : "Check publication"}</button> : null}
      {attempt?.status === "continue" ? <button type="button" className="sp-primary" disabled={Boolean(busy) || dirty} onClick={() => onAction("continue-hosting")}>{busy === "continue-hosting" ? "Continuing…" : attempt.requested === "unpublish" ? "Continue unpublishing" : "Continue publishing"}</button> : null}
      {!pending && remote?.state === "published" ? <><button type="button" className="sp-secondary" disabled={Boolean(busy)} onClick={() => onAction("unpublish")}>{busy === "unpublish" ? "Unpublishing…" : "Unpublish"}</button><button type="button" className="sp-primary" disabled={!canPublish || dirty || Boolean(busy)} onClick={() => onAction("update-published")}>{busy === "update-published" ? "Updating…" : "Update published site"}</button></> : null}
      {!pending && remote?.state !== "published" ? <button type="button" className="sp-primary" disabled={!canPublish || dirty || !slug.trim() || Boolean(busy)} onClick={() => onAction("publish")}>{busy === "publish" ? "Publishing…" : "Publish"}</button> : null}
    </footer>
    {copied ? <span className="sp-site-copy-feedback" role="status">Public link copied.</span> : null}
  </dialog>;
}

/** The service identity is account-scoped; changing it discards the previous account's view state. */
export function SpacesSiteView({ page, service, onClose, onOpenChat }: SpacesSiteViewProps) {
  const scope = useMemo<ViewScope>(() => ({ pageId: page.id, service }), [page.id, service]);
  const [state, setState] = useState(() => initialState(scope, page));
  const view = state.scope === scope ? state : initialState(scope, page);
  const liveScope = useRef<ViewScope | null>(scope);
  const operation = useRef<{ scope: ViewScope; token: symbol } | null>(null);
  const checkStatus = useRef<() => void>(() => {});
  const autoChecks = useRef<{ scope: ViewScope; requestKey?: string; count: number }>({ scope, count: 0 });
  const tabsId = useId();
  const activePage = view.resultPage && view.resultPage.updatedAt >= page.updatedAt ? view.resultPage : page;
  const site = useMemo(() => readSpacesSite(activePage), [activePage]);
  const savedHtml = site?.html ?? "";
  const hasOutput = Boolean(savedHtml.trim());
  const canEditSource = hasOutput && site?.status === "ready";
  const publicationPending = hostingWorkPending(site?.hosting);
  const publicUrl = confirmedPublicUrl(site?.hosting);
  const dirty = view.source !== savedHtml;
  const status = site ? siteStatus(site, hasOutput) : null;

  useLayoutEffect(() => {
    liveScope.current = scope;
    operation.current = null;
    setState(previous => previous.scope === scope ? previous : initialState(scope, page));
    return () => { if (liveScope.current === scope) liveScope.current = null; };
  }, [scope]);

  useEffect(() => {
    setState(previous => {
      if (previous.scope !== scope || previous.sourceBase === savedHtml) return previous;
      const hasEdits = previous.source !== previous.sourceBase;
      return {
        ...previous,
        source: hasEdits ? previous.source : savedHtml,
        sourceBase: savedHtml,
        sourceChangedElsewhere: hasEdits && previous.source !== savedHtml,
      };
    });
  }, [scope, savedHtml]);

  const update = (patch: Partial<ViewState>) => setState(previous => previous.scope === scope ? { ...previous, ...patch } : previous);

  const run = async (kind: ViewOperation) => {
    if (!site || liveScope.current !== scope || operation.current?.scope === scope) return;
    if (kind === "save" && (!canEditSource || publicationPending || !dirty || !view.source.trim() || view.source.length > SPACES_SITE_HTML_LIMIT)) return;
    if (kind === "chat" && (!site.agentId || !onOpenChat)) return;
    if ((kind === "publish" || kind === "update-published") && (!canEditSource || dirty || publicationPending)) return;
    if (kind === "publish" && !view.slug.trim()) return;
    if (kind === "unpublish" && (publicationPending || site.hosting?.remote?.state !== "published")) return;
    if (kind === "continue-hosting" && (dirty || site.hosting?.attempt?.status !== "continue")) return;
    if ((kind === "approve-hosting" || kind === "deny-hosting") && (site.hosting?.attempt?.status !== "waiting_for_approval" || !site.hosting.attempt.approval || kind === "approve-hosting" && dirty)) return;
    if (kind === "copy-link" && !publicUrl) return;
    const request = { scope, token: Symbol(kind) };
    operation.current = request;
    const hostingAction = HOSTING_OPERATIONS.has(kind);
    update(hostingAction ? { busy: kind, hostingError: null, linkCopied: false } : { busy: kind, error: null });
    const submittedSource = view.source;
    try {
      let result: WorkspacePage | null = null;
      if (kind === "check") result = await service.check(activePage);
      else if (kind === "save") result = await service.saveSource(activePage, submittedSource);
      else if (kind === "publish") result = await service.publish(activePage, view.slug.trim());
      else if (kind === "update-published") result = await service.updatePublished(activePage);
      else if (kind === "unpublish") result = await service.unpublish(activePage);
      else if (kind === "refresh-hosting") result = await service.refreshHosting(activePage);
      else if (kind === "continue-hosting") result = await service.continueHosting(activePage);
      else if (kind === "approve-hosting" || kind === "deny-hosting") result = await service.decideHosting(activePage, kind === "approve-hosting" ? "approve" : "deny");
      else if (kind === "copy-link") await navigator.clipboard.writeText(publicUrl!);
      else await onOpenChat!(site.agentId!);
      if (liveScope.current !== scope || operation.current !== request) return;
      setState(previous => {
        if (previous.scope !== scope) return previous;
        const saved = result ? readSpacesSite(result)?.html ?? "" : previous.sourceBase;
        const keepEdits = kind === "save" ? previous.source !== submittedSource : previous.source !== previous.sourceBase;
        return {
          ...previous,
          resultPage: result ?? previous.resultPage,
          source: keepEdits ? previous.source : saved,
          sourceBase: saved,
          sourceChangedElsewhere: kind === "save" ? false : previous.sourceChangedElsewhere || (keepEdits && saved !== previous.sourceBase && previous.source !== saved),
          busy: null,
          slug: result ? readSpacesSite(result)?.hosting?.slug ?? previous.slug : previous.slug,
          linkCopied: kind === "copy-link",
        };
      });
    } catch (error) {
      if (liveScope.current === scope && operation.current === request) {
        const message = error instanceof Error ? error.message : "The site could not be updated. Try again.";
        update(hostingAction ? { busy: null, hostingError: message } : { busy: null, error: message });
      }
    } finally {
      if (operation.current === request) operation.current = null;
    }
  };

  useLayoutEffect(() => { checkStatus.current = () => { void run("check"); }; });
  useEffect(() => {
    if (autoChecks.current.scope !== scope || autoChecks.current.requestKey !== site?.requestKey) autoChecks.current = { scope, requestKey: site?.requestKey, count: 0 };
    if (!site || !["pending", "generating"].includes(site.status) || site.error || view.error) return;
    const checks = autoChecks.current;
    const timer = window.setInterval(() => {
      if (checks.count >= 24) { window.clearInterval(timer); return; }
      if (document.visibilityState !== "visible" || liveScope.current !== scope || operation.current?.scope === scope) return;
      checks.count += 1;
      checkStatus.current();
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [scope, site?.requestKey, site?.status, site?.error, view.error]);

  const selectTab = (tab: ViewTab) => update({ tab });
  const handleTabKey = (event: KeyboardEvent<HTMLButtonElement>, tab: ViewTab) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "Home" ? "preview" : event.key === "End" ? "source" : tab === "preview" ? "source" : "preview";
    selectTab(next);
    document.getElementById(`${tabsId}-${next}`)?.focus();
  };

  return <section className="sp-site" aria-label={activePage.title || "Untitled site"}>
    <header className="sp-site-header">
      <div className="sp-site-heading">
        <button type="button" className="sp-icon-button" onClick={onClose} aria-label="Back to sites" title="Back to sites"><SpacesIcon name="arrow-left" /></button>
        <span className="sp-site-title"><SpacesIcon name="globe" /><h1 title={activePage.title}>{activePage.title || "Untitled site"}</h1></span>
      </div>
      <div className="sp-site-header-actions">
        {site?.agentId && onOpenChat ? <button type="button" className="sp-secondary" disabled={Boolean(view.busy)} onClick={() => void run("chat")}><SpacesIcon name="chat" />{view.busy === "chat" ? "Opening…" : "Open source chat"}</button> : null}
        <button type="button" className="sp-secondary" disabled={!hasOutput || site?.status !== "ready" || dirty || Boolean(view.busy)} title={dirty ? "Save your source changes before exporting" : "Export saved site as HTML"} onClick={() => {
          try { exportSite(activePage, savedHtml); } catch (error) { update({ error: error instanceof Error ? error.message : "Your site could not be exported." }); }
        }}>Export HTML</button>
        <button type="button" className="sp-primary" disabled={!site} aria-haspopup="dialog" onClick={() => update({ publicPanel: true, hostingError: null, linkCopied: false })}><SpacesIcon name="globe" />{publicUrl ? "Published" : "Publish"}</button>
      </div>
    </header>

    <div className="sp-site-toolbar">
      <div className="sp-tabs" role="tablist" aria-label="Site view">
        {(["preview", "source"] as const).map(tab => <button key={tab} type="button" id={`${tabsId}-${tab}`} role="tab" aria-selected={view.tab === tab} aria-controls={`${tabsId}-panel`} tabIndex={view.tab === tab ? 0 : -1} onClick={() => selectTab(tab)} onKeyDown={event => handleTabKey(event, tab)}>{tab === "preview" ? "Preview" : "Source"}</button>)}
      </div>
      <span className="sp-site-save-status" role="status">{view.busy === "save" ? "Saving…" : dirty ? "Unsaved changes" : hasOutput ? "Saved" : ""}</span>
      {view.tab === "source" && site ? <div className="sp-site-source-actions">
        <button type="button" className="sp-quiet-button" disabled={!dirty || Boolean(view.busy)} onClick={() => update({ source: savedHtml, sourceBase: savedHtml, sourceChangedElsewhere: false })}>Revert changes</button>
        <button type="button" className="sp-secondary" disabled={!canEditSource || publicationPending || !dirty || !view.source.trim() || Boolean(view.busy)} onClick={() => void run("save")}>{view.busy === "save" ? "Saving…" : "Save changes"}</button>
      </div> : null}
    </div>

    {view.error ? <div className="sp-site-message is-error" role="alert"><span>{view.error}</span><button className="sp-icon-button" type="button" aria-label="Dismiss error" onClick={() => update({ error: null })}><SpacesIcon name="close" /></button></div> : null}
    {site && status && site.status !== "ready" ? <div className={`sp-site-message sp-site-progress${site.status === "failed" || site.status === "outcome_unknown" ? " needs-attention" : ""}`} role="status">
      <div><strong>{status.title}</strong><p>{status.description}</p>{site.error && site.status !== "failed" ? <p className="sp-site-status-error" role="alert">{site.error}</p> : null}</div>
      <button type="button" className="sp-secondary" disabled={Boolean(view.busy)} onClick={() => void run("check")}><SpacesIcon name="refresh" className={view.busy === "check" ? "sp-site-checking" : undefined} />{view.busy === "check" ? "Checking…" : "Check status"}</button>
    </div> : null}
    {view.sourceChangedElsewhere && dirty ? <div className="sp-site-message" role="status">A newer saved version is available. Your source edits have been kept.</div> : null}

    <div id={`${tabsId}-panel`} className={`sp-site-content is-${view.tab}`} role="tabpanel" aria-labelledby={`${tabsId}-${view.tab}`} tabIndex={0}>
      {view.tab === "source" && site ? <>
        <label className="sp-site-source-label" htmlFor={`${tabsId}-html`}>HTML source <span>{publicationPending ? "Finish the current publication before saving source changes." : canEditSource ? "Save changes to update the preview." : "Source becomes editable when your site is ready."}</span></label>
        <textarea id={`${tabsId}-html`} className="sp-site-source" value={view.source} readOnly={!canEditSource} maxLength={SPACES_SITE_HTML_LIMIT} onChange={event => update({ source: event.currentTarget.value })} placeholder="<!doctype html>" spellCheck={false} autoCapitalize="off" autoCorrect="off" aria-label="Site HTML source" onKeyDown={event => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") { event.preventDefault(); void run("save"); } }} />
      </> : hasOutput ? <SpacesSitePreview html={savedHtml} title={activePage.title || "Untitled site"} /> : <div className="sp-site-empty">
        <span className="sp-site-empty-icon"><SpacesIcon name="globe" size={28} /></span>
        <h2>{site ? "Your site preview will appear here" : "Site preview is unavailable"}</h2>
        <p>{site ? "Check status when your site is ready, or open the source chat to continue working." : "This item does not contain a saved site document."}</p>
        {site?.prompt ? <blockquote>{site.prompt}</blockquote> : null}
      </div>}
    </div>
    {view.publicPanel && site ? <PublicSitePanel site={site} slug={view.slug} busy={view.busy} dirty={dirty} canPublish={canEditSource} error={view.hostingError} copied={view.linkCopied} onSlugChange={slug => update({ slug, hostingError: null })} onAction={kind => void run(kind)} onClose={() => update({ publicPanel: false })} /> : null}
  </section>;
}
