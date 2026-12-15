/** Exact runtime turn identity; neither field can be inferred from a transcript row ID. */
export interface NativeTranscriptIdentity {
  nativeSubmissionId?: string;
  nativeAgentId?: string;
}

/** Partial or malformed identity cannot settle a different agent's response. */
export function projectNativeTranscriptIdentity(value: Record<string, unknown>): NativeTranscriptIdentity {
  return typeof value.nativeSubmissionId === "string" && value.nativeSubmissionId.length > 0
    && typeof value.nativeAgentId === "string" && value.nativeAgentId.length > 0
    ? { nativeSubmissionId: value.nativeSubmissionId, nativeAgentId: value.nativeAgentId }
    : {};
}
