import { useEffect, useState } from "react";
import { Check, Download, Plus, RefreshCw } from "lucide-react";
import { librarySources, type LibraryCatalog, type LibraryItem, type LibrarySource } from "../../../../../source/shared/agentLibrary";
import type { AgentBridge } from "../../../../../source/shared/agentRun";
import { Button } from "../../ui/Button";
import { message } from "../../reports";

type Props = {
  bridge: AgentBridge; scope: string; catalog: LibraryCatalog; busy: boolean;
  install(source: LibrarySource, plugin?: string): Promise<boolean>;
  selected: string[]; select(ids: string[]): void;
};

export function Instructions({ bridge, scope, catalog, busy, install, selected, select }: Props) {
  const [query, search] = useState("");
  const [group, show] = useState("all");
  const [preview, setPreview] = useState<string>();
  const { items, installed, plugins } = catalog;
  const term = query.toLowerCase().trim();
  const rows = items.filter(item => (group === "all" || item.kind === group || (group === "selected" && selected.includes(item.id))) &&
    [item.name, item.source, item.description].some(s => s.toLowerCase().includes(term)));
  const packages = plugins.filter(item => [item.name, item.source, item.description].some(s => s.toLowerCase().includes(term)));
  const results = group === "plugins" ? packages : rows;
  const [limit, setLimit] = useState(60);
  return <div className="avLibrary">
    <div className="avTools">
      <div className="avRow">
        <input type="search" className="grow" aria-label="Search library" placeholder="Search by name, source or description" value={query}
          onChange={e => { search(e.target.value); setLimit(60); }}/>
        <select aria-label="Show library entries" value={group} onChange={e => { show(e.target.value); setLimit(60); }}>
          <option value="all">Instructions ({items.length})</option><option value="skill">Skills</option>
          <option value="agent">Agents</option><option value="command">Commands</option>
          <option value="plugins">Plugins ({plugins.length})</option><option value="selected">Selected ({selected.length})</option>
        </select>
      </div>
      <details className="avFold" open={!installed.length}>
        <summary><Download/><strong>Import from GitHub</strong><small>{installed.length} of 3 installed</small></summary>
        {librarySources.map(source => <div key={source} className="avRow">
          <bdi className="grow">{source}</bdi>
          {installed.includes(source) ? <small>Installed</small> :
            <Button size="small" disabled={busy} onClick={() => void install(source)}>Import</Button>}
        </div>)}
      </details>
      <p>Ask in chat to use a skill, CLI tool or MCP server by name or URL. Review the source before installing.
        Approve each skill script separately to run it offline in Docker. Manage MCP sign-in in Settings → Connectors.</p>
    </div>
    <div key={group + query} className="avResults">
      {group === "plugins" ? packages.slice(0, limit).map((row, i) =>
        <section key={row.source + "@" + row.revision + ":" + row.name + "-" + i}>
          <div className="avRow">
            <strong className="grow" dir="auto">{row.name}</strong>
            {row.installable ? <Button size="small" disabled={busy} icon={Download} onClick={() => void install("anthropics/claude-plugins-official", row.name)}>Import</Button>
              : row.items ? <Button size="small" onClick={() => { show("all"); search(row.name + ":"); setLimit(60); }}>{row.items} instructions</Button>
              : <small>No supported text</small>}
          </div>
          <p>{row.source} {row.revision.slice(0, 8)}{!!row.components.length && " · Inactive " + row.components.join(", ")}</p>
          <p dir="auto">{row.description}</p>
        </section>) :
        rows.slice(0, limit).map(item => {
          const enabled = selected.includes(item.id);
          const open = item.id === preview;
          return <section key={item.id}>
            <div className="avRow">
              <button type="button" className="avTitle grow" aria-expanded={open}
                onClick={() => setPreview(open ? undefined : item.id)} title={"Use /" + (item.plugin ? "" : "skill:") + item.name}>{item.name}</button>
              <Button size="small" variant={enabled ? "secondary" : "subtle"} icon={enabled ? Check : Plus} aria-pressed={enabled}
                disabled={!enabled && selected.length >= 4} onClick={() => select(enabled ? selected.filter(id => id !== item.id) : [...selected, item.id])}>
                {enabled ? "Selected" : "Add"}
              </Button>
            </div>
            <p>{item.kind} · {item.source} {item.revision.slice(0, 8)}{item.references.length > 0 && " · " + item.references.length + " references"}
              {!!item.scripts?.length && " · " + item.scripts.length + (item.scripts.length === 1 ? " script" : " scripts")}</p>
            <p dir="auto">{item.description}</p>
            {open && <Preview bridge={bridge} scope={scope} item={item}/>}
          </section>;
        })}
      {!results.length && <p className="avEmpty">{group === "selected" ? "No selected instructions match." : "No matches. Try another term or import a source."}</p>}
      {results.length > limit && <Button size="small" onClick={() => setLimit(limit + 60)}>Show more · {results.length - limit} left</Button>}
    </div>
  </div>;
}

function Preview({ bridge, scope, item }: Pick<Props, "bridge" | "scope"> & { item: LibraryItem }) {
  const [reference, choose] = useState(""), [text, setText] = useState(""), [error, setError] = useState("");
  const [retry, refresh] = useState(0);
  useEffect(() => {
    let active = true;
    setText(""); setError("");
    void bridge.agentRead(scope, item.id, reference || undefined).then(body => { if (active) setText(body); })
      .catch(err => { if (active) setError(message(err)); });
    return () => { active = false; };
  }, [bridge, scope, item.id, reference, retry]);
  return <>
    {!!item.references.length && <select aria-label="Preview file" value={reference} onChange={e => choose(e.target.value)}>
      <option value="">Instructions</option>
      {item.references.map(name => <option key={name}>{name}</option>)}
    </select>}
    {error ? <div className="avRow"><p className="grow" role="alert">{error}</p>
      <Button size="small" icon={RefreshCw} onClick={() => refresh(retry + 1)}>Retry</Button></div>
      : <pre className="avText" tabIndex={0}>{text || "Opening…"}</pre>}
  </>;
}
