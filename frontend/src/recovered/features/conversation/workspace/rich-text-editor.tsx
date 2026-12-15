import { Extension, Node as TiptapNode, getTextBetween, getTextSerializersFromSchema, mergeAttributes, type Editor, type NodeViewRenderer } from "@tiptap/core";
import { Placeholder } from "@tiptap/extension-placeholder";
import { Mention } from "@tiptap/extension-mention";
import { useEditor, EditorContent, type EditorContentProps } from "@tiptap/react";
import { StarterKit } from "@tiptap/starter-kit";
import { Suggestion, type SuggestionMatch, type SuggestionOptions } from "@tiptap/suggestion";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import type { EmojiEntry } from "../cards/transcript-card/emoji-catalog";
import type { EditorMcpSuggestion, EditorMentionSuggestion, EditorSuggestionEntry, EditorWorkflowSuggestion } from "./editor-suggestion-provider";
import { composerContextNode, type ComposerContextEntry, type ComposerContextProvider } from "./composer-context-provider";
import { createComposerContextMenu, type ComposerMenuAction } from "./composer-context-menu";
import { contextReferenceChipElement, contextReferenceLabel, contextReferenceLogoUrl, contextReferenceMetadataFromNode, contextReferenceTooltip, type ContextReferenceNodeType } from "./context-reference-chip";
import { contextReferenceDataAttributes, parseContextReferenceAccountRevision, type ResolveContextReferenceNavigation } from "./context-reference-model";
import { nativeReferenceText, normalizedNativeReferenceMetadata } from "./native-reference-metadata";
import { plainTextComposerDocument, shouldSubmitComposer, useComposerPreferences } from "../../settings/overlay/composer-preferences";
import { registerComposerPasteTarget } from "./composer-paste-routing";
import { PromptCodeBlock, exitComposerCode } from "./composer-code-block";
import { composerCodeMarkdown, composerCodePaste, projectComposerCodeDocument } from "./composer-code-block-model";
import { NATIVE_COMPOSER_REFERENCE_SELECTORS, isNativeComposerReferenceElement, parseNativeComposerReference } from "./composer-native-reference";
import { PromptLink } from "./composer-link";
import type { ComposerLinkInteractions } from "./composer-link-popover";
import { DismissableLayerOwnerContext } from "../../../ui/overlay-primitives";
import { Slice } from "@tiptap/pm/model";
import { PromptReferenceNavigation, type ComposerReferenceNavigationOptions } from "./composer-reference-navigation";

// Immutable editor closure: e9n/hft in index-UbX-y3il.js. The package graph
// is intentionally owned by B6; this leaf only imports the released graph.
// @evidence recovered/frontend/app/assets/index-UbX-y3il.js#byteOffset=5948307
// @evidence recovered/frontend/app/assets/index-UbX-y3il.js#byteOffset=5691168
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=4509894 (Mention listbox)
// @evidence recovered/frontend/app/assets/index-UbX-y3il.js#byteOffset=5658486 (Mention listbox)
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=4519947 (Emoji listbox)
// @evidence recovered/frontend/app/assets/index-UbX-y3il.js#byteOffset=5671435 (Emoji listbox)
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=4527319 (Pull request listbox)
// @evidence recovered/frontend/app/assets/index-UbX-y3il.js#byteOffset=5680957 (Pull request listbox)
// @evidence recovered/frontend/app/assets/index-UbX-y3il.js#byteOffset=5641204 (Reference a skill label)

const PROMPT_PARAGRAPH_CLASS = "sand-1gslohp sand-14l7nz5 sand-1yf7rl7 sand-at24cr sand-j3b58b";
const PROMPT_EMPTY_EDITOR_CLASS = "is-editor-empty";
const MENTION_PLUGIN_KEY = new PluginKey("sand-mention-suggestion");
const WORKFLOW_PLUGIN_KEY = new PluginKey("sand-workflow-suggestion-@");
const PR_PLUGIN_KEY = new PluginKey("sand-pr-reference-suggestion");
const EMOJI_PLUGIN_KEY = new PluginKey("sand-emoji-suggestion");

export interface PromptEditorPrReference {
  readonly prNumber: number;
  readonly title?: string | null;
  readonly url?: string | null;
}

export interface PromptEditorProviders {
  readonly context?: ComposerContextProvider;
  readonly mention?: {
    getMembers(query?: string): readonly EditorMentionSuggestion[];
    getWorkflows?(query?: string): readonly EditorWorkflowSuggestion[];
    getMcpReferences?(): readonly EditorMcpSuggestion[];
    getRecents?(): readonly { readonly category: string; readonly id: string }[];
    recordRecent?(value: { readonly category: string; readonly id: string }): void;
    resolveSkillIcon?(value: EditorWorkflowSuggestion | EditorMcpSuggestion): unknown;
    onOpenChange?(open: boolean): void;
    onVisibleChange?(visible: boolean): void;
  };
  readonly workflow?: {
    getWorkflows(query?: string): readonly EditorWorkflowSuggestion[];
    getActions?(): readonly EditorWorkflowSuggestion[];
    resolveSkillIcon?(value: EditorWorkflowSuggestion | EditorMcpSuggestion): unknown;
    onOpenChange?(open: boolean): void;
    onVisibleChange?(visible: boolean): void;
  };
  readonly emoji?: {
    getRows(query: string): readonly EmojiEntry[];
    getRecents?(): readonly string[];
    recordRecent?(id: string): void;
    onOpenChange?(open: boolean): void;
    onVisibleChange?(visible: boolean): void;
  };
  readonly prReference?: {
    getCandidates(): readonly PromptEditorPrReference[];
    onOpenChange?(open: boolean): void;
    onVisibleChange?(visible: boolean): void;
  };
}

export interface PromptEditorControls {
  focus(): void;
  blur(): void;
  clear(): void;
  restore(value: { readonly prompt: string; readonly richText?: string }): void;
  insertText(value: string): void;
  prependText(value: string): void;
  insertContext(entry: ComposerContextEntry): void;
  getJSON(): Record<string, unknown>;
  openContextMenu(actions: readonly ComposerMenuAction[], onOpenChange?: (open: boolean) => void): void;
}

export interface PromptEditorChange {
  readonly prompt: string;
  readonly richText?: string;
}

export interface PromptRichTextEditorProps {
  readonly prompt: string;
  readonly richText?: string;
  readonly scopeKey?: string;
  readonly clearGeneration?: number;
  readonly disabled?: boolean;
  readonly isPrimaryComposer?: boolean;
  readonly placeholder: string;
  readonly ariaLabel?: string;
  readonly providers?: PromptEditorProviders;
  onOpenExternal?(href: string): void | Promise<void>;
  readonly resolveContextReferenceNavigation?: ResolveContextReferenceNavigation;
  readonly canSubmit: boolean;
  onChange(change: PromptEditorChange): void;
  onSubmit(): void | Promise<void>;
  onEscape(): void;
  onPasteFiles(files: File[]): void;
  onControls?(controls: PromptEditorControls | null): void;
}

interface SuggestionRow {
  readonly id: string;
  readonly label: string;
  readonly subtitle?: string;
  readonly kind?: string;
  readonly value: unknown;
}

export function promptEditorContent(prompt: string, richText?: string, plainText = false): Record<string, unknown> {
  if (richText != null && richText.length > 0) {
    try {
      const parsed: unknown = JSON.parse(richText);
      if (typeof parsed === "object" && parsed != null && (parsed as { type?: unknown }).type === "doc") return projectComposerCodeDocument(plainText ? plainTextComposerDocument(parsed as Record<string, unknown>) : parsed as Record<string, unknown>, plainText);
    } catch {
      // Invalid persisted JSON falls back to the plain prompt, matching rVe.
    }
  }
  return projectComposerCodeDocument({
    type: "doc",
    content: prompt.split("\n").map((line) => ({
      type: "paragraph",
      ...(line.length === 0 ? {} : { content: [{ type: "text", text: line }] })
    }))
  }, plainText);
}

