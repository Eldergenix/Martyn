import { Fragment, type ReactElement, type ReactNode } from "react";
import { SandTooltip } from "../../../ui/sand-floating-primitives";
import { CursorIcon } from "../../../../production/codex-workspace/CursorIcon";
import { ContextReferenceIcon } from "./context-reference-chip";
import { MessageMarkdownTable, MessageMarkdownTableCell } from "./message-markdown-table";
import { messageMarkdownInlineText, type MessageMarkdownCodeBlock, type MessageMarkdownInline, type MessageMarkdownListItem, type MessageMarkdownTextBlock } from "./message-markdown-model";
import { useStreamingMessageBlockClassName, useStreamingMessageListDecoration, type StreamingRevealAttributes } from "./streaming-message-reveal";
import "./message-markdown-renderer.css";

export interface MessageMarkdownInlinePresentation {
  readonly atoms?: ReadonlyMap<string, ReactNode>;
  readonly atomText?: ReadonlyMap<string, string>;
  renderText?(text: string, key: string, node: Extract<MessageMarkdownInline, { kind: "text" }>, partIndex: number): ReactNode;
  renderMath(expression: string): ReactNode;
  renderLink?(node: Extract<MessageMarkdownInline, { kind: "link" }>, children: ReactNode): ReactNode;
}

/** The navigation owner wraps this native inline URL label once. */
export function MessageMarkdownLinkLabel({ children, breakable = false }: { readonly children: ReactNode; readonly breakable?: boolean }) {
  return <span className="cw-context-chip sand-markdown-link-label" data-breakable-url={breakable || undefined} data-font-weight="medium" data-inline-url-icon="true" data-layout="inline-flow" data-underline-on-hover="true">
    <span aria-hidden="true" className="cw-context-chip__icon" data-markdown-copy="exclude"><ContextReferenceIcon kind="url" /></span><span className="cw-context-chip__label">{children}</span>
  </span>;
}

/** Native pUc describes ordinary inline links with their actual destination. */
function linkHostname(href: string): string {
  try { return new URL(href).hostname.replace(/^www\./u, ""); } catch { return href; }
}

/** Duotone band = the link's label (or host), card = its exact destination. */
export function MessageMarkdownLinkTooltip({ href, label, children }: { readonly href: string; readonly label?: string; readonly children: ReactElement }) {
  const text = label?.trim();
  const titled = text != null && text.length > 0 && text !== href;
  if (!titled && href.length <= 60) return <SandTooltip key={href} title={href}>{children}</SandTooltip>;
  return <SandTooltip key={href} title={titled ? text : linkHostname(href)} description={href}>{children}</SandTooltip>;
}

