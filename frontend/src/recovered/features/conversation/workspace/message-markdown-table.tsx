import { Children, isValidElement, useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { OverlayDialog, shouldOverlayDismissPointer } from "../../../ui/overlay-primitives";
import { CodexIcon } from "../../../../production/codex-workspace/CodexIcon";
import { useMessageCopyAction } from "../cards/transcript-card/message-copy-action";
import { messageTableClipboardContent, writeMessageTableClipboard } from "./message-table-clipboard";
import { MessageTableCloseIcon, MessageTableExpandIcon } from "./message-table-icons";
import "./message-markdown-table.css";

function renderedText(children: ReactNode): string {
  return Children.toArray(children).map(child => typeof child === "string" || typeof child === "number" ? String(child)
    : isValidElement<{ children?: ReactNode }>(child) ? renderedText(child.props.children) : "").join("");
}

export interface MessageMarkdownTableCellProps {
  readonly children: ReactNode;
  readonly header?: boolean;
  readonly align?: "left" | "center" | "right" | null;
  readonly colSpan?: number;
  readonly rowSpan?: number;
  readonly scope?: "row" | "col";
  readonly numericText?: string;
}

/** Authored and imported cells use native direction, spacing and number rules. */
export function MessageMarkdownTableCell({ children, header = false, align, colSpan, rowSpan, scope, numericText }: MessageMarkdownTableCellProps) {
  const Cell = header ? "th" : "td";
  const numeric = !header && /^\d+$/u.test(numericText ?? renderedText(children));
  return <Cell className="sand-markdown-table__cell" data-header={header || undefined} data-numeric={numeric || undefined} data-single-child={Children.count(children) === 1 || undefined} dir="auto" colSpan={colSpan} rowSpan={rowSpan} scope={header ? scope : undefined} style={align ? { textAlign: align } : undefined}>{children}</Cell>;
}

export interface MessageMarkdownTableProps {
  readonly children: ReactNode;
  /** Only authored source supplies this; imported tables retain structured copy. */
  readonly markdownSource?: string;
  readonly restoreCopySource?: (source: string) => string;
  readonly allowWideBlocks?: boolean;
  readonly className?: string;
}

const previewVariables = ["--conversation-font-size", "--conversation-line-height", "--conversation-block-gap", "--conversation-list-item-gap", "--codex-chat-code-font-size", "--font-code-size", "--codex-corner-radius-scale", "--corner-radius-scale", "--radius-2xl", "--cursor-font-family-sans", "--cursor-font-family-mono", "--cursor-bg-primary", "--cursor-bg-secondary", "--cursor-bg-tertiary", "--cursor-bg-quaternary", "--cursor-bg-quinary", "--cursor-text-primary", "--cursor-text-secondary", "--cursor-icon-primary", "--cursor-icon-secondary", "--cursor-icon-tertiary", "--cursor-stroke-secondary", "--cursor-stroke-tertiary", "--cursor-stroke-focused", "--color-text-info", "--sand-fg-accent", "--codex-text"] as const;

function previewOwnerStyle(owner: HTMLElement): CSSProperties {
  const computed = window.getComputedStyle(owner);
  const values: Record<string, string> = { fontSize: computed.fontSize, fontFamily: computed.fontFamily, lineHeight: computed.lineHeight };
  for (const name of previewVariables) { const value = computed.getPropertyValue(name).trim(); if (value) values[name] = value; }
  return values as CSSProperties;
}

/** rXc table leaf: real overflow owns focus/expand and copied content owns status. */
export function MessageMarkdownTable({ children, markdownSource, restoreCopySource, allowWideBlocks = false, className }: MessageMarkdownTableProps) {
  const container = useRef<HTMLDivElement | null>(null), scroller = useRef<HTMLDivElement | null>(null), table = useRef<HTMLTableElement | null>(null);
  const copyOwner = useId();
  const [overflow, setOverflow] = useState(false), [expanded, setExpanded] = useState(false), [previewStyle, setPreviewStyle] = useState<CSSProperties>();
  const [previewTheme, setPreviewTheme] = useState<string>();
  const copySource = markdownSource == null ? undefined : restoreCopySource?.(markdownSource) ?? markdownSource;
  const copyAction = useMessageCopyAction({
    ownerKey: copyOwner, sourceIdentity: copySource ?? children, enabled: true,
    onCopy: () => {
      if (table.current == null) return false;
      // Capture this exact rendered table before the clipboard can settle or stream.
      const content = messageTableClipboardContent(table.current, copySource);
      return writeMessageTableClipboard(content);
    }
  });
  const copyStatus = copyAction.status;
  const tableClassName = `sand-markdown-table__table${className ? ` ${className}` : ""}`;
  useEffect(() => {
    const view = scroller.current, content = table.current;
    if (view == null || content == null) return;
    const measure = () => setOverflow(view.scrollWidth > view.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") { window.addEventListener("resize", measure); return () => window.removeEventListener("resize", measure); }
    const observer = new ResizeObserver(measure);
    observer.observe(view); observer.observe(content);
    return () => observer.disconnect();
  }, [children]);
  useEffect(() => {
    const origin = container.current;
    if (!expanded || origin == null) return;
    const refresh = () => {
      setPreviewStyle(previewOwnerStyle(origin));
      setPreviewTheme(origin.closest("[data-theme]")?.getAttribute("data-theme") ?? undefined);
    };
    refresh();
    if (typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(refresh);
    for (let ancestor: HTMLElement | null = origin.parentElement; ancestor != null; ancestor = ancestor.parentElement)
      observer.observe(ancestor, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
    return () => observer.disconnect();
  }, [expanded]);
  const scrollFromAction = (event: KeyboardEvent<HTMLButtonElement>) => {
    const view = scroller.current;
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.nativeEvent.isComposing || view == null || !overflow || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
    if (event.altKey && !/Mac|iPhone|iPad/iu.test(navigator.platform)) return;
    event.preventDefault();
    view.scrollBy({ left: (event.key === "ArrowLeft" ? -1 : 1) * (event.altKey ? view.clientWidth : 40) });
  };
  const copyLabel = copyStatus === "copied" ? "Copied" : "Copy table";
  return <div className="sand-markdown-table" data-markdown-table="true" data-wide-block={allowWideBlocks || undefined} ref={container} tabIndex={-1}>
    <div aria-label={overflow ? "Scrollable table" : undefined} className="sand-markdown-table__scroller" data-overflow={overflow || undefined} ref={scroller} role={overflow ? "region" : undefined} tabIndex={overflow ? 0 : undefined}>
      <div className="sand-markdown-table__wrapper"><table className={tableClassName} dir="auto" ref={table}>{children}</table></div>
    </div>
    <div aria-label="Table actions" className="sand-markdown-table__actions" data-markdown-copy="exclude" data-visible={copyStatus !== "idle" || undefined} role="group">
      <button aria-label={copyLabel} aria-busy={copyAction.pending || undefined} aria-disabled={copyAction.pending || undefined} className="sand-markdown-table__action" data-copy-status={copyStatus} onKeyDown={scrollFromAction} title={copyLabel} type="button" onClick={event => {
        event.stopPropagation();
        copyAction.copy();
      }}><CodexIcon name={copyStatus === "copied" ? "check-compact" : "copy-compact"} size={16} /></button>
      {allowWideBlocks || overflow ? <button aria-expanded={expanded} aria-haspopup="dialog" aria-label="Expand table" className="sand-markdown-table__action" title="Expand table" type="button" onClick={event => {
        event.stopPropagation();
        const origin = container.current;
        if (origin != null) {
          setPreviewStyle(previewOwnerStyle(origin));
          setPreviewTheme(origin.closest("[data-theme]")?.getAttribute("data-theme") ?? undefined);
          origin.ownerDocument.getSelection()?.removeAllRanges();
        }
        setExpanded(true);
      }}><MessageTableExpandIcon /></button> : null}
    </div>
    <span aria-live="polite" className="sand-markdown-table__status" data-markdown-copy="exclude" role="status">{copyStatus === "copied" ? "Table copied" : copyStatus === "failed" ? "Could not copy table. Try again." : ""}</span>
    <OverlayDialog className="sand-markdown-table-dialog" label="Table preview" onClose={() => setExpanded(false)} open={expanded} panelStyle={{ width: "100vw", height: "100dvh", maxWidth: "none", maxHeight: "none", pointerEvents: "none", ...previewStyle }}>
      <button aria-label="Close table preview" className="sand-markdown-table-preview__close" data-markdown-copy="exclude" onClick={event => { event.stopPropagation(); setExpanded(false); }} title="Close table preview" type="button"><MessageTableCloseIcon /></button>
      <div className="sand-markdown-table-preview__viewport" onPointerDown={event => {
        if (shouldOverlayDismissPointer(event.target !== event.currentTarget, false, true, event.defaultPrevented, event.ctrlKey)) setExpanded(false);
      }}>
        <div className="sand-markdown-table-preview" data-theme={previewTheme}>
          <div aria-label="Scrollable table" className="sand-markdown-table__scroller sand-markdown-table-preview__scroller" role="region" tabIndex={0}>
            <div className="sand-markdown-table-preview__content">
              <div className="sand-markdown-table__wrapper"><table className={tableClassName} dir="auto">{children}</table></div>
              <div aria-hidden="true" className="sand-markdown-table-preview__bottom-gutter" />
            </div>
            <div aria-hidden="true" className="sand-markdown-table-preview__end-gutter" />
          </div>
        </div>
      </div>
    </OverlayDialog>
  </div>;
}
