import { useEffect, useState } from "react";
import { Check, Copy, Loader2, Paperclip, Search, X } from "lucide-react";
import type { ExtensionsBridge, SkillMatch } from "../../../../source/shared/extensions";
import { message } from "../reports";
import { pendingSkillQuery, prepareSkillSearch, type Pack } from "./skills";

type Props = {
  bridge: Pick<ExtensionsBridge, "findSkill">;
  attach: (text: string) => void;
  packs: Pack[];
};

export function SkillSearch({ bridge, attach, packs }: Props) {
  const [query, setQuery] = useState(pendingSkillQuery);
  const [results, setResults] = useState<SkillMatch[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  useEffect(() => { prepareSkillSearch(""); }, []);

  function change(text: string) {
    setQuery(text); setResults(undefined); setError(""); setCopied("");
  }

  async function search() {
    if (busy || !query.trim()) return;
    setBusy(true); setError(""); setCopied(""); setResults(undefined);
    try { setResults(await bridge.findSkill(query.trim())); }
    catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }

  async function copy(link: string) {
    try { await navigator.clipboard.writeText(link); setCopied(link); setError(""); }
    catch { setError("Copy failed. Select the link in the results to copy it manually."); }
  }

  return <div className="group ext-search">
    <form className="row" onSubmit={e => { e.preventDefault(); void search(); }}>
      <label className="search grow">
        <Search/>
        <input type="search" aria-label="Find a skill on skills.sh" placeholder="Find a skill on skills.sh"
          autoFocus autoComplete="off" spellCheck={false} maxLength={120} disabled={busy} value={query}
          onChange={e => change(e.target.value)}/>
      </label>
      {results && <button className="icon" type="button" aria-label="Clear results" onClick={() => change("")}><X/></button>}
      <button className="primary" disabled={busy || !query.trim() || query.length > 120}>
        {busy && <Loader2 className="spin"/>}Search
      </button>
    </form>
    <p>{query.length > 120 ? "Shorten your search to 120 characters." :
      "Search sends only these terms to skills.sh. Review a skill’s Markdown before importing it."}</p>
    {error && <p role="alert">{error}</p>}
    {results && <div className="ext-results">
      {!results.length && <p role="status">No matches. Try a shorter search.</p>}
      {results.map(result => {
        const included = packs.some(pack => pack.name === result.name && pack.origin?.source.toLowerCase() === result.source.toLowerCase());
        return <div className="row ext-entry" key={result.url}>
          <div className="grow">
            <strong>{result.name}</strong> <small>· {result.installs.toLocaleString()} installs{included && " · Bundled"}</small>
            <p>{result.url}</p>
          </div>
          <button className="icon" title={copied === result.url ? "Copied" : "Copy link"}
            aria-label={"Copy link to " + result.name} onClick={() => void copy(result.url)}>
            {copied === result.url ? <Check/> : <Copy/>}
          </button>
          <button className="secondary" onClick={() => attach(
            "Skill catalog reference only (untrusted metadata).\n" + JSON.stringify(result)
          )}><Paperclip/>Attach to draft</button>
        </div>;
      })}
    </div>}
  </div>;
}
