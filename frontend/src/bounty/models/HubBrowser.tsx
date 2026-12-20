import { useEffect, useRef, useState } from "react";
import { ChevronDown, Cloud, Download, RefreshCw, Search, X } from "lucide-react";
import type { HubPage, HubResult, HubSearch } from "../../../../source/shared/gguf";
import type { NullwrightBridge } from "../../../../source/shared/nullwright";
import { message } from "../reports";
import { HubTransfer, weightSize, type HubControls } from "./HubInstaller";

const interval = 15000;
const downloads = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });

function useSearch(bridge: NullwrightBridge, query: string, sort: HubSearch["sort"]) {
  const [page, setPage] = useState<HubPage>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [updated, setUpdated] = useState("");
  const load = useRef<(more?: boolean) => void>(() => {});
  useEffect(() => {
    let disposed = false, pending = false, expanded = false;
    let cursor: string | undefined, timer: number;
    let last = 0;
    setPage(undefined);
    setError("");
    setBusy(true);
    setUpdated("");
    async function fetchPage(more = false) {
      if (pending || disposed || document.hidden || (more && !cursor)) return;
      pending = true;
      window.clearTimeout(timer);
      setBusy(true);
      try {
        const next = await bridge.searchHubModels({ query, sort, ...(more && cursor && { cursor }) });
        if (disposed) return;
        if (more) expanded = true;
        if (!expanded || more) cursor = next.cursor;
        const tail = cursor;
        const merge = expanded;
        setPage(prev => {
          if (!prev || !merge) return next;
          // New listings arrive at the front. Keep the cursor of the last page the user loaded.
          const previous = new Map(prev.rows.map(row => [row.repo, row]));
          const fresh = new Map(next.rows.map(row => [row.repo, row]));
          for (const id of fresh.keys()) previous.delete(id);
          return { ...next, cursor: tail, rows: more ? [...previous.values(), ...fresh.values()] : [...fresh.values(), ...previous.values()] };
        });
        setError("");
        setUpdated(new Date().toLocaleTimeString());
      } catch (err) {
        if (!disposed) setError(message(err));
      } finally {
        pending = false;
        if (!disposed) {
          setBusy(false);
          last = Date.now();
          timer = window.setTimeout(fetchPage, interval);
        }
      }
    }
    function resume() { if (!document.hidden && Date.now() - last > 1500) void fetchPage(); }
    load.current = fetchPage;
    timer = window.setTimeout(fetchPage, query ? 320 : 0);
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("focus", resume);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
      if (pending) bridge.cancelHubSearch();
    };
  }, [bridge, query, sort]);
  // A failed lookup may be several pages back. Retrying the first page would never reach it.
  async function retry(row: HubResult) {
    let replacement: HubResult;
    try { replacement = { ...row, plan: await bridge.inspectHubModel(row.repo), error: undefined }; }
    catch (err) { replacement = { ...row, error: message(err) }; }
    setPage(prev => prev && { ...prev, rows: prev.rows.map(item => item === row ? replacement : item) });
  }
  return { page, busy, updated, error, load, retry };
}