function linkHref(node: import("@tiptap/pm/model").Node): string | null {
  for (const mark of node.marks) if (mark.type.name === "link" && typeof mark.attrs.href === "string") return mark.attrs.href;
  return null;
}

function linkTextMatches(text: string, href: string): boolean {
  const normalized = text.trim();
  return normalized === href || normalized === `https://${href}` || normalized === `http://${href}` || normalized === `mailto:${href}`;
}

function serializePromptNode(node: import("@tiptap/pm/model").Node, parent?: import("@tiptap/pm/model").Node, index = 0): string {
  if (node.isText) {
    const text = node.text ?? "";
    const href = linkHref(node);
    if (href == null || linkTextMatches(text, href)) return text;
    const next = parent != null && index + 1 < parent.childCount ? parent.child(index + 1) : null;
    return next != null && linkHref(next) === href ? text : `${text} (${href})`;
  }
  if (node.type.name === "hardBreak") return "\n";
  if (node.type.spec.code === true) return composerCodeMarkdown(node.textContent, node.attrs.language, node.attrs.autoDetectLanguage !== false);
  const toText = node.type.spec.toText;
  if (typeof toText === "function") return toText({ node });
  let text = "";
  node.forEach((child, offset, childIndex) => {
    if (node.type.name === "doc" && childIndex > 0) text += "\n";
    text += serializePromptNode(child, node, childIndex);
    void offset;
  });
  return text;
}

export function promptEditorText(editor: Editor): string {
  return serializePromptNode(editor.state.doc);
}

function referenceNodeView(nodeType: ContextReferenceNodeType): NodeViewRenderer {
  return ({ node }) => {
    const dom = contextReferenceChipElement(contextReferenceMetadataFromNode(nodeType, node.attrs));
    return { dom, ignoreMutation: mutation => mutation.type !== "selection" };
  };
}

/** Native PFc copies the selected fragment, not the prompt's linked form. */
const PromptClipboardText = Extension.create({
  name: "promptClipboardText",
  priority: 1100,
  addProseMirrorPlugins() {
    return [new Plugin({
      key: new PluginKey("promptClipboardText"),
      props: {
        clipboardTextSerializer: (slice, view) => {
          const first = slice.content.firstChild;
          if (slice.openStart > 0 && slice.content.childCount === 1 && first?.type.spec.code === true) return first.textContent;
          const document = view.state.schema.topNodeType.create(null, slice.content);
          const textSerializers = getTextSerializersFromSchema(view.state.schema);
          const serializeReference = textSerializers.contextReference;
          textSerializers.contextReference = props => nativeReferenceText(props.node.attrs.nativeMetadata, "clipboard") ?? serializeReference?.(props) ?? "";
          return getTextBetween(document, { from: 0, to: document.content.size }, { blockSeparator: "\n", textSerializers });
        },
      },
    })];
  },
});

const PromptMention = Mention.extend({
  selectable: false,
  addNodeView() {
    return referenceNodeView("mention");
  }
});

const ContextReference = TiptapNode.create({
  name: "contextReference",
  priority: 101,
  group: "inline",
  inline: true,
  atom: true,
  selectable: false,
  draggable: false,
  addAttributes() {
    return {
      ...Object.fromEntries(["kind", "id", "label", "sourceAgentId", "entryId", "serverId", "providerId", "providerIdentifier", "accountId", "accountToolkit", "conversationId", "iconUrl", "provenance", "href", "title", "url"].map((key) => [key, {
        default: null,
        parseHTML: (element: HTMLElement) => element.getAttribute("data-type") === "context-reference" && !isNativeComposerReferenceElement(element) ? element.getAttribute(`data-${key}`) : null,
        renderHTML: (attributes: Record<string, unknown>) => typeof attributes[key] === "string" ? { [`data-${key}`]: attributes[key] } : {},
      }])),
      accountRevision: {
        default: null,
        parseHTML: (element: HTMLElement) => element.getAttribute("data-type") === "context-reference" && !isNativeComposerReferenceElement(element) ? parseContextReferenceAccountRevision(element.getAttribute("data-accountrevision")) : null,
        renderHTML: (attributes: Record<string, unknown>) => {
          const revision = parseContextReferenceAccountRevision(attributes.accountRevision);
          return revision == null ? {} : { "data-accountrevision": String(revision) };
        },
      },
      nativeMetadata: {
        default: null,
        parseHTML: (element: HTMLElement) => element.getAttribute("data-type") === "context-reference" && !isNativeComposerReferenceElement(element) ? normalizedNativeReferenceMetadata(element.getAttribute("data-nativemetadata")) : null,
        renderHTML: (attributes: Record<string, unknown>) => {
          const metadata = normalizedNativeReferenceMetadata(attributes.nativeMetadata);
          return metadata == null ? {} : { "data-nativemetadata": metadata };
        },
      },
    };
  },
  parseHTML() { return [{ tag: 'span[data-type="context-reference"]', getAttrs: (element: HTMLElement) => {
    if (isNativeComposerReferenceElement(element)) return parseNativeComposerReference(element) ?? false;
    if (element.hasAttribute("data-nativemetadata") && normalizedNativeReferenceMetadata(element.getAttribute("data-nativemetadata")) == null) return false;
    return null;
  } }, ...NATIVE_COMPOSER_REFERENCE_SELECTORS.map(tag => ({ tag, getAttrs: (element: HTMLElement) => parseNativeComposerReference(element) ?? false }))]; },
  renderHTML({ node, HTMLAttributes }) {
    const metadata = contextReferenceMetadataFromNode("contextReference", node.attrs), logo = contextReferenceLogoUrl(metadata.iconUrl);
    if (typeof metadata.nativeMetadata === "string" && normalizedNativeReferenceMetadata(metadata.nativeMetadata) == null) return ["span", {}, contextReferenceLabel(metadata)];
    const children: import("@tiptap/pm/model").DOMOutputSpec[] = [];
    if (logo) children.push(["span", { class: "cw-context-chip__icon" }, ["img", { src: logo, alt: "", class: "cw-context-icon" }]]);
    children.push(["span", { class: "cw-context-chip__label" }, contextReferenceLabel(metadata)]);
    return ["span", mergeAttributes(HTMLAttributes, contextReferenceDataAttributes(metadata), { "data-type": "context-reference", class: "sand-context-reference cw-context-chip", ...(typeof metadata.nativeMetadata === "string" ? {} : { title: contextReferenceTooltip(metadata) }) }), ...children];
  },
  renderText({ node }) { return nativeReferenceText(node.attrs.nativeMetadata) ?? `@${node.attrs.label ?? ""}`; },
  addNodeView() {
    return referenceNodeView("contextReference");
  },
  addKeyboardShortcuts() {
    const removeAdjacent = (backward: boolean) => {
      const { state } = this.editor;
      if (!state.selection.empty) return false;
      const position = state.selection.from;
      let edge = position, node = backward ? state.selection.$from.nodeBefore : state.selection.$from.nodeAfter;
      if (backward && node?.isText && node.text === " ") { edge -= 1; node = state.doc.resolve(edge).nodeBefore; }
      if (node?.type.name !== this.name) return false;
      const from = backward ? edge - node.nodeSize : edge, to = backward ? position : edge + node.nodeSize;
      return this.editor.commands.deleteRange({ from, to });
    };
    return { Backspace: () => removeAdjacent(true), Delete: () => removeAdjacent(false) };
  },
});