function defaultLink(node: Extract<MessageMarkdownInline, { kind: "link" }>, children: ReactNode, presentation: MessageMarkdownInlinePresentation): ReactNode {
  let safe = false;
  try { safe = /^https?:\/\//iu.test(node.destination) && ["http:", "https:"].includes(new URL(node.destination).protocol); } catch { /* Preserve invalid source as text. */ }
  if (!safe) return atomText(node.raw ?? messageMarkdownInlineText(node.children), presentation);
  const breakable = node.raw == null || node.raw.startsWith("<");
  return <>{node.image ? "!" : null}<MessageMarkdownLinkTooltip href={node.destination} label={messageMarkdownInlineText(node.children)}><a className="sand-markdown-link cw-inline-reference-focus" href={node.destination} rel="noopener noreferrer" target="_blank" title={node.title}><MessageMarkdownLinkLabel breakable={breakable}>{children}</MessageMarkdownLinkLabel></a></MessageMarkdownLinkTooltip></>;
}

function atomText(text: string, presentation: MessageMarkdownInlinePresentation): string {
  return text.replace(/\uE000cw\d+:\d+\uE001/gu, token => presentation.atomText?.get(token) ?? token);
}

/** Render an explicit set of React nodes; Markdown never supplies HTML tags. */
export function renderMessageMarkdownInline(nodes: readonly MessageMarkdownInline[], presentation: MessageMarkdownInlinePresentation): ReactNode[] {
  const render = (values: readonly MessageMarkdownInline[], prefix: string, inLink = false): ReactNode[] => values.flatMap<ReactNode>((node, index) => {
    const key = `${prefix}-${index}`;
    if (node.kind === "text") return node.text.split(/(\uE000cw\d+:\d+\uE001)/gu).map((text, part) => {
      if (presentation.atoms?.has(text)) return <Fragment key={`${key}-atom-${part}`}>{presentation.atoms.get(text)}</Fragment>;
      if (text.length === 0 || /^\uE000cw\d+:\d+\uE001$/u.test(text) || presentation.renderText == null) return text;
      const textKey = `${key}-text-${part}`;
      return <Fragment key={textKey}>{presentation.renderText(text, textKey, node, part)}</Fragment>;
    });
    if (node.kind === "break") return node.hard ? [<br key={key} />] : ["\n"];
    if (node.kind === "code") return [<code className="sand-dj266r sand-at24cr sand-t970qd sand-1bfovwe sand-1e1y6u3 sand-1hhjprl sand-67nlm8 sand-eb7xqv" key={key}>{atomText(node.text, presentation)}</code>];
    if (node.kind === "math") return [<Fragment key={key}>{presentation.renderMath(atomText(node.expression, presentation))}</Fragment>];
    if (node.kind === "link") {
      // Image alt labels may contain link tokens, but Codex renders image
      // syntax as a link. Keep its label free of nested interactive anchors.
      if (inLink) return [atomText(node.raw ?? node.destination, presentation)];
      const children = render(node.children, key, true);
      return [<Fragment key={key}>{presentation.renderLink ? presentation.renderLink(node, children) : defaultLink(node, children, presentation)}</Fragment>];
    }
    const children = render(node.children, key, inLink);
    if (node.kind === "strong") return [<strong className="sand-dj266r sand-at24cr" key={key}>{children}</strong>];
    if (node.kind === "emphasis") return [<em className="sand-dj266r sand-at24cr" key={key}>{children}</em>];
    return [<s className="sand-dj266r sand-at24cr" key={key}>{children}</s>];
  });
  return render(nodes, "markdown-inline");
}

interface MessageMarkdownBlockProps {
  readonly block: MessageMarkdownTextBlock;
  readonly inline: (nodes: readonly MessageMarkdownInline[]) => ReactNode;
  readonly renderCode: (block: MessageMarkdownCodeBlock) => ReactNode;
  readonly renderMath: (expression: string) => ReactNode;
  readonly restoreCopySource?: (source: string) => string;
  readonly leading?: ReactNode;
  readonly nested?: boolean;
}

function TaskCheckbox({ checked, decoration }: { checked: boolean; decoration?: StreamingRevealAttributes }) {
  const base = "sand-markdown-checkbox sand-3nfvp2 sand-6s0dn4 sand-l56j7k sand-1kky2od sand-lup9mm sand-2lah0s sand-9f619 sand-mkeg23 sand-1y0btm7 sand-1qugcng sand-12oqio5 sand-1ua6jya sand-wbqysy sand-523cq2";
  return <span {...decoration} aria-checked={checked} aria-disabled="true" className={`${base}${checked ? " sand-9r1u3d sand-1nyy9xd sand-70xvah" : ""}${decoration?.className ? ` ${decoration.className}` : ""}`} role="checkbox">{checked ? <CursorIcon name="check" size={11} /> : null}</span>;
}

/** Sent tasks are read-only; authored and imported messages share one layout. */
export function MessageTaskListItem({ checked, children, decoration, revealClassName }: { readonly checked: boolean; readonly children: ReactNode; readonly decoration?: StreamingRevealAttributes; readonly revealClassName?: string }) {
  return <li className={`sand-dj266r sand-at24cr sand-eaf4i8 sand-kwbhjd${revealClassName ? ` ${revealClassName}` : ""}`} data-task="true"><TaskCheckbox checked={checked} decoration={decoration} /><div className="sand-markdown-task-content">{children}</div></li>;
}

function MessageListItem({ item, children, revealClassName }: { item: MessageMarkdownListItem; children: ReactNode; revealClassName?: string }) {
  const decoration = useStreamingMessageListDecoration(item);
  return item.task ? <MessageTaskListItem checked={item.checked === true} decoration={decoration} revealClassName={revealClassName}>{children}</MessageTaskListItem>
    : <li {...decoration} className={`sand-dj266r sand-at24cr sand-eaf4i8 sand-kwbhjd${revealClassName ? ` ${revealClassName}` : ""}${decoration?.className ? ` ${decoration.className}` : ""}`}>{children}</li>;
}

/** Recursive lists and quotes use the same typography and action adapters. */
export function MessageMarkdownBlock({ block, inline, renderCode, renderMath, restoreCopySource, leading }: MessageMarkdownBlockProps): ReactNode {
  const revealClassName = useStreamingMessageBlockClassName();
  const revealSuffix = revealClassName ? ` ${revealClassName}` : "";
  const children = (blocks: readonly MessageMarkdownTextBlock[]) => blocks.map((child, index) =>
    <MessageMarkdownBlock block={child} inline={inline} renderCode={renderCode} renderMath={renderMath} restoreCopySource={restoreCopySource} nested key={`${child.kind}-${index}`} />);
  if (block.kind === "math") return renderMath(block.expression);
  if (block.kind === "code") return <div className="sand-markdown-code">{renderCode(block)}</div>;
  if (block.kind === "paragraph") return block.tight ? <>{leading}{inline(block.inline)}</> : <p className="sand-markdown-paragraph">{leading}{inline(block.inline)}</p>;
  if (block.kind === "blockquote") return <blockquote className={`sand-markdown-blockquote sand-dj266r sand-at24cr sand-rxpjvj sand-8fiw5y sand-yumdvf sand-1t7ytsu sand-4n2izg sand-19aaqeu${revealSuffix}`}>{children(block.blocks)}</blockquote>;
  if (block.kind === "horizontal-rule") return <hr className={`sand-dj266r sand-at24cr sand-178xt8z sand-13fuv20 sand-1aeic0j sand-11pwa6s sand-1sy0etr sand-1b16gh4${revealSuffix}`} />;
  if (block.kind === "table") {
    return <MessageMarkdownTable markdownSource={block.markdownSource} restoreCopySource={restoreCopySource}><thead><tr className={revealClassName}>{block.headers.map((_header, index) =>
      <MessageMarkdownTableCell header align={block.alignments[index]} key={`header-${index}`} scope="col">{inline(block.headerInline[index] ?? [])}</MessageMarkdownTableCell>)}</tr></thead>
      <tbody>{block.rows.map((row, rowIndex) => <tr className={revealClassName} key={`row-${rowIndex}`}>{row.map((_cell, cellIndex) =>
        <MessageMarkdownTableCell align={block.alignments[cellIndex]} key={`cell-${rowIndex}-${cellIndex}`} numericText={messageMarkdownInlineText(block.rowInline[rowIndex]?.[cellIndex] ?? [])}>{inline(block.rowInline[rowIndex]?.[cellIndex] ?? [])}</MessageMarkdownTableCell>)}</tr>)}</tbody></MessageMarkdownTable>;
  }
  if (block.kind === "heading") {
    const Heading = block.level === 1 ? "h1" : block.level === 2 ? "h2" : block.level === 3 ? "h3" : block.level === 4 ? "h4" : block.level === 5 ? "h5" : "h6";
    const size = block.level === 1 ? "sand-10siri3" : block.level === 2 ? "sand-1b5m78i" : "sand-140imcn";
    return <Heading className={`sand-markdown-heading sand-dj266r sand-at24cr sand-1heor9g sand-xzm5a7 sand-1ja60sm ${size}`}>{inline(block.inline)}</Heading>;
  }
  const List = block.ordered ? "ol" : "ul";
  const taskList = block.items.length > 0 && (block.ordered ? block.items.every(item => item.task) : block.items.some(item => item.task));
  return <List className={`sand-markdown-list sand-dj266r sand-at24cr sand-92arao sand-1ja60sm sand-43c9pm ${block.ordered ? "sand-3yw8vx" : "sand-taz4m5"}`} data-task-list={taskList || undefined} data-tight={block.tight} start={block.ordered ? block.start : undefined}>
    {block.items.map((item, index) => {
      const content = item.blocks.map((child, childIndex) => <MessageMarkdownBlock block={child} inline={inline} renderCode={renderCode} renderMath={renderMath} restoreCopySource={restoreCopySource} nested key={`${child.kind}-${childIndex}`} />);
      return <MessageListItem item={item} revealClassName={revealClassName} key={`item-${index}`}>{content}</MessageListItem>;
    })}
  </List>;
}