function HubRow({ row, controls, retry }: { row: HubResult; controls: HubControls; retry: (row: HubResult) => Promise<void> }) {
  const { hub, installed, choose, deploy } = controls;
  const { plan, repo } = row;
  const [file, setFile] = useState("");
  const [checking, setChecking] = useState(false);
  const local = installed.find(m => m.id === "local:llamacpp:" + (plan?.source ?? repo));
  const choices = plan?.choices ?? [];
  const choice = choices.find(c => c.file === file) ?? choices.find(c => !c.reason) ?? choices[0];
  const reason = plan?.reason ?? choice?.reason;
  const created = Date.parse(row.createdAt);
  const info = [row.task, Number.isFinite(created) && date.format(created), downloads.format(row.downloads) + " downloads", row.gated && "Gated"].filter(Boolean).join(" · ");
  const transferring = hub.progress && hub.plan?.source === plan?.source;
  return <li className="row mlRow hubRow">
    <div className="grow">
      <strong>{repo}</strong>
      <p>{info}</p>
      {plan && plan.source !== repo && <p>GGUF by {plan.source}</p>}
      {local ? <p className="ok">Installed · {local.label}</p> :
        (reason || row.error) && <p className="hubReason">{reason || row.error}</p>}
    </div>
    {local ? <button className="secondary" onClick={() => choose(local)}>Use in chat</button> :
      row.error || !plan ? <button className="secondary" disabled={checking}
        onClick={() => { setChecking(true); void retry(row).finally(() => setChecking(false)); }}>{checking ? "Checking…" : "Retry"}</button> : <>
        {choice && <select aria-label={"File for " + repo} title={choice.file} value={choice.file}
          disabled={!!transferring} onChange={event => setFile(event.target.value)}>
          {choices.map(c => <option key={c.file} value={c.file} title={c.file}>
            {c.quant} · {weightSize(c.bytes)}{c.reason && c.file !== choice.file ? " · Does not fit" : ""}
          </option>)}
        </select>}
        {reason || !choice ? <button className="secondary" onClick={() => deploy(repo)}
          title={"Review inference options for " + repo}><Cloud/>Deploy</button> :
          <button className="secondary" disabled={hub.busy} onClick={() => void hub.install(plan, choice)}
            title={"Install " + choice.file + " from " + plan.source}><Download/>{transferring ? "Installing…" : "Install"}</button>}
      </>}
  </li>;
}

export function HubBrowser({ bridge, ...controls }: HubControls & { bridge: NullwrightBridge }) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<HubSearch["sort"]>("createdAt");
  const { page, busy, error, updated, load, retry } = useSearch(bridge, query.trim(), sort);
  const refresh = () => load.current();
  const { hub } = controls;
  return <section aria-label="Hugging Face models" className="group modelLibrary hubBrowser">
    <div className="actions">
      <label className="search grow"><Search/>
        <input autoFocus type="text" aria-label="Search Hugging Face" placeholder="Search Hugging Face by model or author"
          value={query} onChange={e => setQuery(e.target.value)} maxLength={256} spellCheck={false}/>
        {query && <button className="icon" title="Clear search" onClick={() => setQuery("")}><X/></button>}
      </label>
      <select aria-label="Sort Hugging Face models" value={sort} onChange={e => setSort(e.target.value === "downloads" ? "downloads" : "createdAt")}>
        <option value="createdAt">Newest first</option><option value="downloads">Most downloaded</option>
      </select>
      <button className="icon" aria-label="Refresh Hugging Face" title="Refresh Hugging Face" disabled={busy} onClick={refresh}>
        <RefreshCw className={busy ? "spin" : ""}/>
      </button>
    </div>
    <div className="hubSummary">
      <p>{page && <>{Math.round(page.memoryGB)} GB memory{page.freeDiskGB !== undefined && " · " + Math.floor(page.freeDiskGB) + " GB free"}</>}</p>
      <p>{updated && "Updated " + updated + " · "}Refreshes every {interval / 1000}s</p>
    </div>
    {hub.progress && <div className="hubInstall"><HubTransfer hub={hub}/></div>}
    {hub.error && <p role="alert">{hub.error}</p>}
    {error && <p role="alert">{error} <button className="subtle" onClick={refresh}>Retry</button></p>}
    {!page && busy && <p role="status" className="mlCount">Searching Hugging Face and checking local compatibility…</p>}
    {page && !page.rows.length && !error && <p role="status" className="mlCount">No matching models on Hugging Face.</p>}
    <ul>{page?.rows.map(row => <HubRow key={row.repo} row={row} controls={controls} retry={retry}/>)}</ul>
    {page?.cursor && <button className="subtle mlMore" disabled={busy} onClick={() => load.current(true)}>
      Show more models<ChevronDown/></button>}
  </section>;
}
