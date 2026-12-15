import {
  describeTimelineEvent,
  TIMELINE_EVENT_WAKE_CUE,
  type SandTimelineEvent,
} from "./sand-timeline-events.js";

export interface RoutedTimelineEventWake {
  readonly agentId: string;
  readonly wakeId: string;
  readonly prompt: string;
  readonly runToken: string;
}

export function buildRoutedTimelineEventWakePrompt(
  events: readonly SandTimelineEvent[],
): string {
  return [
    `${TIMELINE_EVENT_WAKE_CUE} Something about this conversation just changed.`,
    "This is a system event recorded in your timeline, not the user typing in this app, and possibly something you did yourself.",
    ...events.map((event) => `- ${describeTimelineEvent(event)}`),
    "If it is worth acknowledging to the user, reply directly with one useful message. Otherwise reply only [[NO_UPDATE]].",
  ].join("\n");
}
