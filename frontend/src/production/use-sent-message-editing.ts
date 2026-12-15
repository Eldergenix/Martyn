import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { parseCoordinatorEditUserMessageResponse, parseCoordinatorUserMessageEditState, type CoordinatorUserMessageEditState } from "../../../source/shared/rpc/coordinator";
import type { ConversationTranscriptEntry, TranscriptMessage } from "../recovered/features/conversation/workspace/model";
import type { PromptEditorProviders } from "../recovered/features/conversation/workspace/rich-text-editor";
import { canEditSentMessageDraft } from "../recovered/features/conversation/workspace/sent-message-editor";
import type { TranscriptMessageEditing } from "../recovered/features/conversation/workspace/transcript";
import { useComposerPreferences } from "../recovered/features/settings/overlay/composer-preferences";
import type { ProductionCoordinatorClient } from "./coordinator-client";

interface SentMessageEditingOptions {
  /** Includes the account generation and runtime, separate from the chat ID. */
  readonly scopeKey: string;
  readonly agentId: string;
  readonly client: ProductionCoordinatorClient | null;
  readonly entries: readonly ConversationTranscriptEntry[];
  readonly enabled: boolean;
  readonly providers?: PromptEditorProviders;
}

/** Main and side chats consume the same host-owned capability and admission. */
export function useSentMessageEditing({ scopeKey, agentId, client, entries, enabled, providers }: SentMessageEditingOptions): {
  readonly messageEditing?: TranscriptMessageEditing;
  readonly isSubmitting: boolean;
} {
  const preferences = useComposerPreferences();
  const history = useMemo(() => !enabled ? "" : JSON.stringify(entries.map(entry => entry.kind === "message"
    ? [entry.id, entry.kind, entry.role, entry.text, entry.richText, entry.delivery, entry.isStreaming]
    : [entry.id, entry.kind, "status" in entry ? entry.status : undefined])), [entries, enabled]);
  const scope = useMemo(() => ({ scopeKey, agentId, client, active: false }), [scopeKey, agentId, client]);
  const requestKey = JSON.stringify([scopeKey, agentId, enabled, history]);
  const requestOwner = useMemo(() => ({ scope, requestKey }), [scope, requestKey]);
  const current = useRef({ scope, requestOwner, enabled });
  current.current = { scope, requestOwner, enabled };
  const [loaded, setLoaded] = useState<{ scope: typeof scope; requestOwner: typeof requestOwner; state: CoordinatorUserMessageEditState } | null>(null);
  const [submitting, setSubmitting] = useState<{ scope: typeof scope; ownerKey: string } | null>(null);
  const [acceptedOwnerKey, setAcceptedOwnerKey] = useState<string | null>(null);
  const operationRef = useRef<{ scope: typeof scope; ownerKey: string } | null>(null);
  const nonces = useRef<{ ownerKey: string; drafts: Map<string, string> } | null>(null);
  useLayoutEffect(() => { scope.active = true; return () => { scope.active = false; }; }, [scope]);
  useEffect(() => {
    if (!enabled || client == null || !agentId) return;
    const controller = new AbortController();
    let active = true;
    void client.call("getUserMessageEditState", { agentId }, { signal: controller.signal }).then(reply => {
      if (!active || !scope.active || current.current.scope !== scope || current.current.requestOwner !== requestOwner) return;
      const state = parseCoordinatorUserMessageEditState(reply);
      if (state != null) setLoaded({ scope, requestOwner, state });
    }, () => { /* An unavailable or older host never exposes a cosmetic Edit action. */ });
    return () => { active = false; controller.abort(); };
  }, [scope, requestOwner, enabled, client, agentId]);

  const state = enabled && loaded?.scope === scope && loaded.requestOwner === requestOwner && loaded.state.supported
    ? loaded.state : null;
  const ownerKey = state == null ? null : JSON.stringify([scopeKey, agentId, state.branchId, state.historyToken, state.source.messageId, state.source.inputVersion]);
  const matchesSource = (entry: TranscriptMessage) => state != null && entry.role === "user"
    && entry.id === state.source.messageId && entry.clientNonce === state.source.clientNonce
    && entry.text === state.source.prompt && entry.richText === state.source.richText
    && !(entry.attachments?.length) && entry.replyToId == null && !entry.hidden && !entry.isStreaming
    && entry.delivery !== "pending" && entry.delivery !== "queued" && entry.delivery !== "failed" && entry.delivery !== "unconfirmed";
  const hasSource = state != null && entries.some(entry => entry.kind === "message" && matchesSource(entry))
    && canEditSentMessageDraft(state.source.prompt, state.source.richText);
  const messageEditing: TranscriptMessageEditing | undefined = state == null || ownerKey == null || !hasSource || acceptedOwnerKey === ownerKey ? undefined : {
    ownerKey,
    providers,
    canEdit: entry => matchesSource(entry) && canEditSentMessageDraft(entry.text, entry.richText, preferences.plainText),
    async onSubmit(entry, draft) {
      if (!scope.active || current.current.scope !== scope || current.current.requestOwner !== requestOwner || !current.current.enabled
        || !matchesSource(entry) || !canEditSentMessageDraft(draft.text, draft.richText, preferences.plainText) || !draft.text.trim()) {
        throw new Error("This message changed. Open Edit again.");
      }
      if (operationRef.current?.scope === scope) throw new Error("This edit is already being sent.");
      if (nonces.current?.ownerKey !== ownerKey) nonces.current = { ownerKey, drafts: new Map() };
      const draftKey = JSON.stringify([draft.text, draft.richText ?? null]);
      let clientNonce = nonces.current.drafts.get(draftKey);
      if (clientNonce == null) {
        clientNonce = `edit-${globalThis.crypto.randomUUID()}`;
        nonces.current.drafts.set(draftKey, clientNonce);
      }
      const operation = { scope, ownerKey };
      operationRef.current = operation;
      setSubmitting(operation);
      try {
        // Mutating admission keeps its nonce after a lost reply; disposal does
        // not cancel an already dispatched edit or submit a second branch.
        const result = parseCoordinatorEditUserMessageResponse(await client!.call("editUserMessage", {
          agentId, messageId: state.source.messageId, expectedHistoryToken: state.historyToken,
          expectedSourceInputVersion: state.source.inputVersion, clientNonce, prompt: draft.text,
          richText: draft.richText ?? null, attachmentPaths: [], attachmentNames: [],
        }));
        if (result == null || result.originalMessageId !== state.source.messageId
          || result.previousBranchId !== state.branchId || result.clientNonce !== clientNonce) {
          throw new Error("The edit was not confirmed. Retry the same draft to check its admission.");
        }
        if (!scope.active || current.current.scope !== scope) throw new Error("The chat changed while the edit was being sent.");
        setAcceptedOwnerKey(ownerKey);
      } finally {
        if (operationRef.current === operation) operationRef.current = null;
        if (scope.active && current.current.scope === scope) setSubmitting(value => value === operation ? null : value);
      }
    },
  };
  return { messageEditing, isSubmitting: submitting?.scope === scope && operationRef.current === submitting };
}
