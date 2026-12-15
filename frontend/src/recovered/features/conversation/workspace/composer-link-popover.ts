import type { Mark } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import { resolveFloatingPosition } from "../../../ui/sand-floating-primitives";
import { DISMISSABLE_LAYER_OWNER_ATTRIBUTE } from "../../../ui/overlay-primitives";
import { contextReferenceIconElement } from "./context-reference-chip";
import "./composer-link-popover.css";

export interface ComposerLinkInteractions {
  getOwnerKey?(): string;
  isEnabled?(): boolean;
  getFloatingOwner?(): string | null;
  getOpenExternal?(): ((href: string) => void | Promise<void>) | undefined;
  resolveSourceIcon?(sourceAppId: string): string | null | undefined;
}

/** Native ML: absolute HTTP(S), or mailto; never infer an authored destination. */
export function composerLinkUrl(value: string): string | null {
  const href = value.trim();
  if (!href || href.length > 32_768 || /[\u0000-\u001f\u007f]/u.test(href)) return null;
  try {
    const url = new URL(href);
    if (url.protocol === "mailto:") return href;
    return ["http:", "https:"].includes(url.protocol) && !/\s/u.test(href) ? href : null;
  } catch { return null; }
}

export function isBareComposerLink(mark: Mark, text: string, defaultProtocol = "https"): boolean {
  return mark.attrs.isAutolink === true || mark.attrs.isAutolink == null
    && typeof mark.attrs.href === "string" && (text === mark.attrs.href || `${defaultProtocol}://${text}` === mark.attrs.href);
}

type LinkOccurrence = { from: number; to: number; mark: Mark; marks: readonly Mark[]; text: string; href: string };
function occurrence(view: EditorView, element: HTMLElement): LinkOccurrence | null {
  if (!element.isConnected || !view.dom.contains(element)) return null;
  try {
    const from = view.posAtDOM(element, 0), to = view.posAtDOM(element, element.childNodes.length);
    const first = view.state.doc.nodeAt(from), mark = first?.marks.find(value => value.type.name === "link");
    if (!first?.isText || !mark || typeof mark.attrs.href !== "string" || to <= from) return null;
    let valid = true;
    view.state.doc.nodesBetween(from, to, node => {
      if (node.isText && !node.marks.some(value => value.eq(mark))) valid = false;
    });
    return valid ? { from, to, mark, marks: first.marks, text: view.state.doc.textBetween(from, to), href: mark.attrs.href } : null;
  } catch { return null; }
}

type Draft = { element: HTMLElement; ownerKey: string; link: LinkOccurrence; mode: "actions" | "text" | "url"; value: string; opening: boolean };
let nextPopoverId = 0;
function attribute(element: HTMLElement, name: string, value: string | null) {
  if (element.getAttribute(name) === value) return;
  if (value == null) element.removeAttribute(name); else element.setAttribute(name, value);
}

/** Native Popper's referenceHidden uses the viewport and clipping ancestors. */
function hiddenLinkAnchor(element: HTMLElement, rect: DOMRect): boolean {
  let left = 0, top = 0, right = window.innerWidth, bottom = window.innerHeight;
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const style = window.getComputedStyle(parent);
    const clips = (overflow: string) => /(?:auto|scroll|hidden|clip|overlay)/u.test(overflow);
    const clipX = clips(style.overflowX || style.overflow), clipY = clips(style.overflowY || style.overflow);
    if (!clipX && !clipY) continue;
    const bounds = parent.getBoundingClientRect();
    // Client bounds exclude borders and scrollbars, retaining rendered scale.
    const scaleX = parent.offsetWidth > 0 ? bounds.width / parent.offsetWidth : 1;
    const scaleY = parent.offsetHeight > 0 ? bounds.height / parent.offsetHeight : 1;
    const innerLeft = bounds.left + parent.clientLeft * scaleX;
    const innerTop = bounds.top + parent.clientTop * scaleY;
    if (clipX) { left = Math.max(left, innerLeft); right = Math.min(right, parent.offsetWidth > 0 ? innerLeft + parent.clientWidth * scaleX : bounds.right); }
    if (clipY) { top = Math.max(top, innerTop); bottom = Math.min(bottom, parent.offsetHeight > 0 ? innerTop + parent.clientHeight * scaleY : bounds.bottom); }
  }
  return rect.right <= left || rect.left >= right || rect.bottom <= top || rect.top >= bottom;
}

