import { useEffect, useRef, useState } from "react";
import type { WorkspaceCollaborationAccount, WorkspaceCollaborationDocumentSummary, WorkspaceCollaborationTransport } from "../../../../source/shared/workspace-collaboration";
import { SpacesIcon } from "./SpacesIcon";

export function SpacesSharedLibrary({ transport, query, onConnect, onOpen }: {
  transport: WorkspaceCollaborationTransport | null; query: string; onConnect(): void;
  onOpen(accountId: string, documentId: string): Promise<void>;
}) {
  const [accounts, setAccounts] = useState<readonly WorkspaceCollaborationAccount[]>([]);
  const [accountId, setAccountId] = useState("");
  const [documents, setDocuments] = useState<readonly WorkspaceCollaborationDocumentSummary[]>([]);
  const [cursor, setCursor] = useState<string>();
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const current = useRef(0), active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; current.current++; }; }, []);
  useEffect(() => {
    let cancelled = false;
    current.current++;
    setDocuments([]); setCursor(undefined); setAccountId(""); setAccounts([]); setError("");
    if (!transport) { setBusy(false); return; }
    setBusy(true);
    void transport.request("accounts", {}).then(value => { if (active.current && !cancelled) { setAccounts(value.accounts); if (value.accounts.length === 1) setAccountId(value.accounts[0]!.id); } }).catch(failure => { if (active.current && !cancelled) setError(String(failure)); }).finally(() => { if (active.current && !cancelled) setBusy(false); });
    return () => { cancelled = true; };
  }, [transport]);
  const load = async (append: boolean) => {
    if (!transport || !accountId) return;
    const request = ++current.current;
    setBusy(true); setError("");
    try {
      const result = await transport.request("listShared", { accountId, ...(append && cursor ? { pageToken: cursor } : {}) });
      if (active.current && request === current.current) { setDocuments(previous => [...new Map([...(append ? previous : []), ...result.documents].map(document => [document.id, document])).values()]); setCursor(result.nextPageToken); }
    } catch (failure) { if (active.current && request === current.current) setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { if (active.current && request === current.current) setBusy(false); }
  };
  useEffect(() => { setDocuments([]); setCursor(undefined); if (accountId) void load(false); else current.current++; }, [accountId, transport]);
  const visible = documents.filter(document => !query || document.title.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  return <section className="sp-shared-library" aria-label="Pages shared with you">
    <div className="sp-shared-toolbar"><label>Google account<select aria-label="Shared pages account" value={accountId} disabled={busy} onChange={event => setAccountId(event.currentTarget.value)}><option value="">Choose an account</option>{accounts.map(account => <option key={account.id} value={account.id}>{account.label}</option>)}</select></label><button className="sp-secondary" type="button" disabled={busy || !accountId} onClick={() => void load(false)}>Refresh</button></div>
    {error ? <p className="sp-inline-message" role="alert">{error}</p> : null}
    {visible.length ? <div className="sp-items sp-items--list"><div className="sp-table-heading"><span>Name</span><span>Source</span><span>Last activity</span></div>{visible.map(document => <div className="sp-item" key={document.id}><button className="sp-item-open" type="button" disabled={busy} onClick={() => { setBusy(true); setError(""); void onOpen(accountId, document.id).catch(failure => { if (active.current) setError(String(failure)); }).finally(() => { if (active.current) setBusy(false); }); }}><span className="sp-item-name"><span className="sp-file-icon"><SpacesIcon name="page"/></span><span className="sp-item-title">{document.title}</span></span><span className="sp-item-source">Google Drive</span><span className="sp-item-date">{document.updatedAt ? new Date(document.updatedAt).toLocaleDateString() : "—"}</span></button></div>)}</div>
      : <div className="sp-empty" role="status"><SpacesIcon name="page" size={30}/><h2>{busy ? "Loading shared pages…" : !accounts.length ? "Connect your shared pages" : query ? "No matching pages" : "No shared pages yet"}</h2><p>{!accounts.length ? "Connect Google Drive and Google Docs to share pages and work together." : !accountId ? "Choose the account your pages were shared with." : "Pages shared through Space will appear here."}</p>{!accounts.length && !busy ? <button className="sp-secondary" type="button" onClick={onConnect}>Manage connections</button> : null}</div>}
    {cursor ? <button className="sp-secondary" type="button" disabled={busy} onClick={() => void load(true)}>{busy ? "Loading…" : "Show more"}</button> : null}
  </section>;
}
