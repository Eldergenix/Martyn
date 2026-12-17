import { useMemo, useState, type ReactNode } from "react";
import { ChevronDown, Folder, FolderPlus, Plus } from "lucide-react";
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

export function ThreadList({ chats, bridge, edit, open, history, active, historyProject }: {
  chats: Chats; bridge: NullwrightBridge; edit: (action: Editing) => void; active: boolean; historyProject: string;
  open: (row?: Thread, group?: string) => void; history: (project?: string) => void;
}) {
  const { t } = useI18n();
  const [more, setMore] = useState<string[]>([]);
  const { byId, groups, pinned } = useMemo(() => {
    const rows = searchHistory(chats.threads, "", false);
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
  return <>
    {!!pinned.length && <Section name="Pinned">{pinned.map(entry)}</Section>}
    <div className="sideHead"><h3>{t("nav.projects")}</h3>
      <button title={t("nav.newProject")} disabled={!chats.ready} className="icon" onClick={() => edit({ type: "project" })}><Plus/></button>
    </div>
    <nav>
      {!chats.projects.length && <button disabled={!chats.ready} className="quiet" onClick={() => edit({ type: "project" })}><FolderPlus/>{t("nav.newProject")}</button>}
      {chats.projects.filter(p => !groups.has(p.id)).map(p => <button key={p.id}
        aria-current={historyProject === p.id ? "page" : undefined} onClick={() => history(p.id)}>
        <Folder/><span>{p.name}</span>
      </button>)}
    </nav>
    {Array.from(groups, ([id, rows]) => {
      const name = chats.projects.find(p => p.id === id)?.name ?? t("chat.noProject");
      const all = more.includes(id);
      const visible = all ? rows : rows.slice(0, 4);
      const selected = rows.find(row => active && row.id === chats.currentId);
      if (selected && !visible.includes(selected)) visible.push(selected);
      return <Section key={id} name={name} current={!!id && historyProject === id} create={() => open(undefined, id)} history={() => history(id)}>
        {visible.map(entry)}
        {(all || visible.length < rows.length) && <button className="threadMore" onClick={() =>
          setMore(old => all ? old.filter(value => value !== id) : [...old, id])}>
          {all ? "Show less" : "Show " + (rows.length - visible.length) + " more"}
        </button>}
      </Section>;
    })}
  </>;
}
