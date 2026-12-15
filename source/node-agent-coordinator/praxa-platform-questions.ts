import { parseQuestionAnswerInput, validateQuestionAnswers, type PraxaClient, type QuestionInteraction } from "@praxa/sdk";
import type { CoordinatorTranscriptEntry } from "../shared/rpc/coordinator.js";
import type { PraxaCatalogAddress } from "./praxa-catalog.js";

const entryId = (id: string) => `platform-question:${id}`;
const answerFingerprint = (value: QuestionInteraction["answers"]) => JSON.stringify(value?.map(answer => ({
  ...answer, selectedOptionIds: [...answer.selectedOptionIds].sort(),
})).sort((a, b) => a.questionId.localeCompare(b.questionId)));

/** The existing widget submits one explicit questionnaire response; individual choices never authorize tools. */
export function createPraxaPlatformQuestions(options: {
  client: PraxaClient; assertCurrent: () => void;
  onChanged: (address: PraxaCatalogAddress) => void;
}) {
  const pending = new Set<string>();
  const guard = (signal?: AbortSignal) => { signal?.throwIfAborted(); options.assertCurrent(); };
  function bound(item: QuestionInteraction, address: PraxaCatalogAddress): void {
    if (item.conversationId !== address.conversationId || item.productId !== address.productId) throw new Error("The question belongs to another chat.");
  }
  return {
    async entries(address: PraxaCatalogAddress, signal: AbortSignal): Promise<CoordinatorTranscriptEntry[]> {
      const items = await options.client.questions.list(address.conversationId, { signal }); guard(signal);
      return items.map(item => {
        bound(item, address);
        return { id: entryId(item.id), kind: "send-message", timestampMs: Date.parse(item.createdAt),
          nativeSubmissionId: item.submissionId, nativeAgentId: address.agentId,
          message: { type: "widget", widget: { prompt: item.title || "A question from Praxa", options: [], allowCustom: true,
            platformQuestionnaire: { revision: item.revision, questions: item.questions } } },
          ...(item.status === "completed" ? { respondedValue: JSON.stringify({ expectedRevision: item.revision - 1, answers: item.answers }) } : {}) };
      });
    },
    async respond(address: PraxaCatalogAddress, args: Record<string, unknown>, signal?: AbortSignal) {
      guard(signal);
      if (typeof args.entryId !== "string" || !args.entryId.startsWith("platform-question:") || typeof args.value !== "string") {
        throw new Error("Choose the current saved question.");
      }
      const id = args.entryId.slice("platform-question:".length);
      if (pending.has(id)) throw new Error("The answer is still pending. Wait for its saved status.");
      const input = parseQuestionAnswerInput(JSON.parse(args.value));
      pending.add(id);
      try {
        const item = await options.client.questions.get(id, signal ? { signal } : {}); guard(signal); bound(item, address);
        if (item.id !== id) throw new Error("The saved question identity changed.");
        validateQuestionAnswers(item.questions, input.answers);
        if (item.status === "completed") {
          if (item.revision === input.expectedRevision + 1 && answerFingerprint(item.answers) === answerFingerprint(input.answers)) return { accepted: true };
          throw new Error("This question already has a different saved answer.");
        }
        if (item.revision !== input.expectedRevision) throw new Error("This question changed. Read its current version before answering.");
        const updated = await options.client.questions.respond(id, input, signal ? { signal } : {}); guard(signal); bound(updated, address);
        if (updated.id !== id || updated.status !== "completed" || updated.revision !== input.expectedRevision + 1
          || answerFingerprint(updated.answers) !== answerFingerprint(input.answers)) throw new Error("The saved answer could not be confirmed. Refresh the original question.");
        options.onChanged(address); return { accepted: true };
      } finally { pending.delete(id); }
    },
  };
}
