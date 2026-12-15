import type { Editor } from "@tiptap/core";
import { contextReferenceIconElement } from "./context-reference-chip";
import type { ComposerContextCategory, ComposerContextEntry, ComposerContextProvider, ComposerContextSection, ComposerContextSource } from "./composer-context-provider";
import { mountThemeTabsMaterial } from "../../../ui/theme-tabs-material";
import { isMotionReduced } from "../../../shared/motion-preference";
import "../../../ui/theme-tabs.css";
import "./composer-context-menu.css";

const CATEGORY_LABELS: Record<ComposerContextCategory, string> = { all: "All", people: "People", pages: "Pages", chats: "Chats" };
const EMPTY_LIMITS = { apps: 3, skills: 2, sites: 2, chats: 5, pages: 5 };
let nextMenuId = 0;

export interface ComposerMenuAction {
  readonly key: string;
  readonly label: string;
  readonly detail?: string;
  readonly icon: string;
  readonly iconUrl?: string;
  readonly disabled?: boolean;
  readonly run: () => void;
}
type MenuRow = ComposerContextEntry | ComposerMenuAction;
type MenuSection = Omit<ComposerContextSection, "entries"> & { readonly entries: readonly MenuRow[] };

interface MenuProps {
  readonly actions?: readonly ComposerMenuAction[];
  readonly synthetic?: boolean;
  readonly onDismiss?: () => void;
  readonly query: string;
  readonly editor: Editor;
  readonly command: (value: ComposerContextEntry) => void;
  readonly replaceQuery?: (query: string) => void;
  readonly clientRect?: (() => DOMRect | null) | null;
}

function searchScore(value: string, query: string): number {
  const candidate = value.toLocaleLowerCase(), words = query.trim().toLocaleLowerCase().split(/\s+/);
  let total = 0;
  for (const word of words) {
    if (candidate === word) { total += 1_000; continue; }
    const index = candidate.indexOf(word);
    if (index >= 0) { total += index === 0 ? 800 : /[\s_./-]/.test(candidate[index - 1]!) ? 650 : 500; continue; }
    let next = 0, gap = 0;
    for (const character of word) {
      const found = candidate.indexOf(character, next);
      if (found < 0) return 0;
      gap += found - next; next = found + 1;
    }
    total += Math.max(1, 100 - gap);
  }
  return total;
}

/** Codex kEc/MEc: one ranked Results list (8 globally, 20 in a category),
 * with Pages prioritised and exact app/plugin invocations next. */
function rankedEntries(sections: readonly ComposerContextSection[], query: string, limit: number): ComposerContextEntry[] {
  const values = sections.flatMap((section) => section.entries.map((entry) => {
    const candidates = [entry.label, ...(entry.searchTerms ?? []), entry.detail ?? ""];
    const scores = query.trim().split(/\s+/).map((word) => Math.max(...candidates.map((value) => searchScore(value, word))));
    const score = scores.every((value) => value > 0) ? scores.reduce((sum, value) => sum + value, 0) : 0;
    const priority = entry.category === "pages" ? -1
      : entry.category === "apps" && entry.label.toLocaleLowerCase().startsWith(query.trim().toLocaleLowerCase()) ? 0
        : ["chats", "files", "sites"].includes(entry.category) ? 3 : 2;
    return { entry, score: section.queryMatchMode === "source-ranked" ? Math.max(1, score) : score, priority };
  }));
  return values.filter((value) => value.score > 0).sort((a, b) => a.priority - b.priority || b.score - a.score)
    .slice(0, limit).map((value) => value.entry);
}

function mergeSections(sections: readonly ComposerContextSection[]): ComposerContextSection[] {
  const merged = new Map<string, ComposerContextSection>();
  for (const section of sections) {
    const key = section.id ?? section.category, previous = merged.get(key);
    if (!previous) { merged.set(key, section); continue; }
    const entries = [...previous.entries, ...section.entries];
    merged.set(key, { ...previous, ...section, entries: entries.filter((entry, index) => entries.findIndex((candidate) => candidate.key === entry.key) === index) });
  }
  return [...merged.values()];
}

/** LDc/WDc/fDc behaviour from installed Codex desktop source. The editor keeps
 * focus; the portal owns result selection, source submenus and category filters. */
