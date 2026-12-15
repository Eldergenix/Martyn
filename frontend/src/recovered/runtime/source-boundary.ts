// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#L20094-L20098
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#L137792-L137795
import { COORDINATOR_CAPABILITY_UNAVAILABLE } from "../../../../source/shared/rpc/coordinator-port";

export const SOURCE_CAPABILITY_UNAVAILABLE = "source/capability-unavailable";

export interface SourceFailureDetail extends Record<string, unknown> {
  code: string;
}

export class SourceFailure extends Error {
  constructor(readonly failure: SourceFailureDetail, message = failure.code) {
    super(message);
    this.name = "SourceFailure";
  }
}

/** The production and recovered clients preserve the same explicit contract
 * failure in different error envelopes. Transport failures remain retryable. */
export function isCapabilityUnavailableFailure(error: unknown): boolean {
  return error instanceof SourceFailure
    ? error.failure.code === SOURCE_CAPABILITY_UNAVAILABLE
    : error instanceof Error && "code" in error && error.code === COORDINATOR_CAPABILITY_UNAVAILABLE;
}

export function isSourceRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