const WorkflowReference = TiptapNode.create({
  name: "workflowReference",
  group: "inline",
  inline: true,
  atom: true,
  selectable: false,
  addAttributes() {
    return {
      id: { default: null, parseHTML: (element: HTMLElement) => element.getAttribute("data-id"), renderHTML: (attributes: Record<string, unknown>) => typeof attributes.id === "string" ? { "data-id": attributes.id } : {} },
      label: { default: null, parseHTML: (element: HTMLElement) => element.getAttribute("data-label"), renderHTML: (attributes: Record<string, unknown>) => typeof attributes.label === "string" ? { "data-label": attributes.label } : {} },
      iconId: { default: null, parseHTML: (element: HTMLElement) => element.getAttribute("data-icon-id"), renderHTML: (attributes: Record<string, unknown>) => typeof attributes.iconId === "string" ? { "data-icon-id": attributes.iconId } : {} },
      iconUrl: { default: null, parseHTML: (element: HTMLElement) => element.getAttribute("data-icon-url"), renderHTML: (attributes: Record<string, unknown>) => typeof attributes.iconUrl === "string" ? { "data-icon-url": attributes.iconUrl } : {} }
    };
  },
  parseHTML() {
    return [{ tag: 'span[data-type="workflow-reference"]' }];
  },
  renderHTML({ node, HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes, { "data-type": "workflow-reference", class: "sand-workflow-chip" }), `@${node.attrs.label ?? ""}`];
  },
  renderText({ node }) {
    return `@${node.attrs.label ?? ""}`;
  },
  addNodeView() {
    return referenceNodeView("workflowReference");
  }
});

const PullRequestReference = TiptapNode.create({
  name: "prReference",
  group: "inline",
  inline: true,
  atom: true,
  selectable: false,
  addAttributes() {
    return {
      prNumber: { default: null, parseHTML: (element: HTMLElement) => { const value = Number(element.getAttribute("data-pr-number")); return Number.isInteger(value) && value > 0 ? value : null; }, renderHTML: (attributes: Record<string, unknown>) => typeof attributes.prNumber === "number" ? { "data-pr-number": String(attributes.prNumber) } : {} },
      title: { default: null, parseHTML: (element: HTMLElement) => element.getAttribute("data-title"), renderHTML: (attributes: Record<string, unknown>) => typeof attributes.title === "string" ? { "data-title": attributes.title } : {} },
      url: { default: null, parseHTML: (element: HTMLElement) => element.getAttribute("data-url"), renderHTML: (attributes: Record<string, unknown>) => typeof attributes.url === "string" ? { "data-url": attributes.url } : {} }
    };
  },
  parseHTML() {
    return [{ tag: 'span[data-type="pr-reference"]' }];
  },
  renderHTML({ node, HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes, { "data-type": "pr-reference" }), formatPullRequestReference(node.attrs.prNumber)];
  },
  renderText({ node }) {
    return formatPullRequestReference(node.attrs.prNumber);
  },
  addNodeView() {
    return referenceNodeView("prReference");
  }
});

function formatPullRequestReference(value: unknown): string {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isInteger(number) && number > 0 ? `#${number}` : "#";
}

function rowLabel(row: SuggestionRow): string {
  return row.subtitle == null ? row.label : `${row.label} — ${row.subtitle}`;
}

type SuggestionMatchInput = Parameters<NonNullable<SuggestionOptions<unknown>["findSuggestionMatch"]>>[0];

const SUGGESTION_CONTEXT_LIMIT = 200;
const SUGGESTION_QUERY_LIMIT = 50;
const SUGGESTION_PUNCTUATION = String.raw`,\+\*\?\$\@\|#{}\(\)\^\-\[\]\\!%'"~=<>:;`;

