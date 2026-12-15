import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { SandPopover } from "../../recovered/ui/sand-floating-primitives";
import "./project-picker.css";
import { CursorIcon } from "./CursorIcon";

export interface HomeProject {
  id: string;
  name: string;
}

export interface ProjectPickerProps {
  projects: readonly HomeProject[];
  selectedProjectId: string | null;
  onSelectProject(id: string | null): void;
  onCreateProject?(): void;
  disabled?: boolean;
  variant?: "composer" | "hero";
}

function ProjectIcon() {
  return <CursorIcon name="person" />;
}

/** Codex s4 -> i4 -> hkt picker, adapted to explicitly created Praxa agents. */
export function ProjectPicker({ projects, selectedProjectId, onSelectProject, onCreateProject, disabled, variant = "composer" }: ProjectPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const selected = projects.find((project) => project.id === selectedProjectId);
  const filtered = projects.filter((project) => project.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));

  const close = (restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  };
  const choose = (id: string | null) => {
    onSelectProject(id);
    close();
    document.querySelector<HTMLElement>(".codex-home [contenteditable='true'], .codex-home textarea")?.focus();
  };

  const updateOpen = (next: boolean) => {
    if (next) setQuery("");
    else if (menuRef.current?.contains(document.activeElement)) triggerRef.current?.focus({ preventScroll: true });
    setOpen(next);
  };

  useEffect(() => {
    if (open) searchRef.current?.focus({ preventScroll: true });
  }, [open]);

  const navigate = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Tab") { close(true); return; }
    const buttons = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!buttons.length) return;
      const current = buttons.findIndex((button) => button === document.activeElement);
      const next = current < 0 ? (event.key === "ArrowDown" ? 0 : buttons.length - 1) : (current + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next]?.focus();
    } else if (event.key === "Enter" && event.target === searchRef.current) {
      event.preventDefault();
      if (filtered[0]) choose(filtered[0].id);
    }
  };

  const content = <div ref={menuRef} onKeyDown={navigate}>
    <label className="cw-project-picker-search">
      <CursorIcon name="search" />
      <input ref={searchRef} type="search" placeholder="Search agents" aria-label="Search agents" role="combobox" aria-expanded={open} aria-controls={listId} value={query} onChange={(event) => setQuery(event.currentTarget.value)} />
    </label>
    <div className="cw-project-picker-separator" />
    {onCreateProject && !query.trim() && <button className="ui-menu__row cw-project-picker-item" type="button" aria-label="Create a new Praxa agent" onClick={() => { close(); onCreateProject(); }}><CursorIcon name="plus" /><span>Create</span></button>}
    <div className="cw-project-picker-list" id={listId} role="listbox" aria-label="Agents">
      {!query.trim() ? <button className="ui-menu__row cw-project-picker-item" type="button" role="option" aria-label="General conversation" aria-selected={selectedProjectId == null} onClick={() => choose(null)}><CursorIcon name="new" /><span>General</span>{selectedProjectId == null ? <CursorIcon name="check" /> : null}</button> : null}
      {filtered.map((project) => <button className="ui-menu__row cw-project-picker-item" type="button" role="option" aria-selected={project.id === selectedProjectId} key={project.id} onClick={() => choose(project.id)}><ProjectIcon /><span>{project.name}</span>{project.id === selectedProjectId && <CursorIcon name="check" />}</button>)}
      {filtered.length === 0 && <p className="cw-project-picker-empty">{query.trim() ? "No agents found" : "No agents yet"}</p>}
    </div>
  </div>;

  return <span className={`cw-project-picker-trigger cw-project-picker-trigger--${variant}`}>
    <SandPopover open={open} onOpenChange={updateOpen} placement={variant === "hero" ? "bottom" : "top-start"} offset={4} ariaLabel="Choose agent" returnFocus={false} contentClassName="cw-project-picker-menu" content={content}>
      <button ref={triggerRef} type="button" className={variant === "hero" ? "cw-project-picker-hero" : "codex-home__action"} aria-label={selected ? `Change agent: ${selected.name}` : "Choose agent for a general conversation"} disabled={disabled} onKeyDown={event => { if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); updateOpen(true); } }}>
        {variant === "composer" && <ProjectIcon />}
        <span>{selected?.name ?? "General"}{variant === "hero" ? "?" : ""}</span>
      </button>
    </SandPopover>
    {selected && variant === "composer" && <button className="cw-project-picker-clear" type="button" aria-label="General conversation" disabled={disabled} onClick={() => choose(null)}><CursorIcon name="close" /></button>}
  </span>;
}
