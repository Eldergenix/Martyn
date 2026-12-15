import { createElement, useEffect, useRef, type CSSProperties, type HTMLAttributes, type ReactNode, type Ref } from "react";
import { PraxaThinkingOrb } from "./praxa-thinking-orb";
import { parseChatConnectionFailure } from "../../../../../../source/shared/chat-connection";

// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=1131225 (hnt row status layout state machine; Mac SHA256 ef4e9831b65d39633f09c9ad0c083b98b7ebf52e3bb558182aee5bde31f876fa)
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=1131705 (row marker labels; Mac SHA256 ef4e9831b65d39633f09c9ad0c083b98b7ebf52e3bb558182aee5bde31f876fa)
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=1133965 (sand-agent-item__trailing marker region; Mac SHA256 ef4e9831b65d39633f09c9ad0c083b98b7ebf52e3bb558182aee5bde31f876fa)
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=1131933 (d4e row activity branch; Mac SHA256 ef4e9831b65d39633f09c9ad0c083b98b7ebf52e3bb558182aee5bde31f876fa)
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=1134372 (sand-agent-item__activity carrier; Mac SHA256 ef4e9831b65d39633f09c9ad0c083b98b7ebf52e3bb558182aee5bde31f876fa)
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=1441669 (hnt row status layout state machine; Windows SHA256 80464803b50f478598080bdc1b91da3996c6b74168e2351ea26f620f2ec62ba5)
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=1442282 (row marker labels; Windows SHA256 80464803b50f478598080bdc1b91da3996c6b74168e2351ea26f620f2ec62ba5)
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=1445196 (sand-agent-item__trailing marker region; Windows SHA256 80464803b50f478598080bdc1b91da3996c6b74168e2351ea26f620f2ec62ba5)
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=1442566 (d4e row activity branch; Windows SHA256 80464803b50f478598080bdc1b91da3996c6b74168e2351ea26f620f2ec62ba5)
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=1445669 (sand-agent-item__activity carrier; Windows SHA256 80464803b50f478598080bdc1b91da3996c6b74168e2351ea26f620f2ec62ba5)

export type SidebarAgentRowLayout = "expanded" | "collapsed" | "pinned";
export type SidebarAgentStatusMarker = "blocked" | "unread" | null;
export type SidebarAgentStatusCorner = "marker" | "ring" | "running" | null;
export type SidebarStatusDotStatus = "working" | "needs-attention" | "offline" | "error" | "info";

export type AgentActivityPhase = "idle" | "working" | "thinking" | "responding" | "tool" | "waiting" | "approval" | "input" | "handoff" | "device" | "provider" | "attention" | "reconciling" | "unavailable" | "reconnecting" | "unread";

export interface AgentActivityInput {
  readonly waitingReason?: string;
  readonly awaitingUserResponse?: unknown | null;
  readonly currentActivity?: unknown | null;
  readonly isRunning?: boolean;
  readonly isComposingMessage?: boolean;
  readonly hasUnread?: boolean;
  readonly isHostReachable?: boolean;
}

export interface AgentActivityPresentation {
  readonly phase: AgentActivityPhase;
  readonly label: string;
  readonly detail: string | null;
  readonly active: boolean;
  readonly attention: boolean;
}

function activityRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value != null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function hasPendingAgentResponse(value: unknown): boolean {
  return value === true || activityRecord(value) != null;
}

export function agentWaitingReason(input: Pick<AgentActivityInput, "waitingReason" | "awaitingUserResponse">): string | null {
  const reason = input.waitingReason?.trim();
  if (reason) return reason;
  const awaiting = activityRecord(input.awaitingUserResponse);
  return typeof awaiting?.reason === "string" ? awaiting.reason.trim() || null : null;
}