function escapeSuggestionChar(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function findSpaceSuggestionMatch({ char, $position }: SuggestionMatchInput): SuggestionMatch {
  if ($position.parent.type.spec.code === true) return null;
  const position = $position.pos;
  const before = $position.nodeBefore?.isText ? $position.nodeBefore.text : undefined;
  if (!before) return null;
  const context = before.length > SUGGESTION_CONTEXT_LIMIT ? before.slice(-SUGGESTION_CONTEXT_LIMIT) : before;
  const contextStart = position - context.length;
  const after = $position.nodeAfter?.isText ? ($position.nodeAfter.text ?? "") : "";
  const continuationEnd = after.search(/\s/);
  const continuation = continuationEnd === -1 ? after : after.slice(0, continuationEnd);
  const searchable = context + continuation;
  const escapedChar = escapeSuggestionChar(char);
  const token = `[^${escapedChar}${SUGGESTION_PUNCTUATION}\\s]`;
  const boundary = `(?:\\.[ |$]| |[${SUGGESTION_PUNCTUATION}/]|)`;
  const multiWord = new RegExp(`(^|\\s|\\()(${escapedChar}((?:${token}${boundary}){0,120}))$`);
  const singleWord = new RegExp(`(^|\\s|\\()(${escapedChar}((?:${token}){0,${SUGGESTION_QUERY_LIMIT}}))$`);
  const match = multiWord.exec(searchable) ?? singleWord.exec(searchable);
  if (match == null || match.index == null) return null;
  const leadOffset = match.index + match[1]!.length;
  const from = contextStart + leadOffset;
  const to = from + match[2]!.length;
  if (from >= position || to < position || match[3]!.length > SUGGESTION_QUERY_LIMIT) return null;
  return { range: { from, to }, query: match[3]!, text: match[2]! };
}

export function findEmojiSuggestionMatch({ $position }: SuggestionMatchInput): SuggestionMatch {
  if ($position.parent.type.spec.code === true) return null;
  const position = $position.pos;
  const before = $position.nodeBefore?.isText ? $position.nodeBefore.text : undefined;
  if (!before) return null;
  const context = before.length > SUGGESTION_CONTEXT_LIMIT ? before.slice(-SUGGESTION_CONTEXT_LIMIT) : before;
  const contextStart = position - context.length;
  const after = $position.nodeAfter?.isText ? ($position.nodeAfter.text ?? "") : "";
  const continuationEnd = after.search(/[^a-z0-9_+\-]/i);
  const continuation = continuationEnd === -1 ? after : after.slice(0, continuationEnd);
  const match = new RegExp(`(^|[^\\p{L}\\p{N}_:/])(:([a-z0-9_+\\-]{0,${SUGGESTION_QUERY_LIMIT}}))$`, "iu").exec(context + continuation);
  if (match == null || match[3]!.length < 2) return null;
  const from = contextStart + match.index! + match[1]!.length;
  const to = from + match[2]!.length;
  if (from >= position || to < position) return null;
  return { range: { from, to }, query: match[3]!, text: match[2]! };
}

export function findContextMentionMatch({ $position }: SuggestionMatchInput): SuggestionMatch {
  if ($position.parent.type.spec.code === true) return null;
  const before = $position.nodeBefore?.isText ? $position.nodeBefore.text : undefined;
  if (!before) return null;
  const context = before.slice(-SUGGESTION_CONTEXT_LIMIT);
  const after = $position.nodeAfter?.isText ? ($position.nodeAfter.text ?? "").split(/\s/, 1)[0]! : "";
  const match = /(?:^|[\s(])(@([^@\n\r]{0,120}))$/u.exec(context + after);
  if (!match) return null;
  const from = $position.pos - context.length + match.index + match[0].length - match[1]!.length;
  const to = from + match[1]!.length;
  if (from >= $position.pos || to < $position.pos) return null;
  return { range: { from, to }, query: match[2]!, text: match[1]! };
}

function collapseDomSelectionToEnd(): void {
  if (typeof window === "undefined") return;
  const selection = window.getSelection();
  if (selection != null && selection.rangeCount > 0) selection.collapseToEnd();
}

let suggestionListboxId = 0;

function createSuggestionRenderer(className: string, optionClassName: string, ariaLabel: string, onSelect: (value: unknown) => void, onOpenChange?: (open: boolean) => void, onVisibleChange?: (visible: boolean) => void, emptyMessage?: (query: string) => string | null) {
  let wrapper: HTMLDivElement | null = null;
  let element: HTMLUListElement | null = null;
  let rows: SuggestionRow[] = [];
  let activeIndex = 0;
  let query = "";
  let select = onSelect;
  let visible = false;
  let escapeDismissed = false;
  let activeEditor: Pick<Editor, "on" | "off"> | null = null;
  const onEditorBlur = () => {
    visible = false;
    if (wrapper != null) wrapper.style.display = "none";
    onVisibleChange?.(false);
    onOpenChange?.(false);
  };
  const setVisible = (next: boolean) => {
    visible = next;
    if (wrapper != null) wrapper.style.display = next ? "block" : "none";
    onVisibleChange?.(next);
  };
  const listboxId = `${className}-${++suggestionListboxId}`;
  const render = () => {
    if (element == null) return;
    element.replaceChildren();
    element.setAttribute("aria-activedescendant", rows.length === 0 ? "" : `${listboxId}-option-${activeIndex}`);
    const empty = emptyMessage?.(query) ?? null;
    if (rows.length === 0) {
      if (empty == null) return;
      const message = document.createElement("li");
      message.setAttribute("role", "status");
      message.textContent = empty;
      element.append(message);
      return;
    }
    rows.forEach((row, index) => {
      const option = document.createElement("li");
      option.className = optionClassName;
      option.setAttribute("role", "presentation");
      const button = document.createElement("button");
      button.type = "button";
      button.className = `${optionClassName}-button`;
      button.id = `${listboxId}-option-${index}`;
      button.setAttribute("role", "option");
      button.setAttribute("aria-selected", String(index === activeIndex));
      button.textContent = rowLabel(row);
      const activate = (event: MouseEvent) => {
        event.preventDefault();
        select(row.value);
        collapseDomSelectionToEnd();
      };
      button.addEventListener("mousedown", activate);
      button.addEventListener("click", (event) => { if (event.detail === 0) select(row.value); });
      button.addEventListener("pointermove", () => { activeIndex = index; render(); });
      option.append(button);
      element?.append(option);
    });
  };
  const dismiss = () => {
    setVisible(false);
    wrapper?.remove();
    wrapper = null;
    element = null;
    onOpenChange?.(false);
  };
  return {
    onStart(props: { items: readonly SuggestionRow[]; query?: string; command?: (value: unknown) => void; clientRect?: (() => DOMRect | null) | null; editor?: Pick<Editor, "on" | "off"> }) {
      rows = [...props.items];
      query = props.query ?? "";
      select = props.command ?? onSelect;
      activeIndex = 0;
      escapeDismissed = false;
      activeEditor = props.editor ?? null;
      activeEditor?.on("blur", onEditorBlur);
      wrapper = document.createElement("div");
      wrapper.style.position = "fixed";
      wrapper.style.top = "0";
      wrapper.style.left = "0";
      wrapper.style.zIndex = "2000";
      element = document.createElement("ul");
      element.className = className;
      element.setAttribute("role", "listbox");
      element.setAttribute("aria-label", ariaLabel);
      element.id = listboxId;
      wrapper.append(element);
      document.body.append(wrapper);
      render();
      const rect = props.clientRect?.();
      if (rect != null && wrapper != null) {
        wrapper.style.left = `${Math.round(rect.left)}px`;
        wrapper.style.top = `${Math.round(rect.bottom)}px`;
      }
      setVisible(true);
      onOpenChange?.(rows.length > 0);
    },
    onUpdate(props: { items: readonly SuggestionRow[]; query?: string; command?: (value: unknown) => void; clientRect?: (() => DOMRect | null) | null; editor?: Pick<Editor, "on" | "off"> }) {
      rows = [...props.items];
      query = props.query ?? query;
      select = props.command ?? select;
      activeIndex = Math.min(activeIndex, Math.max(0, rows.length - 1));
      render();
      const rect = props.clientRect?.();
      if (rect != null && wrapper != null) {
        wrapper.style.left = `${Math.round(rect.left)}px`;
        wrapper.style.top = `${Math.round(rect.bottom)}px`;
      }
      if (escapeDismissed) {
        setVisible(false);
        onOpenChange?.(false);
        return;
      }
      setVisible(true);
      onOpenChange?.(rows.length > 0);
    },
    onKeyDown(props: { event: KeyboardEvent }) {
      if (props.event.key === "ArrowDown" || props.event.key === "ArrowUp") {
        props.event.preventDefault();
        const delta = props.event.key === "ArrowDown" ? 1 : -1;
        activeIndex = rows.length === 0 ? 0 : (activeIndex + delta + rows.length) % rows.length;
        render();
        return true;
      }
      if (props.event.key === "Enter" || props.event.key === "Tab") {
        if (rows.length === 0) return false;
        props.event.preventDefault();
        select(rows[activeIndex]!.value);
        collapseDomSelectionToEnd();
        return true;
      }
      if (props.event.key === "Escape") {
        props.event.stopPropagation();
        escapeDismissed = true;
        dismiss();
        return false;
      }
      return false;
    },
    onExit() {
      activeEditor?.off("blur", onEditorBlur);
      activeEditor = null;
      dismiss();
    }
  };
}

function mentionSuggestion(providers: PromptEditorProviders["mention"]): Omit<SuggestionOptions<EditorSuggestionEntry>, "editor"> {
  return {
    char: "@",
    pluginKey: MENTION_PLUGIN_KEY,
    allowSpaces: true,
    allowedPrefixes: null,
    findSuggestionMatch: findSpaceSuggestionMatch,
    items: ({ query }) => {
      const members = providers?.getMembers(query) ?? [];
      const workflows = providers?.getWorkflows?.(query).filter((entry) => entry.trigger != null) ?? [];
      const mcpReferences = providers?.getMcpReferences?.() ?? [];
      return [...members, ...workflows, ...mcpReferences] as EditorSuggestionEntry[];
    },
    command: ({ editor, range, props }) => {
      const entry = props as EditorSuggestionEntry;
      providers?.recordRecent?.({ category: entry.category, id: entry.id });
      if (entry.insert.type === "mention") {
        editor.chain().focus().insertContentAt(range, [{ type: "mention", attrs: { id: entry.insert.id, label: entry.insert.label } }, { type: "text", text: " " }]).run();
      } else if (entry.insert.type === "app") {
        const node = composerContextNode({ key: entry.key, category: "apps", label: entry.label, detail: entry.subtitle,
          icon: "extensions", iconUrl: entry.icon.iconUrl, provenance: "provenance" in entry ? entry.provenance ?? entry.subtitle : entry.subtitle,
          searchTerms: entry.keywords, insert: entry.insert });
        editor.chain().focus().insertContentAt(range, [node, { type: "text", text: " " }]).run();
      } else {
        editor.chain().focus().insertContentAt(range, [{ type: "workflowReference", attrs: { id: entry.insert.id, label: entry.insert.label, iconId: entry.insert.iconId ?? null, iconUrl: entry.insert.iconUrl ?? null } }, { type: "text", text: " " }]).run();
      }
      collapseDomSelectionToEnd();
    },
    render: () => {
      let renderer: ReturnType<typeof createSuggestionRenderer> | null = null;
      return {
        onStart: (props) => {
          renderer = createSuggestionRenderer("sand-mention-listbox", "sand-mention-option", "Mention", (value) => props.command(value), providers?.onOpenChange, providers?.onVisibleChange, (query) => query.trim().length > 0 ? `No matches for "${query.trim()}"` : "Nothing to mention yet");
          renderer.onStart({ editor: props.editor, query: props.query, command: props.command, clientRect: props.clientRect, items: props.items.map((entry) => ({ id: entry.id, label: entry.label, subtitle: entry.subtitle, value: entry })) });
        },
        onUpdate: (props) => renderer?.onUpdate({ editor: props.editor, query: props.query, command: props.command, clientRect: props.clientRect, items: props.items.map((entry) => ({ id: entry.id, label: entry.label, subtitle: entry.subtitle, value: entry })) }),
        onKeyDown: (props) => renderer?.onKeyDown(props) ?? false,
        onExit: () => renderer?.onExit()
      };
    }
  };
}

function insertComposerContext(editor: Editor, range: { from: number; to: number }, entry: ComposerContextEntry) {
  const node = composerContextNode(entry);
  const to = editor.state.doc.resolve(range.to).nodeAfter?.text?.startsWith(" ") ? range.to + 1 : range.to;
  editor.chain().focus().insertContentAt({ from: range.from, to }, [node, { type: "text", text: " " }]).run();
  collapseDomSelectionToEnd();
}

const EMPTY_CONTEXT_PROVIDER: ComposerContextProvider = {
  getSections: () => [], getCategories: () => ["all"], subscribe: () => () => {},
  searchFiles: async () => [], recordRecent: () => {},
};

/** Codex's synthetic + activation: open the same context picker without
 * inserting an @ into the draft. Only text typed after opening is replaced. */
function openComposerContextMenu(editor: Editor, provider: ComposerContextProvider | undefined, actions: readonly ComposerMenuAction[], onOpenChange?: (open: boolean) => void): () => void {
  editor.commands.focus();
  const from = editor.state.selection.from;
  let active = true;
  const menu = createComposerContextMenu(provider ?? EMPTY_CONTEXT_PROVIDER, onOpenChange);
  const close = () => {
    if (!active) return;
    active = false;
    editor.off("transaction", update);
    editor.view.dom.removeEventListener("keydown", keydown, true);
    menu.onExit();
  };
  const currentProps = () => ({
    editor, query: editor.state.doc.textBetween(from, Math.max(from, editor.state.selection.from), "\n"),
    actions, synthetic: true, onDismiss: close,
    command: (entry: ComposerContextEntry) => {
      const to = editor.state.selection.from;
      close();
      insertComposerContext(editor, { from, to }, entry);
    },
    replaceQuery: (query: string) => editor.chain().focus().insertContentAt({ from, to: editor.state.selection.from }, { type: "text", text: query }).run(),
  });
  const update = () => {
    if (!active) return;
    if (!editor.state.selection.empty || editor.state.selection.from < from || editor.state.doc.content.size < from) { close(); return; }
    const props = currentProps();
    if (props.query.includes("\n")) { close(); return; }
    menu.onUpdate(props);
  };
  const keydown = (event: KeyboardEvent) => {
    if (!active) return;
    if (menu.onKeyDown({ event })) { event.preventDefault(); event.stopImmediatePropagation(); }
    else if (event.key === "Tab") close();
  };
  menu.onStart(currentProps());
  editor.on("transaction", update);
  editor.view.dom.addEventListener("keydown", keydown, true);
  return close;
}

function contextMentionSuggestion(provider: ComposerContextProvider): Omit<SuggestionOptions<ComposerContextEntry>, "editor"> {
  return {
    char: "@",
    pluginKey: MENTION_PLUGIN_KEY,
    allowSpaces: true,
    allowedPrefixes: null,
    findSuggestionMatch: findContextMentionMatch,
    items: () => [],
    command: ({ editor, range, props }) => {
      const entry = props as ComposerContextEntry;
      insertComposerContext(editor, range, entry);
    },
    render: () => {
      const menu = createComposerContextMenu(provider);
      return {
        onStart: (props) => menu.onStart({ editor: props.editor, query: props.query, command: props.command, clientRect: props.clientRect,
          replaceQuery: (query) => props.editor.chain().focus().insertContentAt(props.range, { type: "text", text: `@${query}` }).run() }),
        onUpdate: (props) => menu.onUpdate({ editor: props.editor, query: props.query, command: props.command, clientRect: props.clientRect,
          replaceQuery: (query) => props.editor.chain().focus().insertContentAt(props.range, { type: "text", text: `@${query}` }).run() }),
        onKeyDown: (props) => menu.onKeyDown(props),
        onExit: () => menu.onExit(),
      };
    },
  };
}

function workflowSuggestion(providers: PromptEditorProviders["workflow"]): Omit<SuggestionOptions<EditorWorkflowSuggestion>, "editor"> {
  return {
    char: "/",
    pluginKey: WORKFLOW_PLUGIN_KEY,
    allow: ({ editor, range }) => !/^\s*\/goal(?:\s|$)/i.test(editor.state.doc.textBetween(0, range.to, "\n")),
    allowSpaces: true,
    allowedPrefixes: null,
    findSuggestionMatch: findSpaceSuggestionMatch,
    items: ({ query }) => [...(providers?.getWorkflows(query) ?? []), ...(providers?.getActions?.() ?? [])].filter((entry) => entry.trigger == null),
    command: ({ editor, range, props }) => {
      const entry = props as EditorWorkflowSuggestion;
      editor.chain().focus().insertContentAt(range, [{ type: "workflowReference", attrs: { id: entry.id, label: entry.label, iconId: entry.insert.iconId ?? null, iconUrl: entry.insert.iconUrl ?? null } }, { type: "text", text: " " }]).run();
      collapseDomSelectionToEnd();
    },
    render: () => {
      let renderer: ReturnType<typeof createSuggestionRenderer> | null = null;
      return {
        onStart: (props) => {
          renderer = createSuggestionRenderer("sand-workflow-listbox", "sand-workflow-option", "Reference a skill", (value) => props.command(value), providers?.onOpenChange, providers?.onVisibleChange, (query) => query.trim().length > 0 ? `No matches for "${query.trim()}"` : "Nothing to reference yet");
          renderer.onStart({ editor: props.editor, query: props.query, command: props.command, clientRect: props.clientRect, items: props.items.map((entry) => ({ id: entry.id, label: entry.label, subtitle: entry.subtitle, value: entry })) });
        },
        onUpdate: (props) => renderer?.onUpdate({ editor: props.editor, query: props.query, command: props.command, clientRect: props.clientRect, items: props.items.map((entry) => ({ id: entry.id, label: entry.label, subtitle: entry.subtitle, value: entry })) }),
        onKeyDown: (props) => renderer?.onKeyDown(props) ?? false,
        onExit: () => renderer?.onExit()
      };
    }
  };
}

function prSuggestion(providers: PromptEditorProviders["prReference"]): Omit<SuggestionOptions<PromptEditorPrReference>, "editor"> {
  return {
    char: "#",
    pluginKey: PR_PLUGIN_KEY,
    allowSpaces: true,
    allowedPrefixes: null,
    findSuggestionMatch: findSpaceSuggestionMatch,
    items: ({ query }) => (providers?.getCandidates() ?? []).filter((candidate) => String(candidate.prNumber).includes(query.trim()) || (candidate.title ?? "").toLowerCase().includes(query.trim().toLowerCase())).slice(0, 8),
    command: ({ editor, range, props }) => {
      const candidate = props as PromptEditorPrReference;
      editor.chain().focus().insertContentAt(range, [{ type: "prReference", attrs: candidate }, { type: "text", text: " " }]).run();
      collapseDomSelectionToEnd();
    },
    render: () => {
      let renderer: ReturnType<typeof createSuggestionRenderer> | null = null;
      return {
        onStart: (props) => {
          renderer = createSuggestionRenderer("sand-pr-listbox", "sand-pr-option", "Pull request", (value) => props.command(value), providers?.onOpenChange, providers?.onVisibleChange);
          renderer.onStart({ editor: props.editor, query: props.query, command: props.command, clientRect: props.clientRect, items: props.items.map((entry) => ({ id: String(entry.prNumber), label: `#${entry.prNumber}`, subtitle: entry.title ?? undefined, value: entry })) });
        },
        onUpdate: (props) => renderer?.onUpdate({ editor: props.editor, query: props.query, command: props.command, clientRect: props.clientRect, items: props.items.map((entry) => ({ id: String(entry.prNumber), label: `#${entry.prNumber}`, subtitle: entry.title ?? undefined, value: entry })) }),
        onKeyDown: (props) => renderer?.onKeyDown(props) ?? false,
        onExit: () => renderer?.onExit()
      };
    }
  };
}

function emojiExtension(providers: PromptEditorProviders["emoji"]): Extension {
  return Extension.create({
    name: "sandEmojiSuggestion",
    addProseMirrorPlugins() {
      return [Suggestion({
        editor: this.editor,
        char: ":",
        pluginKey: EMOJI_PLUGIN_KEY,
        allowSpaces: false,
        allowedPrefixes: null,
        findSuggestionMatch: findEmojiSuggestionMatch,
        items: ({ query }) => providers?.getRows(query).slice(0, 96) ?? [],
        command: ({ editor, range, props }) => {
          const entry = props as EmojiEntry;
          providers?.recordRecent?.(entry.id);
          editor.chain().focus().insertContentAt(range, `${entry.native} `).run();
          collapseDomSelectionToEnd();
        },
        render: () => {
          let renderer: ReturnType<typeof createSuggestionRenderer> | null = null;
          return {
            onStart: (props) => {
              renderer = createSuggestionRenderer("sand-emoji-listbox", "sand-emoji-option", "Emoji", (value) => props.command(value), providers?.onOpenChange, providers?.onVisibleChange);
              renderer.onStart({ editor: props.editor, query: props.query, command: props.command, clientRect: props.clientRect, items: props.items.map((entry) => ({ id: entry.id, label: `${entry.native} ${entry.name}`, value: entry })) });
            },
            onUpdate: (props) => renderer?.onUpdate({ editor: props.editor, query: props.query, command: props.command, clientRect: props.clientRect, items: props.items.map((entry) => ({ id: entry.id, label: `${entry.native} ${entry.name}`, value: entry })) }),
            onKeyDown: (props) => renderer?.onKeyDown(props) ?? false,
            onExit: () => renderer?.onExit()
          };
        }
      })];
    }
  });
}

const ScrollCaretIntoView = Extension.create({
  name: "sandScrollCaretIntoView",
  addProseMirrorPlugins() {
    return [new Plugin({
      key: new PluginKey("sand-scroll-caret-into-view"),
      appendTransaction(transactions, _oldState, state) {
        return transactions.some((transaction) => transaction.docChanged) && state.selection.empty && !transactions.some((transaction) => transaction.scrolledIntoView)
          ? state.tr.scrollIntoView()
          : null;
      }
    })];
  }
});

function macLineMotionAction(event: KeyboardEvent, isMac: boolean): { alter: "extend" | "move"; direction: "forward" | "backward" } | null {
  if (!isMac || !event.ctrlKey || event.metaKey || event.altKey) return null;
  const key = event.key.toLowerCase();
  if (key !== "a" && key !== "e") return null;
  return { alter: event.shiftKey ? "extend" : "move", direction: key === "e" ? "forward" : "backward" };
}

function lineBoundary(parent: import("@tiptap/pm/model").Node, offset: number, direction: "forward" | "backward"): number {
  const hardBreak = parent.type.schema.nodes.hardBreak;
  if (direction === "backward") {
    let boundary = 0;
    parent.forEach((node, position) => {
      if (hardBreak != null && node.type === hardBreak && position + node.nodeSize <= offset) boundary = position + node.nodeSize;
    });
    return boundary;
  }
  let boundary = parent.content.size;
  let found = false;
  parent.forEach((node, position) => {
    if (!found && hardBreak != null && node.type === hardBreak && position >= offset) {
      boundary = position;
      found = true;
    }
  });
  return boundary;
}

const MacEmacsLineMotion = Extension.create({
  name: "sandMacEmacsLineMotion",
  addProseMirrorPlugins() {
    return [new Plugin({
      key: new PluginKey("sand-mac-emacs-line-motion"),
      props: {
        handleKeyDown: (view, event) => {
          const action = macLineMotionAction(event, typeof navigator !== "undefined" && /mac/i.test(navigator.platform));
          if (action == null) return false;
          const { state } = view;
          const head = state.selection.$head;
          if (!head.parent.isTextblock) return false;
          const offset = lineBoundary(head.parent, head.parentOffset, action.direction);
          const position = head.start() + offset;
          const anchor = action.alter === "extend" ? state.selection.anchor : position;
          view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, anchor, position)).scrollIntoView());
          return true;
        }
      }
    })];
  }
});

