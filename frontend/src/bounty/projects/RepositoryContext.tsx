import { useEffect, useState } from "react";
import { ChevronRight, Search } from "lucide-react";
import type { NullwrightBridge } from "../../../../source/shared/nullwright";
import type { Resource } from "../../../../source/shared/extensions";
import type { VaultDocument, VaultImport } from "../../../../source/shared/vault";
import type { Project } from "../chat/history";
import { savedAddresses } from "../extensions/Extensions";
import { message } from "../reports";

type Files = NonNullable<Project["files"]>;
type Props = {
  bridge: Pick<NullwrightBridge, "importVault">;
  current: Files;
  limit: number;
  cancel(): void;
  add(files: Files, repository: string): void;
};

function filename(doc: VaultDocument) { return doc.source + "/" + doc.path; }

function driveDocument(resource: Resource) {
  const type = resource.mimeType.split(";")[0].trim().toLowerCase();
  if (type === "application/vnd.google-apps.folder" || /\/folders\//i.test(resource.uri)) return false;
  return /^application\/vnd\.google-apps\.(document|spreadsheet|presentation)$/.test(type) ||
    /^(gdrive|gdocs|google-?drive|google-?docs):\/\//i.test(resource.uri) ||
    /^https:\/\/(docs|drive)\.google\.com\//i.test(resource.uri);
}

type DriveSelection = { uri: string; name: string; text: string };
type DriveProps = Omit<Props, "bridge" | "add"> & {
  bridge: Pick<NullwrightBridge, "mcpAccounts" | "listResources" | "readResource">;
  add(files: Files): void;
};

export function DriveContext({ bridge, current, limit, cancel, add }: DriveProps) {
  const [addresses, setAddresses] = useState<string[]>();
  const [catalog, setCatalog] = useState<{ endpoint: string; rows: Resource[] }>();
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<DriveSelection[]>([]);
  const [preview, setPreview] = useState<DriveSelection>();
  const remaining = limit - [...current, ...selected].reduce((total, file) => total + file.text.length, 0);

  useEffect(() => {
    let active = true;
    const saved = savedAddresses();
    // Only local account labels are read on open. Contact a server only when chosen.
    bridge.mcpAccounts().then(accounts => {
      const remote = accounts.filter(account => account.method !== "environment").map(account => account.endpoint);
      if (active) setAddresses([...new Set([...remote, ...saved])]);
    }, err => {
      if (active) { setAddresses(saved); setError(message(err)); }
    });
    return () => { active = false; };
  }, [bridge]);

  async function list(endpoint: string) {
    if (pending) return;
    setPending(endpoint);
    setError("");
    try { setCatalog({ endpoint, rows: (await bridge.listResources(endpoint)).filter(driveDocument) }); }
    catch (err) { setError(message(err)); }
    finally { setPending(""); }
  }

  async function toggle(resource: Resource) {
    if (!catalog || pending) return;
    const { uri } = resource;
    setError("");
    if (selected.some(doc => doc.uri === uri)) {
      setSelected(selected.filter(doc => doc.uri !== uri));
      if (preview?.uri === uri) setPreview(undefined);
      return;
    }
    const name = "Google Drive/" + resource.name;
    if ([...current, ...selected].some(file => file.name === name)) {
      setError(name + " is already attached.");
      return;
    }
    setPending(uri);
    try {
      // Resource identifiers stay opaque and must belong to the selected server's catalog.
      const text = await bridge.readResource(catalog.endpoint, uri);
      if (!text.trim() || text.includes("\0")) throw new Error("The connector did not return readable text.");
      if (text.length > remaining) throw new Error(resource.name + " has " + text.length.toLocaleString() +
        " characters. Only " + remaining.toLocaleString() + " fit in this project.");
      const doc = { uri, name, text };
      setPreview(doc);
      setSelected([...selected, doc]);
    } catch (err) { setError(message(err)); }
    finally { setPending(""); }
  }

  const term = query.trim().toLowerCase();
  const matches = catalog?.rows.filter(row => row.name.toLowerCase().includes(term)) ?? [];
  return <div className="pj-repo">
    {!catalog ? <>
      <p>Choose a saved connector with a connected Google Drive account. It must list documents as resources.</p>
      {!addresses ? <p role="status">Loading connectors…</p> : !addresses.length ?
        <p role="status">No saved connectors. Manage connections in Settings → Connectors.</p> :
        <div className="pj-repo-files pj-drive-servers">
          {addresses.map(address => <button type="button" key={address} title={address} disabled={!!pending}
            onClick={() => void list(address)}><bdi>{address}</bdi><ChevronRight/></button>)}
        </div>}
      {pending && <p role="status">Listing documents…</p>}
    </> : <>
      <div className="pj-context-line">
        <span title={catalog.endpoint}>{catalog.endpoint}</span>
        <button type="button" disabled={!!pending} onClick={() => {
          setCatalog(undefined); setSelected([]); setPreview(undefined); setQuery(""); setError("");
        }}>Change</button>
      </div>
      {!catalog.rows.length ? <p role="status">This connector didn’t list any Google Drive documents.</p> : <>
        <p>Check a document to read its text. Added copies are shared with project models and won’t sync with Drive.</p>
        <label className="pj-filter"><Search/><input type="search" value={query} autoFocus aria-label="Search Drive documents"
          placeholder="Search documents" onChange={event => setQuery(event.target.value)}/></label>
        <div className="pj-repo-files" role="group" aria-label="Google Drive documents">
          {!matches.length && <p>No matching documents</p>}
          {matches.map(row => {
            const doc = selected.find(item => item.uri === row.uri);
            const disabled = !!pending || (!doc && remaining <= 0);
            return <div key={row.uri}>
              <input type="checkbox" aria-label={"Include " + row.name} checked={!!doc} disabled={disabled}
                onChange={() => void toggle(row)}/>
              <button type="button" title={row.name} disabled={disabled} aria-pressed={preview?.uri === row.uri}
                onClick={() => doc ? setPreview(doc) : void toggle(row)}>
                <bdi>{row.name}</bdi>
                <small>{pending === row.uri ? "Reading…" : doc ? doc.text.length.toLocaleString() + " chars" : "Select"}</small>
              </button>
            </div>;
          })}
        </div>
        {preview && <div key={preview.uri} className="pj-repo-preview">
          <bdi>{preview.name}</bdi><pre tabIndex={0} aria-label="Document preview">{preview.text}</pre>
        </div>}
      </>}
    </>}
    {error && <div role="alert">{error}</div>}
    <footer>
      {catalog && <small role="status">{remaining.toLocaleString()} characters left</small>}
      <button type="button" onClick={cancel}>{pending ? "Close" : "Cancel"}</button>
      {catalog && <button type="button" className="pj-browse-cta" disabled={!!pending || !selected.length || remaining < 0}
        onClick={() => add(selected.map(({ name, text }) => ({ name, text })))}>
        {selected.length ? "Add " + selected.length + (selected.length === 1 ? " file" : " files") : "Add files"}
      </button>}
    </footer>
  </div>;
}

export function RepositoryContext({ bridge, current, limit, cancel, add }: Props) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [snapshot, setSnapshot] = useState<VaultImport>();
  const [query, setQuery] = useState("");
  const [preview, setPreview] = useState<VaultDocument>();
  const [selected, setSelected] = useState<VaultDocument[]>([]);
  const attached = new Set(current.map(file => file.name));
  const remaining = limit - [...current, ...selected].reduce((total, file) => total + file.text.length, 0);
  const term = query.trim().toLowerCase();
  const matches = snapshot?.documents.filter(doc => doc.path.toLowerCase().includes(term)) ?? [];

  async function download() {
    if (busy || !url.trim() || snapshot) return;
    setBusy(true);
    setError("");
    try {
      // This bridge returns a bounded text snapshot. Nothing is written to the vault.
      const result = await bridge.importVault(url.trim());
      if (!result.documents.length) setError("No readable Markdown or text files were found. Try another public repository.");
      else {
        setSnapshot(result);
        setPreview(result.documents[0]);
      }
    } catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }

  if (!snapshot) return <form className="pj-repo" onSubmit={event => { event.preventDefault(); void download(); }}>
    <label className="pj-project-field">
      Public GitHub repository
      <input className="pj-repo-url" type="url" required autoFocus placeholder="https://github.com/owner/repository"
        value={url} disabled={busy} onChange={event => setUrl(event.target.value)}/>
    </label>
    <p>Download up to 500 Markdown and text files (12 MiB) for preview. Only the files you select will become project context.</p>
    {error && <div role="alert">{error}</div>}
    <footer>
      <button type="button" onClick={cancel}>{busy ? "Close" : "Cancel"}</button>
      <button type="submit" className="pj-browse-cta" disabled={busy || !url.trim()}>
        {busy ? "Downloading…" : "Download preview"}
      </button>
    </footer>
  </form>;

  return <div className="pj-repo">
    <div className="pj-context-line">
      <span dir="auto">{snapshot.documents[0].source}</span>
      <button type="button" onClick={() => {
        setSnapshot(undefined); setSelected([]); setPreview(undefined); setQuery("");
      }}>Change</button>
    </div>
    {Boolean(snapshot.skipped || snapshot.truncated) && <p role="status">
      {snapshot.truncated && "GitHub or the import limit cut this preview short. "}
      {snapshot.skipped > 0 && "Skipped " + snapshot.skipped + " unreadable or oversized files."}
    </p>}
    <label className="pj-filter"><Search/><input type="search" value={query} autoFocus aria-label="Search files"
      placeholder="Search files" onChange={event => setQuery(event.target.value)}/></label>
    <div className="pj-repo-files" role="group" aria-label="Repository files">
      {!matches.length && <p>No matching files</p>}
      {matches.map(doc => {
        const checked = selected.includes(doc);
        const reason = attached.has(filename(doc)) ? "Already added" : !checked && doc.text.length > remaining ? "Too large" : "";
        return <div key={doc.id}>
          <input type="checkbox" aria-label={"Include " + doc.path} checked={checked} disabled={!!reason}
            onChange={() => {
              setPreview(doc);
              setSelected(checked ? selected.filter(item => item !== doc) : [...selected, doc]);
            }}/>
          <button type="button" title={doc.path} aria-pressed={doc === preview} onClick={() => setPreview(doc)}>
            <bdi>{doc.path}</bdi><small>{reason || doc.text.length.toLocaleString() + " chars"}</small>
          </button>
        </div>;
      })}
    </div>
    {preview && <div key={preview.id} className="pj-repo-preview">
      <bdi>{preview.path}</bdi>
      <pre tabIndex={0} aria-label="File preview">{preview.text.slice(0, limit)}{preview.text.length > limit && "…"}</pre>
    </div>}
    <footer>
      <small role="status">{remaining.toLocaleString()} characters left</small>
      <button type="button" onClick={cancel}>Cancel</button>
      <button type="button" className="pj-browse-cta" disabled={!selected.length || remaining < 0}
        onClick={() => add(selected.map(doc => ({ name: filename(doc), text: doc.text })), snapshot.documents[0].source.split("/").pop() ?? "")}>
        {selected.length ? "Add " + selected.length + (selected.length === 1 ? " file" : " files") : "Add files"}
      </button>
    </footer>
  </div>;
}