function fixedActivity(text: string | null): AgentActivityPresentation | null {
  const base = { detail: null, active: false, attention: true };
  // Match public status summaries, never a free-form sentence mentioning approval.
  switch (text?.trim().replace(/[.!…]+$/, "").toLowerCase()) {
    case "waiting for approval": case "approval required": case "waiting for your approval":
      return { ...base, phase: "approval", label: "Waiting for your approval" };
    case "waiting for input": case "input required": case "waiting for your response": case "waiting for your answer":
      return { ...base, phase: "input", label: "Waiting for your response" };
    case "waiting for you to continue":
      return { ...base, phase: "handoff", label: "Waiting for you to continue" };
    case "waiting for device":
      return { ...base, phase: "device", label: "Waiting for device" };
    case "waiting for provider":
      return { ...base, phase: "provider", label: "Waiting for provider", active: true, attention: false };
    case "operation needs reconciliation": case "needs reconciliation": case "outcome unknown": case "outcome_unknown":
      return { ...base, phase: "reconciling", label: "Outcome unconfirmed" };
    case "delivery unconfirmed":
      return { ...base, phase: "reconciling", label: "Delivery unconfirmed" };
    case "response status unconfirmed":
      return { ...base, phase: "reconciling", label: "Response status unconfirmed" };
    case "operation status unconfirmed": case "status unavailable":
      return { ...base, phase: "unavailable", label: "Status unavailable" };
    case "reconnecting to your shared chat": case "reconnecting":
      return { ...base, phase: "reconnecting", label: "Reconnecting…", active: true, attention: false };
    default:
      return null;
  }
}

/** One roster projection for headers, list markers, previews, and the directory. */
export function agentActivityPresentation(input: AgentActivityInput): AgentActivityPresentation {
  const reason = agentWaitingReason(input);
  const activity = activityRecord(input.currentActivity);
  const activityText = typeof input.currentActivity === "string" ? input.currentActivity.trim() || null : typeof activity?.tool === "string" ? activity.tool : null;
  const waiting = fixedActivity(reason);
  const connection = parseChatConnectionFailure(input.currentActivity);
  const current: AgentActivityPresentation | null = connection
    ? { phase: connection.retrying ? "reconnecting" : "unavailable", label: connection.retrying ? "Reconnecting…" : "Connection unavailable", detail: null, active: false, attention: !connection.retrying }
    : fixedActivity(typeof input.currentActivity === "string" ? activityText : null);
  let presentation: AgentActivityPresentation;
  if (waiting != null) presentation = waiting;
  else if (current?.attention) presentation = current;
  else if (reason != null || hasPendingAgentResponse(input.awaitingUserResponse)) {
    // Native summaries also use boolean false; its presence is not a pending request.
    presentation = { phase: "attention", label: "Needs attention", detail: reason, active: false, attention: true };
  } else if (current != null) presentation = current;
  else if (input.isRunning === true || input.isComposingMessage === true) {
    const isThinking = activity?.kind === "thinking" || activity?.verb === "thinking" || typeof input.currentActivity === "string" && activityText?.replace(/[.!…]+$/, "").toLowerCase() === "thinking";
    const isTool = activity?.kind === "tool" || typeof activity?.tool === "string";
    const phase = isThinking ? "thinking" : activity?.verb === "waiting" ? "waiting" : isTool ? "tool" : input.isComposingMessage === true ? "responding" : "working";
    const label = phase === "thinking" ? "Thinking…" : phase === "responding" ? "Responding…" : phase === "waiting" ? "Waiting…" : phase === "tool" ? "Running…" : "Working…";
    presentation = { phase, label, detail: activityText, active: true, attention: false };
  } else if (input.hasUnread === true) presentation = { phase: "unread", label: "Unread response", detail: null, active: false, attention: false };
  else presentation = { phase: "idle", label: "Idle", detail: null, active: false, attention: false };
  if (input.isHostReachable === false && presentation.active) return { phase: "reconnecting", label: "Reconnecting…", detail: `Last received activity: ${presentation.label}`, active: false, attention: false };
  return presentation;
}

export function agentActivityLabel(presentation: AgentActivityPresentation): string {
  const normalize = (value: string) => value.trim().replace(/[.!…]+$/, "").toLowerCase();
  return presentation.detail && normalize(presentation.detail) !== normalize(presentation.label) ? `${presentation.label} · ${presentation.detail}` : presentation.label;
}

const STATUS_DOT_CLASSES: Record<SidebarStatusDotStatus, string> = {
  working: "sand-1rm5x0x",
  "needs-attention": "sand-mab63l",
  offline: "sand-3zn3jg",
  error: "sand-18he5m",
  info: "sand-2uzfp6"
};
const STATUS_DOT_ROOT_CLASS = "sand-1rg5ohu sand-2lah0s sand-1xc55vz sand-dk7pt sand-149ho13";
const CORNER_ROOT_CLASS = "sand-10l6tqk sand-3nfvp2 sand-6s0dn4 sand-l56j7k sand-149ho13 sand-47corl";
const CORNER_ANIMATION_CLASS = "sand-1aquc0h sand-1jq8d06 sand-1lfcbla";
const TRAILING_CLASS = "sand-agent-item__trailing";
const ACTIVITY_CLASS = "sand-agent-item__activity";

