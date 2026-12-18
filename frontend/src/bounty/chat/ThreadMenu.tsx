import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, ChevronRight, Ellipsis, Folder, X } from "lucide-react";
import type { NullwrightBridge } from "../../../../source/shared/nullwright";
import { menuPosition, moveMenuFocus, usePickerMenu } from "../models/usePickerMenu";
import { useI18n } from "../i18n";
import { message } from "../reports";
import type { Panel } from "../usePanelTabs";
import type { Thread } from "./history";
import type { Chats } from "./useChats";
import type { Editing } from "./Management";
import { ThreadTip } from "./ThreadTip";

type Props = {
  chats: Chats; thread: Thread; bridge: NullwrightBridge; edit: (action: Editing) => void;
  open: (target: Thread) => void; history?: () => void; view?: (panel: Panel) => void; children?: ReactNode;
  /** Show the chat's title with a chevron as the menu's button, as in the window's top strip. */
  titled?: boolean;
};
type Group = "Open in" | "Move to section" | "Transcript view" | "More";
type Dialog = "Delete" | "Link pull request";
type Action = () => void | Promise<unknown>;

export function ThreadMenu({ chats, thread, bridge, edit, open, history, view, children, titled }: Props) {
  const { t } = useI18n();
  const [sub, setSub] = useState<{ name: Group; button: HTMLButtonElement; style: CSSProperties }>();
  const { anchor, trigger, panel, show, close, host } = usePickerMenu("start", () => setSub(undefined));
  const [dialog, setDialog] = useState<Dialog>();
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const modal = useRef<HTMLDialogElement>(null);
  const { id, pr, title, pinned, unread, archived } = thread;
  const parent = thread.parentId ? chats.threads.find(row => row.id === thread.parentId) : undefined;
  const busy = thread.turns.at(-1)?.status === "pending";
  const full = thread.fullActivity ?? localStorage.getItem("detail") === "full";
  const label = "More options for " + title;
  const patch = (data: Parameters<Chats["update"]>[1]) => chats.update(id, data);
  const sidebar = !!children;

  useLayoutEffect(() => { if (anchor) panel.current?.focus({ preventScroll: true }); }, [anchor]);
  useLayoutEffect(() => { if (dialog) modal.current?.showModal(); }, [dialog]);
  useEffect(() => {
    if (!notice || dialog) return;
    const timer = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(timer);
  }, [notice, dialog]);

  function dismiss() { setDialog(undefined); setNotice(""); }
  async function confirm(url: string) {
    setSaving(true);
    try {
      if (dialog === "Delete") await chats.remove(id);
      else patch({ pr: await bridge.pullRequest(url) });
      dismiss();
    } catch (err) { setNotice(message(err)); }
    finally { setSaving(false); }
  }
  async function run(action: Action) {
    close();
    setNotice("");
    try { await action(); } catch (err) { setNotice(message(err)); }
  }
  function item(name: string, action: Action, key?: string, disabled = false) {
    return <button role="menuitem" disabled={disabled} data-key={key} onClick={() => void run(action)}
      className={key === "Backspace" ? "threadDanger" : ""}>{name}{key && <kbd>{key === "Backspace" ? "⌫" : key.toUpperCase()}</kbd>}</button>;
  }
  function radio(name: string, checked: boolean, action: Action) {
    return <button role="menuitemradio" aria-checked={checked} onClick={() => void run(action)}>
      <span>{name}</span>{checked && <Check/>}
    </button>;
  }
  function group(name: Group) {
    function reveal(button: HTMLButtonElement) {
      setSub({ name, button, style: menuPosition(button, "submenu") });
    }
    return <button aria-haspopup="menu" aria-expanded={sub?.name === name} role="menuitem"
      onMouseEnter={event => reveal(event.currentTarget)}
      onClick={event => {
        reveal(event.currentTarget);
        requestAnimationFrame(() => panel.current?.querySelector<HTMLButtonElement>(".threadSub button:enabled")?.focus());
      }}>{name}<ChevronRight/></button>;
  }
  function back() { sub?.button.focus({ preventScroll: true }); setSub(undefined); }
  function keydown(e: React.KeyboardEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    const list = target.closest<HTMLElement>('[role="menu"]')!;
    const nested = list !== panel.current;
    if (["Home", "End", "ArrowDown", "ArrowUp"].includes(e.key)) {
      if (!nested) setSub(undefined);
      moveMenuFocus(list.querySelector(".threadItems")!, e.key, target);
    } else if (e.key === "ArrowRight" && target.hasAttribute("aria-haspopup")) target.click();
    else if (sub && (e.key === "ArrowLeft" || e.key === "Escape")) back();
    else if (e.key === "Escape" || e.key === "Tab") close();
    else if (!e.metaKey && !e.altKey && !e.ctrlKey && !nested && !e.repeat && /^([apurfg]|Backspace)$/i.test(e.key))
      panel.current?.querySelector<HTMLButtonElement>('[data-key="' + (e.key === "Backspace" ? e.key : e.key.toLowerCase()) + '"]')?.click();
    else return;
    e.stopPropagation();
    e.preventDefault();
  }
  const button = titled ? <button className="stripTitle" ref={trigger} aria-haspopup="menu" aria-label={label} aria-expanded={!!anchor}
      onClick={anchor ? close : show} onKeyDown={e => { if (e.key === "ArrowDown") { e.preventDefault(); show(); } }}>
      <span>{title}</span><ChevronDown aria-hidden/>
    </button> : <ThreadTip label={label}>
    <button className="icon threadDots" ref={trigger} aria-haspopup="menu" aria-label={label} aria-expanded={!!anchor}
      onClick={anchor ? close : show} onKeyDown={e => { if (e.key === "ArrowDown") { e.preventDefault(); show(); } }}>
      <Ellipsis/>
    </button>
  </ThreadTip>;

  return <>
    {sidebar ? <div className="threadRow" data-open={!!anchor} onContextMenu={e => { e.preventDefault(); show(); }}>
      {children}{button}
    </div> : button}
    {anchor && host && createPortal(<div className="mpMenu threadMenu" ref={panel} style={{...anchor, width: 242}}
      role="menu" aria-label={label} tabIndex={-1} onKeyDown={keydown}>
      <div className="threadItems" onPointerOver={e => { if (!(e.target as Element).closest("[aria-haspopup]")) setSub(undefined); }}>
        {pr && item("Open PR", () => bridge.openPullRequest(pr.url), "g")}
        {group("Open in")}
        <hr/>
        {item(pinned ? "Unpin" : "Pin", () => patch({ pinned: !pinned }), "p")}
        {item(unread ? "Mark as read" : "Mark as unread", () => patch({ unread: unread ? false : "manual" }), "u", busy)}
        {item("Rename", () => edit({ type: "rename", thread }), "r")}
        <hr/>
        {group("Move to section")}
        {item("Fork", async () => { const child = await chats.fork(id); if (child) open(child); }, "f", busy || saving)}
        {parent && item("Open original", () => open(parent))}
        {group("Transcript view")}
        {group("More")}
        <hr/>
        {item(archived ? "Unarchive" : "Archive", () => patch({ archived: !archived }), "a")}
        {item("Delete", () => setDialog("Delete"), "Backspace", busy)}
      </div>
      {sub && <div className="mpMenu threadMenu threadSub" role="menu" aria-label={sub.name} style={sub.style}>
        <div className="threadItems">
          {sub.name === "Open in" ? <>
            {history && item("Conversation", () => open(thread))}
            {history && item(thread.projectId ? "Project history" : t("nav.history"), history)}
            {view && item(t("chat.chatArtifacts"), () => view({ kind: "artifact" }))}
            {view && item("Session activity", () => view({ kind: "activity" }))}
            {pr && item("GitHub", () => bridge.openPullRequest(pr.url))}
          </> : sub.name === "Move to section" ? <>
            {radio(t("chat.noProject"), !thread.projectId, () => patch({ projectId: "" }))}
            {chats.projects.map(project => <div key={project.id}>
              {radio(project.name, thread.projectId === project.id, () => patch({ projectId: project.id }))}
            </div>)}
            <hr/><button role="menuitem" onClick={() => void run(() => edit({ type: "project", move: thread }))}><Folder/>{t("nav.newProject")}</button>
          </> : sub.name === "Transcript view" ? <>
            {radio(t("chat.normalView"), !full, () => patch({ fullActivity: false }))}
            {radio(t("chat.fullActivity"), full, () => patch({ fullActivity: true }))}
          </> : <>
            {item("Copy session ID", async () => { await navigator.clipboard.writeText(id); setNotice("Session ID copied"); })}
            {item("Export", () => bridge.exportArtifact(title, ["# " + title, ...thread.turns.flatMap(turn =>
              ["## You", turn.prompt, "## " + turn.model, turn.response || turn.detail || turn.status])].join("\n\n"), "markdown"))}
            {thread.parentId && item("Detach to top level", () => patch({ parentId: "" }))}
            <hr/>
            {pr ? <>
              {item("Refresh PR status", async () => {
                setSaving(true);
                try { await chats.refreshPR(thread); setNotice("Pull request updated"); }
                finally { setSaving(false); }
              }, undefined, saving)}
              {item("Unlink pull request", () => patch({ pr: null }))}
            </> : item("Link pull request", () => setDialog("Link pull request"))}
          </>}
        </div>
      </div>}
    </div>, host)}
    {dialog && host && createPortal(<dialog className="chatDialog" ref={modal} aria-label={dialog}
      onCancel={e => { e.preventDefault(); if (!saving) dismiss(); }}>
      <form onSubmit={e => { e.preventDefault(); if (!saving) void confirm(String(new FormData(e.currentTarget).get("url") ?? "")); }}>
        <header><h1>{dialog}</h1><button type="button" disabled={saving} className="icon" aria-label="Close" onClick={dismiss}><X/></button></header>
        {dialog === "Delete" ? <p className="threadConfirm">Permanently delete “{title}” and its saved panels from this device? Forks and exported files will remain.</p>
          : <label>Public GitHub pull request<input name="url" autoFocus type="url" required placeholder="https://github.com/owner/repo/pull/123"/>
            <small>Martyn will check GitHub when you open this conversation. Only public pull requests are supported.</small></label>}
        {notice && <p role="alert">{notice}</p>}
        <div className="actions"><button className="secondary" disabled={saving} type="button" onClick={dismiss}>{t("dialog.cancel")}</button>
          <button className={dialog === "Delete" ? "primary threadDelete" : "primary"} disabled={saving}>{saving ? "Working…" : dialog === "Delete" ? "Delete" : "Link"}</button></div>
      </form>
    </dialog>, host)}
    {notice && !dialog && host && createPortal(<div className="toast" role="status">{notice}</div>, host)}
  </>;
}