/** QIc/sLc: one DOM-owned link occurrence, independent of the composer form. */
export function createComposerLinkPopover(view: EditorView, options: ComposerLinkInteractions) {
  let draft: Draft | null = null, form: HTMLFormElement | null = null;
  let input: HTMLInputElement | null = null, error: HTMLSpanElement | null = null;
  let geometryObserver: ResizeObserver | null = null;
  const errorId = `cw-link-error-${++nextPopoverId}`;
  const ownerKey = () => options.getOwnerKey?.() ?? "";
  const enabled = () => view.editable && options.isEnabled?.() !== false;
  const current = (value: Draft): LinkOccurrence | null => {
    if (draft !== value || !enabled() || ownerKey() !== value.ownerKey) return null;
    const live = occurrence(view, value.element);
    return live != null && live.mark.eq(value.link.mark) && live.text === value.link.text ? live : null;
  };
  const close = (restoreFocus = false) => {
    const previous = draft, canRestore = previous != null && enabled() && ownerKey() === previous.ownerKey;
    geometryObserver?.disconnect(); geometryObserver = null;
    draft = null; form?.remove(); form = null; input = null; error = null;
    if (previous) attribute(previous.element, "aria-expanded", "false");
    if (restoreFocus && canRestore) {
      if (previous!.element.isConnected && view.dom.contains(previous!.element)) previous!.element.focus({ preventScroll: true });
      else view.focus();
    }
  };
  const place = () => {
    if (!draft || !form) return;
    if (!current(draft)) { close(); return; }
    const rect = draft.element.getBoundingClientRect();
    // Scrolling hides the surface without discarding an in-progress link edit.
    const hidden = hiddenLinkAnchor(draft.element, rect);
    form.style.visibility = hidden ? "hidden" : "";
    form.style.pointerEvents = hidden ? "none" : "";
    const position = resolveFloatingPosition(rect, form.getBoundingClientRect(), "top", 4,
      { width: window.innerWidth, height: window.innerHeight, padding: 8 });
    form.style.left = `${position.left}px`; form.style.top = `${position.top}px`;
  };
  const showError = (message: string) => {
    if (!form) return;
    if (!error) { error = document.createElement("span"); error.id = errorId; error.className = "cw-composer-link-popover__error"; error.setAttribute("role", "alert"); form.append(error); }
    error.textContent = message;
    if (input) { input.setAttribute("aria-invalid", "true"); input.setAttribute("aria-describedby", errorId); }
  };
  const save = (value: Draft) => {
    if (value.mode === "actions" || !current(value)) { if (draft === value) close(); return; }
    const text = value.mode === "text" ? value.value.trim() : value.link.text;
    if (!text) return;
    const href = value.mode === "text" ? value.link.href : value.value.trim() ? composerLinkUrl(value.value) : null;
    if (value.mode === "url" && value.value.trim() && href == null) { showError("Enter an HTTP, HTTPS, or mailto link"); return; }
    const live = current(value);
    if (!live) { close(); return; }
    const marks = live.marks.flatMap(mark => mark.type.name !== "link" ? [mark] : href == null ? [] : [mark.type.create({
      ...mark.attrs, href, isAutolink: false, isGeneratedAutolink: false,
      literalMarkdownOccurrenceId: null, literalMarkdownSource: null,
    })]);
    const transaction = view.state.tr.replaceWith(live.from, live.to, view.state.schema.text(text, marks)).setMeta("preventAutolink", true);
    close(); view.dispatch(transaction);
    if (value.element.isConnected && view.dom.contains(value.element)) value.element.focus({ preventScroll: true });
    else view.focus();
  };
  const render = () => {
    const value = draft;
    if (!value || !current(value)) { close(); return; }
    if (!form) {
      form = document.createElement("form"); form.noValidate = true;
      form.tabIndex = -1;
      form.setAttribute("role", "dialog"); form.setAttribute("aria-label", "Link options");
      form.setAttribute("data-sand-floating-surface", "true");
      const floatingOwner = options.getFloatingOwner?.();
      if (floatingOwner) form.setAttribute(DISMISSABLE_LAYER_OWNER_ATTRIBUTE, floatingOwner);
      form.addEventListener("mousedown", event => { if (draft?.mode === "actions") event.preventDefault(); });
      form.addEventListener("submit", event => { event.preventDefault(); event.stopPropagation(); save(value); });
      form.addEventListener("keydown", event => {
        event.stopPropagation();
        if (!current(value)) { if (draft === value) close(); return; }
        if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey || event.altKey) return;
        if (event.key === "Tab" && form) {
          // Native PopoverContentImpl loops its non-modal FocusScope. Keep an
          // unfinished field mounted when Tab reaches either control edge.
          const controls = [...form.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input, button")]
            .filter(control => !control.disabled && control.tabIndex >= 0 && !control.closest("[hidden], [inert]")
              && window.getComputedStyle(control).visibility !== "hidden" && window.getComputedStyle(control).display !== "none");
          const first = controls[0], last = controls.at(-1), active = form.ownerDocument.activeElement;
          const wrapsBack = event.shiftKey && (active === first || active === form), wrapsForward = !event.shiftKey && active === last;
          const next = wrapsBack ? last : wrapsForward ? first : undefined;
          if (next) {
            event.preventDefault(); next.focus({ preventScroll: true });
            if ("select" in next) next.select();
          } else if (!first && active === form) event.preventDefault();
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          if (draft?.mode !== "actions") { if (draft) { draft.mode = "actions"; draft.value = ""; render(); } }
          else close(true);
        }
      });
      document.body.append(form);
    }
    form.className = `cw-composer-link-popover cw-composer-link-popover--${value.mode}`;
    form.replaceChildren(); input = null; error = null;
    const action = (label: string, icon: "linkOpen" | "linkText" | "linkEdit", run: () => void) => {
      const button = document.createElement("button"); button.type = "button";
      button.disabled = value.opening; button.className = "cw-composer-link-popover__action";
      button.append(contextReferenceIconElement({ kind: icon }), document.createTextNode(label));
      button.addEventListener("click", event => {
        event.preventDefault(); event.stopPropagation();
        if (!button.isConnected || !form?.contains(button)) return;
        if (current(value)) run(); else if (draft === value) close();
      });
      form!.append(button); return button;
    };
    if (value.mode === "actions") {
      const openExternal = options.getOpenExternal?.(), href = composerLinkUrl(value.link.href);
      if (openExternal && href && /^https?:/i.test(href)) action("Open link", "linkOpen", () => {
        if (value.opening || !current(value)) return;
        const open = options.getOpenExternal?.();
        if (!open) { close(); return; }
        value.opening = true; render();
        const settle = (cause?: unknown) => {
          if (!current(value)) { if (draft === value) close(); return; }
          if (cause == null) { close(true); return; }
          value.opening = false; render(); showError("Could not open this link. Try again.");
        };
        try { void Promise.resolve(open(href)).then(() => settle(), cause => settle(cause ?? new Error("Open failed"))); }
        catch (cause) { settle(cause); }
      });
      const text = action("Edit text", "linkText", () => { value.mode = "text"; value.value = value.link.text; render(); });
      action("Edit link", "linkEdit", () => { value.mode = "url"; value.value = value.link.href; render(); });
      place(); if (!value.opening) text.focus({ preventScroll: true });
    } else {
      input = document.createElement("input"); input.type = value.mode === "url" ? "url" : "text";
      const field = input;
      input.autocomplete = "off"; input.required = value.mode === "text";
      input.placeholder = value.mode === "text" ? "Link text" : "https://example.com";
      input.setAttribute("aria-label", value.mode === "text" ? "Text" : "URL"); input.value = value.value;
      const submit = document.createElement("button"); submit.type = "submit"; submit.className = "cw-composer-link-popover__save";
      submit.append(contextReferenceIconElement({ kind: "linkSave" }));
      const update = () => {
        const label = value.mode === "text" ? "Save link text" : value.value.trim() ? "Save link URL" : "Remove link";
        submit.setAttribute("aria-label", label); submit.title = label;
        submit.disabled = value.mode === "text" && !value.value.trim();
      };
      input.addEventListener("input", () => {
        if (input !== field || !field.isConnected) return;
        if (!current(value)) { if (draft === value) close(); return; }
        value.value = field.value; field.removeAttribute("aria-invalid"); field.removeAttribute("aria-describedby"); error?.remove(); error = null; update();
      });
      form.append(input, submit); update(); place(); input.focus({ preventScroll: true });
    }
  };
  const open = (element: HTMLElement): boolean => {
    if (!enabled()) return false;
    const link = occurrence(view, element);
    if (!link || !composerLinkUrl(link.href)) return false;
    close(); draft = { element, ownerKey: ownerKey(), link, mode: "actions", value: "", opening: false };
    attribute(element, "aria-expanded", "true"); render();
    const value = draft;
    if (value && form && typeof ResizeObserver !== "undefined") {
      geometryObserver = new ResizeObserver(() => { if (draft === value) place(); });
      geometryObserver.observe(form); geometryObserver.observe(element); geometryObserver.observe(view.dom);
      for (let parent = view.dom.parentElement; parent; parent = parent.parentElement) geometryObserver.observe(parent);
    }
    return true;
  };
  const target = (value: EventTarget | null) => value instanceof Element ? value.closest<HTMLElement>("a.cw-composer-link") : null;
  const click = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const element = target(event.target);
    if (element && open(element)) { event.preventDefault(); event.stopPropagation(); }
  };
  const keyboard = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey
      || !["Enter", " "].includes(event.key)) return;
    const element = target(event.target);
    if (!element || document.activeElement !== element) return;
    if (open(element)) { event.preventDefault(); event.stopPropagation(); }
  };
  const outside = (event: Event) => {
    if (!draft || event.target instanceof Node && (form?.contains(event.target) || draft.element.contains(event.target))) return;
    // Pointer dismissal returns focus before the outside control's default
    // focus runs. A focus-in dismissal already belongs to its new target.
    close(event.type === "pointerdown");
  };
  const synchronize = () => {
    for (const element of view.dom.querySelectorAll<HTMLElement>("a.cw-composer-link")) {
      const link = occurrence(view, element), interactive = enabled() && link != null && composerLinkUrl(link.href) != null;
      attribute(element, "role", interactive ? "button" : null); attribute(element, "aria-haspopup", interactive ? "dialog" : null);
      attribute(element, "aria-expanded", interactive ? String(draft?.element === element) : null);
      attribute(element, "data-interactive", interactive ? "true" : null); attribute(element, "data-underline-on-hover", interactive ? "true" : null);
      attribute(element, "tabindex", interactive ? "0" : "-1");
      if (interactive) attribute(element, "title", typeof link!.mark.attrs.title === "string" ? link!.mark.attrs.title : link!.href);
    }
    if (draft) place();
  };
  view.dom.addEventListener("click", click, true); view.dom.addEventListener("keydown", keyboard, true);
  document.addEventListener("pointerdown", outside, true); document.addEventListener("focusin", outside);
  window.addEventListener("resize", place); document.addEventListener("scroll", place, true);
  synchronize();
  return { update: synchronize, destroy() {
    close(); view.dom.removeEventListener("click", click, true); view.dom.removeEventListener("keydown", keyboard, true);
    document.removeEventListener("pointerdown", outside, true); document.removeEventListener("focusin", outside);
    window.removeEventListener("resize", place); document.removeEventListener("scroll", place, true);
  } };
}
