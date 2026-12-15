import { OPENAI_MODEL_ID } from "./inference-provider-models.js";

/** Release-owned capabilities. User preferences, environment variables and tools cannot enable these. */
export const MANAGED_OPENAI_TOOL_CAPABILITIES = Object.freeze({
  model: OPENAI_MODEL_ID,
  nativeAsync: Object.freeze({
    enabled: false,
    reason: `Native async tool calling is disabled because support for the exact ${OPENAI_MODEL_ID} request configuration has not been confirmed.`,
  }),
  programmaticCalling: Object.freeze({
    enabled: false,
    reason: `Programmatic tool calling is disabled because support for the exact ${OPENAI_MODEL_ID} request configuration has not been confirmed.`,
  }),
});

type CapabilityRequest = {
  readonly tools?: readonly unknown[] | undefined;
  readonly nativeTools?: readonly unknown[] | undefined;
  readonly asyncTasks?: unknown;
};

function record(value: unknown): Record<string, unknown> | undefined {
  return value != null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

/** Apply to initial declarations and to tools returned by deferred discovery, before dispatch. */
export function assertManagedOpenAIToolCapabilities(request: CapabilityRequest): void {
  let nativeAsync = request.asyncTasks != null;
  let programmaticCalling = false;
  const inspect = (value: unknown): void => {
    const tool = record(value);
    if (tool == null) return;
    nativeAsync ||= tool.async === true;
    programmaticCalling ||= tool.type === "programmatic_tool_calling" || [tool.allowedCallers, tool.allowed_callers].some(callers => Array.isArray(callers) && callers.includes("programmatic"));
    // Namespace declarations contain tools; arbitrary argument schemas and source
    // payloads do not grant capabilities and must not be treated as declarations.
    if (tool.type === "namespace" && Array.isArray(tool.tools)) tool.tools.forEach(inspect);
  };
  request.tools?.forEach(inspect);
  request.nativeTools?.forEach(inspect);
  if (nativeAsync && !MANAGED_OPENAI_TOOL_CAPABILITIES.nativeAsync.enabled) throw new Error(MANAGED_OPENAI_TOOL_CAPABILITIES.nativeAsync.reason);
  if (programmaticCalling && !MANAGED_OPENAI_TOOL_CAPABILITIES.programmaticCalling.enabled) throw new Error(MANAGED_OPENAI_TOOL_CAPABILITIES.programmaticCalling.reason);
}
