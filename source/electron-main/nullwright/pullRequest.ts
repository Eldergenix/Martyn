import type { PullRequest, PullChanges } from "../../shared/nullwright.js";

export function pullRequestURL(input: string) {
  const match = typeof input === "string" && /^https:\/\/github\.com\/([a-z0-9-]{1,39}\/[a-z0-9._-]{1,100})\/pull\/([1-9]\d{0,9})\/?$/i.exec(input.trim());
  if (!match || !match[1] || !match[2] || /\/\.+$/.test(match[1])) throw new Error("Enter a public GitHub pull request URL.");
  const repo = match[1], id = match[2];
  return { repo, number: Number(id), url: "https://github.com/" + repo + "/pull/" + id };
}

type Checks = { total_count: number; check_runs: { status: string; conclusion: string | null }[] };
type Status = { total_count: number; state: string };
export function checkState(runs?: Checks, status?: Status): PullRequest["checks"] {
  const items = runs?.check_runs ?? [];
  if (status?.state === "failure" || items.some(run => run.status === "completed" &&
    ["action_required", "cancelled", "failure", "startup_failure", "timed_out"].includes(run.conclusion ?? ""))) return "failed";
  if (!runs || !status || runs.total_count !== items.length || !Number.isInteger(status.total_count)) return "unknown";
  if ((status.total_count && status.state === "pending") || items.some(run => run.status !== "completed")) return "running";
  if (status.total_count && status.state !== "success" ||
      items.some(run => !["neutral", "success", "skipped"].includes(run.conclusion ?? ""))) return "unknown";
  return status.total_count || items.some(run => run.conclusion === "success") ? "passing" : "none";
}

// Only the public repository, PR number and head SHA leave this process.
function github(repo: string) {
  const signal = AbortSignal.timeout(12_000);
  return async function get(path: string) {
    const res = await fetch("https://api.github.com/repos/" + repo + path, {
      headers: { Accept: "application/vnd.github+json" }, redirect: "error", credentials: "omit", signal,
    });
    if (!res.ok) throw new Error([403,429].includes(res.status) ? "GitHub rate limit reached. Try again later." :
      "Could not read this public pull request. Check the URL.");
    return res.json();
  }
}

const count = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;

export async function pullRequest(input: string): Promise<PullRequest> {
  const { url, repo, number } = pullRequestURL(input);
  const get = github(repo);
  const pr = await get("/pulls/" + number);
  if (pr.number !== number || typeof pr.title !== "string" || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(pr.head?.sha) ||
      !["open","closed"].includes(pr.state)) throw new Error("Invalid pull request data.");
  const state = pr.merged ? "merged" : pr.state === "closed" ? "closed" : pr.draft ? "draft" :
    pr.mergeable === false ? "conflicting" : "open";
  let checks: PullRequest["checks"] = "none";
  if (state !== "merged" && state !== "closed") {
    const commit = "/commits/" + pr.head.sha;
    const [runs, status] = await Promise.all([
      get(commit + "/check-runs?per_page=100").catch(() => undefined),
      get(commit + "/status").catch(() => undefined),
    ]);
    checks = checkState(runs, status);
  }
  const summary = [pr.additions, pr.deletions, pr.changed_files, pr.commits].every(count) &&
    typeof pr.head.ref === "string" && typeof pr.base?.ref === "string" ? {
      added: pr.additions, removed: pr.deletions, files: pr.changed_files, commits: pr.commits,
      head: pr.head.ref, base: pr.base.ref,
    } : undefined;
  return { url, number, title: pr.title, state, checks, checkedAt: Date.now(), ...(summary && { summary }) };
}

// Load the first page only after the user opens the review. Keep patch contents
// and author identities out of IPC and conversation history.
export async function pullChanges(input: string): Promise<PullChanges> {
  const { repo, number } = pullRequestURL(input);
  const get = github(repo);
  const path = "/pulls/" + number;
  const [files, commits] = await Promise.all([get(path + "/files?per_page=100"), get(path + "/commits?per_page=100")]);
  if (!Array.isArray(files) || !Array.isArray(commits)) throw new Error("Invalid GitHub response.");
  return {
    files: files.map(row => {
      if (typeof row?.filename !== "string" || !count(row.additions) || !count(row.deletions)) throw new Error("Invalid file data.");
      return { path: row.filename, added: row.additions, removed: row.deletions };
    }),
    commits: commits.map(row => {
      if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(row?.sha) || typeof row.commit?.message !== "string") throw new Error("Invalid commit data.");
      return { sha: row.sha, title: row.commit.message.split("\n", 1)[0], date: Date.parse(row.commit.committer?.date) };
    }),
  };
}
