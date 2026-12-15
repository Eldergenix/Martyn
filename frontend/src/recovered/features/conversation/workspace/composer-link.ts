import { mergeAttributes } from "@tiptap/core";
import { Link, isAllowedUri } from "@tiptap/extension-link";
import { DOMSerializer, type Mark, type Node } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { contextReferenceIconElement } from "./context-reference-chip";
import { createComposerLinkPopover, isBareComposerLink, type ComposerLinkInteractions } from "./composer-link-popover";
import "./context-reference-chip.css";

const PRESENTATION_KEY = new PluginKey<DecorationSet>("composer-link-presentation");
const INTERACTIVE_ATTRIBUTES = new Set(["role", "aria-haspopup", "aria-expanded", "data-interactive", "data-underline-on-hover", "tabindex", "title"]);

/** Presentation only: the saved mark, never the label, owns its destination. */
function linkDecorations(doc: Node, defaultProtocol: string, options: ComposerLinkInteractions): DecorationSet {
  const decorations: Decoration[] = [];
  let run: { from: number; to: number; mark: Mark; marks: readonly Mark[]; text: string } | null = null;
  const finish = () => {
    if (run === null) return;
    const { from, to, mark, marks, text } = run;
    if (isBareComposerLink(mark, text, defaultProtocol)) decorations.push(Decoration.inline(from, to, {
      class: "cw-composer-link__url", "data-breakable-url": "true",
    }));
    let iconUrl: string | null | undefined;
    if (typeof mark.attrs.sourceAppId === "string") {
      try { iconUrl = options.resolveSourceIcon?.(mark.attrs.sourceAppId); } catch { /* The URL remains usable while a catalog refreshes. */ }
    }
    decorations.push(Decoration.widget(from, () => {
      const icon = document.createElement("span");
      icon.className = "cw-context-chip__icon cw-composer-link__icon";
      icon.setAttribute("data-inline-url-icon", "true"); icon.setAttribute("aria-hidden", "true");
      icon.dataset.markdownCopy = "exclude"; icon.contentEditable = "false";
      icon.append(contextReferenceIconElement({ kind: "url", iconUrl }));
      return icon;
    }, { side: -1, marks, key: JSON.stringify([from, mark.attrs.href, mark.attrs.sourceAppId, iconUrl ?? null]) }));
    run = null;
  };
  doc.descendants((node, pos) => {
    if (!node.isText) { finish(); return; }
    const mark = node.marks.find(value => value.type.name === "link");
    if (mark == null) { finish(); return; }
    if (run !== null && run.to === pos && run.mark.eq(mark)) {
      run.text += node.text ?? ""; run.to += node.nodeSize;
    } else {
      finish(); run = { from: pos, to: pos + node.nodeSize, mark, marks: node.marks, text: node.text ?? "" };
    }
  });
  finish();
  return DecorationSet.create(doc, decorations);
}

/** Native Bur (app-initial#3038400), using this editor's existing Link authority. */
export const PromptLink = Link.extend<import("@tiptap/extension-link").LinkOptions & ComposerLinkInteractions>({
  inclusive() { return false; },
  addAttributes() {
    return {
      ...this.parent?.(),
      title: { default: null, parseHTML: element => element.getAttribute("title") },
      isAutolink: {
        default: null,
        parseHTML: element => element.hasAttribute("data-breakable-url") ? true : null,
        renderHTML: () => ({}),
      },
      // Saved document metadata is presentation only; clipboard HTML cannot
      // grant a source identity or replay an old literal-markdown occurrence.
      sourceAppId: { default: null, parseHTML: () => null, renderHTML: () => ({}) },
      isGeneratedAutolink: { default: false, parseHTML: () => false, renderHTML: () => ({}) },
      literalMarkdownOccurrenceId: { default: null, parseHTML: () => null, renderHTML: () => ({}) },
      literalMarkdownSource: { default: null, parseHTML: () => null, renderHTML: () => ({}) },
    };
  },
  parseHTML() {
    return [...this.parent?.() ?? [], {
      tag: "span[text-link-href]",
      getAttrs: (element: HTMLElement) => {
        const href = element.getAttribute("text-link-href");
        if (!href || href.length > 32_768 || /[\u0000-\u001f\u007f]/u.test(href)
          || !this.options.isAllowedUri(href, {
            defaultValidate: value => !!isAllowedUri(value, this.options.protocols),
            protocols: this.options.protocols,
            defaultProtocol: this.options.defaultProtocol,
          })) return false;
        return { href, title: element.getAttribute("text-link-title"), isAutolink: element.hasAttribute("data-breakable-url") };
      },
    }];
  },
  renderHTML({ mark, HTMLAttributes }) {
    // Let the parent perform its URI check and preserve target/rel/custom attrs.
    const inherited = this.parent?.({ mark, HTMLAttributes: mergeAttributes(HTMLAttributes, {
      class: "cw-context-chip cw-composer-link", "data-layout": "inline-flow", "data-font-weight": "inherit",
    }) });
    if (Array.isArray(inherited) && inherited[0] === "a" && typeof inherited[1] === "object"
      && inherited[1] !== null && !Array.isArray(inherited[1])) {
      return ["a", inherited[1], ["span", { class: "cw-context-chip__label" }, 0]];
    }
    return inherited ?? ["span", {}, 0];
  },
  addMarkView() {
    return ({ mark }) => {
      // Reuse the same parent-validated serialization. Floating controls own
      // only these ephemeral attributes; text and destination edits still go
      // through ProseMirror, without reparsing saved source metadata.
      const { dom, contentDOM } = DOMSerializer.renderSpec(document, mark.type.spec.toDOM!(mark, true));
      return { dom, contentDOM, ignoreMutation: mutation => mutation.type === "attributes"
        && mutation.target === dom && INTERACTIVE_ATTRIBUTES.has(mutation.attributeName ?? "") };
    };
  },
  addProseMirrorPlugins() {
    const options = this.options, defaultProtocol = options.defaultProtocol;
    return [...this.parent?.() ?? [], new Plugin<DecorationSet>({
      key: PRESENTATION_KEY,
      state: {
        init: (_, state) => linkDecorations(state.doc, defaultProtocol, options),
        apply: (transaction, current) => transaction.docChanged || transaction.getMeta("composer-link-presentation-refresh")
          ? linkDecorations(transaction.doc, defaultProtocol, options) : current,
      },
      props: { decorations: state => PRESENTATION_KEY.getState(state) },
      view: view => createComposerLinkPopover(view, options),
    })];
  },
});
