import { ProjectActivity, ProjectReplyActions, type ProjectView } from "../projects/ProjectMessages";
import { useState } from "react";
import { SkillChip } from "./SkillChip";
import { BookOpen, Check, ChevronRight, Copy, ExternalLink, FilePlus2, FileText, GraduationCap, NotebookPen, PanelRight, RefreshCw, TriangleAlert } from "lucide-react";
import { names, modelLabel, type NullwrightBridge } from "../../../../source/shared/nullwright";
import { LearningFeedback } from "../Learning";
import { ProviderLogo } from "../ProviderLogo";
import { saveVaultOutput } from "../vault/store";
import { citationCheck, citationLine, readingUsage } from "./literatureReview";
import { OpenLink, RichText, SourceActivity } from "./RichText";
import type { Panel } from "../Workspace";
import { documentEvidence, type Turn } from "./history";
import { ChildThreads, ReplyTime, TurnProgress } from "./TurnProgress";
import { useReplyPreview } from "./replyPreview";
import { useReplyActivity } from "./replyActivity";
import { ActivityStream, activityLabel } from "./ActivityStream";
import { renderer } from "./markdown";
import { ThreadTip } from "./ThreadTip";
import { MonitorAlert } from "./MonitorAlert";
import { parseWakePrompt } from "../../../../source/shared/monitors";

type Props = {
  providers?: () => void;
  learning?: NullwrightBridge;
  projectView?: ProjectView;
  turn: Turn; full: boolean; planOnly:boolean; report:(summary:string)=>void;
  view: (panel:Panel)=>void; reuse:(text:string)=>void;
};