export function createComposerContextMenu(provider: ComposerContextProvider, onOpenChange?: (open: boolean) => void, onVisibleChange?: (open: boolean) => void) {
  const id = `cw-mention-${++nextMenuId}`;
  let wrapper: HTMLDivElement | null = null, header: HTMLDivElement | null = null, list: HTMLDivElement | null = null;
  let props: MenuProps | null = null;
  let category: ComposerContextCategory = "all", submenu: ComposerContextSource | null = null;
  let rows: MenuRow[] = [], activeIndex = 0;
  let searchedSections: readonly ComposerContextSection[] = [], loading = false, searchError: string | null = null;
  let dismissed = false, request = 0;
  let controller: AbortController | null = null, timer: ReturnType<typeof setTimeout> | null = null, unsubscribe: (() => void) | null = null;
  let disposeTabsMaterial: (() => void) | null = null;

  const position = () => {
    if (!wrapper || !props || dismissed) return;
    const composer = props.editor.view.dom.closest(".sand-prompt-shell, .codex-home__composer");
    const rect = composer?.getBoundingClientRect() ?? props.clientRect?.();
    if (!rect) return;
    const messagesAppearance = wrapper.classList.contains("cw-messages-context-menu");
    const width = Math.min(messagesAppearance ? Math.min(rect.width || 360, 360) : rect.width || 420, window.innerWidth - 24);
    wrapper.style.width = `${Math.max(0, width)}px`;
    const available = Math.max(rect.top - 20, window.innerHeight - rect.bottom - 20);
    wrapper.style.maxHeight = `${Math.max(100, Math.min(320, available, window.innerHeight - 24))}px`;
    const height = wrapper.offsetHeight, above = rect.top - height - 8, below = rect.bottom + 8;
    const top = above >= 12 ? above : below + height <= window.innerHeight - 12 ? below : Math.max(12, window.innerHeight - height - 12);
    wrapper.style.top = `${Math.round(top)}px`;
    wrapper.style.left = `${Math.round(Math.max(12, Math.min(messagesAppearance ? rect.right - width : rect.left, window.innerWidth - width - 12)))}px`;
  };

  const highlight = (scroll = true) => {
    if (!list || !props) return;
    const buttons = list.querySelectorAll<HTMLButtonElement>("[role='option']:not([aria-disabled='true'])");
    buttons.forEach((button, index) => button.setAttribute("aria-selected", String(index === activeIndex)));
    const active = buttons[activeIndex];
    if (active) {
      props.editor.view.dom.setAttribute("aria-activedescendant", active.id);
      if (scroll) active.scrollIntoView({ block: "nearest" });
    } else props.editor.view.dom.removeAttribute("aria-activedescendant");
  };
  const dismiss = () => {
    dismissed = true; if (wrapper) wrapper.hidden = true;
    props?.editor.view.dom.setAttribute("aria-expanded", "false"); props?.editor.view.dom.removeAttribute("aria-activedescendant");
    onOpenChange?.(false); onVisibleChange?.(false); props?.onDismiss?.();
  };
  const select = (entry: MenuRow) => {
    if (!props) return;
    if ("run" in entry) { if (!entry.disabled) { dismiss(); entry.run(); } return; }
    provider.recordRecent(entry); props.command(entry);
  };
  const openSubmenu = (source: ComposerContextSource | null) => { submenu = source; activeIndex = 0; rows = []; search(); };
  const setCategory = (value: ComposerContextCategory) => { category = value; activeIndex = 0; rows = []; render(); };

  function render() {
    if (!header || !list || !wrapper || !props) return;
    const previousKey = rows[activeIndex]?.key, categories = provider.getCategories();
    if (!categories.includes(category)) category = "all";
    header.replaceChildren(); header.classList.toggle("cw-mention-menu__categories--submenu", submenu != null);
    if (submenu) {
      const back = document.createElement("button"); back.type = "button"; back.tabIndex = -1; back.className = "cw-mention-menu__back";
      back.setAttribute("aria-label", "Back to all mentions");
      back.append(contextReferenceIconElement({ kind: "back" }), document.createTextNode(submenu.title));
      back.addEventListener("mousedown", (event) => { event.preventDefault(); });
      back.addEventListener("click", () => { openSubmenu(null); }); header.append(back);
    } else categories.forEach((value) => {
      const button = document.createElement("button"); button.type = "button"; button.tabIndex = -1;
      button.setAttribute("role", "tab"); button.setAttribute("aria-selected", String(value === category)); button.textContent = CATEGORY_LABELS[value];
      button.addEventListener("mousedown", (event) => { event.preventDefault(); });
      button.addEventListener("click", () => { setCategory(value); }); header?.append(button);
    });
    const pending = loading ? (submenu ? [{ id: submenu.id, category: submenu.category, title: submenu.title, entries: [], isLoading: true }]
      : provider.getSearchSections?.().map((section) => ({ ...section, isLoading: true, ...(props!.query.trim() ? { emptyState: null } : {}) })) ?? []) : [];
    let sections: MenuSection[] = mergeSections([...(submenu ? [{ id: submenu.id, category: submenu.category, title: submenu.title, entries: submenu.getEntries?.(props.query) ?? [] }]
      : provider.getSections(props.query)), ...searchedSections, ...pending])
      .filter((section) => submenu || category === "all" || section.category === category);
    const sectionLoading = sections.some((section) => section.isLoading);
    if (props.query.trim()) {
      rows = rankedEntries(sections as ComposerContextSection[], props.query, category === "all" && !submenu ? 8 : 20);
      sections = [{ category: "files", title: "Results", entries: rows, showTitle: false,
        emptyState: loading || sectionLoading ? "Searching…" : searchError ?? sections.find((section) => section.emptyState)?.emptyState, isLoading: loading || sectionLoading }];
    } else {
      sections = sections.map((section) => ({ ...section, entries: section.entries.slice(0, submenu || category !== "all" ? 20 : EMPTY_LIMITS[section.category as keyof typeof EMPTY_LIMITS] ?? 20) }));
      rows = sections.flatMap((section) => section.entries);
    }
    if (category === "all" && !submenu && props.actions?.length) {
      const actions = props.actions.filter((action) => !props!.query.trim() || searchScore(action.label, props!.query) > 0);
      if (actions.length) sections.unshift({ id: "actions", category: "files", title: "", showTitle: false, entries: actions });
      rows = sections.flatMap((section) => section.entries);
    }
    // fDc keeps disabled actions visible, while navigation only visits choices
    // that can be selected. The editor remains the keyboard focus owner.
    rows = rows.filter((entry) => !("run" in entry && entry.disabled));
    const retainedIndex = previousKey ? rows.findIndex((entry) => entry.key === previousKey) : -1;
    activeIndex = retainedIndex >= 0 ? retainedIndex : Math.min(activeIndex, Math.max(0, rows.length - 1)); list.replaceChildren();
    const visible = sections.filter((section) => section.entries.length || section.emptyState || section.isLoading);
    const busy = loading || visible.some((section) => section.isLoading);
    list.setAttribute("aria-busy", String(busy));
    let index = 0;
    for (const section of visible) {
      const group = document.createElement("div"); group.className = "cw-mention-menu__section";
      if (section.showTitle !== false && (section.showTitle || visible.length > 1)) {
        const heading = document.createElement("div"); heading.className = "cw-mention-menu__section-title";
        heading.id = `${id}-section-${section.id ?? section.category}`; heading.textContent = section.title;
        group.setAttribute("role", "group"); group.setAttribute("aria-labelledby", heading.id); group.append(heading);
      }
      for (const entry of section.entries) {
        const rowIndex = rows.indexOf(entry), button = document.createElement("button"); button.type = "button"; button.tabIndex = -1; button.className = "cw-mention-menu__row";
        button.setAttribute("role", "option"); button.setAttribute("aria-selected", String(rowIndex >= 0 && rowIndex === activeIndex)); button.id = `${id}-option-${index++}`;
        button.title = [entry.label, "provenance" in entry ? entry.provenance ?? entry.detail : entry.detail].filter(Boolean).join("\n");
        if ("run" in entry && entry.disabled) button.setAttribute("aria-disabled", "true");
        button.append(contextReferenceIconElement({ kind: entry.icon, iconUrl: entry.iconUrl }));
        const content = document.createElement("span"); content.className = "cw-mention-menu__content";
        const label = document.createElement("span"); label.className = "cw-mention-menu__label"; label.textContent = entry.label; content.append(label);
        if (entry.detail) { const detail = document.createElement("span"); detail.className = "cw-mention-menu__detail"; detail.textContent = entry.detail; content.append(detail); }
        button.append(content);
        if ("submenu" in entry && entry.submenu) {
          const more = document.createElement("span"); more.className = "cw-mention-menu__more";
          const key = document.createElement("kbd"); key.textContent = "Tab"; more.append(key, document.createTextNode(" for more")); button.append(more);
        }
        // QEc keeps editor focus on press; only a completed click selects.
        button.addEventListener("mousedown", (event) => { event.preventDefault(); });
        button.addEventListener("click", () => { select(entry); });
        button.addEventListener("pointermove", () => { if (rowIndex >= 0) { activeIndex = rowIndex; highlight(false); } }); group.append(button);
      }
      if (!section.entries.length && (section.emptyState || section.isLoading)) {
        const state = document.createElement("p"); state.className = "cw-mention-menu__status"; state.setAttribute("role", "status");
        state.textContent = section.emptyState ?? `Loading ${section.title.toLowerCase()}…`; group.append(state);
      }
      list.append(group);
    }
    if (!visible.length) { const empty = document.createElement("p"); empty.className = "cw-mention-menu__status"; empty.setAttribute("role", "status"); empty.textContent = loading ? "Searching…" : searchError ?? "No results"; list.append(empty); }
    // Codex FEc lets normal prose continue after a failed multiword lookup.
    if (!props.synthetic && category === "all" && !submenu && /\s/.test(props.query) && props.query.trim() && !busy && !rows.length) dismiss();
    wrapper.hidden = dismissed; props.editor.view.dom.setAttribute("aria-expanded", String(!dismissed)); highlight(); position();
  }

  function search() {
    if (!props) return;
    const expected = ++request, query = props.query; controller?.abort(); if (timer) clearTimeout(timer);
    controller = new AbortController(); const signal = controller.signal; searchedSections = []; searchError = null;
    loading = submenu ? submenu.search != null : provider.searchSections != null || (provider.getSearchSections?.().length ?? 0) > 0;
    render(); if (!loading) return;
    const source = submenu;
    timer = setTimeout(() => {
      timer = null;
      const promise = Promise.resolve().then(() => source ? source.search!(query, signal).then((entries): readonly ComposerContextSection[] => [{ id: source.id, category: source.category, title: source.title, entries, queryMatchMode: source.queryMatchMode ?? "source-ranked" }])
        : provider.searchSections ? provider.searchSections(query, signal)
          : provider.searchFiles(query, signal).then((entries): readonly ComposerContextSection[] => [{ id: "files", category: "files", title: "Files", entries }]));
      void promise.then((sections) => { if (expected !== request || signal.aborted) return; searchedSections = sections; loading = false; render(); },
        () => { if (expected !== request || signal.aborted) return; loading = false; searchError = "Unable to search context"; render(); });
    }, query.trim() ? 100 : 0);
  }

  const onOutsidePointer = (event: PointerEvent) => { if (event.target instanceof Node && !wrapper?.contains(event.target) && !props?.editor.view.dom.contains(event.target)) dismiss(); };
  const onScroll = (event: Event) => { if (list && event.target === list) header?.classList.toggle("cw-mention-menu__categories--scrolled", list.scrollTop > 0); else position(); };

  return {
    onStart(next: MenuProps) {
      props = next; category = "all"; submenu = null; dismissed = false; activeIndex = 0;
      wrapper = document.createElement("div"); wrapper.className = `cw-mention-menu${next.editor.view.dom.closest(".cw-messages-composer") ? " cw-messages-context-menu" : ""}`;
      wrapper.setAttribute("aria-label", next.synthetic ? "Add context" : "Mention context");
      header = document.createElement("div"); header.className = "cw-mention-menu__categories"; header.setAttribute("role", "tablist"); header.setAttribute("aria-label", "Mention categories");
      list = document.createElement("div"); list.className = "cw-mention-menu__results"; list.id = id; list.setAttribute("role", "listbox"); list.setAttribute("aria-label", "Mention context");
      wrapper.append(header, list); document.body.append(wrapper); props.editor.view.dom.setAttribute("aria-controls", id); props.editor.view.dom.setAttribute("aria-autocomplete", "list"); props.editor.view.dom.setAttribute("aria-haspopup", "listbox");
      header.dataset.density = "compact";
      disposeTabsMaterial = mountThemeTabsMaterial(header, { preserveFocus: true, keyboardNavigation: false });
      props.editor.on("blur", dismiss); unsubscribe = provider.subscribe(() => { if (!dismissed) search(); });
      document.addEventListener("pointerdown", onOutsidePointer, true); window.addEventListener("resize", position); document.addEventListener("scroll", onScroll, true);
      search(); if (!dismissed) { onOpenChange?.(true); onVisibleChange?.(true); }
    },
    onUpdate(next: MenuProps) { const changed = props?.query !== next.query; props = next; if (changed) { dismissed = false; activeIndex = 0; rows = []; search(); } else render(); },
    onKeyDown({ event }: { readonly event: KeyboardEvent }) {
      if (dismissed || event.isComposing || event.keyCode === 229 || event.metaKey || event.altKey) return false;
      if (event.key === "Escape" && !event.ctrlKey && !event.shiftKey) { event.preventDefault(); event.stopPropagation(); if (submenu) openSubmenu(null); else dismiss(); return true; }
      if (!event.ctrlKey && !event.shiftKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
        if (submenu) { if (event.key === "ArrowLeft") openSubmenu(null); else return false; }
        else { const categories = provider.getCategories(), current = categories.indexOf(category), rtl = wrapper != null && getComputedStyle(wrapper).direction === "rtl", forward = event.key === (rtl ? "ArrowLeft" : "ArrowRight"); category = categories[(current + (forward ? 1 : -1) + categories.length) % categories.length]!; activeIndex = 0; rows = []; render(); }
        event.preventDefault(); event.stopPropagation(); return true;
      }
      const emacs = navigator.platform.startsWith("Mac") && event.ctrlKey;
      if ((!event.ctrlKey && !event.shiftKey && (event.key === "ArrowDown" || event.key === "ArrowUp")) || emacs && !event.shiftKey && (event.key === "n" || event.key === "p")) {
        // fDc/mBo only capture result-navigation keys with selectable rows.
        if (!rows.length) return false;
        const forward = event.key === "ArrowDown" || event.key === "n"; activeIndex = (activeIndex + (forward ? 1 : -1) + rows.length) % rows.length;
        event.preventDefault(); event.stopPropagation(); highlight(); return true;
      }
      if (!event.ctrlKey && !event.shiftKey && event.key === "Tab") {
        const entry = rows[activeIndex];
        if (entry && "completionQuery" in entry && entry.completionQuery != null && props?.replaceQuery) { event.preventDefault(); event.stopPropagation(); props.replaceQuery(entry.completionQuery); return true; }
        if (!entry || !("submenu" in entry) || !entry.submenu) return false;
        event.preventDefault(); event.stopPropagation(); openSubmenu(entry.submenu); return true;
      }
      if (!event.ctrlKey && !event.shiftKey && event.key === "Enter") { const entry = rows[activeIndex]; if (!entry) return false; event.preventDefault(); event.stopPropagation(); select(entry); return true; }
      return false;
    },
    onExit() {
      disposeTabsMaterial?.(); disposeTabsMaterial = null;
      request += 1; controller?.abort(); if (timer) clearTimeout(timer); timer = null; unsubscribe?.(); unsubscribe = null; props?.editor.off("blur", dismiss);
      for (const attribute of ["aria-expanded", "aria-controls", "aria-autocomplete", "aria-activedescendant", "aria-haspopup"]) props?.editor.view.dom.removeAttribute(attribute);
      document.removeEventListener("pointerdown", onOutsidePointer, true); window.removeEventListener("resize", position); document.removeEventListener("scroll", onScroll, true);
      const closing = wrapper;
      if (closing && !closing.hidden && !isMotionReduced()) {
        closing.inert = true;
        closing.setAttribute("aria-hidden", "true");
        const fade = closing.animate([{ opacity: getComputedStyle(closing).opacity }, { opacity: 0 }], { duration: 120, easing: "cubic-bezier(.4, 0, 1, 1)", fill: "forwards" });
        void fade.finished.then(() => closing.remove(), () => closing.remove());
      } else closing?.remove();
      wrapper = null; header = null; list = null; props = null; rows = []; onOpenChange?.(false); onVisibleChange?.(false);
    },
  };
}
