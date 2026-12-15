import type { WorkspacePage } from "../../../../source/shared/workspace-content";
import type { CommandPaletteFile } from "../command-palette-search-provider";

export type SpacesSection = "all" | "pages" | "sites" | "images" | "drive" | "trash";
export type SpacesTab = "suggested" | "favorites" | "yours" | "shared" | "creations" | "uploads";
export interface SpacesPreferences {
  view: "list" | "grid";
  sort: "activity" | "name" | "oldest";
  favorites: string[];
  trash: string[];
}
export const DEFAULT_SPACES_PREFERENCES: SpacesPreferences = { view: "list", sort: "activity", favorites: [], trash: [] };
export const spaceFileKey = (file: CommandPaletteFile) => `${file.agentId}:${file.entryId}:${file.fileName}`;

export function readSpacesPreferences(key: string): SpacesPreferences {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    if (!value || typeof value !== "object") return DEFAULT_SPACES_PREFERENCES;
    const keys = (input: unknown) => Array.isArray(input) ? input.filter((id): id is string => typeof id === "string" && id.length < 4096).slice(0, 5000) : [];
    return { view: value.view === "grid" ? "grid" : "list", sort: ["activity", "name", "oldest"].includes(value.sort) ? value.sort : "activity", favorites: keys(value.favorites), trash: keys(value.trash) };
  } catch { return DEFAULT_SPACES_PREFERENCES; }
}

export function isSpacePageTrashed(page: WorkspacePage, pages: readonly WorkspacePage[]): boolean {
  const seen = new Set<string>();
  let current: WorkspacePage | undefined = page;
  while (current && !seen.has(current.id)) {
    if (current.trashedAt != null) return true;
    seen.add(current.id);
    current = current.parentId ? pages.find(item => item.id === current!.parentId) : undefined;
  }
  return false;
}

export function spaceActivity(timestamp: number, relative = true): string {
  if (!timestamp) return "—";
  const elapsed = Math.max(0, Date.now() - timestamp);
  if (relative) {
    if (elapsed < 60_000) return "just now";
    if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)}m`;
    if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)}h`;
    if (elapsed < 604_800_000) return `${Math.floor(elapsed / 86_400_000)}d`;
  }
  const date = new Date(timestamp);
  if (date.toDateString() === new Date().toDateString()) return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}

export const SPACE_TEMPLATES = [
  { id: "guide", title: "Your guide to pages", icon: "graduation", color: "#6e9cf7", markdown: "> 💡 Pages are a place for you to write, build, and work with Nullwright. Use this page as your playground to learn the basics — and have fun!\n\n## Getting started\n\n- [ ] **Play with this page.** Click any block to edit it. Type `/` to add headings, images, checklists, tables, and more.\n\n- [ ] **Work with Nullwright.** Use the composer below to start a chat with this page as context.\n\n- [ ] **Get organized.** Nest pages inside pages. Type `/page` to create a page inside this one.\n\n- [ ] **Make it yours.** Add a favorite or export your page from its title menu. Use Share to connect a Google document, invite people, and work together.\n\n## Imagine anything, and make it real\n\nBring your ideas together with notes, tables, images, and code. Ask Nullwright to help turn a rough outline into something useful.\n\n## Everything in one place\n\nFind your pages, files, saved sites, and images in Space. Use search and favorites to get back to what matters." },
  { id: "todo", title: "To-do list", icon: "checklist", color: "#00bba5", markdown: "## Today\n\n- [ ] Pick the most important thing\n- [ ] Make time for focused work\n- [ ] Review and wrap up\n\n## Coming up\n\n- [ ] Add your next task\n\n## Notes\n\nA place for ideas along the way." },
  { id: "weekly", title: "Weekly update", icon: "notebook", color: "#f266ae", markdown: "## This week\n\nWhat moved forward?\n\n## Highlights\n\n- Add a win worth sharing\n\n## In progress\n\n| Project | Status | Next step |\n| --- | --- | --- |\n| Your project | In progress | Add a next step |\n\n## Next week\n\n- [ ] Set your priorities\n\n## Questions & blockers\n\nWhat would help you move forward?" },
  { id: "project", title: "Project tracker", icon: "chart", color: "#a85ef5", markdown: "## Overview\n\nDescribe the goal and what success looks like.\n\n## Tasks\n\n| Task | Owner | Status | Due |\n| --- | --- | --- | --- |\n| Define scope | You | In progress | — |\n| First draft | You | Not started | — |\n\n## Milestones\n\n- [ ] Plan\n- [ ] Build\n- [ ] Review\n\n## Resources\n\nAdd useful links and notes here." },
  { id: "release", title: "Release notes", icon: "file", color: "#a1a1a1", markdown: "## What’s new\n\nDescribe the latest improvements.\n\n## Improvements\n\n- Add an improvement\n\n## Fixes\n\n- Describe a fix\n\n## Notes\n\nAnything else people should know?" },
] as const;
