import { Extension } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { contextReferenceMetadataFromNode, type ContextReferenceNavigation, type ContextReferenceNodeType, type ResolveContextReferenceNavigation } from "./context-reference-model";

export interface ComposerReferenceNavigationOptions {
  getOwnerKey?(): string;
  isEnabled?(): boolean;
  getResolveNavigation?(): ResolveContextReferenceNavigation | undefined;
}

const REFERENCE_TYPES = new Set<string>(["mention", "workflowReference", "contextReference", "prReference"]);
const NAVIGATION_KEY = new PluginKey<DecorationSet>("composer-reference-navigation");

function navigationFor(node: Node, options: ComposerReferenceNavigationOptions): ContextReferenceNavigation | undefined {
  if (!REFERENCE_TYPES.has(node.type.name) || options.isEnabled?.() === false) return;
  try { return options.getResolveNavigation?.()?.(contextReferenceMetadataFromNode(node.type.name as ContextReferenceNodeType, node.attrs)); }
  catch { return undefined; }
}

function referenceDecorations(doc: Node, options: ComposerReferenceNavigationOptions): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (navigationFor(node, options)) decorations.push(Decoration.node(pos, pos + node.nodeSize, {
      "data-interactive": "true", "data-underline-on-hover": "true",
    }));
  });
  return DecorationSet.create(doc, decorations);
}

type ReferenceRead = { element: HTMLElement; node: Node; pos: number; navigation: ContextReferenceNavigation; ownerKey: string };

/** Installed sLc/lLc forwards a completed mention click to its real owner.
 * Ordinary chips remain editor atoms, without adding link keyboard semantics. */
function createReferenceNavigation(view: EditorView, options: ComposerReferenceNavigationOptions) {
  let disposed = false;
  const pending = new Map<HTMLElement, ReferenceRead>();
  const read = (target: EventTarget | null): ReferenceRead | undefined => {
    if (disposed || !view.editable || options.isEnabled?.() === false || !(target instanceof Element)) return;
    const element = target.closest<HTMLElement>(".cw-context-chip[data-type]");
    if (!element?.isConnected || !view.dom.contains(element) || element.closest("[hidden], [inert]")) return;
    try {
      const pos = view.posAtDOM(element, 0), node = view.state.doc.nodeAt(pos);
      if (!node || view.nodeDOM(pos) !== element) return;
      const navigation = navigationFor(node, options);
      if (navigation) return { element, node, pos, navigation, ownerKey: options.getOwnerKey?.() ?? "" };
    } catch { /* A retired node view cannot resolve a saved prompt reference. */ }
  };
  const isCurrent = (value: ReferenceRead) => {
    const current = read(value.element);
    return current != null && current.pos === value.pos && current.node.eq(value.node)
      && current.ownerKey === value.ownerKey && current.navigation.ownerKey === value.navigation.ownerKey;
  };
  const release = (value: ReferenceRead) => {
    if (pending.get(value.element) !== value) return;
    pending.delete(value.element); value.element.removeAttribute("aria-busy");
  };
  return {
    click(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
      const value = read(event.target);
      if (!value) return false;
      // Selecting authored text must not navigate its reference on release.
      if (event.detail > 0 && value.element.ownerDocument.getSelection()?.isCollapsed === false) {
        event.preventDefault(); event.stopPropagation(); return true;
      }
      event.preventDefault(); event.stopPropagation();
      if (pending.has(value.element)) return true;
      pending.set(value.element, value); value.element.setAttribute("aria-busy", "true");
      void Promise.resolve().then(() => {
        if (pending.get(value.element) === value && isCurrent(value)) return value.navigation.open();
      }).catch(() => {
        // The injected navigation owner reports failures through its existing
        // surface. A navigation error cannot alter the prompt or send it.
      }).finally(() => release(value));
      return true;
    },
    update() { for (const value of pending.values()) if (!isCurrent(value)) release(value); },
    destroy() { disposed = true; for (const value of pending.values()) release(value); },
  };
}

export const PromptReferenceNavigation = Extension.create<ComposerReferenceNavigationOptions>({
  name: "composerReferenceNavigation",
  addOptions() { return {}; },
  addProseMirrorPlugins() {
    const options = this.options;
    let navigation: ReturnType<typeof createReferenceNavigation> | undefined;
    return [new Plugin<DecorationSet>({
      key: NAVIGATION_KEY,
      state: {
        init: (_, state) => referenceDecorations(state.doc, options),
        apply: (transaction, current) => transaction.docChanged || transaction.getMeta("composer-reference-navigation-refresh")
          ? referenceDecorations(transaction.doc, options) : current,
      },
      props: {
        decorations: state => NAVIGATION_KEY.getState(state),
        handleDOMEvents: { click: (_, event) => navigation?.click(event) ?? false },
      },
      view: view => {
        navigation = createReferenceNavigation(view, options);
        return { update: () => navigation?.update(), destroy: () => { navigation?.destroy(); navigation = undefined; } };
      },
    })];
  },
});
