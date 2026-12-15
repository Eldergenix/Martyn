import { parseTranscriptToolDisplay } from "./transcript-tool-activity.js";

/** An account-scoped activity address, never a native actor or mutation target. */
export interface TranscriptSubagentActivity {
  readonly observationId: string;
  readonly title: string;
  readonly status: "running" | "done" | "error" | "aborted";
}
export function isPraxaChildObservationId(value: unknown): value is string {
  return typeof value === "string" && /^praxa-child:[a-f0-9]{64}$/u.test(value);
}
export function parseTranscriptSubagentActivity(value: unknown): TranscriptSubagentActivity | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  if (![Object.prototype, null].includes(Object.getPrototypeOf(value)) || Object.getOwnPropertySymbols(value).length
    || Object.entries(Object.getOwnPropertyDescriptors(value)).some(([key, descriptor]) =>
      !["observationId", "title", "status"].includes(key) || !("value" in descriptor))) return undefined;
  const input = value as Record<string, unknown>;
  if (!isPraxaChildObservationId(input.observationId)
    || typeof input.status !== "string" || !["running", "done", "error", "aborted"].includes(input.status)) return undefined;
  const title = parseTranscriptToolDisplay({ kind: "agent", detail: input.title })?.detail;
  return title ? { observationId: input.observationId, title, status: input.status as TranscriptSubagentActivity["status"] } : undefined;
}