export function turnArtifact(turn: Turn) {
  const content = turn.response ?? "";
  const title = (content.match(/^#\s+([^\n]+)/m)?.[1] || turn.prompt).trim().slice(0,90);
  const citations = turn.sources?.map((s,i) => "[" + (i+1) + "] " + citationLine(s)).join("\n\n");
  const document = citations ? content + "\n\n## Sources\n\n" + citations : content;
  return {title, content: document, format:"markdown"};
}

function Thumbnail({ title, content, date, research, open }: {
  title: string; content: string; date?: Date; research: boolean; open: () => void;
}) {
  // Preview a few lines of the actual document. The Markdown renderer disables
  // links, images and raw HTML. No chart requests or live controls in thumbnails.
  const excerpt = content.replace(/^#\s+[^\n]+/, "").trim().slice(0, 640).split("```nullwright")[0];
  return <button className="outputPreview" onClick={open} aria-label={title + " · Open in viewer · Markdown"} title={title}>
    <span className="previewPage" aria-hidden><b>{title}</b>
      {date && <time>{date.toLocaleDateString(undefined,{dateStyle:"medium"})}</time>}
      <span className="previewExcerpt" dangerouslySetInnerHTML={{__html:renderer.render(excerpt)}}/>
    </span>
    <span className="previewMark">{research ? <BookOpen/> : <FileText/>}</span>
    <strong>{title}</strong>
  </button>;
}

function LiveReply({ turn, show }: { turn: Turn; show: () => void }) {
  const text = useReplyPreview(turn.id);
  const steps = useReplyActivity(turn.id);
  // The orb's line says what the reply is doing now: the running step, or writing once text streams.
  const doing = activityLabel(steps) ?? (text ? turn.kind === "Artifact" ? "Writing document" : "Writing response" : undefined);
  return <SourceActivity.Provider value={steps}>
    <ActivityStream items={steps} live/>
    {text && <div aria-busy="true" className="liveReply"><RichText text={text} streaming/></div>}
    <TurnProgress turn={doing ? { ...turn, progress: doing } : turn} show={show}/>
  </SourceActivity.Provider>;
}

export function Answer({turn, full, report, view, reuse, planOnly, learning, projectView, providers}:Props) {
  const [copy, setCopy] = useState("Copy");
  const [feedback, setFeedback] = useState<boolean>();
  const [readInline, setReadInline] = useState(false);
  const [saving, setSaving] = useState("");
  const {title, content: document} = turnArtifact(turn);
  const content = turn.response ?? "";
  const compact = !full && turn.kind === "Artifact" && turn.status === "verified" && !content.includes("```nullwright");
  const citations = turn.kind === "Research" && content && turn.sources?.length ? citationCheck(content, turn.sources.length) : undefined;
  async function copyResponse() {
    try { await navigator.clipboard.writeText(document); setCopy("Copied"); }
    catch { setCopy("Copy failed"); }
    setTimeout(() => setCopy("Copy"), 1600);
  }
  async function save() {
    if (saving) return;
    setSaving("Saving…");
    try { await saveVaultOutput(title, document); setSaving("Saved to vault"); }
    catch { setSaving("Save failed"); setTimeout(() => setSaving(""), 2300); }
  }
  const alert = parseWakePrompt(turn.prompt);
  const open = () => view({kind:"artifact", turnId:turn.id});
  const activity = () => view({kind:"activity", turnId:turn.id});
  const date = turn.endedAt ? new Date(turn.endedAt) : undefined;
  const model = names[turn.provider] + " · " + modelLabel(turn.provider, turn.model);
  const openLink = (url: string) => view({kind:"browser", url});
  const conflict = turn.detail?.startsWith("This assignment is already owned by another agent.")
    ? projectView?.assignment(turn) : undefined;
  const cliIssue = (turn.provider === "claude" || turn.provider === "codex") && turn.status === "failed" &&
    /\b(?:CLI|Codex|Claude Code|Providers|sign-in|plan limits)\b/i.test(turn.detail ?? "");
  return <OpenLink.Provider value={openLink}><SourceActivity.Provider value={turn.activity ?? []}><article className="chatAnswer" id={"message-" + turn.id} aria-label={model} tabIndex={projectView ? 0 : -1}>
    {alert ? <MonitorAlert alert={alert}/> : <div className="promptBubble">{turn.skill && <SkillChip name={turn.skill}/>}{turn.prompt}</div>}
    {projectView && <ProjectActivity view={projectView} turn={turn}/>}
    {full && <div className="speaker"><ProviderLogo provider={turn.provider} size={17}/>{names[turn.provider]}
      {turn.model !== "Default" && <small>{modelLabel(turn.provider, turn.model)}</small>}
      {turn.kind && turn.kind !== "Chat" && <span className="turnKind">{turn.kind}</span>}
    </div>}
    {turn.status !== "pending" && ((turn.kind && turn.kind !== "Chat") || turn.detail || full) &&
      <TurnProgress turn={turn} show={activity}/>}
    {turn.status !== "pending" && !!turn.activity?.length &&
      <ActivityStream items={turn.activity} live={false} startedAt={turn.startedAt} endedAt={turn.endedAt} answered={!!turn.response?.trim()}
        stopped={turn.status === "stopped"} failed={turn.status === "failed"} full={full}/>}
    {!!turn.sources?.length && <details className="trace" open={full}>
      <summary>{turn.sources.length} {turn.sources.length === 1 ? "source" : "sources"} selected{turn.journal && " · " + turn.readings?.filter(r => r.reused).length + " notes reused"}</summary>
      {turn.journal && <p>{readingUsage(turn)}</p>}
      {turn.sources.map((source,i) => <div key={i}>
        <strong>[{i+1}] {source.title}</strong>
        {source.index && <p>{[source.index,source.authors,source.journal,source.year].filter(Boolean).join(" · ")}</p>}
        <p>{source.text}</p>
        {source.url && <button className="subtle" onClick={() => view({kind:"browser",url:source.url})}><ExternalLink/>Open reference</button>}
      </div>)}
    </details>}
    {turn.swarm?.plan && <details className="trace" open={full}><summary>Orchestrator plan</summary><p>{turn.swarm.plan}</p></details>}
    {!content && <ChildThreads turn={turn} full={full}/>}
    {content && <>
      {projectView && turn.compact && turn.status === "answered" ?
        <details className="pj-summary" open={full}><summary>Conversation compacted</summary>
          <RichText text={content} turnId={turn.id}/></details> :
        (!compact || readInline) && <RichText text={content} turnId={turn.id}/>}
      <ChildThreads turn={turn} full={full}/>
      {citations && <div className="actions">
        <button className="subtle" onClick={() => view({kind:"tasks"})}><BookOpen/>View tasks</button>
        <small>{citations.referenced} of {turn.sources?.length} sources cited</small>
        {!!citations.invalid.length && <small role="alert">Unknown citations {citations.invalid.map(n=>"["+n+"]").join(", ")}</small>}
      </div>}
      {(turn.kind === "Artifact" || turn.kind === "Research" || turn.kind === "Plan") &&
        <Thumbnail title={title} content={content} date={date} research={turn.kind === "Research"} open={open}/>}
      {full && turn.status === "verified" && <p className="documentCheck" role="status">{documentEvidence(turn)}</p>}
      {projectView?.reactions?.[turn.id] && <button className="pj-reaction" aria-label="Remove reaction"
        onClick={() => projectView.react(turn.id, projectView.reactions![turn.id])}>{projectView.reactions[turn.id]}</button>}
      <div className="actions replyActions" role="toolbar" aria-label="Message actions">
        <button className="replyTime" title={model} aria-label={"Show activity for " + model} onClick={activity}>
          {date ? <ReplyTime date={date}/> : modelLabel(turn.provider, turn.model)}
        </button>
        {compact && <ThreadTip label={readInline ? "Hide content" : "Show content in chat"}>
          <button className="icon" aria-expanded={readInline} aria-label={readInline ? "Hide content" : "Show content in chat"}
            onClick={() => setReadInline(!readInline)}><ChevronRight/></button>
        </ThreadTip>}
        {projectView && <ProjectReplyActions turn={turn} view={projectView} reuse={reuse}/>}
        <ThreadTip label={copy}><button className="icon" aria-label={copy} onClick={copyResponse}>{copy === "Copied" ? <Check/> : <Copy/>}</button></ThreadTip>
        <ThreadTip label="Open artifact"><button className="icon" aria-label="Open artifact" onClick={open}><PanelRight/></button></ThreadTip>
        <ThreadTip label="Reuse prompt in composer"><button className="icon" aria-label="Reuse prompt in composer" onClick={() => reuse(turn.prompt)}><RefreshCw/></button></ThreadTip>
        {!planOnly && <>
          <ThreadTip label="Save to report"><button className="icon" aria-label="Save to report" onClick={() => report(document)}><FilePlus2/></button></ThreadTip>
          <ThreadTip label={saving || "Save to vault"}><button className="icon" aria-label={saving || "Save to vault"} disabled={!!saving} onClick={save}>
            {saving === "Saved to vault" ? <Check/> : saving === "Save failed" ? <TriangleAlert/> : <NotebookPen/>}</button></ThreadTip>
        </>}
        {learning && <button className={turn.learning?.length ? "subtle learningSources" : "icon learningToggle"}
          title="Teach Glimmer" aria-label="Teach Glimmer" aria-expanded={!!feedback} onClick={() => setFeedback(!feedback)}>
          <GraduationCap/>{!!turn.learning?.length && <span>{turn.learning.length} local {turn.learning.length === 1 ? "source" : "sources"}</span>}
        </button>}
        <span className="replyFeedback" role="status">{copy !== "Copy" ? copy : saving}</span>
      </div>
      {learning && feedback !== undefined && <div hidden={!feedback}><LearningFeedback bridge={learning} turn={turn}/></div>}
    </>}
    {turn.status === "pending" && <LiveReply turn={turn} show={activity}/>}
    {turn.detail && <div className="turnError"><TriangleAlert/><p className="failed" role="status">{turn.detail}</p>
      {conflict && <button className="subtle" onClick={() => projectView?.open(conflict.id)}>View assignment</button>}
      {providers && cliIssue &&
        <button className="subtle" onClick={providers}>Open Providers</button>}
      <button className="subtle" onClick={() => reuse(turn.prompt)}>Edit prompt</button></div>}
  </article></SourceActivity.Provider></OpenLink.Provider>;
}
