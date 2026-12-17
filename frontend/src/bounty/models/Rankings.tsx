import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, RefreshCw, X } from "lucide-react";
import type { BenchmarkDetails, PublicRank } from "../../../../source/shared/benchmarks";
import type { Model, NullwrightBridge } from "../../../../source/shared/nullwright";
import { matchRank } from "./comparison";
import "./rankings.css";
import { Button } from "../ui/Button";

type Rankings = { index: Map<string, PublicRank>; open: (rank: PublicRank) => void; refresh: () => void; failed: boolean };
const Context = createContext<Rankings | null>(null);
export const useRankings = () => useContext(Context);

export function ModelRankings({ bridge, children }: { bridge: NullwrightBridge; children: ReactNode }) {
  const [index, setIndex] = useState(new Map<string, PublicRank>());
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<PublicRank>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    bridge.benchmarkRanks().then(data => {
      if (!active) return;
      setIndex(new Map(data.map(row => [row.slug, row])));
      setFailed(false);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [bridge, revision]);
  const value = useMemo(() => ({ index, open: setSelected, failed, refresh: () => setRevision(n => n + 1) }), [index, failed]);
  return <Context.Provider value={value}>
    {children}
    {selected && <BenchmarkDialog rank={selected} bridge={bridge} close={() => setSelected(undefined)}/>}
  </Context.Provider>;
}

const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 6 });
const price = (amount?: number) => amount === undefined ? "Unavailable" : dollars.format(amount);
const bugHuntSite = "https://bughunt.productcompass.pm/";
const binaryExploitPage = "https://benchlm.ai/benchmarks/binaryexploitationhijacks";
/** Short badge text: the overall rank, or the Bug Hunt rank for models only on that board. */
export function rankLabel(rank: PublicRank) {
  return rank.rank ? "#" + rank.rank : rank.security?.bugHunt ? "Bug #" + rank.security.bugHunt.rank : "";
}
function Metrics({ rank }: { rank: PublicRank }) {
  const { bugHunt, binaryExploit } = rank.security ?? {};
  return <dl className="rankMetrics">
    {rank.rank !== undefined && <><dt>Public rank</dt><dd>#{rank.rank}</dd>
      <dt>Public score{rank.estimated && " (estimated)"}</dt><dd>{rank.score}%</dd></>}
    {bugHunt && <><dt>Bug Hunt Bench</dt><dd>{bugHunt.fixed} of {bugHunt.total} fixed · #{bugHunt.rank} of {bugHunt.models}</dd></>}
    {binaryExploit && <><dt>Binary exploitation</dt><dd>{binaryExploit.score} hijacks · #{binaryExploit.rank} of {binaryExploit.models}</dd></>}
    <dt>Context window</dt><dd>{rank.context ? rank.context + " tokens" : "Unavailable"}</dd>
    <dt>Input cost</dt><dd>{price(rank.input)}</dd>
    <dt>Output cost</dt><dd>{price(rank.output)}</dd>
  </dl>;
}

export function RankBadge({ model }: { model: Model }) {
  const rankings = useRankings();
  const rank = rankings && matchRank(model, rankings.index);
  const [anchor, setAnchor] = useState<HTMLButtonElement>();
  const id = useId();
  useEffect(() => {
    if (!anchor) return;
    const hide = () => setAnchor(undefined);
    document.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      document.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [anchor]);
  if (!rank || !rankings || !rankLabel(rank)) return null;
  const host = anchor?.closest(".nw");
  const rect = anchor?.getBoundingClientRect();
  return <>
    <button type="button" className="rankBadge" aria-label={"Rank " + rankLabel(rank) + ", benchmarks for " + rank.name}
      aria-haspopup="dialog" aria-describedby={anchor ? id : undefined}
      onPointerEnter={e => setAnchor(e.currentTarget)} onPointerLeave={() => setAnchor(undefined)}
      onFocus={e => setAnchor(e.currentTarget)} onBlur={() => setAnchor(undefined)}
      onClick={() => { setAnchor(undefined); rankings.open(rank); }}>{rankLabel(rank)}</button>
    {host && rect && createPortal(<div role="tooltip" id={id} className="rankTip" style={{
      left: Math.max(10, Math.min(innerWidth - 276, rect.left + rect.width / 2 - 133)),
      ...(rect.top > innerHeight / 2 ? { bottom: innerHeight - rect.top + 7 } : { top: rect.bottom + 7 }),
    }}>
      <strong>{rank.name}</strong>
      <Metrics rank={rank}/>
      <p>List prices in USD per 1M tokens</p>
      <div className="rankCredit">Data from {[rank.rank !== undefined || rank.security?.binaryExploit ? "BenchLM.ai" : "",
        rank.security?.bugHunt ? "Bug Hunt Bench" : ""].filter(Boolean).join(" and ")} <span className="spacer"/>View scores <ArrowUpRight/></div>
    </div>, host)}
  </>;
}

const bench = "https://benchlm.ai/";
// The public JSON export excludes lab-reported figures. Keep this dated snapshot separate.
const astraLabs = [
  { name: "Terminal-Bench 4.1", score: "67.3%", anchor: "terminal-bench-4-1" },
  { name: "MLE-Bench Revised", score: "97.54", anchor: "mle-bench-revised-system-card" },
];

function BenchmarkDialog({ rank, bridge, close }: { rank: PublicRank; bridge: NullwrightBridge; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [details, setDetails] = useState<BenchmarkDetails>();
  const [failed, setFailed] = useState(false);
  const [linkError, setLinkError] = useState(false);
  const [retry, setRetry] = useState(0);
  const listed = rank.rank !== undefined;
  const modelURL = listed ? bench + "models/" + rank.slug : bugHuntSite;
  const { bugHunt, binaryExploit } = rank.security ?? {};
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    let active = true;
    setFailed(false);
    bridge.benchmarkDetails(rank.slug).then(data => {
      if (active) setDetails(data);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [bridge, rank.slug, retry]);

  function link(url: string, title: string) {
    return <a href={url} onClick={e => {
      e.preventDefault();
      setLinkError(false);
      void bridge.openBenchmark(url).catch(() => setLinkError(true));
    }}>{title}<ArrowUpRight/></a>;
  }
  return <dialog ref={dialog} className="rankDialog" aria-labelledby="rankTitle" onClose={close}
    onClick={e => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
    <header>
      <div className="grow"><p>{rank.creator} · Public benchmarks</p><h1 id="rankTitle">{rank.name}</h1></div>
      <button className="icon" aria-label="Close benchmarks" onClick={() => dialog.current?.close()}><X/></button>
    </header>
    <div className="rankBody">
      <Metrics rank={rank}/>
      <p>List prices in USD per million tokens. Your provider’s rates may differ.</p>
      {(bugHunt || binaryExploit) && <>
        <h2>Security benchmarks</h2>
        {bugHunt && <div className="rankResult">
          <div>{link(bugHuntSite, "Bug Hunt Bench")}<p>Planted bugs fixed in two production repos, graded blind · {bugHunt.setup} · {bugHunt.updated}</p></div>
          <b>{bugHunt.fixed} / {bugHunt.total}</b>
        </div>}
        {binaryExploit && <div className="rankResult">
          <div>{link(binaryExploitPage, "Binary Exploitation Benchmark")}<p>Control-flow hijacks, reported by the lab · {binaryExploit.updated}</p></div>
          <b>{binaryExploit.score}</b>
        </div>}
      </>}
      {!listed ? <p>Not on the BenchLM overall leaderboard yet.</p> : details ? <>
        <h2>Categories</h2>
        {details.categories.map(c => <div className="rankCategory" key={c.name}>
          <span>{c.name}</span><div><div style={{ width: c.score + "%" }}/></div>
          <b>{c.score}%</b><small>{c.rank ? "#" + c.rank + (c.total ? " / " + c.total : "") : "—"}</small>
        </div>)}
        {!details.categories.length && <p>No category scores published.</p>}
        <h2>Benchmark scores</h2>
        {details.results.map(b => <div className="rankResult" key={b.category + b.name}>
          <div>{b.bugHunt ? link(bench + "benchmarks/bug-hunt-bench", b.name) : b.name}
            <p>{[b.category, b.verification].filter(Boolean).join(" · ")}</p>
          </div><b>{b.value}</b>
        </div>)}
        {!details.results.length && <p>No individual results published.</p>}
      </> : failed ? <div className="inlineAlert"><p role="alert">Benchmark details unavailable.</p><Button size="small" icon={RefreshCw} onClick={() => setRetry(n => n + 1)}>Retry</Button></div>
        : <p role="status">Loading benchmark scores…</p>}
      {rank.slug === "gpt-6-3-astra" && rank.creator === "OpenAI" && <>
        <h2>Lab-reported results</h2>
        <p>OpenAI results listed on December 15, 2026. Test conditions can differ.</p>
        {astraLabs.map(lab => <div className="rankResult" key={lab.anchor}>
          {link(modelURL + "#lab-result-gpt-6-3-astra--" + lab.anchor, lab.name)}<b>{lab.score}</b>
        </div>)}
      </>}
    </div>
    <footer>
      {link(modelURL, listed ? "Data from BenchLM.ai" : "Data from Bug Hunt Bench")}<span>{details?.updated || rank.updated}</span>
      <span className="spacer"/>{listed && link(bench + "api/data/benchmarks?model=" + rank.slug, "Sources")}
      {listed ? link("https://creativecommons.org/licenses/by-nc/4.0/", "CC BY-NC 4.0") : link("https://opensource.org/licenses/MIT", "MIT")}
      {linkError && <p role="alert">Could not open this source.</p>}
    </footer>
  </dialog>;
}
