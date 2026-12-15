import { cloneElement, isValidElement, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { RendererAgentLastEntry } from "../../../../production/model";
import { resolveFloatingPosition, type FloatingPosition } from "../../../ui/sand-floating-primitives";
import "./sidebar-agent-preview.css";
import { agentWaitingReason } from "./sidebar-agent-status";
import {
  AgentPreviewHeader,
  type AgentPreviewAvatarProjection,
  type AgentPreviewAgent,
  type AgentPreviewStatusProjection
} from "./sidebar-agent-preview-header";

// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=2408096 (waiting/draft/last-entry preview precedence; Mac SHA256 ef4e9831b65d39633f09c9ad0c083b98b7ebf52e3bb558182aee5bde31f876fa)
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=2409795 (sand-agent-hover-card__preview; Mac SHA256 ef4e9831b65d39633f09c9ad0c083b98b7ebf52e3bb558182aee5bde31f876fa)
// @evidence recovered/frontend/app/assets/index-UbX-y3il.js#byteOffset=3066806 (waiting/draft/last-entry preview precedence; Windows SHA256 80464803b50f478598080bdc1b91da3996c6b74168e2351ea26f620f2ec62ba5)
// @evidence recovered/frontend/app/assets/index-UbX-y3il.js#byteOffset=3069049 (sand-agent-hover-card__preview; Windows SHA256 80464803b50f478598080bdc1b91da3996c6b74168e2351ea26f620f2ec62ba5)

const markdownPreviewReplacements: readonly [RegExp, string][] = [
  [/`+/g, ""],
  [/!\[([^\]]*)\]\([^)]*\)/g, "$1"],
  [/\[([^\]]+)\]\([^)]*\)/g, "$1"],
  [/\$\$((?:[^$\\]|\\[\s\S])+?)\$\$/g, "$1"],
  [/\\\(([\s\S]+?)\\\)/g, "$1"],
  [/\\\[([\s\S]+?)\\\]/g, "$1"],
  [/\\\$/g, "$"],
  [/^\s{0,3}#{1,6}\s+/gm, ""],
  [/^\s{0,3}>\s?/gm, ""],
  [/^\s{0,3}(?:[-*+]|\d+[.)])\s+/gm, ""],
  [/\*\*([^*]+)\*\*/g, "$1"],
  [/__([^_]+)__/g, "$1"],
  [/~~([^~]+)~~/g, "$1"],
  [/\*([^*\n]+)\*/g, "$1"],
  [new RegExp("(?<!\\w)_([^_\\n]+)_(?!\\w)", "g"), "$1"],
  [/\|/g, " " ]
];

const attachmentLabels: Readonly<Record<string, { singular: string; plural: string }>> = {
  image: { singular: "image", plural: "images" },
  video: { singular: "video", plural: "videos" },
  audio: { singular: "audio file", plural: "audio files" },
  pdf: { singular: "PDF", plural: "PDFs" },
  markdown: { singular: "Markdown file", plural: "Markdown files" },
  table: { singular: "spreadsheet", plural: "spreadsheets" },
  json: { singular: "JSON file", plural: "JSON files" },
  text: { singular: "text file", plural: "text files" },
  document: { singular: "document", plural: "documents" },
  archive: { singular: "archive", plural: "archives" },
  file: { singular: "file", plural: "files" }
};

function attachmentLabel(kind: string, count: number): string {
  const label = attachmentLabels[kind] ?? attachmentLabels.file;
  return `${count} ${count === 1 ? label.singular : label.plural}`;
}

function previewAttachment(entry: Extract<RendererAgentLastEntry, { kind: "attachment" }>): string {
  const count = Math.max(1, Math.floor(entry.count));
  const kinds = Object.entries(entry.kinds)
    .filter(([, value]) => value > 0)
    .map(([kind, value]) => ({ kind: attachmentLabels[kind] == null ? "file" : kind, count: value }));
  if (kinds.length === 0) return `Sent ${attachmentLabel("file", count)}`;
  if (kinds.length === 1) return `Sent ${attachmentLabel(kinds[0].kind, count)}`;
  return `Sent ${attachmentLabel("file", count)} · ${kinds.map(({ kind, count: kindCount }) => attachmentLabel(kind, kindCount)).join(", ")}`;
}

export function previewTextFromLastEntry(entry: RendererAgentLastEntry | null): string {
  if (entry == null) return "";
  if (entry.kind === "link") return `Sent a link · ${entry.url}`;
  if (entry.kind === "attachment") return previewAttachment(entry);
  return markdownPreviewReplacements.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), entry.text).replace(/\s+/g, " ").trim();
}

export interface AgentPreviewContentProps {
  readonly agent: AgentPreviewAgent;
  readonly isHostReachable: boolean;
  readonly draftPreview: string;
  readonly isPinned?: boolean;
  readonly renderAvatar?: (projection: AgentPreviewAvatarProjection) => ReactNode;
  readonly renderStatus?: (projection: AgentPreviewStatusProjection) => ReactNode;
  readonly renderPinnedIcon?: () => ReactNode;
  readonly announceStatus?: boolean;
  readonly now?: number;
}

/** Unmounted content projection; unavailable private avatar/status primitives remain absent. */
function previewTime(updatedAt: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - updatedAt) / 1000));
  if (seconds < 60) return "now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

/** The shipped hover-card content leaf, kept separate from its popover owner. */
export function AgentPreviewContent({ agent, isHostReachable, draftPreview, isPinned, renderAvatar, renderStatus, renderPinnedIcon, announceStatus = false, now = Date.now() }: AgentPreviewContentProps) {
  const reason = agentWaitingReason(agent);
  const preview = reason != null
    ? reason
    : draftPreview.length > 0
      ? null
      : previewTextFromLastEntry(agent.lastEntry ?? null) || "No messages yet";
  return <div className="sand-agent-hover-card">
    <AgentPreviewHeader agent={agent} isHostReachable={isHostReachable} isPinned={isPinned} renderAvatar={renderAvatar} renderStatus={renderStatus} renderPinnedIcon={renderPinnedIcon} announceStatus={announceStatus} />
    {agent.updatedAt == null ? null : <time className="sand-agent-hover-card__time" dateTime={new Date(agent.updatedAt).toISOString()}>{previewTime(agent.updatedAt, now)}</time>}
    <span className="sand-agent-hover-card__preview">
      {reason != null ? preview : draftPreview.length > 0 ? <><span className="sand-agent-hover-card__draft-label">Draft:</span> {draftPreview}</> : preview}
    </span>
  </div>;
}

export interface AgentPreviewCompositorProps extends Omit<AgentPreviewContentProps, "now"> {
  readonly children: ReactNode;
  readonly isEnabled?: boolean;
}

/** Keep previews outside the sidebar's scrolling and stacking boundaries. */
export function AgentPreviewCompositor({ children, isEnabled = true, ...contentProps }: AgentPreviewCompositorProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [position, setPosition] = useState<FloatingPosition | null>(null);
  const previewId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearTimer = useCallback(() => {
    if (timerRef.current != null) clearTimeout(timerRef.current);
    timerRef.current = null;
  }, []);
  const close = useCallback(() => {
    clearTimer();
    setIsOpen(false);
    setPosition(null);
  }, [clearTimer]);
  const contains = (target: EventTarget | null) => target instanceof Node &&
    (rootRef.current?.contains(target) || contentRef.current?.contains(target));

  useEffect(() => clearTimer, [clearTimer]);

  useLayoutEffect(() => {
    if (!isOpen || !isEnabled) return;
    const anchor = rootRef.current;
    const content = contentRef.current;
    if (anchor == null || content == null) return;
    const update = () => {
      const bounds = anchor.getBoundingClientRect();
      const surface = content.getBoundingClientRect();
      // Align outside the full sidebar, including its padding and resize rail.
      const sidebar = anchor.closest(".sand-agents-sidebar")?.getBoundingClientRect();
      setPosition(resolveFloatingPosition(
        { x: sidebar?.left ?? bounds.left, y: bounds.top, width: sidebar?.width ?? bounds.width, height: bounds.height },
        { x: 0, y: 0, width: surface.width, height: surface.height },
        "right-start", 8, { width: window.innerWidth, height: window.innerHeight, padding: 12 }
      ));
    };
    const closeOnScroll = (event: Event) => {
      if (event.target instanceof Node && content.contains(event.target)) return;
      close();
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(anchor);
    observer.observe(content);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", closeOnScroll, true);
    window.addEventListener("blur", close);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", closeOnScroll, true);
      window.removeEventListener("blur", close);
    };
  }, [close, isEnabled, isOpen]);

  useEffect(() => {
    if (!isOpen || !isEnabled) return;
    const closeOutside = (event: PointerEvent) => {
      if (contains(event.target)) return;
      close();
    };
    const closeEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      close();
    };
    document.addEventListener("pointerdown", closeOutside, true);
    document.addEventListener("keydown", closeEscape, true);
    return () => {
      document.removeEventListener("pointerdown", closeOutside, true);
      document.removeEventListener("keydown", closeEscape, true);
    };
  }, [close, isEnabled, isOpen]);

  useEffect(() => {
    if (!isEnabled) close();
  }, [close, isEnabled]);

  const openOnHover = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!isEnabled || event.pointerType === "touch") return;
    clearTimer();
    timerRef.current = setTimeout(() => setIsOpen(true), 180);
  };
  const closeIfLeaving = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (contains(event.relatedTarget)) return;
    clearTimer();
    // Allow the pointer to cross the gap into the portaled preview.
    timerRef.current = setTimeout(close, 140);
  };
  const trigger = isValidElement<{ "aria-describedby"?: string }>(children)
    ? cloneElement(children, { "aria-describedby": isEnabled && isOpen
      ? [children.props["aria-describedby"], previewId].filter(Boolean).join(" ")
      : children.props["aria-describedby"] })
    : children;

  return <div
    className="sand-agent-preview-anchor"
    data-preview-open={isOpen || undefined}
    onBlurCapture={(event) => {
      if (!contains(event.relatedTarget)) close();
    }}
    onFocusCapture={() => {
      if (!isEnabled) return;
      clearTimer();
      setIsOpen(true);
    }}
    onPointerDownCapture={(event) => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) close();
    }}
    onContextMenuCapture={close}
    onDragStartCapture={close}
    onPointerEnter={openOnHover}
    onPointerLeave={closeIfLeaving}
    ref={rootRef}
  >
    {trigger}
    {isEnabled && isOpen && typeof document !== "undefined" ? createPortal(<div
      aria-label={`${contentProps.agent.name} chat preview`}
      className="sand-agent-preview-popover"
      id={previewId}
      onPointerEnter={clearTimer}
      onPointerLeave={closeIfLeaving}
      ref={contentRef}
      role="tooltip"
      style={{ left: position?.left ?? 0, top: position?.top ?? 0, visibility: position == null ? "hidden" : undefined }}
    >
      <AgentPreviewContent {...contentProps} now={Date.now()} />
    </div>, document.body) : null}
  </div>;
}
