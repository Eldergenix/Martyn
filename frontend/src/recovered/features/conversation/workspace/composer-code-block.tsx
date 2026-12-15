import { CodeBlock, type CodeBlockOptions } from "@tiptap/extension-code-block";
import { InputRule, mergeAttributes, textblockTypeInputRule } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { newlineInCode } from "@tiptap/pm/commands";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { CodexIcon } from "../../../../production/codex-workspace/CodexIcon";
import { SandMenuContent, SandMenuItem, SandMenuRoot, SandMenuTrigger } from "../../../ui/sand-floating-primitives";
import { DismissableLayerOwnerContext, DISMISSABLE_LAYER_OWNER_ATTRIBUTE } from "../../../ui/overlay-primitives";
import { COMPOSER_CODE_LANGUAGES, composerCodeLanguageLabel, normalizeComposerCodeLanguage } from "./composer-code-languages";
import { closeComposerCodeFence, composerCodeLanguage, exitComposerCode, indentComposerCode, moveComposerCode, removeComposerCode, selectComposerCode } from "./composer-code-block-model";
import { detectComposerCodeLanguage, highlightEditableComposerCode } from "./composer-code-detection";
import type { ComposerCodeToken } from "./composer-code-engine";
import { currentCodeThemeId, subscribeCodeTheme } from "../../settings/overlay/code-theme-state";
import "./composer-code-block.css";

interface LanguageChoice { readonly label: string; readonly value: string }
const LANGUAGE_CHOICES: readonly LanguageChoice[] = [{ label: "Auto detect", value: "auto" }, { label: "Plain text", value: "plaintext" }, ...COMPOSER_CODE_LANGUAGES];

/** Shared editable header; the PM selection is retained while the menu owns focus. */
export function ComposerCodeLanguageToolbar({ language, autoDetect, disabled, view, onSelect }: {
  readonly language: unknown; readonly autoDetect: boolean; readonly disabled: boolean; readonly view: EditorView;
  readonly onSelect: (language: string) => void;
}) {
  const [open, setOpen] = useState(false), [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const normalized = normalizeComposerCodeLanguage(language), friendly = composerCodeLanguageLabel(language);
  const label = autoDetect ? language == null ? "Auto detect" : `Auto (${friendly})` : friendly;
  const selected = autoDetect ? "auto" : normalized;
  const needle = query.trim().toLowerCase();
  const choices = LANGUAGE_CHOICES.filter(choice => !needle || choice.label.toLowerCase().includes(needle) || choice.value.includes(needle));
  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setQuery("");
      // Closing a native language picker returns to the saved selection, never
      // to the end of the prompt or a now-replaced composer owner.
      queueMicrotask(() => { if (!view.isDestroyed && view.dom.isConnected) view.focus(); });
    }
  };
  useLayoutEffect(() => { if (open) search.current?.focus({ preventScroll: true }); }, [open]);
  const owner = view.dom.closest(`[${DISMISSABLE_LAYER_OWNER_ATTRIBUTE}]`)?.getAttribute(DISMISSABLE_LAYER_OWNER_ATTRIBUTE) ?? null;
  return <DismissableLayerOwnerContext.Provider value={owner}><SandMenuRoot open={open} onOpenChange={changeOpen} placement="top-start" offset={4} returnFocus={false}>
    <SandMenuTrigger><button className="cw-composer-code__language" type="button" disabled={disabled} aria-label={`Code language: ${label}`}
      onMouseDown={event => event.preventDefault()} onKeyDown={event => { if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); changeOpen(true); } }}>
      <span>{label}</span><CodexIcon name="chevron-down" size={16} />
    </button></SandMenuTrigger>
    <SandMenuContent ariaLabel="Code language" className="cw-composer-code-menu">
      <div className="cw-composer-code-menu__search"><input ref={search} aria-label="Search languages" placeholder="Search languages" value={query}
        autoComplete="off" spellCheck={false} onChange={event => setQuery(event.currentTarget.value)} onKeyDown={event => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault(); event.stopPropagation();
            const items = event.currentTarget.closest('[role="menu"]')?.querySelectorAll<HTMLElement>('[data-component="menu-row"]');
            items?.[event.key === "ArrowDown" ? 0 : items.length - 1]?.focus({ preventScroll: true });
          } else if (event.key !== "Escape" && event.key !== "Tab") event.stopPropagation();
        }} /></div>
      {choices.map((choice, index) => <SandMenuItem key={choice.value} index={index} role="menuitemradio" selected={selected === choice.value} onSelect={() => onSelect(choice.value)}>
        <span>{choice.label}</span>{selected === choice.value && <CodexIcon name="check-compact" size={16} />}
      </SandMenuItem>)}
      {!choices.length && <div className="cw-composer-code-menu__empty" role="status">No languages found</div>}
    </SandMenuContent>
  </SandMenuRoot></DismissableLayerOwnerContext.Provider>;
}

