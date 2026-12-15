import { useEffect, useRef, useState, type ReactNode } from "react";
import { SandTooltip } from "../../recovered/ui/sand-floating-primitives";
import { CodexIcon, type CodexIconName } from "./CodexIcon";

export type CodexPage = "home" | "space" | "studio" | "calendar" | "scheduled" | "plugins" | "projects";

// Codex's LQr/zQr selects the native exclusion from Electron's reported UA.
export function workspaceNativeTitlebarInset(platform: string | undefined): string {
  if (platform !== "darwin") return "0px";
  const version = typeof navigator === "undefined" ? null : /Mac OS X (\d+)[_.](\d+)/i.exec(navigator.userAgent);
  return version?.[1] === "10" && Number(version[2]) <= 15 ? "82px" : "92px";
}

export type WorkspaceIconName = CodexPage | "search" | "new" | "sidebar" | "sidebar-right" | "settings" | "back" | "forward" | "plus" | "globe";

// CodexIcon owns native optical sizing. Sidebar visibility controls choose CQr's
// open/closed glyphs; the right-panel control reorients that same native artwork.
export function WorkspaceIcon({ name, selected, size, expanded }: { name: WorkspaceIconName; selected?: boolean; size?: number; expanded?: boolean }) {
  const iconSize = size ?? (["back", "forward", "plus", "globe", "sidebar", "sidebar-right"].includes(name) ? 16 : 20);
  const glyph: CodexIconName = name === "projects" ? "agents"
    : name === "sidebar" || name === "sidebar-right" ? expanded === false ? "sidebar-hidden" : "sidebar"
    : name;
  return <CodexIcon name={glyph} selected={selected} size={iconSize} data-workspace-icon={name} style={name === "sidebar-right" ? { transform: "scaleX(-1)" } : undefined} />;
}

function NavigationButton({ name, label, selected, onClick }: {
  name: CodexPage | "settings";
  label: string;
  selected?: boolean;
  onClick(): void;
}) {
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const tooltipDismissed = useRef(false);
  const dismissTooltip = () => { tooltipDismissed.current = true; setTooltipOpen(false); };
  return <SandTooltip title={label} placement="right" openDelay={200} closeDelay={100} open={tooltipOpen} onOpenChange={(open) => setTooltipOpen(open && !tooltipDismissed.current)}>
    <button type="button" className="cw-navigation-button" aria-current={selected ? "page" : undefined} aria-label={label} onMouseEnter={() => { tooltipDismissed.current = false; }} onFocus={() => { tooltipDismissed.current = false; }} onBlur={dismissTooltip} onKeyDown={(event) => { if (event.key === "Escape") dismissTooltip(); }} onClick={(event) => {
      event.preventDefault();
      dismissTooltip();
      onClick();
    }}><WorkspaceIcon name={name} selected={selected} /></button>
  </SandTooltip>;
}

export function WorkspaceNavigation({ page, onNavigate, onOpenSettings, footer }: {
  page: CodexPage | "org-chart" | "profile" | null;
  onNavigate(page: CodexPage): void;
  onOpenSettings(): void;
  footer?: ReactNode;
}) {
  return <nav className="cw-navigation" aria-label="App navigation">
    <div className="cw-navigation-destinations">
      {(["home", "space", "studio", "calendar", "scheduled", "plugins"] as const).map((item) => {
        const label = item[0].toUpperCase() + item.slice(1);
        const selected = page === item || (page == null && item === "home");
        return <NavigationButton key={item} name={item} selected={selected} label={label} onClick={() => onNavigate(item)} />;
      })}
      <div className="cw-navigation-separator" aria-hidden="true" />
      <NavigationButton name="projects" selected={page === "projects"} label="Agents" onClick={() => onNavigate("projects")} />
    </div>
    {footer ?? <NavigationButton name="settings" label="Settings" onClick={onOpenSettings} />}
  </nav>;
}

export function WorkspaceSidebarHeader({ page, onNewChat, onSearch, onCreateAgent }: {
  page: CodexPage | "org-chart" | "profile" | null;
  onNewChat(): void;
  onSearch(): void;
  onCreateAgent?(): void;
}) {
  const headerRef = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const content = headerRef.current?.closest(".cw-sidebar-content");
    if (!content) return;
    const update = () => setScrolled(Array.from(content.querySelectorAll<HTMLElement>(".sand-agents-list, .cw-contextual-navigation, .cw-data-sidebar, .codex-plugins-sidebar")).some((element) => element.scrollTop > 0));
    update();
    content.addEventListener("scroll", update, { capture: true, passive: true });
    return () => content.removeEventListener("scroll", update, true);
  }, [page]);
  const searchLabel = page == null || page === "home" ? "Search chats" : page === "projects" ? "Search agents" : `Search ${page}`;
  return <div className="cw-sidebar-heading" data-scrolled={scrolled || undefined} ref={headerRef}>
    <div className="cw-sidebar-heading-row">
      <span className="cw-sidebar-heading-title">{page === "space" ? "Space" : page === "studio" ? "Studio" : page === "calendar" ? "Calendar" : page === "scheduled" ? "Scheduled" : page === "plugins" ? "Customize" : page === "projects" ? "Agents" : "Home"}</span>
      <div className="cw-sidebar-heading-actions">
        {onCreateAgent && page === "projects" ? <button type="button" title="New Praxa agent" aria-label="New Praxa agent" onClick={onCreateAgent}><WorkspaceIcon name="plus" /></button> : null}
        <button type="button" title={searchLabel} aria-label={searchLabel} onClick={onSearch}><WorkspaceIcon name="search" size={16} /></button>
      </div>
    </div>
    {page == null || page === "home" ? <button type="button" className="cw-sidebar-new" aria-label="New chat" aria-current={page === "home" ? "page" : undefined} onClick={onNewChat}><WorkspaceIcon name="new" size={16} /><span>New chat</span></button> : null}
  </div>;
}
