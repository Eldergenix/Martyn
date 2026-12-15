import { intelligentUiSubmissionSchema, type IntelligentUiSubmission } from "../../../../../../source/shared/intelligent-ui";
import type { IntelligentUiStateScope } from "./intelligent-ui-state";
import type { ComposerSubmissionPhase } from "./submission";
import type { GenUiActionReference, GenUiSurface } from "@praxa/agent-sdk/contracts";

/** The same recorded action retains one key across remounts and lost responses. */
export async function genUiActionIdempotencyKey(scope: Pick<IntelligentUiStateScope, "accountKey" | "conversationId">,
  surface: Pick<GenUiSurface, "surfaceId" | "revision">,
  action: Pick<GenUiActionReference, "actionId" | "operationId">): Promise<string> {
  const identity = JSON.stringify([scope.accountKey, scope.conversationId, surface.surfaceId, surface.revision, action.actionId, action.operationId]);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity));
  return `desktop-genui:${Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("")}`;
}

/** User-selected data travels as an ordinary user message, never as a tool grant. */
export function formatIntelligentUiSubmission(snapshot: unknown, scope: Pick<IntelligentUiStateScope, "messageId" | "blockId">): string {
  const selected = intelligentUiSubmissionSchema.parse(snapshot);
  const intent = selected.type === "checklist" ? "selections" : "values";
  return [
    `Continue with my ${intent} for ${JSON.stringify(selected.title)}:`,
    ...Object.entries(selected.values).sort(([left], [right]) => left.localeCompare(right)).map(([key, value]) => `- ${key}: ${JSON.stringify(value)}`),
    "",
    `UI context: ${selected.type} ${JSON.stringify(selected.componentId)}, assistant message ${JSON.stringify(scope.messageId)}, block ${JSON.stringify(scope.blockId)}.`,
    ...(selected.type === "checklist" ? ["Checked items are my planning selections; they do not confirm that an external task was completed."] : []),
  ].join("\n");
}

/** Fence before dispatch and await the existing send journal's admission result. */
export async function deliverIntelligentUiSubmission(options: {
  snapshot: IntelligentUiSubmission;
  scope: IntelligentUiStateScope;
  currentScope(): { accountKey: string | null; conversationId: string | null };
  submit(prompt: string): { completion: Promise<ComposerSubmissionPhase> } | undefined;
}): Promise<void> {
  const current = options.currentScope();
  if (!current.accountKey || options.scope.accountKey !== current.accountKey || options.scope.conversationId !== current.conversationId) {
    throw new Error("This component belongs to another account or conversation. Reopen its chat to continue.");
  }
  const prompt = formatIntelligentUiSubmission(options.snapshot, options.scope);
  const receipt = options.submit(prompt);
  if (!receipt) throw new Error("These values could not be sent. Check the conversation’s connection and delivery status.");
  const phase = await receipt.completion;
  if (phase === "sent") return;
  if (phase === "cancelled") throw new Error("Sending these values was cancelled.");
  throw new Error("This message’s delivery was not confirmed. Check its delivery in the conversation before submitting again.");
}
