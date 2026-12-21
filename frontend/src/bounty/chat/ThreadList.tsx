import { ProjectIcon } from "../projects/ProjectBrowser";
import { useMemo, useState, type ReactNode } from "react";
import { ChevronDown, Plus } from "lucide-react";
import type { NullwrightBridge } from "../../../../source/shared/nullwright";
import { useI18n } from "../i18n";
import { searchHistory, type Thread } from "./history";
import type { Editing } from "./Management";
import { ThreadMark, ThreadCues } from "./ThreadMarks";
import { ThreadMenu } from "./ThreadMenu";
import { ThreadTip } from "./ThreadTip";
import type { Chats } from "./useChats";

function Section({ name, children, create, history, current }: {
  name: string; children: ReactNode; current?: boolean; create?(): void; history?(): void;
}) {
  const [expanded, setExpanded] = useState(true);
  const toggle = () => setExpanded(value => !value);
  return <section className="threadSection">
    <div className="threadSectionHead">
      <button onClick={history ?? toggle} aria-current={current ? "page" : undefined} aria-expanded={history ? undefined : expanded}>
        <span>{name}</span>{!history && <ChevronDown/>}
      </button>
      {history && <button className="icon" aria-expanded={expanded} onClick={toggle}
        aria-label={(expanded ? "Collapse " : "Expand ") + name}><ChevronDown/></button>}
      {create && <ThreadTip label={"New session in " + name}>
        <button className="icon" aria-label={"New session in " + name} onClick={create}><Plus/></button>
      </ThreadTip>}
    </div>
    {expanded && <nav aria-label={name}>{children}</nav>}
  </section>;
}

export function ThreadList({ chats, bridge, edit, open, history, active, historyProject, openProject, newProject }: {
  openProject: (id: string) => void; newProject: () => void;
  chats: Chats; bridge: NullwrightBridge; edit: (action: Editing) => void; active: boolean; historyProject: string;
  open: (row?: Thread, group?: string) => void; history: (project?: string) => void;
}) {
  const { t } = useI18n();
  const [more, setMore] = useState<string[]>([]);
  const { byId, groups, pinned } = useMemo(() => {
    const rows = searchHistory(chats.threads, "", false).filter(t => !t.coordinator && t.turns.length);
    const groups = new Map<string, Thread[]>();
    for (const row of rows) {
      if (row.pinned) continue;
      const group = groups.get(row.projectId);
      if (group) group.push(row);
      else groups.set(row.projectId, [row]);
    }
    return {
      byId: new Map(chats.threads.map(row => [row.id, row])),
      groups,
      pinned: rows.filter(row => row.pinned),
    };
  }, [chats.threads]);

  function entry(row: Thread) {
    return <ThreadMenu key={row.id} thread={row} chats={chats} bridge={bridge} edit={edit} open={open}
      history={() => history(row.projectId)}>
      <button className="threadOpen" onClick={() => open(row)}
        aria-current={active && chats.currentId === row.id ? "page" : undefined}>
        <ThreadMark thread={row}/>
        <ThreadTip label={row.title} titleOnly>
          <span className="threadLabel" dir="auto">{row.title}</span>
        </ThreadTip>
        <ThreadCues thread={row} parent={byId.get(row.parentId ?? "")} inSidebar/>
      </button>
    </ThreadMenu>;
  }
  const projects = chats.projects.filter(p => !p.archived && (p.pinned || !active || !groups.has(p.id)));
  const pins = projects.filter(p => p.pinned);
  function projectRow(p: typeof projects[number]) {
    return <button key={p.id} aria-current={historyProject === p.id ? "page" : undefined} onClick={() => openProject(p.id)}>
      <ProjectIcon project={p} size={22}/><span>{p.name}</span>
    </button>;
  }
  return <>
    {!!(pins.length || pinned.length) && <Section name="Pinned">{pins.map(projectRow)}{pinned.map(entry)}</Section>}
    {!!projects.some(p => !p.pinned) && <Section name={t("nav.projects")} create={newProject}>
      {projects.filter(p => !p.pinned).map(projectRow)}
    </Section>}
    {Array.from(groups, ([id, rows]) => {
      const project = chats.projects.find(p => p.id === id);
      if (project && (!active || project.archived)) return null;
      const name = project?.name ?? t("chat.noProject");
      const all = more.includes(id);
      const visible = all ? rows : rows.slice(0, 4);
      const selected = rows.find(row => active && row.id === chats.currentId);
      if (selected && !visible.includes(selected)) visible.push(selected);
      return <Section key={id} name={name} current={!!id && historyProject === id} create={() => open(undefined, id)}
        history={() => project ? openProject(id) : history(id)}>
        {visible.map(entry)}
        {(all || visible.length < rows.length) && <button className="threadMore" onClick={() =>
          setMore(old => all ? old.filter(value => value !== id) : [...old, id])}>
          {all ? "Show less" : "Show " + (rows.length - visible.length) + " more"}
        </button>}
      </Section>;
    })}
  </>;
}
