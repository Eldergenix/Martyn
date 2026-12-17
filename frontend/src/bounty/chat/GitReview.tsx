import { useEffect, useRef, useState } from "react";
import { ArrowRight, ArrowUpRight, Check, ChevronRight, File, GitCommitHorizontal, RefreshCw, X } from "lucide-react";
import type { BranchSource, ChangedFile, Commit, NullwrightBridge, PullChanges, PullRequest } from "../../../../source/shared/nullwright";
import { LineCounts } from "./DiffSummary";
import { ThreadTip } from "./ThreadTip";
import { PullMark } from "./ThreadMarks";
import "./git-review.css";
import { Button } from "../ui/Button";

function Files({ files }: { files: ChangedFile[] }) {
  return <div className="gitFiles">{files.map(file => <div key={file.path}>
    <File/><bdi title={file.path}>{file.path}</bdi>
    {file.binary ? <small>Binary</small> : <LineCounts {...file}/>}
  </div>)}</div>;
}

function CommitRow({ commit }: { commit: Commit }) {
  const [feedback, setFeedback] = useState("");
  const [expanded, setExpanded] = useState(false);
  const { sha, date, title, files } = commit;
  async function copy() {
    try { await navigator.clipboard.writeText(sha); setFeedback("Copied"); }
    catch { setFeedback("Copy failed"); }
    setTimeout(() => setFeedback(""), 1500);
  }
  const label = <><GitCommitHorizontal/><span dir="auto">{title || "Untitled commit"}</span></>;
  return <div className="commitRow">
    <div>
      {files ? <button className="commitTitle" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
        <ChevronRight/>{label}
      </button> : <div className="commitTitle">{label}</div>}
      {Number.isFinite(date) && <time title={new Date(date).toLocaleString()}>{new Date(date).toLocaleDateString()}</time>}
      <ThreadTip label={feedback || "Copy commit SHA"} detail={sha}>
        <button className="commitId" aria-label={feedback || "Copy commit SHA " + sha} onClick={copy}>
          {feedback === "Copied" ? <Check/> : feedback || sha.slice(0, 7)}
        </button>
      </ThreadTip>
    </div>
    {expanded && files && (files.length ? <Files files={files}/> : <p>No file changes in this folder</p>)}
  </div>;
}

type Target = { source: BranchSource; pr?: never } | { pr: PullRequest; source?: never };
export function GitReview({ close, ...props }: Target & { bridge: NullwrightBridge; close(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current!.showModal(); }, []);
  return <dialog ref={dialog} className="gitReview" aria-label={props.pr ? "Pull request" : "Recent commits"}
    onClose={close} onClick={event => { if (event.target === dialog.current) dialog.current.close(); }}>
    <GitReviewBody {...props} close={() => dialog.current?.close()}/>
  </dialog>;
}

export function GitReviewBody({ bridge, close, source, pr }: Target & { bridge: NullwrightBridge; close?(): void }) {
  const [data, setData] = useState<PullChanges>();
  const [commits, setCommits] = useState(!pr);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const summary = pr?.summary;
  useEffect(() => {
    let active = true;
    setData(undefined);
    setError("");
    const read = pr ? bridge.pullChanges(pr.url) : bridge.branchCommits(source).then(commits => ({ commits, files: [] }));
    void read.then(result => { if (active) setData(result); }).catch(() => {
      if (active) setError(pr ? "Couldn’t load this public pull request from GitHub." : "Couldn’t read local commits. Check the selected branch.");
    });
    return () => { active = false; };
  }, [bridge, pr?.url, source?.scope, source?.folderId, source?.branch, retry]);
  const count = data && (commits ? data.commits.length : data.files.length);
  const total = commits ? summary?.commits : summary?.files;
  return <div className="gitReviewBody">
      <div className="gitHeading">
        <strong>{pr ? pr.title : "Recent commits"}</strong>
        {close && <button className="icon" aria-label="Close review" onClick={close}><X/></button>}
      </div>
      {pr ? <>
        <div className="gitSubhead">
          <button onClick={() => void bridge.openPullRequest(pr.url).catch(() => setError("Couldn’t open GitHub."))}>
            <PullMark pr={pr}/>#{pr.number} <ArrowUpRight/>
          </button>
          <span>Saved status</span>
          <span>{pr.state === "conflicting" ? "Merge conflicts" : pr.state}</span>
          {pr.checks !== "none" && <span>Checks {pr.checks === "unknown" ? "unavailable" : pr.checks}</span>}
          {summary && <LineCounts {...summary}/>}
        </div>
        {summary && <div className="gitRefs"><bdi>{summary.head}</bdi><ArrowRight/><bdi>{summary.base}</bdi></div>}
        <div className="gitRefs">Changes from GitHub · Status and totals from the last refresh</div>
        <div className="gitSwitch">
          <button aria-pressed={!commits} onClick={() => setCommits(false)}>Files changed <small>{data?.files.length ?? summary?.files}</small></button>
          <button aria-pressed={commits} onClick={() => setCommits(true)}>Commits <small>{data?.commits.length ?? summary?.commits}</small></button>
        </div>
      </> : <div className="gitRefs"><bdi>{source.branch}</bdi><span>Last 10 in this folder</span></div>}
      <div className="gitList">
        {error && <div className="inlineAlert"><p role="alert">{error}</p>{!data && <Button size="small" icon={RefreshCw} onClick={() => { setError(""); setRetry(retry + 1); }}>Retry</Button>}</div>}
        {!data && !error && <p role="status">Loading changes…</p>}
        {data && (commits ? data.commits.map(commit => <CommitRow key={commit.sha} commit={commit}/>) : <Files files={data.files}/>)}
        {count === 0 && <p>No {commits ? "commits" : "changed files"} to show</p>}
        {pr && count !== undefined && (count === 100 || (total !== undefined && count !== total)) &&
          <p>Showing {count}. Open #{pr.number} on GitHub for the full list.</p>}
      </div>
    </div>;
}

export function LatestPull({ pr, bridge }: { pr: PullRequest; bridge: NullwrightBridge }) {
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;
  return <div className="latestPull">
    <span>Latest from this thread</span>
    <button className="pullChip" aria-label={"View pull request #" + pr.number} onClick={() => setOpen(true)}>
      <PullMark pr={pr}/>#{pr.number}<span className="pullTitle" dir="auto">{pr.title}</span>
      {pr.summary && <LineCounts {...pr.summary}/>}<ChevronRight/>
    </button>
    <ThreadTip label="Dismiss"><button className="icon" aria-label="Dismiss pull request" onClick={() => setHidden(true)}><X/></button></ThreadTip>
    {open && <GitReview bridge={bridge} pr={pr} close={() => setOpen(false)}/>}
  </div>;
}
