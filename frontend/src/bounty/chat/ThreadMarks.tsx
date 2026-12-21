import { useInteraction } from "./replyActivity";
import { CheckCircle2, CircleAlert, Cloud, CodeXml, GitFork, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft, LoaderCircle, Pin, XCircle } from "lucide-react";
import { clouds, names, type PullRequest } from "../../../../source/shared/nullwright";
import type { Thread } from "./history";
import { ThreadTip } from "./ThreadTip";

const prStates = {
  merged: [GitMerge, "Merged"], closed: [GitPullRequestClosed, "Closed"],
  draft: [GitPullRequestDraft, "Draft"], conflicting: [CircleAlert, "Merge conflicts"], open: [GitPullRequest, "Open"],
} as const;
const checkLabels = { passing: "Checks passing", failed: "Checks failing", running: "Checks running", unknown: "Checks unavailable", none: "" };

export function PullMark({ pr }: { pr: PullRequest }) {
  const [Icon, name] = prStates[pr.state];
  const checks = checkLabels[pr.checks];
  const Check = pr.checks === "failed" ? XCircle : pr.checks === "running" ? LoaderCircle : CheckCircle2;
  const label = "#" + pr.number + " · " + name + (checks ? " · " + checks : "");
  return <ThreadTip label={label} detail={pr.title + " · Updated " + new Date(pr.checkedAt).toLocaleString()}>
    <span className="threadPR" data-state={pr.state} role="img" aria-label={label}>
      <Icon/>{checks && pr.checks !== "unknown" && <Check data-checks={pr.checks}/>}
    </span>
  </ThreadTip>;
}

export function ThreadMark({ thread }: { thread: Thread }) {
  const last = thread.turns.at(-1);
  const request = useInteraction(last?.status === "pending" ? last.id : "");
  if (request) {
    const label = request.kind === "question" ? "Awaiting your input" : "Needs permission";
    return <ThreadTip label={label}><span className="threadSignal" data-state="review" role="img" aria-label={label}/></ThreadTip>;
  }
  const { pr, archived, unread } = thread;
  const state = archived ? "idle" : last?.status === "pending" ? "running" :
    last?.status === "failed" ? "error" : last?.status === "review" ? "review" : unread ? "ready" : "idle";
  if (!archived && pr && (state === "idle" || (state === "ready" && unread !== "manual" && ["merged", "closed"].includes(pr.state))))
    return <PullMark pr={pr}/>;
  if (thread.pinned && state === "idle" && !archived)
    return <ThreadTip label="Pinned"><CodeXml aria-label="Pinned"/></ThreadTip>;
  const label = { running: "Running", error: last?.interrupted ? "Interrupted" : "Failed",
    review: "Needs review", ready: "Unread response", idle: archived ? "Archived" : "Idle" }[state];
  return <ThreadTip label={label} detail={state === "running" ? last?.progress : undefined}>
    <span className="threadSignal" data-state={state} role="img" aria-label={label}/>
  </ThreadTip>;
}

export function ThreadCues({ thread, parent, inSidebar }: { thread: Thread; inSidebar?: boolean; parent?: Thread | undefined }) {
  const provider = thread.turns.at(-1)?.provider;
  const remote = clouds.find(key => key === provider && key !== "custom" && key !== "litellm");
  const source = parent ? "Forked from " + parent.title : "Forked conversation";
  return <>
    {!inSidebar && thread.pinned && <ThreadTip label="Pinned"><Pin aria-label="Pinned"/></ThreadTip>}
    {thread.parentId && <ThreadTip label={source}><GitFork aria-label={source}/></ThreadTip>}
    {remote && <ThreadTip label={"Cloud model · " + names[remote]} detail="Conversation saved on this device">
      <Cloud aria-label={"Cloud model · " + names[remote]}/>
    </ThreadTip>}
  </>;
}