export interface SidebarStatusDotProps extends Omit<HTMLAttributes<HTMLSpanElement>, "className" | "style"> {
  readonly status?: SidebarStatusDotStatus;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly ref?: Ref<HTMLSpanElement>;
}

/** Exact d0e: stylex state classes plus the shared status-dot span contract. */
export function SidebarStatusDot({ status = "working", className, style, ref, ...rest }: SidebarStatusDotProps) {
  return createElement("span", {
    ...rest,
    className: ["sand-kit-status-dot", STATUS_DOT_ROOT_CLASS, STATUS_DOT_CLASSES[status], className].filter(Boolean).join(" "),
    "data-status": status,
    ref,
    style
  });
}

export interface SidebarAgentStatusInput extends AgentActivityInput {
  readonly layout?: SidebarAgentRowLayout;
  /** True only when the shipped row has a named activity preview. */
  readonly isActivityNamed?: boolean;
}

export interface SidebarAgentStatusProjection {
  readonly marker: SidebarAgentStatusMarker;
  readonly markerLabel: string | undefined;
  readonly isWorking: boolean;
  readonly corner: SidebarAgentStatusCorner;
  readonly trailing: "marker" | null;
}

export interface SidebarAgentStatusViewProps extends SidebarAgentStatusInput {
  /** Private d0e indicator slot; omitted when that renderer primitive is unavailable. */
  readonly renderIndicator?: (status: SidebarStatusDotStatus) => ReactNode;
}

export interface SidebarAgentActivityProps {
  /** The existing last-entry preview; empty activity remains an empty carrier. */
  readonly preview?: ReactNode;
  readonly previewTitle?: string;
}

/** Exact d4e working-preview branch; unavailable private activity styling stays CSS-owned. */
export function SidebarAgentActivity({ preview, previewTitle }: SidebarAgentActivityProps) {
  return createElement("span", {
    className: ACTIVITY_CLASS,
    ...(previewTitle == null || previewTitle.length === 0 ? {} : { title: previewTitle })
  }, preview ?? null);
}

export function projectSidebarAgentStatus({ layout = "expanded", isActivityNamed = false, ...input }: SidebarAgentStatusInput): SidebarAgentStatusProjection {
  const activity = agentActivityPresentation(input);
  const marker: SidebarAgentStatusMarker = activity.attention ? "blocked" : input.hasUnread ? "unread" : null;
  const isWorking = activity.active;
  const runningState: Exclude<SidebarAgentStatusCorner, "marker" | null> | null = isWorking ? (isActivityNamed ? "ring" : "running") : null;
  const markerLabel = marker === "blocked" ? agentActivityLabel(activity) : marker === "unread" ? "Unread activity" : undefined;

  const markerCorner: SidebarAgentStatusCorner = marker == null ? null : "marker";
  return {
    marker,
    markerLabel,
    isWorking,
    corner: layout === "expanded" ? (runningState === "running" ? "running" : null) : markerCorner ?? runningState,
    trailing: layout === "expanded" && marker != null ? "marker" : null
  };
}

function indicatorFor(projection: SidebarAgentStatusProjection, renderIndicator?: (status: SidebarStatusDotStatus) => ReactNode): ReactNode {
  const status: SidebarStatusDotStatus = projection.marker === "blocked" ? "needs-attention" : projection.marker === "unread" ? "info" : "working";
  return (renderIndicator ?? ((nextStatus) => createElement(SidebarStatusDot, { status: nextStatus })))(status);
}

/** Exact corner wrapper used for running/marker states; named-activity rings stay fail-closed without the private spinner. */
export function SidebarAgentStatusCorner({ layout = "expanded", renderIndicator, ...input }: SidebarAgentStatusViewProps) {
  const projection = projectSidebarAgentStatus({ ...input, layout });
  if (projection.corner == null || projection.corner === "ring") return null;
  const pinned = layout === "pinned";
  const size = pinned ? 10 : 8;
  const status = projection.markerLabel == null ? undefined : projection.markerLabel;
  const className = [
    "sand-agent-item__corner-dot",
    CORNER_ROOT_CLASS,
    CORNER_ANIMATION_CLASS
  ].join(" ");
  return createElement("span", {
    ...(status == null ? { "aria-hidden": true } : { "aria-label": status, role: "status" }),
    className,
    style: { width: size, height: size, right: 2, bottom: 2 }
  }, indicatorFor(projection, renderIndicator));
}