function htmlLanguage(element: HTMLElement): string | null {
  const code = element.firstElementChild;
  return composerCodeLanguage(code?.getAttribute("data-language") ?? code?.getAttribute("data-lang")
    ?? element.getAttribute("data-language") ?? element.getAttribute("data-lang")
    ?? [...code?.classList ?? [], ...element.classList].find(name => /^(?:language|lang)-/u.test(name))?.replace(/^(?:language|lang)-/u, ""));
}

interface CodeResult { readonly node: Node; readonly position: number; readonly language: unknown; readonly tokens: readonly ComposerCodeToken[] | null }
const syntaxKey = new PluginKey<DecorationSet>("praxa-composer-code-syntax");

function editableCodePlugin(): Plugin<DecorationSet> {
  let cache = new WeakMap<Node, Omit<CodeResult, "node" | "position">>();
  const decorations = (doc: Node): DecorationSet => {
    const spans: Decoration[] = [];
    doc.descendants((node, position) => {
      if (!node.type.spec.code) return;
      const result = cache.get(node);
      if (result?.tokens) for (const token of result.tokens) spans.push(Decoration.inline(position + 1 + token.from, position + 1 + token.to, { class: token.className, ...(token.style ? { style: token.style } : {}) }));
      return false;
    });
    return DecorationSet.create(doc, spans);
  };
  return new Plugin({ key: syntaxKey,
    state: { init: (_, state) => decorations(state.doc), apply: (transaction, previous) => transaction.getMeta(syntaxKey) === true || transaction.docChanged ? decorations(transaction.doc) : previous },
    props: { decorations: state => syntaxKey.getState(state) },
    view: initial => {
      let generation = 0, destroyed = false, timer: ReturnType<typeof setTimeout> | undefined;
      const schedule = (view: EditorView) => {
        const current = ++generation;
        if (timer) clearTimeout(timer);
        const doc = view.state.doc;
        const theme = currentCodeThemeId();
        const fresh = () => !destroyed && !view.isDestroyed && generation === current && view.state.doc === doc;
        timer = setTimeout(async () => {
          timer = undefined;
          if (!fresh()) return;
          const work: Promise<CodeResult>[] = [];
          doc.descendants((node, position) => {
            if (!node.type.spec.code) return;
            const cached = cache.get(node);
            work.push(cached ? Promise.resolve({ ...cached, node, position }) : (async () => {
              const language = node.attrs.autoDetectLanguage !== false ? await detectComposerCodeLanguage(node.textContent) : node.attrs.language;
              if (!fresh()) return { node, position, language, tokens: null };
              return { node, position, language, tokens: await highlightEditableComposerCode(node.textContent, language, theme) };
            })());
            return false;
          });
          const results = await Promise.all(work);
          if (!fresh()) return;
          const transaction = view.state.tr;
          for (const result of results) {
            if (result.node.attrs.autoDetectLanguage !== false && result.language !== result.node.attrs.language) {
              transaction.setNodeMarkup(result.position, undefined, { ...result.node.attrs, language: result.language });
            }
            const node = transaction.doc.nodeAt(result.position);
            if (node?.type === result.node.type) cache.set(node, { language: result.language, tokens: result.tokens });
          }
          view.dispatch(transaction.setMeta(syntaxKey, true).setMeta("addToHistory", false));
        }, 150);
      };
      const unsubscribeTheme = subscribeCodeTheme(() => {
        cache = new WeakMap();
        schedule(initial);
      });
      schedule(initial);
      return { update: (view, previous) => { if (previous.doc !== view.state.doc) schedule(view); }, destroy: () => { destroyed = true; generation += 1; unsubscribeTheme(); if (timer) clearTimeout(timer); } };
    },
  });
}