export function createPromptEditorExtensions(placeholder: string | (() => string), providers?: PromptEditorProviders, plainText = false, linkInteractions: ComposerLinkInteractions = {}, referenceNavigation: ComposerReferenceNavigationOptions = {}) {
  const mention = providers?.mention;
  const workflow = providers?.workflow;
  const prReference = providers?.prReference;
  const workflowNode = WorkflowReference.extend({
    addProseMirrorPlugins() {
      return workflow == null ? [] : [Suggestion({ editor: this.editor, ...workflowSuggestion(workflow) })];
    }
  });
  const prNode = PullRequestReference.extend({
    addProseMirrorPlugins() {
      return prReference == null ? [] : [Suggestion({ editor: this.editor, ...prSuggestion(prReference) })];
    }
  });
  const extensions = [
    StarterKit.configure({
      blockquote: false,
      bold: false,
      bulletList: false,
      code: false,
      codeBlock: false,
      heading: false,
      horizontalRule: false,
      italic: false,
      link: false,
      orderedList: false,
      paragraph: { HTMLAttributes: { class: PROMPT_PARAGRAPH_CLASS } },
      strike: false,
      trailingNode: false,
      undoRedo: { newGroupDelay: 100 }
    }),
    PromptLink.configure({ openOnClick: false, defaultProtocol: "https", autolink: !plainText, linkOnPaste: !plainText, ...linkInteractions }),
    PromptClipboardText,
    PromptReferenceNavigation.configure(referenceNavigation),
    PromptCodeBlock.configure({ plainText }),
    ScrollCaretIntoView,
    MacEmacsLineMotion,
    Placeholder.configure({ placeholder, emptyEditorClass: PROMPT_EMPTY_EDITOR_CLASS, showOnlyWhenEditable: false }),
    PromptMention.configure({
      HTMLAttributes: { class: "sand-mention" },
      renderText: ({ node }) => `@${node.attrs.label ?? node.attrs.id ?? ""}`,
      renderHTML: ({ options, node }) => ["span", mergeAttributes({ "data-type": "mention" }, options.HTMLAttributes), `@${node.attrs.label ?? node.attrs.id ?? ""}`],
      suggestion: providers?.context == null ? mentionSuggestion(mention) : contextMentionSuggestion(providers.context)
    }),
    ContextReference,
    workflowNode,
    prNode
  ];
  if (providers?.emoji != null) extensions.push(emojiExtension(providers.emoji));
  return extensions;
}