/** Exact expanded-row trailing marker wrapper. */
export function SidebarAgentStatusView({ renderIndicator, ...input }: SidebarAgentStatusViewProps) {
  const projection = projectSidebarAgentStatus(input);
  if (projection.trailing !== "marker" || projection.markerLabel == null) return null;
  return createElement("span", { "aria-label": projection.markerLabel, className: TRAILING_CLASS, role: "status" }, indicatorFor(projection, renderIndicator));
}

/** The compact chat list puts live work and unread completion at the trailing edge. */
export function SidebarConversationStatus({ presentation, announceStatus = true, ...input }: SidebarAgentStatusInput & { presentation?: AgentActivityPresentation; announceStatus?: boolean }) {
  const element = useRef<HTMLSpanElement>(null);
  const activity = presentation ?? agentActivityPresentation(input);
  const state = activity.attention ? "attention" : activity.active ? "working" : activity.phase === "unread" ? "unread" : activity.phase === "idle" ? null : "info";
  useEffect(() => {
    if (state !== "working") return;
    for (const animation of element.current?.getAnimations?.({ subtree: true }) ?? []) {
      // Codex shares the document timeline across working indicators.
      if (animation.playState === "running") animation.startTime = 0;
    }
  }, [state]);
  if (state == null) return null;
  const label = agentActivityLabel(activity);
  const commonSvg = { className: "praxa-sidebar-state-icon", "aria-hidden": true, width: 14, height: 14, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round", strokeLinejoin: "round" };
  const icon = activity.phase === "thinking" ? createElement(PraxaThinkingOrb)
    : activity.phase === "approval" ? createElement("svg", commonSvg, createElement("path", { d: "m8 1.5 5 2V8c0 3-5 6-5 6s-5-3-5-6V3.5l5-2ZM8 4.5v3.5m0 3h.01" }))
    : activity.phase === "input" ? createElement("svg", commonSvg, createElement("path", { d: "M3.5 2.5h9a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H7l-3.5 3v-3a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1ZM6 6.5h4" }))
    : activity.phase === "device" || activity.phase === "handoff" ? createElement("svg", commonSvg, createElement("rect", { x: 2, y: 2.5, width: 12, height: 8, rx: 1 }), createElement("path", { d: "M8 10.5v3m-3 0h6" }))
    : activity.phase === "provider" || activity.phase === "waiting" || activity.phase === "reconnecting" && !activity.active ? createElement("svg", commonSvg, createElement("circle", { cx: 8, cy: 8, r: 6 }), createElement("path", { d: "M8 4v4l2.5 1.5" }))
    : state === "attention" ? createElement("svg", commonSvg, createElement("circle", { cx: 8, cy: 8, r: 6 }), createElement("path", { d: "M8 4.5v3.5m0 3h.01" }))
    : state === "working" ? createElement("svg", { className: "praxa-sidebar-working", "aria-hidden": true, width: 16, height: 16, viewBox: "0 0 24 24", fill: "none" },
      createElement("circle", { cx: 12, cy: 12, r: 8, stroke: "currentColor", strokeWidth: 2, opacity: 0.3 }),
      createElement("circle", { cx: 12, cy: 12, r: 8, stroke: "currentColor", strokeWidth: 2, strokeDasharray: "37.7 12.57", strokeLinecap: "round" }))
    : createElement("span", { className: "praxa-sidebar-status-dot", "aria-hidden": true });
  return createElement("span", {
    className: "praxa-sidebar-status",
    ref: element,
    "data-status": state,
    "data-phase": activity.phase,
    "aria-label": announceStatus ? label : undefined,
    "aria-hidden": announceStatus ? undefined : true,
    title: announceStatus ? label : undefined,
    role: announceStatus ? "status" : undefined,
    style: activity.attention ? { color: "var(--cursor-warn, #e9a23b)" } : undefined
  }, icon);
}