export const PromptCodeBlock = CodeBlock.extend<CodeBlockOptions & { readonly plainText: boolean }>({
  addOptions() { return { ...this.parent!(), defaultLanguage: null, exitOnTripleEnter: false, plainText: false }; },
  addAttributes() {
    return {
      language: { default: null, rendered: false, parseHTML: htmlLanguage },
      autoDetectLanguage: { default: true, rendered: false, parseHTML: element => element.getAttribute("data-auto-detect-language") === "true" ? true
        : element.getAttribute("data-auto-detect-language") === "false" ? false : htmlLanguage(element) == null },
    };
  },
  parseHTML() { return [{ tag: "pre", preserveWhitespace: "full", contentElement: "code", getAttrs: element => element.firstElementChild?.tagName === "CODE" ? null : false }]; },
  renderHTML({ node, HTMLAttributes }) {
    const language = composerCodeLanguage(node.attrs.language);
    return ["pre", mergeAttributes(HTMLAttributes, { "data-composer-code-block": "", "data-auto-detect-language": String(node.attrs.autoDetectLanguage !== false), dir: "ltr" }),
      ["code", { class: "hljs", ...(language ? { "data-language": language } : {}) }, 0]];
  },
  addNodeView() {
    if (this.options.plainText) return undefined;
    return ({ node: initial, getPos, view, editor }) => {
      let node = initial, destroyed = false;
      const dom = view.dom.ownerDocument.createElement("div"); dom.setAttribute("data-composer-code-block", ""); dom.className = "cw-composer-code";
      const toolbar = view.dom.ownerDocument.createElement("div"); toolbar.setAttribute("data-composer-code-block-toolbar", ""); toolbar.contentEditable = "false"; toolbar.className = "cw-composer-code__toolbar";
      const pre = view.dom.ownerDocument.createElement("pre"); pre.dir = "ltr";
      const code = view.dom.ownerDocument.createElement("code"); code.className = "hljs"; code.spellcheck = false;
      pre.append(code); dom.append(toolbar, pre);
      const root = createRoot(toolbar);
      let editable = editor.isEditable;
      const render = () => {
        const language = composerCodeLanguage(node.attrs.language);
        if (language) code.setAttribute("data-language", language); else code.removeAttribute("data-language");
        root.render(<ComposerCodeLanguageToolbar language={node.attrs.language} autoDetect={node.attrs.autoDetectLanguage !== false} disabled={!editor.isEditable} view={view} onSelect={value => {
          if (destroyed || view.isDestroyed || !editor.isEditable) return;
          const position = getPos();
          if (position == null || view.state.doc.nodeAt(position) !== node) return;
          view.dispatch(view.state.tr.setNodeMarkup(position, undefined, { ...node.attrs, autoDetectLanguage: value === "auto", language: value === "auto" ? null : value }));
        }} />);
      };
      render();
      const updateEditable = () => { if (editor.isEditable !== editable) { editable = editor.isEditable; render(); } };
      editor.on("update", updateEditable);
      return { dom, contentDOM: code,
        update: next => { if (next.type !== node.type) return false; const changed = next.attrs.language !== node.attrs.language || next.attrs.autoDetectLanguage !== node.attrs.autoDetectLanguage; node = next; if (changed) render(); return true; },
        stopEvent: event => event.target instanceof globalThis.Node && toolbar.contains(event.target),
        ignoreMutation: mutation => mutation.type !== "selection" && (toolbar.contains(mutation.target) || mutation.type === "attributes" && [dom, pre, code].includes(mutation.target as HTMLElement)),
        destroy: () => { destroyed = true; editor.off("update", updateEditable); queueMicrotask(() => root.unmount()); },
      };
    };
  },
  addKeyboardShortcuts() {
    if (this.options.plainText) return {};
    const command = (run: (state: typeof this.editor.state, dispatch: typeof this.editor.view.dispatch, view: EditorView) => boolean) => () => run(this.editor.state, this.editor.view.dispatch, this.editor.view);
    return {
      Enter: command(newlineInCode), "Shift-Enter": command(newlineInCode),
      Tab: command((state, dispatch) => indentComposerCode(state, dispatch)), "Shift-Tab": command((state, dispatch) => indentComposerCode(state, dispatch, true)),
      "Mod-a": command(selectComposerCode), ArrowUp: command((state, dispatch, view) => moveComposerCode(state, dispatch, -1, view)),
      ArrowDown: command((state, dispatch, view) => moveComposerCode(state, dispatch, 1, view)),
      Backspace: command((state, dispatch) => removeComposerCode(state, dispatch, true)), Delete: command((state, dispatch) => removeComposerCode(state, dispatch, false)),
    };
  },
  addInputRules() {
    if (this.options.plainText) return [];
    return [textblockTypeInputRule({ find: /^ {0,3}```$/u, type: this.type, getAttributes: { language: null, autoDetectLanguage: true } }),
      new InputRule({ find: /```$/u, handler: ({ state, range }) => {
        const { $from, empty } = state.selection;
        if (!empty || $from.depth !== 1 || $from.parent.type !== state.schema.nodes.paragraph || $from.parentOffset !== $from.parent.content.size) return null;
        const transaction = state.tr.delete(range.from, range.to), after = transaction.mapping.map($from.after());
        transaction.insert(after, this.type.create({ language: null, autoDetectLanguage: true }));
        transaction.setSelection(TextSelection.create(transaction.doc, after + 1));
      } }),
    ];
  },
  addProseMirrorPlugins() {
    if (this.options.plainText) return [];
    return [new Plugin({ props: { handleTextInput: (view, from, to, text) => !view.composing && closeComposerCodeFence(view.state, view.dispatch, from, to, text) } }), editableCodePlugin()];
  },
});

export { exitComposerCode };