function filesFromClipboard(event: globalThis.ClipboardEvent): File[] {
  const files: File[] = [];
  for (const item of Array.from(event.clipboardData?.items ?? [])) {
    if (item.kind !== "file") continue;
    const file = item.getAsFile();
    if (file != null) files.push(file);
  }
  return files;
}

export function PromptRichTextEditor({ prompt, richText, scopeKey = "", clearGeneration = 0, disabled = false, isPrimaryComposer = true, placeholder, ariaLabel = "Prompt", providers, canSubmit, onChange, onSubmit, onEscape, onPasteFiles, onControls, onOpenExternal, resolveContextReferenceNavigation }: PromptRichTextEditorProps) {
  const preferences = useComposerPreferences();
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;
  const contextMenu = useRef<(() => void) | null>(null);
  const providersRef = useRef(providers);
  providersRef.current = providers;
  const referenceNavigationRef = useRef(resolveContextReferenceNavigation);
  referenceNavigationRef.current = resolveContextReferenceNavigation;
  const floatingOwner = useContext(DismissableLayerOwnerContext);
  const linkOwner = useRef({ key: "", disabled, floatingOwner, onOpenExternal });
  linkOwner.current = { key: JSON.stringify([scopeKey, clearGeneration, preferences.plainText, disabled, floatingOwner]), disabled, floatingOwner, onOpenExternal };
  const callbacks = useRef({ canSubmit, onChange, onSubmit, onEscape, onPasteFiles });
  callbacks.current = { canSubmit, onChange, onSubmit, onEscape, onPasteFiles };
  // Tiptap retains its extension instances between chat switches. Read the
  // current placeholder through a ref instead of capturing the first chat title.
  const placeholderRef = useRef(placeholder);
  placeholderRef.current = placeholder;
  const extensions = useMemo(() => createPromptEditorExtensions(() => placeholderRef.current, providers, preferences.plainText, {
    getOwnerKey: () => linkOwner.current.key,
    isEnabled: () => !linkOwner.current.disabled,
    getFloatingOwner: () => linkOwner.current.floatingOwner,
    getOpenExternal: () => linkOwner.current.onOpenExternal,
    resolveSourceIcon: sourceAppId => {
      // Exact catalog identity supplies a logo only; href owns navigation.
      const sections = providersRef.current?.context?.getSections("") ?? [];
      for (const section of sections) for (const entry of section.entries) {
        if (entry.insert.type === "app" && entry.insert.id === sourceAppId) return entry.iconUrl;
      }
      return null;
    },
  }, {
    getOwnerKey: () => linkOwner.current.key,
    isEnabled: () => !linkOwner.current.disabled,
    getResolveNavigation: () => referenceNavigationRef.current,
  }), [providers, preferences.plainText]);
  const initialContent = useMemo(() => promptEditorContent(prompt, richText, preferences.plainText), [preferences.plainText]);
  const previousExternalContent = useRef({ prompt, richText });
  const contentScope = useRef({ scopeKey, clearGeneration, plainText: preferences.plainText });
  contentScope.current = { scopeKey, clearGeneration, plainText: preferences.plainText };
  const lastEditorChange = useRef<{
    editor: Editor;
    document: Editor["state"]["doc"];
    change: PromptEditorChange;
    scopeKey: string;
    clearGeneration: number;
    plainText: boolean;
  } | null>(null);
  const clearFence = useRef<{ generation: number; before: string } | null>(null);
  const scopeFence = useRef<{ scopeKey: string; before: string } | null>(null);
  const observedScopeKey = useRef(scopeKey);
  const observedClearGeneration = useRef(clearGeneration);
  const pendingUserInput = useRef<{ document: Editor["state"]["doc"]; scopeKey: string; clearGeneration: number; plainText: boolean } | null>(null);
  const rememberUserInput = (view: Editor["view"]) => {
    if (!view.editable) return;
    const input = { document: view.state.doc, ...contentScope.current };
    pendingUserInput.current = input;
    // Normal editor handlers dispatch synchronously. Unused input evidence
    // must not authorize a later projection or external-content transaction.
    queueMicrotask(() => { if (pendingUserInput.current === input) pendingUserInput.current = null; });
  };
  const editor = useEditor({
    extensions,
    content: initialContent,
    autofocus: false,
    immediatelyRender: false,
    editable: !disabled,
    editorProps: {
      attributes: {
        class: "sand-prompt-field",
        spellcheck: String(preferences.spellcheck),
        "aria-label": ariaLabel,
        "aria-multiline": "true",
        role: "textbox"
      },
      handleDOMEvents: {
        cut: view => { rememberUserInput(view); return false; },
        drop: view => { rememberUserInput(view); return false; },
      },
      handleTextInput: view => { rememberUserInput(view); return false; },
      handleKeyDown: (view, event) => {
        if (event.isComposing || !view.editable) return false;
        if (["Backspace", "Delete", "Enter", "Tab"].includes(event.key)
          || (event.metaKey || event.ctrlKey) && ["b", "i", "u", "z", "y"].includes(event.key.toLowerCase())) rememberUserInput(view);
        const contextSelectionKey = ["Enter", "ArrowDown", "ArrowUp"].includes(event.key);
        const suggestionOwnsKey = [MENTION_PLUGIN_KEY, WORKFLOW_PLUGIN_KEY, PR_PLUGIN_KEY, EMOJI_PLUGIN_KEY].some((key) => key.getState(view.state)?.active === true
          && (key !== MENTION_PLUGIN_KEY || !contextSelectionKey || view.dom.hasAttribute("aria-activedescendant")))
          && view.dom.getAttribute("aria-expanded") !== "false";
        if (suggestionOwnsKey && ["Enter", "Tab", "Escape", "ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(event.key) && !event.shiftKey) return false;
        if (event.key === "Escape") {
          event.preventDefault();
          callbacks.current.onEscape();
          return true;
        }
        if (shouldSubmitComposer(event, preferencesRef.current.enterBehavior, serializePromptNode(view.state.doc), typeof navigator !== "undefined" && /mac/i.test(navigator.platform))) {
          event.preventDefault();
          if (preferencesRef.current.enterBehavior === "enter" && (event.metaKey || event.ctrlKey) && exitComposerCode(view.state, view.dispatch)) return true;
          if (callbacks.current.canSubmit) void callbacks.current.onSubmit();
          return true;
        }
        return false;
      },
      handlePaste: (view, event) => {
        rememberUserInput(view);
        const files = filesFromClipboard(event);
        if (files.length > 0) {
          event.preventDefault();
          callbacks.current.onPasteFiles(files);
          return true;
        }
        const text = event.clipboardData?.getData("text/plain");
        if (view.state.selection.$from.parent.type.spec.code === true && text != null && text.length > 0) {
          event.preventDefault();
          view.dispatch(view.state.tr.insertText(composerCodePaste(text)).scrollIntoView());
          return true;
        }
        if (preferencesRef.current.plainText) {
          if (text != null && text.length > 0) {
            event.preventDefault();
            view.dispatch(view.state.tr.insertText(text).scrollIntoView());
            return true;
          }
        } else if (text && !event.clipboardData?.getData("text/html")) {
          const document = promptEditorContent(composerCodePaste(text));
          if ((document.content as { type?: string }[]).some(node => node.type === "codeBlock")) {
            event.preventDefault();
            view.dispatch(view.state.tr.replaceSelection(new Slice(view.state.schema.nodeFromJSON(document).content, 0, 0)).scrollIntoView());
            return true;
          }
        }
        return false;
      }
    },
    onUpdate: ({ editor: current, transaction }) => {
      const input = pendingUserInput.current;
      pendingUserInput.current = null;
      const freshUserInput = input != null && input.document === transaction.before
        && input.scopeKey === contentScope.current.scopeKey && input.clearGeneration === contentScope.current.clearGeneration
        && input.plainText === contentScope.current.plainText;
      let serializedDocument: string | undefined;
      const documentJSON = () => serializedDocument ??= JSON.stringify(current.getJSON());
      const fence = clearFence.current;
      if (fence != null) {
        if (fence.generation !== observedClearGeneration.current) {
          clearFence.current = null;
        } else {
          // A queued pre-clear transaction can run after the accepted send has
          // already cleared the persisted draft. Do not let that old document
          // resurrect it. A fresh input can intentionally repeat that exact
          // text; document equality alone cannot identify a stale transaction.
          if (!freshUserInput && documentJSON() === fence.before) return;
          if (transaction.getMeta("sand-field-cleared") === true) return;
          clearFence.current = null;
        }
      }
      const scopedFence = scopeFence.current;
      if (scopedFence != null) {
        if (!freshUserInput && documentJSON() === scopedFence.before) return;
        if (transaction.getMeta("sand-field-cleared") === true) return;
        if (!freshUserInput) return;
        scopeFence.current = null;
      }
      const text = promptEditorText(current);
      const json = current.isEmpty ? undefined : documentJSON();
      const change = { prompt: text, ...(json == null ? {} : { richText: json }) };
      lastEditorChange.current = { editor: current, document: current.state.doc, change, ...contentScope.current };
      callbacks.current.onChange(change);
    }
  }, [preferences.plainText]);

  // This runs during render so the fence is installed before the child
  // editor's external-content effect can observe the accepted empty draft.
  if (observedClearGeneration.current !== clearGeneration) {
    pendingUserInput.current = null;
    observedClearGeneration.current = clearGeneration;
    if (editor != null) clearFence.current = { generation: clearGeneration, before: JSON.stringify(editor.getJSON()) };
  }
  if (observedScopeKey.current !== scopeKey) {
    pendingUserInput.current = null;
    observedScopeKey.current = scopeKey;
    clearFence.current = null;
    if (editor != null) scopeFence.current = { scopeKey, before: JSON.stringify(editor.getJSON()) };
  }

  useLayoutEffect(() => {
    if (editor == null || editor.isDestroyed) return;
    // A chat/clear/permission change can leave the document unchanged. Retire
    // its floating link editor before that old DOM occurrence is actionable.
    editor.view.dispatch(editor.state.tr.setMeta("addToHistory", false).setMeta("composer-link-presentation-refresh", true)
      .setMeta("composer-reference-navigation-refresh", true));
  }, [editor, scopeKey, clearGeneration, disabled, floatingOwner, preferences.plainText, providers, resolveContextReferenceNavigation]);

  useEffect(() => {
    if (editor == null || editor.isDestroyed) return;
    // useEditor's earlier passive effect recreates the editor when plain-text
    // preferences change. This commit can still capture its retired instance.
    // Changing interactivity is not a draft edit. Tiptap otherwise emits the
    // old document before a restored draft's content effect can apply it.
    editor.setEditable(!disabled, false);
  }, [disabled, editor]);

  useEffect(() => {
    if (editor == null || editor.isDestroyed) return;
    editor.view.dom.setAttribute("spellcheck", String(preferences.spellcheck));
    editor.view.dom.setAttribute("aria-label", ariaLabel);
  }, [editor, preferences.spellcheck, ariaLabel]);

  useEffect(() => {
    if (editor == null || editor.isDestroyed) return;
    // Empty-to-empty chat switches may not change the document; refresh the
    // placeholder decoration without changing the draft or its undo history.
    editor.view.dispatch(editor.state.tr.setMeta("addToHistory", false));
  }, [editor, placeholder]);

  useEffect(() => {
    if (editor == null || editor.isDestroyed || disabled) return;
    return registerComposerPasteTarget({ element: editor.view.dom, isPrimary: isPrimaryComposer,
      focus: () => { editor.commands.focus(); editor.view.focus(); } });
  }, [disabled, editor, isPrimaryComposer, scopeKey]);

  useEffect(() => {
    if (editor == null || editor.isDestroyed) return;
    const previous = previousExternalContent.current;
    previousExternalContent.current = { prompt, richText };
    const echoed = lastEditorChange.current;
    // ProseMirror documents are immutable. The same document and controlled
    // values identify our own onChange echo without parsing/stringifying it
    // again. External restore, clears, scope, and mode changes still reconcile.
    if (echoed != null && echoed.editor === editor && echoed.document === editor.state.doc
      && echoed.change.prompt === prompt && echoed.change.richText === richText
      && echoed.scopeKey === scopeKey && echoed.clearGeneration === clearGeneration
      && echoed.plainText === preferences.plainText) return;
    const expected = promptEditorContent(prompt, richText, preferences.plainText);
    const currentDocument = JSON.stringify(editor.getJSON());
    if (currentDocument === JSON.stringify(expected)) return;
    const wasPopulated = previous.prompt.length > 0 || (previous.richText?.length ?? 0) > 0;
    const isEmpty = prompt.length === 0 && (richText == null || richText.length === 0);
    if (wasPopulated && isEmpty) {
      clearFence.current = { generation: clearGeneration, before: currentDocument };
      editor.chain().command(({ tr }) => {
        tr.setMeta("sand-field-cleared", true);
        return true;
      }).clearContent(false).focus("end").run();
      return;
    }
    editor.commands.setContent(expected, { emitUpdate: false });
    editor.commands.focus("end");
  }, [clearGeneration, editor, prompt, richText, scopeKey, preferences.plainText]);

  useEffect(() => {
    contextMenu.current?.();
    contextMenu.current = null;
    return () => { contextMenu.current?.(); contextMenu.current = null; };
  }, [editor, scopeKey, disabled, clearGeneration]);

  useEffect(() => {
    if (editor == null || editor.isDestroyed) return;
    const controls: PromptEditorControls = {
      focus: () => editor.commands.focus("end"),
      blur: () => editor.view.dom.blur(),
      clear: () => {
        clearFence.current = { generation: clearGeneration, before: JSON.stringify(editor.getJSON()) };
        editor.chain().command(({ tr }) => { tr.setMeta("sand-field-cleared", true); return true; }).clearContent(false).focus("end").run();
      },
      restore: (value) => { editor.commands.setContent(promptEditorContent(value.prompt, value.richText, preferencesRef.current.plainText), { emitUpdate: false }); editor.commands.focus("end"); },
      insertText: (value) => {
        rememberUserInput(editor.view);
        const before = editor.state.doc.textBetween(0, editor.state.selection.from, "\n");
        const needsSpace = before.length > 0 && !/\s$/.test(before) && !/^\s/.test(value);
        const text = `${needsSpace ? " " : ""}${value}`;
        editor.chain().focus().insertContent(preferencesRef.current.plainText ? { type: "text", text } : text).run();
      },
      prependText: (value) => {
        rememberUserInput(editor.view);
        const first = editor.state.doc.firstChild;
        if (first?.type.name === "paragraph") {
          editor.chain().focus().insertContentAt(1, { type: "text", text: value }).run();
        } else {
          editor.chain().focus().insertContentAt(0, { type: "paragraph", content: [{ type: "text", text: value }] }).run();
        }
      },
      insertContext: (entry) => {
        rememberUserInput(editor.view);
        insertComposerContext(editor, editor.state.selection, entry);
        providersRef.current?.context?.recordRecent(entry);
      },
      openContextMenu: (actions, onOpenChange) => {
        contextMenu.current?.();
        contextMenu.current = openComposerContextMenu(editor, providersRef.current?.context, actions, onOpenChange);
      },
      getJSON: () => editor.getJSON() as Record<string, unknown>
    };
    onControls?.(controls);
    return () => onControls?.(null);
  }, [editor, onControls]);

  const contentProps: EditorContentProps = { editor };
  return <EditorContent {...contentProps} />;
}

export type PromptEditorRef = RefObject<PromptEditorControls | null>;
