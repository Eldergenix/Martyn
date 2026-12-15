import { createContext, memo, useContext, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode, type RefCallback } from "react";
import { useReducedMotion } from "../../../shared/motion-preference";
import type { MessageMarkdownListItem, MessageMarkdownPart } from "./message-markdown-model";
import { bookRevealSegment, createMessageRevealPlan, createRevealTimeline, EMPTY_REVEAL_IDENTITY, type RevealIdentity, type RevealTextNode, type RevealTimeline } from "./streaming-message-reveal-model";
import "./streaming-message-reveal.css";

const RevealContext = createContext<{ plan: ReturnType<typeof createMessageRevealPlan>; timeline: RevealTimeline; reduced: boolean } | null>(null);

export function StreamingMessageReveal({ children, isStreaming, parts }: { children: ReactNode; isStreaming: boolean; parts: readonly MessageMarkdownPart[] }) {
  const [retained, setRetained] = useState(isStreaming);
  const [timeline] = useState(createRevealTimeline);
  const committed = useRef<RevealIdentity>(EMPTY_REVEAL_IDENTITY);
  const reduced = useReducedMotion();
  const enabled = retained || isStreaming;
  const plan = useMemo(() => enabled ? createMessageRevealPlan(parts, committed.current) : null, [enabled, parts]);
  useLayoutEffect(() => {
    if (isStreaming && !retained) setRetained(true);
    if (plan == null) return;
    committed.current = plan.identity;
    if (reduced || !isStreaming) for (const segment of plan.identity.segments) timeline.settled.add(segment.key);
  }, [isStreaming, retained, plan, reduced, timeline]);
  const value = useMemo(() => plan == null ? null : { plan, timeline, reduced: reduced || !isStreaming }, [plan, timeline, reduced, isStreaming]);
  return <RevealContext.Provider value={value}>{children}</RevealContext.Provider>;
}

export type StreamingRevealAttributes = Pick<HTMLAttributes<HTMLElement>, "className" | "onAnimationEnd" | "style"> & { ref?: RefCallback<HTMLElement> };

/** Text and decorations share arrival time, settlement and element identity. */
function revealAttributes(className: string, index: number, segmentKey: string | undefined, timeline: RevealTimeline, reduced: boolean, settled = segmentKey != null && timeline.settled.has(segmentKey)): StreamingRevealAttributes {
  // The first substantive segment is readable in its first committed frame.
  if (reduced || index === 0) return {};
  return {
    className: settled ? undefined : className,
    onAnimationEnd: segmentKey == null ? undefined : event => { if (event.target === event.currentTarget) timeline.settled.add(segmentKey); },
    ref: segmentKey == null ? undefined : element => {
      if (element == null || timeline.keyByElement.get(element) === segmentKey) return;
      timeline.keyByElement.set(element, segmentKey);
      element.style.setProperty("--fade-delay", `${bookRevealSegment(timeline, segmentKey, performance.now())}ms`);
    },
    style: { "--fade-delay": "0ms" } as CSSProperties,
  };
}

const RevealWord = memo(function RevealWord({ content, segmentKey, index, timeline, reduced, settled }: { content: string; segmentKey: string; index: number; timeline: RevealTimeline; reduced: boolean; settled: boolean }) {
  return <span {...revealAttributes("sand-message-reveal-segment", index, segmentKey, timeline, reduced, settled)}>{content}</span>;
});

export function useStreamingMessageListDecoration(item: MessageMarkdownListItem) {
  const context = useContext(RevealContext);
  const decoration = context?.plan.byListItem.get(item);
  return context == null || decoration == null ? undefined : revealAttributes(item.task ? "sand-message-reveal-segment" : "sand-message-reveal-list-marker", decoration.startIndex, decoration.segmentKey, context.timeline, context.reduced);
}

/** Native structural fades belong only to a reader that received a stream. */
export function useStreamingMessageBlockClassName() {
  const context = useContext(RevealContext);
  return context != null && !context.reduced ? "sand-message-reveal-block" : undefined;
}

export function useStreamingMessageTextRenderer() {
  const context = useContext(RevealContext);
  return useMemo(() => context == null ? undefined : (text: string, _key: string, node: RevealTextNode, partIndex: number): ReactNode => {
    const segments = context.plan.byNode.get(node)?.get(partIndex);
    return segments == null ? text : segments.map(segment => <RevealWord content={segment.content} index={context.plan.indexByKey.get(segment.key)!} key={segment.key} reduced={context.reduced} segmentKey={segment.key} settled={context.timeline.settled.has(segment.key)} timeline={context.timeline} />);
  }, [context]);
}
